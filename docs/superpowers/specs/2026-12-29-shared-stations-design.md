# Shared stations: design

Approved by the owner on 2026-12-29. A department-owned touchscreen (a
Raspberry Pi in the quartermaster's office, the meeting hall, an inventory
room) sits signed out showing a QR code. A member scans it with their phone,
proves it is them there, and the station opens as them.

## Decisions

| Question                | Answer (owner, 2026-12-29)                                                        |
| ----------------------- | --------------------------------------------------------------------------------- |
| What a station can open | Areas chosen for each station                                                     |
| First way to sign in    | The member's phone, with their passkey or authenticator app                       |
| Second way              | Member ID card or NFC card with a PIN (step 2)                                    |
| Signing out             | A Done button, and five minutes idle as the backup                                |
| Coming back             | Within 30 minutes of an idle sign-out, the same page opens again after signing in |
| Who manages stations    | The IT Manager                                                                    |
| Hardware                | Touchscreen; a keyboard only for the first setup                                  |
| Networks                | Wi-Fi with a sign-in page must be handled                                         |

## Steps

Each is its own pull request.

1. Stations, areas, phone sign-in, Done, idle sign-out, returning to the page,
   the Pi setup script and the Wi-Fi screen.
2. Member card and PIN.
3. Scanning an item from any station screen.
4. The room's event check-in on the waiting screen.

## Step 1, how it works

**Setting up.** An unregistered screen at `/station` shows an eight-character
setup code, also as a QR code. Somebody holding `stations.manage` opens it,
re-verifies, names the station and picks its areas and room. The screen then
receives a device secret in an httpOnly cookie. Only its hash is stored.

**Signing in.** A registered station shows a sign-in QR code that changes every
30 seconds. The first phone to open one claims it, in a cookie on that phone, so
a photograph of the code is no use to anyone else. The phone names the station
and asks for the member's passkey or authenticator code, even when the phone is
already signed in; the account password is accepted only from a member with
neither. The station then collects the session. The phone is not signed out.

**Areas.** `AuthService` marks the request as coming from a station and
`get_current_user` refuses any path outside the station's areas. An endpoint
nobody listed is refused, so a new one is closed on stations until it is added.
A station never adds to what the member may do.

**Ending.** Done deletes the session. After five idle minutes the station signs
the member out, with a warning for the last 30 seconds. The page they were on is
kept for 30 minutes, for that member at that station, and used once. Turning a
station off ends its session on the next request.

**Not available on a station.** Anything that asks the member to confirm it is
them, account settings, and managing stations.

## Limits accepted

- A member tricked into scanning a station's live code and approving it opens
  that station as themselves. The phone names the station and says to stop if
  they are not standing at it; the code lasts a minute at most.
- Text typed but not saved is lost at an idle sign-out.
- Nothing works without a connection.
