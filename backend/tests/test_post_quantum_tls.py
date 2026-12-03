"""
The production-profile nginx offers hybrid post-quantum key exchange, and its
image is pinned to a line whose OpenSSL supports it.

``infrastructure/nginx/docker.conf`` names X25519MLKEM768 in ``ssl_ecdh_curve``
so that browser traffic recorded today cannot be decrypted later by a quantum
computer ("harvest now, decrypt later"). That group needs OpenSSL 3.5+, and an
nginx linked against an older OpenSSL refuses to start on it -- so the setting
and the image pin only work together, and this module holds both halves. See
docs/POST_QUANTUM_TLS.md.

Static only; needs no Docker daemon.
"""

import re
from pathlib import Path

import pytest
import yaml

pytestmark = pytest.mark.unit

ROOT_DIR = Path(__file__).resolve().parents[2]
DOCKER_CONF = ROOT_DIR / "infrastructure" / "nginx" / "docker.conf"
HOST_CONF = ROOT_DIR / "infrastructure" / "nginx" / "nginx.conf"
COMPOSE = ROOT_DIR / "docker-compose.yml"
FRONTEND_DOCKERFILE = ROOT_DIR / "frontend" / "Dockerfile"

PQ_GROUP = "X25519MLKEM768"
# A stable nginx line on Alpine: "1.30-alpine". Floating tags ("alpine",
# "stable-alpine", "latest") can move to a different Alpine and OpenSSL on any
# rebuild, which is exactly what the pin exists to prevent.
PINNED_TAG = re.compile(r"^(\d+)\.(\d+)-alpine$")


def _directives(path: Path, name: str) -> list[str]:
    """Values of every uncommented ``name ...;`` directive in an nginx file."""
    values = []
    for line in path.read_text(encoding="utf-8").splitlines():
        stripped = line.split("#", 1)[0].strip()
        match = re.fullmatch(rf"{name}\s+(.+?);", stripped)
        if match:
            values.append(match.group(1).strip())
    return values


def _nginx_tag_from_image(image: str) -> str:
    repo, _, tag = image.partition(":")
    assert repo == "nginx", f"expected the official nginx image, got {image!r}"
    return tag


def _compose_nginx_tag() -> str:
    data = yaml.safe_load(COMPOSE.read_text(encoding="utf-8"))
    return _nginx_tag_from_image(data["services"]["nginx"]["image"])


def _frontend_nginx_tag() -> str:
    for line in FRONTEND_DOCKERFILE.read_text(encoding="utf-8").splitlines():
        match = re.match(r"FROM\s+(\S+)\s+AS\s+production\b", line, re.IGNORECASE)
        if match:
            return _nginx_tag_from_image(match.group(1))
    raise AssertionError("frontend/Dockerfile has no 'AS production' stage")


class TestDockerConfOffersPostQuantumKeyExchange:
    def test_hybrid_group_is_offered_first(self):
        (curves,) = _directives(DOCKER_CONF, "ssl_ecdh_curve")
        groups = curves.split(":")
        assert (
            groups[0] == PQ_GROUP
        ), f"docker.conf must prefer {PQ_GROUP}; ssl_ecdh_curve is {curves!r}"

    def test_classical_fallback_remains(self):
        """A client without ML-KEM must still connect."""
        (curves,) = _directives(DOCKER_CONF, "ssl_ecdh_curve")
        assert "X25519" in curves.split(":")[1:], (
            "docker.conf must keep a classical X25519 fallback after "
            f"{PQ_GROUP}; ssl_ecdh_curve is {curves!r}"
        )

    def test_tls13_stays_enabled(self):
        """Post-quantum key exchange exists only in TLS 1.3."""
        (protocols,) = _directives(DOCKER_CONF, "ssl_protocols")
        assert "TLSv1.3" in protocols.split()


class TestHostConfDoesNotRequireOpenSsl35:
    def test_host_conf_does_not_name_the_hybrid_group(self):
        """nginx.conf runs on the host's OpenSSL, which may predate 3.5.

        Ubuntu 24.04 ships OpenSSL 3.0; nginx there refuses to start on an
        unknown group, so adding it here would take host installs down.
        """
        for curves in _directives(HOST_CONF, "ssl_ecdh_curve"):
            assert PQ_GROUP not in curves, (
                "infrastructure/nginx/nginx.conf must not require "
                f"{PQ_GROUP}; see docs/POST_QUANTUM_TLS.md"
            )


class TestNginxImagesArePinned:
    @pytest.mark.parametrize(
        ("source", "read_tag"),
        [
            ("docker-compose.yml", _compose_nginx_tag),
            ("frontend/Dockerfile", _frontend_nginx_tag),
        ],
    )
    def test_pinned_to_a_stable_line(self, source, read_tag):
        tag = read_tag()
        match = PINNED_TAG.fullmatch(tag)
        assert match, (
            f"{source} uses nginx:{tag}; pin it to a stable line such as "
            "nginx:1.30-alpine so OpenSSL cannot drift below 3.5"
        )
        minor = int(match.group(2))
        assert minor % 2 == 0, (
            f"{source} uses nginx:{tag}, a mainline (odd) minor; pin the "
            "stable (even) line instead"
        )

    def test_compose_and_frontend_pin_the_same_line(self):
        """Dependabot bumps frontend/Dockerfile only; this keeps compose with it."""
        assert _compose_nginx_tag() == _frontend_nginx_tag(), (
            "docker-compose.yml's nginx service and frontend/Dockerfile's "
            "production stage must pin the same nginx tag"
        )
