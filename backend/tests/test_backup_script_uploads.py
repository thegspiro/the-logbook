"""scripts/backup.sh must back up uploads where a Docker install keeps them.

Every upload writer uses /app/uploads inside the backend container: a named
volume in the main compose stack, a bind from /mnt/user/appdata on Unraid.
Neither leaves anything at $PROJECT_DIR/uploads, which is the only place the
script used to look, so every Docker backup silently went out without the
uploaded files. These tests source the script's functions with `docker`
replaced by a stub that serves a fake /app from a temporary directory, and
check the archive each layout produces and where a restore writes it.
"""

import gzip
import os
import shutil
import subprocess
import sys
import tarfile
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest

REPO = Path(__file__).parents[2]
BACKUP_SH = REPO / "scripts" / "backup.sh"

# Answers `docker ps` from $STUB_PS_NAMES and runs `docker exec` commands on
# the host with /app mapped to $STUB_ROOT/app, logging every call.
DOCKER_STUB = r"""#!/bin/bash
echo "docker $*" >> "$STUB_LOG"
case "$1" in
    ps)
        # `ps -a` also lists the containers that exist but are not running.
        [[ "$*" == *" -a "* && -n "${STUB_STOPPED:-}" ]] && printf '%s\n' $STUB_STOPPED
        [[ -n "${STUB_PS_NAMES:-}" ]] && printf '%s\n' $STUB_PS_NAMES
        exit 0
        ;;
    cp)
        [[ -n "${STUB_TAR_FAIL:-}" ]] && exit 2
        exec tar -cf - -C "$STUB_ROOT/app" "${2##*/}"
        ;;
    container)
        [[ " $STUB_PS_NAMES ${STUB_STOPPED:-} " == *" ${3} "* ]]
        exit
        ;;
    inspect)
        [[ "$*" == *".Config.Env"* ]] && echo '[]' || echo 'sha256:stub'
        exit 0
        ;;
    run)
        cd "$STUB_ROOT/app" || exit 1
        if [[ "$*" == *"--entrypoint tar "* ]]; then
            while [[ "$1" != "sha256:stub" ]]; do shift; done
            shift
            args=()
            for a in "$@"; do args+=("${a/#\/app/$STUB_ROOT/app}"); done
            exec tar "${args[@]}"
        fi
        shift
        while [[ "$1" != "-c" ]]; do shift; done
        exec python "$@"
        ;;
    exec)
        shift
        [[ "$1" == "-i" ]] && shift
        shift  # container name
        if [[ -n "${STUB_TAR_FAIL:-}" && "$1" == "tar" ]]; then
            exit 2
        fi
        args=()
        for a in "$@"; do
            args+=("${a/#\/app/$STUB_ROOT/app}")
        done
        exec "${args[@]}"
        ;;
esac
exit 1
"""


@pytest.fixture
def env(tmp_path: Path) -> Iterator[dict[str, str]]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    (tmp_path / "project").mkdir()
    (tmp_path / "work").mkdir()
    (tmp_path / "container" / "app").mkdir(parents=True)
    values = {
        "PATH": f"{bin_dir}:/usr/bin:/bin",
        "HOME": str(tmp_path),
        "STUB_LOG": str(tmp_path / "docker.log"),
        "STUB_ROOT": str(tmp_path / "container"),
        "TMP_ROOT": str(tmp_path),
        "TEST_BACKUP_NAME": f"logbook_test_{uuid.uuid4().hex}",
    }
    _install_docker(values, "")
    yield values
    shutil.rmtree(Path("/tmp") / values["TEST_BACKUP_NAME"], ignore_errors=True)


def _install_docker(env: dict[str, str], names: str) -> None:
    stub = Path(env["PATH"].split(":", 1)[0]) / "docker"
    stub.write_text(DOCKER_STUB)
    stub.chmod(0o755)
    env["STUB_PS_NAMES"] = names


def _run(env: dict[str, str], body: str) -> subprocess.CompletedProcess:
    root = env["TMP_ROOT"]
    script = (
        f'source "{BACKUP_SH}"\n'
        f'PROJECT_DIR="{root}/project"\n'
        'BACKUP_NAME="$TEST_BACKUP_NAME"\n'
        f'mkdir -p "/tmp/$BACKUP_NAME"\n'
        f"{body}\n"
    )
    return subprocess.run(
        ["/bin/bash", "-c", script],
        capture_output=True,
        text=True,
        env=env,
        timeout=20,
    )


