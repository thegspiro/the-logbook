"""One install per department, several on one host (docs/DEPARTMENT_INSTALLS.md).

Each department's install lives in its own directory with its own .env.
``install.sh --docker --department <name> --port <port>`` gives it its own
Compose project, container names and loopback ports, so two installs on one
host never share a container, a database volume or a network, and neither
opens a plaintext port beside the host's nginx. These tests source the
installer's functions and render the Compose stack the way the installer runs
it.
"""

import json
import shutil
import socket
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
INSTALL = ROOT / "install.sh"
COMPOSE_FILES = (
    "docker-compose.yml",
    "docker-compose.prod.yml",
    "docker-compose.department.yml",
)


def _install(command: str, cwd: Path) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["/bin/bash", "-c", f'source "{INSTALL}"\nSCRIPT_DIR="{cwd}"\n{command}'],
        capture_output=True,
        text=True,
        env={
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
            "LOGBOOK_INSTALL_SOURCE_ONLY": "1",
        },
        cwd=cwd,
        timeout=30,
    )


def _env(path: Path) -> dict[str, str]:
    values = {}
    for line in path.read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key.strip()] = value
    return values


def _free_port_pair() -> int:
    for _ in range(50):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        if port < 65534:
            with socket.socket() as probe:
                if probe.connect_ex(("127.0.0.1", port + 1)) != 0:
                    return port
    pytest.skip("no free port pair")


@pytest.fixture
def fresh_env(tmp_path):
    env = tmp_path / ".env"
    env.write_text(
        "FRONTEND_URL=https://station12.logbook.example.org\n"
        "ALLOWED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000\n"
        "FRONTEND_PORT=3000\n"
        "PUBLIC_SITE_PORT=3002\n"
        "COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml\n"
    )
    return env


@pytest.mark.unit
class TestDepartmentArguments:
    @pytest.mark.parametrize(
        ("name", "port"),
        [("station12", "3100"), ("a", "1024"), ("north-county-fd", "65534")],
    )
    def test_accepts(self, tmp_path, name, port):
        result = _install(
            f'DEPARTMENT="{name}"; DEPARTMENT_PORT="{port}"; validate_department_args',
            tmp_path,
        )
        assert result.returncode == 0, result.stderr + result.stdout

    @pytest.mark.parametrize(
        ("name", "port"),
        [
            ("Station12", "3100"),  # Docker refuses upper case in project names
            ("station_12", "3100"),
            ("-station", "3100"),
            ("station-", "3100"),
            ("a" * 31, "3100"),
            ("station12", ""),
            ("station12", "80"),
            ("station12", "65535"),  # the public website takes the port above
            ("station12", "31x0"),
            ("", "3100"),
        ],
    )
    def test_refuses(self, tmp_path, name, port):
        result = _install(
            f'DEPARTMENT="{name}"; DEPARTMENT_PORT="{port}"; validate_department_args',
            tmp_path,
        )
        assert result.returncode != 0

    def test_no_department_is_the_single_install(self, tmp_path):
        result = _install("validate_department_args", tmp_path)
        assert result.returncode == 0

    def test_department_needs_docker_mode(self, tmp_path):
        result = subprocess.run(
            [
                "/bin/bash",
                str(INSTALL),
                "--traditional",
                "--department",
                "station12",
                "--port",
                "3100",
                "--public-url",
                "https://station12.logbook.example.org",
            ],
            capture_output=True,
            text=True,
            timeout=30,
        )
        assert result.returncode != 0
        assert "--docker" in result.stdout + result.stderr


