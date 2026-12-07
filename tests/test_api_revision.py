"""Protect the existing health/revision compatibility gate at the startup boundary."""

import io
import json
import unittest
from unittest.mock import patch

from app import API_REVISION
from run import _health


def response(payload):
    return io.BytesIO(json.dumps(payload).encode("utf-8"))


class APIRevisionTests(unittest.TestCase):
    def test_health_accepts_exact_revision_and_identity(self):
        payload = {"ok": True, "app": "Colophon", "apiRevision": API_REVISION}
        with patch("run.urllib.request.urlopen", return_value=response(payload)) as urlopen:
            self.assertTrue(_health(8765))
        urlopen.assert_called_once_with("http://127.0.0.1:8765/api/health", timeout=0.5)

    def test_health_rejects_mismatched_revision(self):
        payload = {"ok": True, "app": "Colophon", "apiRevision": API_REVISION + 1}
        with patch("run.urllib.request.urlopen", return_value=response(payload)):
            self.assertFalse(_health(8765))

    def test_health_rejects_same_value_with_wrong_revision_type(self):
        for revision in (float(API_REVISION), str(API_REVISION), None, True):
            payload = {"ok": True, "app": "Colophon", "apiRevision": revision}
            with self.subTest(revision=revision):
                with patch("run.urllib.request.urlopen", return_value=response(payload)):
                    self.assertFalse(_health(8765))

    def test_health_rejects_missing_revision_and_wrong_identity(self):
        for payload in (
            {"ok": True, "app": "Colophon"},
            {"ok": True, "app": "Other", "apiRevision": API_REVISION},
            {"ok": False, "app": "Colophon", "apiRevision": API_REVISION},
        ):
            with self.subTest(payload=payload):
                with patch("run.urllib.request.urlopen", return_value=response(payload)):
                    self.assertFalse(_health(8765))


if __name__ == "__main__":
    unittest.main()
