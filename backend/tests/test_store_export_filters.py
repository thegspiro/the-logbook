"""
The store's Export CSV holds the orders its list is showing.

The two endpoints take their filters separately, and the export has twice been
left without one the list had: the file then held orders the screen did not.
"""

import inspect

import pytest

from app.api.v1.endpoints.storefront import export_orders, list_orders

pytestmark = pytest.mark.unit


def test_the_export_takes_every_filter_of_the_list():
    paging = {"page", "page_size"}
    wanted = set(inspect.signature(list_orders).parameters) - paging
    assert set(inspect.signature(export_orders).parameters) == wanted
