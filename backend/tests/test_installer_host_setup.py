"""The one-line installer on hosts unlike the one it was written on.

The documented command runs it in whatever folder the shell is in, usually a
home folder, which `git clone` refuses; Mint and Pop!_OS were sent to Docker
repositories that do not exist; and the shell that has just installed Docker
is not in the docker group yet, so the build that follows was refused.
"""

import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).parents[2]
INSTALLER = REPO / "scripts" / "universal-install.sh"
SOURCE = INSTALLER.read_text()

pytestmark = pytest.mark.unit


def _bash(tmp_path: Path, command: str, **env: str) -> subprocess.CompletedProcess:
    """Run a command with the installer's functions, without installing."""
    library = tmp_path / "lib.sh"
    library.write_text(SOURCE.replace('\nmain "$@"\n', "\n"))
    return subprocess.run(
        ["bash", "-c", f'source "{library}"\n{command}'],
        capture_output=True,
        text=True,
        cwd=tmp_path,
        env={"PATH": f"{tmp_path}/bin:/usr/bin:/bin", "HOME": str(tmp_path), **env},
        timeout=30,
    )


def _stub(tmp_path: Path, name: str, body: str) -> None:
    (tmp_path / "bin").mkdir(exist_ok=True)
    stub = tmp_path / "bin" / name
    stub.write_text(f"#!/bin/bash\n{body}\n")
    stub.chmod(0o755)


class TestInstallFolder:
    def _resolve(self, tmp_path, folder: Path, explicit: str = ""):
        return _bash(
            tmp_path,
            f'cd "{folder}"; INSTALL_DIR="{explicit}"; '
            'resolve_install_dir && echo "DIR=$INSTALL_DIR"',
        )

    def test_a_home_folder_gets_a_subfolder(self, tmp_path):
        home = tmp_path / "home"
        home.mkdir()
        (home / ".bashrc").write_text("")

        result = self._resolve(tmp_path, home)

        assert f"DIR={home}/the-logbook" in result.stdout, result.stderr

    @pytest.mark.parametrize("checkout", [True, False])
    def test_an_empty_folder_or_a_checkout_is_used_itself(self, tmp_path, checkout):
        folder = tmp_path / "here"
        folder.mkdir()
        if checkout:
            (folder / "docker-compose.yml").write_text("")

        result = self._resolve(tmp_path, folder)

        assert f"DIR={folder}\n" in result.stdout, result.stderr

    def test_a_named_folder_with_other_files_is_refused(self, tmp_path):
        folder = tmp_path / "used"
        folder.mkdir()
        (folder / "notes.txt").write_text("mine")

        result = self._resolve(tmp_path, tmp_path, str(folder))

        assert result.returncode == 1
        assert str(folder) in result.stdout


class TestOptions:
    @pytest.mark.parametrize(
        "options", ["--profile", "--profile huge", "--dir", "--public-url"]
    )
    def test_a_missing_or_unknown_value_is_named(self, tmp_path, options):
        result = _bash(tmp_path, f"parse_args {options}")

        assert result.returncode == 1
        assert "[ERROR]" in result.stdout
        assert options.split()[0] in result.stdout

    @pytest.mark.parametrize(
        ("gigabytes", "profile"),
        # A machine sold as 3, 4 or 8 GB reports slightly less.
        [(2.9, "minimal"), (3.8, "standard"), (6.5, "standard"), (7.7, "full")],
    )
    def test_auto_matches_the_sizes_the_help_gives(self, tmp_path, gigabytes, profile):
        kilobytes = int(gigabytes * 1024 * 1024)
        _stub(tmp_path, "grep", f'echo "MemTotal: {kilobytes} kB"')

        result = _bash(tmp_path, 'PROFILE=auto; detect_memory; echo "P=$PROFILE"')

        assert f"P={profile}\n" in result.stdout


class TestArchitecture:
    def test_32_bit_arm_is_refused(self, tmp_path):
        _stub(tmp_path, "uname", "echo armv7l")

        result = _bash(tmp_path, "detect_architecture")

        assert result.returncode == 1
        assert "32-bit ARM" in result.stdout

    @pytest.mark.parametrize(
        ("machine", "force", "platform"),
        [("aarch64", "false", ""), ("x86_64", "true", "linux/arm64")],
    )
    def test_only_a_forced_platform_is_set(self, tmp_path, machine, force, platform):
        _stub(tmp_path, "uname", f"echo {machine}")

        result = _bash(
            tmp_path,
            f'FORCE_ARM={force}; detect_architecture; INSTALL_DIR="{tmp_path}"; '
            'select_compose_file; echo "PLATFORM=${DOCKER_DEFAULT_PLATFORM:-}"',
        )

        assert f"PLATFORM={platform}\n" in result.stdout, result.stderr


