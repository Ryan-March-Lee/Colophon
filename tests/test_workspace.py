import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import workspace


class WorkspaceMigrationTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.store = workspace.WorkspaceStore(self.root / "settings")
        self.source = self.root / "原书库"
        self.target = self.root / "新书库"
        schema = Path(__file__).resolve().parents[1] / "app" / "schema.sql"
        self.store.select(self.source, existing=False, schema=schema)
        (self.source / "files").mkdir()
        (self.source / "files" / "1.pdf").write_bytes(b"a" * 64)
        (self.source / "files" / "2.pdf").write_bytes(b"b" * 64)
        self.store.begin(self.source, self.target)

    def migrate(self, report=lambda **_progress: None, stopped=lambda: False):
        workspace.migrate(self.store, self.store.load(), report, stopped)

    def test_program_directory_rejects_new_library_but_allows_legacy_library(self):
        program = self.root / "Colophon"
        legacy = program / "library"
        legacy.mkdir(parents=True)
        (legacy / "library.db").write_bytes((self.source / "library.db").read_bytes())
        store = workspace.WorkspaceStore(self.root / "program-settings", program)
        with self.assertRaises(workspace.WorkspaceError):
            store.check_program_path(legacy, existing=True)
        portable = workspace.WorkspaceStore(self.root / "portable-settings", program, legacy_library=legacy)
        portable.check_program_path(legacy, existing=True)
        with self.assertRaises(workspace.WorkspaceError):
            portable.check_program_path(legacy)
        with self.assertRaises(workspace.WorkspaceError):
            store.check_program_path(program / "new-library")

    def confirm_started(self):
        state = self.store.load()
        state["job"]["phase"] = "cleanup"
        self.store.save(state)
        return state

    def test_pause_resumes_without_recopying_verified_files(self):
        stop = False

        def interrupt(**progress):
            nonlocal stop
            if progress.get("phase") == "复制文件" and progress["current"].endswith("2.pdf"):
                stop = True

        with self.assertRaises(workspace.Paused):
            self.migrate(interrupt, lambda: stop)
        self.assertEqual(self.store.load()["path"], str(self.source))
        self.assertFalse(self.target.exists())

        copied = set()

        def record(**progress):
            if progress["phase"] == "复制文件":
                copied.add(Path(progress["current"]).name)

        self.migrate(record)
        self.assertEqual(copied, {"2.pdf"})
        self.assertEqual(self.store.load()["path"], str(self.target))
        self.assertEqual((self.target / "files" / "2.pdf").read_bytes(), b"b" * 64)
        self.assertTrue((self.source / "library.db").is_file())
        with self.assertRaises(workspace.WorkspaceError):
            workspace.finish_cleanup(self.store, self.store.load(), lambda: False)
        workspace.finish_cleanup(self.store, self.confirm_started(), lambda: False)
        self.assertFalse((self.source / "library.db").exists())
        self.assertNotIn("job", self.store.load())

    def test_abandon_unfinished_migration_keeps_original(self):
        with self.assertRaises(workspace.Paused):
            self.migrate(stopped=lambda: True)
        partial = workspace._stage(self.store.load()["job"])
        self.assertTrue(partial.is_dir())
        self.store.abandon(self.store.load())
        self.assertFalse(partial.exists())
        self.assertEqual(self.store.active_path(self.store.load()), self.source)
        self.assertTrue((self.source / "files" / "1.pdf").is_file())

    def test_cleanup_preserves_changed_and_unmanaged_files(self):
        self.migrate()
        changed = self.source / "files" / "1.pdf"
        changed.write_bytes(b"c" * 64)
        unmanaged = self.source / "unrelated.txt"
        unmanaged.write_text("keep", encoding="utf-8")
        workspace.finish_cleanup(self.store, self.confirm_started(), lambda: False)
        self.assertTrue(changed.exists())
        self.assertTrue(unmanaged.exists())
        self.assertFalse((self.source / "files" / "2.pdf").exists())
        self.assertTrue(self.store.load()["notice"])

    def test_wal_content_is_in_migrated_database(self):
        connection = sqlite3.connect(self.source / "library.db")
        try:
            connection.execute("PRAGMA journal_mode = WAL")
            connection.execute("CREATE TABLE migration_probe (value TEXT)")
            connection.execute("INSERT INTO migration_probe VALUES ('saved')")
            connection.commit()
            self.migrate()
        finally:
            connection.close()
        connection = sqlite3.connect(self.target / "library.db")
        try:
            self.assertEqual(connection.execute("SELECT value FROM migration_probe").fetchone(), ("saved",))
        finally:
            connection.close()

    def test_low_space_can_resume(self):
        real = workspace.shutil.disk_usage(self.root)
        with patch.object(workspace.shutil, "disk_usage", return_value=real._replace(free=0)):
            with self.assertRaisesRegex(workspace.WorkspaceError, "空间不足"):
                self.migrate()
        self.assertEqual(self.store.load()["path"], str(self.source))
        self.migrate()
        self.assertEqual(self.store.load()["path"], str(self.target))

    def test_resume_rejects_a_replaced_target_parent(self):
        self.store.abandon(self.store.load())
        parent = self.root / "destination"
        parent.mkdir()
        self.store.begin(self.source, parent / "library")
        parent.rename(self.root / "disconnected")
        parent.mkdir()
        with self.assertRaisesRegex(workspace.WorkspaceError, "目标磁盘或上级文件夹已改变"):
            self.migrate()
        self.assertEqual(list(parent.iterdir()), [])
        self.assertEqual(self.store.active_path(self.store.load()), self.source)

    def test_resume_after_publish_before_path_is_saved(self):
        original_save = self.store.save

        def interrupt(state):
            if state["job"]["phase"] == "starting":
                raise OSError("interrupted before saving the new path")
            original_save(state)

        with patch.object(self.store, "save", side_effect=interrupt):
            with self.assertRaisesRegex(OSError, "interrupted"):
                self.migrate()
        self.assertEqual(self.store.load()["job"]["phase"], "ready")
        self.assertTrue((self.target / "files" / "1.pdf").exists())
        self.migrate()
        self.assertEqual(self.store.active_path(self.store.load()), self.target)
        self.assertTrue((self.source / "library.db").exists())
