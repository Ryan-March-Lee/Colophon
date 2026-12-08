"""Local static directory configuration for the FastAPI service (phase 3, step 3.4)."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import textwrap
import unittest
from unittest.mock import patch

from app.main import WEB, resolve_web_dir


ROOT = Path(__file__).resolve().parents[1]


class StaticDirectoryTests(unittest.TestCase):
    def test_application_uses_the_bundled_web_directory_by_default(self):
        self.assertEqual(WEB, (ROOT / "web").resolve())

    def test_unset_or_empty_override_keeps_the_default_web_directory(self):
        default = ROOT / "web"
        for value in (None, "", "   "):
            with self.subTest(value=value), patch.dict(os.environ, {}, clear=True):
                if value is not None:
                    os.environ["COLOPHON_WEB_DIR"] = value
                self.assertEqual(resolve_web_dir(default), default.resolve())

    def test_relative_override_is_resolved_against_the_working_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            web = Path(tmp) / "release"
            web.mkdir()
            with patch.dict(os.environ, {"COLOPHON_WEB_DIR": "release"}):
                previous = Path.cwd()
                try:
                    os.chdir(tmp)
                    self.assertEqual(resolve_web_dir(), web.resolve())
                finally:
                    os.chdir(previous)

    def test_missing_directory_fails_with_the_configuration_name_and_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing = Path(tmp) / "missing"
            with patch.dict(os.environ, {"COLOPHON_WEB_DIR": str(missing)}):
                with self.assertRaises(FileNotFoundError) as caught:
                    resolve_web_dir()
            self.assertIn("COLOPHON_WEB_DIR", str(caught.exception))
            self.assertIn(str(missing.resolve()), str(caught.exception))

    def test_file_and_remote_url_are_rejected(self):
        with tempfile.NamedTemporaryFile() as tmp:
            cases = [
                (tmp.name, FileNotFoundError),
                ("https://example.com/web", ValueError),
                ("file:///tmp/web", ValueError),
            ]
            for value, error in cases:
                with self.subTest(value=value), patch.dict(os.environ, {"COLOPHON_WEB_DIR": value}):
                    with self.assertRaises(error):
                        resolve_web_dir()

    def test_service_serves_page_static_file_and_favicon_from_release_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            web = root / "release"
            web.mkdir()
            (web / "index.html").write_text("<html>release entry</html>", encoding="utf-8")
            (web / "app.mjs").write_text("export const release = true;", encoding="utf-8")
            (web / "favicon.ico").write_bytes(b"icon")
            env = dict(os.environ, COLOPHON_WEB_DIR=str(web), COLOPHON_LIBRARY=str(root / "library"),
                       PYTHONIOENCODING="utf-8")
            script = textwrap.dedent("""
                import json
                from fastapi.testclient import TestClient
                from app.main import WEB, app

                client = TestClient(app)
                page = client.get("/")
                asset = client.get("/static/app.mjs")
                icon = client.get("/favicon.ico")
                health = client.get("/api/health")
                print(json.dumps({
                    "web": str(WEB),
                    "page": [page.status_code, page.text, page.headers.get("cache-control")],
                    "asset": [asset.status_code, asset.text, asset.headers.get("cache-control")],
                    "icon": [icon.status_code, icon.content.hex()],
                    "health": [health.status_code, health.json()["ok"]],
                }))
            """)
            result = subprocess.run(
                [sys.executable, "-c", script], cwd=ROOT, env=env,
                capture_output=True, text=True, encoding="utf-8", timeout=60,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            data = json.loads(result.stdout)
            self.assertEqual(data["web"], str(web.resolve()))
            self.assertEqual(data["page"], [200, "<html>release entry</html>", "no-store, must-revalidate"])
            self.assertEqual(data["asset"], [200, "export const release = true;", "no-store, must-revalidate"])
            self.assertEqual(data["icon"], [200, b"icon".hex()])
            self.assertEqual(data["health"], [200, True])

    def test_invalid_override_prevents_application_import(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ, COLOPHON_WEB_DIR=str(Path(tmp) / "missing"),
                       COLOPHON_LIBRARY=str(Path(tmp) / "library"), PYTHONIOENCODING="utf-8")
            result = subprocess.run(
                [sys.executable, "-c", "import app.main"], cwd=ROOT, env=env,
                capture_output=True, text=True, encoding="utf-8", timeout=60,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("COLOPHON_WEB_DIR", result.stderr)
            self.assertIn("不存在或不是目录", result.stderr)


if __name__ == "__main__":
    unittest.main()
