"""Protect default frontend resource addressing (phase 3, step 3.1)."""

import re
import unittest
from html.parser import HTMLParser
from pathlib import Path


WEB = Path(__file__).resolve().parents[1] / "web"


class ResourceReferences(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "link" and attributes.get("rel") == "stylesheet":
            self.urls.append(attributes["href"])
        if tag == "script" and "src" in attributes:
            self.urls.append(attributes["src"])


class FrontendResourceConfigTests(unittest.TestCase):
    def test_workspace_starts_hidden_so_it_cannot_flash_before_entry_routing(self):
        page = (WEB / "index.html").read_text(encoding="utf-8")
        self.assertRegex(page, r'<main\b[^>]*\bid="app"[^>]*\bhidden(?:\s|>)')

    def test_entry_resources_are_document_relative_and_exist(self):
        parser = ResourceReferences()
        parser.feed((WEB / "index.html").read_text(encoding="utf-8"))
        self.assertEqual(len(parser.urls), 14)
        for url in parser.urls:
            with self.subTest(url=url):
                self.assertTrue(url.startswith("./static/"), url)
                self.assertTrue((WEB / url.removeprefix("./static/")).is_file(), url)

    def test_worker_uses_the_central_static_resource_helper(self):
        text = (WEB / "app.mjs").read_text(encoding="utf-8")
        self.assertIn("import {staticUrl} from './config.mjs'", text)
        self.assertIn("workerSrc = staticUrl('vendor/pdfjs/pdf.worker.min.js')", text)
        self.assertNotRegex(text, r"['\"]/static/")
        self.assertTrue((WEB / "vendor/pdfjs/pdf.worker.min.js").is_file())

    def test_config_does_not_read_server_addresses_from_page_input(self):
        text = (WEB / "config.mjs").read_text(encoding="utf-8")
        self.assertNotIn("location.search", text)
        self.assertNotIn("URLSearchParams", text)
        self.assertIn("apiBaseUrl:''", text)
        self.assertIn("STATIC_BASE_URL = '/static'", text)
        self.assertIn("staticBaseUrl:STATIC_BASE_URL", text)

    def test_css_has_no_root_relative_asset_dependencies(self):
        pattern = re.compile(r"url\(\s*['\"]?/")
        violations = [
            str(path.relative_to(WEB))
            for path in WEB.rglob("*.css")
            if pattern.search(path.read_text(encoding="utf-8"))
        ]
        self.assertEqual(violations, [])


if __name__ == "__main__":
    unittest.main()
