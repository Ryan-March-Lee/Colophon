"""请求与响应模型命名、JSON 字段及序列化契约保护。"""

from __future__ import annotations

import inspect
import unittest

from pydantic import BaseModel, ValidationError

from app.api import schemas
from app.main import app


REQUEST_FIELDS = {
    "ItemPatchIn": {"starred", "note_md"},
    "TagEditIn": {"definition"},
    "TagRenameIn": {"name"},
    "TagRenameConfirmIn": {"name", "token"},
    "TagIn": {"facet", "name", "group_id", "group_name", "require_group_match"},
    "GroupIn": {"name", "color"},
    "GroupAssignIn": {"tag_id", "group_id", "group_name", "expected_group_id"},
    "MergeIn": {"facet", "from_name", "to_name"},
    "FieldsIn": {
        "title", "abstract", "year", "venue", "doi", "arxiv_id", "url", "authors", "orgs",
    },
    "MetadataRefreshIn": {"candidate", "token"},
    "FetchQueueIn": {"limit", "itemId"},
    "ImportPathsIn": {"paths", "folder"},
    "ShareExportIn": {"item_ids", "groups", "notes", "files"},
    "ShareImportIn": {"path", "token"},
    "AISettingsIn": {
        "baseUrl", "model", "apiKey", "clearKey", "contextTokens", "pdfMode",
    },
    "AskIn": {"question", "itemIds", "conversationId", "includeCitations"},
    "CleanOpIn": {"id", "action", "value"},
    "CleanApplyIn": {"authors", "orgs"},
}


RESPONSE_FIELDS = {
    "ItemTagsOut": {"year", "author", "org", "topic"},
    "ItemOut": {
        "id", "title", "authors", "venue", "doi", "arxivId", "url", "abstract",
        "note", "year", "starred", "addedAt", "needsReview", "hasFile", "fileName",
        "missing", "tags", "topicIds", "topicGroups",
    },
    "ItemListOut": {"items", "total"},
    "TagOut": {"id", "name", "color", "definition", "count"},
    "UnfiledTagOut": {"id", "name", "color", "definition", "count", "group_id"},
    "TagGroupOut": {"id", "name", "color", "position", "tags", "count"},
    "TagTreeOut": {"groups", "unfiled", "total", "unfiledCount"},
    "MetadataCandidateOut": {
        "title", "abstract", "year", "venue", "doi", "arxiv_id", "url", "authors", "orgs",
    },
    "MetadataMetaOut": {
        "source", "doi", "arxiv_id", "authors", "orgs", "title", "year", "venue", "url",
        "abstract", "patent", "conflict",
    },
    "MetadataAIInfoOut": {"used", "mode", "model", "error"},
    "MetadataNoIdAIInfoOut": {"used", "error"},
    "MetadataNoIdReportOut": {"status", "doi", "arxiv_id", "patent", "message", "missing", "ai"},
    "MetadataReportOut": {"status", "source", "meta", "missing", "patent", "message", "needsCheck", "ai"},
    "FetchMetadataOut": {"ok", "report", "item"},
    "MetadataChangeOut": {"field", "before", "after"},
    "MetadataRefreshPreviewOut": {"changes", "conflicts", "token", "candidate", "source", "found"},
    "MetadataRefreshOut": {"updated"},
    "MetadataQueueResultOut": {"id", "title", "status", "complete", "message"},
    "MetadataQueueFetchOut": {"total", "ok", "completed", "results"},
    "ImportedResultOut": {"status", "item_id", "title", "filename"},
    "AttachedResultOut": {"status", "item_id", "filename"},
    "DuplicateResultOut": {"status", "item_id", "filename"},
    "ImportErrorResultOut": {"status", "reason", "filename"},
    "ImportResultsOut": {"total", "imported", "attached", "duplicates", "errors", "results"},
    "AttachPdfExistsOut": {"status", "item_id"},
    "ShareConflictOut": {"title", "reason"},
    "ShareImportOut": {"token", "added", "merged", "conflicts", "hasNotes", "pdfs", "pdfsAttached"},
    "FSEntryOut": {"name", "path"},
    "FSRootOut": {"name", "path", "kind"},
    "FSListOut": {"path", "parent", "roots", "dirs", "files", "truncated"},
    "AISettingsOut": {"baseUrl", "model", "hasKey", "keyHint", "contextTokens", "pdfMode"},
    "AICitationOut": {"itemId", "title", "page", "kind"},
    "AICoverageOut": {
        "mode", "readCount", "pdf", "text", "partial", "abstract", "unavailable", "batchCount", "pdfFallback",
    },
    "StoredAICoverageOut": {
        "mode", "readCount", "pdf", "text", "partial", "abstract", "unavailable", "batchCount",
        "pdfFallback", "scopeCount",
    },
    "AIAskOut": {"conversationId", "answer", "citations", "scopeCount", "coverage", "model"},
    "ConversationScopeOut": {"itemIds", "count"},
    "ConversationCitationOut": {"itemId", "title", "page", "kind"},
    "ConversationMessageOut": {"role", "content", "citations", "model", "coverage", "createdAt"},
    "ConversationOut": {"id", "title", "scope", "createdAt", "messages"},
    "CleanCandidateOut": {"id", "name", "action", "suggest", "reason", "count"},
    "CleanTotalsOut": {"authors", "orgs", "authorCandidates", "orgCandidates"},
    "CleanScanOut": {"authors", "orgs", "totals"},
    "CleanApplyOut": {"authorsRenamed", "authorsDropped", "orgsRenamed", "orgsDropped", "itemsTouched"},
    "TagListOut": {"tags", "total"},
    "GroupOut": {"id", "name"},
    "GroupDeleteOut": {"ok", "movedToUnfiled"},
    "TagGroupAssignmentOut": {"tag_id", "group_id"},
    "TagDefinitionOut": {"tag_id", "definition"},
    "TagRenameSourceOut": {"id", "name", "definition", "group_id", "group_name"},
    "TagRenameOut": {"action", "source", "target", "name", "item_count", "token"},
    "TagDeleteOut": {"ok", "affectedItems"},
    "OkOut": {"ok"},
    "DeleteItemOut": {"ok", "filesDeleted"},
    "HealthOut": {"ok", "app", "version", "apiRevision", "startupId"},
}


