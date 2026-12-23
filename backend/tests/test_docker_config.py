"""
Docker Configuration Validation Tests (Unit-Level)

These tests validate Dockerfiles, docker-compose configurations, and the health
endpoint contract WITHOUT requiring a running Docker daemon. They parse and
inspect the configuration files directly to catch misconfigurations early.

Run with:
    pytest tests/test_docker_config.py -v
"""

import re
import subprocess
from pathlib import Path

import pytest
import yaml

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

ROOT_DIR = Path(__file__).resolve().parents[2]  # the-logbook/
BACKEND_DIR = ROOT_DIR / "backend"
FRONTEND_DIR = ROOT_DIR / "frontend"


def _read(path: Path) -> str:
    """Read a file and return its contents."""
    return path.read_text(encoding="utf-8")


def _parse_dockerfile_stages(content: str) -> list[dict]:
    """
    Parse a Dockerfile into a list of stage dicts.
    Each dict has keys: name, base, instructions (list of (cmd, args) tuples).
    Handles backslash line continuations so multi-line instructions are joined.
    """
    # First, join backslash-continued lines
    logical_lines: list[str] = []
    raw_lines = content.splitlines()
    i = 0
    while i < len(raw_lines):
        line = raw_lines[i]
        while line.rstrip().endswith("\\") and i + 1 < len(raw_lines):
            line = line.rstrip()[:-1] + " " + raw_lines[i + 1].strip()
            i += 1
        logical_lines.append(line)
        i += 1

    stages: list[dict] = []
    current: dict | None = None

    for line in logical_lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue

        parts = stripped.split(None, 1)
        if not parts:
            continue

        instruction = parts[0].upper()
        args = parts[1] if len(parts) > 1 else ""

        if instruction == "FROM":
            # e.g. "python:3.13-slim as base" or "dependencies as production"
            from_match = re.match(r"(.+?)\s+[Aa][Ss]\s+(\S+)", args)
            if from_match:
                base_image, stage_name = from_match.groups()
            else:
                base_image = args.strip()
                stage_name = f"_stage_{len(stages)}"
            current = {
                "name": stage_name,
                "base": base_image.strip(),
                "instructions": [],
            }
            stages.append(current)
        elif current is not None:
            current["instructions"].append((instruction, args))

    return stages


def _get_instructions(stage: dict, keyword: str) -> list[str]:
    """Return all args for a given instruction keyword within a stage."""
    return [args for cmd, args in stage["instructions"] if cmd == keyword]


# ===========================================================================
# Backend Dockerfile Tests
# ===========================================================================