class TestDockerRepository:
    @pytest.mark.parametrize(
        ("os_release", "expected"),
        [
            (
                "ID=ubuntu\nVERSION_CODENAME=noble\nUBUNTU_CODENAME=noble",
                "ubuntu noble",
            ),
            (
                "ID=linuxmint\nID_LIKE='ubuntu debian'\nVERSION_CODENAME=xia\n"
                "UBUNTU_CODENAME=noble",
                "ubuntu noble",
            ),
            ("ID=debian\nVERSION_CODENAME=trixie", "debian trixie"),
            ("ID=raspbian\nVERSION_CODENAME=bookworm", "raspbian bookworm"),
            (
                "ID=linuxmint\nID_LIKE=debian\nVERSION_CODENAME=gigi\n"
                "DEBIAN_CODENAME=trixie",
                "debian trixie",
            ),
        ],
    )
    def test_apt(self, tmp_path, os_release, expected):
        release = tmp_path / "os-release"
        release.write_text(os_release + "\n")

        result = _bash(tmp_path, f'docker_apt_source "{release}"')

        assert result.stdout.strip() == expected, result.stderr

    @pytest.mark.parametrize(
        ("os_id", "folder"),
        [("fedora", "fedora"), ("rhel", "rhel"), ("rocky", "centos")],
    )
    def test_dnf(self, tmp_path, os_id, folder):
        _stub(tmp_path, "sudo", 'echo "$*"')

        result = _bash(tmp_path, f"OS={os_id}; install_docker_rhel")

        assert f"download.docker.com/linux/{folder}/docker-ce.repo" in result.stdout


class TestDockerAccess:
    def test_docker_goes_through_sudo_until_the_next_login(self, tmp_path):
        _stub(tmp_path, "docker", '[[ -n "$AS_ROOT" ]] && echo "ran $*"')
        _stub(tmp_path, "sudo", 'AS_ROOT=1 exec "$@"')

        result = _bash(tmp_path, "require_docker && docker compose version")

        assert "ran compose version" in result.stdout, result.stdout + result.stderr

    def test_a_stopped_docker_is_explained(self, tmp_path):
        _stub(tmp_path, "docker", "exit 1")
        _stub(tmp_path, "sudo", 'exec "$@"')

        result = _bash(tmp_path, "require_docker")

        assert result.returncode == 1
        assert "Docker is not running" in result.stdout


class TestProfiles:
    def _create(self, tmp_path, profile: str) -> dict[str, str]:
        result = _bash(
            tmp_path,
            f'INSTALL_DIR="{tmp_path}"; PROFILE={profile}; ARCH=x86_64; '
            "PUBLIC_URL=https://logbook.example.org; create_env_file; "
            "enable_full_profile",
        )
        assert result.returncode == 0, result.stdout + result.stderr
        return dict(
            line.split("=", 1)
            for line in (tmp_path / ".env").read_text().splitlines()
            if "=" in line and not line.startswith("#")
        )

    def test_full_can_be_restarted_with_a_plain_command(self, tmp_path):
        env = self._create(tmp_path, "full")

        assert env["COMPOSE_PROFILES"] == "with-search,with-s3"
        assert env["MINIO_ROOT_USER"] == "logbook"
        assert len(env["MINIO_ROOT_PASSWORD"]) >= 16
        assert len(env["ELASTIC_PASSWORD"]) >= 16

    def test_a_kept_env_keeps_its_own_values(self, tmp_path):
        (tmp_path / ".env").write_text(
            "FRONTEND_URL=https://logbook.example.org\n"
            "COMPOSE_PROFILES=production\nELASTIC_PASSWORD=mine\n"
        )

        env = self._create(tmp_path, "full")

        assert env["COMPOSE_PROFILES"] == "production,with-search,with-s3"
        assert env["ELASTIC_PASSWORD"] == "mine"

    def test_the_production_stack_reads_the_tuning(self, tmp_path):
        env = self._create(tmp_path, "minimal")
        production = (REPO / "docker-compose.prod.yml").read_text()

        for name in ("MYSQL_MAX_CONNECTIONS", "MYSQL_BUFFER_POOL_SIZE"):
            assert name in env
            assert f"=${{{name}:-" in production
        # Nothing read these, so changing them did nothing.
        for name in ("REDIS_MAXMEMORY", "BACKEND_WORKERS", "ENABLE_MINIO"):
            assert name not in env