def _archive_members(path: Path) -> set[str]:
    with tarfile.open(path) as archive:
        return set(archive.getnames())


def _write(base: Path, files: dict[str, str]) -> None:
    for name, content in files.items():
        target = base / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content)


def _archive(env: dict[str, str]) -> Path:
    return Path("/tmp") / env["TEST_BACKUP_NAME"] / "uploads.tar.gz"


@pytest.mark.unit
class TestBackupUploads:
    def test_docker_install_archives_the_backend_containers_uploads(self, env):
        _install_docker(env, "logbook-db intranet-backend")
        _write(
            Path(env["STUB_ROOT"]) / "app" / "uploads",
            {"documents/report.pdf": "pdf", "photos/a.jpg": "jpg"},
        )

        result = _run(env, "backup_uploads")

        assert result.returncode == 0, result.stderr + result.stdout
        log = Path(env["STUB_LOG"]).read_text()
        assert "docker cp intranet-backend:/app/uploads -" in log, log
        assert {
            "uploads/documents/report.pdf",
            "uploads/photos/a.jpg",
        } <= _archive_members(_archive(env))

    def test_unraid_container_name_is_found(self, env):
        _install_docker(env, "logbook-db logbook-backend")
        _write(Path(env["STUB_ROOT"]) / "app" / "uploads", {"x.txt": "x"})

        result = _run(env, "backup_uploads")

        assert result.returncode == 0, result.stderr + result.stdout
        assert (
            "docker cp logbook-backend:/app/uploads -"
            in Path(env["STUB_LOG"]).read_text()
        )
        assert "uploads/x.txt" in _archive_members(_archive(env))

    def test_backend_container_override_wins(self, env):
        _install_docker(env, "intranet-backend")
        _write(Path(env["STUB_ROOT"]) / "app" / "uploads", {"x.txt": "x"})
        env["BACKEND_CONTAINER"] = "custom-api"

        result = _run(env, "backup_uploads")

        assert result.returncode == 0, result.stderr + result.stdout
        assert (
            "docker cp custom-api:/app/uploads -" in Path(env["STUB_LOG"]).read_text()
        )

    def test_failed_container_archive_fails_the_backup(self, env):
        _install_docker(env, "intranet-backend")
        (Path(env["STUB_ROOT"]) / "app" / "uploads").mkdir()
        env["STUB_TAR_FAIL"] = "1"

        result = _run(env, "backup_uploads")

        assert result.returncode != 0
        assert "Archiving uploads from container intranet-backend failed" in (
            result.stdout
        )
        assert not _archive(env).exists()

    def test_a_stopped_backends_uploads_are_archived(self, env):
        _install_docker(env, "logbook-db")
        env["STUB_STOPPED"] = "intranet-backend"
        _write(Path(env["STUB_ROOT"]) / "app" / "uploads", {"x.txt": "x"})
        _write(Path(env["TMP_ROOT"]) / "project" / "uploads", {"stray.txt": "no"})

        result = _run(env, "backup_uploads")

        assert result.returncode == 0, result.stderr + result.stdout
        members = _archive_members(_archive(env))
        assert "uploads/x.txt" in members
        assert "uploads/stray.txt" not in members

    def test_traditional_install_archives_the_project_directory(self, env):
        _write(Path(env["TMP_ROOT"]) / "project" / "uploads", {"a/b.txt": "b"})

        result = _run(env, "backup_uploads")

        assert result.returncode == 0, result.stderr + result.stdout
        assert "uploads/a/b.txt" in _archive_members(_archive(env))

    def test_docker_without_a_backend_falls_back_to_the_project_directory(self, env):
        _install_docker(env, "logbook-db")
        _write(Path(env["TMP_ROOT"]) / "project" / "uploads", {"a.txt": "a"})

        result = _run(env, "backup_uploads")

        assert result.returncode == 0, result.stderr + result.stdout
        assert "uploads/a.txt" in _archive_members(_archive(env))

    def test_neither_present_says_uploads_were_not_backed_up(self, env):
        _install_docker(env, "logbook-db")

        result = _run(env, "backup_uploads")

        assert result.returncode == 0, result.stderr + result.stdout
        assert "Uploaded files were NOT backed up" in result.stdout
        assert "no running backend container" in result.stdout
        assert not _archive(env).exists()


