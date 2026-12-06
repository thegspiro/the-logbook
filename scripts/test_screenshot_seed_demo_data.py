"""Regression checks for demo data used in screenshot captures."""

import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

with patch.object(sys, "path", [str(Path(__file__).parent / "screenshots"), *sys.path]):
    from screenshots.seed_demo_data import Seeder


class PlatoonRosterTest(unittest.TestCase):
    def test_seeding_keeps_existing_coverage_gap(self):
        for status in ("time_off", "on_leave"):
            with self.subTest(status=status):
                api = Mock()
                api.get.return_value = {
                    "platoon_roster": [
                        {"status": "assigned"},
                        {"status": "available"},
                        {"status": status},
                    ]
                }
                seeder = Seeder(api, "http://localhost:3001")

                seeder._open_two_platoon_seats({"id": "platoon-a-shift"})

                api.get.assert_called_once_with("/scheduling/shifts/platoon-a-shift")
                api.delete.assert_not_called()
                api.post.assert_not_called()
