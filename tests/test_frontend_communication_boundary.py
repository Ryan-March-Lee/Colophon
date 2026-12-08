"""Keep business modules behind the frontend API boundary (phase 1, step 1.6)."""

import re
import unittest
from pathlib import Path


WEB = Path(__file__).resolve().parents[1] / "web"
API = WEB / "api"
FORBIDDEN = {
    "direct fetch": re.compile(r"(?<![.\w])fetch(?!\w)\s*\(|\b(?:window|globalThis)\.fetch\s*\("),
    "API URL": re.compile(r"['\"`]/api/"),
    "protocol header": re.compile(r"['\"`]X-Colophon-"),
    "XMLHttpRequest": re.compile(r"\bXMLHttpRequest\b"),
    "transport client import": re.compile(r"['\"][^'\"]*/api/client\.mjs['\"]"),
}


def code_only(text):
    # Remove comments before checking executable code; documentation may mention
    # endpoints without making a request. Inline scripts are not used in web/.
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    return re.sub(r"^\s*//.*$", "", text, flags=re.MULTILINE)


class FrontendCommunicationBoundaryTests(unittest.TestCase):
    def test_business_modules_do_not_use_transport_details(self):
        violations = []
        for path in sorted(WEB.rglob("*.mjs")):
            if API in path.parents:
                continue
            text = code_only(path.read_text(encoding="utf-8"))
            for label, pattern in FORBIDDEN.items():
                for match in pattern.finditer(text):
                    line = text.count("\n", 0, match.start()) + 1
                    violations.append(f"{path.relative_to(WEB)}:{line}: {label}")
        self.assertEqual(violations, [], "Move transport details into web/api/:\n" + "\n".join(violations))

    def test_pdfjs_keeps_direct_stream_loading_with_an_explicit_comment(self):
        text = (WEB / "features" / "reader" / "pdf-document.mjs").read_text(encoding="utf-8")
        self.assertIn("PDF.js directly loads the file stream", text)
        self.assertIn("pdfJs.getDocument({url:getFileUrl(itemId)})", text)

    def test_health_uses_the_lightweight_api_not_the_json_client(self):
        text = (API / "health.mjs").read_text(encoding="utf-8")
        self.assertIn("fetchImpl(apiUrl('/api/health', apiBaseUrl))", text)
        self.assertNotIn("apiClient", text)


if __name__ == "__main__":
    unittest.main()
