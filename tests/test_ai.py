import base64
import json
import sqlite3
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from urllib.error import HTTPError
from unittest.mock import patch

import pymupdf

from app import ai


class AIAnswerTests(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.addCleanup(self.conn.close)
        self.conn.row_factory = sqlite3.Row
        schema = Path(__file__).resolve().parents[1] / "app" / "schema.sql"
        self.conn.executescript(schema.read_text(encoding="utf-8"))
        self.conn.execute(
            "INSERT INTO item (id, title, abstract, note_md, added_at, updated_at) VALUES (?, ?, ?, ?, '', '')",
            ("itm_test", "Example paper", "Test abstract", "Private note sentinel"),
        )
        ai.save_settings(self.conn, base_url="http://127.0.0.1:1234/v1", api_key="fixture")
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.pdf = Path(directory.name) / "fixture.pdf"

    def sample_pdf(self, count, text=lambda number: f"Page number {number}."):
        with pymupdf.open() as doc:
            for number in range(1, count + 1):
                page = doc.new_page()
                for offset, line in enumerate(text(number).splitlines(), start=1):
                    page.insert_text((40, 14 * offset), line)
            doc.save(self.pdf)
        mock = patch.object(ai.ai_documents, "get_item_file", side_effect=lambda _, item_id:
                            {"path": self.pdf} if item_id == "itm_test" else None)
        mock.start()
        self.addCleanup(mock.stop)

    def add_abstract(self, item_id, text):
        self.conn.execute(
            "INSERT INTO item (id, title, abstract, added_at, updated_at) VALUES (?, ?, ?, '', '')",
            (item_id, item_id, text),
        )

    def test_full_text_has_no_page_or_excerpt_cutoff_and_saves_coverage(self):
        self.sample_pdf(81, lambda n: (("Text beyond the old excerpt character cutoff.\n" * 48 + "Final page sentinel.")
                                      if n == 81 else f"Paper page {n}."))
        with patch.object(ai, "chat", return_value=("Last [81], first [1], wrong [9000].", "fixture")) as chat:
            result = ai.ask(self.conn, "总结全文", ["itm_test"])

        chat.assert_called_once()
        prompt = chat.call_args.args[1][1]["content"]
        self.assertIn("第 81 页", prompt)
        self.assertIn("Final page sentinel.", prompt)
        self.assertNotIn("Private note sentinel", prompt)
        self.assertEqual(result["answer"], "Last [1], first [2], wrong .")
        self.assertEqual([cite["page"] for cite in result["citations"]], [81, 1])
        self.assertEqual(result["coverage"]["text"], 1)
        row = self.conn.execute("SELECT coverage_json FROM message WHERE role = 'assistant'").fetchone()
        self.assertEqual(json.loads(row[0]), {**result["coverage"], "scopeCount": 1})

    def test_gemini_sends_original_pdf_and_resolves_page_citation(self):
        self.sample_pdf(3)
        ai.save_settings(self.conn, base_url="https://generativelanguage.googleapis.com/v1beta/openai",
                         model="gemini-2.5-flash")
        reply = b'{"candidates":[{"content":{"parts":[{"text":"Found [3]."}]}}]}'
        with patch.object(ai.urllib.request, "urlopen", return_value=BytesIO(reply)) as urlopen:
            result = ai.ask(self.conn, "Where is the result?", ["itm_test"])
        request = urlopen.call_args.args[0]
        self.assertTrue(request.full_url.endswith("/gemini-2.5-flash:generateContent"))
        parts = json.loads(request.data)["contents"][0]["parts"]
        self.assertEqual(base64.b64decode(parts[1]["inlineData"]["data"]), self.pdf.read_bytes())
        self.assertEqual(result["coverage"]["pdf"], 1)
        self.assertEqual(result["citations"][0]["page"], 3)

    def test_pdf_rejection_falls_back_to_all_text_and_accounts_for_missing_material(self):
        self.sample_pdf(3, lambda n: "" if n == 2 else f"Page number {n}.")
        self.add_abstract("other", "Abstract only.")
        self.add_abstract("missing", "")
        ai.save_settings(self.conn, pdf_mode="pdf")
        rejection = HTTPError("http://127.0.0.1/v1/chat/completions", 400, "Bad request", {},
                              BytesIO(b'{"error":{"message":"PDF file content is not supported"}}'))
        reply = b'{"choices":[{"message":{"content":"Both [2] and [3]."}}]}'
        with patch.object(ai.urllib.request, "urlopen", side_effect=[rejection, BytesIO(reply)]) as model:
            result = ai.ask(self.conn, "Compare papers", ["itm_test", "other", "missing"])
        first, second = (json.loads(call.args[0].data)["messages"][-1]["content"] for call in model.call_args_list)
        self.assertEqual(first[1]["type"], "file")
        self.assertNotIn("Private note sentinel", second)
        self.assertIn("Page number 3.", second)
        self.assertEqual(result["coverage"], {"mode": "direct", "readCount": 2, "pdf": 0, "text": 0,
                                             "partial": 1, "abstract": 1, "unavailable": 1, "pdfFallback": True})
        self.assertEqual([cite["page"] for cite in result["citations"]], [3, 0])

    def test_batch_review_reads_every_paper_before_merging(self):
        ai.save_settings(self.conn, context_tokens=4096)
        self.add_abstract("another", "Second material " + "x " * 2200)
        self.add_abstract("third", "Third material " + "y " * 2200)
        with patch.object(ai, "chat", side_effect=[("Evidence [1] [2]", "fixture"),
                                                  ("Evidence [3]", "fixture"),
                                                  ("Combined [3] [2].", "fixture")]) as chat:
            result = ai.ask(self.conn, "Compare all papers", ["itm_test", "another", "third"])
        prompts = [call.args[1][-1]["content"] for call in chat.call_args_list]
        self.assertIn("Second material", prompts[0])
        self.assertIn("Third material", prompts[1])
        self.assertIn("Evidence [3]", prompts[2])
        self.assertEqual(result["coverage"]["batchCount"], 2)
        self.assertEqual(result["coverage"]["readCount"], 3)
        self.assertEqual([cite["itemId"] for cite in result["citations"]], ["third", "another"])

    def test_oversized_lookup_sends_the_full_matched_page(self):
        self.sample_pdf(8, lambda n: ((f"Filler page {n} with more paper text.\n" * 30) +
                                     ("Quartz marker." if n == 8 else "")))
        ai.save_settings(self.conn, context_tokens=4096)
        with patch.object(ai, "chat", return_value=("Found [8].", "fixture")) as chat:
            result = ai.ask(self.conn, "Which page reports Quartz?", ["itm_test"])
        chat.assert_called_once()
        prompt = chat.call_args.args[1][1]["content"]
        self.assertIn("Quartz marker.", prompt)
        self.assertNotIn("Filler page 7.", prompt)
        self.assertEqual(result["coverage"]["mode"], "retrieved")
        self.assertEqual(result["citations"][0]["page"], 8)

    def test_actual_endpoint_limit_splits_pdf_without_losing_original_page_numbers(self):
        self.sample_pdf(4)
        ai.save_settings(self.conn, pdf_mode="pdf")
        ranges = []

        def model(request, **kwargs):
            content = json.loads(request.data)["messages"][-1]["content"]
            if isinstance(content, str):
                answer = "Merged [4] [1]."
            else:
                encoded = content[1]["file"]["file_data"].split(",", 1)[1]
                with pymupdf.open(stream=base64.b64decode(encoded), filetype="pdf") as pdf:
                    pages = tuple(page.get_text().strip() for page in pdf)
                ranges.append(pages)
                if len(pages) > 2:
                    error = b'{"error":{"code":"context_length_exceeded"}}'
                    raise HTTPError(request.full_url, 400, "Bad request", {}, BytesIO(error))
                answer = "Evidence [1]." if "[1]" in content[0]["text"] else "Evidence [4]."
            return BytesIO(json.dumps({"choices": [{"message": {"content": answer}}]}).encode())

        with patch.object(ai.urllib.request, "urlopen", side_effect=model):
            result = ai.ask(self.conn, "Summarize this paper", ["itm_test"])
        self.assertEqual(ranges[-2:], [("Page number 1.", "Page number 2."),
                                        ("Page number 3.", "Page number 4.")])
        self.assertEqual(result["coverage"]["batchCount"], 2)
        self.assertEqual(result["coverage"]["pdf"], 1)
        self.assertEqual([cite["page"] for cite in result["citations"]], [4, 1])


if __name__ == "__main__":
    unittest.main()