def _install_bucket_check(
    env: dict[str, str],
    output: str,
    exit_code: int = 0,
    name: str = "migrate_uploads_to_remote.py",
):
    """The backend's store inventory, as the docker stub runs it: a host
    ``python`` on a script under the fake /app. ``name`` is the command an
    image of that age carries: ``migrate_uploads_to_s3.py`` before 2026-10-25."""
    script = Path(env["STUB_ROOT"]) / "app" / "scripts" / name
    script.parent.mkdir(parents=True, exist_ok=True)
    script.write_text(
        f"import sys\n"
        f"with open({env['STUB_LOG']!r}, 'a') as f:\n"
        f"    print(' '.join(sys.argv), file=f)\n"
        f"sys.stdout.write({output!r})\nsys.exit({exit_code})\n"
    )
    python = Path(env["PATH"].split(":", 1)[0]) / "python"
    if not python.exists():
        python.symlink_to(sys.executable)


@pytest.mark.unit
class TestBucketNotice:
    """A department's own bucket is not on the uploads volume, so the backup
    says which buckets it left out."""

    def _uploads(self, env):
        _install_docker(env, "intranet-backend")
        _write(Path(env["STUB_ROOT"]) / "app" / "uploads", {"a/b.pdf": "pdf"})

    def test_buckets_holding_files_are_named(self, env):
        self._uploads(env)
        _install_bucket_check(
            env,
            '[{"organization_id": "org-1", "platform": "s3", "bucket": "dept-files",'
            ' "files": 3}, {"organization_id": "org-2", "platform": "googledrive",'
            ' "bucket": "0ADrive1234567890", "files": 1}]',
        )

        result = _run(env, "backup_uploads")

        assert result.returncode == 0, result.stderr + result.stdout
        assert "NOT in this backup" in result.stdout
        assert "s3 dept-files: 3 file(s) of organization org-1" in result.stdout
        assert (
            "googledrive 0ADrive1234567890: 1 file(s) of organization org-2"
            in result.stdout
        )
        log = Path(env["STUB_LOG"]).read_text()
        assert "migrate_uploads_to_remote.py --stores" in log
        assert "migrate_uploads_to_s3.py --buckets" not in log
        assert "docker run --rm -i --memory=384m --memory-swap=384m" in log
        assert "--network container:intranet-backend" in log
        assert "--volumes-from intranet-backend:ro" in log

    def test_an_older_backend_image_is_asked_by_the_old_name(self, env):
        """A host script updated before its backend image: the image has only
        ``migrate_uploads_to_s3.py``, and the notice must still appear."""
        self._uploads(env)
        _install_bucket_check(
            env,
            '[{"organization_id": "org-1", "platform": "s3", "bucket": "dept-files",'
            ' "files": 2}]',
            name="migrate_uploads_to_s3.py",
        )

        result = _run(env, "backup_uploads")

        assert result.returncode == 0, result.stderr + result.stdout
        assert "s3 dept-files: 2 file(s) of organization org-1" in result.stdout
        assert "migrate_uploads_to_s3.py --buckets" in Path(env["STUB_LOG"]).read_text()

    def test_no_bucket_files_says_nothing(self, env):
        self._uploads(env)
        _install_bucket_check(env, "[]")

        result = _run(env, "backup_uploads")

        assert result.returncode == 0, result.stderr + result.stdout
        assert "NOT in this backup" not in result.stdout
        assert "Could not" not in result.stdout

    def test_a_failed_check_does_not_fail_the_backup(self, env):
        self._uploads(env)
        _install_bucket_check(env, "", exit_code=2)

        result = _run(env, "backup_uploads")

        assert result.returncode == 0, result.stderr + result.stdout
        assert "Could not check for files kept" in result.stdout
        assert _archive(env).exists()


