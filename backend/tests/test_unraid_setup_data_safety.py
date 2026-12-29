"""The Unraid installer must never lose a department's data.

`cp ... 2>/dev/null || true` hid every failed copy, and the update backup's
folder was never created, so each run printed "Backup created" over nothing.
The uninstall then deleted the originals, and a "fresh" install over an
existing database wrote new keys that cannot read it. These tests run the real
functions with stand-in docker and folders.
"""

import re
import subprocess
from pathlib import Path

import pytest

UNRAID = Path(__file__).parents[2] / "unraid"
UNRAID_SETUP = UNRAID / "unraid-setup.sh"

pytestmark = pytest.mark.unit


def _function(name: str) -> str:
    match = re.search(
        rf"^{name}\(\) \{{.*?^\}}\n", UNRAID_SETUP.read_text(), re.S | re.M
    )
    assert match, f"{name}() not found in unraid-setup.sh"
    return match.group(0)


def _run(
    tmp_path: Path,
    functions: list[str],
    body: str,
    *,
    install_type: str = "1",
    answers: str = "",
    prelude: str = "",
) -> subprocess.CompletedProcess[str]:
    script = "\n".join(
        [
            "set -e",
            "RED= GREEN= YELLOW= BLUE= NC=",
            f"INSTALL_DIR={tmp_path / 'install'}",
            f"BACKUP_DIR={tmp_path / 'backups'}",
            f"INSTALL_TYPE={install_type}",
            'COMPOSE="docker compose"',
            f"DOCKER_LOG={tmp_path / 'docker.log'}",
            'docker() { echo "$*" >> "$DOCKER_LOG"; }',
            'print_header() { echo "== $1"; }',
            'print_info() { echo "INFO $1"; }',
            'print_success() { echo "OK $1"; }',
            'print_warning() { echo "WARN $1"; }',
            'print_error() { echo "ERR $1"; }',
            'ask() { local reply; read -r reply; printf -v "$1" "%s" "$reply"; }',
            prelude,
            *[_function(name) for name in functions],
            body,
        ]
    )
    return subprocess.run(
        ["bash", "-c", script],
        input=answers,
        capture_output=True,
        text=True,
        env={"PATH": "/usr/bin:/bin"},
        timeout=60,
    )


@pytest.fixture
def install_dir(tmp_path: Path) -> Path:
    root = tmp_path / "install"
    for name in ("mysql", "data", "uploads", "redis", "logs"):
        (root / name).mkdir(parents=True)
    (root / "mysql" / "ibdata1").write_text("rows")
    (root / "uploads" / "roster.pdf").write_text("file")
    (root / ".env").write_text("ENCRYPTION_KEY=original\n")
    return root


# A copy that cannot be completed: a full disk, a dead array, a bad path.
FAILING_COPY = "cp() { return 1; }"


class TestBackupBeforeUpdate:
    def test_the_backup_holds_the_data(self, tmp_path, install_dir):
        result = _run(
            tmp_path,
            ["copy_install_data", "backup_existing_data"],
            "backup_existing_data",
            install_type="2",
        )

        assert result.returncode == 0, result.stdout + result.stderr
        (backup,) = (tmp_path / "backups").iterdir()
        assert (backup / "mysql" / "ibdata1").read_text() == "rows"
        assert (backup / "uploads" / "roster.pdf").read_text() == "file"
        assert (backup / ".env").read_text() == "ENCRYPTION_KEY=original\n"
        # It holds the encryption key beside the data it unlocks.
        assert backup.stat().st_mode & 0o077 == 0

    def test_uploads_kept_on_another_disk_are_copied_not_linked(
        self, tmp_path, install_dir
    ):
        other_disk = tmp_path / "disk2"
        (install_dir / "uploads").rename(other_disk)
        (install_dir / "uploads").symlink_to(other_disk)

        result = _run(
            tmp_path,
            ["copy_install_data", "backup_existing_data"],
            "backup_existing_data",
            install_type="2",
        )

        assert result.returncode == 0, result.stdout + result.stderr
        (backup,) = (tmp_path / "backups").iterdir()
        assert not (backup / "uploads").is_symlink()
        assert (backup / "uploads" / "roster.pdf").read_text() == "file"

    def test_a_failed_backup_stops_the_update(self, tmp_path, install_dir):
        result = _run(
            tmp_path,
            ["copy_install_data", "backup_existing_data"],
            "backup_existing_data\necho CARRIED-ON",
            install_type="2",
            prelude=FAILING_COPY,
        )

        assert result.returncode != 0
        assert "Backup created" not in result.stdout
        assert "CARRIED-ON" not in result.stdout
        assert "up -d" in result.stdout  # how to restart what was stopped


