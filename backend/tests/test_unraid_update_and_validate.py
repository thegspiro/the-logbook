"""unraid/update.sh and unraid/validate-deployment.sh must report the truth.

validate-deployment.sh counted with `((PASSED++))` under `set -e`; that
expression is false while the counter is 0, so the script ended at its first
passing check. update.sh finished a good --skip-backup update with exit code 1
and pulled the code under the private umask meant for the database dump. Both
run here in full, against stand-in docker and curl commands.
"""

import os
import re
import shutil
import stat
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
UNRAID = ROOT / "unraid"
GIT_ENV = {
    "GIT_AUTHOR_NAME": "t",
    "GIT_AUTHOR_EMAIL": "t@example.com",
    "GIT_COMMITTER_NAME": "t",
    "GIT_COMMITTER_EMAIL": "t@example.com",
    "GIT_CONFIG_NOSYSTEM": "1",
}

pytestmark = pytest.mark.unit


def _command(folder: Path, name: str, body: str) -> None:
    folder.mkdir(exist_ok=True)
    path = folder / name
    path.write_text(f"#!/bin/bash\n{body}\n")
    path.chmod(0o755)


def _env(tmp_path: Path, **extra: str) -> dict[str, str]:
    return {
        "PATH": f"{tmp_path / 'bin'}:/usr/bin:/bin",
        "HOME": str(tmp_path),
        "DOCKER_LOG": str(tmp_path / "docker.log"),
        **GIT_ENV,
        **extra,
    }


# ---------------------------------------------------------------- update.sh


def _git(cwd: Path, *args: str) -> None:
    subprocess.run(
        ["git", *args],
        cwd=cwd,
        env={**os.environ, **GIT_ENV},
        check=True,
        capture_output=True,
    )


@pytest.fixture
def checkout(tmp_path: Path) -> Path:
    """An install one commit behind its origin."""
    origin = tmp_path / "origin"
    (origin / "unraid").mkdir(parents=True)
    _git(origin, "init", "-q", "-b", "main")
    shutil.copy(UNRAID / "update.sh", origin / "unraid" / "update.sh")
    (origin / "docker-compose.yml").write_text("services: {}\n")
    (origin / "page.html").write_text("v1\n")
    _git(origin, "add", "-A")
    _git(origin, "commit", "-q", "-m", "v1")
    _git(tmp_path, "clone", "-q", str(origin), str(tmp_path / "install"))
    (origin / "page.html").write_text("v2\n")
    _git(origin, "commit", "-qam", "v2")
    _command(tmp_path / "bin", "docker", 'echo "$*" >> "$DOCKER_LOG"')
    _command(tmp_path / "bin", "curl", "echo '{\"ready\": true}'")
    return tmp_path / "install"


def _update(tmp_path: Path, checkout: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["bash", str(checkout / "unraid" / "update.sh"), *args],
        capture_output=True,
        text=True,
        env=_env(tmp_path, APPDATA_DIR=str(tmp_path / "appdata")),
        timeout=60,
    )


class TestUpdate:
    def test_a_good_update_without_a_backup_exits_zero(self, tmp_path, checkout):
        result = _update(tmp_path, checkout, "-y", "--skip-backup")

        assert "Update complete" in result.stdout
        assert result.returncode == 0, result.stdout + result.stderr

    def test_the_dumps_private_mode_does_not_reach_the_code(self, tmp_path, checkout):
        # The images copy these files; the web server inside one cannot read a
        # file only root may read.
        script = checkout / "unraid" / "update.sh"
        script.write_text(
            script.read_text().replace(
                'BACKUP_DIR="/mnt/user/backups/the-logbook"',
                f'BACKUP_DIR="{tmp_path / "backups"}"',
            )
        )
        _git(checkout, "update-index", "--assume-unchanged", "unraid/update.sh")
        _command(
            tmp_path / "bin",
            "docker",
            'case "$*" in\n'
            '  *"ps -q db"*) echo dbid ;;\n'
            "  inspect*) echo true ;;\n"
            "  *mysqldump*) echo '-- dump' ;;\n"
            "esac",
        )

        result = _update(tmp_path, checkout, "-y")

        assert result.returncode == 0, result.stdout + result.stderr
        assert (checkout / "page.html").read_text() == "v2\n"
        assert stat.S_IMODE((checkout / "page.html").stat().st_mode) & 0o044 == 0o044
        (dump,) = (tmp_path / "backups").iterdir()
        assert stat.S_IMODE(dump.stat().st_mode) == 0o600

    def test_help_prints_the_usage_and_no_code(self, tmp_path, checkout):
        result = _update(tmp_path, checkout, "--help")

        assert "--skip-backup" in result.stdout
        assert "set -euo" not in result.stdout


# --------------------------------------------------- validate-deployment.sh

RUNNING = (
    'echo "$*" >> "$DOCKER_LOG"\n'
    'case "$*" in\n'
    '  "ps --filter name=logbook --format {{.Names}}")\n'
    "    printf 'logbook-frontend\\nlogbook-backend\\nlogbook-db\\nlogbook-redis\\n' ;;\n"
    '  "ps --filter name="*) printf \'%s\\n\' "$*" ;;\n'
    '  inspect*) echo "healthy" ;;\n'
    "esac"
)


