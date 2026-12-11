"""The qualifications a department defines for itself.

The built-in vocabulary (``QUALIFICATIONS``) is the system's. This is the
department's addition to it: a speciality it trains for and staffs a seat of
its own with. A definition is a name and nothing else -- which seats it
clears is said on the seat, in Position Names, and only a seat the department
created can list it.
"""

import re
from typing import Any, Dict, List, Optional

from sqlalchemy import delete as sa_delete
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import list_within_detail_limit
from app.models.qualification import MemberQualification, OrganizationQualification
from app.models.scheduling_module_config import SchedulingModuleConfig
from app.models.user import User
from app.services.qualification_service import (
    DEPARTMENT_CODE_PREFIX,
    MAX_QUALIFICATION_CODE_LENGTH,
    QUALIFICATIONS,
)
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

#: The most definitions one department may hold. A ceiling on a list every
#: profile and settings screen loads whole, far above any real department's.
MAX_DEPARTMENT_QUALIFICATIONS = 100


class QualificationInUse(ValueError):
    """Deleting a qualification a member holds or a seat lists."""


def _name_key(label: str) -> str:
    """How two names are compared: case and spacing do not make a new one."""
    return " ".join(label.split()).casefold()


def _code_for(label: str, taken: set[str]) -> str:
    """A code for a new qualification named ``label``.

    The name in lower case with everything but letters and digits collapsed
    to underscores, behind the department prefix. A name with no letter or
    digit of that kind (one written entirely in another script) still gets a
    usable code. A number is appended while the code is taken, which happens
    when two names differ only in punctuation.
    """
    slug = re.sub(r"[^a-z0-9]+", "_", label.casefold()).strip("_") or "qualification"
    # Room for the prefix and a numeric suffix within the column.
    slug = slug[: MAX_QUALIFICATION_CODE_LENGTH - len(DEPARTMENT_CODE_PREFIX) - 4]
    slug = slug.strip("_")
    code = f"{DEPARTMENT_CODE_PREFIX}{slug}"
    suffix = 2
    while code in taken:
        code = f"{DEPARTMENT_CODE_PREFIX}{slug}_{suffix}"
        suffix += 1
    return code