@pytest.mark.unit
class TestConfigureDepartment:
    def test_writes_the_department_settings(self, tmp_path, fresh_env):
        port = _free_port_pair()
        result = _install(
            f'DEPARTMENT=station12; DEPARTMENT_PORT={port}; configure_department "{fresh_env}"',
            tmp_path,
        )
        assert result.returncode == 0, result.stderr + result.stdout
        env = _env(fresh_env)
        assert env["COMPOSE_PROJECT_NAME"] == "logbook-station12"
        assert env["LOGBOOK_CONTAINER_PREFIX"] == "logbook-station12"
        assert env["FRONTEND_PORT"] == str(port)
        assert env["PUBLIC_SITE_PORT"] == str(port + 1)
        assert env["COMPOSE_FILE"] == ":".join(COMPOSE_FILES)
        assert fresh_env.read_text().count("FRONTEND_PORT=") == 1

    def test_rerun_with_the_same_values_is_unchanged(self, tmp_path, fresh_env):
        port = _free_port_pair()
        command = f'DEPARTMENT=station12; DEPARTMENT_PORT={port}; configure_department "{fresh_env}"'
        assert _install(command, tmp_path).returncode == 0
        first = fresh_env.read_text()
        # A re-run (an upgrade) finds its own stack on the port: not a clash.
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", port))
            listener.listen()
            result = _install(command, tmp_path)
        assert result.returncode == 0, result.stderr + result.stdout
        assert fresh_env.read_text() == first

    def test_never_renames_an_existing_install(self, tmp_path, fresh_env):
        port = _free_port_pair()
        with fresh_env.open("a") as f:
            f.write("COMPOSE_PROJECT_NAME=logbook-station7\n")
        result = _install(
            f'DEPARTMENT=station12; DEPARTMENT_PORT={port}; configure_department "{fresh_env}"',
            tmp_path,
        )
        assert result.returncode != 0
        assert "logbook-station7" in result.stdout
        assert _env(fresh_env)["COMPOSE_PROJECT_NAME"] == "logbook-station7"

    @pytest.mark.skipif(shutil.which("ss") is None, reason="ss is not installed")
    @pytest.mark.parametrize("offset", [0, 1])
    def test_refuses_a_port_in_use(self, tmp_path, fresh_env, offset):
        port = _free_port_pair()
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", port + offset))
            listener.listen()
            result = _install(
                f'DEPARTMENT=station12; DEPARTMENT_PORT={port}; configure_department "{fresh_env}"',
                tmp_path,
            )
        assert result.returncode != 0
        assert f"Port {port + offset} is already in use" in result.stdout
        assert "COMPOSE_PROJECT_NAME" not in fresh_env.read_text()

    def test_refuses_the_retained_volumes_of_a_removed_install(
        self, tmp_path, fresh_env
    ):
        # `docker compose down` without -v keeps the volumes; a new install
        # under that name would mount the old department's data.
        port = _free_port_pair()
        docker = (
            'docker() { [[ "$1 $2" == "volume ls" ]] '
            "&& echo logbook-station12_mysql_data; return 0; }"
        )
        result = _install(
            f"{docker}; DEPARTMENT=station12; DEPARTMENT_PORT={port}; "
            f'configure_department "{fresh_env}"',
            tmp_path,
        )
        assert result.returncode != 0
        assert "already exist" in result.stdout
        assert "COMPOSE_PROJECT_NAME" not in fresh_env.read_text()

    def test_allowed_origins_strips_quotes_like_compose(self, tmp_path):
        env = tmp_path / ".env"
        env.write_text(
            'FRONTEND_URL="https://station12.logbook.example.org"\n'
            "ALLOWED_ORIGINS='http://localhost:3000'\n"
        )
        result = _install(f'reconcile_allowed_origins "{env}"', tmp_path)
        assert result.returncode == 0, result.stderr + result.stdout
        assert _env(env)["ALLOWED_ORIGINS"] == (
            "http://localhost:3000,https://station12.logbook.example.org"
        )

    def test_allowed_origins_gets_the_public_origin(self, tmp_path, fresh_env):
        result = _install(f'reconcile_allowed_origins "{fresh_env}"', tmp_path)
        assert result.returncode == 0, result.stderr + result.stdout
        origins = _env(fresh_env)["ALLOWED_ORIGINS"].split(",")
        assert "https://station12.logbook.example.org" in origins

    def test_deployment_selects_the_department_override(self, tmp_path, fresh_env):
        command = f'env_compose_file_has "{fresh_env}" docker-compose.department.yml'
        assert _install(command, tmp_path).returncode != 0
        with fresh_env.open("a") as f:
            f.write(f'COMPOSE_FILE="{":".join(COMPOSE_FILES)}" # department\n')
        assert _install(command, tmp_path).returncode == 0

    def test_installer_adds_the_override_to_every_compose_call(self):
        source = INSTALL.read_text()
        assert (
            'COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.department.yml"' in source
        )


def _compose_config(tmp_path: Path, name: str | None, port: int | None) -> dict:
    lines = [
        "SECRET_KEY=x",
        "ENCRYPTION_KEY=x",
        "ENCRYPTION_SALT=x",
        "DB_PASSWORD=x",
        "MYSQL_ROOT_PASSWORD=x",
        "REDIS_PASSWORD=x",
    ]
    files = COMPOSE_FILES[:2]
    if name:
        lines += [
            f"COMPOSE_PROJECT_NAME=logbook-{name}",
            f"LOGBOOK_CONTAINER_PREFIX=logbook-{name}",
            f"FRONTEND_PORT={port}",
            f"PUBLIC_SITE_PORT={port + 1}",
        ]
        files = COMPOSE_FILES
    env_file = tmp_path / f"{name or 'single'}.env"
    env_file.write_text("\n".join(lines) + "\n")
    args = [
        "docker",
        "compose",
        "--project-directory",
        str(ROOT),
        "--env-file",
        str(env_file),
    ]
    for f in files:
        args += ["-f", str(ROOT / f)]
    result = subprocess.run(
        [*args, "config", "--format", "json"],
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def _has_compose() -> bool:
    if shutil.which("docker") is None:
        return False
    return (
        subprocess.run(["docker", "compose", "version"], capture_output=True).returncode
        == 0
    )


@pytest.mark.unit
@pytest.mark.skipif(not _has_compose(), reason="docker compose is not installed")
class TestTwoDepartmentsOnOneHost:
    def test_nothing_is_shared(self, tmp_path):
        alpha = _compose_config(tmp_path, "alpha", 3100)
        bravo = _compose_config(tmp_path, "bravo", 3110)
        for key in ("name",):
            assert alpha[key] != bravo[key]

        def containers(c):
            return {s.get("container_name") for s in c["services"].values()} - {None}

        def volumes(c):
            return {v["name"] for v in c["volumes"].values()}

        def networks(c):
            return {n["name"] for n in c["networks"].values()}

        assert containers(alpha)
        assert not containers(alpha) & containers(bravo)
        assert all(n.startswith("logbook-alpha-") for n in containers(alpha))
        assert "logbook-alpha_mysql_data" in volumes(alpha)
        assert not volumes(alpha) & volumes(bravo)
        assert not networks(alpha) & networks(bravo)

    def test_only_loopback_ports_are_published(self, tmp_path):
        alpha = _compose_config(tmp_path, "alpha", 3100)
        published = [
            (p.get("host_ip"), str(p["published"]))
            for s in alpha["services"].values()
            for p in s.get("ports", [])
        ]
        assert sorted(published) == [("127.0.0.1", "3100"), ("127.0.0.1", "3101")]

    def test_single_install_keeps_its_names(self, tmp_path):
        single = _compose_config(tmp_path, None, None)
        assert single["services"]["backend"]["container_name"] == "intranet-backend"
        assert single["services"]["mysql"]["container_name"] == "intranet-mysql"
