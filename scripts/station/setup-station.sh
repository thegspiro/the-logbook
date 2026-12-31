#!/bin/sh
# ============================================
# THE LOGBOOK - SHARED STATION SETUP
# ============================================
# Turns a Raspberry Pi with a touchscreen into a shared station: it starts by
# itself, shows The Logbook full screen, and comes back after a power cut.
# Guide: wiki/Shared-Stations.md
#
# Run once on the Pi, on Raspberry Pi OS with desktop, already on the Wi-Fi:
#
#   sudo sh setup-station.sh https://logbook.example.org
#   sudo sh setup-station.sh --remove
#
# Safe to run again, to change the address or after an upgrade.
#
# It stores the address and nothing else: no password, code or key. The screen
# becomes a station when an IT Manager accepts the code it shows, and can be
# switched off from The Logbook afterwards.
#
# Options:
#   --user NAME   the desktop account to run as (default: the one running sudo)
#   --remove      take the station off this Pi again
# ============================================

set -eu

# Where the files go is prefixed with DESTDIR, as in a package build; what they
# say to each other is not.
ROOT=${DESTDIR:-}
LIB_DIR=/usr/local/lib/logbook-station
CONF=/etc/logbook-station.conf
POLICY=/etc/chromium/policies/managed/logbook-station.json
NETWORK_CONF=/etc/NetworkManager/conf.d/90-logbook-station.conf
MARK='# The Logbook shared station'

say() { printf '%s\n' "$*"; }
fail() {
    printf 'ERROR: %s\n' "$*" >&2
    exit 1
}

usage() {
    sed -n '/^# Run once/,/^# =====/p' "$0" | sed '$d; s/^# \{0,1\}//'
}

URL=''
STATION_USER=${SUDO_USER:-}
REMOVE=no
while [ $# -gt 0 ]; do
    case $1 in
    --user)
        [ $# -ge 2 ] || fail '--user needs a name.'
        STATION_USER=$2
        shift
        ;;
    --remove) REMOVE=yes ;;
    -h | --help)
        usage
        exit 0
        ;;
    -*) fail "Unknown option: $1" ;;
    *)
        [ -z "$URL" ] || fail 'Give one address.'
        URL=$1
        ;;
    esac
    shift
done

[ "$(id -u)" -eq 0 ] || fail 'Run this with sudo.'
{ [ -n "$STATION_USER" ] && [ "$STATION_USER" != root ]; } ||
    fail 'Name the desktop account with --user. The browser must not run as root.'
STATION_HOME=$(getent passwd "$STATION_USER" | cut -d: -f6)
[ -d "$ROOT$STATION_HOME" ] || fail "There is no account named $STATION_USER on this Pi."
AUTOSTART=$ROOT$STATION_HOME/.config/labwc/autostart

# SEC: everything in the account's home is changed as that account, never as root.
# Whoever uses the account can put a link there, and root would follow it to a file
# only root may change.
as_station_user() {
    (cd / && exec runuser -u "$STATION_USER" -- sh -euc "$@") ||
        fail "$STATION_USER could not change $AUTOSTART. Check who owns it."
}

# Our line, and only ours, out of the desktop's own autostart file. Where there is
# a line to put in ($3), it goes last, on a line of its own.
# shellcheck disable=SC2016 # the inner shell expands these
AUTOSTART_EDIT='
if [ -f "$1" ]; then
    others=$(grep -vF "$2" "$1" || true)
    if [ -n "$others" ]; then printf "%s\n" "$others" >"$1"; else : >"$1"; fi
fi
[ -n "$3" ] || exit 0
mkdir -p "$(dirname "$1")"
printf "%s\n" "$3" >>"$1"
'

if [ "$REMOVE" = yes ]; then
    as_station_user "$AUTOSTART_EDIT" sh "$AUTOSTART" "$MARK" ''
    # shellcheck disable=SC2016
    as_station_user 'rm -rf "$1"' sh "$ROOT$STATION_HOME/.local/share/logbook-station"
    rm -rf "$ROOT$LIB_DIR"
    rm -f "$ROOT$CONF" "$ROOT$POLICY" "$ROOT$NETWORK_CONF"
    if command -v raspi-config >/dev/null 2>&1; then
        raspi-config nonint do_blanking 0
        raspi-config nonint do_squeekboard S2
    fi
    say 'Removed. Restart the Pi, and remove the station in The Logbook too.'
    say 'The desktop still signs in by itself; change that in raspi-config if you want it to ask.'
    exit 0
