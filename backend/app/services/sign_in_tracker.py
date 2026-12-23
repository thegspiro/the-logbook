"""Where one sign-in is being used from, and whether that looks shared.

An address change on its own says nothing: a phone leaving Wi-Fi and a VPN
being switched on look exactly like a stolen cookie used from elsewhere. This
module separates the two by what a member's own device does not do:

- present the sign-in from another address *and* another kind of browser, or
- keep going back to an address it has already left.

Pure state, no I/O and no awaits, so concurrent requests on one sign-in cannot
interleave inside an observation. ``SecurityMonitoringService`` owns the
instances and turns findings into alerts.
"""

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from ipaddress import IPv6Address, ip_address

from app.utils.user_agent import UserAgentFamily, classify_user_agent

REASON_DIFFERENT_BROWSER = "different_browser"
REASON_BOTH_ADDRESSES_IN_USE = "both_addresses_in_use"

# For a moment after a device changes network its connections straddle both:
# sockets opened on the old path keep answering while new ones use the new
# path. Going back and forth inside this window is one move.
HANDOVER_GRACE = timedelta(seconds=10)

# A VPN switched off again is one return. Three inside the window means both
# addresses are still being used.
RETURNS_WINDOW = timedelta(minutes=5)
RETURNS_THRESHOLD = 3

# Bounds one sign-in's memory (pitfall #9); a week on cellular visits many.
MAX_ADDRESSES = 20


def network_key(address: str) -> str:
    """The address as one device's network sees it.

    An IPv6 device replaces its own address within its /64 on a timer, so two
    addresses in one /64 are the same place. IPv4 is compared exactly.
    """
    try:
        parsed = ip_address(address)
    except ValueError:
        return address
    if isinstance(parsed, IPv6Address):
        if parsed.ipv4_mapped is not None:
            return str(parsed.ipv4_mapped)
        return f"{ip_address(int(parsed) >> 64 << 64)}/64"
    return str(parsed)


def describe_browser(family: UserAgentFamily) -> str:
    """``Safari on iOS (mobile)`` — coarse on purpose; see ``user_agent``."""
    if family.device_type == "bot":
        return "Not a browser"
    return f"{family.browser} on {family.os} ({family.device_type})"


@dataclass
class AddressUse:
    ip: str
    first_seen: datetime
    last_seen: datetime


@dataclass
class Observation:
    """What one request showed. ``suspect_ip`` is set when it is evidence."""

    previous_ip: str | None = None
    # A move to an address this sign-in had not used before.
    new_address: bool = False
    seconds_since_previous: float | None = None
    suspect_ip: str | None = None
    established_ip: str | None = None
    # Every reason found so far for the suspect address, not only this one.
    reasons: tuple[str, ...] = ()
    # Not evidence itself, but from an address already under suspicion.
    from_flagged_address: bool = False


@dataclass
class SignInTracker:
    """The addresses and browser of one sign-in."""

    origin_network: str
    origin_family: UserAgentFamily
    last_seen: datetime
    current_network: str | None = None
    last_change: datetime | None = None
    # The last change that was a move of its own rather than part of a
    # handover. Changes just after it are not counted and do not extend it, so
    # two users alternating quickly are still counted once per grace period.
    last_move: datetime | None = None
    addresses: dict[str, AddressUse] = field(default_factory=dict)
    returns: list[datetime] = field(default_factory=list)
    flagged: dict[str, tuple[str, ...]] = field(default_factory=dict)

    def observe(self, ip: str, user_agent: str | None, at: datetime) -> Observation:
        """Record a request that *started* at ``at`` and judge it.

        Requests are judged as they finish, so a slow one from the old address
        can arrive after the first from the new. Its start time gives that
        away, and it is not counted as going back.
        """
        network = network_key(ip)
        known = self.addresses.get(network)
        previous = (
            self.addresses.get(self.current_network)
            if self.current_network is not None and self.current_network != network
            else None
        )
        late = self.last_change is not None and at < self.last_change
        result = Observation()
        reason: str | None = None
        suspect = network
        established = previous.ip if previous else None

        if previous is not None:
            result.previous_ip = previous.ip
            result.seconds_since_previous = max(
                (at - self.last_seen).total_seconds(), 0.0
            )
            result.new_address = known is None
            if known is None:
                self.last_move = at
            elif not late:
                self.returns = [t for t in self.returns if at - t <= RETURNS_WINDOW]
                if self.last_move is None or at - self.last_move > HANDOVER_GRACE:
                    self.returns.append(at)
                    self.last_move = at
                if len(self.returns) >= RETURNS_THRESHOLD:
                    reason = REASON_BOTH_ADDRESSES_IN_USE
                    # The address that joined later is the one to question,
                    # whichever of the two this request came from.
                    if previous.first_seen > known.first_seen:
                        suspect = network_key(previous.ip)
                        established = known.ip
                    else:
                        established = previous.ip

        if network != self.origin_network:
            if classify_user_agent(user_agent) != self.origin_family:
                reason = REASON_DIFFERENT_BROWSER
                suspect = network
                established = self._established_ip(network)

        self._record(network, ip, at, late)

        if reason is not None:
            held = self.flagged.get(suspect, ())
            if reason not in held:
                held = (*held, reason)
            self.flagged[suspect] = held
            result.suspect_ip = self.addresses[suspect].ip
            result.established_ip = established
            result.reasons = held
        elif network in self.flagged:
            result.from_flagged_address = True
        return result

    def clear_flag(self, ip: str) -> None:
        """An officer closed the alert: only fresh evidence opens another."""
        self.flagged.pop(network_key(ip), None)

    def _established_ip(self, suspect: str) -> str | None:
        """The address to show beside the suspect one: the longest-standing."""
        others = [use for key, use in self.addresses.items() if key != suspect]
        return min(others, key=lambda use: use.first_seen).ip if others else None

    def _record(self, network: str, ip: str, at: datetime, late: bool) -> None:
        use = self.addresses.get(network)
        if use is None:
            self.addresses[network] = AddressUse(ip, at, at)
        else:
            use.ip = ip
            use.last_seen = max(use.last_seen, at)
        self.last_seen = max(self.last_seen, at)
        if not late and network != self.current_network:
            if self.current_network is not None:
                self.last_change = at
            self.current_network = network
        while len(self.addresses) > MAX_ADDRESSES:
            oldest = min(
                (key for key in self.addresses if key != network),
                key=lambda key: self.addresses[key].last_seen,
            )
            del self.addresses[oldest]
            self.flagged.pop(oldest, None)
