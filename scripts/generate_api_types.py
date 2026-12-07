"""Generate the committed OpenAPI document, frontend declarations and revision.

Run from the repository root with::

    python scripts/generate_api_types.py
    python scripts/generate_api_types.py --check

The generator intentionally uses only the Python standard library. It supports
the OpenAPI schema constructs used by Colophon and fails on unknown structural
keywords instead of silently dropping part of a contract.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
from pathlib import Path
from typing import Any, Mapping


ROOT = Path(__file__).resolve().parents[1]
OPENAPI_PATH = ROOT / "web" / "api" / "generated" / "openapi.json"
TYPES_PATH = ROOT / "web" / "api" / "generated" / "schema.d.ts"
REVISION_PATH = ROOT / "web" / "api" / "generated" / "revision.mjs"
COMPONENT_REF_PREFIX = "#/components/schemas/"
TS_NAME = re.compile(r"^[A-Za-z_$][A-Za-z0-9_$]*$")
HTTP_METHODS = ("get", "post", "put", "patch", "delete")

# Validation and annotation keywords do not change the TypeScript shape.
NON_STRUCTURAL_KEYWORDS = {
    "title",
    "description",
    "default",
    "examples",
    "example",
    "deprecated",
    "readOnly",
    "writeOnly",
    "discriminator",
    "xml",
    "externalDocs",
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "multipleOf",
    "minLength",
    "maxLength",
    "pattern",
    "format",
    "contentMediaType",
    "minItems",
    "maxItems",
    "uniqueItems",
    "minProperties",
    "maxProperties",
}
SUPPORTED_KEYWORDS = NON_STRUCTURAL_KEYWORDS | {
    "$ref",
    "type",
    "properties",
    "required",
    "additionalProperties",
    "items",
    "anyOf",
    "oneOf",
    "allOf",
    "enum",
    "const",
}


class TypeGenerationError(ValueError):
    """Raised when an OpenAPI schema cannot be represented safely."""


def _check_supported_keywords(schema: Mapping[str, Any]) -> None:
    unknown = set(schema) - SUPPORTED_KEYWORDS
    if unknown:
        names = ", ".join(sorted(unknown))
        raise TypeGenerationError(f"Unsupported OpenAPI schema keywords: {names}")


def _literal(value: Any) -> str:
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, (int, float)):
        return json.dumps(value, ensure_ascii=False, allow_nan=False)
    raise TypeGenerationError(f"Unsupported literal value: {value!r}")


def _union(parts: list[str]) -> str:
    unique = list(dict.fromkeys(part for part in parts if part))
    if not unique:
        return "unknown"
    if len(unique) == 1:
        return unique[0]
    return " | ".join(f"({part})" if " | " in part else part for part in unique)


def _property_name(name: str) -> str:
    return name if TS_NAME.fullmatch(name) else json.dumps(name, ensure_ascii=False)


def _object_body(
    schema: Mapping[str, Any],
    component_names: set[str],
    *,
    indent: str,
) -> list[str]:
    properties = schema.get("properties", {})
    required = set(schema.get("required", []))
    lines: list[str] = []
    for name in sorted(properties):
        value_type = schema_to_ts(properties[name], component_names)
        optional = "" if name in required else "?"
        lines.append(f"{indent}{_property_name(name)}{optional}: {value_type};")

    additional = schema.get("additionalProperties", False)
    if additional is True:
        lines.append(f"{indent}[key: string]: unknown;")
    elif isinstance(additional, dict):
        value_type = schema_to_ts(additional, component_names)
        lines.append(f"{indent}[key: string]: {value_type};")
    return lines


def _inline_object(schema: Mapping[str, Any], component_names: set[str]) -> str:
    properties = schema.get("properties", {})
    additional = schema.get("additionalProperties", False)
    if not properties:
        if additional is False:
            return "Record<string, never>"
        value_type = (
            schema_to_ts(additional, component_names)
            if isinstance(additional, dict)
            else "unknown"
        )
        return f"Record<string, {value_type}>"
    body = _object_body(schema, component_names, indent="  ")
    return "{\n" + "\n".join(body) + "\n}"


def schema_to_ts(schema: Mapping[str, Any], component_names: set[str]) -> str:
    """Translate one OpenAPI 3.1 schema into a TypeScript type expression."""

    _check_supported_keywords(schema)

    if "$ref" in schema:
        ref = schema["$ref"]
        if not isinstance(ref, str) or not ref.startswith(COMPONENT_REF_PREFIX):
            raise TypeGenerationError(f"Unsupported schema reference: {ref!r}")
        name = ref[len(COMPONENT_REF_PREFIX):]
        if name not in component_names:
            raise TypeGenerationError(f"Unknown schema component reference: {name}")
        return name

    if "const" in schema:
        return _literal(schema["const"])

    if "enum" in schema:
        values = schema["enum"]
        if not isinstance(values, list) or not values:
            raise TypeGenerationError("OpenAPI enum must be a non-empty array")
        return _union([_literal(value) for value in values])

    for keyword in ("anyOf", "oneOf"):
        if keyword in schema:
            options = schema[keyword]
            if not isinstance(options, list) or not options:
                raise TypeGenerationError(f"{keyword} must be a non-empty array")
            return _union([schema_to_ts(option, component_names) for option in options])

    if "allOf" in schema:
        parts = schema["allOf"]
        if not isinstance(parts, list) or not parts:
            raise TypeGenerationError("allOf must be a non-empty array")
        return " & ".join(f"({schema_to_ts(part, component_names)})" for part in parts)

    schema_type = schema.get("type")
    if isinstance(schema_type, list):
        if not schema_type:
            raise TypeGenerationError("OpenAPI type array must not be empty")
        return _union([
            schema_to_ts({**schema, "type": item}, component_names)
            for item in schema_type
        ])

    if schema_type == "null":
        return "null"
    if schema_type == "boolean":
        return "boolean"
    if schema_type == "integer" or schema_type == "number":
        return "number"
    if schema_type == "string":
        # FastAPI describes multipart uploads as binary strings. Browser callers
        # provide Blob/File values inside FormData rather than raw JSON strings.
        if (
            schema.get("format") == "binary"
            or schema.get("contentMediaType") == "application/octet-stream"
        ):
            return "Blob"
        return "string"
    if schema_type == "array":
        items = schema.get("items")
        if not isinstance(items, dict):
            raise TypeGenerationError("Array schema must define an items schema")
        return f"Array<{schema_to_ts(items, component_names)}>"
    if schema_type == "object" or "properties" in schema or "additionalProperties" in schema:
        return _inline_object(schema, component_names)

    if not schema or set(schema) <= NON_STRUCTURAL_KEYWORDS:
        return "unknown"
    raise TypeGenerationError(f"Unsupported OpenAPI schema: {dict(schema)!r}")


def render_paths(openapi: Mapping[str, Any]) -> list[str]:
    """Render the route literals used to type-check frontend request paths."""

    paths = openapi.get("paths", {})
    if not isinstance(paths, dict) or not paths:
        raise TypeGenerationError("OpenAPI document has no paths")
    for path in paths:
        if not isinstance(path, str):
            raise TypeGenerationError(f"OpenAPI path is not a string: {path!r}")

    def union(name: str, literals: list[str]) -> list[str]:
        if not literals:
            return [f"export type {name} = never;"]
        lines = []
        for index, literal in enumerate(literals):
            prefix = f"export type {name} =" if index == 0 else ""
            separator = ";" if index == len(literals) - 1 else " |"
            lines.append(f"{prefix} `{literal}`{separator}")
        return lines

    ordered = sorted(paths)
    static = [path for path in ordered if "{" not in path]
    templates = ordered
    dynamic = [re.sub(r"\{[^}]+\}", "${ApiRouteParameter}", path) for path in ordered if "{" in path]
    lines = [
        "/** Routes from the same OpenAPI document; do not edit manually. */",
        "/** Opaque single path segment produced by the checked API route builder. */",
        "export type ApiRouteParameter = string & {readonly __apiRouteParameter?: never};",
        "",
        "/** Static routes can be passed directly to the client. */",
        *union("ApiPath", static),
        "",
        "/** Dynamic routes must be built with buildApiPath, not interpolated by callers. */",
        *union("ApiDynamicPath", dynamic),
        "",
        "/** Route templates are validated before their parameters are substituted. */",
        *union("ApiRouteTemplate", templates),
        "",
        "/** Query strings are appended by the checked API route builder. */",
        "export type ApiRequestPath = ApiPath | ApiDynamicPath | `${ApiPath | ApiDynamicPath}?${string}`;",
        "",
        "/** Preserve the exact route produced by buildApiPath for operation-level checking. */",
        "export type ApiBuiltPathMap = {",
    ]
    for path in ordered:
        built = re.sub(r"\{[^}]+\}", "${ApiRouteParameter}", path)
        lines.append(f"  {json.dumps(path)}: `{built}`;")
    lines.extend([
        "};",
        "export type ApiBuiltPath<T extends ApiRouteTemplate> = ApiBuiltPathMap[T];",
    ])
    return lines


def _operation_schema(operation: Mapping[str, Any], component_names: set[str]) -> tuple[str | None, str, bool]:
    """Return the request body type, response type and request-body requirement."""

    request_body = operation.get("requestBody", {})
    if not isinstance(request_body, dict):
        raise TypeGenerationError("Operation requestBody must be an object")
    content = request_body.get("content", {})
    if not isinstance(content, dict):
        raise TypeGenerationError("Operation requestBody content must be an object")
    body_type = None
    if "multipart/form-data" in content:
        body_type = "FormData"
    elif "application/json" in content:
        body_type = schema_to_ts(content["application/json"].get("schema", {}), component_names)
    elif content:
        raise TypeGenerationError(f"Unsupported request content types: {sorted(content)}")

    responses = operation.get("responses", {})
    if not isinstance(responses, dict):
        raise TypeGenerationError("Operation responses must be an object")
    response = responses.get("200", {})
    if not isinstance(response, dict):
        raise TypeGenerationError("Operation 200 response must be an object")
    response_content = response.get("content", {})
    if not isinstance(response_content, dict):
        raise TypeGenerationError("Operation response content must be an object")
    response_type = "unknown"
    if "application/json" in response_content:
        response_type = schema_to_ts(response_content["application/json"].get("schema", {}), component_names)
    elif response_content:
        raise TypeGenerationError(f"Unsupported response content types: {sorted(response_content)}")
    return body_type, response_type, bool(request_body.get("required", False))


def render_operations(openapi: Mapping[str, Any], component_names: set[str]) -> list[str]:
    """Render path/method-aware request and response types from OpenAPI operations."""

    paths = openapi.get("paths", {})
    lines = [
        "/** HTTP methods supported by the generated API operation map. */",
        'export type ApiMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";',
        "",
        "/** Request and response contracts are associated with a path and HTTP method. */",
        "export type ApiOperationMap =",
    ]
    groups = []
    for path in sorted(paths):
        operations = paths[path]
        if not isinstance(operations, dict):
            raise TypeGenerationError(f"Path item must be an object: {path}")
        built = re.sub(r"\{[^}]+\}", "${ApiRouteParameter}", path)
        group = []
        for method in HTTP_METHODS:
            operation = operations.get(method)
            if operation is None:
                continue
            if not isinstance(operation, dict):
                raise TypeGenerationError(f"Operation must be an object: {method} {path}")
            body_type, response_type, body_required = _operation_schema(operation, component_names)
            optional = "" if body_required else "?"
            body = f"body{optional}: {body_type};" if body_type is not None else "body?: never;"
            group.append(f"    {method.upper()}: {{ {body} response: {response_type} }};")
        if not group:
            continue
        if "{" in path:
            groups.append("{ [P in `" + built + "`]: {\n" + "\n".join(group) + "\n  }; }")
        else:
            groups.append("{ " + json.dumps(path) + ": {\n" + "\n".join(group) + "\n  }; }")
    if not groups:
        return []
    lines.append("\n& ".join(groups) + ";")
    lines.extend([
        "",
        "",
        "export type ApiPathForMethod<M extends ApiMethod> = {",
        "  [P in keyof ApiOperationMap]: M extends keyof ApiOperationMap[P] ? P : never;",
        "}[keyof ApiOperationMap];",
        "export type ApiRequestPathForMethod<M extends ApiMethod> = ApiPathForMethod<M> | `${ApiPathForMethod<M>}?${string}`;",
        "type ApiStripQuery<P> = P extends `${infer Path}?${string}` ? Path : P;",
        "type ApiOperation<P, M extends ApiMethod> = ApiStripQuery<P> extends keyof ApiOperationMap",
        "  ? M extends keyof ApiOperationMap[ApiStripQuery<P>] ? ApiOperationMap[ApiStripQuery<P>][M] : never",
        "  : never;",
        "export type ApiResponseFor<P, M extends ApiMethod> = ApiOperation<P, M> extends {response: infer R} ? R : never;",
        "export type ApiClientRequestOptions<P, M extends ApiMethod, R extends 'json' | 'blob'> = {",
        "  method?: M;",
        "  responseType?: R;",
        "  bodyType?: 'json' | 'form-data';",
        "  headers?: Record<string, string>;",
        "  signal?: AbortSignal;",
        "  timeoutMs?: number;",
        "  cache?: RequestCache;",
        "} & ([ApiOperation<P, M>] extends [never] ? {method?: never; body?: never; responseType?: never}",
        "  : (ApiOperation<P, M> extends {body: infer B} ? {body: B} : {body?: never}));",
    ])
    return lines


def render_types(openapi: Mapping[str, Any]) -> str:
    components = openapi.get("components", {}).get("schemas", {})
    if not isinstance(components, dict) or not components:
        raise TypeGenerationError("OpenAPI document has no component schemas")

    component_names = set(components)
    for name in component_names:
        if not TS_NAME.fullmatch(name):
            raise TypeGenerationError(f"Component name is not a TypeScript identifier: {name}")

    lines = [
        "/**",
        " * Generated by scripts/generate_api_types.py from the FastAPI OpenAPI document.",
        " * Do not edit manually. Regenerate with: python scripts/generate_api_types.py",
        " */",
        "",
        *render_paths(openapi),
        "",
        *render_operations(openapi, component_names),
        "",
    ]
    for name in sorted(components):
        schema = components[name]
        if not isinstance(schema, dict):
            raise TypeGenerationError(f"Component {name} is not a schema object")
        if schema.get("type") == "object" or "properties" in schema:
            lines.append(f"export interface {name} {{")
            body = _object_body(schema, component_names, indent="  ")
            if body:
                lines.extend(body)
            lines.append("}")
        else:
            lines.append(f"export type {name} = {schema_to_ts(schema, component_names)};")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def render_openapi(openapi: Mapping[str, Any]) -> str:
    return json.dumps(openapi, ensure_ascii=False, indent=2, sort_keys=True) + "\n"


def render_revision(api_revision: int) -> str:
    if type(api_revision) is not int:
        raise TypeError("API_REVISION must be an integer")
    return (
        "/**\n"
        " * Generated by scripts/generate_api_types.py from app.API_REVISION.\n"
        " * Do not edit manually. Regenerate with: python scripts/generate_api_types.py\n"
        " */\n"
        f"export const API_REVISION = {api_revision};\n"
    )


def render_artifacts(openapi: Mapping[str, Any], api_revision: int) -> dict[Path, str]:
    return {
        OPENAPI_PATH: render_openapi(openapi),
        TYPES_PATH: render_types(openapi),
        REVISION_PATH: render_revision(api_revision),
    }


def load_openapi() -> dict[str, Any]:
    """Load the live schema without touching the user's configured library."""

    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    with tempfile.TemporaryDirectory(prefix="colophon-openapi-") as library:
        previous = os.environ.get("COLOPHON_LIBRARY")
        os.environ["COLOPHON_LIBRARY"] = library
        try:
            from app.main import app

            return app.openapi()
        finally:
            if previous is None:
                os.environ.pop("COLOPHON_LIBRARY", None)
            else:
                os.environ["COLOPHON_LIBRARY"] = previous


def write_artifacts(artifacts: Mapping[Path, str]) -> None:
    for path, content in artifacts.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content.encode("utf-8"))


def check_artifacts(artifacts: Mapping[Path, str]) -> list[Path]:
    stale: list[Path] = []
    for path, content in artifacts.items():
        if not path.is_file() or path.read_bytes() != content.encode("utf-8"):
            stale.append(path)
    return stale


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="verify committed artifacts are current without writing files",
    )
    args = parser.parse_args(argv)

    openapi = load_openapi()
    from app import API_REVISION

    artifacts = render_artifacts(openapi, API_REVISION)
    if args.check:
        stale = check_artifacts(artifacts)
        if stale:
            for path in stale:
                print(f"Stale generated artifact: {path.relative_to(ROOT)}", file=sys.stderr)
            print("Run: python scripts/generate_api_types.py", file=sys.stderr)
            return 1
        print("OpenAPI, TypeScript and revision artifacts are current.")
        return 0

    write_artifacts(artifacts)
    for path in artifacts:
        print(f"Generated {path.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
