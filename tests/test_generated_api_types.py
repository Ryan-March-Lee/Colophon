"""Protect the committed OpenAPI and frontend declaration generation workflow."""

from __future__ import annotations

import importlib.metadata
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

try:
    import tomllib
except ModuleNotFoundError:  # Python below 3.11 cannot read the lock file.
    tomllib = None

from app import API_REVISION
from app.main import app
from scripts.generate_api_types import (
    OPENAPI_PATH,
    REVISION_PATH,
    ROOT,
    TYPES_PATH,
    TypeGenerationError,
    check_artifacts,
    render_artifacts,
    render_operations,
    render_paths,
    render_types,
    schema_to_ts,
)


GENERATOR_DEPENDENCIES = ("fastapi", "pydantic", "starlette")


def locked_generator_versions():
    """The OpenAPI-shaping dependency versions pinned by uv.lock."""
    if tomllib is None:
        return None
    try:
        lock = tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    versions = {}
    for package in lock.get("package", []):
        if package.get("name") in GENERATOR_DEPENDENCIES and package.get("version"):
            versions[package["name"]] = package["version"]
    return versions or None


def generator_environment_notes():
    """Why this interpreter cannot authoritatively check the committed artifacts."""
    notes = []
    expected = locked_generator_versions()
    if expected:
        for name, version in expected.items():
            try:
                installed = importlib.metadata.version(name)
            except importlib.metadata.PackageNotFoundError:
                notes.append(f"{name} is not installed")
            else:
                if installed != version:
                    notes.append(f"{name} {installed} is not the locked {version}")
    else:
        notes.append("the uv.lock dependency set could not be read")
    if sys.version_info < (3, 13):
        notes.append(f"Python {sys.version.split()[0]} is below the required 3.13")
    return notes


# The committed OpenAPI artifact is byte-for-byte output of the uv-locked
# dependency set. An interpreter with other FastAPI/Pydantic versions produces a
# slightly different document (`format: binary` on multipart fields), so the
# artifact check only runs where it can be authoritative.
GENERATOR_ENVIRONMENT_NOTES = generator_environment_notes()
requires_locked_environment = unittest.skipIf(
    bool(GENERATOR_ENVIRONMENT_NOTES),
    "The committed OpenAPI artifact tracks the uv-locked dependency set; run the tests with "
    f"`uv run python -m unittest discover -s tests`. ({'; '.join(GENERATOR_ENVIRONMENT_NOTES)})",
)


