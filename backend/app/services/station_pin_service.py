"""
The PIN a member uses with their ID card at a shared station.

A card's code can be copied from a photograph and an NFC card's serial number
from the card itself, so neither opens a station without this. It works
nowhere else: no other sign-in reads it.

Six digits is few enough to guess, so five wrong ones turn card sign-in off for
the member until they set a new PIN from their own account.
"""

import hashlib
import hmac
import re
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import (
    burn_password_verification,
    get_encryption_salt,
    hash_password,
    verify_password,
)
from app.models.station import StationPin
from app.models.user import User
from app.utils.sql_results import rows_affected

MAX_WRONG_PINS = 5
_SIX_DIGITS = re.compile(r"[0-9]{6}")
_DIGITS = "0123456789"

EASY_PIN = (
    "That PIN is too easy to guess. Choose one that does not repeat, count up "
    "or down, or match your membership number."
)


def is_easy_pin(pin: str, membership_number: Optional[str]) -> bool:
    """Whether ``pin`` is among the few a finder of the card would try first."""
    if any(pin == pin[:size] * (6 // size) for size in (1, 2, 3)):
        return True
    runs = _DIGITS + _DIGITS
    if pin in runs or pin in runs[::-1]:
        return True
    # Printed on the card, and a member would trim or pad it to six digits.
    printed = re.sub(r"[^0-9]", "", membership_number or "")
    return bool(printed) and (
        pin in printed or pin in (printed.lstrip("0").zfill(6), printed.ljust(6, "0"))
    )


def _peppered(user_id: str, pin: str) -> str:
    """What is hashed: a million PINs are quickly tried against a stolen table,
    so the hash is worth nothing without the installation's own secret."""
    return hmac.new(
        get_encryption_salt(), f"station-pin:{user_id}:{pin}".encode(), hashlib.sha256
    ).hexdigest()


def burn_pin_check() -> None:
    """Take as long as a wrong PIN would, where there is none to check."""
    burn_password_verification("0" * 64)


async def forget_station_pin(db: AsyncSession, user_id: str) -> bool:
    """Drop a member's PIN, for whatever resets how they sign in."""
    result = await db.execute(
        delete(StationPin).where(StationPin.user_id == str(user_id))
    )
    return bool(rows_affected(result))


class StationPinService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def get(self, user_id: str, lock: bool = False) -> Optional[StationPin]:
        query = select(StationPin).where(StationPin.user_id == str(user_id))
        if lock:
            query = query.with_for_update().execution_options(populate_existing=True)
        return (await self.db.execute(query)).scalar_one_or_none()

    async def set(
        self, user: User, pin: str, sign_in_provider: Optional[str]
    ) -> StationPin:
        """Give ``user`` this PIN, which also turns card sign-in back on.

        ``sign_in_provider`` is the session's that set it. A session the card
        opens stands in for that one, as with the phone.
        """
        if not _SIX_DIGITS.fullmatch(pin):
            raise ValueError("A PIN is six digits.")
        if is_easy_pin(pin, user.membership_number):
            raise ValueError(EASY_PIN)
        # The member's row first, as every other change to how they sign in does.
        await self.db.execute(
            select(User.id)
            .where(
                User.id == str(user.id),
                User.organization_id == str(user.organization_id),
            )
            .with_for_update()
        )
        row = await self.get(str(user.id), lock=True)
        if row is None:
            row = StationPin(user_id=str(user.id))
            self.db.add(row)
        row.pin_hash = hash_password(_peppered(str(user.id), pin), skip_validation=True)
        row.sign_in_provider = sign_in_provider
        row.wrong_tries = 0
        row.turned_off_at = None
        row.set_at = datetime.now(timezone.utc)
        await self.db.flush()
        return row

    async def check(self, user_id: str, pin: str) -> tuple[Optional[StationPin], bool]:
        """``(the PIN's row, False)`` when right, else ``(None, turned off now)``.

        Counts a wrong one, which the caller must commit. The row stays locked
        until then, so tries sent together are counted one after another.
        """
        row = await self.get(user_id, lock=True)
        if row is None or row.turned_off_at is not None:
            burn_pin_check()
            return None, False
        right, rehashed = verify_password(_peppered(str(user_id), pin), row.pin_hash)
        if right:
            row.wrong_tries = 0
            if rehashed:
                row.pin_hash = rehashed
            await self.db.flush()
            return row, False
        row.wrong_tries += 1
        turned_off = row.wrong_tries >= MAX_WRONG_PINS
        if turned_off:
            row.turned_off_at = datetime.now(timezone.utc)
        await self.db.flush()
        return None, turned_off
