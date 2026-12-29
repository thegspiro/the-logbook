"""install.sh must finish with an application that runs, and lose nothing.

It asked Docker for Ubuntu packages on Debian, took any Docker for one with
Compose, replaced a .env (and the encryption key in it) without keeping a copy,
ran Alembic against a backend that was migrating itself, and wrote a host
install whose settings named containers that do not exist there. These tests
source the script and replace the system commands it calls with stand-ins.
"""

import re
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).parents[2]
INSTALL = REPO / "install.sh"

pytestmark = pytest.mark.unit


def _install(tmp_path: Path, command: str, *, stdin: str = ""):
    """Source install.sh for the folder ``tmp_path``, then run ``command``.

    ``sudo`` logs what it is asked to run and what is piped into it.
    """
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(exist_ok=True)
    sudo = bin_dir / "sudo"
    sudo.write_text(
        "#!/bin/bash\n"
        f'echo "$*" >> "{tmp_path}/sudo.log"\n'
        f'[[ "$1" == tee || $# -eq 1 ]] && cat >> "{tmp_path}/sudo.log"\n'
        "exit 0\n"
    )
    sudo.chmod(0o755)
    return subprocess.run(
        ["/bin/bash", "-c", f'source "{INSTALL}"\nSCRIPT_DIR="{tmp_path}"\n{command}'],
        capture_output=True,
        text=True,
        input=stdin,
        env={
            "PATH": f"{bin_dir}:/usr/bin:/bin",
            "USER": "chief",
            "LOGBOOK_INSTALL_SOURCE_ONLY": "1",
        },
        cwd=tmp_path,
        timeout=60,
    )


def _sudo_log(tmp_path: Path) -> str:
    return (tmp_path / "sudo.log").read_text()


def _env(path: Path) -> dict[str, str]:
    return dict(
        line.split("=", 1)
        for line in path.read_text().splitlines()
        if re.match(r"[A-Za-z_]\w*=", line)
    )


class TestInstallingDocker:
    def test_debian_gets_the_debian_repository(self, tmp_path):
        result = _install(
            tmp_path,
            'command() { [[ "$2" != docker ]] && builtin command "$@"; }\n'
            'curl() { echo "curl $*" >&2; }; lsb_release() { echo trixie; }\n'
            "ID=debian; install_docker",
        )

        assert result.returncode == 0, result.stderr
        assert "download.docker.com/linux/debian/gpg" in result.stderr
        assert "download.docker.com/linux/debian" in _sudo_log(tmp_path)
        assert "linux/ubuntu" not in _sudo_log(tmp_path)

    def test_a_docker_without_compose_gets_compose(self, tmp_path):
        result = _install(
            tmp_path,
            f'docker() {{ [[ "$1 $2" != "compose version" || -s "{tmp_path}/sudo.log" ]]; }}\n'
            "install_docker_compose",
        )

        assert result.returncode == 0, result.stdout + result.stderr
        assert "install -y docker-compose-plugin" in _sudo_log(tmp_path)

    def test_docker_runs_through_sudo_until_the_next_login(self, tmp_path):
        # The user is in the docker group only from the next login on.
        docker = tmp_path / "bin" / "docker"
        docker.parent.mkdir()
        docker.write_text("#!/bin/sh\nexit 1\n")
        docker.chmod(0o755)

        result = _install(
            tmp_path, "use_sudo_for_docker_if_needed; docker compose build"
        )

        assert result.returncode == 0, result.stdout + result.stderr
        assert "docker compose build" in _sudo_log(tmp_path)


class TestReplacingTheSettings:
    def _setup(self, tmp_path: Path, stdin: str = ""):
        example = (REPO / ".env.example").read_text()
        (tmp_path / ".env.example").write_text(example)
        return _install(
            tmp_path,
            "PUBLIC_URL=https://logbook.example.org; setup_environment",
            stdin=stdin,
        )

    def test_a_replaced_env_is_kept(self, tmp_path):
        (tmp_path / ".env").write_text("ENCRYPTION_KEY=the-only-copy\n")

        result = _install(tmp_path, "keep_old_env")

        assert result.returncode == 0, result.stderr
        [kept] = tmp_path.glob(".env.old.*")
        assert kept.read_text() == "ENCRYPTION_KEY=the-only-copy\n"
        assert kept.stat().st_mode & 0o777 == 0o600
        # The only place that replaces the file goes through it.
        script = INSTALL.read_text()
        assert script.index("        keep_old_env\n") < script.index(
            'cp "$SCRIPT_DIR/.env.example" "$SCRIPT_DIR/.env"'
        )

    def test_without_a_terminal_the_env_is_kept_and_completed(self, tmp_path):
        (tmp_path / ".env").write_text(
            "ENCRYPTION_KEY=mine\nSECURITY_REQUIRE_TLS=false\n"
            "ALLOWED_ORIGINS=http://localhost:3000\n"
        )

        result = self._setup(tmp_path)

        assert result.returncode == 0, result.stdout + result.stderr
        env = _env(tmp_path / ".env")
        assert env["ENCRYPTION_KEY"] == "mine"
        # Otherwise the backend refuses every request sent to the public name.
        assert env["ALLOWED_ORIGINS"].endswith(",https://logbook.example.org")

    def test_secrets_are_written_to_their_own_lines_only(self, tmp_path):
        result = self._setup(tmp_path)

        assert result.returncode == 0, result.stdout + result.stderr
        text = (tmp_path / ".env").read_text()
        for key in ("SECRET_KEY", "DB_PASSWORD", "REDIS_PASSWORD"):
            assert text.count(_env(tmp_path / ".env")[key]) == 1


