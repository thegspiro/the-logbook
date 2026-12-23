"""setup-env.py must write a .env the stack can read, and lose nothing."""

import stat
import unittest

from test_setup_env_backup_time import _run_wizard, setup_env


def _values(text):
    return dict(
        line.split("=", 1)
        for line in text.splitlines()
        if "=" in line and not line.startswith("#")
    )


class FillTemplateTests(unittest.TestCase):
    def test_a_setting_missing_from_the_template_is_added(self):
        text = setup_env.fill_template("A=1\n", {"A": "2", "B": "3"})

        assert _values(text) == {"A": "2", "B": "3"}

    def test_a_comment_that_mentions_a_setting_is_left_alone(self):
        text = setup_env.fill_template("# KEY=make one\nKEY=old\n", {"KEY": "new"})

        assert text == "# KEY=make one\nKEY=new\n"

    def test_values_compose_would_cut_short_are_quoted(self):
        quote = setup_env.quote_env_value

        assert quote("plain-value_1") == "plain-value_1"
        assert quote("pa$$word # 1") == "'pa$$word # 1'"
        assert quote("it's $5") == '"it\'s \\$5"'


class WizardTests(unittest.TestCase):
    def test_a_production_install_uses_the_production_stack(self):
        text, _ = _run_wizard([("Environment", "production")])
        values = _values(text)

        assert values["COMPOSE_FILE"] == "docker-compose.yml:docker-compose.prod.yml"
        assert values["ENABLE_DOCS"] == "false"
        # What the services are called on Compose's network.
        assert values["DB_HOST"] == "mysql"
        assert values["REDIS_HOST"] == "redis"

    def test_unraid_asks_for_the_https_address(self):
        text, _ = _run_wizard(
            [
                ("HTTPS address", "http://192.168.1.10:7880"),
                ("HTTPS address", "https://logbook.example.org/"),
            ],
            argv=["--unraid"],
        )
        values = _values(text)

        assert values["ALLOWED_ORIGINS"] == "https://logbook.example.org"
        assert values["FRONTEND_URL"] == "https://logbook.example.org"


class PrivateFileTests(unittest.TestCase):
    def test_only_the_owner_can_read_it(self):
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / ".env"
            path.write_text("old")
            path.chmod(0o644)
            setup_env.write_private(path, "SECRET=1\n")

            assert stat.S_IMODE(path.stat().st_mode) == 0o600
            assert path.read_text() == "SECRET=1\n"


if __name__ == "__main__":
    unittest.main()