class TestBackendDockerfile:
    """Validate backend/Dockerfile structure and best practices."""

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.path = BACKEND_DIR / "Dockerfile"
        self.content = _read(self.path)
        self.stages = _parse_dockerfile_stages(self.content)

    def test_dockerfile_exists(self):
        assert self.path.exists(), "backend/Dockerfile is missing"

    def test_has_multi_stage_build(self):
        assert len(self.stages) >= 3, (
            f"Expected at least 3 build stages (base, dependencies, production), "
            f"found {len(self.stages)}: {[s['name'] for s in self.stages]}"
        )

    def test_has_production_stage(self):
        stage_names = [s["name"] for s in self.stages]
        assert (
            "production" in stage_names
        ), f"Missing 'production' stage. Found: {stage_names}"

    def test_has_development_stage(self):
        stage_names = [s["name"] for s in self.stages]
        assert (
            "development" in stage_names
        ), f"Missing 'development' stage. Found: {stage_names}"

    def test_production_stage_has_healthcheck(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        healthchecks = _get_instructions(prod, "HEALTHCHECK")
        assert (
            len(healthchecks) > 0
        ), "Production stage is missing a HEALTHCHECK instruction"

    def test_healthcheck_targets_health_endpoint(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        healthchecks = _get_instructions(prod, "HEALTHCHECK")
        hc_text = " ".join(healthchecks)
        assert (
            "/health" in hc_text
        ), f"HEALTHCHECK does not reference /health endpoint: {hc_text}"

    def test_production_exposes_correct_port(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        exposed = _get_instructions(prod, "EXPOSE")
        assert any(
            "3001" in e for e in exposed
        ), f"Production stage should EXPOSE 3001, got: {exposed}"

    def test_production_runs_as_non_root(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        users = _get_instructions(prod, "USER")
        assert len(users) > 0, "Production stage should switch to a non-root USER"
        assert users[-1].strip() != "root", "Production stage should not run as root"

    def test_production_copies_application_code(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        copies = _get_instructions(prod, "COPY")
        copy_text = " ".join(copies)
        assert "main.py" in copy_text, "Production stage must COPY main.py"
        assert "app/" in copy_text, "Production stage must COPY app/ directory"

    def test_production_copies_operator_scripts(self):
        """docs/UPGRADING.md tells operators to `docker exec ... python
        scripts/encrypt_uploads.py`; the production image must carry them."""
        prod = next(s for s in self.stages if s["name"] == "production")
        copies = _get_instructions(prod, "COPY")
        assert any(
            c.split()[0].rstrip("/") == "scripts" for c in copies
        ), f"Production stage must COPY scripts/ directory, got: {copies}"

    def test_production_drops_the_test_user_seeder(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        runs = " ".join(_get_instructions(prod, "RUN"))
        assert "rm -f scripts/seed_test_users.py" in runs

    def test_production_has_cmd(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        cmds = _get_instructions(prod, "CMD")
        assert len(cmds) > 0, "Production stage must have a CMD instruction"
        cmd_text = " ".join(cmds)
        assert (
            "uvicorn" in cmd_text
        ), f"Production CMD should run uvicorn, got: {cmd_text}"

    def test_base_uses_slim_image(self):
        base = self.stages[0]
        assert (
            "slim" in base["base"] or "alpine" in base["base"]
        ), f"Base image should use a slim/alpine variant for smaller size, got: {base['base']}"

    def test_python_env_vars_set(self):
        """Verify recommended Python environment variables for containers."""
        assert (
            "PYTHONUNBUFFERED" in self.content
        ), "PYTHONUNBUFFERED should be set for proper container logging"
        assert (
            "PYTHONDONTWRITEBYTECODE" in self.content
        ), "PYTHONDONTWRITEBYTECODE should be set to avoid .pyc files in containers"


# ===========================================================================
# Frontend Dockerfile Tests
# ===========================================================================


class TestFrontendDockerfile:
    """Validate frontend/Dockerfile structure and best practices."""

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.path = FRONTEND_DIR / "Dockerfile"
        self.content = _read(self.path)
        self.stages = _parse_dockerfile_stages(self.content)

    def test_dockerfile_exists(self):
        assert self.path.exists(), "frontend/Dockerfile is missing"

    def test_has_multi_stage_build(self):
        assert (
            len(self.stages) >= 2
        ), f"Expected at least 2 build stages, found {len(self.stages)}"

    def test_has_production_stage(self):
        stage_names = [s["name"] for s in self.stages]
        assert (
            "production" in stage_names
        ), f"Missing 'production' stage. Found: {stage_names}"

    def test_production_uses_nginx(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        assert (
            "nginx" in prod["base"]
        ), f"Production stage should use nginx, got: {prod['base']}"

    def test_production_stage_has_healthcheck(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        healthchecks = _get_instructions(prod, "HEALTHCHECK")
        assert (
            len(healthchecks) > 0
        ), "Frontend production stage is missing a HEALTHCHECK instruction"

    def test_production_exposes_port_80(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        exposed = _get_instructions(prod, "EXPOSE")
        assert any(
            "80" in e for e in exposed
        ), f"Frontend production stage should EXPOSE 80, got: {exposed}"

    def test_copies_nginx_config(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        copies = _get_instructions(prod, "COPY")
        copy_text = " ".join(copies)
        assert "nginx.conf" in copy_text, "Production stage must COPY custom nginx.conf"

    def test_copies_built_assets(self):
        prod = next(s for s in self.stages if s["name"] == "production")
        copies = _get_instructions(prod, "COPY")
        copy_text = " ".join(copies)
        assert (
            "dist" in copy_text or "build" in copy_text
        ), "Production stage must COPY built frontend assets"

    def test_build_stage_has_build_command(self):
        build = next(
            (s for s in self.stages if s["name"] == "build"),
            None,
        )
        if build is None:
            pytest.skip("No explicit 'build' stage found")
        runs = _get_instructions(build, "RUN")
        run_text = " ".join(runs)
        assert (
            "build" in run_text
        ), f"Build stage should run a build command, got: {run_text}"


# ===========================================================================
# Docker Compose Tests
# ===========================================================================


class TestDockerCompose:
    """Validate docker-compose.yml structure and service definitions."""

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.path = ROOT_DIR / "docker-compose.yml"
        self.content = _read(self.path)
        self.config = yaml.safe_load(self.content)

    def test_compose_file_exists(self):
        assert self.path.exists(), "docker-compose.yml is missing"

    def test_compose_parses_as_valid_yaml(self):
        assert isinstance(self.config, dict), "docker-compose.yml is not valid YAML"

    def test_has_required_services(self):
        services = set(self.config.get("services", {}).keys())
        required = {"mysql", "redis", "backend", "frontend"}
        missing = required - services
        assert not missing, f"Missing required services: {missing}"

    def test_backend_depends_on_mysql(self):
        backend = self.config["services"]["backend"]
        depends = backend.get("depends_on", {})
        assert "mysql" in depends, "Backend must depend on mysql"

    def test_backend_depends_on_redis(self):
        backend = self.config["services"]["backend"]
        depends = backend.get("depends_on", {})
        assert "redis" in depends, "Backend must depend on redis"

    def test_mysql_has_healthcheck(self):
        mysql = self.config["services"]["mysql"]
        assert "healthcheck" in mysql, "MySQL service must have a healthcheck"
        hc = mysql["healthcheck"]
        assert "test" in hc, "MySQL healthcheck must have a test command"

    def test_redis_has_healthcheck(self):
        redis_svc = self.config["services"]["redis"]
        assert "healthcheck" in redis_svc, "Redis service must have a healthcheck"

    def test_backend_waits_for_healthy_dependencies(self):
        backend = self.config["services"]["backend"]
        depends = backend.get("depends_on", {})
        for dep_name, dep_config in depends.items():
            if isinstance(dep_config, dict):
                assert dep_config.get("condition") == "service_healthy", (
                    f"Backend should wait for {dep_name} to be healthy, "
                    f"got condition: {dep_config.get('condition')}"
                )

    def test_volumes_defined(self):
        volumes = self.config.get("volumes", {})
        assert "mysql_data" in volumes, "mysql_data volume must be defined"
        assert "redis_data" in volumes, "redis_data volume must be defined"

    def test_network_defined(self):
        networks = self.config.get("networks", {})
        assert len(networks) > 0, "At least one network must be defined"

    def test_services_on_same_network(self):
        network_name = list(self.config.get("networks", {}).keys())[0]
        for svc_name in ("mysql", "redis", "backend", "frontend"):
            svc = self.config["services"][svc_name]
            svc_networks = svc.get("networks", [])
            assert (
                network_name in svc_networks
            ), f"Service '{svc_name}' must be on the '{network_name}' network"

    def test_mysql_port_not_exposed_by_default(self):
        """SEC-14: Database port should NOT be exposed to the host."""
        mysql = self.config["services"]["mysql"]
        assert (
            "ports" not in mysql
        ), "MySQL port should NOT be exposed to the host by default (SEC-14)"

    def test_redis_port_not_exposed_by_default(self):
        """SEC-14: Redis port should NOT be exposed to the host."""
        redis_svc = self.config["services"]["redis"]
        assert (
            "ports" not in redis_svc
        ), "Redis port should NOT be exposed to the host by default (SEC-14)"

    def test_backend_has_restart_policy(self):
        backend = self.config["services"]["backend"]
        assert "restart" in backend, "Backend should have a restart policy"

    def test_backend_environment_has_required_vars(self):
        backend = self.config["services"]["backend"]
        env = backend.get("environment", {})
        required_vars = {
            "DB_HOST",
            "DB_PORT",
            "DB_NAME",
            "DB_USER",
            "DB_PASSWORD",
            "REDIS_HOST",
            "REDIS_PORT",
            "SECRET_KEY",
        }
        if isinstance(env, dict):
            env_keys = set(env.keys())
        else:
            # list format: ["KEY=value", ...]
            env_keys = {item.split("=")[0] for item in env}
        missing = required_vars - env_keys
        assert not missing, f"Backend missing required environment vars: {missing}"


class TestBaseComposeReachesProductionGates:
    """ENVIRONMENT=production must not be a one-way door in the base file.

    The base backend `environment:` block is a whitelist and there is no
    env_file, so a variable missing from it cannot be set from .env at all.
    ENVIRONMENT itself IS read from .env, so a base-only stack can be put into
    production mode — where these gates block startup — while the knobs that
    satisfy or waive them stay unreachable. Editing .env then changes nothing
    and the container crash-loops with no way out.
    """

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.env = yaml.safe_load(_read(ROOT_DIR / "docker-compose.yml"))["services"][
            "backend"
        ]["environment"]

    def test_environment_is_read_from_dot_env(self):
        # The premise of every assertion below: base-only CAN enter production.
        assert "${ENVIRONMENT:-development}" in str(self.env["ENVIRONMENT"])

    @pytest.mark.parametrize(
        "setting",
        [
            "SECURITY_ENFORCE_HTTPS",
            "SECURITY_REQUIRE_TLS",
            "SECURITY_ALLOW_UNVERIFIED_TLS",
            "DB_SSL",
            "DB_SSL_CA",
            "REDIS_SSL",
            "REDIS_SSL_CA",
            "VOTE_SIGNING_KEY",
            "DEBUG",
            "ENABLE_DOCS",
            "TRUSTED_PROXY_IPS",
            "COOKIE_SECURE",
        ],
    )
    def test_production_gate_is_settable_from_dot_env(self, setting: str):
        assert setting in self.env, (
            f"{setting} is absent from the base compose environment whitelist, "
            "so setting it in .env silently does nothing"
        )
        assert f"${{{setting}" in str(self.env[setting]), (
            f"{setting} is hardcoded in the base compose file rather than "
            "interpolated from .env"
        )


class TestRequiredClamavService:
    """ClamAV is required: a plain ``docker compose up -d`` starts it.

    Every upload is scanned before it is stored (docs/FILE_STORAGE_HARDENING.md,
    decisions 8, 11 and 14), so every compose file an installation can be
    started from must run clamd and turn scanning on by default. Operators can
    still set CLAMAV_ENABLED=false, which accepts files unscanned behind a
    standing warning — so the flag must be reachable from .env: the
    environment block is a whitelist, and a flag missing from it would make
    either choice silently untrue.
    """

    @pytest.fixture(
        autouse=True,
        params=[
            "docker-compose.yml",
            "unraid/docker-compose-unraid.yml",
            "unraid/docker-compose-build-from-source.yml",
        ],
    )
    def _setup(self, request):
        self.compose = yaml.safe_load(_read(ROOT_DIR / request.param))
        self.clamav = self.compose["services"]["clamav"]

    def test_service_starts_without_a_profile(self):
        assert "profiles" not in self.clamav

    def test_image_is_the_official_multi_arch_one_with_a_pinned_tag(self):
        """clamav/clamav is published for amd64 only; now that the service is
        required, an ARM host pulling it would take ``docker compose up`` down
        with it. The installer does not layer docker-compose.arm.yml, so the
        base files themselves must name the multi-arch build."""
        image, _, tag = self.clamav["image"].partition(":")
        assert image == "clamav/clamav-debian"
        assert re.fullmatch(r"\d+\.\d+\.\d+", tag), tag

    def test_has_a_healthcheck(self):
        assert self.clamav["healthcheck"]["test"]

    def test_signatures_live_in_a_named_volume(self):
        mounts = self.clamav["volumes"]
        assert "clamav_data:/var/lib/clamav" in mounts
        assert "clamav_data" in self.compose["volumes"]

    def test_clamd_port_is_not_published(self):
        assert "ports" not in self.clamav

    def test_stream_limit_covers_the_largest_upload(self):
        """clamd's default StreamMaxLength is 25M; a 50 MB document would get
        no verdict and be refused. The image applies CLAMD_CONF_* variables to
        clamd.conf at start."""
        limit = self.clamav["environment"]["CLAMD_CONF_StreamMaxLength"]
        assert re.fullmatch(r"(\d+)M", limit), limit
        assert int(limit[:-1]) >= 60

    def test_backend_does_not_depend_on_it(self):
        # clamd takes minutes to load signatures on first start; the
        # application must come up meanwhile and refuse uploads with a
        # retryable 503 rather than wait for it.
        assert "clamav" not in (
            self.compose["services"]["backend"].get("depends_on") or {}
        )

    @pytest.mark.parametrize(
        ("setting", "default"),
        [
            ("CLAMAV_ENABLED", "true"),
            ("CLAMAV_HOST", "clamav"),
            ("CLAMAV_PORT", "3310"),
            ("CLAMAV_TIMEOUT_SECONDS", "30"),
        ],
    )
    def test_backend_settings_pass_through_from_dot_env(self, setting, default):
        env = self.compose["services"]["backend"]["environment"]
        assert env[setting] == f"${{{setting}:-{default}}}"


class TestCaCertificateMount:
    """DB_SSL_CA / REDIS_SSL_CA are read inside the container.

    Passing those settings through without mounting the certificates means a
    host path from .env resolves to nothing in the container and
    ssl.create_default_context raises FileNotFoundError during startup — a TLS
    misconfiguration that presents as a boot crash. Production is the case
    that matters and also the one most easily lost, because the production
    override tags `volumes:` with `!override`, which clears every mount
    inherited from the base file.
    """

    MOUNT = "${SSL_CERTS_DIR:-./infrastructure/certs}:/etc/ssl/logbook:ro"

    @pytest.mark.parametrize(
        "compose_file", ["docker-compose.yml", "docker-compose.prod.yml"]
    )
    def test_ca_directory_is_mounted_read_only(self, compose_file: str):
        assert self.MOUNT in _read(ROOT_DIR / compose_file), (
            f"{compose_file} does not mount the CA directory; DB_SSL_CA / "
            "REDIS_SSL_CA paths would not resolve inside the container"
        )

    def test_mount_target_dir_is_tracked(self):
        # Docker creates a missing bind-mount source as a root-owned directory,
        # so the repo carries the directory rather than leaving that to chance.
        assert (ROOT_DIR / "infrastructure" / "certs" / "README.md").exists()


class TestProductionComposeSecuritySwitches:
    """Production must fail closed unless plaintext transport is explicit."""

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.content = _read(ROOT_DIR / "docker-compose.prod.yml")

    @pytest.mark.parametrize("setting", ["DB_SSL", "REDIS_SSL", "GEOIP_FAIL_CLOSED"])
    def test_prerequisite_dependent_security_switch_is_operator_configurable(
        self, setting: str
    ):
        assert f"{setting}: ${{{setting}:-false}}" in self.content

    def test_transport_tls_is_required_by_default(self):
        assert "SECURITY_REQUIRE_TLS: ${SECURITY_REQUIRE_TLS:-true}" in self.content

    def test_backend_volumes_replace_development_bind_mounts(self):
        assert "volumes: !override" in self.content


class TestProductionMysqlDurability:
    """Production MySQL must flush commits durably and keep binary logs on."""

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.base_mysql = _load_compose("docker-compose.yml")["services"]["mysql"]
        self.prod_mysql = _load_compose("docker-compose.prod.yml")["services"]["mysql"]
        command = self.prod_mysql["command"]
        self.flags = command.split() if isinstance(command, str) else list(command)

    def test_enforces_acid_commit_flushing(self):
        assert "--innodb_flush_log_at_trx_commit=1" in self.flags
        assert "--innodb_flush_log_at_trx_commit=2" not in self.flags
        assert "--innodb_flush_log_at_trx_commit=0" not in self.flags

    def test_keeps_binary_logging_enabled_and_synced(self):
        assert "--skip-log-bin" not in self.flags
        assert "--disable-log-bin" not in self.flags
        assert "--sync_binlog=1" in self.flags

    def test_bounds_binlog_retention(self):
        expire_flags = [
            f for f in self.flags if f.startswith("--binlog_expire_logs_seconds=")
        ]
        assert (
            len(expire_flags) == 1
        ), f"Expected binlog retention flag, got {self.flags}"

    def test_preserves_base_non_durability_mysql_flags(self):
        base_command = self.base_mysql["command"]
        base_flags = (
            base_command.split()
            if isinstance(base_command, str)
            else list(base_command)
        )
        relaxed = {"--skip-log-bin", "--innodb_flush_log_at_trx_commit=2"}
        for flag in base_flags:
            if flag not in relaxed:
                assert (
                    flag in self.flags
                ), f"docker-compose.prod.yml mysql command dropped base flag {flag}"

    @pytest.mark.parametrize(
        ("compose_file", "service"),
        [
            ("docker-compose.minimal.yml", "mysql"),
            ("docker-compose.arm.yml", "mysql"),
            ("unraid/docker-compose-unraid.yml", "db"),
            ("unraid/docker-compose-build-from-source.yml", "db"),
        ],
    )
    def test_every_other_production_file_keeps_durability_and_binlogs(
        self, compose_file, service
    ):
        command = _load_compose(compose_file)["services"][service]["command"]
        flags = command.split() if isinstance(command, str) else list(command)
        assert "--innodb_flush_log_at_trx_commit=1" in flags
        assert "--innodb_flush_log_at_trx_commit=2" not in flags
        assert "--skip-log-bin" not in flags
        assert "--disable-log-bin" not in flags
        assert "--sync_binlog=1" in flags
        assert any(
            f.startswith("--binlog_expire_logs_seconds=") for f in flags
        ), f"Expected binlog retention flag in {compose_file}: {flags}"

    def test_mariadb_is_asked_for_a_binary_log(self):
        # MySQL 8 keeps one by default; MariaDB does not.
        arm = _load_compose("docker-compose.arm.yml")["services"]["mysql"]
        assert arm["image"].startswith("mariadb:")
        assert "--log-bin=mysql-bin" in arm["command"].split()


class _ComposeTag:
    """A value carrying a Compose merge tag (`!reset`, `!override`)."""

    def __init__(self, tag: str, value):
        self.tag = tag
        self.value = value


class _ComposeLoader(yaml.SafeLoader):
    """SafeLoader that keeps Compose's merge tags instead of rejecting them."""


def _construct_compose_tag(loader, suffix, node):
    if isinstance(node, yaml.MappingNode):
        value = loader.construct_mapping(node, deep=True)
    elif isinstance(node, yaml.SequenceNode):
        value = loader.construct_sequence(node, deep=True)
    else:
        value = loader.construct_scalar(node)
    return _ComposeTag(suffix, value)


_ComposeLoader.add_multi_constructor("!", _construct_compose_tag)


def _load_compose(rel: str) -> dict:
    loader = _ComposeLoader(_read(ROOT_DIR / rel))
    try:
        return loader.get_single_data()
    finally:
        loader.dispose()


def _dependency_names(service: dict) -> set[str]:
    depends = service.get("depends_on") or {}
    if isinstance(depends, _ComposeTag):
        depends = depends.value
    return set(depends)


class TestMysqlReadiness:
    @pytest.mark.parametrize(
        ("compose_file", "db_service"),
        [
            ("docker-compose.yml", "mysql"),
            ("unraid/docker-compose-unraid.yml", "db"),
            ("unraid/docker-compose-build-from-source.yml", "db"),
        ],
    )
    def test_bundled_mysql_probes_tcp_before_starting_backend(
        self, compose_file, db_service
    ):
        services = _load_compose(compose_file)["services"]
        db = services[db_service]
        assert db["healthcheck"]["test"] == ["CMD", "sh", "/healthcheck.sh"]
        assert "./database/healthcheck.sh:/healthcheck.sh:ro" in db["volumes"]
        assert services["backend"]["depends_on"][db_service]["condition"] == (
            "service_healthy"
        )

    @pytest.mark.parametrize("query_status", [0, 1])
    def test_probe_returns_app_query_status(self, tmp_path, monkeypatch, query_status):
        mysql = tmp_path / "mysql"
        mysql.write_text(
            '#!/bin/sh\nprintf "%s\\n" "$MYSQL_PWD" "$@"\nexit "$QUERY_STATUS"\n',
            encoding="utf-8",
        )
        mysql.chmod(0o755)
        monkeypatch.setenv("PATH", str(tmp_path))
        monkeypatch.setenv("MYSQL_USER", "app_user")
        monkeypatch.setenv("MYSQL_PASSWORD", "app password")
        monkeypatch.setenv("MYSQL_DATABASE", "app_db")
        monkeypatch.setenv("QUERY_STATUS", str(query_status))

        result = subprocess.run(
            ["/bin/sh", str(ROOT_DIR / "database" / "healthcheck.sh")],
            capture_output=True,
            text=True,
            check=False,
        )

        assert result.returncode == query_status
        password, *args = result.stdout.splitlines()
        assert password == "app password"
        assert set(args) == {
            "--protocol=TCP",
            "--host=127.0.0.1",
            "--user=app_user",
            "--database=app_db",
            "--execute=SELECT 1",
        }


class TestExternalServicesOverride:
    """docker-compose.external-services.yml runs against RDS/ElastiCache.

    The base file pins the backend to the bundled mysql/redis and depends on
    both, so pointing it anywhere else needs this override; without it the
    documented AWS managed-services method ran the bundled pair regardless.
    """

    OVERRIDE = "docker-compose.external-services.yml"
    REPLACED = {"mysql", "redis"}
    HOST_PORT = ["DB_HOST", "DB_PORT", "REDIS_HOST", "REDIS_PORT"]

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.override = _load_compose(self.OVERRIDE)["services"]
        self.base = _load_compose("docker-compose.yml")["services"]
        self.prod = _load_compose("docker-compose.prod.yml")["services"]
        self.proxy = _load_compose("docker-compose.proxy.yml")["services"]

    def _disabled_profile(self) -> str:
        profiles = self.override["mysql"]["profiles"]
        assert len(profiles) == 1, profiles
        return profiles[0]

    @pytest.mark.parametrize("name", HOST_PORT)
    def test_requires_each_host_and_port_with_no_default(self, name: str):
        value = self.override["backend"]["environment"][name]
        assert re.fullmatch(rf"\$\{{{name}:\?[^}}]*\.env[^}}]*\}}", value), (
            f"{name} must be `${{{name}:?<message naming .env>}}` — a default "
            "here would connect somewhere the operator did not choose"
        )

    def test_sets_only_host_and_port(self):
        # TLS and credentials reach the backend from .env through the base and
        # production files; restating them here would shadow that passthrough.
        assert set(self.override["backend"]["environment"]) == set(self.HOST_PORT)

    def test_drops_backend_dependency_on_bundled_services(self):
        depends = self.override["backend"]["depends_on"]
        assert isinstance(depends, _ComposeTag)
        assert depends.tag == "reset"
        assert not depends.value

    def test_base_backend_depends_only_on_the_replaced_services(self):
        # The override resets depends_on wholesale. A new base dependency
        # would be dropped with it, so it has to be restated there first.
        assert _dependency_names(self.base["backend"]) <= self.REPLACED

    def test_bundled_services_and_their_dependents_are_profiled_out(self):
        profile = self._disabled_profile()
        files = {**self.base, **self.prod}
        expected = set(self.REPLACED)
        for name, service in files.items():
            if name != "backend" and _dependency_names(service) & self.REPLACED:
                expected.add(name)
        assert "backup" in expected
        for name in expected:
            assert self.override.get(name, {}).get("profiles") == [profile], (
                f"{name} needs the bundled database or cache and must not start "
                "when the external-services override is applied"
            )

    def test_disabled_profile_is_used_nowhere_else(self):
        profile = self._disabled_profile()
        for services in (self.base, self.prod, self.proxy):
            for service in services.values():
                profiles = service.get("profiles") or []
                if isinstance(profiles, _ComposeTag):
                    profiles = profiles.value
                assert profile not in profiles

    def test_default_profile_set_starts_only_the_app(self):
        profile = self._disabled_profile()
        merged: dict[str, list] = {}
        for services in (self.base, self.prod, self.proxy, self.override):
            for name, service in services.items():
                if "profiles" in service:
                    profiles = service["profiles"]
                    if isinstance(profiles, _ComposeTag):
                        profiles = profiles.value
                    merged[name] = list(profiles or [])
                else:
                    merged.setdefault(name, [])
        default = {name for name, profiles in merged.items() if not profiles}
        # clamav stays local: there is no managed malware scanner to point at,
        # and every upload must be scanned before it is stored.
        assert default == {"backend", "frontend", "nginx", "clamav"}
        assert all(merged[name] == [profile] for name in ("mysql", "redis", "backup"))

    def test_frontend_and_nginx_are_untouched(self):
        assert set(self.override) == {"backend", "mysql", "redis", "backup"}

    def test_base_file_still_runs_the_bundled_services(self):
        env = self.base["backend"]["environment"]
        assert (env["DB_HOST"], env["DB_PORT"]) == ("mysql", 3306)
        # 6379 unless BACKEND_REDIS_PORT points the backend at Redis's TLS port.
        assert (env["REDIS_HOST"], env["REDIS_PORT"]) == (
            "redis",
            "${BACKEND_REDIS_PORT:-6379}",
        )
        assert self.base["backend"]["depends_on"] == {
            "mysql": {"condition": "service_healthy"},
            "redis": {"condition": "service_healthy"},
        }
        for name in self.REPLACED:
            assert "profiles" not in self.base[name]
        assert "profiles" not in self.prod["backup"]


class TestMigrationEnginesUseDatabaseTls:
    """Startup migrations and `alembic upgrade` honour DB_SSL / DB_SSL_CA.

    With an external database (RDS) those settings are the only thing
    authenticating the server. The async engine always used them; the two sync
    engines that write the schema did not, so PyMySQL fell back to
    opportunistic, unverified TLS for every migration.
    """

    @pytest.mark.parametrize("rel", ["backend/main.py", "backend/alembic/env.py"])
    def test_sync_engine_uses_the_app_connect_args(self, rel: str):
        assert "connect_args=settings.get_db_connect_args()" in _read(ROOT_DIR / rel)


class TestDockerComposeMinimal:
    """Validate docker-compose.minimal.yml override file."""

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.path = ROOT_DIR / "docker-compose.minimal.yml"
        self.content = _read(self.path)
        self.config = yaml.safe_load(self.content)

    def test_file_exists(self):
        assert self.path.exists(), "docker-compose.minimal.yml is missing"

    def test_redis_keeps_its_data_across_a_restart(self):
        """The day each scheduled task last ran is kept in Redis (CI2-11)."""
        command = self.path.read_text().split("redis-server", 1)[1]
        saved = command.split("--save", 1)[1].split("--", 1)[0].strip()
        assert saved not in ("", '""')

    def test_parses_as_valid_yaml(self):
        assert isinstance(self.config, dict)

    def test_overrides_backend_service(self):
        services = self.config.get("services", {})
        assert "backend" in services, "Minimal override must configure the backend"

    def test_backend_uses_single_worker(self):
        backend = self.config["services"]["backend"]
        cmd = backend.get("command", [])
        cmd_str = " ".join(cmd) if isinstance(cmd, list) else str(cmd)
        assert (
            "--workers" in cmd_str
        ), "Minimal profile backend should use a single worker"
        assert "1" in cmd_str, "Minimal profile backend should use a single worker"

    def test_has_resource_limits(self):
        """Minimal profile should set memory limits for constrained environments."""
        for svc_name in ("mysql", "redis", "backend"):
            svc = self.config["services"].get(svc_name, {})
            deploy = svc.get("deploy", {})
            resources = deploy.get("resources", {})
            limits = resources.get("limits", {})
            assert (
                "memory" in limits
            ), f"Service '{svc_name}' should have memory limits in minimal profile"


class TestDockerComposeArm:
    """Validate docker-compose.arm.yml override file."""

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.path = ROOT_DIR / "docker-compose.arm.yml"
        if not self.path.exists():
            pytest.skip("docker-compose.arm.yml not present")
        self.content = _read(self.path)
        self.config = yaml.safe_load(self.content)

    def test_parses_as_valid_yaml(self):
        assert isinstance(self.config, dict)

    def test_specifies_arm_platform(self):
        """ARM override should set platform: linux/arm64 on services."""
        services = self.config.get("services", {})
        arm_platforms_found = False
        for svc_name, svc in services.items():
            if "platform" in svc:
                assert (
                    "arm64" in svc["platform"] or "arm" in svc["platform"]
                ), f"Service '{svc_name}' platform should specify ARM architecture"
                arm_platforms_found = True
        assert (
            arm_platforms_found
        ), "ARM compose file should specify ARM platform for at least one service"


class TestUnraidComposeSecuritySwitches:
    """The Unraid stack runs ENVIRONMENT=production with bundled plaintext
    MySQL/Redis, so it must carry an explicit SECURITY_REQUIRE_TLS opt-out —
    without it the fail-closed default puts every install in a boot loop."""

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.compose = _read(ROOT_DIR / "unraid" / "docker-compose-unraid.yml")
        self.setup_script = _read(ROOT_DIR / "unraid" / "unraid-setup.sh")

    def test_compose_passes_explicit_tls_opt_out(self):
        assert "SECURITY_REQUIRE_TLS: ${SECURITY_REQUIRE_TLS:-false}" in self.compose

    @pytest.mark.parametrize("setting", ["DB_SSL", "REDIS_SSL"])
    def test_compose_passes_through_tls_switches(self, setting: str):
        assert f"{setting}: ${{{setting}:-false}}" in self.compose

    def test_setup_script_records_the_risk_acceptance(self):
        assert "SECURITY_REQUIRE_TLS=false" in self.setup_script

    @pytest.mark.parametrize(
        "rel",
        [
            "unraid/docker-compose-unraid.yml",
            "unraid/docker-compose-build-from-source.yml",
        ],
    )
    def test_the_web_containers_own_proxy_is_trusted(self, rel: str):
        """Members reach the API through the frontend container's nginx, so
        without its Docker address here every member is recorded under that
        one address: one shared rate limit, and no usable sign-in address."""
        environment = _load_compose(rel)["services"]["backend"]["environment"]
        assert environment["TRUSTED_PROXY_IPS"] == "${TRUSTED_PROXY_IPS:-172.16.0.0/12}"


class TestAuditArchivesLandOnAMount:
    """After the retention purge, the files in AUDIT_ARCHIVE_DIR are the only
    copy of the oldest audit history. A directory inside the container's own
    filesystem is discarded by the next rebuild or image update, so every
    shipped deployment must resolve it onto a mounted volume."""

    # The backend image and the combined image both run from /app, which is
    # what a relative AUDIT_ARCHIVE_DIR resolves against.
    WORKDIR = "/app"
    CODE_DEFAULT = "./audit_archives"

    @classmethod
    def _resolve(cls, value: str) -> str:
        match = re.fullmatch(r"\$\{AUDIT_ARCHIVE_DIR:-([^}]*)\}", value)
        path = (match.group(1) if match else value) or cls.CODE_DEFAULT
        if not path.startswith("/"):
            path = f"{cls.WORKDIR}/{path.removeprefix('./')}"
        return path.rstrip("/")

    @staticmethod
    def _is_under(path: str, mount: str) -> bool:
        mount = mount.rstrip("/")
        return path == mount or path.startswith(mount + "/")

    @staticmethod
    def _targets(service: dict) -> list[str]:
        targets = []
        volumes = service.get("volumes", [])
        # The production overlay replaces the base list with `!override`.
        if isinstance(volumes, _ComposeTag):
            volumes = volumes.value
        for volume in volumes:
            if isinstance(volume, dict):
                targets.append(volume["target"])
            else:
                targets.append(volume.split(":")[1])
        return targets

    @pytest.mark.parametrize(
        "rel",
        [
            "docker-compose.yml",
            "docker-compose.prod.yml",
            "unraid/docker-compose-unraid.yml",
            "unraid/docker-compose-build-from-source.yml",
        ],
    )
    def test_compose_archive_dir_is_on_a_backend_mount(self, rel: str):
        backend = _load_compose(rel)["services"]["backend"]
        archive = self._resolve(
            str(backend.get("environment", {}).get("AUDIT_ARCHIVE_DIR", ""))
        )
        targets = self._targets(backend)
        assert any(self._is_under(archive, t) for t in targets), (
            f"{rel}: AUDIT_ARCHIVE_DIR resolves to {archive}, which is not on "
            f"any backend mount ({targets})"
        )

    def test_unraid_template_maps_the_archive_dir(self):
        template = _read(ROOT_DIR / "unraid" / "the-logbook.xml")
        targets = re.findall(r'<Config [^>]*Type="Path"[^>]*>', template)
        archive = self._resolve(self.CODE_DEFAULT)
        mapped = [t for t in targets if re.search(rf'Target="{re.escape(archive)}"', t)]
        assert mapped, f"the template maps no folder to {archive}"
        assert 'Required="true"' in mapped[0]

    def test_unraid_setup_gives_the_archive_dir_to_the_backend_user(
        self, tmp_path: Path
    ):
        """The backend image runs as uid 1000 and the installer hands appdata
        to 99:100, so the archive folder needs its own ownership, applied
        after the recursive chown of data/ so a re-run cannot take it back.
        Runs the installer's own create_directories with chown and chmod
        recorded rather than applied, which needs no root."""
        script = ROOT_DIR / "unraid" / "unraid-setup.sh"
        harness = f"""
set -eu
log="{tmp_path}/calls"
_args() {{ if [ "${{!#}}" = . ]; then echo "$* in $(pwd -P)"; else echo "$*"; fi; }}
chown() {{ echo "chown $(_args "$@")" >> "$log"; }}
chmod() {{ echo "chmod $(_args "$@")" >> "$log"; }}
print_header() {{ :; }}
print_success() {{ :; }}
eval "$(sed -n '/^create_directories() {{/,/^}}/p' "{script}")"
INSTALL_DIR="{tmp_path}/appdata"
BACKUP_DIR="{tmp_path}/backups"
create_directories
"""
        subprocess.run(["bash", "-c", harness], check=True)
        calls = (tmp_path / "calls").read_text().splitlines()
        archive = tmp_path / "appdata" / "data" / "audit_archives"
        assert archive.is_dir()
        # Changed from inside the folder, so a swap of the path for a link
        # after the check cannot redirect chmod.
        give = f"chown -hR 1000:1000 . in {archive.resolve()}"
        assert give in calls, calls
        data_chown = f"chown -hR 1000:1000 {tmp_path}/appdata/data/"
        assert calls.index(give) > calls.index(data_chown), calls
        assert f"chmod 700 . in {archive.resolve()}" in calls

    def test_unraid_setup_gives_backend_folders_to_the_backend_user(
        self, tmp_path: Path
    ):
        """The backend image runs as uid 1000 and writes data/, uploads/ and
        logs/; handed to 99:100 they were read-only to it, so uploads, log
        files and audit archives could not be written. MySQL and Redis take ownership of their own folders as
        they start, and the backup sidecar runs as root, so those stay with
        Unraid's nobody:users."""
        script = ROOT_DIR / "unraid" / "unraid-setup.sh"
        harness = f"""
set -eu
log="{tmp_path}/calls"
_args() {{ if [ "${{!#}}" = . ]; then echo "$* in $(pwd -P)"; else echo "$*"; fi; }}
chown() {{ echo "chown $(_args "$@")" >> "$log"; }}
chmod() {{ echo "chmod $(_args "$@")" >> "$log"; }}
print_header() {{ :; }}
print_success() {{ :; }}
eval "$(sed -n '/^create_directories() {{/,/^}}/p' "{script}")"
INSTALL_DIR="{tmp_path}/appdata"
BACKUP_DIR="{tmp_path}/backups"
create_directories
"""
        subprocess.run(["bash", "-c", harness], check=True)
        calls = (tmp_path / "calls").read_text().splitlines()
        app = f"{tmp_path}/appdata"
        for folder in ("data", "uploads", "logs"):
            assert f"chown -hR 1000:1000 {app}/{folder}/" in calls, calls
            assert not [
                c for c in calls if f" {app}/{folder}" in c and "99:100" in c
            ], calls
        for folder in (f"{app}/mysql", f"{app}/redis", f"{tmp_path}/backups"):
            assert f"chown -R 99:100 {folder}" in calls, calls

    def test_unraid_setup_follows_an_operators_symlinked_folder(self, tmp_path: Path):
        """data/, uploads/ and logs/ sit in the root-owned install folder, so
        a symlink there is the operator's (uploads on another disk). Setup
        must give the backend the target, through the trailing slash, rather
        than refuse after the old containers were already removed."""
        script = ROOT_DIR / "unraid" / "unraid-setup.sh"
        disk2 = tmp_path / "disk2"
        disk2.mkdir()
        app = tmp_path / "appdata"
        app.mkdir()
        (app / "uploads").symlink_to(disk2)
        harness = f"""
set -eu
log="{tmp_path}/calls"
_args() {{ if [ "${{!#}}" = . ]; then echo "$* in $(pwd -P)"; else echo "$*"; fi; }}
chown() {{ echo "chown $(_args "$@")" >> "$log"; }}
chmod() {{ echo "chmod $(_args "$@")" >> "$log"; }}
print_header() {{ :; }}
print_success() {{ :; }}
print_error() {{ echo "$*" >&2; }}
eval "$(sed -n '/^create_directories() {{/,/^}}/p' "{script}")"
INSTALL_DIR="{app}"
BACKUP_DIR="{tmp_path}/backups"
create_directories
"""
        result = subprocess.run(["bash", "-c", harness], capture_output=True, text=True)
        assert result.returncode == 0, result.stderr
        calls = (tmp_path / "calls").read_text().splitlines()
        assert f"chown -hR 1000:1000 {app}/uploads/" in calls, calls

    @staticmethod
    def _run_update_step(
        tmp_path: Path,
        uid: int,
        env_text: str = "",
        chown_fails: bool = False,
        swap_archive_for: Path | None = None,
        appdata: str | None = None,
    ):
        """Runs update.sh's give_backend_folders with chown and chmod recorded,
        as root or not, against an install under tmp_path."""
        script = ROOT_DIR / "unraid" / "update.sh"
        (tmp_path / ".env").write_text(env_text)
        # Stands in for the backend swapping the archive folder for a link
        # between the update's symlink check and its chmod.
        swap = (
            f"""mkdir() {{ command mkdir "$@"; rm -rf "$2"; ln -s "{swap_archive_for}" "$2"; }}"""
            if swap_archive_for
            else ""
        )
        harness = f"""
set -euo pipefail
cd "{tmp_path}"
log="{tmp_path}/calls"
_args() {{ if [ "${{!#}}" = . ]; then echo "$* in $(pwd -P)"; else echo "$*"; fi; }}
chown() {{ echo "chown $(_args "$@")" >> "$log"; {"return 1" if chown_fails else ":"}; }}
chmod() {{ echo "chmod $(_args "$@")" >> "$log"; }}
id() {{ echo {uid}; }}
{swap}
err() {{ echo "$*" >&2; }}
warn() {{ echo "$*" >&2; }}
eval "$(sed -n '/^give_backend_folders() {{/,/^}}/p' "{script}")"
APPDATA_DIR="{appdata if appdata is not None else f'{tmp_path}/appdata'}"
if ! give_backend_folders; then exit 1; fi
"""
        result = subprocess.run(["bash", "-c", harness], capture_output=True, text=True)
        calls_file = tmp_path / "calls"
        calls = calls_file.read_text().splitlines() if calls_file.exists() else []
        return result, calls

    def test_unraid_update_gives_an_existing_install_its_backend_folders(
        self, tmp_path: Path
    ):
        """An install set up before this change has data/ owned by 99; the
        update must hand it over before the new archive path is used."""
        app = tmp_path / "appdata"
        for folder in ("data", "uploads", "logs", "mysql"):
            (app / folder).mkdir(parents=True)
        result, calls = self._run_update_step(tmp_path, uid=0)
        assert result.returncode == 0, result.stderr
        for folder in ("data", "uploads", "logs"):
            assert f"chown -hR 1000:1000 {app}/{folder}/" in calls, calls
        assert not [c for c in calls if "mysql" in c], calls
        archive = app / "data" / "audit_archives"
        assert archive.is_dir()
        assert f"chown -hR 1000:1000 . in {archive.resolve()}" in calls
        assert f"chmod 700 . in {archive.resolve()}" in calls

    def test_unraid_update_accepts_a_relative_appdata_dir(self, tmp_path: Path):
        """The update runs from the checkout, so APPDATA_DIR may be relative
        to it. The archive check must not resolve that path again from inside
        the archive, where it names nothing, and stop the update."""
        app = tmp_path / "appdata"
        for folder in ("data", "uploads", "logs"):
            (app / folder).mkdir(parents=True)
        result, calls = self._run_update_step(tmp_path, uid=0, appdata="appdata")
        assert result.returncode == 0, result.stderr
        archive = (app / "data" / "audit_archives").resolve()
        assert f"chown -hR 1000:1000 . in {archive}" in calls, calls
        assert f"chmod 700 . in {archive}" in calls, calls

    def test_unraid_update_stops_when_a_chown_fails(self, tmp_path: Path):
        """Run as an if condition, the function does not get set -e, so a
        failed chown (a read-only share) must fail it explicitly rather than
        let the update rebuild around folders the backend cannot write."""
        app = tmp_path / "appdata"
        for folder in ("data", "uploads", "logs"):
            (app / folder).mkdir(parents=True)
        result, calls = self._run_update_step(tmp_path, uid=0, chown_fails=True)
        assert result.returncode != 0
        assert calls == [f"chown -hR 1000:1000 {app}/data/"]

    def test_unraid_update_leaves_a_custom_archive_dir_alone(self, tmp_path: Path):
        app = tmp_path / "appdata"
        (app / "data").mkdir(parents=True)
        result, calls = self._run_update_step(
            tmp_path, uid=0, env_text="AUDIT_ARCHIVE_DIR=/srv/archives\n"
        )
        assert result.returncode == 0, result.stderr
        assert not (app / "data" / "audit_archives").exists()
        assert not [c for c in calls if "audit_archives" in c], calls

    def test_unraid_update_follows_an_operators_symlinked_folder(self, tmp_path: Path):
        disk2 = tmp_path / "disk2"
        disk2.mkdir()
        app = tmp_path / "appdata"
        app.mkdir()
        (app / "data").symlink_to(disk2)
        result, calls = self._run_update_step(tmp_path, uid=0)
        assert result.returncode == 0, result.stderr
        assert f"chown -hR 1000:1000 {app}/data/" in calls, calls
        assert (disk2 / "audit_archives").is_dir()

    def test_unraid_update_refuses_a_symlinked_archive_dir(self, tmp_path: Path):
        """data/ is the backend's, so a link where the archive goes may be
        its doing; root's chown and chmod must not follow it."""
        elsewhere = tmp_path / "elsewhere"
        elsewhere.mkdir()
        data = tmp_path / "appdata" / "data"
        data.mkdir(parents=True)
        (data / "audit_archives").symlink_to(elsewhere)
        result, calls = self._run_update_step(tmp_path, uid=0)
        assert result.returncode != 0
        assert "symbolic link" in result.stderr
        assert calls == []

    def test_unraid_update_does_not_chmod_through_a_link_swapped_in_late(
        self, tmp_path: Path
    ):
        """The backend can write data/ while the update runs, so the folder
        can become a link after the symlink check; the change must not
        follow it."""
        elsewhere = tmp_path / "elsewhere"
        elsewhere.mkdir()
        (tmp_path / "appdata" / "data").mkdir(parents=True)
        result, calls = self._run_update_step(
            tmp_path, uid=0, swap_archive_for=elsewhere
        )
        assert result.returncode != 0
        assert "Could not secure" in result.stderr
        assert not [c for c in calls if "elsewhere" in c or "chmod" in c], calls

    def test_unraid_update_as_another_user_changes_nothing_and_says_how(
        self, tmp_path: Path
    ):
        app = tmp_path / "appdata"
        (app / "data").mkdir(parents=True)
        result, calls = self._run_update_step(tmp_path, uid=1000)
        assert result.returncode == 0, result.stderr
        assert calls == []
        assert f"chown -hR 1000:1000 '{app}/data/' '{app}/uploads/'" in result.stderr

    def test_unraid_setup_refuses_a_symlink_in_place_of_the_archive_dir(
        self, tmp_path: Path
    ):
        """data/ belongs to uid 99, so a process running as 99 can plant a
        symlink there; root's chown and chmod must never follow it."""
        script = ROOT_DIR / "unraid" / "unraid-setup.sh"
        elsewhere = tmp_path / "elsewhere"
        elsewhere.mkdir()
        data = tmp_path / "appdata" / "data"
        data.mkdir(parents=True)
        (data / "audit_archives").symlink_to(elsewhere)
        harness = f"""
set -eu
log="{tmp_path}/calls"
_args() {{ if [ "${{!#}}" = . ]; then echo "$* in $(pwd -P)"; else echo "$*"; fi; }}
chown() {{ echo "chown $(_args "$@")" >> "$log"; }}
chmod() {{ echo "chmod $(_args "$@")" >> "$log"; }}
print_header() {{ :; }}
print_success() {{ :; }}
print_error() {{ echo "$*" >&2; }}
eval "$(sed -n '/^create_directories() {{/,/^}}/p' "{script}")"
INSTALL_DIR="{tmp_path}/appdata"
BACKUP_DIR="{tmp_path}/backups"
create_directories
"""
        result = subprocess.run(["bash", "-c", harness], capture_output=True, text=True)
        assert result.returncode != 0
        assert "symbolic link" in result.stderr
        calls = (tmp_path / "calls").read_text().splitlines()
        assert not [c for c in calls if "audit_archives" in c], calls

    def test_combined_entrypoint_checks_the_archive_dir_is_writable(self):
        entrypoint = _read(ROOT_DIR / "docker" / "combined" / "entrypoint.sh")
        loop = re.search(r"^for dir in ([^;]*); do", entrypoint, re.M)
        assert loop, "the writability check moved; revisit this test"
        assert self._resolve(self.CODE_DEFAULT) in loop.group(1).split()


class TestUnraidTemplateRequiredSecrets:
    """The Unraid template defaults ENVIRONMENT to production, where
    validate_security_configuration refuses to boot while any of these is
    empty. Unraid passes only the variables the template lists, so a secret
    missing from it is one every template install has to discover by hand —
    ENCRYPTION_SALT was, and the backend boot-looped until it was added."""

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.template = _read(ROOT_DIR / "unraid" / "the-logbook.xml")

    def test_template_defaults_to_production(self):
        assert re.search(
            r'Target="ENVIRONMENT"[^>]*>production<', self.template
        ), "the premise of this class changed; revisit which secrets are required"

    @pytest.mark.parametrize(
        "setting", ["SECRET_KEY", "ENCRYPTION_KEY", "ENCRYPTION_SALT", "DB_PASSWORD"]
    )
    def test_boot_blocking_secret_is_a_required_masked_field(self, setting: str):
        match = re.search(rf'<Config [^>]*Target="{setting}"[^>]*>', self.template)
        assert match, f"{setting} is missing from the Unraid template"
        assert 'Required="true"' in match.group(0)
        assert 'Mask="true"' in match.group(0)


# ===========================================================================
# Health Endpoint Contract Tests
# ===========================================================================


class TestHealthEndpointContract:
    """
    Validate the health endpoint implementation against the expected contract,
    by inspecting the source code. No running server required.
    """

    @pytest.fixture(autouse=True)
    def _setup(self):
        self.main_py = _read(BACKEND_DIR / "main.py")

    def test_health_endpoint_is_defined(self):
        assert (
            '@app.get("/health")' in self.main_py
        ), "main.py must define a GET /health endpoint"

    def test_health_detailed_endpoint_is_defined(self):
        assert re.search(
            r'@app\.get\(\s*"/health/detailed"', self.main_py
        ), "main.py must define a GET /health/detailed endpoint"

    def test_health_returns_required_fields(self):
        """The health response dict must include status, version, environment, timestamp."""
        # Look for the health_status dict construction
        for field in ("status", "version", "environment", "timestamp"):
            assert (
                f'"{field}"' in self.main_py
            ), f"Health endpoint response must include '{field}' field"

    def test_health_checks_database(self):
        assert (
            "database" in self.main_py
        ), "Health endpoint must check database connectivity"

    def test_health_checks_redis(self):
        assert "redis" in self.main_py, "Health endpoint must check Redis connectivity"

    def test_health_has_status_levels(self):
        """Verify the endpoint can report healthy, degraded, and unhealthy states."""
        for status in ("healthy", "degraded", "unhealthy"):
            assert (
                f'"{status}"' in self.main_py
            ), f"Health endpoint must support '{status}' status level"

    def test_detailed_health_is_development_only(self):
        """The detailed endpoint must be served only in development."""
        # Find the detailed health function
        detailed_idx = self.main_py.index("async def health_check_detailed")
        nearby = self.main_py[detailed_idx : detailed_idx + 800]
        assert (
            'settings.ENVIRONMENT != "development"' in nearby
        ), "/health/detailed must be restricted to the development environment"


# ===========================================================================
# Supporting File Tests
# ===========================================================================


class TestSupportingFiles:
    """Validate files required for Docker builds exist and are well-formed."""

    def test_backend_requirements_exists(self):
        assert (BACKEND_DIR / "requirements.txt").exists()

    def test_full_env_example_does_not_reveal_locked_accounts(self):
        """Copied defaults must preserve uniform authentication failures."""
        env_example = _read(ROOT_DIR / ".env.example.full")
        assert re.search(
            r"^ACCOUNT_LOCKOUT_REVEAL=false\s*$", env_example, re.MULTILINE
        )

    def test_frontend_nginx_conf_exists(self):
        assert (FRONTEND_DIR / "nginx.conf").exists()

    def test_frontend_package_json_exists(self):
        assert (FRONTEND_DIR / "package.json").exists()

    def test_nginx_conf_has_spa_routing(self):
        """SPA routing must fall back to index.html."""
        nginx_conf = _read(FRONTEND_DIR / "nginx.conf")
        assert (
            "try_files" in nginx_conf
        ), "nginx.conf must have SPA try_files fallback to index.html"
        assert (
            "index.html" in nginx_conf
        ), "nginx.conf must have SPA try_files fallback to index.html"

    def test_nginx_conf_proxies_health(self):
        """nginx should proxy /health to the backend."""
        nginx_conf = _read(FRONTEND_DIR / "nginx.conf")
        assert (
            "/health" in nginx_conf
        ), "nginx.conf should proxy /health requests to the backend"
        assert (
            "proxy_pass" in nginx_conf
        ), "nginx.conf should proxy /health requests to the backend"

    def test_nginx_conf_proxies_api(self):
        """nginx should proxy /api to the backend."""
        nginx_conf = _read(FRONTEND_DIR / "nginx.conf")
        assert (
            "/api" in nginx_conf
        ), "nginx.conf should proxy /api requests to the backend"

    def test_requirements_has_uvicorn(self):
        reqs = _read(BACKEND_DIR / "requirements.txt")
        assert "uvicorn" in reqs, "requirements.txt must include uvicorn"

    def test_requirements_has_fastapi(self):
        reqs = _read(BACKEND_DIR / "requirements.txt")
        assert "fastapi" in reqs, "requirements.txt must include fastapi"

    def test_requirements_has_requests_for_healthcheck(self):
        """The backend Dockerfile HEALTHCHECK uses 'requests' library."""
        reqs = _read(BACKEND_DIR / "requirements.txt")
        assert (
            "requests" in reqs
        ), "requirements.txt must include 'requests' (used by Dockerfile HEALTHCHECK)"


# ---------------------------------------------------------------------------
# nginx API error responses
# ---------------------------------------------------------------------------

# Every nginx config that fronts the API, and the locations in each whose
# clients parse the response body as JSON rather than render it.
NGINX_JSON_ERROR_LOCATIONS = {
    "infrastructure/nginx/nginx.conf": ("/api/", "/api/v1/auth/login", "/health"),
    "frontend/nginx.conf": ("^~ /api", "/health"),
}

NGINX_ERROR_STATUSES = (502, 503, 504)


def _nginx_conf_path(name: str) -> Path:
    return ROOT_DIR / name


def _nginx_block(content: str, header: str) -> str:
    """Return the body of the nginx block whose header matches ``header``.

    ``header`` is the text between ``location`` and ``{`` — the path or the
    named-location label — so a caller does not have to reproduce the exact
    whitespace of the file.
    """
    pattern = re.compile(
        r"^[ \t]*location[ \t]+" + re.escape(header) + r"[ \t]*\{", re.MULTILINE
    )
    match = pattern.search(content)
    assert match is not None, f"no 'location {header}' block found"
    open_brace = match.end() - 1
    depth = 0
    for index in range(open_brace, len(content)):
        if content[index] == "{":
            depth += 1
        elif content[index] == "}":
            depth -= 1
            if depth == 0:
                return content[open_brace + 1 : index]
    raise AssertionError(f"unbalanced braces in 'location {header}'")


class TestNginxApiErrorsAreJson:
    """An API client parses the body; it must never be handed the HTML page.

    limit_req's rejection is generated by nginx itself and never reaches the
    backend, so before this the only thing a throttled API or MCP client saw
    was /50x.html — which surfaces as a JSON parse error naming nothing.
    """

    def test_json_error_handlers_exist_and_keep_their_status(self):
        for name in NGINX_JSON_ERROR_LOCATIONS:
            conf = _read(_nginx_conf_path(name))
            for status in NGINX_ERROR_STATUSES:
                body = _nginx_block(conf, f"@api_error_{status}")
                assert (
                    "default_type application/json;" in body
                ), f"{name}: @api_error_{status} must send a JSON content type"
                # The status in the handler's own return, not merely any
                # return: three near-identical blocks invite a copy-paste
                # that would answer a 504 with a 502.
                assert re.search(
                    rf"\breturn\s+{status}\b", body
                ), f"{name}: @api_error_{status} must return status {status}"
                assert '"detail"' in body, (
                    f"{name}: @api_error_{status} must use the API's "
                    '{"detail": ...} error shape'
                )

    def test_api_locations_route_errors_to_the_json_handlers(self):
        for name, locations in NGINX_JSON_ERROR_LOCATIONS.items():
            conf = _read(_nginx_conf_path(name))
            for location in locations:
                body = _nginx_block(conf, location)
                for status in NGINX_ERROR_STATUSES:
                    assert f"error_page {status} @api_error_{status};" in body, (
                        f"{name}: 'location {location}' must map {status} to "
                        f"@api_error_{status}"
                    )

    def test_api_locations_never_serve_the_html_error_page(self):
        for name, locations in NGINX_JSON_ERROR_LOCATIONS.items():
            conf = _read(_nginx_conf_path(name))
            for location in locations:
                body = _nginx_block(conf, location)
                assert "50x.html" not in body, (
                    f"{name}: 'location {location}' serves an API client; it "
                    "must not fall back to the HTML error page"
                )
