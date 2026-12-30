"""导入、分享与文件列表响应模型：保持按状态区分的结果形状。"""

from __future__ import annotations

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from pydantic import TypeAdapter, ValidationError

from app.api.deps import get_db
from app.api.schemas import AttachPdfOut, ImportResultsOut
from app.main import app


class ImportShareResponseContractTests(unittest.TestCase):
    def setUp(self):
        app.dependency_overrides[get_db] = lambda: None
        from app.api.local import require_local_browser
        app.dependency_overrides[require_local_browser] = lambda: None
        self.client = TestClient(app)

    def tearDown(self):
        from app.api.local import require_local_browser
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(require_local_browser, None)
        self.client.close()

    def test_upload_import_preserves_each_status_specific_payload(self):
        results = [
            {"status": "imported", "item_id": "itm_new", "title": "New paper", "filename": "new.pdf"},
            {"status": "attached", "item_id": "itm_existing", "filename": "attached.pdf"},
            {"status": "duplicate", "item_id": "itm_original", "filename": "duplicate.pdf"},
            {"status": "error", "reason": "不是有效的 PDF", "filename": "bad.pdf"},
        ]
        with patch("app.api.imports.repo.import_pdf", side_effect=results):
            response = self.client.post("/api/import", files=[
                ("files", (f"{index}.pdf", b"fixture")) for index in range(4)
            ])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            "total": 4, "imported": 1, "attached": 1, "duplicates": 1,
            "errors": [results[-1]], "results": results,
        })

    def test_path_import_empty_result_and_error_result_shapes(self):
        root = MagicMock()
        root.is_dir.return_value = True
        with (
            patch("app.api.imports.local_path", return_value=root),
            patch("app.api.imports._walk_pdfs", return_value=[]),
        ):
            response = self.client.post("/api/import/paths", json={"folder": "fixture"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            "total": 0, "imported": 0, "attached": 0, "duplicates": 0,
            "errors": [], "results": [],
        })

        results = [{"status": "error", "reason": "不是可导入的本地 PDF 文件", "filename": "bad.pdf"}]
        with patch("app.api.imports.repo.import_pdf", side_effect=results):
            response = self.client.post("/api/import/paths", json={"paths": ["bad.pdf"]})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["results"], results)
        self.assertEqual(response.json()["errors"], results)

    def test_import_models_reject_mixed_status_fields(self):
        with self.assertRaises(ValidationError):
            ImportResultsOut.model_validate({
                "total": 1, "imported": 1, "attached": 0, "duplicates": 0, "errors": [],
                "results": [{"status": "imported", "item_id": "itm_1", "filename": "a.pdf"}],
            })
        for status_payload in (
            {"status": "attached", "item_id": "itm_1", "filename": "a.pdf"},
            {"status": "exists", "item_id": "itm_1"},
            {"status": "duplicate", "item_id": "itm_2", "filename": "a.pdf"},
        ):
            with self.subTest(status=status_payload["status"]):
                validated = TypeAdapter(AttachPdfOut).validate_python(status_payload)
                self.assertEqual(validated.model_dump(), status_payload)

    def test_share_import_keeps_preview_and_confirmation_fields(self):
        result = {
            "token": "b" * 64, "added": 1, "merged": 2, "hasNotes": True,
            "conflicts": [{"title": "Existing paper", "reason": "DOI 已存在"}],
            "pdfs": 3, "pdfsAttached": 2,
        }
        with TemporaryDirectory() as directory:
            source = Path(directory) / "share.colophon.json"
            source.write_text("{}", encoding="utf-8")
            with patch("app.api.share.sharing.import_package", return_value=result):
                response = self.client.post("/api/share/import", json={"path": str(source)})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), result)

    def test_file_listing_preserves_root_and_directory_shapes(self):
        roots = [{"name": "主目录", "path": "/home", "kind": "home"}]
        with patch("app.api.fs._fs_roots", return_value=roots):
            response = self.client.get("/api/fs/list")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            "path": "", "parent": None, "roots": roots,
            "dirs": [], "files": [], "truncated": False,
        })

        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "paper.pdf").write_bytes(b"fixture")
            (root / "notes.txt").write_text("ignored", encoding="utf-8")
            (root / "subfolder").mkdir()
            response = self.client.get("/api/fs/list", params={"path": directory})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            "path": str(root), "parent": str(root.parent), "roots": [],
            "dirs": [{"name": "subfolder", "path": str(root / "subfolder")}],
            "files": [{"name": "paper.pdf", "path": str(root / "paper.pdf")}],
            "truncated": False,
        })


if __name__ == "__main__":
    unittest.main()
