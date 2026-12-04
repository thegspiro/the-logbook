"""
The inventory CSV import refuses a row whose quantity or purchase price is
negative.

`InventoryItemResponse` requires both to be 0 or more. An import that wrote a
negative value saved the row, and from then on every item list that included it
failed validation with a 500, which took down the department's Items page
(workflow review W43-1).
"""

import pytest

from app.api.v1.endpoints.inventory import _coerce_csv_row

pytestmark = [pytest.mark.unit]


def _row(**values: str) -> dict:
    return {"name": "Trauma Shears", **values}


class TestNegativeValuesAreRefused:
    def test_negative_quantity_skips_the_row(self):
        item_data, _category, errors, fatal = _coerce_csv_row(
            _row(quantity="-3"), row_num=6
        )

        assert fatal is True
        assert "quantity" not in item_data
        assert errors == [{"row": 6, "error": "Quantity cannot be negative: '-3'"}]

    def test_negative_purchase_price_skips_the_row(self):
        _item, _category, errors, fatal = _coerce_csv_row(
            _row(purchase_price="-$12.50"), row_num=4
        )

        assert fatal is True
        assert errors == [
            {"row": 4, "error": "Purchase price cannot be negative: '-$12.50'"}
        ]


class TestValidValuesStillImport:
    def test_zero_and_positive_quantities_are_kept(self):
        zero, _c, zero_errors, zero_fatal = _coerce_csv_row(
            _row(quantity="0"), row_num=2
        )
        five, _c, five_errors, five_fatal = _coerce_csv_row(
            _row(quantity="5"), row_num=3
        )

        assert (zero["quantity"], zero_errors, zero_fatal) == (0, [], False)
        assert (five["quantity"], five_errors, five_fatal) == (5, [], False)

    def test_a_formatted_price_is_parsed(self):
        item_data, _c, errors, fatal = _coerce_csv_row(
            _row(purchase_price="$1,249.99"), row_num=2
        )

        assert (item_data["purchase_price"], errors, fatal) == (1249.99, [], False)

    def test_unparseable_quantity_is_reported_but_not_fatal(self):
        # Unchanged behaviour: the row imports with the default quantity and
        # the reader is told which value was ignored.
        item_data, _c, errors, fatal = _coerce_csv_row(_row(quantity="lots"), row_num=7)

        assert fatal is False
        assert "quantity" not in item_data
        assert errors == [{"row": 7, "error": "Invalid quantity value: 'lots'"}]


class TestValuesPastTheColumnAreRefused:
    """App review B3 pass 8, INV2-33: the dry run copied free text with no
    length or range check, so it passed a row the real import then refused
    with the database's own error. The bound is now checked while the row is
    read, which both paths share."""

    def test_a_name_longer_than_its_column(self):
        _item, _category, errors, fatal = _coerce_csv_row(
            {"name": "x" * 256}, row_num=3
        )

        assert fatal is True
        assert errors == [{"row": 3, "error": "Name is longer than 255 characters"}]

    def test_a_short_column_uses_its_own_limit(self):
        _item, _category, errors, fatal = _coerce_csv_row(
            _row(size="x" * 51), row_num=4
        )

        assert fatal is True
        assert errors == [{"row": 4, "error": "Size is longer than 50 characters"}]

    def test_a_value_at_the_limit_is_kept(self):
        item, _category, errors, fatal = _coerce_csv_row(
            {"name": "x" * 255, "size": "y" * 50}, row_num=2
        )

        assert (fatal, errors) == (False, [])
        assert len(item["name"]) == 255

    def test_notes_past_what_the_column_stores(self):
        _item, _category, errors, fatal = _coerce_csv_row(
            _row(notes="x" * 65536), row_num=5
        )

        assert fatal is True
        assert errors == [{"row": 5, "error": "Notes is too long to store"}]

    def test_a_quantity_past_the_column_range(self):
        _item, _category, errors, fatal = _coerce_csv_row(
            _row(quantity="3000000000"), row_num=6
        )

        assert fatal is True
        assert errors == [{"row": 6, "error": "Quantity is too large: '3000000000'"}]

    def test_a_price_past_the_column_range(self):
        _item, _category, errors, fatal = _coerce_csv_row(
            _row(purchase_price="$100,000,000.00"), row_num=7
        )

        assert fatal is True
        assert errors == [
            {"row": 7, "error": "Purchase price is too large: '$100,000,000.00'"}
        ]
