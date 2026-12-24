"""What scripts/backup.sh and backup-sidecar.sh do when a run goes wrong.

Each case here once ended badly: a second department's backup read the first
department's containers, a failed run left every member's records readable in
/tmp and never told the application, a restore of an older backup left the
newer release's tables behind, and a mistyped option made a backup.
"""

import gzip
import json
import os
import stat
import subprocess
import tarfile
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest

REPO = Path(__file__).parents[2]
BACKUP_SH = REPO / "scripts" / "backup.sh"
SIDECAR = REPO / "scripts" / "backup-sidecar.sh"
KEYGEN = REPO / "scripts" / "backup-keygen.sh"

pytestmark = pytest.mark.unit

MYSQLDUMP_STUB = """#!/bin/bash
if [[ " $* " == *" --version "* ]]; then
    echo "${STUB_DUMP_VERSION:-mysqldump  Ver 8.0.46 for Linux on x86_64}"
    exit 0
fi
echo "mysqldump $*" >> "$STUB_LOG"
[[ -z "${STUB_DUMP_FAIL:-}" ]] || exit 2
echo 'CREATE TABLE users (id INT);'
"""

# Answers the "which tables are there" query, and keeps the SQL it is fed.
MYSQL_STUB = """#!/bin/bash
echo "mysql $*" >> "$STUB_LOG"
if [[ " $* " == *" -e "* ]]; then
    [[ -z "${STUB_TABLES:-}" ]] || printf '%s\\n' $STUB_TABLES
else
    cat > "$STUB_RESTORED"
fi
"""


def _stub(directory: Path, name: str, text: str) -> None:
    path = directory / name
    path.write_text(text)
    path.chmod(0o755)


@pytest.fixture
def env(tmp_path: Path) -> Iterator[dict[str, str]]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    (tmp_path / "backups").mkdir()
    _stub(bin_dir, "mysqldump", MYSQLDUMP_STUB)
    _stub(bin_dir, "mysql", MYSQL_STUB)
    _stub(
        bin_dir,
        "docker",
        '#!/bin/bash\n[[ "$1" == ps ]] && printf "%s\\n" ${STUB_PS_NAMES:-}\nexit 0\n',
    )
    name = f"logbook_backup_{uuid.uuid4().hex}"
    yield {
        "PATH": f"{bin_dir}:/usr/bin:/bin",
        "HOME": str(tmp_path),
        "STUB_LOG": str(tmp_path / "calls.log"),
        "STUB_RESTORED": str(tmp_path / "restored.sql"),
        "TEST_NAME": name,
        "BACKUP_LOCATION": str(tmp_path / "backups"),
        "BACKUP_KEYS_DIR": str(tmp_path / "keys"),
        "DB_HOST": "db.example.internal",
        "DB_USER": "logbook",
        "DB_PASSWORD": "secret",
        "DB_NAME": "the_logbook",
    }
    subprocess.run(["rm", "-rf", f"/tmp/{name}", f"/tmp/{name}.tar.gz"], check=False)


def _source(env: dict[str, str], body: str, stdin: str = ""):
    return subprocess.run(
        ["/bin/bash", "-c", f'source "{BACKUP_SH}"\nBACKUP_NAME="$TEST_NAME"\n{body}'],
        capture_output=True,
        text=True,
        env=env,
        input=stdin,
        timeout=30,
    )


def _status(env: dict[str, str]) -> dict:
    return json.loads((Path(env["BACKUP_LOCATION"]) / ".backup_status").read_text())


class TestDepartmentContainers:
    """Two departments on one host run containers with different prefixes."""

    RUNNING = "intranet-mysql intranet-backend logbook-east-mysql logbook-east-backend"

    @pytest.mark.parametrize(
        ("prefix", "database", "backend"),
        [
            ("logbook-east", "logbook-east-mysql", "logbook-east-backend"),
            ("", "intranet-mysql", "intranet-backend"),
        ],
    )
    def test_each_install_uses_its_own_containers(self, env, prefix, database, backend):
        env["STUB_PS_NAMES"] = self.RUNNING
        env["LOGBOOK_CONTAINER_PREFIX"] = prefix

        result = _source(env, "detect_db_container; detect_backend_container")

        assert result.stdout.split() == [database, backend], result.stderr

    def test_a_stopped_department_does_not_fall_back_to_another(self, env):
        env["STUB_PS_NAMES"] = "intranet-mysql intranet-backend"
        env["LOGBOOK_CONTAINER_PREFIX"] = "logbook-east"

        result = _source(env, "detect_db_container; detect_backend_container")

        assert result.stdout.split() == []


class TestEnvFileValues:
    @pytest.mark.parametrize(
        ("line", "value"),
        [
            ("DB_NAME=intranet_db   # the database", "intranet_db"),
            ('DB_NAME="intranet_db" # the database', "intranet_db"),
            ("DB_NAME=pass#word", "pass#word"),
            ("DB_NAME='a # b'", "a # b"),
        ],
    )
    def test_a_comment_after_a_value_is_not_part_of_it(
        self, env, tmp_path, line, value
    ):
        env_file = tmp_path / "env"
        env_file.write_text(line + "\n")

        result = _source(env, f'ENV_FILE="{env_file}"; env_file_get DB_NAME')

        assert result.stdout == value


