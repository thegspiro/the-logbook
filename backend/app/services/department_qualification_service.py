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
from sqlalchemy import update as sa_update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import list_within_detail_limit
from app.models.qualification import MemberQualification, OrganizationQualification
from app.models.scheduling_module_config import SchedulingModuleConfig
from app.models.training import TrainingCourse, TrainingRecord
from app.models.user import User
from app.services.qualification_service import (
    DEPARTMENT_CODE_PREFIX,
    MAX_QUALIFICATION_CODE_LENGTH,
    QUALIFICATIONS,
    is_department_code,
)
from app.utils.positions import custom_seat_labels, position_label
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

#: The most definitions one department may hold. A ceiling on a list every
#: profile and settings screen loads whole, far above any real department's.
MAX_DEPARTMENT_QUALIFICATIONS = 100


class QualificationInUse(ValueError):
    """Deleting a qualification a member holds, a seat lists or a course
    certifies."""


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

    async def _rows(
        self, organization_id: str, current: bool = False
    ) -> List[OrganizationQualification]:
        """The department's definitions. ``current`` reads what is committed
        now rather than this transaction's snapshot."""
        query = (
            select(OrganizationQualification)
            .where(OrganizationQualification.organization_id == organization_id)
            .order_by(OrganizationQualification.label, OrganizationQualification.code)
        )
        if current:
            query = query.with_for_update(read=True)
        result = await self.db.execute(query)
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

    async def _trainer_card_seats(
        self, organization_id: str, code: str, lock: bool = False
    ) -> List[str]:
        """Names of the seats whose trainer card is ``code``."""
        query = select(
            SchedulingModuleConfig.trainer_qualifications,
            SchedulingModuleConfig.custom_positions,
        ).where(SchedulingModuleConfig.organization_id == organization_id)
        if lock:
            query = query.with_for_update(read=True)
        row = (await self.db.execute(query)).first()
        if row is None or not isinstance(row[0], dict):
            return []
        labels = custom_seat_labels(row[1])
        return sorted(
            position_label(seat, labels)
            for seat, card in row[0].items()
            if card == code and isinstance(seat, str)
        )

    async def _holder_counts(
        self, organization_id: str, lock: bool = False, code: Optional[str] = None
    ) -> Dict[str, int]:
        """code -> how many members have it on record, lapsed grants included.

        Members whose account is deleted are not counted. An anonymized
        member keeps their grant rows, and no screen can remove one from a
        deleted account, so counting them would leave a definition nobody can
        ever delete; ``delete`` removes those rows with the definition. A
        card an officer withdrew is not counted either: the member does not
        hold it, and the only thing a screen can do with it is bring it back.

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
                MemberQualification.withdrawn_at.is_(None),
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

        ``holders``, ``seats`` and ``courses`` are what stands between a
        definition and its deletion, so the screen that offers the delete can say so first.
        """
        organization_id = str(organization_id)
        rows = await self._rows(organization_id)
        if not rows:
            return []
        holders = await self._holder_counts(organization_id)
        seats = await self._seats_listing(organization_id)
        courses = await self._courses_certifying(organization_id)
        return [
            {
                "id": str(row.id),
                "code": row.code,
                "label": row.label,
                "description": row.description,
                "holders": holders.get(row.code, 0),
                "seats": sorted(seats.get(row.code, [])),
                "courses": sorted(courses.get(row.code, [])),
            }
            for row in rows
        ]

    async def _courses_certifying(
        self, organization_id: str, lock: bool = False, code: Optional[str] = None
    ) -> Dict[str, List[str]]:
        """code -> names of the courses whose completion certifies it."""
        which = (
            TrainingCourse.grants_qualification == code
            if code is not None
            else TrainingCourse.grants_qualification.like(
                like_pattern(DEPARTMENT_CODE_PREFIX, prefix=True),
                escape=LIKE_ESCAPE_CHAR,
            )
        )
        query = select(TrainingCourse.grants_qualification, TrainingCourse.name).where(
            TrainingCourse.organization_id == organization_id, which
        )
        if lock:
            # As for holders: answered from what is committed now, so a course
            # pointed at it after the request began is seen.
            query = query.with_for_update(read=True)
        courses: Dict[str, List[str]] = {}
        for course_code, name in (await self.db.execute(query)).all():
            courses.setdefault(str(course_code), []).append(str(name))
        return courses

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
        # Wherever a qualification is typed rather than picked (the CSV
        # import), a code and a name are read from the same column. A name
        # that is somebody's code would be read as that other qualification:
        # "Driver_Operator" would import as the driver's card.
        if key in QUALIFICATIONS or is_department_code(key):
            raise ValueError(
                f"'{label}' is how a qualification is written in an import "
                "file. Choose a name without the underscores."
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
        # The database has the last word on both the name and the code, and a
        # refusal there is somebody else's row landing since ``rows`` was
        # read. Read again and it is one of two things: the same name, which
        # the check then reports, or a different name that slugs to the same
        # code ("Rope Rescue", "Rope-Rescue"), which just needs the next code.
        for _attempt in range(3):
            row = OrganizationQualification(
                organization_id=organization_id,
                code=_code_for(label, {r.code for r in rows}),
                label=label,
                name_key=_name_key(label),
                description=description,
                created_by=str(created_by) if created_by else None,
            )
            try:
                async with self.db.begin_nested():
                    self.db.add(row)
                    await self.db.flush()
                return row
            except IntegrityError:
                rows = await self._rows(organization_id, current=True)
                self._refuse_taken_name(label, rows)
        raise ValueError(f"'{label}' could not be added just now. Try again.")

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
            row.name_key = _name_key(label)
        row.description = description
        try:
            async with self.db.begin_nested():
                await self.db.flush()
        except IntegrityError:
            # Somebody else took the name between the check above and here.
            raise ValueError(
                f"This department already has a qualification named '{label}'."
            ) from None
        return row

    async def delete(
        self, organization_id: str, qualification_id: str
    ) -> Optional[OrganizationQualification]:
        """Delete a definition nobody holds, no seat lists and no course
        certifies.

        Refused otherwise: deleting it would leave members holding a card
        with no name, a seat requiring one nobody can be granted, or a course
        promising one that no longer exists, and none of those is something a
        delete button should do quietly.

        The definition is locked first and the three checks are locking
        reads. A grant, a settings save or a course save that is storing this
        code holds a shared lock on the definition until it commits, so this
        waits for it and then counts what it wrote.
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
        courses = sorted(
            (
                await self._courses_certifying(
                    organization_id, lock=True, code=row.code
                )
            ).get(row.code, [])
        )
        trainer_seats = await self._trainer_card_seats(
            organization_id, row.code, lock=True
        )
        if holders or seats or courses or trainer_seats:
            # One reason per thing in the way. A department names as many
            # seats and courses as it likes, so the list is cut to what the
            # refusal can carry rather than joined whole.
            reasons = []
            if holders:
                reasons.append(
                    f"{holders} member{'s' if holders != 1 else ''} "
                    f"{'have' if holders != 1 else 'has'} it on record"
                )
            reasons.extend(f"the {seat} seat lists it" for seat in seats)
            reasons.extend(f"the {course} course certifies it" for course in courses)
            reasons.extend(
                f"it is the trainer card for the {seat} seat" for seat in trainer_seats
            )
            raise QualificationInUse(
                list_within_detail_limit(
                    f"'{row.label}' cannot be deleted while ",
                    reasons,
                    ". Remove it from them first.",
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
        # Nor may a completion go on saying it conferred this code. Codes are
        # made from names and a freed one is handed out again, so a later
        # qualification of the same name would be granted on the strength of
        # training for this one. ``updated_at`` is held: nobody edited these.
        await self.db.execute(
            sa_update(TrainingRecord)
            .where(
                TrainingRecord.organization_id == organization_id,
                TrainingRecord.granted_qualification == row.code,
            )
            .values(
                granted_qualification=None,
                granted_by_course_id=None,
                granted_expiration_months=None,
                updated_at=TrainingRecord.updated_at,
            )
            .execution_options(synchronize_session=False)
        )
        await self.db.delete(row)
        await self.db.flush()
        return row