class ApiSchemaContractTests(unittest.TestCase):
    def test_contract_models_declare_request_or_response_direction(self):
        models = [
            value for _, value in inspect.getmembers(schemas, inspect.isclass)
            if issubclass(value, BaseModel) and value.__module__ == schemas.__name__
        ]
        self.assertTrue(models)
        for model in models:
            with self.subTest(model=model.__name__):
                self.assertTrue(model.__name__.endswith(("In", "Out")))

    def test_response_models_strictly_reject_coerced_scalar_types(self):
        models = [
            value for _, value in inspect.getmembers(schemas, inspect.isclass)
            if issubclass(value, BaseModel) and value.__module__ == schemas.__name__
            and value.__name__.endswith("Out")
        ]
        for model in models:
            with self.subTest(model=model.__name__):
                self.assertTrue(model.model_config.get("strict"))
        with self.assertRaises(ValidationError):
            schemas.ItemOut.model_validate({
                "id": "itm_1", "title": "A paper", "addedAt": "2026-12-07", "year": "2026",
            })
        with self.assertRaises(ValidationError):
            schemas.CleanScanOut.model_validate({
                "authors": [], "orgs": [],
                "totals": {"authors": "1", "orgs": 0, "authorCandidates": 0, "orgCandidates": 0},
            })

    def test_request_json_field_names_remain_stable(self):
        components = app.openapi()["components"]["schemas"]
        for model_name, expected_fields in REQUEST_FIELDS.items():
            with self.subTest(model=model_name):
                actual_fields = set(components[model_name]["properties"])
                self.assertEqual(actual_fields, expected_fields)

    def test_response_json_field_names_remain_stable(self):
        components = app.openapi()["components"]["schemas"]
        for model_name, expected_fields in RESPONSE_FIELDS.items():
            with self.subTest(model=model_name):
                actual_fields = set(components[model_name]["properties"])
                self.assertEqual(actual_fields, expected_fields)

    def test_routes_use_response_models(self):
        expected_models = {
            ("/api/items", "get"): "ItemListOut",
            ("/api/items/{item_id}", "get"): "ItemOut",
            ("/api/items/{item_id}", "delete"): "DeleteItemOut",
            ("/api/items/{item_id}", "patch"): "ItemOut",
            ("/api/items/{item_id}/file", "post"): "AttachPdfOut",
            ("/api/import/queue", "get"): "ItemListOut",
            ("/api/items/{item_id}/fields", "patch"): "ItemOut",
            ("/api/tags", "get"): "TagTreeOut",
            ("/api/tags/flat", "get"): "TagListOut",
            ("/api/groups", "post"): "GroupOut",
            ("/api/groups/{group_id}", "delete"): "GroupDeleteOut",
            ("/api/groups/assign", "post"): "TagGroupAssignmentOut",
            ("/api/tags/{tag_id}/definition", "patch"): "TagDefinitionOut",
            ("/api/tags/{tag_id}/rename/preview", "post"): "TagRenameOut",
            ("/api/tags/{tag_id}/rename", "patch"): "TagRenameOut",
            ("/api/tags/{tag_id}", "delete"): "TagDeleteOut",
            ("/api/items/{item_id}/tags", "post"): "ItemOut",
            ("/api/items/{item_id}/tags", "delete"): "ItemOut",
            ("/api/merge", "post"): "OkOut",
            ("/api/items/{item_id}/metadata", "post"): "FetchMetadataOut",
            ("/api/items/{item_id}/metadata/refresh/preview", "post"): "MetadataRefreshPreviewOut",
            ("/api/items/{item_id}/metadata/refresh", "patch"): "MetadataRefreshOut",
            ("/api/import/queue/fetch", "post"): "MetadataQueueFetchOut",
            ("/api/settings/ai", "get"): "AISettingsOut",
            ("/api/settings/ai", "put"): "AISettingsOut",
            ("/api/ai/ask", "post"): "AIAskOut",
            ("/api/conversations/{conversation_id}", "get"): "ConversationOut",
            ("/api/import/paths", "post"): "ImportResultsOut",
            ("/api/import", "post"): "ImportResultsOut",
            ("/api/fs/list", "get"): "FSListOut",
            ("/api/share/import", "post"): "ShareImportOut",
            ("/api/clean/scan", "get"): "CleanScanOut",
            ("/api/clean/apply", "post"): "CleanApplyOut",
            ("/api/health", "get"): "HealthOut",
        }
        openapi = app.openapi()
        for (path, method), model_name in expected_models.items():
            with self.subTest(path=path, method=method):
                schema = openapi["paths"][path][method]["responses"]["200"]
                response_schema = schema["content"]["application/json"]["schema"]
                if path == "/api/items/{item_id}/file":
                    self.assertEqual(
                        {option["$ref"] for option in response_schema["anyOf"]},
                        {
                            "#/components/schemas/AttachedResultOut",
                            "#/components/schemas/AttachPdfExistsOut",
                            "#/components/schemas/DuplicateResultOut",
                        },
                    )
                else:
                    self.assertEqual(response_schema["$ref"], f"#/components/schemas/{model_name}")

    def test_every_json_response_has_a_named_model_and_streams_stay_unwrapped(self):
        openapi = app.openapi()
        stream_routes = {("/api/items/{item_id}/file", "get"), ("/api/share/export", "post")}
        for path, operations in openapi["paths"].items():
            for method, operation in operations.items():
                if method not in {"get", "post", "put", "patch", "delete"}:
                    continue
                with self.subTest(path=path, method=method):
                    if (path, method) in stream_routes:
                        continue
                    response = operation["responses"]["200"]
                    self.assertIn("content", response)
                    schema = response["content"]["application/json"]["schema"]
                    self.assertTrue(
                        "$ref" in schema
                        or (
                            bool(schema.get("anyOf"))
                            and all("$ref" in option for option in schema["anyOf"])
                        ),
                        schema,
                    )
        for path, method in stream_routes:
            with self.subTest(stream=path):
                schema = app.openapi()["paths"][path][method]["responses"]["200"]["content"]["application/json"]["schema"]
                self.assertEqual(schema, {})


if __name__ == "__main__":
    unittest.main()
