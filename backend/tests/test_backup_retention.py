"""Which archives pruning keeps: the recent ones, and one a month for a year.

Drives the real scripts/backup_retention.sh. `date` is stubbed so the month the
script counts back from is fixed; ages are set on the files themselves.
"""

import hashlib
import os
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

REPO = Path(__file__).parents[2]
LIBRARY = REPO / "scripts" / "backup_retention.sh"

pytestmark = pytest.mark.unit

ENCRYPTED = (".tar.gz.enc", ".tar.gz.enc.key", ".tar.gz.enc.sha256")


@pytest.fixture
def backups(tmp_path: Path) -> Path:
    (tmp_path / "backups").mkdir()
    (tmp_path / "bin").mkdir()
    return tmp_path / "backups"


def _add(
    backups: Path,
    day: str,
    *,
    age_days: float = 100,
    hour: str = "02",
    parts: tuple[str, ...] = ENCRYPTED,
) -> str:
    name = f"logbook_backup_{day}_{hour}0000"
    stamp = time.time() - age_days * 86400
    for part in parts:
        path = backups / (name + part)
        # Every archive's content is "x", so this is a checksum that matches.
        path.write_text(
            f"{hashlib.sha256(b'x').hexdigest()}  {name}"
            if part.endswith(".sha256")
            else "x"
        )
        os.utime(path, (stamp, stamp))
    return name


def _prune(
    backups: Path, days: str = "30", months: str = "12", today: str = "202612"
) -> subprocess.CompletedProcess:
    bin_dir = backups.parent / "bin"
    stub = f"#!/bin/sh\necho {today}\n"
    if not (bin_dir / "date").exists() or (bin_dir / "date").read_text() != stub:
        (bin_dir / "date").write_text(stub)
        (bin_dir / "date").chmod(0o755)
    return subprocess.run(
        [
            "bash",
            "-c",
            f'set -euo pipefail; source "{LIBRARY}"; br_prune "$@"',
            "prune",
            str(backups),
            days,
            months,
        ],
        capture_output=True,
        text=True,
        env={"PATH": f"{bin_dir}:{os.environ['PATH']}"},
        timeout=30,
    )


def _names(backups: Path) -> set[str]:
    return {path.name.split(".")[0] for path in backups.iterdir()}


def test_the_first_archive_of_each_month_outlives_the_daily_window(backups):
    first = _add(backups, "20260801")
    _add(backups, "20260801", hour="14")
    _add(backups, "20260802")
    _add(backups, "20260831")
    september = _add(backups, "20260903")

    result = _prune(backups)

    assert result.returncode == 0, result.stderr
    assert _names(backups) == {first, september}
    # An archive is only restorable with its key and checksum beside it.
    assert {p.name for p in backups.iterdir()} == {
        name + part for name in (first, september) for part in ENCRYPTED
    }


def test_monthly_archives_stop_at_twelve_months_back(backups):
    _add(backups, "20251101")
    kept = {
        _add(backups, f"{year}{month:02d}01")
        for year, month in [(2025, 12), *((2026, m) for m in range(1, 13))]
    }

    result = _prune(backups)

    assert result.returncode == 0, result.stderr
    assert _names(backups) == kept


def test_every_archive_inside_the_daily_window_is_kept(backups):
    kept = {
        _add(backups, f"202612{day:02d}", age_days=26 - day) for day in range(1, 26)
    }

    assert _prune(backups).returncode == 0
    assert _names(backups) == kept


def test_a_year_of_nightly_runs_leaves_thirteen_months(backups):
    """Pruning runs every night, so a month's archive must stay the chosen one
    while the rest of that month expires around it."""
    days = [(y, m, d) for y in (2025, 2026) for m in range(1, 13) for d in range(1, 29)]
    for i, (year, month, day) in enumerate(days):
        _add(backups, f"{year}{month:02d}{day:02d}", age_days=0)
        if day not in (1, 15, 28):
            continue
        for path in backups.iterdir():
            taken = path.name.split("_")[2]
            index = days.index((int(taken[:4]), int(taken[4:6]), int(taken[6:])))
            stamp = time.time() - (i - index) * 86400
            os.utime(path, (stamp, stamp))
        assert _prune(backups, today=f"{year}{month:02d}").returncode == 0

    old = {n for n in _names(backups) if n < "logbook_backup_20261124"}
    assert old == {
        f"logbook_backup_{ym}01_020000"
        for ym in ["202512", *(f"2026{m:02d}" for m in range(1, 12))]
    }


def test_zero_months_keeps_only_the_daily_window(backups):
    _add(backups, "20260801")
    recent = _add(backups, "20261220", age_days=5)

    assert _prune(backups, months="0").returncode == 0
    assert _names(backups) == {recent}


