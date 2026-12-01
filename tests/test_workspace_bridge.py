import threading
import unittest
from pathlib import Path
from unittest.mock import Mock

from app.updater import UpdateError
from app.workspace_ui import WorkspaceBridge


class WorkspaceBridgeTests(unittest.TestCase):
    def setUp(self):
        self.store = Mock()
        self.store.load.return_value = {}
        self.updater = Mock()
        self.updater.status.return_value = {"state": "idle"}
        self.stop = threading.Event()
        self.bridge = WorkspaceBridge(self.store, Path("C:/library"), "http://127.0.0.1:8765/", "", self.stop,
                                       self.updater)
        self.bridge._window = Mock()
        self.bridge._window.get_current_url.return_value = "http://127.0.0.1:8765/"

    def test_update_status_uses_updater(self):
        self.assertEqual(self.bridge.update_status(), {"state": "idle"})
        self.updater.status.assert_called_once_with()

    def test_install_rejects_workspace_migration(self):
        self.store.load.return_value = {"job": {"phase": "cleanup"}}
        result = self.bridge.update_install()
        self.assertIn("error", result)
        self.updater.prepare_install.assert_not_called()
        self.bridge._window.destroy.assert_not_called()

    def test_install_rejects_while_workspace_operation_holds_lock(self):
        with self.bridge._busy:
            self.assertIn("error", self.bridge.update_install())
        self.updater.prepare_install.assert_not_called()
        self.bridge._window.destroy.assert_not_called()

    def test_install_prepares_artifact_then_closes_window(self):
        artifact = Path("C:/updates/setup.exe")
        self.updater.prepare_install.return_value = artifact
        self.assertEqual(self.bridge.update_install(), {})
        self.assertEqual(self.bridge._requested, artifact)
        self.bridge._window.destroy.assert_called_once_with()

    def test_failed_window_close_restores_updater_state(self):
        self.updater.prepare_install.return_value = Path("C:/updates/setup.exe")
        self.bridge._window.destroy.side_effect = RuntimeError("close failed")
        result = self.bridge.update_install()
        self.assertIn("error", result)
        self.assertFalse(self.bridge._requested)
        self.updater.cancel_install.assert_called_once_with()

    def test_bridge_converts_update_errors(self):
        self.updater.status.side_effect = UpdateError("offline")
        self.assertEqual(self.bridge.update_status(), {"error": "offline"})

    def test_bridge_rejects_calls_from_another_page(self):
        self.bridge._window.get_current_url.return_value = "https://example.com/"
        result = self.bridge.update_status()
        self.assertIn("error", result)
        self.updater.status.assert_not_called()


if __name__ == "__main__":
    unittest.main()
