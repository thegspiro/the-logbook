"""Which two-letter codes name a country."""

from functools import lru_cache
from importlib import resources

# Kosovo has no ISO 3166-1 code; the GeoIP database reports it as this
# user-assigned one.
_ALSO_REPORTED = frozenset({"XK"})


@lru_cache(maxsize=1)
def country_codes() -> frozenset[str]:
    """ISO 3166-1 alpha-2 codes, from the table the tz database ships."""
    table = (resources.files("tzdata") / "zoneinfo" / "iso3166.tab").read_text(
        encoding="utf-8"
    )
    listed = {
        line.split("\t", 1)[0]
        for line in table.splitlines()
        if line and not line.startswith("#")
    }
    return frozenset(listed) | _ALSO_REPORTED
