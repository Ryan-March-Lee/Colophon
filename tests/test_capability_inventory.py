"""Keep the API and desktop capability inventory complete without adding a product scanner."""

import inspect
import re
import unittest
from collections import Counter
from pathlib import Path

from app.main import app
from app.workspace_ui import WorkspaceBridge


DOCUMENT = Path(__file__).resolve().parents[1] / "docs" / "api-desktop-capability-inventory.md"


class CapabilityInventoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding="utf-8")
        cls.api_rows = re.findall(
            r"^\| (A\d{2}) \| (GET|POST|PUT|PATCH|DELETE) \| `([^`]+)` \|",
            cls.text,
            re.MULTILINE,
        )
        cls.desktop_rows = re.findall(r"^\| (D\d{2}) \| `([^`]+)` \|", cls.text, re.MULTILINE)

    def test_every_registered_http_route_has_one_inventory_row(self):
        registered = Counter(
            (method.upper(), path)
            for path, operations in app.openapi()["paths"].items()
            for method in operations
        )
        documented = Counter((method, path) for _, method, path in self.api_rows)
        self.assertEqual(documented, registered)
        ids = [row[0] for row in self.api_rows]
        self.assertEqual(len(ids), len(set(ids)), "API inventory IDs must be unique")

    def test_every_public_workspace_bridge_method_has_one_inventory_row(self):
        methods = {
            name for name, value in inspect.getmembers(WorkspaceBridge, inspect.isfunction)
            if not name.startswith("_")
        }
        documented = [name for _, name in self.desktop_rows]
        self.assertEqual(Counter(documented), Counter(methods))
        ids = [row[0] for row in self.desktop_rows]
        self.assertEqual(len(ids), len(set(ids)), "Desktop inventory IDs must be unique")

    def test_inventory_has_exactly_one_valid_category_per_entry(self):
        categories = {"核心业务", "本地文件增强", "桌面专属"}
        categorized = {}
        for line in self.text.splitlines():
            cells = [cell.strip() for cell in line.split("|")]
            if len(cells) < 4 or not re.fullmatch(r"[AD]\d{2}", cells[1]):
                continue
            entry_id = cells[1]
            self.assertNotIn(entry_id, categorized, f"Duplicate inventory ID: {entry_id}")
            category = cells[-3]
            self.assertIn(category, categories, f"Invalid category for {entry_id}")
            categorized[entry_id] = category
        expected_ids = {row[0] for row in self.api_rows + self.desktop_rows}
        self.assertEqual(set(categorized), expected_ids)
        self.assertEqual(
            Counter(categorized.values()), {"核心业务": 33, "本地文件增强": 3, "桌面专属": 9}
        )
        self.assertEqual(len(self.api_rows), 36)
        self.assertEqual(len(self.desktop_rows), 9)
