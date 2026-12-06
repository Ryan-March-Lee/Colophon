import unittest
from uuid import UUID

from app import API_REVISION


class StartupIdentityTests(unittest.TestCase):
    def test_health_startup_id_is_nonempty_and_stable_within_the_process(self):
        from app.main import STARTUP_ID, app, health

        first = health()
        second = health()
        self.assertEqual(first["startupId"], STARTUP_ID)
        self.assertEqual(second["startupId"], first["startupId"])
        self.assertTrue(first["startupId"])
        self.assertEqual(UUID(first["startupId"]).hex, STARTUP_ID)
        self.assertEqual(first["ok"], True)
        self.assertEqual(first["app"], "Colophon")
        self.assertEqual(first["version"], app.version)
        self.assertEqual(first["apiRevision"], API_REVISION)
        self.assertEqual(set(first), {"ok", "app", "version", "apiRevision", "startupId"})
