"""Operator scripts whose messages did not match what they did.

verify-docker-build.sh failed on a checkout with no .env and hid why, and
checked only the first fifty Python files; build-and-push-images.sh moved
:latest, which servers follow, for a release candidate; setup-ssl.sh printed
raw colour codes and stopped without a word when --port had no value.
"""

import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).parents[2]
SCRIPTS = REPO / "scripts"

pytestmark = pytest.mark.unit


def _stub(tmp_path: Path, name: str, body: str) -> None:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(exist_ok=True)
    stub = bin_dir / name
    stub.write_text(f"#!/bin/bash\n{body}\n")
    stub.chmod(0o755)


def _run(tmp_path: Path, script: Path, *args: str, stdin: str = ""):
    return subprocess.run(
        ["/bin/bash", str(script), *args],
        capture_output=True,
        text=True,
        input=stdin,
        env={"PATH": f"{tmp_path}/bin:/usr/bin:/bin", "HOME": str(tmp_path)},
        timeout=60,
    )


class TestBuildAndPush:
    @pytest.mark.parametrize(
        ("tag", "moves_latest"),
        [
            ("v1.2.3", True),
            ("1.2.3", True),
            ("v1.2.3-rc.1", False),
            ("test", False),
            (None, True),
        ],
    )
    def test_only_a_release_moves_latest(self, tmp_path, tag, moves_latest):
        _stub(tmp_path, "docker", f'echo "$*" >> "{tmp_path}/docker.log"')
        (tmp_path / ".docker").mkdir()
        (tmp_path / ".docker" / "config.json").write_text('{"auths": {"ghcr.io": {}}}')

        result = _run(
            tmp_path, SCRIPTS / "build-and-push-images.sh", *([tag] if tag else [])
        )

        assert result.returncode == 0, result.stdout + result.stderr
        pushed = [
            line
            for line in (tmp_path / "docker.log").read_text().splitlines()
            if line.startswith("push") and line.endswith(":latest")
        ]
        assert bool(pushed) is moves_latest

    def test_somebody_signed_in_is_not_warned(self, tmp_path):
        # It used to test the sign-in by pulling an image that does not exist.
        _stub(tmp_path, "docker", '[[ "$1" != pull ]]')
        (tmp_path / ".docker").mkdir()
        (tmp_path / ".docker" / "config.json").write_text('{"auths": {"ghcr.io": {}}}')

        result = _run(tmp_path, SCRIPTS / "build-and-push-images.sh", "test")

        assert result.returncode == 0, result.stdout + result.stderr
        assert "may not be logged" not in result.stdout


class TestSetupSsl:
    def test_a_missing_port_value_shows_the_usage(self, tmp_path):
        result = _run(
            tmp_path, SCRIPTS / "setup-ssl.sh", "a.example.org", "a@b.org", "--port"
        )

        assert result.returncode == 1
        assert "Usage:" in result.stdout

    def test_colours_are_printed_as_colours(self):
        # A heredoc prints the variables' backslash codes as they are.
        text = (SCRIPTS / "setup-ssl.sh").read_text()
        for block in text.split("<<EOF")[1:]:
            assert "${BLUE}" not in block.split("\nEOF\n")[0]


class TestVerifyDockerBuild:
    @pytest.fixture
    def checkout(self, tmp_path):
        """The files the script looks at, in a checkout with no .env."""
        root = tmp_path / "checkout"
        (root / "scripts").mkdir(parents=True)
        shutil.copy(SCRIPTS / "verify-docker-build.sh", root / "scripts")
        (root / "backend" / "app").mkdir(parents=True)
        for number in range(60):
            (root / "backend" / "app" / f"m{number:02}.py").write_text("x = 1\n")
        return root

    def _verify(self, tmp_path, checkout):
        return _run(
            tmp_path, checkout / "scripts" / "verify-docker-build.sh", "--quick"
        )

    def test_a_checkout_without_env_is_still_checked(self, tmp_path, checkout):
        _stub(
            tmp_path,
            "docker",
            '[[ "$*" == *config* && -z "${DB_PASSWORD:-}" ]] && exit 1; exit 0',
        )

        result = self._verify(tmp_path, checkout)

        assert "docker-compose.yml is valid" in result.stdout

    def test_the_reason_for_a_failure_is_shown(self, tmp_path, checkout):
        _stub(
            tmp_path,
            "docker",
            '[[ "$*" == *config* ]] && { echo "bad indent on line 9" >&2; exit 1; }',
        )

        result = self._verify(tmp_path, checkout)

        assert result.returncode == 1
        assert "bad indent on line 9" in result.stdout

    def test_every_python_file_is_checked(self, tmp_path, checkout):
        _stub(tmp_path, "docker", "exit 0")
        for number in range(60):
            (checkout / "backend" / "app" / f"m{number:02}.py").write_text("x = = 1\n")

        result = self._verify(tmp_path, checkout)

        assert result.stdout.count("FAIL\x1b[0m Python syntax error") == 60
