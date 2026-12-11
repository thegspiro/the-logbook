"""Fundraising: an address for each campaign on the public website

Adds ``fundraising_campaigns.public_slug``, the last part of a campaign's
page address (``/support/<public_slug>``), unique within a department.

Existing rows are settled here, before the constraint (pitfall #35). Every
campaign without an address is given one cut from its name, oldest first, so
the oldest of two campaigns with the same name keeps the plain address and
the later one takes "-2". Deleted campaigns (``active = 0``) are given one
too: the address stays theirs, so it can never come to show another campaign.
Nothing else on a row changes, and whether a campaign is on the website is
decided as before.

``_slug`` is inlined and frozen: a migration must keep cutting addresses the
way it did the day it ran, whatever the application's own helper becomes.

Each step runs only where it is still needed, and a database without the
table is skipped (pitfall #26): ``create_all`` builds the column and the
constraint from the model, and a campaign made there gets its address when
it is made.

Downgrade drops the constraint and the column, and with them every address.
Running the upgrade again cuts them afresh from the campaigns' current names,
so an address can differ afterwards for a campaign renamed since it was made.

Revision ID: 45cdfe858df7
Revises: d80173a8e14e
Create Date: 2026-12-09 19:00:00.000000

"""

import re
import unicodedata
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "45cdfe858df7"
down_revision: Union[str, None] = "d80173a8e14e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Module constants, so the migration test can run it on a prefixed scratch
# table in the real database.
CAMPAIGNS = "fundraising_campaigns"
COLUMN = "public_slug"
CONSTRAINT = "uq_fundraising_campaigns_org_public_slug"
LENGTH = 100
#: Room left at the end for the "-12" that keeps an address unique.
_BASE_LENGTH = LENGTH - 8


def _slug(name: str) -> str:
    ascii_name = (
        unicodedata.normalize("NFKD", name or "")
        .encode("ascii", "ignore")
        .decode("ascii")
    )
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")
    return slug[:_BASE_LENGTH].strip("-") or "campaign"


def _has_table() -> bool:
    return sa.inspect(op.get_bind()).has_table(CAMPAIGNS)


def _has_column() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(CAMPAIGNS)
    return COLUMN in {column["name"] for column in columns}


def _has_constraint() -> bool:
    inspector = sa.inspect(op.get_bind())
    names = {item["name"] for item in inspector.get_unique_constraints(CAMPAIGNS)}
    names |= {item["name"] for item in inspector.get_indexes(CAMPAIGNS)}
    return CONSTRAINT in names


def _settle_existing_rows() -> None:
    bind = op.get_bind()
    campaigns = sa.table(
        CAMPAIGNS,
        sa.column("id", sa.String),
        sa.column("organization_id", sa.String),
        sa.column("name", sa.String),
        sa.column("created_at", sa.DateTime),
        sa.column(COLUMN, sa.String),
    )
    taken: dict[str, set[str]] = {}
    for organization_id, slug in bind.execute(
        sa.select(campaigns.c.organization_id, campaigns.c[COLUMN]).where(
            campaigns.c[COLUMN].is_not(None)
        )
    ):
        taken.setdefault(organization_id, set()).add(slug)
    waiting = bind.execute(
        sa.select(campaigns.c.id, campaigns.c.organization_id, campaigns.c.name)
        .where(campaigns.c[COLUMN].is_(None))
        .order_by(campaigns.c.created_at, campaigns.c.id)
    ).all()
    for campaign_id, organization_id, name in waiting:
        used = taken.setdefault(organization_id, set())
        base = _slug(name)
        slug, number = base, 1
        while slug in used:
            number += 1
            slug = f"{base}-{number}"
        used.add(slug)
        bind.execute(
            sa.update(campaigns)
            .where(campaigns.c.id == campaign_id)
            .values({COLUMN: slug})
        )


def upgrade() -> None:
    if not _has_table():
        return
    if not _has_column():
        op.add_column(CAMPAIGNS, sa.Column(COLUMN, sa.String(LENGTH), nullable=True))
    _settle_existing_rows()
    if not _has_constraint():
        op.create_unique_constraint(CONSTRAINT, CAMPAIGNS, ["organization_id", COLUMN])


def downgrade() -> None:
    if not _has_table():
        return
    if _has_constraint():
        op.drop_constraint(CONSTRAINT, CAMPAIGNS, type_="unique")
    if _has_column():
        op.drop_column(CAMPAIGNS, COLUMN)
