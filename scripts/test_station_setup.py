#!/usr/bin/env python3
"""Tests for the shared station script (scripts/station/setup-station.sh).

The Pi's own commands are stand-ins that record how they were called, and every
file goes under a temporary DESTDIR, so this runs anywhere.
"""

import json
import os
import shutil
import signal
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

SCRIPT = Path(__file__).parent / "station" / "setup-station.sh"
URL = "https://logbook.example.org"


class _PiCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.root = self.tmp / "root"
        self.home = self.root / "home" / "pi"
        self.home.mkdir(parents=True)
        self.bin = self.tmp / "bin"
        self.bin.mkdir()
        self.calls = self.tmp / "calls"
        self.calls.touch()
        self.online = self.tmp / "online"
        wifi = self.root / "sys" / "class" / "net" / "wlan0"
        wifi.mkdir(parents=True)
        (wifi / "address").write_text("d8:3a:dd:00:11:22\n")
        self.stub("id", "case $1 in -u) echo 0 ;; *) echo pi ;; esac")
        self.stub("getent", 'echo "pi:x:1000:1000::/home/pi:/bin/bash"')
        self.stub("runuser", 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"')
        self.stub("labwc", ":")
        self.stub("nmcli", ":")
        self.stub("raspi-config", f'echo "raspi-config $*" >>"{self.calls}"')
        # Answers with the server's idle limit where the test has set one.
        self.idle = self.root / "idle"
        self.stub(
            "curl",
            f'[ -f "{self.online}" ] || exit 7; for url in "$@"; do :; done; '
            'case "$url" in *station-device/status) '
            f'echo "{{\\"idle_seconds\\":$(cat "{self.idle}")}}" ;; '
            '*) echo \'{"status":"healthy"}\' ;; esac',
        )
        self.idle.write_text("300")
        self.stub(
            "chromium",
            f'for page in "$@"; do :; done; echo "$page" >>"{self.calls}"; '
            "exec sleep 60",
        )

    def stub(self, name, body):
        path = self.bin / name
        path.write_text(f"#!/bin/sh\n{body}\n")
        path.chmod(0o755)

    def environment(self, **extra):
        return {
            "PATH": f"{self.bin}:/usr/bin:/bin",
            "DESTDIR": str(self.root),
            "SUDO_USER": "pi",
            "HOME": str(self.tmp),
            **extra,
        }

    def setup_pi(self, *args, **extra):
        return subprocess.run(
            ["sh", str(SCRIPT), *args],
            env=self.environment(**extra),
            capture_output=True,
            text=True,
            timeout=30,
        )

    @property
    def autostart(self):
        return self.home / ".config" / "labwc" / "autostart"


class SetupStation(_PiCase):
    def test_sets_the_pi_up(self):
        self.online.touch()
        done = self.setup_pi(URL + "/")
        assert done.returncode == 0, done.stderr
        assert "WARNING" not in done.stdout
        assert "d8:3a:dd:00:11:22" in done.stdout
        conf = (self.root / "etc/logbook-station.conf").read_text()
        assert f"LOGBOOK_URL='{URL}'\n" in conf
        policy = json.loads(
            (
                self.root / "etc/chromium/policies/managed/logbook-station.json"
            ).read_text()
        )
        assert policy["PasswordManagerEnabled"] is False
        assert policy["URLAllowlist"] == ["file:///usr/local/lib/logbook-station/"]
        assert (
            "wifi.cloned-mac-address=permanent"
            in (
                self.root / "etc/NetworkManager/conf.d/90-logbook-station.conf"
            ).read_text()
        )
        assert self.calls.read_text().splitlines() == [
            "raspi-config nonint do_boot_behaviour B4",
            "raspi-config nonint do_blanking 1",
            "raspi-config nonint do_squeekboard S1",
        ]

    def test_running_it_again_starts_the_station_once_and_keeps_other_lines(self):
        self.autostart.parent.mkdir(parents=True)
        self.autostart.write_text("their-own-program &")  # no last newline
        for _ in range(2):
            assert self.setup_pi(URL).returncode == 0
        lines = self.autostart.read_text().splitlines()
        assert lines[0] == "their-own-program &"
        assert len(lines) == 2
        assert lines[1].startswith("/usr/local/lib/logbook-station/station.sh &")

    def test_warns_and_goes_on_when_the_logbook_does_not_answer(self):
        done = self.setup_pi(URL)
        assert done.returncode == 0, done.stderr
        assert "WARNING: The Logbook did not answer" in done.stdout

    def test_removes_what_it_added(self):
        self.autostart.parent.mkdir(parents=True)
        self.autostart.write_text("their-own-program &\n")
        self.setup_pi(URL)
        done = self.setup_pi("--remove")
        assert done.returncode == 0, done.stderr
        assert self.autostart.read_text() == "their-own-program &\n"
        left = list(self.root.rglob("*logbook*"))
        assert left == []

    def test_root_itself_touches_nothing_in_the_account_s_home(self):
        """The account could put a link there to a file only root may change."""
        self.autostart.parent.mkdir(parents=True)
        self.autostart.write_text("their-own-program &\n")
        browser = self.home / ".local/share/logbook-station"
        browser.mkdir(parents=True)
        self.stub("runuser", ":")
        for arg in (URL, "--remove"):
            with self.subTest(arg=arg):
                done = self.setup_pi(arg)
                assert done.returncode == 0, done.stderr
                assert self.autostart.read_text() == "their-own-program &\n"
                assert [p.name for p in self.autostart.parent.iterdir()] == [
                    "autostart"
                ]
                assert browser.is_dir()

    def test_says_so_when_the_account_cannot_change_its_own_file(self):
        self.stub("runuser", "exit 1")
        for arg in (URL, "--remove"):
            with self.subTest(arg=arg):
                done = self.setup_pi(arg)
                assert done.returncode != 0
                assert "could not change" in done.stderr

    def test_refuses_an_address_that_is_not_one(self):
        for address in (
            "http://logbook.example.org",
            "logbook.example.org",
            "https://logbook.example.org/login",
            "https://logbook.example.org'; reboot; '",
            "https://$(reboot)",
            "",
        ):
            with self.subTest(address=address):
                assert self.setup_pi(address).returncode != 0
        assert self.calls.read_text() == ""
        assert not (self.root / "etc").exists()

    def test_refuses_to_run_the_browser_as_root(self):
        assert "--user" in self.setup_pi(URL, SUDO_USER="root").stderr

    def test_says_what_is_missing(self):
        (self.bin / "chromium").unlink()
        if shutil.which("chromium", path="/usr/bin:/bin"):
            self.skipTest("this machine has its own chromium")
        assert "apt install chromium" in self.setup_pi(URL).stderr


class Launcher(_PiCase):
    OFFLINE = "/usr/local/lib/logbook-station/offline.html"

    def start(self, **extra):
        self.setup_pi(URL)
        self.calls.write_text("")
        launcher = self.root / "usr/local/lib/logbook-station/station.sh"
        process = subprocess.Popen(
            ["sh", str(launcher)],
            env=self.environment(
                LOGBOOK_STATION_CONF=str(self.root / "etc/logbook-station.conf"),
                LOGBOOK_STATION_CHECK_EVERY="0.1",
                **extra,
            ),
            start_new_session=True,
        )
        self.addCleanup(self.stop, process)
        return process

    @staticmethod
    def stop(process):
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        process.wait(timeout=10)

    def pages(self):
        return [line.rsplit("/", 1)[-1] for line in self.calls.read_text().splitlines()]

    def wait_for(self, pages):
        deadline = time.monotonic() + 10
        while self.pages() != pages and time.monotonic() < deadline:
            time.sleep(0.05)
        assert self.pages() == pages

    def test_starting_offline_shows_its_own_page_until_the_logbook_answers(self):
        self.start()
        self.wait_for(["offline.html"])
        self.online.touch()
        self.wait_for(["offline.html", "station"])

    def test_a_short_outage_leaves_the_page_alone(self):
        self.online.touch()
        self.start()
        self.wait_for(["station"])
        self.online.unlink()
        time.sleep(0.6)
        self.online.touch()
        time.sleep(0.6)
        assert self.pages() == ["station"]

    def test_a_long_outage_ends_back_at_the_station(self):
        self.online.touch()
        self.idle.write_text("1")
        self.start()
        self.wait_for(["station"])
        self.online.unlink()
        time.sleep(2.2)
        assert self.pages() == ["station"]
        self.online.touch()
        self.wait_for(["station", "station"])

    def test_an_outage_is_judged_once_the_idle_limit_is_known(self):
        self.online.touch()
        self.idle.write_text("")
        self.start()
        self.wait_for(["station"])
        self.online.unlink()
        time.sleep(2.2)
        self.online.touch()
        time.sleep(0.6)
        assert self.pages() == ["station"]
        self.idle.write_text("1")
        self.wait_for(["station", "station"])

    def test_a_browser_that_closed_is_started_again(self):
        self.online.touch()
        self.stub("chromium", f'echo "https://x/station" >>"{self.calls}"')
        self.start()
        deadline = time.monotonic() + 10
        while len(self.pages()) < 3 and time.monotonic() < deadline:
            time.sleep(0.05)
        assert len(self.pages()) >= 3


if __name__ == "__main__":
    unittest.main()
