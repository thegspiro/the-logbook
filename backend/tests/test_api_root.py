"""The addresses ``GET /api/v1/`` lists are ones the API answers."""

import re
from collections.abc import Iterator

from fastapi.routing import APIRoute

from app.api.v1.api import api_root, api_router


def _paths(routes, prefix: str = "/api/v1") -> Iterator[str]:
    for route in routes:
        if type(route).__name__ == "_IncludedRouter":
            included = route.include_context.prefix or ""
            yield from _paths(route.original_router.routes, prefix + included)
        elif isinstance(route, APIRoute):
            yield prefix + route.path


async def test_every_listed_address_exists():
    paths = set(_paths(api_router.routes))
    listed = {
        address
        for address in (await api_root())["endpoints"].values()
        if address.startswith("/api/v1")
    }

    assert listed
    assert {
        address
        for address in listed
        if not any(re.match(f"{re.escape(address)}(/|$)", path) for path in paths)
    } == set()
