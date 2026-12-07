"""Protect the API-only JSDoc type-checking boundary and its negative cases."""

from __future__ import annotations

import json
import shutil
import subprocess
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
TSC = ROOT / "node_modules" / "typescript" / "bin" / "tsc"
FIXTURE = ROOT / "tests" / "fixtures" / "api-type-errors.mjs"


class FrontendApiTypesTests(unittest.TestCase):
    def test_type_check_scope_is_api_boundary_only(self):
        config = json.loads((ROOT / "web" / "api" / "tsconfig.json").read_text(encoding="utf-8"))
        options = config["compilerOptions"]
        self.assertTrue(options["allowJs"])
        self.assertTrue(options["checkJs"])
        self.assertTrue(options["strict"])
        self.assertTrue(options["noEmit"])
        self.assertEqual(config["include"], ["*.mjs", "generated/schema.d.ts"])

    def test_paths_payloads_and_response_fields_are_checked(self):
        if not TSC.is_file() or shutil.which("node") is None:
            self.skipTest("Run npm ci to install the pinned TypeScript development dependency")
        result = subprocess.run(
            [
                "node", str(TSC), "--noEmit", "--allowJs", "--checkJs", "--strict",
                "--target", "ES2022", "--module", "NodeNext", "--moduleResolution", "NodeNext",
                "--lib", "ES2022,DOM,DOM.Iterable", str(FIXTURE),
            ],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        output = result.stdout + result.stderr
        self.assertNotEqual(result.returncode, 0, output)
        self.assertIn("not-a-route", output)
        self.assertIn("ApiRequestPath", output)
        self.assertIn("metadataa", output)
        self.assertIn("ApiRouteTemplate", output)
        self.assertIn("boolean | null | undefined", output)
        self.assertIn("Type 'number' is not assignable to type 'string'", output)
        self.assertIn("notAnAnswerField", output)
        self.assertIn("api-type-errors.mjs(15", output)
        self.assertIn("is not assignable to type 'undefined'", output)


if __name__ == "__main__":
    unittest.main()
