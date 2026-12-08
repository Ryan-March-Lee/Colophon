"""Keep desktop UI assembly out of the HTTP API (phase 4, step 4.5)."""

import ast
import inspect
import re
import unittest
from pathlib import Path

from app.workspace_ui import WorkspaceBridge


ROOT = Path(__file__).resolve().parents[1]
API = ROOT / "app" / "api"
DOCUMENT = ROOT / "docs" / "desktop-bridge-contract.md"


def imported_modules(source, module_name, *, is_package=False):
    """Resolve absolute imports and relative imports without importing modules."""
    tree = ast.parse(source)
    package = module_name if is_package else module_name.rpartition(".")[0]
    modules = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            if node.level:
                parts = package.split(".")
                base = ".".join(parts[:len(parts) - node.level + 1])
                name = ".".join(part for part in (base, node.module) if part)
            else:
                name = node.module or ""
            modules.add(name)
            # Also record ``from app import workspace_ui`` in absolute form.
            modules.update(f"{name}.{alias.name}" for alias in node.names)
    return modules


def boundary_violations(source, module_name, forbidden_prefix, *, is_package=False):
    return sorted(
        name for name in imported_modules(source, module_name, is_package=is_package)
        if name == forbidden_prefix or name.startswith(forbidden_prefix + ".")
    )


class DesktopBoundaryTests(unittest.TestCase):
    def test_api_modules_do_not_import_desktop_ui(self):
        violations = []
        for path in sorted(API.rglob("*.py")):
            module_name = ".".join(path.relative_to(ROOT).with_suffix("").parts)
            if path.name == "__init__.py":
                module_name = module_name.rpartition(".")[0]
            text = path.read_text(encoding="utf-8")
            for name in boundary_violations(
                text, module_name, "app.workspace_ui", is_package=path.name == "__init__.py"
            ):
                violations.append(f"{path.relative_to(ROOT)}: {name}")
        self.assertEqual(
            violations, [],
            "app/api must not depend on desktop UI; assemble the bridge in run.py:\n"
            + "\n".join(violations),
        )

    def test_desktop_bridge_does_not_import_http_business_api(self):
        text = (ROOT / "app" / "workspace_ui.py").read_text(encoding="utf-8")
        self.assertEqual(boundary_violations(text, "app.workspace_ui", "app.api"), [])

    def test_window_entry_keeps_bridge_assembly(self):
        text = (ROOT / "run.py").read_text(encoding="utf-8")
        self.assertIn("from app.workspace_ui import WorkspaceBridge", text)
        self.assertIn("js_api=bridge", text)
        browser = text.split("def run_browser(", 1)[1].split("def main(", 1)[0]
        self.assertNotIn("WorkspaceBridge", browser)
        self.assertNotIn("js_api=", browser)

    def test_contract_document_covers_every_public_bridge_method(self):
        text = DOCUMENT.read_text(encoding="utf-8")
        documented = re.findall(r"^\| `((?:update|workspace)_[a-z_]+)\(\)` \|", text, re.MULTILINE)
        methods = {
            name for name, value in inspect.getmembers(WorkspaceBridge, inspect.isfunction)
            if not name.startswith("_")
        }
        self.assertEqual(set(documented), methods)
        self.assertEqual(len(documented), len(methods), "Contract rows must be unique")

    def test_import_check_resolves_absolute_and_relative_forms(self):
        forbidden = "from app.workspace_ui import WorkspaceBridge\nimport app.workspace_ui"
        self.assertEqual(len(boundary_violations(forbidden, "app.api.items", "app.workspace_ui")), 2)
        self.assertEqual(
            boundary_violations("from ..workspace_ui import WorkspaceBridge", "app.api.items", "app.workspace_ui"),
            ["app.workspace_ui", "app.workspace_ui.WorkspaceBridge"],
        )
        self.assertEqual(
            boundary_violations("from app import workspace_ui", "app.api.items", "app.workspace_ui"),
            ["app.workspace_ui"],
        )
        self.assertEqual(
            boundary_violations("from . import items\nfrom .. import repo", "app.api.items", "app.workspace_ui"),
            [],
        )
        self.assertEqual(
            boundary_violations(
                "from ..workspace_ui import WorkspaceBridge", "app.api", "app.workspace_ui", is_package=True
            ),
            ["app.workspace_ui", "app.workspace_ui.WorkspaceBridge"],
        )


if __name__ == "__main__":
    unittest.main()
