"""The counter's lists refer to each other by name, so the names must agree."""

import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE / "demo"))

import seed_inventory  # noqa: E402
import seed_quartermaster as seed  # noqa: E402

#: Tracked gear is stored one record each, as "Turnout Coat 1", "Turnout Coat 2".
TRACKED = {
    f"{row[0]} {number}"
    for row in seed_inventory.TRACKED
    for number in range(1, row[6] + 1)
} | {"Portable Radio 14"}
TRACKED |= {f"Flashlight {n}" for n in range(1, 9)}
TRACKED |= {f"Loaner Radio {n}" for n in range(1, 5)}
SIZED = {
    f"{product} — {size.upper()}"
    for product, _category, _price, sizes in seed.SIZED
    for size in sizes
}
COUNTED = SIZED | {row[0] for row in seed.COUNTED}
PEOPLE = {row[2] for row in (*seed_inventory.MEMBERS, *seed.NEWCOMERS)}


def test_it_starts_on_its_own():
    # This file imports seed_inventory first, which would hide an import that
    # only works once that module has set the path.
    run = subprocess.run(
        [sys.executable, str(HERE / "demo" / "seed_quartermaster.py"), "--help"],
        capture_output=True,
        text=True,
    )
    assert run.returncode == 0, run.stderr


def test_nobody_shares_a_username():
    names = [row[2] for row in (*seed_inventory.MEMBERS, *seed.NEWCOMERS)]

    assert len(names) == len(set(names))


def test_every_product_has_its_category():
    known = {name for name, _kind in seed.CATEGORIES}

    assert {row[1] for row in (*seed.SIZED, *seed.COUNTED)} <= known


def test_gear_in_members_hands_exists_and_so_do_the_members():
    tracked = [(row[0], row[1]) for row in (*seed.HELD, *seed.LOANS)]
    counted = [(row[0], row[1]) for row in seed.ISSUED]

    assert {item for item, _member in tracked} <= TRACKED
    assert {item for item, _member in counted} <= COUNTED
    assert {member for _item, member in tracked + counted} <= PEOPLE


def test_a_tracked_item_is_in_one_pair_of_hands():
    out = [row[0] for row in (*seed.HELD, *seed.LOANS)]

    assert len(out) == len(set(out))


def test_everybody_the_other_lists_name_is_a_member():
    named = {row[0] for row in (*seed.REQUESTS, *seed.STORE_ORDERS)} | set(seed.SIZES)

    assert named <= PEOPLE


def test_the_kit_holds_only_stock_that_exists():
    assert {row[0] for row in seed.KIT} <= COUNTED
    assert seed.KIT_EXTRA not in COUNTED


def test_morgan_has_no_sizes_yet():
    """Episode 4 types them in on camera."""
    assert "mellis" not in seed.SIZES


def test_the_emails_link_to_nobody_elses_machine():
    mail = (HERE / "lib" / "quartermaster-mail.json").read_text(encoding="utf-8")

    assert set(json.loads(mail)) == {"overdueLoan", "propertyReturn"}
    assert "localhost" not in mail
    assert "127.0.0.1" not in mail