class TestFailedRun:
    def test_the_failure_is_recorded_for_the_application(self, env):
        env["STUB_DUMP_FAIL"] = "1"

        result = _source(env, "run_backup")

        assert result.returncode != 0
        assert _status(env)["ok"] is False

    def test_nothing_readable_is_left_in_tmp(self, env):
        env["STUB_DUMP_FAIL"] = "1"

        _source(env, "run_backup")

        assert not Path("/tmp", env["TEST_NAME"]).exists()

    def test_only_the_owner_can_read_the_work_folder(self, env):
        _source(env, "create_backup_dir")

        mode = stat.S_IMODE(Path("/tmp", env["TEST_NAME"]).stat().st_mode)
        assert mode == 0o700

    def test_only_the_owner_can_read_an_unencrypted_archive(self, env):
        result = _source(env, "run_backup")

        assert result.returncode == 0, result.stdout + result.stderr
        archive = Path(env["BACKUP_LOCATION"], f"{env['TEST_NAME']}.tar.gz")
        assert stat.S_IMODE(archive.stat().st_mode) == 0o600
        assert _status(env)["ok"] is True

    @pytest.mark.parametrize(
        "args", [["--resotre", "x.tar.gz"], ["--destination", "s4"], ["--destination"]]
    )
    def test_a_mistyped_option_does_not_make_a_backup(self, env, args):
        result = subprocess.run(
            ["/bin/bash", str(BACKUP_SH), *args],
            capture_output=True,
            text=True,
            env=env,
            timeout=30,
        )

        assert result.returncode != 0
        assert not Path(env["STUB_LOG"]).exists()


class TestFileChangedWhileArchived:
    """GNU tar exits 1 when a file changes while it is read; 2 is a failure."""

    @pytest.fixture
    def uploads(self, env, tmp_path):
        (tmp_path / "project" / "uploads").mkdir(parents=True)
        return env

    def _tar(self, env, code: int) -> None:
        bin_dir = Path(env["PATH"].split(":", 1)[0])
        _stub(
            bin_dir,
            "tar",
            f'#!/bin/bash\n/usr/bin/tar "$@"\n[[ "$*" == *uploads ]] && exit {code}\n'
            "exit 0\n",
        )

    @pytest.mark.parametrize(("code", "ok"), [(1, True), (2, False)])
    def test_the_host_script(self, uploads, tmp_path, code, ok):
        self._tar(uploads, code)

        result = _source(
            uploads,
            f'PROJECT_DIR="{tmp_path}/project"\ncreate_backup_dir\nbackup_uploads',
        )

        assert (result.returncode == 0) is ok, result.stdout + result.stderr

    @pytest.mark.parametrize(("code", "ok"), [(1, True), (2, False)])
    def test_the_function_the_nightly_container_uses(self, uploads, tmp_path, code, ok):
        self._tar(uploads, code)
        library = REPO / "scripts" / "backup_crypto.sh"
        call = f'bk_archive_folder "{tmp_path}/project" uploads "{tmp_path}/u.tar.gz"'

        result = subprocess.run(
            ["/bin/bash", "-c", f'source "{library}"; {call}'],
            capture_output=True,
            text=True,
            env=uploads,
            timeout=30,
        )

        assert (result.returncode == 0) is ok, result.stdout + result.stderr
        assert SIDECAR.read_text().count("! bk_archive_folder / ") == 2


class TestTraditionalInstallUploads:
    """Without Docker the backend still writes to the fixed /app/uploads."""

    def test_they_are_backed_up_and_restored_in_place(self, env, tmp_path):
        uploads = tmp_path / "app" / "uploads"
        uploads.mkdir(parents=True)
        (uploads / "form.pdf").write_text("signed")
        (tmp_path / "project").mkdir()
        setup = (
            f'PROJECT_DIR="{tmp_path}/project"\nUPLOADS_CONTAINER_PATH="{uploads}"\n'
        )

        backup = _source(env, setup + "create_backup_dir\nbackup_uploads")
        archive = f"/tmp/{env['TEST_NAME']}/uploads.tar.gz"
        (uploads / "form.pdf").unlink()
        restore = _source(env, setup + f'restore_uploads "{archive}" "{tmp_path}/work"')

        assert backup.returncode == 0, backup.stdout + backup.stderr
        assert restore.returncode == 0, restore.stdout + restore.stderr
        assert (uploads / "form.pdf").read_text() == "signed"


