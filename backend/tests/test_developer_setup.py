"""The developer commands must do what they say.

backend/setup.sh copied a .env the backend then refused to load, and reported
a database connection it never checked; `make db-seed` ran a script that is
not in the repository; and the Docker targets called the retired
docker-compose program.
"""

import re
import shutil
import subprocess
from pathlib import Path

import pytest

from app.core.config import Settings

REPO = Path(__file__).parents[2]
SETUP = REPO / "backend" / "setup.sh"

pytestmark = pytest.mark.unit


def _setup(tmp_path: Path, *args: str, alembic_exit: int = 0):
    """Run backend/setup.sh in a copy whose tools are stand-ins."""
    backend = tmp_path / "backend"
    backend.mkdir()
    shutil.copy(SETUP, backend / "setup.sh")
    shutil.copy(REPO / ".env.example", tmp_path / ".env.example")
    (backend / "venv" / "bin").mkdir(parents=True)
    (backend / "venv" / "bin" / "activate").write_text("")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for name, body in {
        "python3": "echo Python 3.13.1",
        "pip3": "echo pip 25",
        "pip": "exit 0",
        "alembic": f'echo "alembic $*" >> "{tmp_path}/alembic.log"; exit {alembic_exit}',
    }.items():
        stub = bin_dir / name
        stub.write_text(f"#!/bin/sh\n{body}\n")
        stub.chmod(0o755)
    return subprocess.run(
        ["/bin/bash", str(backend / "setup.sh"), *args],
        capture_output=True,
        text=True,
        env={"PATH": f"{bin_dir}:/usr/bin:/bin", "HOME": str(tmp_path)},
        timeout=30,
    )


class TestBackendSetup:
    def test_the_env_it_writes_can_be_loaded(self, tmp_path):
        result = _setup(tmp_path)

        assert result.returncode == 0, result.stdout + result.stderr
        settings = Settings(_env_file=tmp_path / "backend" / ".env")
        assert settings.LOG_LEVEL == "INFO"
        text = (tmp_path / "backend" / ".env").read_text()
        # Compose's service names mean nothing outside its network.
        assert "\nDB_HOST=localhost\n" in text
        assert "\nREDIS_HOST=localhost\n" in text

    @pytest.mark.parametrize(
        ("alembic_exit", "message"),
        [(0, "Database connection successful"), (1, "Could not connect to database")],
    )
    def test_the_connection_check_reports_the_result(
        self, tmp_path, alembic_exit, message
    ):
        result = _setup(tmp_path, alembic_exit=alembic_exit)

        assert message in result.stdout

    def test_options_work_in_any_order(self, tmp_path):
        result = _setup(tmp_path, "--run-migrations", "--skip-db-check")

        assert result.returncode == 0, result.stdout + result.stderr
        assert (tmp_path / "alembic.log").read_text() == "alembic upgrade head\n"


class TestCommands:
    def test_every_script_the_makefile_runs_exists(self):
        makefile = (REPO / "Makefile").read_text()
        scripts = re.findall(r"cd backend && python (\S+\.py)", makefile)

        assert scripts
        assert [s for s in scripts if not (REPO / "backend" / s).exists()] == []

    @pytest.mark.parametrize("name", ["Makefile", "package.json", "setup.sh"])
    def test_compose_is_called_by_its_current_name(self, name):
        lines = (REPO / name).read_text().splitlines()

        called = [ln for ln in lines if re.search(r"docker-compose (?!\S*\.yml)", ln)]
        assert called == []

    def test_every_document_the_setup_script_names_exists(self):
        named = re.findall(r'"   - (\S+\.md)', (REPO / "setup.sh").read_text())

        assert named
        assert [n for n in named if not (REPO / n).exists()] == []
