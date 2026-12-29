"""A retired setting left in .env is ignored, not a reason to refuse to boot.

pydantic-settings rejects an unknown key in a .env file, so deleting a setting
outright stops every installation whose .env still names it. Retired names are
listed in RETIRED_SETTINGS and dropped before validation instead.
"""

import re
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.core.config import COMPOSE_ONLY_SETTINGS, RETIRED_SETTINGS, Settings

pytestmark = pytest.mark.unit

REPO_ROOT = Path(__file__).resolve().parents[2]
ASSIGNMENT = re.compile(r"^(?:# ?)?([A-Z][A-Z0-9_]*)=", re.MULTILINE)


@pytest.mark.parametrize("name", sorted(RETIRED_SETTINGS))
def test_a_retired_setting_in_dotenv_still_boots(tmp_path, name):
    env = tmp_path / ".env"
    env.write_text(f"{name}=1\n")

    settings = Settings(_env_file=str(env))

    assert not hasattr(settings, name)


def test_an_unknown_setting_is_still_refused(tmp_path):
    # Only the named retirements are forgiven; a typo keeps failing loudly.
    env = tmp_path / ".env"
    env.write_text("NOT_A_REAL_SETTING=1\n")

    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        Settings(_env_file=str(env))


@pytest.mark.parametrize("name", [".env.example", ".env.example.full"])
def test_every_setting_the_example_files_name_is_accepted(name):
    """backend/setup.sh and install.sh --traditional copy these files to
    backend/.env, so a name the app refuses is an install that cannot boot."""
    named = set(ASSIGNMENT.findall((REPO_ROOT / name).read_text()))

    unknown = (
        named
        - set(Settings.model_fields)
        - set(RETIRED_SETTINGS)
        - COMPOSE_ONLY_SETTINGS
    )

    assert named
    assert not unknown


def test_a_compose_only_setting_is_not_also_an_application_setting():
    # It would be dropped before the application could read it.
    assert not COMPOSE_ONLY_SETTINGS & set(Settings.model_fields)


def test_compose_only_settings_in_dotenv_still_boot(tmp_path):
    env = tmp_path / ".env"
    env.write_text("".join(f"{name}=1\n" for name in COMPOSE_ONLY_SETTINGS))

    settings = Settings(_env_file=str(env))

    assert not hasattr(settings, "MYSQL_ROOT_PASSWORD")
