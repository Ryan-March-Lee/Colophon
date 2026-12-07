"""元数据响应模型：保留报告形态、可空字段和动态扩展。"""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api.deps import get_db
from app.api.schemas import MetadataRefreshPreviewOut
from app.main import app


class MetadataResponseContractTests(unittest.TestCase):
    def setUp(self):
        self.conn = MagicMock()
        self.conn.__enter__.return_value = self.conn
        app.dependency_overrides[get_db] = lambda: self.conn
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.pop(get_db, None)
        self.client.close()

    def test_no_id_fetch_keeps_early_report_shape_and_omits_item(self):
        report = {
            "status": "no-id",
            "doi": "",
            "arxiv_id": "",
            "patent": "",
            "message": "未找到 DOI 或 arXiv",
            "missing": ["doi", "arxiv_id"],
            "ai": {"used": False, "error": ""},
        }
        with (
            patch("app.api.metadata._resolve_current", return_value=({"title": "A paper", "doi": "", "arxiv_id": ""}, None)),
            patch("app.api.metadata.metadata_src.resolve", return_value=report),
        ):
            response = self.client.post("/api/items/itm_1/metadata")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": False, "report": report})

    def test_successful_fetch_preserves_optional_and_dynamic_metadata_fields(self):
        report = {
            "status": "ok",
            "source": "PDF 文本层 + Crossref",
            "meta": {
                "source": "PDF 文本层",
                "doi": "10.1000/example",
                "arxiv_id": "",
                "authors": ["Alice Smith"],
                "orgs": [],
                "title": "A paper",
                "year": None,
                "conflict": "itm_other",
                "patent": "US1234567",
            },
            "missing": ["abstract"],
            "patent": "",
            "message": "元数据已更新",
            "needsCheck": True,
            "ai": {"used": False, "mode": "", "model": "", "error": ""},
        }
        item = {
            "id": "itm_1", "title": "A paper",
            "addedAt": "2026-12-07T00:00:00+00:00",
        }
        with (
            patch("app.api.metadata._resolve_current", return_value=({"title": "A paper", "doi": "", "arxiv_id": ""}, None)),
            patch("app.api.metadata.metadata_src.resolve", return_value=report),
            patch("app.api.metadata.repo.apply_metadata", return_value=item),
        ):
            response = self.client.post("/api/items/itm_1/metadata")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["item"]["id"], "itm_1")
        self.assertEqual(payload["report"], {
            **report,
            "message": "元数据已更新（DOI / arXiv 已在另一条上，未重复写入）",
        })
        self.assertNotIn("abstract", payload["report"]["meta"])
        self.assertEqual(payload["report"]["meta"]["conflict"], "itm_other")

    def test_refresh_preview_keeps_only_supplied_candidate_fields(self):
        plan = {
            "changes": [
                {"field": "title", "before": "Old title", "after": "New title"},
                {"field": "year", "before": None, "after": 2026},
                {"field": "authors", "before": [], "after": ["Alice Smith"]},
            ],
            "conflicts": ["doi"],
            "token": "a" * 64,
        }
        raw_candidate = {"title": "New title", "year": 2026, "abstract": None}
        with (
            patch("app.api.metadata._resolve_current", return_value=({"title": "A paper", "doi": "", "arxiv_id": ""}, None)),
            patch("app.api.metadata.metadata_src.resolve", return_value={
                "status": "ok", "meta": raw_candidate, "source": "Crossref",
            }),
            patch("app.api.metadata.repo.metadata_refresh_plan", return_value=plan),
        ):
            response = self.client.post("/api/items/itm_1/metadata/refresh/preview")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            **plan,
            "candidate": {"title": "New title", "year": 2026},
            "source": "Crossref",
            "found": True,
        })

    def test_empty_candidate_stays_empty_and_unexpected_preview_field_is_rejected(self):
        validated = MetadataRefreshPreviewOut.model_validate({
            "changes": [], "conflicts": [], "token": "a" * 64,
            "candidate": {}, "source": "", "found": False,
        })
        self.assertEqual(validated.model_dump(exclude_unset=True)["candidate"], {})
        with self.assertRaises(ValidationError):
            MetadataRefreshPreviewOut.model_validate({
                "changes": [], "conflicts": [], "token": "a" * 64,
                "candidate": {}, "source": "", "found": False, "futureField": True,
            })

    def test_refresh_confirmation_and_empty_batch_keep_existing_payloads(self):
        with patch("app.api.metadata.repo.metadata_refresh_plan", return_value={
            "token": "a" * 64, "changes": [{"field": "title", "after": "New title"}],
        }):
            response = self.client.patch("/api/items/itm_1/metadata/refresh", json={
                "candidate": {"title": "New title"}, "token": "a" * 64,
            })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"updated": 1})

        self.conn.execute.return_value.fetchall.return_value = []
        response = self.client.post("/api/import/queue/fetch", json={})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            "total": 0, "ok": 0, "completed": 0, "results": [],
        })


if __name__ == "__main__":
    unittest.main()