@pytest.mark.unit
class TestRestoreUploads:
    def _make_archive(self, tmp: Path) -> Path:
        src = tmp / "src"
        _write(src / "uploads", {"documents/r.pdf": "restored"})
        archive = tmp / "uploads.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            tar.add(src / "uploads", arcname="uploads")
        return archive

    def test_docker_restore_writes_into_the_backend_container(self, env):
        tmp = Path(env["TMP_ROOT"])
        archive = self._make_archive(tmp)
        _install_docker(env, "intranet-backend")
        (Path(env["STUB_ROOT"]) / "app" / "uploads").mkdir()

        result = _run(env, f'restore_uploads "{archive}" "{tmp}/work"')

        assert result.returncode == 0, result.stderr + result.stdout
        restored = Path(env["STUB_ROOT"]) / "app" / "uploads" / "documents" / "r.pdf"
        assert restored.read_text() == "restored"
        assert not (tmp / "project" / "uploads").exists()
        assert (
            "docker exec -i intranet-backend tar -xf - --no-overwrite-dir "
            "-C /app/uploads" in Path(env["STUB_LOG"]).read_text()
        )

    def test_restore_before_the_backend_starts_reaches_its_volume(self, env):
        """The documented rollback restores with only MySQL running. The files
        used to land in a folder beside the script, which nothing reads, and
        the restore reported success."""
        tmp = Path(env["TMP_ROOT"])
        archive = self._make_archive(tmp)
        _install_docker(env, "intranet-mysql")
        env["STUB_STOPPED"] = "intranet-backend"
        (Path(env["STUB_ROOT"]) / "app" / "uploads").mkdir()

        result = _run(env, f'restore_uploads "{archive}" "{tmp}/work"')

        assert result.returncode == 0, result.stderr + result.stdout
        restored = Path(env["STUB_ROOT"]) / "app" / "uploads" / "documents" / "r.pdf"
        assert restored.read_text() == "restored"
        assert not (tmp / "project" / "uploads").exists()
        log = Path(env["STUB_LOG"]).read_text()
        assert "--volumes-from intranet-backend --entrypoint tar" in log

    @pytest.mark.parametrize("named", ["", "logbook-station12-backend"])
    @pytest.mark.parametrize("stray_folder", [False, True])
    def test_restore_without_a_backend_container_changes_nothing(
        self, env, stray_folder, named
    ):
        if named:
            env["BACKEND_CONTAINER"] = named
        tmp = Path(env["TMP_ROOT"])
        name = "logbook_backup_20261227_000000"
        content = tmp / name
        content.mkdir()
        self._make_archive(tmp).rename(content / "uploads.tar.gz")
        with gzip.open(content / "database.sql.gz", "wt") as dump:
            dump.write("CREATE TABLE users (id INT);\n")
        backup = tmp / f"{name}.tar.gz"
        with tarfile.open(backup, "w:gz") as tar:
            tar.add(content, arcname=name)
        _install_docker(env, "intranet-mysql")
        if stray_folder:
            (tmp / "project" / "uploads").mkdir()

        result = _run(env, f'restore_backup "{backup}" <<< yes')

        assert result.returncode == 1, result.stderr + result.stdout
        assert "docker compose create backend" in result.stdout + result.stderr
        assert "exec" not in Path(env["STUB_LOG"]).read_text()
        assert not list((tmp / "project").rglob("r.pdf"))

    def test_docker_restore_refuses_an_unsafe_archive(self, env):
        tmp = Path(env["TMP_ROOT"])
        archive = tmp / "evil.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            info = tarfile.TarInfo("uploads/link")
            info.type = tarfile.SYMTYPE
            info.linkname = "/etc/passwd"
            tar.addfile(info)
        _install_docker(env, "intranet-backend")
        (Path(env["STUB_ROOT"]) / "app" / "uploads").mkdir()

        result = _run(env, f'restore_uploads "{archive}" "{tmp}/work"')

        assert result.returncode != 0
        assert "exec -i" not in Path(env["STUB_LOG"]).read_text()

    def test_traditional_restore_writes_into_the_project_directory(self, env):
        tmp = Path(env["TMP_ROOT"])
        archive = self._make_archive(tmp)

        result = _run(env, f'restore_uploads "{archive}" "{tmp}/work"')

        assert result.returncode == 0, result.stderr + result.stdout
        restored = tmp / "project" / "uploads" / "documents" / "r.pdf"
        assert restored.read_text() == "restored"


@pytest.mark.unit
def test_sourcing_the_script_does_not_run_a_backup(env):
    result = _run(env, "true")

    assert result.returncode == 0, result.stderr
    assert "Starting backup process" not in result.stdout
    assert not os.path.exists(env["STUB_LOG"])
