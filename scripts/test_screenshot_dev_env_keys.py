"""The demo stack starts with every key the backend needs to sign people in.

Without SECRET_KEY the backend still starts in development, but creating the
administrator fails after the organization exists, which leaves a demo
database that can be neither used nor onboarded again.
"""

import os
import re
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).parent / "screenshots" / "dev_env.sh"
OLD_KEY = "a" * 64
OLD_SALT = "b" * 32


def key_functions() -> str:
    """The key handling on its own, so no database or server is started."""
    text = SCRIPT.read_text(encoding="utf-8")
    start = text.index('KEY_DIR="')
    end = text.index("clamd_reachable()", start)
    return text[start:end]


class DemoKeys(unittest.TestCase):
    def setUp(self) -> None:
        self.state = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.key_file = self.state / "logbook-screenshots" / "demo-keys.env"

    def load(self, **configured: str) -> subprocess.CompletedProcess[str]:
        names = ("SECRET_KEY", "ENCRYPTION_KEY", "ENCRYPTION_SALT")
        env = {k: v for k, v in os.environ.items() if k not in names}
        env.update(XDG_STATE_HOME=str(self.state), PYTHON="python3", **configured)
        show = "; ".join(f'echo "{n}=$(printenv {n})"' for n in names)
        return subprocess.run(
            ["bash", "-c", f"{key_functions()}\nload_demo_keys || exit 1\n{show}"],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )

    def write_key_file(self, text: str) -> None:
        self.key_file.parent.mkdir(mode=0o700)
        self.key_file.write_text(text, encoding="utf-8")
        self.key_file.chmod(0o600)

    def test_a_first_run_supplies_a_usable_secret_key(self) -> None:
        result = self.load()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertRegex(result.stdout, re.compile(r"^SECRET_KEY=[0-9a-f]{64}$", re.M))
        self.assertEqual(stat.S_IMODE(self.key_file.stat().st_mode), 0o600)

    def test_a_later_run_uses_the_same_keys(self) -> None:
        first = self.load()

        self.assertIn("SECRET_KEY=", self.key_file.read_text(encoding="utf-8"))
        self.assertEqual(first.stdout, self.load().stdout)

    def test_a_key_file_from_before_gains_a_secret_key_and_keeps_its_pair(self) -> None:
        self.write_key_file(f"ENCRYPTION_KEY={OLD_KEY}\nENCRYPTION_SALT={OLD_SALT}\n")

        result = self.load()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"ENCRYPTION_KEY={OLD_KEY}\n", result.stdout)
        self.assertIn(f"ENCRYPTION_SALT={OLD_SALT}\n", result.stdout)
        self.assertRegex(result.stdout, re.compile(r"^SECRET_KEY=[0-9a-f]{64}$", re.M))

    def test_a_malformed_secret_key_is_refused(self) -> None:
        self.write_key_file(
            f"ENCRYPTION_KEY={OLD_KEY}\nENCRYPTION_SALT={OLD_SALT}\nSECRET_KEY=short\n"
        )

        result = self.load()

        self.assertEqual(result.returncode, 1)
        self.assertIn("malformed key file", result.stderr)

    def test_a_configured_secret_key_is_left_alone(self) -> None:
        result = self.load(HAS_SECRET="1", HAS_KEYS="0", SECRET_KEY="chosen")

        self.assertIn("SECRET_KEY=chosen\n", result.stdout)
        self.assertRegex(
            result.stdout, re.compile(r"^ENCRYPTION_KEY=[0-9a-f]{64}$", re.M)
        )

    def test_a_configured_encryption_pair_is_left_alone(self) -> None:
        result = self.load(
            HAS_SECRET="0",
            HAS_KEYS="1",
            ENCRYPTION_KEY="chosen",
            ENCRYPTION_SALT="chosen",
        )

        self.assertIn("ENCRYPTION_KEY=chosen\nENCRYPTION_SALT=chosen\n", result.stdout)
        self.assertRegex(result.stdout, re.compile(r"^SECRET_KEY=[0-9a-f]{64}$", re.M))

    def test_a_backend_without_a_secret_key_is_given_one(self) -> None:
        text = SCRIPT.read_text(encoding="utf-8")

        self.assertIn("int(bool(s.SECRET_KEY))", text)
        self.assertIn('[[ "$HAS_KEYS" != "1" || "$HAS_SECRET" != "1" ]]', text)


if __name__ == "__main__":
    unittest.main()
