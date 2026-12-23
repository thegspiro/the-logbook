#!/usr/bin/env python3
"""
Verify every database ENUM column against the models.

The expected values come from the models themselves, so the check cannot fall
behind them. Nothing in the database is changed.

Usage (from backend/):
    python scripts/verify_all_enums.py

Exit codes:
    0 - Every ENUM column that exists matches its model
    1 - At least one differs
"""

import re
import sys
from pathlib import Path

# Add parent directory to path to import app modules
sys.path.insert(0, str(Path(__file__).parent.parent))

from sqlalchemy import Enum, create_engine, text

import app.models  # noqa: F401  (registers every table on Base.metadata)
from app.core.config import settings
from app.core.database import Base


def expected_enum_values() -> dict[tuple[str, str], list[str]]:
    """Every (table, column) the models declare as an ENUM, with its values."""
    return {
        (table.name, column.name): list(column.type.enums)
        for table in Base.metadata.sorted_tables
        for column in table.columns
        if isinstance(column.type, Enum)
    }


def verify_enum_values() -> int:
    """Compare each model ENUM with the database; return the exit code."""
    engine = create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        column_types = {(row[0], row[1]): row[2] for row in conn.execute(text("""
                    SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE
                    FROM INFORMATION_SCHEMA.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                """))}
    engine.dispose()

    print("Verifying database ENUM values...")
    print("=" * 80)

    matched = 0
    mismatched = 0
    for (table_name, column_name), expected in expected_enum_values().items():
        column_type = column_types.get((table_name, column_name))
        if column_type is None:
            print(f"⚠️  {table_name}.{column_name} does not exist in the database")
            continue
        if not column_type.startswith("enum("):
            print(f"⚠️  {table_name}.{column_name} is not an ENUM: {column_type}")
            continue

        actual = re.findall(r"'([^']*)'", column_type)
        if set(actual) == set(expected):
            matched += 1
            continue
        mismatched += 1
        print(f"❌ {table_name}.{column_name}")
        print(f"   Expected: {expected}")
        print(f"   Actual:   {actual}")

    print("=" * 80)

    if mismatched:
        print(
            f"❌ {mismatched} ENUM column(s) differ from the models. Run "
            "'alembic upgrade head'; if the difference remains, it needs a "
            "migration. Do not rebuild the database: that deletes its data."
        )
        return 1
    print(f"✅ All ENUM values match the models ({matched} columns)")
    return 0


if __name__ == "__main__":
    sys.exit(verify_enum_values())