class TestMariaDb:
    """MySQL's mysqldump asks for a table MariaDB (the ARM install) lacks."""

    def test_the_host_script_skips_column_statistics(self, env):
        result = _source(env, "create_backup_dir; backup_database")

        assert result.returncode == 0, result.stderr
        calls = Path(env["STUB_LOG"]).read_text().splitlines()
        assert len(calls) == 2
        assert all("--column-statistics=0" in call for call in calls)

    def test_a_mariadb_client_is_not_given_an_option_it_rejects(self, env):
        env["STUB_DUMP_VERSION"] = "mysqldump  Ver 10.19 Distrib 10.11.6-MariaDB"

        result = _source(env, "create_backup_dir; backup_database")

        assert result.returncode == 0, result.stderr
        assert "column-statistics" not in Path(env["STUB_LOG"]).read_text()

    def test_the_nightly_container_skips_column_statistics(self, env):
        result = subprocess.run(
            ["/bin/bash", str(SIDECAR)],
            capture_output=True,
            text=True,
            env={
                **env,
                "RUN_ONCE": "1",
                "VERIFY_EVERY_N_BACKUPS": "0",
                "BACKUP_DIR": env["BACKUP_LOCATION"],
            },
            timeout=30,
        )

        assert result.returncode == 0, result.stderr
        calls = Path(env["STUB_LOG"]).read_text().splitlines()
        assert len(calls) == 2
        assert all("--column-statistics=0" in call for call in calls)


class TestRestore:
    def _archive(self, tmp_path: Path) -> Path:
        src = tmp_path / "src" / "logbook_backup_x"
        src.mkdir(parents=True)
        with gzip.open(src / "database.sql.gz", "wt") as dump:
            dump.write("CREATE TABLE users (id INT);\n")
        archive = tmp_path / "logbook_backup_x.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            tar.add(src, arcname=src.name)
        return archive

    def test_tables_newer_than_the_backup_are_dropped_first(self, env, tmp_path):
        env["STUB_TABLES"] = "users added_last_week"

        result = _source(env, f'restore_backup "{self._archive(tmp_path)}"', "yes\n")

        assert result.returncode == 0, result.stdout + result.stderr
        sql = Path(env["STUB_RESTORED"]).read_text()
        drop = sql.index("DROP TABLE IF EXISTS `added_last_week`;")
        assert drop < sql.index("CREATE TABLE users")

    def test_a_damaged_dump_leaves_the_database_alone(self, env, tmp_path):
        src = tmp_path / "bad" / "logbook_backup_x"
        src.mkdir(parents=True)
        whole = gzip.compress(os.urandom(4096))
        (src / "database.sql.gz").write_bytes(whole[: len(whole) // 2])
        archive = tmp_path / "bad.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            tar.add(src, arcname=src.name)

        result = _source(env, f'restore_backup "{archive}"', "yes\n")

        assert result.returncode != 0
        assert not Path(env["STUB_RESTORED"]).exists()

    def test_the_extracted_records_are_removed_when_a_restore_fails(
        self, env, tmp_path
    ):
        before = set(Path("/tmp").glob("logbook_restore_*"))
        _stub(Path(env["PATH"].split(":", 1)[0]), "mysql", "#!/bin/bash\nexit 1\n")

        result = _source(env, f'restore_backup "{self._archive(tmp_path)}"', "yes\n")

        assert result.returncode != 0
        left = set(Path("/tmp").glob("logbook_restore_*")) - before
        assert left == set()


class TestReplacingKeys:
    def _keys(self, tmp_path: Path) -> Path:
        keys = tmp_path / "keys"
        keys.mkdir()
        (keys / "backup-drill.key").write_text("a" * 64 + "\n")
        (keys / "backup-recipient.pem").write_text("old certificate\n")
        return keys

    def _force(self, keys: Path, *args: str, answer: str = ""):
        return subprocess.run(
            ["/bin/bash", str(KEYGEN), "--keys-dir", str(keys), "--force", *args],
            capture_output=True,
            text=True,
            input=answer,
            timeout=60,
        )

    def test_the_keys_in_use_survive_an_unconfirmed_replacement(self, tmp_path):
        keys = self._keys(tmp_path)

        result = self._force(keys, "--drill-key-only", answer="no\n")

        assert result.returncode != 0
        assert (keys / "backup-drill.key").read_text() == "a" * 64 + "\n"
        assert (keys / "backup-recipient.pem").read_text() == "old certificate\n"
        assert sorted(p.name for p in keys.iterdir()) == [
            "backup-drill.key",
            "backup-recipient.pem",
        ]

    def test_replaced_keys_are_kept_for_the_older_backups(self, tmp_path):
        keys = self._keys(tmp_path)

        result = self._force(keys, "--drill-key-only", "--yes")

        assert result.returncode == 0, result.stderr
        assert (keys / "backup-drill.key").read_text() != "a" * 64 + "\n"
        kept = [p.read_text() for p in keys.glob("backup-drill.key.old.*")]
        assert kept == ["a" * 64 + "\n"]

    def test_help_shows_every_option(self):
        result = subprocess.run(
            ["/bin/bash", str(KEYGEN), "--help"],
            capture_output=True,
            text=True,
            timeout=30,
        )

        assert "--yes" in result.stdout
        assert "set -euo" not in result.stdout
