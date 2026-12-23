"""
Security Monitoring Service

Comprehensive security monitoring with:
- Data exfiltration detection
- Intrusion detection and anomaly monitoring
- Log integrity protection
- Security alerts and notifications (persisted to DB)
- Session hijacking detection
- Brute force detection
"""

import copy
import hashlib
import json
import secrets
from collections import defaultdict
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
from enum import Enum
from ipaddress import ip_address, ip_network
from typing import Any, Dict, Iterable, List, Optional, Tuple

from loguru import logger
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import (
    INTEGRITY_ROW_LIMIT,
    log_audit_event,
    recent_window_start,
    verify_audit_log_integrity,
)
from app.core.constants import AUDIT_EVENT_LOGIN_FAILED
from app.core.utils import utc_isoformat
from app.models.audit import AuditLog
from app.models.security_alert import SecurityAlertRecord
from app.models.user import Session as UserSession
from app.models.user import User
from app.services.sign_in_tracker import (
    REASON_BOTH_ADDRESSES_IN_USE,
    REASON_DIFFERENT_BROWSER,
    Observation,
    SignInTracker,
    describe_browser,
    network_key,
)
from app.utils.user_agent import classify_user_agent

# Outcomes of an acknowledge/resolve call that found the alert.
ALERT_ACTION_DONE = "done"
ALERT_ACTION_ALREADY = "already"

# What _add_alert did with an alert.
ALERT_STORED_NEW = "new"
ALERT_STORED_ESCALATED = "escalated"
ALERT_STORED_REPEAT = "repeat"

PRIVILEGE_REFUSED_EVENT = "privilege_escalation_attempt"
MAX_REFUSALS_READ = 100

_HIJACK_REASON_TEXT = {
    REASON_DIFFERENT_BROWSER: (
        "it is being used from another address by a different browser or device"
    ),
    REASON_BOTH_ADDRESSES_IN_USE: "two addresses keep using it at the same time",
}

# Filters accepted by get_recent_alerts(state=...).
ALERT_STATES = ("open", "unacknowledged", "acknowledged", "resolved")


class ThreatLevel(str, Enum):
    """Security threat severity levels"""

    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    CRITICAL = "critical"


class AlertType(str, Enum):
    """Types of security alerts"""

    BRUTE_FORCE = "brute_force"
    SESSION_HIJACK = "session_hijack"
    DATA_EXFILTRATION = "data_exfiltration"
    LOG_TAMPERING = "log_tampering"
    ANOMALY_DETECTED = "anomaly_detected"
    UNAUTHORIZED_ACCESS = "unauthorized_access"
    PRIVILEGE_ESCALATION = "privilege_escalation"
    SUSPICIOUS_ACTIVITY = "suspicious_activity"
    EXTERNAL_DATA_TRANSFER = "external_data_transfer"
    RATE_LIMIT_EXCEEDED = "rate_limit_exceeded"


@dataclass
class SecurityAlert:
    """Security alert data structure"""

    id: str
    alert_type: AlertType
    threat_level: ThreatLevel
    timestamp: datetime
    description: str
    source_ip: Optional[str] = None
    user_id: Optional[str] = None
    # The tenant the alert belongs to when the detector knows it directly
    # (e.g. a failed sign-in against a known account, which carries no
    # authenticated user). Falls back to the user's org in _add_alert.
    organization_id: Optional[str] = None
    details: Dict[str, Any] = field(default_factory=dict)
    acknowledged: bool = False
    resolved: bool = False
    # What makes two alerts the same incident. While one with this key is
    # unresolved a repeat is counted on it instead of filed again. It must
    # name everything that would make a second alert a different problem:
    # one open alert must never hide another member's.
    incident_key: Optional[str] = None

    def to_audit_data(self) -> Dict[str, Any]:
        """The alert as JSON-safe audit data.

        ``__dict__`` held a datetime and enums, so every audit write of an
        alert raised in json and was rolled back with only a log line: no
        blocked privilege-escalation attempt ever reached the audit trail
        (app-review ORU6-12).
        """
        result: Dict[str, Any] = json.loads(json.dumps(asdict(self), default=str))
        return result


@dataclass
class AnomalyThresholds:
    """Configurable thresholds for anomaly detection"""

    # Login anomalies, each within one hour. A single account locks for 15
    # minutes at MAX_LOGIN_ATTEMPTS, so a member who mistypes stops well short
    # of failed_logins_per_user; reaching it means somebody carried on through
    # the lockouts.
    failed_logins_per_hour: int = 20
    failed_logins_per_user: int = 15
    # Lower: whoever reaches the second factor already has the password.
    failed_second_factors_per_user: int = 8
    accounts_failing_per_address: int = 5
    addresses_failing_per_account: int = 3
    # Below this many failures, tries from several addresses are one member
    # moving between networks.
    failed_logins_from_several_addresses: int = 6
    logins_from_new_locations: int = 3

    # Data transfer anomalies
    large_data_export_mb: int = 50
    bulk_record_access: int = 100
    api_calls_per_minute: int = 60

    # Session anomalies
    concurrent_sessions: int = 3

    # Access anomalies
    permission_denied_per_hour: int = 20
    admin_actions_per_hour: int = 50
    # Refused privilege changes by one member within a day: this many different
    # ones, or this many in all.
    distinct_refused_escalations: int = 3
    refused_escalations: int = 5


def _incident_key(*parts: Optional[str]) -> str:
    """A short stable key; hashed so its length never depends on the parts."""
    joined = json.dumps([str(p) if p is not None else None for p in parts])
    return hashlib.sha256(joined.encode()).hexdigest()[:32]


def _hijack_incident_key(session_id: str, suspect_ip: str) -> str:
    return _incident_key("session_hijack", session_id, network_key(suspect_ip))


def _hijack_description(reasons: Iterable[str]) -> str:
    why = ", and ".join(_HIJACK_REASON_TEXT[r] for r in reasons)
    return f"Someone else may be using this member's sign-in: {why}."


