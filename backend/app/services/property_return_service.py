"""
Property Return Report Service

Generates a formal property-return letter when a member's status
changes to dropped_voluntary or dropped_involuntary.

The report:
  - Lists every inventory item assigned to the member with dollar values
  - Includes predefined language about returning department property
  - Is formatted as a printable HTML document (suitable for email or postal mail)
  - Is saved to the Documents module for record-keeping

The saved copy goes into the leadership-only "Member Separations" folder, not
the organization-visible "Reports" folder it used until 2026-09-07. The report
body carries the member's home address and the stated reason for the
separation; filing it anywhere a plain ``documents.view`` holder can read
publishes both to the whole department.
"""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from html import escape
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.document import (
    Document,
    DocumentFolder,
    DocumentStatus,
    DocumentType,
    system_folder_fields,
)
from app.models.inventory import CheckOutRecord, ItemAssignment, ItemIssuance
from app.models.operational_rank import OperationalRank
from app.models.user import Organization, User
from app.utils.item_value import unit_value
from app.utils.org_timezone import resolve_org_today


class PropertyReturnService:
    """Generates and stores property-return reports for dropped members."""

    #: The leadership-only folder every generated report is filed in.
    SEPARATIONS_FOLDER_SLUG = "member-separations"

    def __init__(self, db: AsyncSession):
        self.db = db

    async def generate_report(
        self,
        user_id: str,
        organization_id: str,
        drop_type: str,
        performed_by: str,
        return_deadline_days: int = 14,
        custom_instructions: Optional[str] = None,
        reason: Optional[str] = None,
        effective_date: Optional[date] = None,
    ) -> Tuple[Dict[str, Any], str]:
        """
        Generate a property-return report for a dropped member.

        Args:
            user_id: The dropped member's user ID.
            organization_id: The organization ID.
            drop_type: "dropped_voluntary" or "dropped_involuntary".
            performed_by: User ID of the officer performing the drop.
            return_deadline_days: Days the member has to return property.
            custom_instructions: Optional extra paragraph added to the letter.
            reason: Reason for the status change (included in the notification).
            effective_date: The day the member left, on the department's
                calendar. The letter states it as the effective date and counts
                the return deadline from it; defaults to today.

        Returns:
            Tuple of (report_data dict, html_content string).
        """
        # Load member, scoped to the organization the caller named. The one
        # caller (the drop path in `member_status`) resolves the member in-org
        # before getting here, so this is defence in depth rather than a live
        # leak — but it is the kind worth having: the letter this builds names
        # the member and states a chargeable liability, so an unscoped fetch is
        # one upstream mistake away from addressing another department's member
        # (CLAUDE.md pitfall #14a).
        result = await self.db.execute(
            select(User).where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
            )
        )
        member = result.scalar_one_or_none()
        if not member:
            raise ValueError(f"Member {user_id} not found")

        # Load organization
        org_result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        org = org_result.scalar_one_or_none()
        org_name = org.name if org else "Department"
        org_tz = (
            ZoneInfo(org.timezone)
            if org and org.timezone
            else ZoneInfo("America/New_York")
        )

        # Load the officer who performed the action
        officer_result = await self.db.execute(
            select(User).where(User.id == performed_by)
        )
        officer = officer_result.scalar_one_or_none()

        # Gather assigned items (permanent assignments)
        assign_result = await self.db.execute(
            select(ItemAssignment)
            .where(
                ItemAssignment.organization_id == organization_id,
                ItemAssignment.user_id == user_id,
                ItemAssignment.is_active == True,  # noqa: E712
            )
            .options(selectinload(ItemAssignment.item))
        )
        assignments = assign_result.scalars().all()

        # Gather checked-out items
        checkout_result = await self.db.execute(
            select(CheckOutRecord)
            .where(
                CheckOutRecord.organization_id == organization_id,
                CheckOutRecord.user_id == user_id,
                CheckOutRecord.is_returned == False,  # noqa: E712
            )
            .options(selectinload(CheckOutRecord.item))
        )
        checkouts = checkout_result.scalars().all()

        # Gather pool-issued items (units issued from a pool-tracked item, e.g.
        # uniform pieces). Unreturned issuances are accountable property too —
        # they block the member's auto-archival and appear in departure
        # clearance — so the formal return letter must list them.
        issuance_result = await self.db.execute(
            select(ItemIssuance)
            .where(
                ItemIssuance.organization_id == organization_id,
                ItemIssuance.user_id == user_id,
                ItemIssuance.is_returned == False,  # noqa: E712
            )
            .options(selectinload(ItemIssuance.item))
        )
        issuances = issuance_result.scalars().all()

        # Build item list with values. Accumulate as Decimal — this feeds the
        # chargeable "Total Assessed Value" in the member's return letter, so
        # float accumulation drift must not reach a figure the member can be
        # billed for (the LIFE-1 fix already applied in the clearance service).
        items: List[Dict[str, Any]] = []
        total_value = Decimal("0")

        for a in assignments:
            item = a.item
            value = unit_value(item) or Decimal("0")
            total_value += value
            items.append(
                {
                    "name": item.name,
                    "serial_number": item.serial_number or "-",
                    "asset_tag": item.asset_tag or "-",
                    "condition": item.condition.value if item.condition else "unknown",
                    "value": value,
                    "quantity": 1,
                    "type": "assigned",
                    "assigned_date": (
                        a.assigned_date.astimezone(org_tz).strftime("%m/%d/%Y")
                        if a.assigned_date
                        else "-"
                    ),
                }
            )

        for c in checkouts:
            item = c.item
            value = unit_value(item) or Decimal("0")
            total_value += value
            items.append(
                {
                    "name": item.name,
                    "serial_number": item.serial_number or "-",
                    "asset_tag": item.asset_tag or "-",
                    "condition": (
                        c.checkout_condition.value
                        if c.checkout_condition
                        else (item.condition.value if item.condition else "unknown")
                    ),
                    "value": value,
                    "quantity": 1,
                    "type": "checked_out",
                    "assigned_date": (
                        c.checked_out_at.astimezone(org_tz).strftime("%m/%d/%Y")
                        if c.checked_out_at
                        else "-"
                    ),
                }
            )

        for iss in issuances:
            item = iss.item
            qty = iss.quantity_issued or 1
            value = (unit_value(item) or Decimal("0")) * qty
            total_value += value
            items.append(
                {
                    "name": f"{item.name} (x{qty})" if qty > 1 else item.name,
                    "serial_number": "-",
                    "asset_tag": item.asset_tag or "-",
                    "condition": item.condition.value if item.condition else "unknown",
                    "value": value,
                    "quantity": qty,
                    "type": "issued",
                    "assigned_date": (
                        iss.issued_at.astimezone(org_tz).strftime("%m/%d/%Y")
                        if iss.issued_at
                        else "-"
                    ),
                }
            )

        # The effective date and deadline are printed in a notice emailed to
        # the member, so "today" is the department's day, not the server's.
        # The letter says the deadline runs "from the effective date of
        # separation", so a back-dated drop counts from the day the member left
        # -- which can put the deadline in the past when the drop was entered
        # late; the owner chose that (2026-10-21) over a deadline the letter
        # would otherwise misdate.
        today = datetime.now(org_tz).date()
        effective = effective_date or today
        return_deadline = effective + timedelta(days=return_deadline_days)

        report_data = {
            "member_id": user_id,
            "member_name": member.full_name,
            "member_email": member.email,
            "member_address": self._format_address(member),
            "member_number": member.membership_number,
            "member_rank": member.rank,
            "organization_name": org_name,
            "organization_address": self._format_org_address(org) if org else "",
            "drop_type": drop_type,
            "drop_type_display": (
                "Voluntary Separation"
                if drop_type == "dropped_voluntary"
                else "Involuntary Separation"
            ),
            "reason": reason,
            # The day the letter was written, which a back-dated drop's
            # effective date is not.
            "letter_date": today.strftime("%B %d, %Y"),
            "effective_date": effective.strftime("%B %d, %Y"),
            "return_deadline": return_deadline.strftime("%B %d, %Y"),
            "return_deadline_days": return_deadline_days,
            "items": items,
            "total_value": total_value,
            "item_count": len(items),
            "performed_by_name": (
                officer.full_name if officer else "Department Administration"
            ),
            "performed_by_title": (
                await self._rank_name(organization_id, officer.rank)
                if officer and officer.rank
                else "Administrator"
            ),
            "generated_at": datetime.now(timezone.utc).isoformat(),
        }

        html = self._render_html(report_data, custom_instructions, reason=reason)
        return report_data, html

    async def _peek_separations_folder(
        self, organization_id: str
    ) -> Optional[DocumentFolder]:
        """Non-locking fast-path read for the org's separations folder.

        Deliberately plain, not ``with_for_update`` (Codex review, PR #2411):
        a locking read that matches no row takes a gap lock, and gap locks
        from different transactions are mutually compatible — so this read,
        if it locked, could interleave with ``DocumentService.
        initialize_system_folders`` (which now reconciles this same
        "member-separations" system folder in under an organization-row
        lock taken *first*) in the exact shape that deadlocked FAC-45: this
        method would hold the folder-row gap lock and then block on the
        organization row, while the other transaction holds the
        organization lock and blocks on this same gap taking its insert
        intention lock. Mirrors the peek-then-lock shape ``ensure_facility_
        folder``/``ensure_member_folder`` already use in ``documents_
        service.py`` — the fast path never takes a lock the organization
        lock doesn't already cover, so it can never be the transaction
        holding a lock the organization-lock holder is waiting on.
        """
        result = await self.db.execute(
            select(DocumentFolder).where(
                DocumentFolder.organization_id == organization_id,
                DocumentFolder.slug == self.SEPARATIONS_FOLDER_SLUG,
            )
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _lock_separations_folder(
        self, organization_id: str
    ) -> Optional[DocumentFolder]:
        """Locking read for the org's separations folder, slow-path only.

        ``with_for_update`` on the *read* is the second half of pitfall #27,
        and it is load-bearing here rather than defensive: the caller has
        already read the member, the organization and the assignment rows, so
        under this app's default REPEATABLE READ the transaction's snapshot
        predates the organization lock taken below. A plain ``SELECT`` would
        still answer "no folder yet" from that older snapshot even after
        waiting for a concurrent transaction that created one. Only safe to
        call once the organization row is already locked (see
        ``_peek_separations_folder`` for why an unlocked caller must not use
        this as its fast path).
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(
                DocumentFolder.organization_id == organization_id,
                DocumentFolder.slug == self.SEPARATIONS_FOLDER_SLUG,
            )
            .with_for_update()
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _get_or_create_separations_folder(
        self, organization_id: str, created_by: str
    ) -> DocumentFolder:
        """Resolve the leadership-only folder these reports are filed in.

        Created on demand rather than relying on ``initialize_system_folders``,
        which only runs for an organization that has *no* system folders at
        all — so every department that onboarded before this folder existed
        would otherwise never receive it, and the report would fall back to a
        folder that discloses it.

        Get-or-create with no uniqueness constraint behind ``(organization_id,
        slug)`` is the read-then-write of pitfall #27, so it takes the same
        shape ``ensure_facility_folder`` uses: a non-locking peek for the case
        the folder already exists, then the organization row locked and the
        check repeated (as a locking read) under it. Two members dropped in
        the same moment would otherwise both insert, and every later read
        raises ``MultipleResultsFound`` — permanently, for that department.
        """
        folder = await self._peek_separations_folder(organization_id)
        if folder is not None:
            return folder

        # A row that does not exist cannot be locked, so serialize on the
        # organization row — the same anchor ensure_facility_folder uses. Only
        # reached the first time a department drops a member, so the exclusive
        # lock is not on any hot path.
        await self.db.execute(
            select(Organization)
            .where(Organization.id == organization_id)
            .with_for_update()
        )

        folder = await self._lock_separations_folder(organization_id)
        if folder is not None:
            return folder

        folder = DocumentFolder(
            organization_id=organization_id,
            created_by=created_by,
            **system_folder_fields(self.SEPARATIONS_FOLDER_SLUG),
        )
        self.db.add(folder)
        await self.db.flush()
        return folder

    async def save_as_document(
        self,
        organization_id: str,
        member_name: str,
        html_content: str,
        created_by: str,
        member_id: Optional[str] = None,
    ) -> Optional[Document]:
        """Save the report as a generated document, leadership-only.

        *member_id* is stored as the document's ``source_id``: it is how an
        erasure of the member finds the letter to redact
        (``app.services.member_documents``). Letters saved before it was
        recorded are matched by their name instead.

        The folder is resolved before the document is built and never left
        unset: ``DocumentsService.can_access_document`` treats a document with
        no ``folder_id`` as organization-level and readable by anyone holding
        ``documents.view``, so a missing folder would fail *open* on exactly
        the record that must not.
        """
        folder = await self._get_or_create_separations_folder(
            organization_id, created_by
        )

        today = await resolve_org_today(self.db, organization_id)
        doc = Document(
            organization_id=organization_id,
            folder_id=str(folder.id),
            name=f"Property Return - {member_name} - {today.isoformat()}",
            file_type="text/html",
            document_type=DocumentType.GENERATED,
            status=DocumentStatus.ACTIVE,
            content_html=html_content,
            source_type="property_return_report",
            source_id=member_id,
            tags="property-return,member-dropped,inventory",
            uploaded_by=created_by,
        )
        self.db.add(doc)
        await self.db.commit()
        await self.db.refresh(doc)
        return doc

    # ------------------------------------------------------------------
    # Private helpers
    # ------------------------------------------------------------------

    async def _rank_name(self, organization_id: str, rank_code: str) -> str:
        """The rank as the department names it, for the signature block."""
        name: Optional[str] = await self.db.scalar(
            select(OperationalRank.display_name).where(
                OperationalRank.organization_id == str(organization_id),
                OperationalRank.rank_code == rank_code,
            )
        )
        return name or rank_code.replace("_", " ").title()

    @staticmethod
    def _format_address(user: User) -> str:
        parts = []
        if user.address_street:
            parts.append(user.address_street)
        city_state = ", ".join(filter(None, [user.address_city, user.address_state]))
        if city_state and user.address_zip:
            city_state += f" {user.address_zip}"
        if city_state:
            parts.append(city_state)
        return "\n".join(parts) if parts else ""

    @staticmethod
    def _format_org_address(org: Organization) -> str:
        """Format the organization's address from model columns.

        Prefers the physical address when it differs from the mailing
        address; otherwise falls back to the mailing address.
        """
        line1: Optional[str]
        if (
            not getattr(org, "physical_address_same", True)
            and org.physical_address_line1
        ):
            line1 = org.physical_address_line1
            line2 = org.physical_address_line2
            city = org.physical_city
            state = org.physical_state
            zip_code = org.physical_zip
        else:
            line1 = org.mailing_address_line1
            line2 = org.mailing_address_line2
            city = org.mailing_city
            state = org.mailing_state
            zip_code = org.mailing_zip

        parts: list[str] = []
        if line1:
            parts.append(line1)
        if line2:
            parts.append(line2)
        city_state = ", ".join(filter(None, [city, state]))
        if city_state and zip_code:
            city_state += f" {zip_code}"
        if city_state:
            parts.append(city_state)
        return "\n".join(parts)

    def _render_html(
        self,
        data: Dict[str, Any],
        custom_instructions: Optional[str] = None,
        reason: Optional[str] = None,
    ) -> str:
        """Render a printable, mailable HTML property return letter."""

        # Build the item rows
        item_rows = ""
        for idx, item in enumerate(data["items"], 1):
            item_type_label = {
                "assigned": "Assigned",
                "checked_out": "Checked Out",
                "issued": "Issued",
            }.get(item["type"], "Checked Out")
            item_rows += f"""
            <tr>
                <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;text-align:center;">{idx}</td>
                <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;">{escape(item['name'])}</td>
                <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;">{escape(item['serial_number'])}</td>
                <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;">{escape(item['asset_tag'])}</td>
                <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;text-transform:capitalize;">{escape(item['condition'].replace('_', ' '))}</td>
                <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;">{item_type_label}</td>
                <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;text-align:right;">${item['value']:,.2f}</td>
            </tr>"""

        no_items_row = ""
        if not data["items"]:
            no_items_row = """
            <tr>
                <td colspan="7" style="padding:16px;text-align:center;color:#6b7280;font-style:italic;">
                    No department property is currently assigned to this member.
                </td>
            </tr>"""

        member_address_block = ""
        if data["member_address"]:
            addr_html = escape(data["member_address"]).replace("\n", "<br/>")
            member_address_block = f"""
            <p style="margin:0 0 4px 0;">{escape(data['member_name'])}</p>
            <p style="margin:0;color:#374151;">{addr_html}</p>"""
        else:
            member_address_block = f"""
            <p style="margin:0;">{escape(data['member_name'])}</p>
            <p style="margin:0;color:#6b7280;font-style:italic;">(Address on file)</p>"""

        custom_paragraph = ""
        if custom_instructions:
            custom_paragraph = f"""
        <p style="margin:16px 0;">{escape(custom_instructions)}</p>"""

        involuntary_notice = ""
        if data["drop_type"] == "dropped_involuntary":
            involuntary_notice = """
        <p style="margin:16px 0;padding:12px;background-color:#fef2f2;border-left:4px solid #dc2626;color:#991b1b;">
            <strong>Important:</strong> Failure to return department property by the deadline
            listed above may result in the department pursuing recovery through all available
            legal remedies, which may include the cost of unreturned or damaged items.
        </p>"""

        html = f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8"/>
    <title>Property Return Notice — {escape(data['member_name'])}</title>
    <style>
        @media print {{
            body {{ margin: 0; }}
            .no-print {{ display: none; }}
        }}
        body {{
            font-family: "Times New Roman", Times, Georgia, serif;
            font-size: 13px;
            line-height: 1.5;
            color: #111827;
            max-width: 800px;
            margin: 0 auto;
            padding: 40px 48px;
        }}
        table {{ border-collapse: collapse; width: 100%; }}
        th {{
            background-color: #1f2937;
            color: white;
            padding: 10px 12px;
            text-align: left;
            font-size: 12px;
            text-transform: uppercase;
            letter-spacing: 0.05em;
        }}
        th:last-child {{ text-align: right; }}
    </style>
</head>
<body>

    <!-- Letterhead -->
    <div style="border-bottom:3px solid #dc2626;padding-bottom:16px;margin-bottom:24px;">
        <h1 style="margin:0;font-size:22px;color:#111827;">{escape(data['organization_name'])}</h1>
        {f'<p style="margin:4px 0 0;color:#4b5563;font-size:12px;">{escape(data["organization_address"]).replace(chr(10), " | ")}</p>' if data['organization_address'] else ''}
    </div>

    <!-- Date -->
    <p style="text-align:right;color:#4b5563;margin:0 0 24px 0;">{escape(data['letter_date'])}</p>

    <!-- Member address block (for window envelope) -->
    <div style="margin-bottom:32px;">
        {member_address_block}
    </div>

    <!-- Subject -->
    <p style="margin:0 0 4px 0;"><strong>Re: {escape(data['drop_type_display'])} — Notice of Department Property Return</strong></p>
    {f'<p style="margin:0 0 20px 0;color:#4b5563;">Member #{escape(data["member_number"])}</p>' if data.get('member_number') else '<div style="margin-bottom:20px;"></div>'}

    <!-- Salutation -->
    <p style="margin:0 0 16px 0;">Dear {escape(data['member_name'])},</p>

    <!-- Body -->
    <p style="margin:0 0 16px 0;">
        This letter serves as formal notice that your membership status with
        <strong>{escape(data['organization_name'])}</strong> has been changed to
        <strong>{escape(data['drop_type_display'])}</strong> effective
        <strong>{escape(data['effective_date'])}</strong>.
    </p>

    {f'<p style="margin:0 0 16px 0;"><strong>Reason:</strong> {escape(reason)}</p>' if reason else ''}

    <p style="margin:0 0 16px 0;">
        In accordance with department policy, all department-issued property must be
        returned in its current condition no later than
        <strong>{escape(data['return_deadline'])}</strong>
        ({data['return_deadline_days']} days from the effective date of separation).
    </p>

    <p style="margin:0 0 16px 0;">
        The following items are currently recorded as assigned to you or checked out
        in your name. Please review this list carefully and arrange for their return.
    </p>

    <!-- Item table -->
    <table style="margin:24px 0;">
        <thead>
            <tr>
                <th style="width:40px;">#</th>
                <th>Item</th>
                <th>Serial #</th>
                <th>Asset Tag</th>
                <th>Condition</th>
                <th>Type</th>
                <th style="text-align:right;">Value</th>
            </tr>
        </thead>
        <tbody>
            {item_rows}
            {no_items_row}
        </tbody>
        <tfoot>
            <tr style="font-weight:bold;background-color:#f3f4f6;">
                <td colspan="6" style="padding:10px 12px;text-align:right;">Total Assessed Value:</td>
                <td style="padding:10px 12px;text-align:right;">${data['total_value']:,.2f}</td>
            </tr>
        </tfoot>
    </table>

    <!-- Return instructions -->
    <h3 style="margin:24px 0 8px 0;font-size:14px;">How to Return Department Property</h3>
    <ol style="margin:0 0 16px 0;padding-left:24px;">
        <li style="margin-bottom:8px;">
            <strong>In Person:</strong> Bring all items to the department station during
            normal business hours. A designated officer will inspect and receipt each item.
        </li>
        <li style="margin-bottom:8px;">
            <strong>By Appointment:</strong> Contact the department quartermaster or
            administration office to schedule a convenient drop-off time.
        </li>
        <li style="margin-bottom:8px;">
            <strong>By Mail or Courier:</strong> If you are unable to return items in person,
            ship them to the department address above via insured carrier. Include a copy of
            this letter in the package. The department is not responsible for items lost in
            transit; please retain tracking information.
        </li>
    </ol>

    <p style="margin:0 0 16px 0;">
        Upon receipt and inspection, a signed acknowledgment will be provided confirming
        the return of each item. Any items found to be damaged beyond normal wear and tear
        will be documented and you may be notified of applicable charges per department policy.
    </p>

    {involuntary_notice}
    {custom_paragraph}

    <p style="margin:16px 0;">
        If you believe this inventory list is inaccurate, or if any items listed were
        previously returned, please contact the department administration immediately so
        that records can be corrected before the return deadline.
    </p>

    <p style="margin:24px 0 8px 0;">Respectfully,</p>
    <div style="margin-bottom:48px;">
        <p style="margin:0;font-weight:bold;">{escape(data['performed_by_name'])}</p>
        <p style="margin:0;color:#4b5563;">{escape(data['performed_by_title'])}</p>
        <p style="margin:0;color:#4b5563;">{escape(data['organization_name'])}</p>
    </div>

    <!-- Footer -->
    <div style="border-top:1px solid #d1d5db;padding-top:12px;font-size:11px;color:#6b7280;">
        <p style="margin:0;">
            This document was generated on {escape(data['letter_date'])} and constitutes an official
            departmental record. A copy has been placed in the member's file.
            Items listed reflect the department inventory system as of the date of this notice.
        </p>
    </div>

</body>
</html>"""
        return html
