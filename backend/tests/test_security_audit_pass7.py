"""Security audit pass 7 -- unit checks (no database).

- GeoIP: a country's blocked status is decided from the blocked list in force
  at check time, not frozen into the per-address lookup cache.
- Audit integrity endpoint: a zero id bound is refused rather than read as
  "no bound" by one check and "a bound" by another.
- Error-log ingest: ``event_id`` is capped at the column's 36 characters.
"""

import inspect
from types import SimpleNamespace

import pytest
from annotated_types import Ge
from pydantic import ValidationError

from app.api.v1.endpoints.error_logs import ErrorLogCreate
from app.api.v1.endpoints.security_monitoring import verify_audit_integrity
from app.core.geoip import GeoIPService
from app.models.error_log import ErrorLog

pytestmark = pytest.mark.unit


class _Reader:
    def __init__(self) -> None:
        self.calls = 0

    def country(self, ip):
        self.calls += 1
        return SimpleNamespace(country=SimpleNamespace(iso_code="RU", name="Russia"))


def _service(blocked):
    svc = GeoIPService(geoip_db_path=None, blocked_countries=set(blocked))
    svc.geoip_reader = _Reader()
    return svc


class TestGeoIPBlockedStatusIsNotCached:
    def test_unblocking_a_country_lets_an_already_seen_address_in(self):
        svc = _service({"RU"})
        assert svc.is_ip_blocked("5.45.207.1") == (True, "blocked_country:RU")
        svc.remove_blocked_country("RU")
        assert svc.is_ip_blocked("5.45.207.1") == (False, "allowed")
        assert svc.lookup_ip("5.45.207.1")["is_blocked"] is False

    def test_blocking_a_country_stops_an_already_seen_address(self):
        svc = _service(set())
        assert svc.is_ip_blocked("5.45.207.2") == (False, "allowed")
        svc.add_blocked_country("RU")
        assert svc.is_ip_blocked("5.45.207.2") == (True, "blocked_country:RU")
        assert svc.lookup_ip("5.45.207.2")["is_blocked"] is True

    def test_country_lookup_is_still_cached(self):
        svc = _service({"RU"})
        svc.is_ip_blocked("5.45.207.3")
        svc.remove_blocked_country("RU")
        svc.is_ip_blocked("5.45.207.3")
        assert svc.geoip_reader.calls == 1

    def test_a_caller_mutating_a_result_does_not_change_the_cache(self):
        svc = _service(set())
        svc.lookup_ip("5.45.207.4")["is_blocked"] = True
        assert svc.is_ip_blocked("5.45.207.4") == (False, "allowed")


class TestIntegrityEndpointRefusesZeroBounds:
    @pytest.mark.parametrize("name", ["start_id", "end_id"])
    def test_bound_must_be_at_least_one(self, name):
        query = inspect.signature(verify_audit_integrity).parameters[name].default
        bounds = [m.ge for m in query.metadata if isinstance(m, Ge)]
        assert bounds == [1]


class TestErrorLogEventIdFitsItsColumn:
    def test_schema_cap_equals_column_length(self):
        column_length = ErrorLog.__table__.c.event_id.type.length
        assert column_length == 36
        ErrorLogCreate(error_message="x", event_id="e" * column_length)
        with pytest.raises(ValidationError):
            ErrorLogCreate(error_message="x", event_id="e" * (column_length + 1))