class SecurityMonitoringService:
    """
    Comprehensive security monitoring and intrusion detection
    """

    # Caps to prevent unbounded in-memory growth under sustained traffic.
    _MAX_IN_MEMORY_ALERTS = 500
    _MAX_TRACKING_KEYS = 5_000
    _MAX_EXTERNAL_ENDPOINTS = 200
    # When a tracker exceeds its cap, evict down to this fraction of the cap
    # in one batch rather than back to exactly the cap. _enforce_key_caps runs
    # unthrottled on every call on a genuine hot path (detect_session_hijack
    # fires on every authenticated response) -- evicting one key at a time
    # would leave a saturated tracker sitting at the cap after every call, so
    # the very next addition re-triggers the full O(n log n) sort. A batch
    # buys headroom (10% of the cap) before the sort has to run again
    # (Codex, PR #2128).
    _EVICTION_TARGET_RATIO = 0.9

    def __init__(self):
        self.thresholds = AnomalyThresholds()
        self.alerts: List[SecurityAlert] = []
        # Failed sign-ins, twice: by address as (account id or None, when),
        # and by "user:<id>" as (address, when).
        self._login_attempts: Dict[str, List[Tuple[Optional[str], datetime]]] = (
            defaultdict(list)
        )
        self._sign_ins: Dict[str, SignInTracker] = {}
        self._data_transfers: Dict[str, List[Tuple[int, datetime]]] = defaultdict(list)
        self._api_calls: Dict[str, List[datetime]] = defaultdict(list)
        self._external_endpoints: set = set()

        # Known safe internal network ranges
        self._internal_networks = [
            ip_network("10.0.0.0/8"),
            ip_network("172.16.0.0/12"),
            ip_network("192.168.0.0/16"),
            ip_network("127.0.0.0/8"),
        ]

        # Suspicious patterns to detect
        self._suspicious_patterns = {
            "sql_injection": [
                "' OR '1'='1",
                "'; DROP TABLE",
                "UNION SELECT",
                "1=1",
                "/**/",
                "@@version",
                "SLEEP(",
            ],
            "xss": [
                "<script",
                "javascript:",
                "onerror=",
                "onload=",
                "eval(",
                "document.cookie",
            ],
            "path_traversal": [
                "../",
                "..\\",
                "%2e%2e",
                "%252e%252e",
            ],
            "command_injection": [
                "; ls",
                "| cat",
                "$(",
                "`",
                "&&",
                "||",
            ],
        }

        self._last_eviction: float = 0.0

    def _enforce_key_caps(self) -> None:
        """Hard-cap every tracker (the dicts plus the endpoint set).

        The time-based sweep below is throttled to once/60s and only drops keys
        older than the window, so a burst of many distinct attacker-controlled
        keys (source IPs / user ids during credential stuffing) could grow these
        dicts without bound *between* sweeps — the cap constant existed but was
        never enforced (pitfall #9). This runs on every call, unthrottled, and
        evicts the least-recently-active keys first, in a batch rather than one
        at a time (see ``_EVICTION_TARGET_RATIO``).
        """

        def _last_ts(entries: Any) -> datetime:
            if isinstance(entries, SignInTracker):
                return entries.last_seen
            if not entries:
                return datetime.min.replace(tzinfo=timezone.utc)
            last = entries[-1]
            ts: datetime = last[1] if isinstance(last, tuple) else last
            return ts

        target_keys = int(self._MAX_TRACKING_KEYS * self._EVICTION_TARGET_RATIO)
        trackers: Tuple[Dict[str, Any], ...] = (
            self._api_calls,
            self._login_attempts,
            self._sign_ins,
            self._data_transfers,
        )
        for tracker in trackers:
            if len(tracker) > self._MAX_TRACKING_KEYS:
                evict_count = len(tracker) - target_keys
                for key in sorted(tracker, key=lambda k: _last_ts(tracker[k]))[
                    :evict_count
                ]:
                    del tracker[key]

        # _external_endpoints is a set, not a dict keyed by request activity,
        # so it has no per-entry timestamp to evict by — a separate branch,
        # not folded into the loop above. Previously uncapped here entirely:
        # detect_data_exfiltration (the only method that grows it) called
        # this function but the four-tracker loop never touched the set, and
        # its only other cap (in _evict_stale_tracking_keys, below) sits on a
        # dead application path — nothing on the growth path ever calls that
        # method (Codex, PR #2128). Order doesn't matter for a coarse memory
        # safeguard like this one, so trim arbitrarily.
        if len(self._external_endpoints) > self._MAX_EXTERNAL_ENDPOINTS:
            target_endpoints = int(
                self._MAX_EXTERNAL_ENDPOINTS * self._EVICTION_TARGET_RATIO
            )
            evict_count = len(self._external_endpoints) - target_endpoints
            for _ in range(evict_count):
                self._external_endpoints.pop()

    def _evict_stale_tracking_keys(self) -> None:
        """Remove stale keys from in-memory tracking dicts to bound memory.

        The hard key cap runs every call; the (more expensive) time-based sweep
        runs at most once per 60 seconds.
        """
        import time as _time

        # Unthrottled — a within-60s burst must not be able to grow the dicts
        # past the cap.
        self._enforce_key_caps()

        now = _time.monotonic()
        if now - self._last_eviction < 60:
            return
        self._last_eviction = now

        cutoff = datetime.now(timezone.utc) - timedelta(hours=2)

        # Evict _api_calls keys with no recent entries
        for key in list(self._api_calls):
            entries = self._api_calls[key]
            if not entries or entries[-1] < cutoff:
                del self._api_calls[key]

        # Evict _login_attempts keys with no recent entries
        for key in list(self._login_attempts):
            attempts = self._login_attempts[key]
            if not attempts or attempts[-1][1] < cutoff:
                del self._login_attempts[key]

        # Evict sign-ins nobody has used recently
        for key in list(self._sign_ins):
            if self._sign_ins[key].last_seen < cutoff:
                del self._sign_ins[key]

        # Evict _data_transfers keys with no recent entries
        day_cutoff = datetime.now(timezone.utc) - timedelta(days=2)
        for key in list(self._data_transfers):
            transfer_entries = self._data_transfers[key]
            if not transfer_entries or transfer_entries[-1][1] < day_cutoff:
                del self._data_transfers[key]

        # _external_endpoints is capped by the unconditional
        # self._enforce_key_caps() call at the top of this method — no
        # separate step needed here. (It used to have one; that block sat on
        # this method's own throttled path, which nothing on
        # detect_data_exfiltration's actual growth path ever reached — see
        # _enforce_key_caps' docstring.)

    async def _resolve_alert_organization(
        self, db: AsyncSession, alert: SecurityAlert
    ) -> Optional[str]:
        """Pick the tenant an alert belongs to, so only that org sees it.

        In order: the org the detector named, the alerted user's org, and —
        for an alert with neither — the installation's only organization.
        The last step is what makes a pre-auth alert (brute force against an
        unknown username) visible at all on a single-department install,
        which is the deployment this product ships for: with one tenant there
        is nobody else it could belong to, so attributing it cannot leak
        anything. On a multi-org install it stays NULL (platform-level) —
        deciding who may see another tenant's login-page noise is an open
        access-control question, not something to guess at here (SEC2-28-7).
        """
        if alert.organization_id:
            return str(alert.organization_id)
        if alert.user_id:
            org_result = await db.execute(
                select(User.organization_id).where(User.id == alert.user_id)
            )
            org_id = org_result.scalar_one_or_none()
            if org_id:
                return str(org_id)
        from app.models.user import Organization

        rows = (await db.execute(select(Organization.id).limit(2))).scalars().all()
        return str(rows[0]) if len(rows) == 1 else None

    async def _add_alert(
        self,
        db: AsyncSession,
        alert: SecurityAlert,
    ) -> str:
        """File an alert, or count it on the open alert for the same incident.

        Returns ``ALERT_STORED_NEW``, ``ALERT_STORED_ESCALATED`` when an open
        alert gained a new reason or a higher severity, or
        ``ALERT_STORED_REPEAT``. A write that failed reports as new, so a
        caller that audits only news still leaves a trace of it.
        """
        try:
            # Use a savepoint (nested transaction) so a failure persisting
            # this alert rolls back only the alert write, not the caller's
            # outer transaction — same pattern as AuditLogger.create_log_entry
            # (app/core/audit.py). Without it, a flush failure here (e.g. a
            # transient DB error) leaves the caller's AsyncSession in
            # SQLAlchemy's "pending rollback" state even though the
            # exception is caught right here: the caller's own later
            # `db.commit()` (persisting failed_login_attempts, lockout, etc.
            # from the same request) then raises instead of completing,
            # turning what should be a routine 401 into an unhandled 500 and
            # losing every side effect the caller had already staged.
            async with db.begin_nested():
                from app.models.security_alert import AlertType as DBAlertType
                from app.models.security_alert import ThreatLevel as DBThreatLevel

                # Serialize details — convert non-serializable types
                serializable_details: Dict[str, Any] = {}
                for k, v in alert.details.items():
                    if isinstance(v, datetime):
                        serializable_details[k] = v.isoformat()
                    elif isinstance(v, Enum):
                        serializable_details[k] = v.value
                    else:
                        serializable_details[k] = v

                organization_id = await self._resolve_alert_organization(db, alert)

                if alert.incident_key:
                    record = await self._open_incident(db, alert, organization_id)
                    if record is not None:
                        outcome = self._merge_into_incident(
                            record, alert, serializable_details
                        )
                        await db.flush()
                        return outcome
                    serializable_details["incident_key"] = alert.incident_key
                    serializable_details["occurrences"] = 1

                db.add(
                    SecurityAlertRecord(
                        id=alert.id,
                        alert_type=DBAlertType(alert.alert_type.value),
                        threat_level=DBThreatLevel(alert.threat_level.value),
                        timestamp=alert.timestamp,
                        description=alert.description,
                        source_ip=alert.source_ip,
                        user_id=alert.user_id,
                        organization_id=organization_id,
                        details=serializable_details,
                        acknowledged=alert.acknowledged,
                        resolved=alert.resolved,
                    )
                )
                await db.flush()
        except Exception as e:
            logger.warning(f"Failed to persist security alert {alert.id}: {e}")

        self.alerts.append(alert)
        # Trim oldest in-memory alerts to prevent unbounded growth
        if len(self.alerts) > self._MAX_IN_MEMORY_ALERTS:
            self.alerts = self.alerts[-self._MAX_IN_MEMORY_ALERTS :]
        return ALERT_STORED_NEW

    async def _open_incident(
        self,
        db: AsyncSession,
        alert: SecurityAlert,
        organization_id: Optional[str],
    ) -> Optional[SecurityAlertRecord]:
        """The unresolved alert for the same incident, locked, if there is one.

        Found by a plain read and only then locked by primary key. A locking
        search that matched nothing would take gap locks, and two of those
        followed by two inserts deadlock — which on the sign-in path would
        roll back the failed-attempt count along with the alert. The price is
        that two first alerts at the same instant can both be filed.
        """
        from app.models.security_alert import AlertType as DBAlertType

        # None is the platform's own alerts, not "any department".
        found = (
            await db.execute(
                select(SecurityAlertRecord.id)
                .where(
                    SecurityAlertRecord.organization_id.is_not_distinct_from(
                        organization_id
                    ),
                    SecurityAlertRecord.alert_type
                    == DBAlertType(alert.alert_type.value),
                    SecurityAlertRecord.resolved.is_(False),
                    SecurityAlertRecord.details["incident_key"].as_string()
                    == alert.incident_key,
                )
                .order_by(SecurityAlertRecord.timestamp)
                .limit(1)
            )
        ).scalar_one_or_none()
        if found is None:
            return None
        record: Optional[SecurityAlertRecord] = (
            await db.execute(
                select(SecurityAlertRecord)
                .where(
                    SecurityAlertRecord.id == found,
                    SecurityAlertRecord.organization_id.is_not_distinct_from(
                        organization_id
                    ),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        # An officer may have resolved it between the two reads.
        return None if record is None or record.resolved else record

    @staticmethod
    def _merge_into_incident(
        record: SecurityAlertRecord,
        alert: SecurityAlert,
        new_details: Dict[str, Any],
    ) -> str:
        from app.models.security_alert import ThreatLevel as DBThreatLevel

        details = copy.deepcopy(record.details or {})
        occurrences = int(details.get("occurrences") or 1) + 1
        old_reasons = details.get("reasons") or []
        reasons = [
            *old_reasons,
            *(r for r in new_details.get("reasons") or [] if r not in old_reasons),
        ]
        details.update(new_details)
        if reasons:
            details["reasons"] = reasons
        details["occurrences"] = occurrences
        details["last_seen_at"] = alert.timestamp.isoformat()
        record.details = details

        levels = [level.value for level in ThreatLevel]
        stored_level = str(getattr(record.threat_level, "value", record.threat_level))
        more_severe = levels.index(alert.threat_level.value) > levels.index(
            stored_level
        )
        if more_severe:
            record.threat_level = DBThreatLevel(alert.threat_level.value)
        if len(reasons) > len(old_reasons) and alert.alert_type == (
            AlertType.SESSION_HIJACK
        ):
            record.description = _hijack_description(reasons)
        elif alert.alert_type != AlertType.SESSION_HIJACK:
            record.description = alert.description
        if more_severe or len(reasons) > len(old_reasons):
            return ALERT_STORED_ESCALATED
        return ALERT_STORED_REPEAT

    async def analyze_request(
        self,
        db: AsyncSession,
        request_data: Dict[str, Any],
        user_id: Optional[str] = None,
    ) -> Optional[SecurityAlert]:
        """
        Analyze incoming request for security threats
        """
        alerts = []

        # Check for injection attempts
        alert = await self._check_injection_patterns(db, request_data, user_id)
        if alert:
            alerts.append(alert)

        # Check rate limiting
        ip = request_data.get("ip_address", "unknown")
        alert = await self._check_rate_limit(db, ip, user_id)
        if alert:
            alerts.append(alert)

        # Return highest severity alert
        if alerts:
            return max(alerts, key=lambda a: list(ThreatLevel).index(a.threat_level))
        return None

    async def _check_injection_patterns(
        self,
        db: AsyncSession,
        request_data: Dict[str, Any],
        user_id: Optional[str],
    ) -> Optional[SecurityAlert]:
        """
        Check request data for injection patterns
        """
        # Serialize all request data to check
        data_str = json.dumps(request_data).lower()

        for pattern_type, patterns in self._suspicious_patterns.items():
            for pattern in patterns:
                if pattern.lower() in data_str:
                    alert = SecurityAlert(
                        id=secrets.token_hex(16),
                        alert_type=AlertType.SUSPICIOUS_ACTIVITY,
                        threat_level=ThreatLevel.HIGH,
                        timestamp=datetime.now(timezone.utc),
                        description=f"Potential {pattern_type.replace('_', ' ')} attempt detected",
                        source_ip=request_data.get("ip_address"),
                        user_id=user_id,
                        details={
                            "pattern_type": pattern_type,
                            "matched_pattern": pattern,
                            "request_path": request_data.get("path", "unknown"),
                        },
                        incident_key=_incident_key(
                            "injection",
                            request_data.get("ip_address"),
                            user_id,
                            pattern_type,
                            request_data.get("path", "unknown"),
                        ),
                    )

                    # Log the alert
                    await log_audit_event(
                        db=db,
                        event_type="security_alert",
                        event_category="security",
                        severity="critical",
                        event_data=alert.to_audit_data(),
                        user_id=user_id,
                        ip_address=request_data.get("ip_address"),
                    )

                    await self._add_alert(db, alert)
                    return alert

        return None

    async def _check_rate_limit(
        self,
        db: AsyncSession,
        ip: str,
        user_id: Optional[str],
    ) -> Optional[SecurityAlert]:
        """
        Check for rate limit violations that might indicate attacks
        """
        now = datetime.now(timezone.utc)
        minute_ago = now - timedelta(minutes=1)

        # Add the current call and capture the filtered 1-minute window into
        # a local variable BEFORE eviction runs below, rather than re-reading
        # self._api_calls[ip] after it. _evict_stale_tracking_keys() ->
        # _enforce_key_caps() can evict this exact ip's key when
        # the tracker is over its cap and this ip is the least-recently-
        # active one (e.g. it already has calls toward the threshold but
        # went quiet while other ips filled the tracker) -- a dict lookup
        # after that would silently come back as a fresh empty list,
        # undercounting the call rate and never reaching the threshold. Same
        # read-after-evict shape Codex found in detect_session_hijack (PR
        # #2128, round 3) and already fixed there and in detect_brute_force /
        # detect_data_exfiltration; this method had the same bug, unfixed,
        # because it evicts via _evict_stale_tracking_keys() rather than a
        # direct _enforce_key_caps() call, which the earlier fixes did not
        # touch.
        self._api_calls[ip].append(now)
        calls = [ts for ts in self._api_calls[ip] if ts > minute_ago]

        # Periodically evict stale keys to bound memory usage.
        self._evict_stale_tracking_keys()

        # Write the filtered window back AFTER eviction, not before it. The
        # read above protects this call's own decision from a corrupted
        # value, but eviction can still delete `ip`'s entry from the dict as
        # part of its batch -- if the write happened before eviction (as it
        # did through PR #2132 round 4), that delete goes through anyway,
        # and the *next* call from this ip finds no entry at all: not a
        # miscount, a missing baseline, indistinguishable from a first-ever
        # call. Writing here, after eviction has already run, guarantees the
        # tracker ends every call holding a live, current entry for the
        # calling key -- and since that entry now carries this call's
        # timestamp, it will also be among the least likely to be evicted on
        # the *next* call's sweep (round-5 fix, Codex, PR #2132).
        self._api_calls[ip] = calls

        # Check threshold
        if len(calls) > self.thresholds.api_calls_per_minute:
            alert = SecurityAlert(
                id=secrets.token_hex(16),
                alert_type=AlertType.RATE_LIMIT_EXCEEDED,
                threat_level=ThreatLevel.MEDIUM,
                timestamp=now,
                description=f"Rate limit exceeded: {len(calls)} calls/min",
                source_ip=ip,
                user_id=user_id,
                details={
                    "calls_per_minute": len(calls),
                    "threshold": self.thresholds.api_calls_per_minute,
                },
                incident_key=_incident_key("rate_limit", ip, user_id),
            )
            await self._add_alert(db, alert)
            return alert

        return None

    async def detect_brute_force(
        self,
        db: AsyncSession,
        ip: str,
        user_id: Optional[str] = None,
        success: bool = False,
        organization_id: Optional[str] = None,
        second_factor: bool = False,
    ) -> Optional[SecurityAlert]:
        """
        Tell somebody guessing passwords from members mistyping their own.

        A mistyped password is audited by the sign-in endpoint and nothing
        more (owner decision 2026-12-22). An alert needs a pattern: one address
        failing on several accounts, one address failing many times across
        names, or one account failing on after its lockouts or from several
        addresses. Repeats are counted on the open alert.

        ``user_id`` is None when the name matched no account. ``second_factor``
        says the password was right and the code was not.
        ``organization_id`` attributes the alert to the department whose
        account was targeted, so it reaches that department's alert screen
        even though no user was authenticated (SEC2-28-7).

        Returns the alert, new or repeated, so the caller knows to commit.
        """
        if success:
            # Only this member's own failures. Clearing the address would let
            # anyone with an account of their own reset it between guesses at
            # other people's.
            self._login_attempts[ip] = [
                (who, ts) for who, ts in self._login_attempts[ip] if who != user_id
            ]
            if user_id:
                self._login_attempts[f"user:{user_id}"] = []
                self._login_attempts[f"second_factor:{user_id}"] = []
            self._enforce_key_caps()
            return None

        now = datetime.now(timezone.utc)
        hour_ago = now - timedelta(hours=1)

        # The windows are read before the caps are enforced and written back
        # after: a wide credential-stuffing burst fills this tracker, and
        # eviction must neither hide this key's history from this call nor
        # drop it before the next (PR #2128, #2132).
        ip_attempts = [
            *((who, ts) for who, ts in self._login_attempts[ip] if ts > hour_ago),
            (user_id, now),
        ]
        by_account: Dict[str, List[Tuple[Optional[str], datetime]]] = {}
        user_key, code_key = f"user:{user_id}", f"second_factor:{user_id}"
        if user_id:
            for key in (user_key, code_key) if second_factor else (user_key,):
                by_account[key] = [
                    *((a, ts) for a, ts in self._login_attempts[key] if ts > hour_ago),
                    (ip, now),
                ]
        self._enforce_key_caps()
        self._login_attempts[ip] = ip_attempts
        self._login_attempts.update(by_account)

        # Both are filed when both hold: an address already under an open alert
        # must not hide that one member is being singled out.
        found = [
            alert
            for alert in (
                await self._address_attack(db, ip, ip_attempts, organization_id, now),
                self._account_attack(
                    ip,
                    user_id,
                    by_account.get(user_key, []),
                    len(by_account.get(code_key, [])),
                    organization_id,
                    now,
                ),
            )
            if alert is not None
        ]
        for alert in found:
            if await self._add_alert(db, alert) == ALERT_STORED_REPEAT:
                continue
            await log_audit_event(
                db=db,
                event_type="brute_force_detected",
                event_category="security",
                severity="critical",
                event_data=alert.to_audit_data(),
                ip_address=ip,
                user_id=alert.user_id,
                organization_id=organization_id,
            )
        return found[0] if found else None

    async def _address_attack(
        self,
        db: AsyncSession,
        ip: str,
        attempts: List[Tuple[Optional[str], datetime]],
        organization_id: Optional[str],
        now: datetime,
    ) -> Optional[SecurityAlert]:
        """One address failing across accounts, or None.

        A station shares one address, so what counts is accounts nobody then
        signed in to, not the number of typing mistakes behind it.
        """
        accounts = {who for who, _ts in attempts if who}
        if len(accounts) >= self.thresholds.accounts_failing_per_address:
            accounts -= await self._signed_in_since(db, attempts, accounts)
        many_accounts = len(accounts) >= self.thresholds.accounts_failing_per_address
        # One account alone is judged by _account_attack.
        many_failures = len(attempts) >= self.thresholds.failed_logins_per_hour and (
            len(accounts) > 1 or any(who is None for who, _ts in attempts)
        )
        if not many_accounts and not many_failures:
            return None
        return SecurityAlert(
            id=secrets.token_hex(16),
            alert_type=AlertType.BRUTE_FORCE,
            threat_level=ThreatLevel.HIGH,
            timestamp=now,
            description=(
                "One address is failing to sign in to several members' accounts"
                if many_accounts
                else "One address is failing to sign in again and again"
            ),
            source_ip=ip,
            organization_id=organization_id,
            details={
                "failed_attempts": len(attempts),
                "accounts_tried": len(accounts),
                "unknown_names_tried": sum(who is None for who, _ts in attempts),
                "time_window": "1 hour",
            },
            incident_key=_incident_key("brute_force_address", ip),
        )

    async def _signed_in_since(
        self,
        db: AsyncSession,
        attempts: List[Tuple[Optional[str], datetime]],
        accounts: set[str],
    ) -> set[str]:
        """The accounts whose own member got in after their last failure.

        Asked of the database because each worker holds its own tracker, and
        the sign-in that followed a mistake may have reached another one.
        """
        last_failure = {who: ts for who, ts in attempts if who in accounts}
        rows = (
            await db.execute(
                select(User.id, User.last_login_at).where(User.id.in_(accounts))
            )
        ).all()
        return {
            str(member_id)
            for member_id, signed_in in rows
            if signed_in is not None
            and (
                signed_in
                if signed_in.tzinfo
                else signed_in.replace(tzinfo=timezone.utc)
            )
            >= last_failure[str(member_id)].replace(microsecond=0)
        }

    def _account_attack(
        self,
        ip: str,
        user_id: Optional[str],
        attempts: List[Tuple[Optional[str], datetime]],
        wrong_codes: int,
        organization_id: Optional[str],
        now: datetime,
    ) -> Optional[SecurityAlert]:
        """One account failing beyond what its own member would do, or None."""
        limits = self.thresholds
        addresses = {network_key(str(address)) for address, _ts in attempts}
        spread = (
            len(addresses) >= limits.addresses_failing_per_account
            and len(attempts) >= limits.failed_logins_from_several_addresses
        )
        guessing_codes = wrong_codes >= limits.failed_second_factors_per_user
        if (
            not spread
            and not guessing_codes
            and len(attempts) < limits.failed_logins_per_user
        ):
            return None
        details: Dict[str, Any] = {
            "failed_attempts": len(attempts),
            "addresses_used": len(addresses),
            "time_window": "1 hour",
        }
        if wrong_codes:
            details["wrong_two_factor_codes"] = wrong_codes
        if guessing_codes:
            description = (
                "Someone with one member's password keeps entering wrong "
                "two-factor codes"
            )
        elif spread:
            description = (
                "One member's account is failing to sign in from several addresses"
            )
        else:
            description = "One member's account keeps failing to sign in"
        return SecurityAlert(
            id=secrets.token_hex(16),
            alert_type=AlertType.BRUTE_FORCE,
            threat_level=ThreatLevel.HIGH,
            timestamp=now,
            # The member is named on the alerts screen from user_id; the raw
            # id in this text told an officer nothing.
            description=description,
            source_ip=ip,
            user_id=user_id,
            organization_id=organization_id,
            details=details,
            incident_key=_incident_key("brute_force_member", user_id),
        )

    async def detect_session_hijack(
        self,
        db: AsyncSession,
        session_id: str,
        current_ip: str,
        user_agent: str,
        user_id: str,
        sign_in_ip: Optional[str] = None,
        sign_in_user_agent: Optional[str] = None,
        observed_at: Optional[datetime] = None,
    ) -> Optional[SecurityAlert]:
        """
        Look for one sign-in being used by two people.

        A move to a new address is audited and nothing more: it is what every
        phone does leaving Wi-Fi (owner decision 2026-12-22). An alert needs
        evidence a member's own device does not give; ``sign_in_tracker``
        says what counts. Repeats are counted on the open alert for the same
        sign-in and address.

        ``sign_in_ip`` and ``sign_in_user_agent`` are what the session row
        recorded at sign-in, so the comparison survives a restart and agrees
        between workers. ``observed_at`` is when the request started.

        Returns the alert when it is new or gained a reason, else ``None``.
        """
        now = datetime.now(timezone.utc)
        at = observed_at or now
        key = f"session:{session_id}"

        # Read, judge and write back with no await in between: requests for
        # one sign-in arrive in parallel, and an await here would let one
        # overwrite another's observation. The read comes before the cap is
        # enforced and the write after it, so eviction can neither hide this
        # sign-in's history from this call nor drop it before the next.
        tracker = self._sign_ins.get(key)
        self._enforce_key_caps()
        if tracker is None:
            tracker = SignInTracker(
                origin_network=network_key(sign_in_ip or current_ip),
                origin_family=classify_user_agent(sign_in_user_agent or user_agent),
                last_seen=at,
            )
        seen = tracker.observe(current_ip, user_agent, at)
        self._sign_ins[key] = tracker

        if seen.suspect_ip is not None:
            return await self._report_hijack(
                db, tracker, seen, session_id, user_id, user_agent, now, sign_in_ip
            )

        if seen.new_address:
            await log_audit_event(
                db=db,
                event_type="session_network_changed",
                event_category="security",
                severity="info",
                event_data={
                    "previous_ip": seen.previous_ip,
                    "current_ip": current_ip,
                    "seconds_since_previous_request": seen.seconds_since_previous,
                    "browser": describe_browser(classify_user_agent(user_agent)),
                },
                ip_address=current_ip,
                user_id=user_id,
                session_id=session_id,
            )
        elif seen.from_flagged_address:
            await self._count_hijack_repeat(
                db, tracker, session_id, current_ip, user_id, now
            )
        return None

    async def _report_hijack(
        self,
        db: AsyncSession,
        tracker: SignInTracker,
        seen: Observation,
        session_id: str,
        user_id: str,
        user_agent: str,
        now: datetime,
        sign_in_ip: Optional[str],
    ) -> Optional[SecurityAlert]:
        suspect_ip = str(seen.suspect_ip)
        alert = SecurityAlert(
            id=secrets.token_hex(16),
            alert_type=AlertType.SESSION_HIJACK,
            threat_level=ThreatLevel.CRITICAL,
            timestamp=now,
            description=_hijack_description(seen.reasons),
            source_ip=suspect_ip,
            user_id=user_id,
            details={
                "session_id": session_id,
                "previous_ip": seen.established_ip or sign_in_ip,
                "current_ip": suspect_ip,
                "sign_in_browser": describe_browser(tracker.origin_family),
                "reasons": list(seen.reasons),
            },
            incident_key=_hijack_incident_key(session_id, suspect_ip),
        )
        if REASON_DIFFERENT_BROWSER in seen.reasons:
            alert.details["current_browser"] = describe_browser(
                classify_user_agent(user_agent)
            )
        # Serializes the find-or-file below across this sign-in's parallel
        # requests, so one incident files one alert. The session row is the
        # first thing this transaction reads, so the plain search that follows
        # takes its snapshot after the lock is granted and sees what the
        # request ahead of it committed.
        await db.execute(
            select(UserSession.id).where(UserSession.id == session_id).with_for_update()
        )
        outcome = await self._add_alert(db, alert)
        if outcome == ALERT_STORED_REPEAT:
            return None
        await log_audit_event(
            db=db,
            event_type="session_hijack_suspected",
            event_category="security",
            severity="critical",
            event_data=alert.to_audit_data(),
            ip_address=suspect_ip,
            user_id=user_id,
            session_id=session_id,
        )
        return alert

    async def _count_hijack_repeat(
        self,
        db: AsyncSession,
        tracker: SignInTracker,
        session_id: str,
        current_ip: str,
        user_id: str,
        now: datetime,
    ) -> None:
        """Count another request from an address already under an open alert."""
        repeat = SecurityAlert(
            id=secrets.token_hex(16),
            alert_type=AlertType.SESSION_HIJACK,
            threat_level=ThreatLevel.CRITICAL,
            timestamp=now,
            description="",
            source_ip=current_ip,
            user_id=user_id,
            incident_key=_hijack_incident_key(session_id, current_ip),
        )
        organization_id = await self._resolve_alert_organization(db, repeat)
        record = await self._open_incident(db, repeat, organization_id)
        if record is None:
            tracker.clear_flag(current_ip)
            return
        self._merge_into_incident(record, repeat, {})
        await db.flush()

    async def detect_data_exfiltration(
        self,
        db: AsyncSession,
        user_id: str,
        data_size_bytes: int,
        endpoint: str,
        destination: Optional[str] = None,
        ip_address: Optional[str] = None,
    ) -> Optional[SecurityAlert]:
        """
        Detect potential data exfiltration attempts

        Monitors:
        - Large data exports
        - Bulk record access
        - Transfers to external/unknown destinations
        """
        now = datetime.now(timezone.utc)
        day_ago = now - timedelta(days=1)

        # Track data transfers, keeping the filtered 24h window in a local
        # variable rather than re-reading self._data_transfers[user_id] below.
        # _enforce_key_caps() (called after this block, see comment there) can
        # evict this exact user's key, and a dict lookup after that would
        # silently come back as a fresh empty list, undercounting the running
        # total and the transfer count in the alert below (same read-after-
        # evict shape Codex found in detect_session_hijack — PR #2128, round
        # 3).
        self._data_transfers[user_id].append((data_size_bytes, now))
        transfers = [
            (size, ts) for size, ts in self._data_transfers[user_id] if ts > day_ago
        ]

        # Calculate total transferred in last 24 hours from the local list
        # captured above, not another dict lookup — see comment above.
        total_transferred = sum(size for size, _ in transfers)
        total_mb = total_transferred / (1024 * 1024)

        # Called on requests, not logins — detect_brute_force's cap-enforcement
        # never fires for SSO/OAuth-only orgs, where nothing else bounds this
        # dict's growth. Hard cap only (cheap), matching detect_brute_force.
        # Runs after the transfer history above is captured into `transfers`
        # so eviction can never wipe the data this call needs to decide with.
        self._enforce_key_caps()

        # Write the filtered 24h window back AFTER cap enforcement, not
        # before it. Reading before eviction (above) protects this call's own
        # total/alert decision, but eviction can still delete user_id's entry
        # from the dict as part of its batch -- writing before eviction ran
        # (as this did through PR #2132 round 4) lets that delete stand, so
        # the *next* transfer from the same user finds no history and the
        # running 24h total silently resets to just that one transfer.
        # Writing here guarantees the tracker ends this call holding a live,
        # current entry for user_id (round-5 fix, Codex, PR #2132).
        self._data_transfers[user_id] = transfers

        alerts = []

        # Check for large single transfer
        data_size_mb = data_size_bytes / (1024 * 1024)
        if data_size_mb > self.thresholds.large_data_export_mb:
            alert = SecurityAlert(
                id=secrets.token_hex(16),
                alert_type=AlertType.DATA_EXFILTRATION,
                threat_level=ThreatLevel.HIGH,
                timestamp=now,
                description=f"Large data export: {data_size_mb:.2f} MB",
                source_ip=ip_address,
                user_id=user_id,
                details={
                    "data_size_mb": data_size_mb,
                    "endpoint": endpoint,
                    "threshold_mb": self.thresholds.large_data_export_mb,
                    "total_24h_mb": total_mb,
                },
                incident_key=_incident_key("large_export", user_id, endpoint),
            )
            alerts.append(alert)

        # Check for external destination
        if destination and self._is_external_destination(destination):
            alert = SecurityAlert(
                id=secrets.token_hex(16),
                alert_type=AlertType.EXTERNAL_DATA_TRANSFER,
                threat_level=ThreatLevel.CRITICAL,
                timestamp=now,
                description=f"Data transfer to external destination: {destination}",
                source_ip=ip_address,
                user_id=user_id,
                details={
                    "destination": destination,
                    "data_size_bytes": data_size_bytes,
                    "endpoint": endpoint,
                },
                incident_key=_incident_key("external_transfer", user_id, destination),
            )
            alerts.append(alert)

            # Track external endpoint
            self._external_endpoints.add(destination)

        # Check for unusual cumulative transfer
        if total_mb > self.thresholds.large_data_export_mb * 5:
            alert = SecurityAlert(
                id=secrets.token_hex(16),
                alert_type=AlertType.DATA_EXFILTRATION,
                threat_level=ThreatLevel.CRITICAL,
                timestamp=now,
                description=f"Excessive data transfer: {total_mb:.2f} MB in 24h",
                source_ip=ip_address,
                user_id=user_id,
                details={
                    "total_24h_mb": total_mb,
                    "transfer_count": len(transfers),
                },
                incident_key=_incident_key("cumulative_export", user_id),
            )
            alerts.append(alert)

        # Log all alerts
        for alert in alerts:
            await log_audit_event(
                db=db,
                event_type="data_exfiltration_alert",
                event_category="security",
                severity="critical",
                event_data=alert.to_audit_data(),
                ip_address=ip_address,
                user_id=user_id,
            )
            await self._add_alert(db, alert)

        # Return highest severity
        if alerts:
            return max(alerts, key=lambda a: list(ThreatLevel).index(a.threat_level))
        return None

    def _is_external_destination(self, destination: str) -> bool:
        """
        Check if a destination is external (not internal network)
        """
        try:
            # Extract host from URL if needed
            if "://" in destination:
                host = destination.split("://")[1].split("/")[0].split(":")[0]
            else:
                host = destination.split("/")[0].split(":")[0]

            # Try to parse as IP
            try:
                addr = ip_address(host)
                for network in self._internal_networks:
                    if addr in network:
                        return False
                return True
            except ValueError:
                # Not an IP, assume external domain
                if host in ("localhost", "127.0.0.1"):
                    return False
                return True

        except Exception:
            return True  # Assume external if can't parse

    async def check_recent_log_integrity(self, db: AsyncSession) -> Dict[str, Any]:
        """Verify the newest ``INTEGRITY_ROW_LIMIT`` audit rows; raise nothing.

        ``complete`` is False when older rows were left out. The weekly
        archival task still walks the whole chain.
        """
        start_id = await recent_window_start(db, INTEGRITY_ROW_LIMIT)
        result = await verify_audit_log_integrity(db, start_id)
        return {**result, "complete": start_id is None}

    async def report_log_tampering(
        self, db: AsyncSession, result: Dict[str, Any]
    ) -> None:
        """File the alert for a failed chain check, once while it stays open."""
        if result["verified"]:
            return
        alert = SecurityAlert(
            id=secrets.token_hex(16),
            alert_type=AlertType.LOG_TAMPERING,
            threat_level=ThreatLevel.CRITICAL,
            timestamp=datetime.now(timezone.utc),
            description="Audit log tampering detected!",
            details={
                "errors": result["errors"],
                "total_checked": result["total_checked"],
            },
            # The chain is one per installation, so a broken one is one
            # incident. The error list is refreshed on every check, so further
            # damage shows on the open alert.
            incident_key=_incident_key("audit_chain"),
        )
        if await self._add_alert(db, alert) == ALERT_STORED_REPEAT:
            return
        await log_audit_event(
            db=db,
            event_type="log_tampering_detected",
            event_category="security",
            severity="critical",
            event_data={
                "verified": False,
                "errors_found": len(result["errors"]),
                "details": result["errors"][:10],  # First 10 errors
            },
        )

    async def detect_privilege_escalation(
        self,
        db: AsyncSession,
        user_id: str,
        action: str,
        target_resource: str,
        ip_address: Optional[str] = None,
    ) -> Optional[SecurityAlert]:
        """
        Audit a refused privilege change; alert when a member keeps trying.

        One refusal is an officer finding the limit of their own access, and
        the refusal already protected it (owner decision 2026-12-22).

        Returns the alert, new or repeated, or None below the limits.
        """
        suspicious_actions = [
            "assign_admin_role",
            "modify_permissions",
            "delete_audit_logs",
            "access_all_users",
            "modify_security_settings",
            "bypass_authentication",
        ]

        if action not in suspicious_actions:
            return None

        # Every refusal is audited; the count below reads these rows, so it
        # holds across workers and restarts.
        await log_audit_event(
            db=db,
            event_type=PRIVILEGE_REFUSED_EVENT,
            event_category="security",
            severity="warning",
            event_data={"action": action, "target_resource": target_resource},
            ip_address=ip_address,
            user_id=user_id,
        )
        incident_key = _incident_key("privilege_escalation", user_id)
        targets = await self._recent_refusals(db, user_id, incident_key)
        if (
            len(set(targets)) < self.thresholds.distinct_refused_escalations
            and len(targets) < self.thresholds.refused_escalations
        ):
            return None

        alert = SecurityAlert(
            id=secrets.token_hex(16),
            alert_type=AlertType.PRIVILEGE_ESCALATION,
            threat_level=ThreatLevel.CRITICAL,
            timestamp=datetime.now(timezone.utc),
            description=(
                "One member keeps trying to grant or change access above their "
                "own. Every attempt was refused."
            ),
            source_ip=ip_address,
            user_id=user_id,
            details={
                "refused_attempts": len(targets),
                "refused_changes": sorted(set(targets)),
                "time_window": "24 hours",
            },
            incident_key=incident_key,
        )
        await self._add_alert(db, alert)
        return alert

    async def _recent_refusals(
        self, db: AsyncSession, user_id: str, incident_key: str
    ) -> List[str]:
        """What this member was refused in the last day.

        Refusals an officer has already dealt with, by resolving the alert
        they raised, are left out; otherwise the next single mistake would
        reopen it.
        """
        since = datetime.now(timezone.utc) - timedelta(days=1)
        resolved_at = (
            await db.execute(
                select(func.max(SecurityAlertRecord.resolved_at)).where(
                    SecurityAlertRecord.user_id == user_id,
                    SecurityAlertRecord.resolved.is_(True),
                    SecurityAlertRecord.details["incident_key"].as_string()
                    == incident_key,
                )
            )
        ).scalar_one_or_none()
        if resolved_at is not None:
            if resolved_at.tzinfo is None:
                resolved_at = resolved_at.replace(tzinfo=timezone.utc)
            since = max(since, resolved_at)
        rows = (
            await db.execute(
                select(AuditLog.event_data)
                .where(
                    AuditLog.user_id == user_id,
                    AuditLog.event_type == PRIVILEGE_REFUSED_EVENT,
                    AuditLog.timestamp > since,
                )
                .order_by(AuditLog.id.desc())
                .limit(MAX_REFUSALS_READ)
            )
        ).scalars()
        return [str((data or {}).get("target_resource")) for data in rows]

    async def get_security_status(
        self,
        db: AsyncSession,
        organization_id: str,
        integrity: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """
        Get current security status and metrics for one organization.

        A read: it reports a broken audit chain and raises no alert for it
        (SEC2-11). ``integrity`` is a chain check the caller has already run,
        so that one request never walks the chain twice.

        All DB-backed alert/audit counts are scoped to ``organization_id`` so an
        org admin never sees another tenant's incident volume or failed-login
        rate. (The in-memory process metrics below are platform-wide counters,
        not per-tenant data.)
        """
        now = datetime.now(timezone.utc)
        hour_ago = now - timedelta(hours=1)
        org_alert = SecurityAlertRecord.organization_id == organization_id

        # Count recent alerts from DB (org-scoped)
        recent_count_result = await db.execute(
            select(func.count(SecurityAlertRecord.id)).where(
                SecurityAlertRecord.timestamp > hour_ago, org_alert
            )
        )
        total_last_hour = recent_count_result.scalar() or 0

        # Alerts by severity from DB (org-scoped)
        severity_result = await db.execute(
            select(SecurityAlertRecord.threat_level, func.count())
            .where(SecurityAlertRecord.timestamp > hour_ago, org_alert)
            .group_by(SecurityAlertRecord.threat_level)
        )
        alerts_by_severity = {
            level.value if hasattr(level, "value") else level: count
            for level, count in severity_result.all()
        }

        # Alerts by type from DB (org-scoped)
        type_result = await db.execute(
            select(SecurityAlertRecord.alert_type, func.count())
            .where(SecurityAlertRecord.timestamp > hour_ago, org_alert)
            .group_by(SecurityAlertRecord.alert_type)
        )
        alerts_by_type = {
            atype.value if hasattr(atype, "value") else atype: count
            for atype, count in type_result.all()
        }

        # Unacknowledged count from DB (org-scoped)
        unack_result = await db.execute(
            select(func.count(SecurityAlertRecord.id)).where(
                SecurityAlertRecord.acknowledged.is_(False),
                org_alert,
            )
        )
        unacknowledged = unack_result.scalar() or 0

        integrity_result = integrity or await self.check_recent_log_integrity(db)

        # Failed-login stats from the audit log, scoped by the audit log's
        # organization_id column. Failed attempts against unknown usernames
        # have no user and no org — platform-level, same as before.
        failed_logins_result = await db.execute(
            select(func.count(AuditLog.id))
            .where(AuditLog.event_type == AUDIT_EVENT_LOGIN_FAILED)
            .where(AuditLog.timestamp > hour_ago)
            .where(AuditLog.organization_id == str(organization_id))
        )
        failed_logins_hour = failed_logins_result.scalar() or 0

        # NOTE: the in-memory trackers below are process-global counters, not
        # per-tenant. We expose only counts, never the external-endpoint URLs
        # (which are another tenant's data-exfil destinations).
        external_endpoints_count = len(self._external_endpoints)

        return {
            "status": (
                "healthy"
                if integrity_result["verified"] and total_last_hour == 0
                else "alert"
            ),
            "timestamp": now.isoformat(),
            "log_integrity": {
                "verified": integrity_result["verified"],
                "total_checked": integrity_result["total_checked"],
                "complete": integrity_result["complete"],
                "errors": len(integrity_result.get("errors", [])),
            },
            "alerts": {
                "total_last_hour": total_last_hour,
                "by_severity": alerts_by_severity,
                "by_type": alerts_by_type,
                "unacknowledged": unacknowledged,
            },
            "metrics": {
                "failed_logins_last_hour": failed_logins_hour,
                "active_rate_limit_violations": sum(
                    1
                    for calls in self._api_calls.values()
                    if len(calls) > self.thresholds.api_calls_per_minute
                ),
                "tracked_sessions": len(self._sign_ins),
                "external_endpoints_detected": external_endpoints_count,
            },
            "thresholds": {
                "failed_logins_per_hour": self.thresholds.failed_logins_per_hour,
                "api_calls_per_minute": self.thresholds.api_calls_per_minute,
                "large_data_export_mb": self.thresholds.large_data_export_mb,
            },
        }

    async def get_recent_alerts(
        self,
        organization_id: str,
        limit: int = 50,
        threat_level: Optional[ThreatLevel] = None,
        alert_type: Optional[AlertType] = None,
        db: Optional[AsyncSession] = None,
        state: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """
        Get recent security alerts for one organization from the database.

        Scoped to ``organization_id`` — an org only ever sees its own alerts;
        platform-level (org-less) alerts are not returned here. ``state`` is
        one of ``ALERT_STATES``: ``open`` is everything not yet resolved,
        ``unacknowledged`` is open and nobody has picked it up.
        """
        if db is not None:
            from app.models.security_alert import AlertType as DBAlertType
            from app.models.security_alert import ThreatLevel as DBThreatLevel

            query = (
                select(SecurityAlertRecord)
                .where(SecurityAlertRecord.organization_id == organization_id)
                .order_by(SecurityAlertRecord.timestamp.desc())
            )
            if threat_level:
                query = query.where(
                    SecurityAlertRecord.threat_level
                    == DBThreatLevel(threat_level.value)
                )
            if alert_type:
                query = query.where(
                    SecurityAlertRecord.alert_type == DBAlertType(alert_type.value)
                )
            if state == "open":
                query = query.where(SecurityAlertRecord.resolved.is_(False))
            elif state == "unacknowledged":
                query = query.where(
                    SecurityAlertRecord.resolved.is_(False),
                    SecurityAlertRecord.acknowledged.is_(False),
                )
            elif state == "acknowledged":
                query = query.where(
                    SecurityAlertRecord.resolved.is_(False),
                    SecurityAlertRecord.acknowledged.is_(True),
                )
            elif state == "resolved":
                query = query.where(SecurityAlertRecord.resolved.is_(True))
            query = query.limit(limit)

            result = await db.execute(query)
            records = result.scalars().all()

            return [_alert_record_to_dict(r) for r in records]

        # No db session: the in-memory alert list carries no organization_id, so
        # it cannot be safely tenant-scoped. Return nothing rather than risk
        # leaking another org's alerts. (Real callers always pass a db session.)
        return []

    async def count_alerts_by_state(
        self, db: AsyncSession, organization_id: str
    ) -> Dict[str, int]:
        """Open / unacknowledged / acknowledged / resolved totals for one org."""
        rows = (
            await db.execute(
                select(
                    SecurityAlertRecord.resolved,
                    SecurityAlertRecord.acknowledged,
                    func.count(SecurityAlertRecord.id),
                )
                .where(SecurityAlertRecord.organization_id == organization_id)
                .group_by(
                    SecurityAlertRecord.resolved, SecurityAlertRecord.acknowledged
                )
            )
        ).all()
        counts = {"open": 0, "unacknowledged": 0, "acknowledged": 0, "resolved": 0}
        for resolved, acknowledged, n in rows:
            if resolved:
                counts["resolved"] += n
                continue
            counts["open"] += n
            counts["acknowledged" if acknowledged else "unacknowledged"] += n
        return counts

    async def _get_org_alert(
        self, db: AsyncSession, alert_id: str, organization_id: str
    ) -> Optional[SecurityAlertRecord]:
        # Locked so two officers acting on the same alert at once cannot both
        # pass the "not yet resolved" check and overwrite each other's
        # attribution in the trail.
        result = await db.execute(
            select(SecurityAlertRecord)
            .where(
                SecurityAlertRecord.id == alert_id,
                SecurityAlertRecord.organization_id == organization_id,
            )
            .with_for_update()
        )
        security_alert_record: Optional[SecurityAlertRecord] = (
            result.scalar_one_or_none()
        )
        return security_alert_record

    async def acknowledge_alert(
        self,
        alert_id: str,
        organization_id: str,
        db: AsyncSession,
        username: Optional[str] = None,
    ) -> Optional[str]:
        """
        Acknowledge a security alert (persisted to DB).

        Scoped to ``organization_id`` so an admin can only acknowledge their own
        org's alerts — not suppress another tenant's incidents.

        Returns ``None`` when no such alert exists for the org,
        ``ALERT_ACTION_DONE`` when this call acknowledged it, and
        ``ALERT_ACTION_ALREADY`` when it was already acknowledged or resolved —
        the first acknowledger stays on the record rather than being
        overwritten by whoever clicked second.
        """
        record = await self._get_org_alert(db, alert_id, organization_id)
        if record is None:
            return None
        if record.acknowledged or record.resolved:
            return ALERT_ACTION_ALREADY
        record.acknowledged = True
        record.acknowledged_by = username
        record.acknowledged_at = datetime.now(timezone.utc)
        await db.flush()
        for alert in self.alerts:
            if alert.id == alert_id:
                alert.acknowledged = True
                break
        return ALERT_ACTION_DONE

    async def resolve_alert(
        self,
        alert_id: str,
        organization_id: str,
        db: AsyncSession,
        username: Optional[str] = None,
        note: Optional[str] = None,
    ) -> Optional[str]:
        """
        Mark a security alert as resolved (persisted to DB).

        Scoped to ``organization_id`` so an admin can only resolve their own
        org's alerts. Resolving an alert nobody acknowledged acknowledges it in
        the same step, so the record never reads "resolved, not acknowledged".
        Same return contract as ``acknowledge_alert``; a resolved alert is
        never re-resolved, so its resolution note cannot be silently replaced.
        """
        record = await self._get_org_alert(db, alert_id, organization_id)
        if record is None:
            return None
        if record.resolved:
            return ALERT_ACTION_ALREADY
        self._mark_resolved(record, username, note, datetime.now(timezone.utc))
        await db.flush()
        return ALERT_ACTION_DONE

    def _mark_resolved(
        self,
        record: SecurityAlertRecord,
        username: Optional[str],
        note: Optional[str],
        now: datetime,
    ) -> None:
        if not record.acknowledged:
            record.acknowledged = True
            record.acknowledged_by = username
            record.acknowledged_at = now
        record.resolved = True
        record.resolved_by = username
        record.resolved_at = now
        record.resolution_note = note or None
        for alert in self.alerts:
            if alert.id == record.id:
                alert.acknowledged = True
                alert.resolved = True
                break

    async def resolve_related_alerts(
        self,
        alert_id: str,
        organization_id: str,
        db: AsyncSession,
        username: Optional[str] = None,
        note: Optional[str] = None,
    ) -> List[str]:
        """Resolve the open alerts that share an alert's type, member and address.

        Returns the ids it resolved, without ``alert_id`` itself. An alert
        with neither a member nor an address (a broken audit chain) has no
        related alerts: "same nothing" is not the same incident.
        """
        origin = await self._get_org_alert(db, alert_id, organization_id)
        if origin is None or (origin.user_id is None and origin.source_ip is None):
            return []
        records = (
            (
                await db.execute(
                    select(SecurityAlertRecord)
                    .where(
                        SecurityAlertRecord.organization_id == organization_id,
                        SecurityAlertRecord.alert_type == origin.alert_type,
                        SecurityAlertRecord.user_id.is_not_distinct_from(
                            origin.user_id
                        ),
                        SecurityAlertRecord.source_ip.is_not_distinct_from(
                            origin.source_ip
                        ),
                        SecurityAlertRecord.resolved.is_(False),
                        SecurityAlertRecord.id != origin.id,
                    )
                    .order_by(SecurityAlertRecord.id)
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        )
        now = datetime.now(timezone.utc)
        for record in records:
            self._mark_resolved(record, username, note, now)
        await db.flush()
        return [record.id for record in records]

    async def count_related_open(
        self, db: AsyncSession, organization_id: str
    ) -> Dict[Tuple[str, Optional[str], Optional[str]], int]:
        """Open alerts per (type, member, address), for groups of two or more."""
        rows = (
            await db.execute(
                select(
                    SecurityAlertRecord.alert_type,
                    SecurityAlertRecord.user_id,
                    SecurityAlertRecord.source_ip,
                    func.count(SecurityAlertRecord.id),
                )
                .where(
                    SecurityAlertRecord.organization_id == organization_id,
                    SecurityAlertRecord.resolved.is_(False),
                    or_(
                        SecurityAlertRecord.user_id.is_not(None),
                        SecurityAlertRecord.source_ip.is_not(None),
                    ),
                )
                .group_by(
                    SecurityAlertRecord.alert_type,
                    SecurityAlertRecord.user_id,
                    SecurityAlertRecord.source_ip,
                )
                .having(func.count(SecurityAlertRecord.id) > 1)
            )
        ).all()
        return {
            (str(getattr(kind, "value", kind)), user_id, source_ip): count
            for kind, user_id, source_ip, count in rows
        }


def _iso(value: Optional[datetime]) -> Optional[str]:
    # The driver returns these columns naive; a bare isoformat() carries no
    # offset and the browser reads it as local time, so every alert showed at
    # the UTC wall-clock in the viewer's zone.
    return utc_isoformat(value)


def _alert_record_to_dict(r: SecurityAlertRecord) -> Dict[str, Any]:
    return {
        "id": r.id,
        "alert_type": (
            r.alert_type.value if hasattr(r.alert_type, "value") else r.alert_type
        ),
        "threat_level": (
            r.threat_level.value if hasattr(r.threat_level, "value") else r.threat_level
        ),
        "timestamp": _iso(r.timestamp),
        "description": r.description,
        "source_ip": r.source_ip,
        "user_id": r.user_id,
        "details": r.details or {},
        "acknowledged": bool(r.acknowledged),
        "acknowledged_by": r.acknowledged_by,
        "acknowledged_at": _iso(r.acknowledged_at),
        "resolved": bool(r.resolved),
        "resolved_by": r.resolved_by,
        "resolved_at": _iso(r.resolved_at),
        "resolution_note": r.resolution_note,
    }


# Global instance
security_monitor = SecurityMonitoringService()


async def report_privilege_escalation_attempt(
    db: AsyncSession,
    user_id: str,
    target_resource: str,
    ip_address: Optional[str] = None,
) -> None:
    """Record a BLOCKED privilege-escalation attempt (best-effort).

    Called from the role/permission-grant ceiling checks when a caller is denied
    for trying to grant permissions beyond their own authority. Audits it, files
    a CRITICAL alert if the member keeps trying, and commits so the record
    survives the 403 the caller is about to raise — the writes only flush, and
    the raise would otherwise roll the session back. Never propagates: security monitoring must not break the
    request it observes.
    """
    try:
        await security_monitor.detect_privilege_escalation(
            db,
            user_id=user_id,
            action="modify_permissions",
            target_resource=target_resource,
            ip_address=ip_address,
        )
        await db.commit()
    except Exception as exc:
        logger.warning("Privilege-escalation reporting failed: {}", exc)