def _curl(health: str) -> str:
    # -w asks for the status code; a production install has no /docs.
    return (
        'case "$*" in\n'
        "  *-w*/docs*) printf 404 ;;\n"
        "  *-w*) printf 200 ;;\n"
        f"  */health*) echo '{health}' ;;\n"
        "esac"
    )


def _validate(tmp_path: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["bash", str(UNRAID / "validate-deployment.sh"), *args],
        capture_output=True,
        text=True,
        env=_env(tmp_path),
        timeout=60,
    )


class TestValidate:
    def test_a_working_production_install_passes(self, tmp_path):
        _command(tmp_path / "bin", "docker", RUNNING)
        _command(
            tmp_path / "bin", "curl", _curl('{"status": "healthy", "ready": true}')
        )

        result = _validate(tmp_path)

        assert "ALL TESTS PASSED" in result.stdout, result.stdout
        assert result.returncode == 0
        assert re.search(r"Warnings:\D*(?:\[1;33m)?0\b", result.stdout)

    def test_a_failed_check_does_not_hide_the_ones_after_it(self, tmp_path):
        _command(tmp_path / "bin", "docker", RUNNING)
        _command(
            tmp_path / "bin", "curl", _curl('{"status": "degraded", "ready": false}')
        )

        result = _validate(tmp_path)

        assert result.returncode == 1
        assert "VALIDATION FAILED" in result.stdout

    def test_rebuild_uses_the_installed_compose_file(self, tmp_path):
        # The template under unraid/ resolves its build folders and .env
        # against unraid/, where neither exists.
        _command(tmp_path / "bin", "docker", 'echo "$*" >> "$DOCKER_LOG"')
        _command(tmp_path / "bin", "sleep", ":")

        result = _validate(tmp_path, "--rebuild-frontend")

        calls = (tmp_path / "docker.log").read_text()
        assert result.returncode == 0, result.stdout + result.stderr
        assert "compose build --no-cache frontend" in calls
        assert "compose up -d" in calls
        assert "docker-compose-unraid.yml" not in calls


# ------------------------------------------------- the files they deploy

TEMPLATE = (UNRAID / "the-logbook.xml").read_text()


class TestUnraidTemplate:
    def test_every_variable_it_offers_is_one_the_app_reads(self):
        from app.core.config import Settings

        offered = re.findall(
            r'<Config [^>]*Target="([^"]+)"[^>]*Type="Variable"', TEMPLATE
        )

        # TZ is read by the C library, not the app's settings.
        assert offered
        assert set(offered) - set(Settings.model_fields) - {"TZ"} == set()

    def test_every_folder_it_maps_is_one_the_app_writes(self):
        folders = re.findall(r'<Config [^>]*Target="([^"]+)"[^>]*Type="Path"', TEMPLATE)

        assert set(folders) == {"/app/uploads", "/app/logs", "/app/audit_archives"}

    def test_the_web_link_names_the_container_port(self):
        # Unraid looks [PORT:n] up as a container port and substitutes the host
        # port mapped to it, so naming the host port breaks once it is changed.
        (port,) = re.findall(r"<WebUI>http://\[IP\]:\[PORT:(\d+)\]</WebUI>", TEMPLATE)

        assert re.search(rf'<Config Name="WebUI Port" Target="{port}"', TEMPLATE)

    def test_no_variable_holds_a_placeholder_unraid_does_not_fill_in(self):
        # [IP] and [PORT:n] are filled in for WebUI only.
        for value in re.findall(r"<Config [^>]*Default=\"([^\"]*)\"", TEMPLATE):
            assert "[IP]" not in value
            assert "[PORT" not in value


@pytest.mark.parametrize(
    "name", ["docker-compose-unraid.yml", "docker-compose-build-from-source.yml"]
)
class TestUnraidCompose:
    def _load(self, name: str) -> dict:
        import yaml

        return yaml.safe_load((UNRAID / name).read_text())

    def test_a_missing_secret_stops_the_start(self, name):
        # An unset one is an empty string otherwise: MySQL then creates its
        # database without the app's user, and correcting .env does not add it.
        services = self._load(name)["services"]
        backend = services["backend"]["environment"]
        db = services["db"]["environment"]

        for value in (
            db["MYSQL_ROOT_PASSWORD"],
            db["MYSQL_PASSWORD"],
            *(
                backend[key]
                for key in (
                    "DB_PASSWORD",
                    "REDIS_PASSWORD",
                    "SECRET_KEY",
                    "ENCRYPTION_KEY",
                    "ENCRYPTION_SALT",
                )
            ),
        ):
            assert ":?" in value

    def test_mysql_accepts_the_largest_row_a_backup_restores(self, name):
        command = self._load(name)["services"]["db"]["command"]

        assert "--max_allowed_packet=256M" in command

    def test_every_declared_volume_is_used(self, name):
        compose = self._load(name)
        used = {
            str(mount).split(":")[0]
            for service in compose["services"].values()
            for mount in service.get("volumes", [])
        }

        assert set(compose.get("volumes") or {}) <= used

    def test_the_session_length_can_be_set(self, name):
        backend = self._load(name)["services"]["backend"]["environment"]

        assert "${ACCESS_TOKEN_EXPIRE_MINUTES:-30}" == str(
            backend["ACCESS_TOKEN_EXPIRE_MINUTES"]
        )
