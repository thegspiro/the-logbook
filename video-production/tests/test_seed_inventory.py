"""The storeroom's lists refer to each other by name, so the names must agree."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "demo"))

import seed_inventory as seed  # noqa: E402

AREA_NAMES = [name for name, *_ in seed.AREAS]


def test_every_area_stands_in_a_room_and_after_its_parent():
    for index, (name, _kind, room, parent) in enumerate(seed.AREAS):
        assert room in seed.ROOMS, name
        if parent is not None:
            assert parent in AREA_NAMES[:index], name


def test_every_item_is_kept_in_an_area_that_exists():
    kept_in = {row[2] for row in (*seed.TRACKED, *seed.COUNTED, *seed.MEDICAL)}

    assert kept_in <= set(AREA_NAMES)


def test_every_supply_has_its_category():
    assert {row[1] for row in seed.MEDICAL} == set(seed.MEDICAL_CATEGORIES)


def test_a_truck_carries_only_lots_the_storeroom_received():
    lots = {row[0]: {lot[0] for lot in row[6]} for row in seed.MEDICAL}
    carried = [
        line for _name, _bag, lines in seed.CHECKLISTS.values() for line in lines
    ]

    assert set(seed.CHECKLISTS) == {row[0] for row in seed.RIGS}
    for words, supply, _quantity, lot in carried:
        if supply is None:
            assert lot is None, words
        else:
            assert lot in lots[supply], words


def test_one_lot_is_already_out_of_date():
    """Episode 12 ends on it, so the storeroom has to hold exactly one."""
    expired = [lot[0] for row in seed.MEDICAL for lot in row[6] if lot[1] < 0]

    assert expired == ["TD-1010"]


def test_missing_database_settings_stop_it_before_anything_is_created(monkeypatch):
    """The API writes come first, and a second run would trip over them."""
    for name in ("DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(sys, "argv", ["seed_inventory.py", "--stage", "people"])
    signed_in = []
    monkeypatch.setattr(seed, "Seeder", lambda url: signed_in.append(url))

    with pytest.raises(SystemExit, match="DB_HOST, DB_USER, DB_PASSWORD, DB_NAME"):
        seed.main()

    assert signed_in == []
