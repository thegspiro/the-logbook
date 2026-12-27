"""The administrator notice for backups that are not encrypted.

The backup sidecar records each run in a small status file on the backups
volume; the application reads it and raises a notice only when it says the
archive was written as plaintext.
"""

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from app.services import system_notices


@pytest.fixture
def status_file(tmp_path: Path, monkeypatch) -> Path:
    path = tmp_path / ".backup_status"
    monkeypatch.setattr(system_notices, "BACKUP_STATUS_PATH", path)
    return path


def _keys() -> list[str]:
    return [n.key for n in system_notices.current_notices()]


@pytest.mark.unit
class TestBackupsNotEncryptedNotice:
    def test_raised_when_the_last_run_was_plaintext(self, status_file):
        status_file.write_text(json.dumps({"ok": True, "encrypted": False}))

        notices = system_notices.current_notices()

        match = [n for n in notices if n.key == system_notices.BACKUPS_NOT_ENCRYPTED]
        assert len(match) == 1
        assert match[0].severity == "critical"
        assert "backup-keygen.sh" in match[0].detail
        # Creating the key does not clear the notice; only a run does.
        assert "runs an encrypted backup, which clears this" in match[0].detail

    def test_cleared_once_backups_are_encrypted(self, status_file):
        status_file.write_text(json.dumps({"ok": True, "encrypted": True}))

        assert system_notices.BACKUPS_NOT_ENCRYPTED not in _keys()

    def test_no_status_file_means_nothing_to_judge(self, status_file):
        assert not status_file.exists()
        assert system_notices.BACKUPS_NOT_ENCRYPTED not in _keys()

    @pytest.mark.parametrize("content", ["", "not json", "[]", '"x"', '{"ok": true}'])
    def test_an_unreadable_or_incomplete_file_raises_nothing(
        self, status_file, content
    ):
        status_file.write_text(content)

        assert system_notices.BACKUPS_NOT_ENCRYPTED not in _keys()

    def test_a_failed_run_alone_is_not_this_notice(self, status_file):
        status_file.write_text(json.dumps({"ok": False, "encrypted": True}))

        assert system_notices.BACKUPS_NOT_ENCRYPTED not in _keys()

    def test_an_unreadable_path_raises_nothing(self, status_file, monkeypatch):
        monkeypatch.setattr(system_notices, "BACKUP_STATUS_PATH", status_file.parent)

        assert system_notices.BACKUPS_NOT_ENCRYPTED not in _keys()


def _ran(hours_ago: float, *, ok: bool) -> str:
    when = datetime.now(timezone.utc) - timedelta(hours=hours_ago)
    return json.dumps(
        {
            "last_run": when.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "ok": ok,
            "encrypted": True,
        }
    )


@pytest.mark.unit
class TestBackupRunNotices:
    """A failed or stopped nightly backup was visible only in the backup
    service's own log, so nobody learned of it until a restore was needed."""

    def test_a_failed_run_is_a_critical_notice(self, status_file):
        status_file.write_text(_ran(2, ok=False))

        match = [
            n
            for n in system_notices.current_notices()
            if n.key == system_notices.BACKUP_FAILED
        ]

        assert len(match) == 1
        assert match[0].severity == "critical"
        assert match[0].title == "The last backup failed"
        assert "docker compose logs backup" in match[0].detail

    def test_a_successful_recent_run_raises_neither(self, status_file):
        status_file.write_text(_ran(2, ok=True))

        keys = _keys()
        assert system_notices.BACKUP_FAILED not in keys
        assert system_notices.BACKUP_OVERDUE not in keys

    def test_no_run_for_two_days_is_overdue(self, status_file):
        status_file.write_text(_ran(49, ok=True))

        match = [
            n
            for n in system_notices.current_notices()
            if n.key == system_notices.BACKUP_OVERDUE
        ]

        assert len(match) == 1
        assert match[0].severity == "critical"
        assert match[0].title == "No backup has run for two days"

    def test_one_late_run_is_not_yet_overdue(self, status_file):
        status_file.write_text(_ran(47, ok=True))

        assert system_notices.BACKUP_OVERDUE not in _keys()

    @pytest.mark.parametrize("last_run", [None, "", "yesterday", 12])
    def test_an_unreadable_run_time_is_not_judged(self, status_file, last_run):
        status_file.write_text(
            json.dumps({"last_run": last_run, "ok": True, "encrypted": True})
        )

        assert system_notices.BACKUP_OVERDUE not in _keys()

    def test_no_status_file_raises_neither(self, status_file):
        keys = _keys()
        assert system_notices.BACKUP_FAILED not in keys
        assert system_notices.BACKUP_OVERDUE not in keys