class TestStarting:
    def test_the_backend_is_left_to_migrate_itself(self):
        commands = [
            line
            for line in INSTALL.read_text().splitlines()
            if not line.lstrip().startswith("#")
        ]
        assert not [line for line in commands if "alembic" in line]

    @pytest.mark.parametrize(("exits", "ready"), [("true", True), ("false", False)])
    def test_waiting_reports_what_happened(self, tmp_path, exits, ready):
        result = _install(tmp_path, f"sleep() {{ :; }}\nwait_until_ready {exits}")

        assert (result.returncode == 0) is ready
        assert ("ready" in result.stdout) is ready

    def test_help_needs_neither_sudo_nor_a_public_address(self):
        result = subprocess.run(
            ["/bin/bash", str(INSTALL), "--help"],
            capture_output=True,
            text=True,
            timeout=30,
        )

        assert result.returncode == 0, result.stdout + result.stderr
        assert "--traditional" in result.stdout


class TestTraditionalInstall:
    def test_the_settings_name_this_machine_not_containers(self, tmp_path):
        env = tmp_path / ".env"
        env.write_text((REPO / ".env.example").read_text())

        result = _install(tmp_path, f'adapt_env_for_host "{env}"')

        assert result.returncode == 0, result.stderr
        values = _env(env)
        assert values["DB_HOST"] == "localhost"
        assert values["REDIS_HOST"] == "localhost"
        assert values["CLAMAV_HOST"] == "localhost"
        # systemd hands an inline comment to the backend as part of the value.
        assert values["LOG_LEVEL"] == "INFO"
        assert values["ENABLE_DOCS"] == "true"

    def test_an_external_database_is_left_alone(self, tmp_path):
        env = tmp_path / ".env"
        env.write_text("DB_HOST=db.example.org\n")

        _install(tmp_path, f'adapt_env_for_host "{env}"')

        assert _env(env)["DB_HOST"] == "db.example.org"

    @pytest.mark.parametrize(
        ("node", "npm", "ok"),
        [
            ("v22.22.1", "10.9.7", True),
            ("v24.1.0", "11.0.0", True),
            ("v20.19.2", "10.9.7", False),
            ("v22.22.1", "9.2.0", False),
            (None, None, False),
        ],
    )
    def test_an_old_node_is_refused_before_anything_is_installed(
        self, tmp_path, node, npm, ok
    ):
        stubs = "command() { return 1; }\n"
        if node:
            stubs = f"node() {{ echo {node}; }}\nnpm() {{ echo {npm}; }}\n"

        result = _install(tmp_path, stubs + "require_frontend_node")

        assert (result.returncode == 0) is ok, result.stdout + result.stderr
        assert not (tmp_path / "sudo.log").exists()
        body = INSTALL.read_text().split("\ntraditional_deployment() {")[1]
        assert body.index("require_frontend_node || exit 1") < body.index("apt-get")

    def test_redis_gets_the_generated_password(self, tmp_path):
        _install(tmp_path, "configure_redis_password s3cret")

        log = _sudo_log(tmp_path)
        assert "requirepass s3cret" in log
        assert "restart redis-server" in log

    def test_the_scanner_listens_where_the_backend_looks(self, tmp_path):
        _install(tmp_path, "configure_clamd")

        log = _sudo_log(tmp_path)
        assert "TCPSocket 3310" in log
        assert "TCPAddr 127.0.0.1" in log
        assert "ListenStream=127.0.0.1:3310" in log
        assert "StreamMaxLength 60M" in log

    def test_the_backend_is_reached_through_nginx_only(self):
        unit = INSTALL.read_text()
        assert "uvicorn main:app --host 127.0.0.1 --port 3001" in unit
        assert "0.0.0.0 --port" not in unit
        # ffmpeg and the other helpers it runs are not in the virtualenv.
        assert "/backend/venv/bin:/usr/local/bin:/usr/bin:/bin" in unit