class TestUninstall:
    FUNCTIONS = ["copy_install_data", "uninstall_application"]

    def test_data_is_deleted_only_after_it_was_copied(self, tmp_path, install_dir):
        result = _run(tmp_path, self.FUNCTIONS, "uninstall_application", answers="2\n")

        assert result.returncode == 0, result.stdout + result.stderr
        (backup,) = (tmp_path / "backups").iterdir()
        assert (backup / "mysql" / "ibdata1").read_text() == "rows"
        assert not (install_dir / "mysql").exists()

    def test_a_failed_final_backup_deletes_nothing(self, tmp_path, install_dir):
        result = _run(
            tmp_path,
            self.FUNCTIONS,
            "uninstall_application",
            answers="2\n",
            prelude=FAILING_COPY,
        )

        assert result.returncode != 0
        assert "Final backup saved" not in result.stdout
        assert (install_dir / "mysql" / "ibdata1").read_text() == "rows"
        assert (install_dir / "uploads" / "roster.pdf").read_text() == "file"

    def test_an_unrecognised_answer_removes_nothing(self, tmp_path, install_dir):
        result = _run(
            tmp_path, self.FUNCTIONS, "uninstall_application", answers="yes\n"
        )

        assert result.returncode != 0
        assert not (tmp_path / "docker.log").exists()
        assert (install_dir / "mysql" / "ibdata1").exists()

    def test_every_container_the_compose_files_name_is_removed(
        self, tmp_path, install_dir
    ):
        names = set()
        for compose in UNRAID.glob("docker-compose-*.yml"):
            names |= set(
                re.findall(r"^\s*container_name: (\S+)", compose.read_text(), re.M)
            )

        _run(
            tmp_path,
            self.FUNCTIONS,
            "uninstall_application",
            answers="1\n",
            prelude=_containers_line(),
        )

        removed = [
            line
            for line in (tmp_path / "docker.log").read_text().splitlines()
            if line.startswith("rm -f")
        ]
        assert names <= set(" ".join(removed).split())


def _containers_line() -> str:
    match = re.search(r"^CONTAINERS=.*$", UNRAID_SETUP.read_text(), re.M)
    return match.group(0) if match else ""


class TestInstallChoice:
    def test_fresh_install_refuses_an_existing_database(self, tmp_path, install_dir):
        result = _run(tmp_path, ["check_install_choice"], "check_install_choice")

        assert result.returncode != 0
        assert "option 2" in result.stdout

    def test_update_without_the_keys_refuses_an_existing_database(
        self, tmp_path, install_dir
    ):
        (install_dir / ".env").unlink()

        result = _run(
            tmp_path, ["check_install_choice"], "check_install_choice", install_type="2"
        )

        assert result.returncode != 0
        assert ".env" in result.stdout

    @pytest.mark.parametrize("choice", ["", "5", "y"])
    def test_an_unknown_choice_is_not_a_fresh_install(self, tmp_path, choice):
        result = _run(
            tmp_path,
            ["check_install_choice"],
            "check_install_choice",
            install_type=f"'{choice}'",
        )

        assert result.returncode != 0

    @pytest.mark.parametrize("choice", ["1", "2", "3", "4"])
    def test_an_empty_server_accepts_every_choice(self, tmp_path, choice):
        result = _run(
            tmp_path,
            ["check_install_choice"],
            "check_install_choice",
            install_type=choice,
        )

        assert result.returncode == 0, result.stdout + result.stderr

    @pytest.mark.parametrize("choice", ["2", "3", "4"])
    def test_an_existing_install_accepts_the_others(
        self, tmp_path, install_dir, choice
    ):
        result = _run(
            tmp_path,
            ["check_install_choice"],
            "check_install_choice",
            install_type=choice,
        )

        assert result.returncode == 0, result.stdout + result.stderr

    def test_the_choice_is_checked_before_anything_is_stopped(self):
        main = _function("main")

        assert main.index("check_install_choice") < main.index("uninstall_application")
        assert main.index("check_install_choice") < main.index("cleanup_containers")


def test_a_new_env_keeps_a_copy_of_the_one_it_replaces(tmp_path):
    # Left behind by an uninstall that removed the data. Its key still opens
    # the backups taken before that.
    install = tmp_path / "install"
    install.mkdir()
    (install / ".env").write_text("ENCRYPTION_KEY=original\n")

    result = _run(
        tmp_path,
        ["generate_env"],
        "generate_env",
        prelude="prompt_https_origin() { HTTPS_ORIGIN=https://logbook.example.com; }",
    )

    assert result.returncode == 0, result.stdout + result.stderr
    (kept,) = install.glob(".env.old.*")
    assert kept.read_text() == "ENCRYPTION_KEY=original\n"
    assert kept.stat().st_mode & 0o077 == 0
    assert "ENCRYPTION_KEY=original" not in (install / ".env").read_text()


def test_a_running_container_is_reported_as_running(tmp_path):
    # `docker ps` prints the name in its last column, after the status, so the
    # old pattern "name.*Up" could never match.
    prelude = (
        'docker() { case "$*" in *status=running*logbook-db*|*logbook-db*'
        "status=running*) echo abc123 ;; esac; }"
    )
    result = _run(
        tmp_path,
        ["report_container"],
        "report_container logbook-db Database\nreport_container logbook-redis Redis",
        prelude=prelude,
    )

    assert "OK Database container is running" in result.stdout
    assert "WARN Redis container" in result.stdout


def test_the_summary_prints_the_configured_backend_port(tmp_path):
    install = tmp_path / "install"
    install.mkdir()
    (install / ".env").write_text(
        "ALLOWED_ORIGINS=https://logbook.example.com\nBACKEND_PORT=9001\n"
    )

    result = _run(
        tmp_path, ["display_summary"], "display_summary", prelude="UNRAID_IP=10.0.0.5"
    )

    assert "http://10.0.0.5:9001/health" in result.stdout
