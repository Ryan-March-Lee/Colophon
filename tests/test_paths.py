import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import paths


class LibraryPathTests(unittest.TestCase):
    def test_portable_build_reuses_existing_sibling_library(self):
        with tempfile.TemporaryDirectory() as temporary:
            program = Path(temporary)
            library = program / "library"
            library.mkdir()
            (library / "library.db").touch()
            with patch.object(paths, "FROZEN", True):
                self.assertEqual(paths.default_library(portable_program=program), library)

    def test_portable_without_old_library_uses_user_data(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            program = root / "program"
            data = root / "data"
            with patch.object(paths, "FROZEN", True), patch.dict(paths.os.environ, {"LOCALAPPDATA": str(data)}):
                self.assertEqual(paths.default_library(portable_program=program), data / "Colophon")


if __name__ == "__main__":
    unittest.main()
