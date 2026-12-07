"""文献与标签响应模型：保持 repo 的 JSON 形状，并覆盖空值和完整数据。"""

from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api.deps import get_db
from app.api.schemas import ItemOut, TagTreeOut
from app.main import app


def complete_item() -> dict:
    return {
        "id": "itm_1",
        "title": "A complete paper",
        "authors": ["Alice Smith", "Bob Jones"],
        "venue": "Journal of Tests",
        "doi": "10.1000/example",
        "arxivId": "2601.00001",
        "url": "https://example.com/paper",
        "abstract": "Paper abstract.",
        "note": "Reading notes.",
        "year": 2026,
        "starred": True,
        "addedAt": "2026-12-07T00:00:00+00:00",
        "needsReview": False,
        "hasFile": True,
        "fileName": "paper.pdf",
        "missing": [],
        "tags": {
            "year": ["2026"],
            "author": ["Alice Smith", "Bob Jones"],
            "org": ["Example University"],
            "topic": ["Amplifiers", "Unfiled topic"],
        },
        "topicIds": ["tag_1", "tag_2"],
        "topicGroups": ["grp_1", None],
    }


class ItemTagResponseContractTests(unittest.TestCase):
    def setUp(self):
        app.dependency_overrides[get_db] = lambda: None
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.pop(get_db, None)
        self.client.close()

    def test_empty_item_list_keeps_existing_shape(self):
        with patch("app.api.items.repo.list_items", return_value=[]):
            response = self.client.get("/api/items")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"items": [], "total": 0})

    def test_complete_item_list_and_detail_match_repo_payload(self):
        item = complete_item()
        with patch("app.api.items.repo.list_items", return_value=[item]):
            response = self.client.get("/api/items")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"items": [item], "total": 1})

        with patch("app.api.items.repo.get_item", return_value=item):
            response = self.client.get("/api/items/itm_1")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), item)

    def test_item_with_missing_optional_metadata_has_explicit_nullable_defaults(self):
        item = {
            "id": "itm_minimal",
            "title": "Metadata not filled in",
            "addedAt": "2026-12-07T00:00:00+00:00",
            "abstract": None,
            "year": None,
            "tags": {"topic": ["Unfiled topic"]},
            "topicIds": ["tag_2"],
            "topicGroups": [None],
        }
        with patch("app.api.items.repo.get_item", return_value=item):
            response = self.client.get("/api/items/itm_minimal")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertIsNone(payload["abstract"])
        self.assertIsNone(payload["year"])
        self.assertEqual(payload["authors"], [])
        self.assertEqual(payload["tags"], {
            "year": [], "author": [], "org": [], "topic": ["Unfiled topic"],
        })
        self.assertEqual(payload["missing"], [])
        self.assertEqual(payload["topicGroups"], [None])
        self.assertFalse(payload["hasFile"])

        # 可选字段整体缺省时也保持可序列化，并明确输出 null / 空列表。
        minimal = {"id": "itm_minimal", "title": "Minimal", "addedAt": item["addedAt"]}
        with patch("app.api.items.repo.get_item", return_value=minimal):
            response = self.client.get("/api/items/itm_minimal")
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()["abstract"])
        self.assertEqual(response.json()["authors"], [])

    def test_item_extension_fields_are_preserved(self):
        item = {**complete_item(), "futureField": {"source": "extension"}}
        validated = ItemOut.model_validate(item)
        self.assertEqual(validated.model_dump(mode="json")["futureField"], item["futureField"])

    def test_empty_tag_tree_keeps_existing_shape(self):
        empty = {"groups": [], "unfiled": [], "total": 0, "unfiledCount": 0}
        with patch("app.api.tags.repo.list_tag_groups", return_value=empty):
            response = self.client.get("/api/tags")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), empty)

    def test_complete_tag_tree_matches_repo_payload(self):
        tree = {
            "groups": [{
                "id": "grp_1",
                "name": "Amplifiers",
                "color": "#1c7566",
                "position": 0,
                "tags": [{
                    "id": "tag_1", "name": "Doherty", "color": "",
                    "definition": "A power amplifier architecture.", "count": 2,
                }],
                "count": 1,
            }],
            "unfiled": [{
                "id": "tag_2", "name": "Unfiled topic", "color": "",
                "definition": "", "count": 1, "group_id": None,
            }],
            "total": 2,
            "unfiledCount": 1,
        }
        with patch("app.api.tags.repo.list_tag_groups", return_value=tree):
            response = self.client.get("/api/tags")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), tree)
        self.assertNotIn("group_id", response.json()["groups"][0]["tags"][0])
        self.assertIsNone(response.json()["unfiled"][0]["group_id"])

    def test_unexpected_tag_fields_are_rejected_instead_of_silently_dropped(self):
        with self.assertRaises(ValidationError):
            TagTreeOut.model_validate({
                "groups": [], "unfiled": [], "total": 0, "unfiledCount": 0,
                "futureField": True,
            })


if __name__ == "__main__":
    unittest.main()
