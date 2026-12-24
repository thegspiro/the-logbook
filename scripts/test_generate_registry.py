"""generate_registry.py must write registries the app can load and import."""

import ast
import importlib.util
import re
import tempfile
import unittest
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parents[1]
ENDPOINT = Path("backend/app/api/v1/endpoints/training_programs.py")

_spec = importlib.util.spec_from_file_location(
    "generate_registry", REPO / "generate_registry.py"
)
generator = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(generator)


def _enum_values(name):
    source = (REPO / "backend/app/models/training.py").read_text()
    body = re.search(rf"^class {name}\(.*?(?=^class |^@|\Z)", source, re.S | re.M)
    return set(re.findall(r'^    [A-Z_]+ = "([a-z_]+)"', body.group(0), re.M))


class RegisterTests(unittest.TestCase):
    def test_the_new_registry_is_added_to_the_list_the_app_reads(self):
        with tempfile.TemporaryDirectory() as folder:
            copy = Path(folder) / ENDPOINT
            copy.parent.mkdir(parents=True)
            copy.write_text((REPO / ENDPOINT).read_text())

            with mock.patch("builtins.print"):
                added = generator.register_in_endpoint(
                    "state_nj", "state_nj_requirements.json", Path(folder)
                )

            text = copy.read_text()
            table = re.search(r"^_REGISTRY_FILES = (\{.*?^\})", text, re.S | re.M)
            registries = ast.literal_eval(table.group(1))
            assert added
            assert registries["state_nj"] == "state_nj_requirements.json"
            assert registries["nfpa"] == "nfpa_requirements.json"
            assert "paramedic, state_nj\n" in text
            compile(text, str(copy), "exec")


class ValueTests(unittest.TestCase):
    def test_every_value_the_app_can_import_is_offered(self):
        # The import has no field for these types' targets.
        not_importable = {"transports", "refusals", "session_attendance"}

        assert set(generator.VALID_REQUIREMENT_TYPES) == (
            _enum_values("RequirementType") - not_importable
        )
        assert set(generator.VALID_TRAINING_TYPES) == _enum_values("TrainingType")
        assert set(generator.VALID_FREQUENCIES) == _enum_values("RequirementFrequency")


if __name__ == "__main__":
    unittest.main()
