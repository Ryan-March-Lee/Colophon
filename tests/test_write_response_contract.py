"""文献与标签写入响应模型：复用固定结构，不改变成功或错误载荷。"""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.api.deps import get_db
from app.api.schemas import ItemOut
from app.main import app


def item_payload():
    return {
        "id": "itm_1", "title": "A paper", "authors": [], "venue": "", "doi": "",
        "arxivId": "", "url": "", "abstract": None, "note": "", "year": None,
        "starred": True, "addedAt": "2026-12-07T00:00:00+00:00", "needsReview": False,
        "hasFile": False, "fileName": "", "missing": [],
        "tags": {"year": [], "author": [], "org": [], "topic": []},
        "topicIds": [], "topicGroups": [],
    }


class WriteResponseContractTests(unittest.TestCase):
    def setUp(self):
        self.conn = MagicMock()
        app.dependency_overrides[get_db] = lambda: self.conn
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.pop(get_db, None)
        self.client.close()

    def test_item_patch_fields_and_tag_writes_keep_item_shape(self):
        item = item_payload()
        with patch("app.api.items.repo.patch_item", return_value=item):
            response = self.client.patch("/api/items/itm_1", json={"starred": True})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), item)

        with patch("app.api.items.repo.patch_fields", return_value=item):
            response = self.client.patch("/api/items/itm_1/fields", json={"title": "A paper"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), item)

        with patch("app.api.tags.repo.add_tag", return_value=item):
            response = self.client.post("/api/items/itm_1/tags", json={"facet": "topic", "name": "Tests"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), item)

        with patch("app.api.tags.repo.remove_tag", return_value=item):
            response = self.client.delete("/api/items/itm_1/tags", params={"facet": "topic", "name": "Tests"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), item)

    def test_attachment_and_delete_keep_status_specific_results(self):
        attached = {"status": "attached", "item_id": "itm_1", "filename": "paper.pdf"}
        with patch("app.api.items.repo.attach_pdf", return_value=attached):
            response = self.client.post("/api/items/itm_1/file", files={"file": ("paper.pdf", b"%PDF fixture")})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), attached)

        deleted = {"ok": True, "filesDeleted": 1}
        with (
            patch("app.api.items.is_local_request", return_value=True),
            patch("app.api.items.repo.delete_item", return_value=deleted),
        ):
            response = self.client.delete(
                "/api/items/itm_1", headers={"X-Colophon-Delete": "permanent"},
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), deleted)

    def test_flat_tags_and_group_actions_keep_existing_payloads(self):
        tag = {"id": "tag_1", "name": "Tests", "color": "", "definition": "", "count": 2}
        with patch("app.api.tags.repo.list_tags", return_value=[tag]):
            response = self.client.get("/api/tags/flat")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"tags": [tag], "total": 1})

        with patch("app.api.tags.repo.ensure_tag_group", return_value="grp_1"):
            response = self.client.post("/api/groups", json={"name": "  Tests  "})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"id": "grp_1", "name": "Tests"})

        with patch("app.api.tags.repo.delete_tag_group", return_value=2):
            response = self.client.delete("/api/groups/grp_1")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": True, "movedToUnfiled": 2})

    def test_assignment_definition_rename_and_delete_keep_existing_payloads(self):
        assignment = {"tag_id": "tag_1", "group_id": None}
        with patch("app.api.tags.repo.set_tag_group", return_value=assignment):
            response = self.client.post("/api/groups/assign", json={"tag_id": "tag_1"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), assignment)

        definition = {"tag_id": "tag_1", "definition": "A test concept"}
        with patch("app.api.tags.repo.set_tag_definition", return_value=definition):
            response = self.client.patch("/api/tags/tag_1/definition", json={"definition": "A test concept"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), definition)

        source = {"id": "tag_1", "name": "Tests", "definition": "", "group_id": None, "group_name": None}
        plan = {
            "action": "rename", "source": source, "target": None,
            "name": "Testing", "item_count": 2, "token": "c" * 64,
        }
        with patch("app.api.tags.repo.rename_tag", return_value=(plan, True)):
            response = self.client.patch("/api/tags/tag_1/rename", json={"name": "Testing", "token": "c" * 64})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), plan)

        with patch("app.api.tags.repo.delete_tag", return_value=(2, True)):
            response = self.client.delete("/api/tags/tag_1", params={"expected_count": 2})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": True, "affectedItems": 2})

    def test_import_queue_and_health_reuse_named_models(self):
        item = item_payload()
        with patch("app.api.items.repo.import_queue", return_value=[item]):
            response = self.client.get("/api/import/queue")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"items": [item], "total": 1})
        self.assertEqual(ItemOut.model_validate(item).model_dump(mode="json"), item)

        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(set(payload), {"ok", "app", "version", "apiRevision", "startupId"})
        self.assertIs(type(payload["apiRevision"]), int)


if __name__ == "__main__":
    unittest.main()