fi

# -- The address --------------------------------------------------------
[ -n "$URL" ] || {
    usage >&2
    exit 1
}
URL=${URL%/}
# Written into a file the launcher reads and handed to a browser, so only the
# characters an address needs.
case $URL in
*[!A-Za-z0-9.:/_-]*) fail 'That address has characters an address cannot have.' ;;
esac
case $URL in
https://*/*) fail 'Give only the address of The Logbook, with nothing after the name.' ;;
https://?*) ;;
*) fail 'The address must start with https://. Phones refuse passkeys on any other.' ;;
esac

# -- What this Pi has to have -------------------------------------------
command -v raspi-config >/dev/null 2>&1 ||
    fail 'raspi-config is missing. This needs Raspberry Pi OS.'
command -v labwc >/dev/null 2>&1 ||
    fail 'labwc is missing. Install the current Raspberry Pi OS with desktop, not Lite.'
command -v nmcli >/dev/null 2>&1 || fail 'NetworkManager is missing.'
command -v curl >/dev/null 2>&1 || fail 'curl is missing: sudo apt install curl'
CHROMIUM=$(command -v chromium || command -v chromium-browser) ||
    fail 'Chromium is missing: sudo apt install chromium'

if ! curl -fsS --max-time 15 "$URL/health" 2>/dev/null | grep -q '"status"'; then
    say "WARNING: The Logbook did not answer at $URL."
    say '         Check the address. If this Wi-Fi has a sign-in page, that is expected:'
    say '         the station offers it on its own screen after the restart.'
fi

# -- The launcher -------------------------------------------------------
mkdir -p "$ROOT$LIB_DIR" "$ROOT/etc"
cat >"$ROOT$CONF" <<CONF_END
# Written by setup-station.sh. Run it again to change the address.
LOGBOOK_URL='$URL'
CHROMIUM='$CHROMIUM'
CONF_END

cat >"$ROOT$LIB_DIR/offline.html" <<'HTML_END'
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Not connected</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 24px;
        padding: 24px;
        box-sizing: border-box;
        text-align: center;
        font: 20px/1.5 sans-serif;
        color: #0f172a;
        background: #f1f5f9;
      }
      h1 { margin: 0; font-size: 36px; }
      p { margin: 0; max-width: 36em; }
      a {
        padding: 18px 32px;
        border-radius: 8px;
        background: #991b1b;
        color: #fff;
        font-weight: bold;
        text-decoration: none;
      }
    </style>
  </head>
  <body>
    <h1>Not connected</h1>
    <p>
      This station cannot reach The Logbook. It opens by itself when the connection returns. If this Wi-Fi asks for a
      sign-in or a button press, do that first.
    </p>
    <a href="http://network-test.debian.org/nm">Connect to Wi-Fi</a>
  </body>
</html>
HTML_END

cat >"$ROOT$LIB_DIR/station.sh" <<'LAUNCHER_END'
#!/bin/sh
# Keeps the browser of a shared station running. Started by the desktop.
set -u

DIR=$(dirname "$0")
# shellcheck source=/dev/null
. "${LOGBOOK_STATION_CONF:-/etc/logbook-station.conf}"
CHECK_EVERY=${LOGBOOK_STATION_CHECK_EVERY:-3}
BROWSER=''
SHOWING=''

# A Wi-Fi sign-in page answers in place of any site it can, so the answer has
# to be The Logbook's own.
reachable() {
    curl -fsS --max-time 5 "$LOGBOOK_URL/health" 2>/dev/null | grep -q '"status"'
}

# How long The Logbook keeps an idle member signed in. Nothing reaches it during
# an outage, so after one this long nobody's page is still open.
idle_seconds() {
    curl -fsS --max-time 5 "$LOGBOOK_URL/api/v1/station-device/status" 2>/dev/null |
        sed -n 's/.*"idle_seconds": *\([0-9][0-9]*\).*/\1/p'
}

