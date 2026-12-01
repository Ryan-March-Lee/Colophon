import logging
import unittest
from unittest.mock import patch

import run


class ServiceLoggingTests(unittest.TestCase):
    def test_frozen_logging_never_enables_uvicorn_console_configuration(self):
        root = logging.getLogger()
        with patch("run.sys.stderr", None), patch("run._configure_logging", side_effect=OSError("read-only")):
            with run._service_logging(console=False) as options:
                self.assertEqual(options, {"log_config": None})
                self.assertTrue(any(isinstance(handler, logging.NullHandler) for handler in root.handlers))
        self.assertFalse(any(isinstance(handler, logging.NullHandler) for handler in root.handlers))

    def test_console_mode_keeps_uvicorn_default_logging(self):
        with patch("run._configure_logging") as configure:
            with run._service_logging(console=True) as options:
                self.assertEqual(options, {})
            configure.assert_not_called()


if __name__ == "__main__":
    unittest.main()
