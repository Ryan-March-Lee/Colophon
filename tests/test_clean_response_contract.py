"""整理响应模型：扫描候选与批量应用计数保持现有字段。"""

from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.api.deps import get_db
from app.main import app


class CleanResponseContractTests(unittest.TestCase):
    def setUp(self):
        app.dependency_overrides[get_db] = lambda: None
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.pop(get_db, None)
        self.client.close()

    def test_empty_scan_keeps_candidate_lists_and_totals(self):
        scan = {
            "authors": [], "orgs": [],
            "totals": {"authors": 0, "orgs": 0, "authorCandidates": 0, "orgCandidates": 0},
        }
        with patch("app.api.clean.clean.scan", return_value=scan):
            response = self.client.get("/api/clean/scan")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), scan)

    def test_scan_and_apply_keep_all_candidate_and_count_fields(self):
        candidate = {
            "id": "author_1", "name": "Jialin Cai1", "action": "auto",
            "suggest": "Jialin Cai", "reason": "尾随单位标记", "count": 2,
        }
        scan = {
            "authors": [candidate], "orgs": [],
            "totals": {"authors": 3, "orgs": 0, "authorCandidates": 1, "orgCandidates": 0},
        }
        with patch("app.api.clean.clean.scan", return_value=scan):
            response = self.client.get("/api/clean/scan")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), scan)

        applied = {
            "authorsRenamed": 1, "authorsDropped": 0,
            "orgsRenamed": 0, "orgsDropped": 0, "itemsTouched": 2,
        }
        with patch("app.api.clean.clean.apply", return_value=applied) as apply:
            response = self.client.post("/api/clean/apply", json={
                "authors": [{"id": "author_1", "action": "rename", "value": "Jialin Cai"}],
            })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), applied)
        apply.assert_called_once_with(
            None, author_ops=[{"id": "author_1", "action": "rename", "value": "Jialin Cai"}],
            org_ops=[],
        )


if __name__ == "__main__":
    unittest.main()