stop_browser() {
    [ -n "$BROWSER" ] || return 0
    kill "$BROWSER" 2>/dev/null
    wait "$BROWSER" 2>/dev/null
    BROWSER=''
}

show() {
    stop_browser
    SHOWING=$1
    if [ "$1" = station ]; then page=$LOGBOOK_URL/station; else page=file://$DIR/offline.html; fi
    "$CHROMIUM" --kiosk --no-first-run --noerrdialogs --disable-infobars \
        --hide-crash-restore-bubble --overscroll-history-navigation=0 --disable-pinch \
        --password-store=basic --enable-wayland-ime --wayland-text-input-version=3 \
        --user-data-dir="$HOME/.local/share/logbook-station" "$page" >/dev/null 2>&1 &
    BROWSER=$!
}

trap 'stop_browser; exit 0' INT TERM

down_since=''
outage=''
while :; do
    if reachable; then
        [ -z "$down_since" ] || outage=$(($(date +%s) - down_since))
        down_since=''
        if [ "$SHOWING" != station ]; then
            show station
            outage=''
        elif [ -n "$outage" ]; then
            limit=$(idle_seconds)
            # No answer: ask again next time round.
            if [ -n "$limit" ]; then
                # Whatever page a Wi-Fi sign-in left on the screen.
                [ "$outage" -lt "$limit" ] || show station
                outage=''
            fi
        fi
    else
        [ -n "$down_since" ] || down_since=$(date +%s)
        # Only when starting up. A page already open says it is offline itself,
        # and may hold what somebody was typing.
        [ -n "$SHOWING" ] || show offline
    fi
    # Closed or crashed: put it back.
    kill -0 "$BROWSER" 2>/dev/null || show "$SHOWING"
    sleep "$CHECK_EVERY" &
    wait $!
done
LAUNCHER_END
chmod 755 "$ROOT$LIB_DIR/station.sh"
chmod 644 "$ROOT$LIB_DIR/offline.html" "$ROOT$CONF"

# -- The browser --------------------------------------------------------
# Nothing a member does is left on a screen everybody uses: no saved passwords,
# form entries or files, and no way to the Pi's own files or browser settings.
mkdir -p "$ROOT$(dirname "$POLICY")"
cat >"$ROOT$POLICY" <<POLICY_END
{
  "PasswordManagerEnabled": false,
  "AutofillAddressEnabled": false,
  "AutofillCreditCardEnabled": false,
  "BrowserSignin": 0,
  "SyncDisabled": true,
  "DownloadRestrictions": 3,
  "DeveloperToolsAvailability": 2,
  "TranslateEnabled": false,
  "DefaultNotificationsSetting": 2,
  "URLBlocklist": ["file://*", "view-source:*", "chrome://settings", "chrome://history", "chrome://downloads", "chrome://extensions", "chrome://flags"],
  "URLAllowlist": ["file://$LIB_DIR/"]
}
POLICY_END
chmod 644 "$ROOT$POLICY"

# -- The desktop --------------------------------------------------------
# raspi-config reads the account to sign in from SUDO_USER.
SUDO_USER=$STATION_USER raspi-config nonint do_boot_behaviour B4 # start at the desktop, signed in
raspi-config nonint do_blanking 1 # keep the screen on
raspi-config nonint do_squeekboard S1 # keyboard on the screen

as_station_user "$AUTOSTART_EDIT" sh "$AUTOSTART" "$MARK" "$LIB_DIR/station.sh & $MARK"

# -- The network --------------------------------------------------------
# One hardware address for good, so that whoever runs the network can let the
# station past its sign-in page once and for all.
mkdir -p "$ROOT$(dirname "$NETWORK_CONF")"
cat >"$ROOT$NETWORK_CONF" <<'NETWORK_END'
[device]
wifi.scan-rand-mac-address=no

[connection]
wifi.cloned-mac-address=permanent
NETWORK_END

say ''
say "Ready. This Pi opens $URL after a restart."
for address in "$ROOT"/sys/class/net/wl*/address; do
    [ -r "$address" ] || continue
    say ''
    say "Hardware address of its Wi-Fi: $(cat "$address")"
    say 'If this Wi-Fi has a sign-in page, ask whoever runs it to let that address through.'
done
say ''
say 'Next: restart (sudo reboot), then have an IT Manager scan the code on the screen.'
