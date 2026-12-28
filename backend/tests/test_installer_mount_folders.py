"""The installers make the folders Docker would otherwise create as root.

A missing bind-mount folder is created by the Docker daemon, owned by root, and
the login user then could not run scripts/backup-keygen.sh or
scripts/tls-setup.sh after an install.
"""

import os
import re
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
INSTALL = ROOT / "install.sh"
UNIVERSAL = ROOT / "scripts" / "universal-install.sh"
TLS_FOLDERS = ("mysql", "redis", "backend", "backup")

pytestmark = pytest.mark.unit


def _function(script: Path, name: str) -> str:
    match = re.search(
        rf"^{name}\(\) \{{.*?^\}}", script.read_text(encoding="utf-8"), re.M | re.S
    )
    assert match, f"{name} is missing from {script.name}"
    return match[0]


def _create(script: Path, install_dir: Path) -> None:
    functions = [_function(script, "create_mount_folders")]
    if script == INSTALL:
        functions.append(_function(script, "env_value"))
    body = "\n".join(
        [
            "set -euo pipefail",
            "umask 077",
            f'SCRIPT_DIR="{install_dir}"',
            f'INSTALL_DIR="{install_dir}"',
            *functions,
            "create_mount_folders",
        ]
    )
    subprocess.run(["/bin/bash", "-c", body], check=True, timeout=20)


@pytest.mark.parametrize("script", [INSTALL, UNIVERSAL], ids=lambda p: p.name)
@pytest.mark.parametrize("tls_dir", ["", "certs/tls"])
def test_mount_folders_belong_to_the_login_user(
    tmp_path: Path, script: Path, tls_dir: str
) -> None:
    (tmp_path / ".env").write_text(f'TLS_DIR="{tls_dir}"\n' if tls_dir else "")

    _create(script, tmp_path)

    tls = tmp_path / (tls_dir or "tls")
    for folder in [tmp_path / "backup-keys", tls, *(tls / n for n in TLS_FOLDERS)]:
        assert folder.stat().st_uid == os.getuid()
        # The containers read these as other users.
        assert folder.stat().st_mode & 0o777 == 0o755


@pytest.mark.parametrize("script", [INSTALL, UNIVERSAL], ids=lambda p: p.name)
def test_an_existing_keys_folder_keeps_its_permissions(
    tmp_path: Path, script: Path
) -> None:
    (tmp_path / ".env").touch()
    keys = tmp_path / "backup-keys"
    keys.mkdir(mode=0o700)

    _create(script, tmp_path)

    assert keys.stat().st_mode & 0o777 == 0o700


@pytest.mark.parametrize(
    ("script", "function"),
    [(INSTALL, "docker_deployment"), (UNIVERSAL, "start_services")],
    ids=["install.sh", "universal-install.sh"],
)
def test_folders_are_made_before_the_stack_starts(script: Path, function: str) -> None:
    body = _function(script, function)

    assert body.index("create_mount_folders") < body.index(" up -d")