class DepartmentQualificationService:
    """Reads and writes one department's own qualifications."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _rows(self, organization_id: str) -> List[OrganizationQualification]:
        result = await self.db.execute(
            select(OrganizationQualification)
            .where(OrganizationQualification.organization_id == organization_id)
            .order_by(OrganizationQualification.label, OrganizationQualification.code)
        )
        return list(result.scalars().all())

    async def _get(
        self, organization_id: str, qualification_id: str, for_update: bool = False
    ) -> Optional[OrganizationQualification]:
        query = select(OrganizationQualification).where(
            OrganizationQualification.id == str(qualification_id),
            OrganizationQualification.organization_id == organization_id,
        )
        if for_update:
            query = query.with_for_update()
        row: Optional[OrganizationQualification] = (
            await self.db.execute(query)
        ).scalar_one_or_none()
        return row

    async def _seats_listing(
        self, organization_id: str, lock: bool = False
    ) -> Dict[str, List[str]]:
        """code -> names of the department's seats that list it."""
        query = select(SchedulingModuleConfig.custom_positions).where(
            SchedulingModuleConfig.organization_id == organization_id
        )
        if lock:
            query = query.with_for_update(read=True)
        stored = (await self.db.execute(query)).scalar_one_or_none()
        listing: Dict[str, List[str]] = {}
        for entry in stored if isinstance(stored, list) else []:
            if not isinstance(entry, dict):
                continue
            name = str(entry.get("label") or entry.get("value") or "").strip()
            codes = entry.get("qualifications")
            if not name or not isinstance(codes, list):
                continue
            for code in codes:
                if isinstance(code, str):
                    listing.setdefault(code.strip(), []).append(name)
        return listing

    async def _holder_counts(
        self, organization_id: str, lock: bool = False, code: Optional[str] = None
    ) -> Dict[str, int]:
        """code -> how many members have it on record, lapsed grants included.

        Members whose account is deleted are not counted. An anonymized
        member keeps their grant rows, and no screen can remove one from a
        deleted account, so counting them would leave a definition nobody can
        ever delete; ``delete`` removes those rows with the definition.

        ``code`` narrows it to one qualification. ``delete`` asks that way so
        its locking read holds only the rows of the definition going: locking
        every department code's rows let two deletes of different definitions
        each hold what the other's row removal then waited on.
        """
        which = (
            MemberQualification.qualification_code == code
            if code is not None
            # The prefix carries an underscore, a LIKE wildcard unescaped.
            else MemberQualification.qualification_code.like(
                like_pattern(DEPARTMENT_CODE_PREFIX, prefix=True),
                escape=LIKE_ESCAPE_CHAR,
            )
        )
        query = (
            select(MemberQualification.qualification_code)
            .join(User, User.id == MemberQualification.user_id)
            .where(
                MemberQualification.organization_id == organization_id,
                which,
                User.deleted_at.is_(None),
            )
        )
        if lock:
            # A locking read answers from what is committed now, not from this
            # transaction's snapshot, and so sees a grant that landed after
            # the request began.
            query = query.with_for_update(read=True, of=MemberQualification)
        counts: Dict[str, int] = {}
        for (code,) in (await self.db.execute(query)).all():
            counts[str(code)] = counts.get(str(code), 0) + 1
        return counts

    async def list_definitions(self, organization_id: str) -> List[Dict[str, Any]]:
        """Every qualification the department defined, with who uses it.

        ``holders`` and ``seats`` are what stands between a definition and
        its deletion, so the screen that offers the delete can say so first.
        """
        organization_id = str(organization_id)
        rows = await self._rows(organization_id)
        if not rows:
            return []
        holders = await self._holder_counts(organization_id)
        seats = await self._seats_listing(organization_id)
        return [
            {
                "id": str(row.id),
                "code": row.code,
                "label": row.label,
                "description": row.description,
                "holders": holders.get(row.code, 0),
                "seats": sorted(seats.get(row.code, [])),
            }
            for row in rows
        ]

    def _refuse_taken_name(
        self,
        label: str,
        rows: List[OrganizationQualification],
        ignore_id: Optional[str] = None,
    ) -> None:
        key = _name_key(label)
        if any(
            _name_key(str(entry["label"])) == key for entry in QUALIFICATIONS.values()
        ):
            raise ValueError(
                f"'{label}' is already one of the built-in qualifications."
            )
        if any(
            _name_key(row.label) == key and str(row.id) != str(ignore_id)
            for row in rows
        ):
            raise ValueError(
                f"This department already has a qualification named '{label}'."
            )

    async def create(
        self,
        organization_id: str,
        label: str,
        description: Optional[str],
        created_by: Optional[str],
    ) -> OrganizationQualification:
        organization_id = str(organization_id)
        rows = await self._rows(organization_id)
        if len(rows) >= MAX_DEPARTMENT_QUALIFICATIONS:
            raise ValueError(
                "A department can define at most "
                f"{MAX_DEPARTMENT_QUALIFICATIONS} qualifications."
            )
        self._refuse_taken_name(label, rows)
        row = OrganizationQualification(
            organization_id=organization_id,
            code=_code_for(label, {r.code for r in rows}),
            label=label,
            description=description,
            created_by=str(created_by) if created_by else None,
        )
        try:
            async with self.db.begin_nested():
                self.db.add(row)
                await self.db.flush()
        except IntegrityError:
            # Two people added the same name at once; the unique index on
            # (organization, code) let one through.
            raise ValueError(
                f"This department already has a qualification named '{label}'."
            ) from None
        return row

    async def update(
        self,
        organization_id: str,
        qualification_id: str,
        label: Optional[str],
        description: Optional[str],
    ) -> Optional[OrganizationQualification]:
        """Rename or re-describe. The code stays, so no holder or seat moves.

        ``label`` None leaves the name as the locked row has it, whatever the
        caller last saw.
        """
        organization_id = str(organization_id)
        row = await self._get(organization_id, qualification_id, for_update=True)
        if row is None:
            return None
        if label is not None:
            self._refuse_taken_name(
                label, await self._rows(organization_id), ignore_id=str(row.id)
            )
            row.label = label
        row.description = description
        await self.db.flush()
        return row

    async def delete(
        self, organization_id: str, qualification_id: str
    ) -> Optional[OrganizationQualification]:
        """Delete a definition nobody holds and no seat lists.

        Refused otherwise: deleting it would leave members holding a card
        with no name and a seat requiring one nobody can be granted, and
        neither is something a delete button should do quietly.

        The definition is locked first and the two checks are locking reads.
        A grant or a settings save that is storing this code holds a shared
        lock on the definition until it commits, so this waits for it and
        then counts what it wrote.
        """
        organization_id = str(organization_id)
        row = await self._get(organization_id, qualification_id, for_update=True)
        if row is None:
            return None
        holders = (
            await self._holder_counts(organization_id, lock=True, code=row.code)
        ).get(row.code, 0)
        seats = sorted(
            (await self._seats_listing(organization_id, lock=True)).get(row.code, [])
        )
        if holders or seats:
            held = (
                f"{holders} member{'s' if holders != 1 else ''} "
                f"{'have' if holders != 1 else 'has'} it on record"
                if holders
                else ""
            )
            if not seats:
                raise QualificationInUse(
                    f"'{row.label}' cannot be deleted while {held}. "
                    "Remove it from them first."
                )
            # A department names as many seats as it likes, so the list is
            # cut to what the refusal can carry rather than joined whole.
            raise QualificationInUse(
                list_within_detail_limit(
                    f"'{row.label}' cannot be deleted while "
                    f"{held + ' and ' if held else ''}the ",
                    seats,
                    f" seat{'s' if len(seats) != 1 else ''} "
                    f"list{'s' if len(seats) == 1 else ''} it. "
                    "Remove it from them first.",
                )
            )
        # What is left can only belong to deleted accounts, which the count
        # above leaves out. Removed with the definition so no row keeps a
        # code nobody defined.
        await self.db.execute(
            sa_delete(MemberQualification).where(
                MemberQualification.organization_id == organization_id,
                MemberQualification.qualification_code == row.code,
            )
        )
        await self.db.delete(row)
        await self.db.flush()
        return row
