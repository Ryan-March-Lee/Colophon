import base64
import hashlib
import io
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app.release import MANIFEST_NAME, REPOSITORY, Build, installer_name
from app.updater import DesktopUpdater, Update, UpdateError, backup_database, find_update


class UpdateTests(unittest.TestCase):
    def setUp(self):
        self.key = Ed25519PrivateKey.generate()
        self.build = Build("0.9.0", self.key.public_key().public_bytes_raw().hex())
        self.binary = b"test installer"
        self.version = "0.10.0"
        self.digest = hashlib.sha256(self.binary).hexdigest()

    def manifest(self, **changes):
        payload = json.dumps({"format": 1, "repository": REPOSITORY, "version": self.version,
                              "size": len(self.binary), "sha256": self.digest,
                              "installer": installer_name(self.version)} | changes).encode()
        return json.dumps({"payload": base64.b64encode(payload).decode(),
                           "signature": base64.b64encode(self.key.sign(payload)).decode()}).encode()

    def release(self, tag=None):
        return json.dumps({"tag_name": tag or "v" + self.version, "draft": False, "prerelease": False,
                           "body": "Update notes"}).encode()

    def test_signed_manifest_and_numeric_version_order(self):
        with patch("app.updater._read", side_effect=[self.release(), self.manifest()]) as read:
            update = find_update(self.build)
        self.assertEqual(update, Update(self.version, len(self.binary), self.digest, "Update notes"))
        self.assertTrue(read.call_args.args[0].endswith("/" + MANIFEST_NAME))

    def test_older_release_does_not_request_manifest(self):
        with patch("app.updater._read", return_value=self.release("v0.8.9")) as read:
            self.assertIsNone(find_update(self.build))
        read.assert_called_once()

    def test_invalid_signature_or_release_identity_is_rejected(self):
        modified = json.loads(self.manifest())
        modified["signature"] = base64.b64encode(b"a" * 64).decode()
        for manifest in (json.dumps(modified).encode(), self.manifest(repository="other/repo"), self.manifest(version="0.11.0")):
            with self.subTest(manifest=manifest):
                with patch("app.updater._read", side_effect=[self.release(), manifest]):
                    with self.assertRaises(UpdateError):
                        find_update(self.build)

    def test_malformed_signature_envelope_is_reported_as_update_error(self):
        bad = json.dumps({"payload":"%%%", "signature":"%%%"}).encode()
        with patch("app.updater._read", side_effect=[self.release(), bad]):
            with self.assertRaises(UpdateError):
                find_update(self.build)

    def test_download_rejects_bad_bytes_and_rechecks_before_launch(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            updater = DesktopUpdater(self.build, root, threading.Event(), installed=True)
            with patch("app.updater.find_update", return_value=Update(self.version, len(self.binary), self.digest, "")):
                updater.check()
                updater.shutdown()
            with patch("app.updater._open", return_value=io.BytesIO(b"incorrect data")):
                updater.download()
                updater.shutdown()
            self.assertEqual(updater.status()["state"], "available")
            self.assertEqual(updater.status()["received"], 0)
            self.assertEqual(list((root / "updates").iterdir()), [])
            with patch("app.updater._open", return_value=io.BytesIO(self.binary)):
                updater.download()
                updater.shutdown()
            artifact = next((root / "updates").glob("download-*/*.exe"))
            artifact.write_bytes(b"incorrect data")
            with self.assertRaises(UpdateError):
                updater.prepare_install()
            self.assertEqual(updater.status()["state"], "available")

    def test_backup_keeps_committed_wal_content(self):
        with tempfile.TemporaryDirectory() as temporary:
            library = Path(temporary)
            original = sqlite3.connect(library / "library.db")
            try:
                original.execute("PRAGMA journal_mode=WAL")
                original.execute("CREATE TABLE test (value TEXT)")
                original.execute("INSERT INTO test VALUES ('kept')")
                original.commit()
                backup = backup_database(library, self.build.version)
                restored = sqlite3.connect(backup)
                try:
                    self.assertEqual(restored.execute("SELECT value FROM test").fetchone(), ("kept",))
                finally:
                    restored.close()
            finally:
                original.close()

    def test_check_requests_are_serialized_and_publish_only_their_own_result(self):
        with tempfile.TemporaryDirectory() as temporary:
            updater = DesktopUpdater(self.build, Path(temporary), threading.Event(), installed=True)
            entered = threading.Event()
            release = threading.Event()

            def check(_build):
                entered.set()
                release.wait(2)
                return Update(self.version, len(self.binary), self.digest, "")

            with patch("app.updater.find_update", side_effect=check) as find:
                self.assertEqual(updater.check()["state"], "checking")
                self.assertTrue(entered.wait(2))
                updater.check()
                self.assertEqual(find.call_count, 1)
                release.set()
                updater.shutdown()
                self.assertEqual(updater.status()["state"], "available")

    def test_duplicate_download_and_check_do_not_interrupt_active_download(self):
        with tempfile.TemporaryDirectory() as temporary:
            stop = threading.Event()
            updater = DesktopUpdater(self.build, Path(temporary), stop, installed=True)
            update = Update(self.version, len(self.binary), self.digest, "")
            with patch("app.updater.find_update", return_value=update):
                updater.check()
                updater.shutdown()

            entered = threading.Event()
            release = threading.Event()

            def open_installer(_url):
                entered.set()
                release.wait(2)
                return io.BytesIO(self.binary)

            with patch("app.updater._open", side_effect=open_installer) as download:
                self.assertEqual(updater.download()["state"], "downloading")
                try:
                    self.assertTrue(entered.wait(2))
                    self.assertEqual(updater.download()["state"], "downloading")
                    self.assertEqual(updater.check()["latest"], self.version)
                    stop.set()
                finally:
                    release.set()
                    updater.shutdown()
                download.assert_called_once()
            self.assertEqual(updater.status()["state"], "available")
            self.assertEqual(updater.status()["received"], 0)
            self.assertEqual(list((Path(temporary) / "updates").iterdir()), [])