class GeneratedApiTypesTests(unittest.TestCase):
    @requires_locked_environment
    def test_committed_artifacts_match_the_live_openapi_document(self):
        artifacts = render_artifacts(app.openapi(), API_REVISION)
        self.assertEqual(set(artifacts), {OPENAPI_PATH, TYPES_PATH, REVISION_PATH})
        self.assertEqual(check_artifacts(artifacts), [])

    @requires_locked_environment
    def test_generation_is_byte_for_byte_reproducible(self):
        first = render_artifacts(app.openapi(), API_REVISION)
        second = render_artifacts(app.openapi(), API_REVISION)
        self.assertEqual(first, second)
        for path, content in first.items():
            with self.subTest(path=path.name):
                self.assertEqual(path.read_bytes(), content.encode("utf-8"))

    def test_generated_revision_is_the_exact_backend_integer(self):
        rendered = REVISION_PATH.read_text(encoding="utf-8")
        self.assertIn(f"export const API_REVISION = {API_REVISION};", rendered)
        self.assertIn("Do not edit manually.", rendered)

    def test_every_openapi_component_has_a_declaration(self):
        rendered = TYPES_PATH.read_text(encoding="utf-8")
        components = app.openapi()["components"]["schemas"]
        for name in components:
            with self.subTest(component=name):
                self.assertRegex(rendered, rf"export (?:interface|type) {name}\b")

    def test_check_detects_missing_and_stale_artifacts(self):
        with tempfile.TemporaryDirectory(prefix="colophon-types-check-") as directory:
            path = Path(directory) / "schema.d.ts"
            self.assertEqual(check_artifacts({path: "current"}), [path])
            path.write_bytes(b"stale")
            self.assertEqual(check_artifacts({path: "current"}), [path])
            path.write_bytes(b"current")
            self.assertEqual(check_artifacts({path: "current"}), [])

    def test_generated_paths_preserve_literals_and_template_parameters(self):
        document = {
            "paths": {
                "/api/items": {},
                "/api/items/{item_id}": {},
                "/api/items/{item_id}/tags": {},
            }
        }
        rendered = "\n".join(render_paths(document))
        self.assertIn("export type ApiPath = `/api/items`;", rendered)
        self.assertIn("export type ApiDynamicPath = `/api/items/${ApiRouteParameter}`", rendered)
        self.assertIn("`/api/items/${ApiRouteParameter}/tags`;", rendered)
        self.assertIn("export type ApiRouteTemplate = `/api/items`", rendered)
        self.assertIn("`/api/items/{item_id}/tags`;", rendered)
        self.assertIn("`${ApiPath | ApiDynamicPath}?${string}`", rendered)

    def test_path_generation_rejects_missing_or_non_string_paths(self):
        with self.assertRaises(TypeGenerationError):
            render_paths({})
        with self.assertRaises(TypeGenerationError):
            render_paths({"paths": {1: {}}})

    def test_operation_generation_associates_method_body_and_response(self):
        document = {
            "paths": {
                "/api/example": {
                    "get": {"responses": {"200": {"content": {"application/json": {
                        "schema": {"$ref": "#/components/schemas/ExampleOut"},
                    }}}}},
                    "post": {
                        "requestBody": {"required": True, "content": {"application/json": {
                            "schema": {"$ref": "#/components/schemas/ExampleIn"},
                        }}},
                        "responses": {"200": {"content": {"application/json": {
                            "schema": {"$ref": "#/components/schemas/ExampleOut"},
                        }}}},
                    },
                },
                "/api/items/{item_id}": {
                    "patch": {
                        "requestBody": {"required": True, "content": {"application/json": {
                            "schema": {"type": "object", "properties": {"starred": {"type": "boolean"}}},
                        }}},
                        "responses": {"200": {"content": {"application/json": {
                            "schema": {"$ref": "#/components/schemas/ExampleOut"},
                        }}}},
                    },
                },
            },
        }
        rendered = "\n".join(render_operations(document, {"ExampleIn", "ExampleOut"}))
        self.assertIn('"/api/example": {', rendered)
        self.assertIn("GET: { body?: never; response: ExampleOut };", rendered)
        self.assertIn("POST: { body: ExampleIn; response: ExampleOut };", rendered)
        self.assertIn("[P in `/api/items/${ApiRouteParameter}`]", rendered)
        self.assertIn("PATCH: { body: {", rendered)
        self.assertIn("starred?: boolean;", rendered)

    def test_types_preserve_required_nullable_union_and_extension_shapes(self):
        document = {
            "paths": {"/api/example": {}},
            "components": {
                "schemas": {
                    "ExampleOut": {
                        "type": "object",
                        "additionalProperties": True,
                        "required": ["id", "status", "maybe"],
                        "properties": {
                            "id": {"type": "string"},
                            "status": {"type": "string", "enum": ["ready", "waiting"]},
                            "maybe": {
                                "anyOf": [
                                    {"$ref": "#/components/schemas/NestedOut"},
                                    {"type": "null"},
                                ],
                            },
                            "tags": {"type": "array", "items": {"type": "string"}},
                            "note": {"type": "string"},
                        },
                    },
                    "NestedOut": {
                        "type": "object",
                        "required": ["value"],
                        "properties": {"value": {"type": "integer"}},
                    },
                },
            },
        }
        rendered = render_types(document)
        self.assertIn('status: "ready" | "waiting";', rendered)
        self.assertIn("maybe: NestedOut | null;", rendered)
        self.assertIn("tags?: Array<string>;", rendered)
        self.assertIn("note?: string;", rendered)
        self.assertIn("[key: string]: unknown;", rendered)
        self.assertIn("Do not edit manually.", rendered)

    def test_binary_upload_schemas_become_blobs(self):
        self.assertEqual(
            schema_to_ts(
                {"type": "string", "contentMediaType": "application/octet-stream"},
                set(),
            ),
            "Blob",
        )
        self.assertEqual(
            schema_to_ts(
                {
                    "type": "array",
                    "items": {"type": "string", "format": "binary"},
                },
                set(),
            ),
            "Array<Blob>",
        )

    def test_unknown_structural_keywords_fail_instead_of_being_dropped(self):
        with self.assertRaisesRegex(TypeGenerationError, "patternProperties"):
            schema_to_ts(
                {"type": "object", "patternProperties": {"^x-": {"type": "string"}}},
                set(),
            )

    @requires_locked_environment
    def test_cli_check_does_not_touch_the_configured_library(self):
        with tempfile.TemporaryDirectory(prefix="colophon-types-test-") as directory:
            library = Path(directory) / "library"
            env = os.environ.copy()
            env["COLOPHON_LIBRARY"] = str(library)
            result = subprocess.run(
                [sys.executable, "scripts/generate_api_types.py", "--check"],
                cwd=ROOT,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn("artifacts are current", result.stdout)
            self.assertFalse(library.exists())


if __name__ == "__main__":
    unittest.main()
