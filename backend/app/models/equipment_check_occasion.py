"""
Equipment Check Occasions

Which checklists each shift owed, written down when the shift ran (owner
decision 2026-12-15, EC2-22). The fleet board, the check log and the
compliance report used to work this out from the checklists published today,
so any edit -- which unpublishes a checklist until it is published again --
rewrote the past: its missed checks vanished, its last failed check stopped
counting, and a truck's shifts were shown missing the type-wide checklist
nobody had offered them.

One row is one checklist one shift owed. ``shifts.checks_recorded_for`` says a
shift has been recorded, which is what separates "owed nothing" from "not
recorded yet".
"""

import enum
from datetime import datetime
from typing import Optional

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.utils import generate_uuid


class OccasionSource(str, enum.Enum):
    """How the checklist came to apply to the shift."""

    SHIFT_TEMPLATE = "shift_template"  # the shift's template names it
    APPARATUS = "apparatus"  # written for this apparatus
    APPARATUS_TYPE = "apparatus_type"  # shared by every apparatus of the type
    # A check was filed on it, though nothing published today says it applied.
    FILED = "filed"


class EquipmentCheckOccasion(Base):
    """A checklist a shift owed, with the revision that applied.

    ``template_id`` has no foreign key and the name and timing are copied, so
    deleting a checklist leaves the shifts that owed it on the record.
    ``check_id`` is filled only at that point: deleting the checklist also
    clears the check's own link to it, and this keeps the two together.
    """

    __tablename__ = "equipment_check_occasions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    shift_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("shifts.id", ondelete="CASCADE"), nullable=False
    )
    template_id: Mapped[str] = mapped_column(String(36), nullable=False)
    template_name: Mapped[str] = mapped_column(String(200), nullable=False)
    check_timing: Mapped[str] = mapped_column(String(30), nullable=False)
    template_revision: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    source: Mapped[str] = mapped_column(String(30), nullable=False)
    check_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("shift_equipment_checks.id", ondelete="SET NULL"),
        nullable=True,
    )
    recorded_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "shift_id", "template_id", name="uq_equipment_check_occasion_shift_template"
        ),
        Index(
            "ix_equipment_check_occasions_org_template",
            "organization_id",
            "template_id",
        ),
    )

    def __repr__(self) -> str:
        return (
            f"<EquipmentCheckOccasion(shift={self.shift_id}, "
            f"template={self.template_id}, revision={self.template_revision})>"
        )