def test_a_plaintext_archive_counts_too(backups):
    kept = _add(backups, "20260801", parts=(".tar.gz", ".tar.gz.sha256"))
    _add(backups, "20260802", parts=(".tar.gz", ".tar.gz.sha256"))

    assert _prune(backups).returncode == 0
    assert _names(backups) == {kept}


def test_an_archive_that_cannot_be_opened_is_not_the_monthly_one(backups):
    _add(backups, "20260801", parts=(".tar.gz.enc", ".tar.gz.enc.sha256"))
    empty = _add(backups, "20260802")
    (backups / f"{empty}.tar.gz.enc").write_text("")
    os.utime(backups / f"{empty}.tar.gz.enc", (1, 1))
    usable = _add(backups, "20260803")

    assert _prune(backups).returncode == 0
    assert _names(backups) == {usable}


@pytest.mark.parametrize(("days", "months"), [("30", "twelve"), ("30d", "12")])
def test_a_mistyped_setting_removes_nothing(backups, days, months):
    kept = {_add(backups, "20200101"), _add(backups, "20200102")}

    result = _prune(backups, days=days, months=months)

    assert result.returncode != 0
    assert "must be whole numbers" in result.stderr
    assert _names(backups) == kept


def test_a_damaged_archive_is_not_the_monthly_one(backups):
    damaged = _add(backups, "20260801")
    archive = backups / f"{damaged}.tar.gz.enc"
    archive.write_text("truncated")
    os.utime(archive, (1, 1))
    intact = _add(backups, "20260802")
    _add(backups, "20260803")

    result = _prune(backups)

    assert result.returncode == 0, result.stderr
    assert _names(backups) == {intact}
    assert "does not match its checksum" in result.stderr


def test_a_month_with_no_intact_archive_loses_nothing(backups):
    names = {_add(backups, "20260801"), _add(backups, "20260802")}
    for name in names:
        archive = backups / f"{name}.tar.gz.enc"
        archive.write_text("truncated")
        os.utime(archive, (1, 1))

    result = _prune(backups)

    assert _names(backups) == names
    assert "no intact backup could be confirmed for 202608" in result.stderr


def test_a_space_after_the_equals_sign_in_env_is_ignored(tmp_path):
    """Docker Compose ignores it, so the host script must read the same value."""
    env_file = tmp_path / ".env"
    env_file.write_text(
        "BACKUP_RETENTION_MONTHS= 0\nAPP_NAME=' x '\n"
        "BACKUP_LOCATION= # use the default\n"
    )
    script = (REPO / "scripts" / "backup.sh").read_text(encoding="utf-8")
    body = script[script.index("env_file_get() {") : script.index("if [[ -f")]

    result = subprocess.run(
        [
            "bash",
            "-c",
            f'ENV_FILE="{env_file}"\n{body}\n'
            'printf "[%s][%s][%s]" "$(env_file_get BACKUP_RETENTION_MONTHS)" '
            '"$(env_file_get APP_NAME)" "$(env_file_get BACKUP_LOCATION)"',
        ],
        capture_output=True,
        text=True,
        timeout=30,
    )

    assert result.stdout == "[0][ x ][]"


def test_two_runs_pruning_at_once_keep_the_same_archives(backups):
    kept = {_add(backups, f"2026{month:02d}01") for month in range(1, 11)}
    for month in range(1, 11):
        for day in range(2, 29):
            _add(backups, f"2026{month:02d}{day:02d}")

    # Writes the stub before the two runs share it.
    _prune(backups, days="9999")
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(lambda _: _prune(backups), range(2)))

    assert _names(backups) == kept


def test_an_archive_another_run_is_converting_is_left_alone(backups):
    converting = backups / ".converting.a1b2c3"
    converting.mkdir()
    _add(converting, "20260801", parts=(".tar.gz",))

    assert _prune(backups).returncode == 0
    assert _names(converting) == {"logbook_backup_20260801_020000"}


def test_other_files_in_the_directory_are_left_alone(backups):
    dump = backups / "preupdate_20200101.sql.gz"
    dump.write_text("x")
    os.utime(dump, (1, 1))

    assert _prune(backups).returncode == 0
    assert dump.exists()


@pytest.mark.parametrize("script", ["backup.sh", "backup-sidecar.sh"])
def test_both_backup_scripts_prune_by_this_rule(script):
    text = (REPO / "scripts" / script).read_text(encoding="utf-8")

    assert 'br_prune "$BACKUP_DIR" "$RETENTION_DAYS" "$RETENTION_MONTHS"' in text
    assert "-delete" not in text


@pytest.mark.parametrize(
    "compose",
    [
        "docker-compose.prod.yml",
        "unraid/docker-compose-unraid.yml",
        "unraid/docker-compose-build-from-source.yml",
    ],
)
def test_the_setting_reaches_the_backup_container(compose):
    text = (REPO / compose).read_text(encoding="utf-8")

    assert "BACKUP_RETENTION_MONTHS: ${BACKUP_RETENTION_MONTHS:-12}" in text
