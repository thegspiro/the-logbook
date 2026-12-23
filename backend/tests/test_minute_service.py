"""
Minute Service Unit Tests

Tests for MinuteService business logic using mocked database sessions.

Covers:
  - Create minutes (basic, with motions, with action items, with template)
  - Get / list minutes (retrieval, filtering)
  - Update minutes (updates, status restrictions)
  - Delete minutes (deletion, draft-only restriction)
  - Approval workflow (submit, approve, reject)
  - Motion CRUD (add, update, delete)
  - Action item CRUD (add, update, delete)
  - Stats aggregation
  - Cross-module bridge (create_from_meeting)
"""

from datetime import date, datetime
from datetime import time as dt_time
from datetime import timezone
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from app.models.minute import (
    DEFAULT_ANNUAL_SECTIONS,
    DEFAULT_BUSINESS_SECTIONS,
    DEFAULT_EXECUTIVE_SECTIONS,
    DEFAULT_SPECIAL_SECTIONS,
    DEFAULT_TRUSTEE_SECTIONS,
    ActionItem,
    ActionItemPriority,
    MeetingMinutes,
    MinutesActionItemStatus,
    MinutesMeetingType,
    MinutesStatus,
    Motion,
    MotionStatus,
)
from app.models.user import User
from app.schemas.minute import (
    ActionItemCreate,
    ActionItemUpdate,
    MinutesCreate,
    MinutesUpdate,
    MotionCreate,
    MotionUpdate,
)
from app.services.minute_service import MinuteService

# ============================================
# Fixtures
# ============================================


@pytest.fixture
def mock_db():
    """Create a mock async database session."""
    db = AsyncMock()
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.rollback = AsyncMock()
    db.refresh = AsyncMock()
    db.execute = AsyncMock()
    db.flush = AsyncMock()
    db.delete = AsyncMock()
    return db


@pytest.fixture
def service(mock_db):
    """Create a MinuteService with a mocked db.

    Preparing a section's motion queries the database; it has its own tests
    against a real one, so here it is a double.
    """
    svc = MinuteService(mock_db)
    svc.ensure_section_motions = AsyncMock()  # type: ignore[method-assign]
    return svc


@pytest.fixture(autouse=True)
def records(monkeypatch):
    """Stand in for the record-keeping service and the assignee email.

    Approval and reopening now also write a revision and mail the assignees.
    Both have their own tests against a real database; these tests are about
    MinuteService's own state transitions, so they get recording doubles.
    """
    fake = MagicMock()
    fake.lock_minutes = AsyncMock(return_value=object())
    fake.record_approval = AsyncMock()
    fake.supersede_on_reopen = AsyncMock()
    fake.has_accepted_suggestions = AsyncMock(return_value=False)
    monkeypatch.setattr(
        "app.services.minutes_record_service.MinutesRecordService", lambda db: fake
    )
    monkeypatch.setattr(
        "app.services.minutes_notifications.notify_action_item_assignees",
        AsyncMock(return_value=0),
    )
    monkeypatch.setattr(
        "app.services.minutes_notifications.notify_minutes_circulated",
        AsyncMock(return_value=0),
    )
    # Filing a closed election's result with new minutes queries elections and
    # has its own tests against a real database.
    monkeypatch.setattr(
        "app.services.minute_service.file_waiting_elections", AsyncMock()
    )
    # The result is worked out by QuorumService, which has its own tests.
    quorum = MagicMock()
    quorum.settle = AsyncMock()
    monkeypatch.setattr("app.services.minute_service.QuorumService", lambda db: quorum)
    # No outline of the department's own: the built-in order of business.
    outlines = MagicMock()
    outlines.resolve_outline = AsyncMock(return_value=None)
    monkeypatch.setattr(
        "app.services.minute_service.TemplateService", lambda db: outlines
    )
    return fake


@pytest.fixture
def org_id():
    return uuid4()


@pytest.fixture
def user_id():
    return uuid4()


def _make_minutes(**overrides) -> MagicMock:
    """Build a MagicMock that mimics a MeetingMinutes with sensible defaults."""
    defaults = {
        "id": str(uuid4()),
        "organization_id": str(uuid4()),
        "title": "Monthly Business Meeting",
        "meeting_type": MinutesMeetingType.BUSINESS.value,
        "meeting_date": datetime(2026, 3, 1, 19, 0, tzinfo=timezone.utc),
        "location": "Station 1",
        "called_by": "Chief Smith",
        "status": MinutesStatus.DRAFT.value,
        "attendees": [],
        "sections": [],
        "motions": [],
        "action_items": [],
        "template_id": None,
        "meeting_id": None,
        "header_config": None,
        "footer_config": None,
        "submitted_at": None,
        "submitted_by": None,
        "approved_at": None,
        "approved_by": None,
        "rejected_at": None,
        "rejected_by": None,
        "rejection_reason": None,
        "published_at": None,
        "published_document_id": None,
        "created_by": str(uuid4()),
        "created_at": datetime.now(timezone.utc),
        "updated_at": datetime.now(timezone.utc),
    }
    defaults.update(overrides)
    minutes = MagicMock()
    for k, v in defaults.items():
        setattr(minutes, k, v)
    return minutes


def _make_motion(**overrides) -> MagicMock:
    """Build a MagicMock that mimics a Motion."""
    defaults = {
        "id": str(uuid4()),
        "minutes_id": str(uuid4()),
        "order": 0,
        "motion_text": "Motion to approve the budget",
        "moved_by": "John Doe",
        "seconded_by": "Jane Smith",
        "discussion_notes": None,
        "status": MotionStatus.PASSED,
        "votes_for": 10,
        "votes_against": 2,
        "votes_abstain": 1,
        "created_at": datetime.now(timezone.utc),
        "updated_at": datetime.now(timezone.utc),
    }
    defaults.update(overrides)
    motion = MagicMock()
    for k, v in defaults.items():
        setattr(motion, k, v)
    return motion


def _make_action_item(**overrides) -> MagicMock:
    """Build a MagicMock that mimics an ActionItem."""
    defaults = {
        "id": str(uuid4()),
        "minutes_id": str(uuid4()),
        "description": "Follow up on equipment order",
        "assignee_id": str(uuid4()),
        "assignee_name": "John Doe",
        "due_date": datetime(2026, 4, 1, tzinfo=timezone.utc),
        "priority": ActionItemPriority.MEDIUM,
        "status": MinutesActionItemStatus.PENDING,
        "completed_at": None,
        "completion_notes": None,
        "created_at": datetime.now(timezone.utc),
        "updated_at": datetime.now(timezone.utc),
    }
    defaults.update(overrides)
    item = MagicMock()
    for k, v in defaults.items():
        setattr(item, k, v)
    return item


# ============================================
# Create Minutes Tests
# ============================================


class TestCreateMinutes:

    @pytest.mark.unit
    async def test_create_basic_minutes(self, service, mock_db, org_id, user_id):
        """Successfully creating basic meeting minutes with default sections."""
        created_minutes = _make_minutes()
        # get_minutes is called after creation to reload relationships
        service.get_minutes = AsyncMock(return_value=created_minutes)

        data = MinutesCreate(
            title="March Business Meeting",
            meeting_type="business",
            meeting_date=datetime(2026, 3, 10, 19, 0, tzinfo=timezone.utc),
            location="Station 1",
        )

        result = await service.create_minutes(data, org_id, user_id)

        assert result is not None
        mock_db.add.assert_called()
        mock_db.flush.assert_awaited_once()
        mock_db.commit.assert_awaited_once()
        service.get_minutes.assert_awaited_once()

    @pytest.mark.unit
    async def test_create_minutes_with_motions(self, service, mock_db, org_id, user_id):
        """Creating minutes with inline motions adds motion records."""
        created_minutes = _make_minutes()
        service.get_minutes = AsyncMock(return_value=created_minutes)

        data = MinutesCreate(
            title="Meeting with Motions",
            meeting_type="business",
            meeting_date=datetime(2026, 3, 10, 19, 0, tzinfo=timezone.utc),
            motions=[
                MotionCreate(
                    motion_text="Approve the budget",
                    moved_by="John Doe",
                    seconded_by="Jane Smith",
                    status="passed",
                    votes_for=10,
                    votes_against=2,
                    votes_abstain=1,
                    order=0,
                ),
            ],
        )

        result = await service.create_minutes(data, org_id, user_id)

        assert result is not None
        # 1 call for the minutes + 1 call for the motion
        assert mock_db.add.call_count == 2

    @pytest.mark.unit
    async def test_create_minutes_with_action_items(
        self, service, mock_db, org_id, user_id
    ):
        """Creating minutes with inline action items adds action item records."""
        created_minutes = _make_minutes()
        service.get_minutes = AsyncMock(return_value=created_minutes)

        data = MinutesCreate(
            title="Meeting with Actions",
            meeting_type="business",
            meeting_date=datetime(2026, 3, 10, 19, 0, tzinfo=timezone.utc),
            action_items=[
                ActionItemCreate(
                    description="Order new hoses",
                    assignee_name="Chief Smith",
                    priority="high",
                ),
                ActionItemCreate(
                    description="Schedule training",
                    assignee_name="Captain Jones",
                    priority="medium",
                ),
            ],
        )

        result = await service.create_minutes(data, org_id, user_id)

        assert result is not None
        # 1 for minutes + 2 for action items
        assert mock_db.add.call_count == 3

    @pytest.mark.unit
    async def test_create_minutes_with_template(
        self, service, mock_db, org_id, user_id
    ):
        """Creating minutes with a template_id populates sections from template."""
        template_id = str(uuid4())
        template = MagicMock()
        template.sections = [
            {
                "order": 0,
                "key": "opening",
                "title": "Opening",
                "default_content": "Welcome all",
            },
            {
                "order": 1,
                "key": "closing",
                "title": "Closing",
                "default_content": "",
            },
        ]
        template.header_config = {"org_name": "Test FD"}
        template.footer_config = {"show_page_numbers": True}

        service._get_template = AsyncMock(return_value=template)
        created_minutes = _make_minutes()
        service.get_minutes = AsyncMock(return_value=created_minutes)

        data = MinutesCreate(
            title="Template-based Meeting",
            meeting_type="business",
            meeting_date=datetime(2026, 3, 10, 19, 0, tzinfo=timezone.utc),
            template_id=template_id,
        )

        result = await service.create_minutes(data, org_id, user_id)

        assert result is not None
        service._get_template.assert_awaited_once_with(template_id, org_id)

    @pytest.mark.unit
    async def test_create_minutes_default_sections_by_meeting_type(
        self, service, mock_db, org_id, user_id
    ):
        """When no template and no sections, default sections are used based on meeting type."""
        created_minutes = _make_minutes()
        service.get_minutes = AsyncMock(return_value=created_minutes)

        data = MinutesCreate(
            title="Special Meeting",
            meeting_type="special",
            meeting_date=datetime(2026, 3, 10, 19, 0, tzinfo=timezone.utc),
        )

        await service.create_minutes(data, org_id, user_id)

        # Verify the MeetingMinutes constructor was called - the minutes
        # model is created with special sections
        add_call = mock_db.add.call_args_list[0]
        minutes_obj = add_call[0][0]
        assert isinstance(minutes_obj, MeetingMinutes)
        assert len(minutes_obj.sections) == len(DEFAULT_SPECIAL_SECTIONS)


# ============================================
# Get / List Minutes Tests
# ============================================


class TestGetMinutes:

    @pytest.mark.unit
    async def test_get_minutes_found(self, service, mock_db, org_id):
        """get_minutes returns the minutes when found."""
        expected = _make_minutes()
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = expected
        mock_db.execute.return_value = mock_result

        result = await service.get_minutes("some-id", org_id)

        assert result is expected

    @pytest.mark.unit
    async def test_get_minutes_not_found(self, service, mock_db, org_id):
        """get_minutes returns None when not found."""
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = None
        mock_db.execute.return_value = mock_result

        result = await service.get_minutes("nonexistent-id", org_id)

        assert result is None


class TestListMinutes:

    @pytest.mark.unit
    async def test_list_minutes_no_filters(self, service, mock_db, org_id):
        """list_minutes returns all minutes for the organization."""
        m1 = _make_minutes(title="Meeting 1")
        m2 = _make_minutes(title="Meeting 2")
        mock_result = MagicMock()
        mock_scalars = MagicMock()
        mock_scalars.all.return_value = [m1, m2]
        mock_result.scalars.return_value = mock_scalars
        mock_db.execute.return_value = mock_result

        result = await service.list_minutes(org_id)

        assert len(result) == 2

    @pytest.mark.unit
    async def test_list_minutes_with_meeting_type_filter(
        self, service, mock_db, org_id
    ):
        """list_minutes with meeting_type filter passes the filter."""
        mock_result = MagicMock()
        mock_scalars = MagicMock()
        mock_scalars.all.return_value = []
        mock_result.scalars.return_value = mock_scalars
        mock_db.execute.return_value = mock_result

        result = await service.list_minutes(org_id, meeting_type="special")

        assert result == []
        mock_db.execute.assert_awaited_once()

    @pytest.mark.unit
    async def test_list_minutes_with_status_filter(self, service, mock_db, org_id):
        """list_minutes with status filter passes the filter."""
        mock_result = MagicMock()
        mock_scalars = MagicMock()
        mock_scalars.all.return_value = []
        mock_result.scalars.return_value = mock_scalars
        mock_db.execute.return_value = mock_result

        result = await service.list_minutes(org_id, status="approved")

        assert result == []
        mock_db.execute.assert_awaited_once()

    @pytest.mark.unit
    async def test_list_minutes_with_search(self, service, mock_db, org_id):
        """list_minutes with search term applies search filter."""
        mock_result = MagicMock()
        mock_scalars = MagicMock()
        mock_scalars.all.return_value = []
        mock_result.scalars.return_value = mock_scalars
        mock_db.execute.return_value = mock_result

        result = await service.list_minutes(org_id, search="budget")

        assert result == []
        mock_db.execute.assert_awaited_once()

    @pytest.mark.unit
    async def test_list_minutes_with_pagination(self, service, mock_db, org_id):
        """list_minutes with skip/limit applies pagination."""
        mock_result = MagicMock()
        mock_scalars = MagicMock()
        mock_scalars.all.return_value = []
        mock_result.scalars.return_value = mock_scalars
        mock_db.execute.return_value = mock_result

        result = await service.list_minutes(org_id, skip=10, limit=5)

        assert result == []


# ============================================
# Update Minutes Tests
# ============================================


class TestUpdateMinutes:

    @pytest.mark.unit
    async def test_update_minutes_not_found(self, service, mock_db, org_id):
        """update_minutes returns None when minutes not found."""
        service.get_minutes = AsyncMock(return_value=None)

        data = MinutesUpdate(title="Updated Title")
        result = await service.update_minutes("nonexistent", org_id, data)

        assert result is None

    @pytest.mark.unit
    async def test_update_draft_minutes(self, service, mock_db, org_id):
        """update_minutes succeeds for draft minutes."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        data = MinutesUpdate(title="Updated Title")
        updated = await service.update_minutes(minutes.id, org_id, data)

        assert updated is not None
        assert minutes.title == "Updated Title"
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    async def test_update_rejected_minutes_resets_to_draft(
        self, service, mock_db, org_id
    ):
        """update_minutes on rejected minutes resets status to draft."""
        minutes = _make_minutes(
            status=MinutesStatus.REJECTED.value,
            rejected_at=datetime.now(timezone.utc),
            rejected_by=str(uuid4()),
            rejection_reason="Needs corrections",
        )
        service.get_minutes = AsyncMock(return_value=minutes)

        data = MinutesUpdate(title="Corrected Title")
        updated = await service.update_minutes(minutes.id, org_id, data)

        assert updated is not None
        assert minutes.status == MinutesStatus.DRAFT
        assert minutes.rejected_at is None
        assert minutes.rejected_by is None
        assert minutes.rejection_reason is None
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    async def test_update_approved_minutes_raises(self, service, mock_db, org_id):
        """update_minutes raises ValueError for approved minutes."""
        minutes = _make_minutes(status=MinutesStatus.APPROVED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        data = MinutesUpdate(title="Should Fail")
        with pytest.raises(ValueError, match="draft or rejected"):
            await service.update_minutes(minutes.id, org_id, data)

    @pytest.mark.unit
    async def test_update_submitted_minutes_raises(self, service, mock_db, org_id):
        """update_minutes raises ValueError for submitted minutes."""
        minutes = _make_minutes(status=MinutesStatus.SUBMITTED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        data = MinutesUpdate(title="Should Fail")
        with pytest.raises(ValueError, match="draft or rejected"):
            await service.update_minutes(minutes.id, org_id, data)

    @pytest.mark.unit
    async def test_update_clears_empty_event_id(self, service, mock_db, org_id):
        """update_minutes clears event_id when it is an empty string."""
        minutes = _make_minutes(
            status=MinutesStatus.DRAFT.value,
            event_id="some-event-id",
        )
        service.get_minutes = AsyncMock(return_value=minutes)

        data = MinutesUpdate(event_id="")
        await service.update_minutes(minutes.id, org_id, data)

        assert minutes.event_id is None

    @pytest.mark.unit
    async def test_rejects_null_title(self, service, mock_db, org_id):
        """update_minutes now routes through apply_updates instead of a
        blind setattr loop: an explicit null against title (NOT NULL)
        must raise a clean ValueError, not reach commit() and crash."""
        minutes = MeetingMinutes(
            id=str(uuid4()),
            organization_id=str(org_id),
            title="Old Title",
            meeting_type=MinutesMeetingType.BUSINESS.value,
            meeting_date=datetime(2026, 3, 1, tzinfo=timezone.utc),
            status=MinutesStatus.DRAFT.value,
        )
        service.get_minutes = AsyncMock(return_value=minutes)

        data = MinutesUpdate(title=None)
        with pytest.raises(ValueError, match="cannot be cleared"):
            await service.update_minutes(minutes.id, org_id, data)


# ============================================
# Delete Minutes Tests
# ============================================


class TestDeleteMinutes:

    @pytest.mark.unit
    async def test_delete_draft_minutes(self, service, mock_db, org_id):
        """delete_minutes succeeds for draft minutes."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)
        # No approval is on file for these minutes.
        mock_db.scalar = AsyncMock(return_value=None)
        # Before deleting, the service reads the carried-forward items and the
        # attachment paths; a draft with neither answers both with nothing.
        empty = MagicMock()
        empty.scalars.return_value.all.return_value = []
        mock_db.execute = AsyncMock(return_value=empty)

        result = await service.delete_minutes(minutes.id, org_id)

        assert result is True
        mock_db.delete.assert_awaited_once_with(minutes)
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    async def test_delete_not_found(self, service, mock_db, org_id):
        """delete_minutes returns False when minutes not found."""
        service.get_minutes = AsyncMock(return_value=None)

        result = await service.delete_minutes("nonexistent", org_id)

        assert result is False

    @pytest.mark.unit
    async def test_delete_approved_minutes_raises(self, service, mock_db, org_id):
        """delete_minutes raises ValueError for approved minutes."""
        minutes = _make_minutes(status=MinutesStatus.APPROVED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="draft"):
            await service.delete_minutes(minutes.id, org_id)

    @pytest.mark.unit
    async def test_delete_submitted_minutes_raises(self, service, mock_db, org_id):
        """delete_minutes raises ValueError for submitted minutes."""
        minutes = _make_minutes(status=MinutesStatus.SUBMITTED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="draft"):
            await service.delete_minutes(minutes.id, org_id)

    @pytest.mark.unit
    async def test_delete_rejected_minutes_raises(self, service, mock_db, org_id):
        """delete_minutes raises ValueError for rejected minutes."""
        minutes = _make_minutes(status=MinutesStatus.REJECTED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="draft"):
            await service.delete_minutes(minutes.id, org_id)


# ============================================
# Approval Workflow Tests
# ============================================


class TestStatusChangesLockTheRowFirst:
    """MM6-12: submit, recall, reject and a content save read the status
    without the row lock that approve and reopen take, so two of them racing
    could each pass a status check the other was about to falsify — a save
    landing in minutes already circulated to members, or a reject overwriting
    an approval and leaving its stamps behind. Each now locks the row before
    it reads the status (pitfall #27)."""

    def _track(self, service, records, minutes):
        events: list[str] = []

        async def lock(*_args, **_kwargs):
            events.append("lock")
            return object()

        async def read(*_args, **_kwargs):
            events.append("read")
            return minutes

        records.lock_minutes = AsyncMock(side_effect=lock)
        service.get_minutes = AsyncMock(side_effect=read)
        return events

    @pytest.mark.unit
    async def test_submit(self, service, records, org_id, user_id):
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        events = self._track(service, records, minutes)
        await service.submit_for_approval(minutes.id, org_id, user_id)
        assert events[:2] == ["lock", "read"]

    @pytest.mark.unit
    async def test_recall(self, service, records, org_id):
        minutes = _make_minutes(status=MinutesStatus.SUBMITTED.value)
        events = self._track(service, records, minutes)
        await service.recall_minutes(minutes.id, org_id)
        assert events[:2] == ["lock", "read"]

    @pytest.mark.unit
    async def test_reject(self, service, records, org_id, user_id):
        minutes = _make_minutes(status=MinutesStatus.SUBMITTED.value)
        events = self._track(service, records, minutes)
        await service.reject_minutes(minutes.id, org_id, user_id, "Wrong figures")
        assert events[:2] == ["lock", "read"]

    @pytest.mark.unit
    async def test_a_content_save(self, service, records, mock_db, org_id):
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        events = self._track(service, records, minutes)
        mock_db.scalar = AsyncMock(return_value=0)
        await service.update_minutes(minutes.id, org_id, MinutesUpdate(title="New"))
        assert events[:2] == ["lock", "read"]


class TestTheLockedRowIsTheOneRead:
    """Devin, on this pull request: ``_locked_minutes`` dropped the row its
    locked read returned. The session's identity map holds rows weakly, so the
    row could be freed at once, and the plain ``get_minutes`` that followed
    rebuilt it from the transaction's older snapshot (taken when the request
    authenticated). It could still read ``draft`` after a submit had committed.
    The locked row must still be alive while ``get_minutes`` runs, so that
    ``get_minutes`` returns that same, current object."""

    @pytest.mark.unit
    async def test_the_locked_row_is_held_while_the_minutes_are_read(
        self, service, records, org_id
    ):
        import gc
        import weakref

        class _Row:
            pass

        refs: list = []
        alive_during_read: list[bool] = []

        async def lock(*_args, **_kwargs):
            row = _Row()
            refs.append(weakref.ref(row))
            return row

        async def read(*_args, **_kwargs):
            gc.collect()
            alive_during_read.append(refs[0]() is not None)
            return _make_minutes(status=MinutesStatus.DRAFT.value)

        records.lock_minutes = AsyncMock(side_effect=lock)
        service.get_minutes = AsyncMock(side_effect=read)

        await service._locked_minutes("m1", org_id)

        assert alive_during_read == [True]


class TestTheEditedChildRowIsReadCurrent:
    """Devin, on this pull request: after the minutes lock, the motion or
    action item being edited was read plainly, from the transaction's snapshot.
    One another lock holder changed meanwhile would be read as it was before.
    Each is now a locking read by primary key, which reads the current row."""

    @staticmethod
    def _child_statement(mock_db):
        for call in mock_db.execute.await_args_list:
            statement = call.args[0]
            entities = {d.get("entity") for d in statement.column_descriptions}
            if entities & {Motion, ActionItem}:
                return statement
        raise AssertionError("no motion or action-item read")

    @pytest.mark.unit
    @pytest.mark.parametrize(
        "call",
        [
            lambda svc, mid, org: svc.update_motion(
                "m1", mid, org, MotionUpdate(motion_text="Buy more hose")
            ),
            lambda svc, mid, org: svc.delete_motion("m1", mid, org),
            lambda svc, mid, org: svc.update_action_item(
                "a1", mid, org, ActionItemUpdate(description="Order hose")
            ),
            lambda svc, mid, org: svc.delete_action_item("a1", mid, org),
        ],
        ids=[
            "update_motion",
            "delete_motion",
            "update_action_item",
            "delete_action_item",
        ],
    )
    async def test_the_child_read_is_a_locking_read(
        self, call, service, records, mock_db, org_id
    ):
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)
        result = MagicMock()
        result.scalar_one_or_none.return_value = None
        mock_db.execute.return_value = result

        await call(service, minutes.id, org_id)

        statement = self._child_statement(mock_db)
        assert statement._for_update_arg is not None


class TestMotionAndActionItemEditsLockTheRowFirst:
    """MM9-2: a motion or action-item edit checked the minutes' status from a
    plain read. Racing a submit or an approval, it could pass a draft check the
    other was about to falsify: a motion added to minutes already circulated,
    or an item's description changed after the approval snapshot was taken.
    Each now locks the minutes row before reading the status, as the status
    changes do (pitfall #27)."""

    _track = TestStatusChangesLockTheRowFirst._track

    @staticmethod
    def _found(mock_db, row):
        result = MagicMock()
        result.scalar_one_or_none.return_value = row
        mock_db.execute.return_value = result

    @pytest.mark.unit
    async def test_add_motion(self, service, records, mock_db, org_id):
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        events = self._track(service, records, minutes)
        self._found(mock_db, None)
        await service.add_motion(
            minutes.id, org_id, MotionCreate(motion_text="Buy hose", status="passed")
        )
        assert events[:2] == ["lock", "read"]

    @pytest.mark.unit
    async def test_update_motion(self, service, records, mock_db, org_id):
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        events = self._track(service, records, minutes)
        self._found(mock_db, None)
        await service.update_motion(
            "m1", minutes.id, org_id, MotionUpdate(motion_text="Buy more hose")
        )
        assert events[:2] == ["lock", "read"]

    @pytest.mark.unit
    async def test_delete_motion(self, service, records, mock_db, org_id):
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        events = self._track(service, records, minutes)
        self._found(mock_db, None)
        await service.delete_motion("m1", minutes.id, org_id)
        assert events[:2] == ["lock", "read"]

    @pytest.mark.unit
    async def test_add_action_item(self, service, records, org_id):
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        events = self._track(service, records, minutes)
        await service.add_action_item(
            minutes.id, org_id, ActionItemCreate(description="Order hose")
        )
        assert events[:2] == ["lock", "read"]

    @pytest.mark.unit
    async def test_update_action_item(self, service, records, mock_db, org_id):
        minutes = _make_minutes(status=MinutesStatus.SUBMITTED.value)
        events = self._track(service, records, minutes)
        self._found(mock_db, None)
        await service.update_action_item(
            "a1", minutes.id, org_id, ActionItemUpdate(description="Order hose")
        )
        assert events[:2] == ["lock", "read"]

    @pytest.mark.unit
    async def test_delete_action_item(self, service, records, mock_db, org_id):
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        events = self._track(service, records, minutes)
        self._found(mock_db, None)
        await service.delete_action_item("a1", minutes.id, org_id)
        assert events[:2] == ["lock", "read"]


class TestSubmitForApproval:

    @pytest.mark.unit
    async def test_submit_draft_minutes(self, service, mock_db, org_id, user_id):
        """submit_for_approval succeeds for draft minutes."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        result = await service.submit_for_approval(minutes.id, org_id, user_id)

        assert result is not None
        assert minutes.status == MinutesStatus.SUBMITTED
        assert minutes.submitted_by == str(user_id)
        assert minutes.submitted_at is not None
        assert minutes.rejected_at is None
        mock_db.commit.assert_awaited()

    @pytest.mark.unit
    async def test_submit_rejected_minutes(self, service, mock_db, org_id, user_id):
        """submit_for_approval succeeds for rejected minutes."""
        minutes = _make_minutes(
            status=MinutesStatus.REJECTED.value,
            rejected_at=datetime.now(timezone.utc),
            rejected_by=str(uuid4()),
            rejection_reason="Fix typos",
        )
        service.get_minutes = AsyncMock(return_value=minutes)

        submitted = await service.submit_for_approval(minutes.id, org_id, user_id)

        assert submitted is not None
        assert minutes.status == MinutesStatus.SUBMITTED
        assert minutes.rejected_at is None
        assert minutes.rejected_by is None
        assert minutes.rejection_reason is None

    @pytest.mark.unit
    async def test_submit_approved_minutes_raises(
        self, service, mock_db, org_id, user_id
    ):
        """submit_for_approval raises ValueError for approved minutes."""
        minutes = _make_minutes(status=MinutesStatus.APPROVED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="draft or rejected"):
            await service.submit_for_approval(minutes.id, org_id, user_id)

    @pytest.mark.unit
    async def test_submit_not_found(self, service, mock_db, org_id, user_id):
        """submit_for_approval returns None when minutes not found."""
        service.get_minutes = AsyncMock(return_value=None)

        result = await service.submit_for_approval("nonexistent", org_id, user_id)

        assert result is None


class TestApproveMinutes:

    @pytest.mark.unit
    async def test_approve_submitted_minutes(
        self, service, mock_db, org_id, user_id, records
    ):
        """approve_minutes succeeds for submitted minutes."""
        minutes = _make_minutes(status=MinutesStatus.SUBMITTED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        result = await service.approve_minutes(minutes.id, org_id, user_id)

        assert result is not None
        assert minutes.status == MinutesStatus.APPROVED
        assert minutes.approved_by == str(user_id)
        assert minutes.approved_at is not None
        mock_db.commit.assert_awaited()
        records.record_approval.assert_awaited_once_with(
            minutes, user_id, minutes.approved_at
        )

    @pytest.mark.unit
    async def test_only_open_items_are_emailed_on_approval(
        self, service, org_id, user_id, monkeypatch
    ):
        """MM6-13: re-approving reopened minutes emailed every assignee about
        every item again, finished and cancelled ones included. Approval tells
        an assignee what they still have to do."""
        sent = AsyncMock(return_value=0)
        monkeypatch.setattr(
            "app.services.minutes_notifications.notify_action_item_assignees", sent
        )
        items = [
            MagicMock(status=status)
            for status in (
                "pending",
                "in_progress",
                "overdue",
                "completed",
                "cancelled",
            )
        ]
        minutes = _make_minutes(
            status=MinutesStatus.SUBMITTED.value, action_items=items
        )
        service.get_minutes = AsyncMock(return_value=minutes)

        await service.approve_minutes(minutes.id, org_id, user_id)

        emailed = sent.await_args.args[2]
        assert [i.status for i in emailed] == ["pending", "in_progress", "overdue"]

    @pytest.mark.unit
    async def test_adoption_times_are_whole_seconds(
        self, service, mock_db, org_id, user_id
    ):
        """MySQL rounds a stored fraction and the snapshot truncates it."""
        from app.schemas.minute import MinutesAdopt

        fractional = datetime(2026, 11, 5, 1, 0, 0, 700000, tzinfo=timezone.utc)
        minutes = _make_minutes(status=MinutesStatus.SUBMITTED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        await service.approve_minutes(
            minutes.id, org_id, user_id, MinutesAdopt(adopted_on=fractional)
        )

        assert minutes.approved_at.microsecond == 0
        assert minutes.adopted_on == fractional.replace(microsecond=0)

        minutes = _make_minutes(status=MinutesStatus.SUBMITTED.value)
        service.get_minutes = AsyncMock(return_value=minutes)
        await service.approve_minutes(minutes.id, org_id, user_id)
        assert minutes.adopted_on == minutes.approved_at

    @pytest.mark.unit
    async def test_approve_draft_minutes_raises(
        self, service, mock_db, org_id, user_id
    ):
        """approve_minutes raises ValueError for draft minutes."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="submitted"):
            await service.approve_minutes(minutes.id, org_id, user_id)

    @pytest.mark.unit
    async def test_self_approval_is_rejected(self, service, mock_db, org_id, user_id):
        """Separation of duties: the person who submitted the minutes
        cannot also be the one who approves them (matches the shared
        assert_different_person guard already used for finance/skills/
        admin-hours approvals)."""
        minutes = _make_minutes(
            status=MinutesStatus.SUBMITTED.value, submitted_by=str(user_id)
        )
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="cannot approve your own"):
            await service.approve_minutes(minutes.id, org_id, user_id)

        assert minutes.status == MinutesStatus.SUBMITTED.value

    @pytest.mark.unit
    async def test_a_different_approver_succeeds(
        self, service, mock_db, org_id, user_id
    ):
        minutes = _make_minutes(
            status=MinutesStatus.SUBMITTED.value, submitted_by=str(uuid4())
        )
        service.get_minutes = AsyncMock(return_value=minutes)

        result = await service.approve_minutes(minutes.id, org_id, user_id)

        assert result is not None
        assert minutes.status == MinutesStatus.APPROVED

    @pytest.mark.unit
    async def test_approve_already_approved_raises(
        self, service, mock_db, org_id, user_id
    ):
        """approve_minutes raises ValueError for already approved minutes."""
        minutes = _make_minutes(status=MinutesStatus.APPROVED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="submitted"):
            await service.approve_minutes(minutes.id, org_id, user_id)

    @pytest.mark.unit
    async def test_approve_not_found(self, service, mock_db, org_id, user_id):
        """approve_minutes returns None when minutes not found."""
        service.get_minutes = AsyncMock(return_value=None)

        result = await service.approve_minutes("nonexistent", org_id, user_id)

        assert result is None


class TestRejectMinutes:

    @pytest.mark.unit
    async def test_reject_submitted_minutes(self, service, mock_db, org_id, user_id):
        """reject_minutes succeeds for submitted minutes."""
        minutes = _make_minutes(status=MinutesStatus.SUBMITTED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        result = await service.reject_minutes(
            minutes.id, org_id, user_id, "Needs more detail"
        )

        assert result is not None
        assert minutes.status == MinutesStatus.REJECTED
        assert minutes.rejected_by == str(user_id)
        assert minutes.rejected_at is not None
        assert minutes.rejection_reason == "Needs more detail"
        mock_db.commit.assert_awaited()

    @pytest.mark.unit
    async def test_reject_draft_minutes_raises(self, service, mock_db, org_id, user_id):
        """reject_minutes raises ValueError for draft minutes."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="submitted"):
            await service.reject_minutes(minutes.id, org_id, user_id, "No reason")

    @pytest.mark.unit
    async def test_reject_not_found(self, service, mock_db, org_id, user_id):
        """reject_minutes returns None when minutes not found."""
        service.get_minutes = AsyncMock(return_value=None)

        result = await service.reject_minutes(
            "nonexistent", org_id, user_id, "No reason"
        )

        assert result is None


class TestReopenMinutes:
    """MM-17: approved minutes are corrected by reopening them to draft."""

    @pytest.mark.unit
    async def test_reopen_returns_approved_minutes_to_draft(
        self, service, mock_db, org_id, records
    ):
        approver, submitter = str(uuid4()), str(uuid4())
        approved_at = datetime(2026, 9, 1, 12, 0, tzinfo=timezone.utc)
        minutes = _make_minutes(
            status=MinutesStatus.APPROVED.value,
            approved_by=approver,
            approved_at=approved_at,
            submitted_by=submitter,
            submitted_at=approved_at,
        )
        service.get_minutes = AsyncMock(return_value=minutes)
        no_public_copy = MagicMock()
        no_public_copy.scalar_one_or_none.return_value = None
        mock_db.execute.return_value = no_public_copy

        result = await service.reopen_minutes(minutes.id, org_id)

        assert result is not None
        reopened, prior = result
        assert reopened is minutes
        assert minutes.status == MinutesStatus.DRAFT
        assert minutes.approved_by is None
        assert minutes.approved_at is None
        assert minutes.submitted_by is None
        assert prior == {
            "previous_approved_by": approver,
            "previous_approved_at": approved_at.isoformat(),
            "previous_submitted_by": submitter,
        }
        mock_db.commit.assert_awaited()
        records.supersede_on_reopen.assert_awaited_once()

    @pytest.mark.unit
    @pytest.mark.parametrize(
        "status",
        [
            MinutesStatus.DRAFT.value,
            MinutesStatus.SUBMITTED.value,
            MinutesStatus.REJECTED.value,
        ],
    )
    async def test_only_approved_minutes_can_be_reopened(
        self, service, mock_db, org_id, status
    ):
        minutes = _make_minutes(status=status)
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="approved"):
            await service.reopen_minutes(minutes.id, org_id)
        mock_db.commit.assert_not_awaited()

    @pytest.mark.unit
    async def test_reopen_not_found(self, service, org_id):
        service.get_minutes = AsyncMock(return_value=None)
        assert await service.reopen_minutes("nope", org_id) is None


# ============================================
# Motion CRUD Tests
# ============================================


class TestAddMotion:

    @pytest.mark.unit
    async def test_add_motion_to_draft_minutes(self, service, mock_db, org_id):
        """add_motion succeeds for draft minutes."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        data = MotionCreate(
            motion_text="Motion to approve treasurer report",
            moved_by="John Doe",
            seconded_by="Jane Smith",
            status="passed",
            votes_for=8,
            votes_against=1,
            votes_abstain=0,
            order=0,
        )

        result = await service.add_motion(minutes.id, org_id, data)

        assert result is not None
        mock_db.add.assert_called_once()
        mock_db.commit.assert_awaited_once()
        mock_db.refresh.assert_awaited_once()

    @pytest.mark.unit
    async def test_add_motion_to_rejected_minutes(self, service, mock_db, org_id):
        """add_motion succeeds for rejected minutes."""
        minutes = _make_minutes(status=MinutesStatus.REJECTED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        data = MotionCreate(
            motion_text="Additional motion",
            status="passed",
            order=1,
        )

        result = await service.add_motion(minutes.id, org_id, data)

        assert result is not None

    @pytest.mark.unit
    async def test_add_motion_to_approved_minutes_raises(
        self, service, mock_db, org_id
    ):
        """add_motion raises ValueError for approved minutes."""
        minutes = _make_minutes(status=MinutesStatus.APPROVED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        data = MotionCreate(
            motion_text="Late motion",
            status="passed",
            order=0,
        )

        with pytest.raises(ValueError, match="draft or rejected"):
            await service.add_motion(minutes.id, org_id, data)

    @pytest.mark.unit
    async def test_add_motion_not_found(self, service, mock_db, org_id):
        """add_motion returns None when minutes not found."""
        service.get_minutes = AsyncMock(return_value=None)

        data = MotionCreate(
            motion_text="Motion",
            status="passed",
            order=0,
        )

        result = await service.add_motion("nonexistent", org_id, data)

        assert result is None


class TestUpdateMotion:

    @pytest.mark.unit
    async def test_update_motion_success(self, service, mock_db, org_id):
        """update_motion succeeds for draft minutes with an existing motion."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        motion = _make_motion(minutes_id=minutes.id)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = motion
        mock_db.execute.return_value = mock_result

        data = MotionUpdate(motion_text="Updated motion text")
        result = await service.update_motion(motion.id, minutes.id, org_id, data)

        assert result is not None
        assert motion.motion_text == "Updated motion text"
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    async def test_update_motion_status_conversion(self, service, mock_db, org_id):
        """update_motion properly converts status string to MotionStatus enum."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        motion = _make_motion(minutes_id=minutes.id, status=MotionStatus.PASSED)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = motion
        mock_db.execute.return_value = mock_result

        data = MotionUpdate(status="tabled")
        result = await service.update_motion(motion.id, minutes.id, org_id, data)

        assert result is not None
        assert motion.status == MotionStatus.TABLED

    @pytest.mark.unit
    async def test_update_motion_approved_minutes_raises(
        self, service, mock_db, org_id
    ):
        """update_motion raises ValueError for approved minutes."""
        minutes = _make_minutes(status=MinutesStatus.APPROVED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        data = MotionUpdate(motion_text="Should fail")
        with pytest.raises(ValueError, match="draft or rejected"):
            await service.update_motion("motion-id", minutes.id, org_id, data)

    @pytest.mark.unit
    async def test_update_motion_not_found(self, service, mock_db, org_id):
        """update_motion returns None when motion does not exist."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = None
        mock_db.execute.return_value = mock_result

        data = MotionUpdate(motion_text="Update nonexistent")
        result = await service.update_motion("nonexistent", minutes.id, org_id, data)

        assert result is None

    @pytest.mark.unit
    async def test_update_motion_minutes_not_found(self, service, mock_db, org_id):
        """update_motion returns None when minutes not found."""
        service.get_minutes = AsyncMock(return_value=None)

        data = MotionUpdate(motion_text="No minutes")
        result = await service.update_motion("motion-id", "bad-id", org_id, data)

        assert result is None

    @pytest.mark.unit
    async def test_rejects_null_motion_text(self, service, mock_db, org_id):
        """update_motion now routes through apply_updates instead of a
        blind setattr loop: an explicit null against motion_text (NOT
        NULL) must raise a clean ValueError."""

        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        motion = Motion(
            id=str(uuid4()), minutes_id=minutes.id, motion_text="Original text"
        )
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = motion
        mock_db.execute.return_value = mock_result

        data = MotionUpdate(motion_text=None)
        with pytest.raises(ValueError, match="cannot be cleared"):
            await service.update_motion(motion.id, minutes.id, org_id, data)


class TestDeleteMotion:

    @pytest.mark.unit
    async def test_delete_motion_success(self, service, mock_db, org_id):
        """delete_motion succeeds for draft minutes with existing motion."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        motion = _make_motion(minutes_id=minutes.id)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = motion
        mock_db.execute.return_value = mock_result

        result = await service.delete_motion(motion.id, minutes.id, org_id)

        assert result is True
        mock_db.delete.assert_awaited_once_with(motion)
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    async def test_delete_motion_approved_minutes_raises(
        self, service, mock_db, org_id
    ):
        """delete_motion raises ValueError for approved minutes."""
        minutes = _make_minutes(status=MinutesStatus.APPROVED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="draft or rejected"):
            await service.delete_motion("motion-id", minutes.id, org_id)

    @pytest.mark.unit
    async def test_delete_motion_not_found(self, service, mock_db, org_id):
        """delete_motion returns False when motion does not exist."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = None
        mock_db.execute.return_value = mock_result

        result = await service.delete_motion("nonexistent", minutes.id, org_id)

        assert result is False

    @pytest.mark.unit
    async def test_delete_motion_minutes_not_found(self, service, mock_db, org_id):
        """delete_motion returns False when minutes not found."""
        service.get_minutes = AsyncMock(return_value=None)

        result = await service.delete_motion("motion-id", "bad-id", org_id)

        assert result is False


# ============================================
# Action Item CRUD Tests
# ============================================


class TestAddActionItem:

    @pytest.mark.unit
    async def test_add_action_item_success(self, service, mock_db, org_id):
        """add_action_item succeeds when minutes exist."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        data = ActionItemCreate(
            description="Order new equipment",
            assignee_name="Captain Jones",
            priority="high",
            due_date=datetime(2026, 4, 15, tzinfo=timezone.utc),
        )

        result = await service.add_action_item(minutes.id, org_id, data)

        assert result is not None
        mock_db.add.assert_called_once()
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    async def test_add_action_item_not_found(self, service, mock_db, org_id):
        """add_action_item returns None when minutes not found."""
        service.get_minutes = AsyncMock(return_value=None)

        data = ActionItemCreate(
            description="Order new equipment",
            priority="medium",
        )

        result = await service.add_action_item("nonexistent", org_id, data)

        assert result is None

    @pytest.mark.unit
    async def test_add_action_item_to_approved_minutes_is_refused(
        self, service, mock_db, org_id
    ):
        """MM6-18: the approved version includes its action items."""
        minutes = _make_minutes(status=MinutesStatus.APPROVED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="Reopen them to add an action item"):
            await service.add_action_item(
                minutes.id, org_id, ActionItemCreate(description="Follow up")
            )

        mock_db.add.assert_not_called()


class TestUpdateActionItem:

    @pytest.mark.unit
    async def test_update_action_item_on_draft_minutes(self, service, mock_db, org_id):
        """update_action_item allows all fields on draft minutes."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        item = _make_action_item(minutes_id=minutes.id)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute.return_value = mock_result

        data = ActionItemUpdate(
            description="Updated description",
            priority="urgent",
            assignee_name="New Person",
        )

        result = await service.update_action_item(item.id, minutes.id, org_id, data)

        assert result is not None
        assert item.description == "Updated description"
        assert item.priority == ActionItemPriority.URGENT
        assert item.assignee_name == "New Person"
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    async def test_update_action_item_on_approved_minutes_restricts_fields(
        self, service, mock_db, org_id
    ):
        """update_action_item on approved minutes only allows status and completion_notes."""
        minutes = _make_minutes(status=MinutesStatus.APPROVED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        item = _make_action_item(
            minutes_id=minutes.id,
            description="Original description",
            assignee_name="Original Person",
        )
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute.return_value = mock_result

        data = ActionItemUpdate(
            description="Should be ignored",
            status="completed",
            completion_notes="Done",
        )

        result = await service.update_action_item(item.id, minutes.id, org_id, data)

        assert result is not None
        # description should NOT be updated on approved minutes
        assert item.description == "Original description"
        # status and completion_notes should be updated
        assert item.status == MinutesActionItemStatus.COMPLETED
        assert item.completion_notes == "Done"
        assert item.completed_at is not None

    @pytest.mark.unit
    async def test_update_action_item_mark_completed_sets_timestamp(
        self, service, mock_db, org_id
    ):
        """Marking an action item as completed sets completed_at."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        item = _make_action_item(minutes_id=minutes.id, completed_at=None)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute.return_value = mock_result

        data = ActionItemUpdate(status="completed")
        updated = await service.update_action_item(item.id, minutes.id, org_id, data)

        assert updated is not None
        assert item.status == MinutesActionItemStatus.COMPLETED
        assert item.completed_at is not None

    @pytest.mark.unit
    async def test_reopening_completed_item_clears_completed_at(
        self, service, mock_db, org_id
    ):
        """Moving an item out of COMPLETED clears its stale completion date."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        item = _make_action_item(
            minutes_id=minutes.id,
            status=MinutesActionItemStatus.COMPLETED,
            completed_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        )
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute.return_value = mock_result

        data = ActionItemUpdate(status="in_progress")
        await service.update_action_item(item.id, minutes.id, org_id, data)

        assert item.status == MinutesActionItemStatus.IN_PROGRESS
        assert item.completed_at is None

    @pytest.mark.unit
    async def test_resaving_a_completed_item_keeps_its_completion_date(
        self, service, mock_db, org_id
    ):
        """MM9-1: the action-items editor sends the status with every save, so
        editing a done item's notes re-sent "completed". That re-stamped
        completed_at with the time of the edit, moving the date the work was
        recorded as finished."""
        minutes = _make_minutes(status=MinutesStatus.APPROVED.value)
        service.get_minutes = AsyncMock(return_value=minutes)
        finished = datetime(2026, 1, 1, tzinfo=timezone.utc)
        item = _make_action_item(
            minutes_id=minutes.id,
            status=MinutesActionItemStatus.COMPLETED,
            completed_at=finished,
        )
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute.return_value = mock_result

        data = ActionItemUpdate(status="completed", completion_notes="Receipt filed")
        await service.update_action_item(item.id, minutes.id, org_id, data)

        assert item.completion_notes == "Receipt filed"
        assert item.completed_at == finished

    @pytest.mark.unit
    async def test_clearing_the_assignee_clears_the_stored_name(
        self, service, mock_db, org_id
    ):
        """MM9-4: the stored name is the assignee's, read from the member when
        the id was set. Clearing the id left it, so the item still read
        "Assigned to: John Doe" to nobody in particular."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)
        item = _make_action_item(minutes_id=minutes.id)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute.return_value = mock_result

        await service.update_action_item(
            item.id, minutes.id, org_id, ActionItemUpdate(assignee_id=None)
        )

        assert item.assignee_id is None
        assert item.assignee_name is None

    @pytest.mark.unit
    async def test_resending_no_assignee_keeps_a_free_text_name(
        self, service, mock_db, org_id
    ):
        """Devin, on this pull request: an item assigned by free text alone has
        no id. A save that resends ``assignee_id: null`` without the name is
        not clearing a member, so the free-text name must stay."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)
        item = _make_action_item(minutes_id=minutes.id)
        item.assignee_id = None
        item.assignee_name = "County fire marshal"
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute.return_value = mock_result

        await service.update_action_item(
            item.id,
            minutes.id,
            org_id,
            ActionItemUpdate(assignee_id=None, notes="Called them"),
        )

        assert item.assignee_name == "County fire marshal"

    @pytest.mark.unit
    async def test_clearing_the_assignee_keeps_a_name_sent_with_it(
        self, service, mock_db, org_id
    ):
        """A name sent beside the cleared id is a free-text assignee."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)
        item = _make_action_item(minutes_id=minutes.id)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute.return_value = mock_result

        await service.update_action_item(
            item.id,
            minutes.id,
            org_id,
            ActionItemUpdate(assignee_id=None, assignee_name="County fire marshal"),
        )

        assert item.assignee_id is None
        assert item.assignee_name == "County fire marshal"

    @pytest.mark.unit
    async def test_update_action_item_not_found(self, service, mock_db, org_id):
        """update_action_item returns None when action item not found."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = None
        mock_db.execute.return_value = mock_result

        data = ActionItemUpdate(description="No item")
        result = await service.update_action_item(
            "nonexistent", minutes.id, org_id, data
        )

        assert result is None

    @pytest.mark.unit
    async def test_reassigning_to_a_foreign_assignee_is_rejected(
        self, service, mock_db, org_id
    ):
        """MM-4 (XC-1): update_action_item now validates a reassigned
        assignee_id, matching add_action_item's existing check."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        item = _make_action_item(minutes_id=minutes.id)
        item_result = MagicMock()
        item_result.scalar_one_or_none.return_value = item
        org_check_result = MagicMock()
        org_check_result.scalar_one_or_none.return_value = None  # not in org
        mock_db.execute = AsyncMock(side_effect=[item_result, org_check_result])

        data = ActionItemUpdate(assignee_id=str(uuid4()))
        with pytest.raises(ValueError, match="Invalid"):
            await service.update_action_item(item.id, minutes.id, org_id, data)

    @pytest.mark.unit
    async def test_rejects_null_description(self, service, mock_db, org_id):
        """update_action_item now routes through apply_updates instead of
        a blind setattr loop: an explicit null against description (NOT
        NULL) must raise a clean ValueError."""
        from app.models.minute import ActionItem

        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        item = ActionItem(
            id=str(uuid4()), minutes_id=minutes.id, description="Original description"
        )
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute.return_value = mock_result

        data = ActionItemUpdate(description=None)
        with pytest.raises(ValueError, match="cannot be cleared"):
            await service.update_action_item(item.id, minutes.id, org_id, data)

    @pytest.mark.unit
    async def test_update_action_item_minutes_not_found(self, service, mock_db, org_id):
        """update_action_item returns None when minutes not found."""
        service.get_minutes = AsyncMock(return_value=None)

        data = ActionItemUpdate(description="No minutes")
        result = await service.update_action_item(
            "item-id", "bad-minutes", org_id, data
        )

        assert result is None


class TestDeleteActionItem:

    @pytest.mark.unit
    async def test_delete_action_item_success(self, service, mock_db, org_id):
        """delete_action_item succeeds for draft minutes."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        item = _make_action_item(minutes_id=minutes.id)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute.return_value = mock_result

        result = await service.delete_action_item(item.id, minutes.id, org_id)

        assert result is True
        mock_db.delete.assert_awaited_once_with(item)
        mock_db.commit.assert_awaited_once()

    @pytest.mark.unit
    async def test_delete_action_item_approved_minutes_raises(
        self, service, mock_db, org_id
    ):
        """delete_action_item raises ValueError for approved minutes."""
        minutes = _make_minutes(status=MinutesStatus.APPROVED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        with pytest.raises(ValueError, match="draft or rejected"):
            await service.delete_action_item("item-id", minutes.id, org_id)

    @pytest.mark.unit
    async def test_delete_action_item_not_found(self, service, mock_db, org_id):
        """delete_action_item returns False when item not found."""
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = None
        mock_db.execute.return_value = mock_result

        result = await service.delete_action_item("nonexistent", minutes.id, org_id)

        assert result is False

    @pytest.mark.unit
    async def test_delete_action_item_minutes_not_found(self, service, mock_db, org_id):
        """delete_action_item returns False when minutes not found."""
        service.get_minutes = AsyncMock(return_value=None)

        result = await service.delete_action_item("item-id", "bad-id", org_id)

        assert result is False

    @pytest.mark.unit
    async def test_delete_action_item_on_rejected_minutes(
        self, service, mock_db, org_id
    ):
        """delete_action_item succeeds on rejected minutes."""
        minutes = _make_minutes(status=MinutesStatus.REJECTED.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        item = _make_action_item(minutes_id=minutes.id)
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = item
        mock_db.execute.return_value = mock_result

        result = await service.delete_action_item(item.id, minutes.id, org_id)

        assert result is True


# ============================================
# Stats Tests
# ============================================


class TestGetStats:
    @pytest.fixture(autouse=True)
    def _department_timezone(self):
        # "This month" is a month on the department's calendar.
        with patch(
            "app.services.minute_service.resolve_scheduling_timezone",
            AsyncMock(return_value=ZoneInfo("America/Chicago")),
        ):
            yield

    @pytest.mark.unit
    async def test_get_stats_returns_all_fields(self, service, mock_db, org_id):
        """get_stats returns total, this_month, open_action_items, pending_approval."""
        # Mock 4 sequential execute calls for: total, this_month, open_items, pending
        total_result = MagicMock()
        total_result.scalar.return_value = 25

        this_month_result = MagicMock()
        this_month_result.scalar.return_value = 3

        open_items_result = MagicMock()
        open_items_result.scalar.return_value = 7

        pending_result = MagicMock()
        pending_result.scalar.return_value = 2

        mock_db.execute = AsyncMock(
            side_effect=[
                total_result,
                this_month_result,
                open_items_result,
                pending_result,
            ]
        )

        result = await service.get_stats(org_id)

        assert result["total"] == 25
        assert result["this_month"] == 3
        assert result["open_action_items"] == 7
        assert result["pending_approval"] == 2

    @pytest.mark.unit
    async def test_get_stats_handles_none_scalars(self, service, mock_db, org_id):
        """get_stats converts None scalars to 0."""
        none_result = MagicMock()
        none_result.scalar.return_value = None

        mock_db.execute = AsyncMock(return_value=none_result)

        result = await service.get_stats(org_id)

        assert result["total"] == 0
        assert result["this_month"] == 0
        assert result["open_action_items"] == 0
        assert result["pending_approval"] == 0


# ============================================
# Cross-Module Bridge Tests
# ============================================


class TestCreateFromMeeting:
    @pytest.fixture(autouse=True)
    def _department_timezone(self):
        # The meeting's date and time are read on the department's calendar;
        # the review install's department is in Chicago.
        with patch(
            "app.services.minute_service.resolve_scheduling_timezone",
            AsyncMock(return_value=ZoneInfo("America/Chicago")),
        ):
            yield

    @pytest.mark.unit
    async def test_meeting_time_is_read_on_the_department_clock(
        self, service, mock_db, org_id, user_id
    ):
        """W51-1: a 7 PM meeting on 10 March was stored as 19:00 UTC and
        shown as 2 PM in Chicago."""
        mock_meeting = MagicMock(
            title="March Business Meeting",
            meeting_type="business",
            meeting_date=date(2026, 3, 10),
            start_time=dt_time(19, 0),
            attendees=[],
            event_id=None,
        )
        mock_db.execute.return_value = MagicMock(
            scalar_one_or_none=MagicMock(return_value=mock_meeting)
        )

        await service.create_from_meeting(uuid4(), org_id, user_id)

        created = mock_db.add.call_args[0][0]
        # CDT (UTC-5) is in force from 8 March 2026.
        assert created.meeting_date == datetime(2026, 3, 11, 0, 0, tzinfo=timezone.utc)

    @pytest.mark.unit
    async def test_meeting_with_no_time_stays_on_its_own_date(
        self, service, mock_db, org_id, user_id
    ):
        """W51-1: a meeting with only a date was stored at UTC midnight,
        which in Chicago is the evening before."""
        mock_meeting = MagicMock(
            title="October Business Meeting",
            meeting_type="business",
            meeting_date=date(2026, 10, 1),
            start_time=None,
            attendees=[],
            event_id=None,
        )
        mock_db.execute.return_value = MagicMock(
            scalar_one_or_none=MagicMock(return_value=mock_meeting)
        )

        await service.create_from_meeting(uuid4(), org_id, user_id)

        created = mock_db.add.call_args[0][0]
        local = created.meeting_date.astimezone(ZoneInfo("America/Chicago"))
        assert local.date() == date(2026, 10, 1)

    @pytest.mark.unit
    @pytest.mark.parametrize(
        ("meeting_type", "expected", "first_section"),
        [
            ("executive", MinutesMeetingType.EXECUTIVE, DEFAULT_EXECUTIVE_SECTIONS),
            ("trustee", MinutesMeetingType.TRUSTEE, DEFAULT_TRUSTEE_SECTIONS),
            ("annual", MinutesMeetingType.ANNUAL, DEFAULT_ANNUAL_SECTIONS),
            ("board", MinutesMeetingType.BOARD, DEFAULT_BUSINESS_SECTIONS),
        ],
    )
    async def test_each_meeting_type_keeps_its_own_minutes_type(
        self, service, mock_db, org_id, user_id, meeting_type, expected, first_section
    ):
        """W51-4: an executive meeting's minutes must stay executive — typed
        "business" they would be readable by every member once approved."""
        mock_meeting = MagicMock(
            title="Closed session",
            meeting_type=meeting_type,
            meeting_date=date(2026, 10, 1),
            start_time=None,
            attendees=[],
            event_id=None,
        )
        mock_db.execute.return_value = MagicMock(
            scalar_one_or_none=MagicMock(return_value=mock_meeting)
        )

        await service.create_from_meeting(uuid4(), org_id, user_id)

        created = mock_db.add.call_args[0][0]
        assert created.meeting_type == expected
        assert [s["key"] for s in created.sections] == [s["key"] for s in first_section]

    @pytest.mark.unit
    async def test_create_from_meeting_success(self, service, mock_db, org_id, user_id):
        """create_from_meeting creates minutes pre-populated from a Meeting."""
        meeting_id = uuid4()

        # Mock the Meeting model
        mock_meeting = MagicMock()
        mock_meeting.id = str(meeting_id)
        mock_meeting.organization_id = str(org_id)
        mock_meeting.title = "March Business Meeting"
        mock_meeting.meeting_type = "business"
        mock_meeting.meeting_date = datetime(2026, 3, 10).date()
        mock_meeting.start_time = datetime(2026, 3, 10, 19, 0).time()
        mock_meeting.location = "Station 1"
        mock_meeting.called_by = "Chief Smith"
        mock_meeting.agenda = "Discuss budget"
        mock_meeting.event_id = None
        mock_meeting.attendees = []

        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = mock_meeting
        mock_db.execute.return_value = mock_result

        with patch(
            "app.services.minute_service.generate_uuid", return_value="gen-uuid"
        ):
            result = await service.create_from_meeting(meeting_id, org_id, user_id)

        assert result is not None
        mock_db.add.assert_called_once()
        mock_db.commit.assert_awaited_once()

        # Verify the created MeetingMinutes object
        created = mock_db.add.call_args[0][0]
        assert isinstance(created, MeetingMinutes)
        assert created.title == "Minutes: March Business Meeting"
        assert created.meeting_type == MinutesMeetingType.BUSINESS
        assert created.location == "Station 1"
        assert created.called_by == "Chief Smith"
        assert created.status == MinutesStatus.DRAFT
        assert created.created_by == str(user_id)

    @pytest.mark.unit
    async def test_create_from_meeting_not_found(
        self, service, mock_db, org_id, user_id
    ):
        """create_from_meeting returns None when meeting does not exist."""
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = None
        mock_db.execute.return_value = mock_result

        result = await service.create_from_meeting(uuid4(), org_id, user_id)

        assert result is None

    @pytest.mark.unit
    async def test_create_from_meeting_with_attendees(
        self, service, mock_db, org_id, user_id
    ):
        """create_from_meeting populates attendees from meeting attendees,
        named as each member goes by."""
        meeting_id = uuid4()

        # Mock attendee
        mock_attendee = MagicMock()
        mock_attendee.user_id = str(uuid4())
        mock_attendee.present = True
        mock_attendee.excused = False

        mock_user = User(
            first_name="John", last_name="Doe", preferred_name="Jack", username="jdoe"
        )

        mock_meeting = MagicMock()
        mock_meeting.id = str(meeting_id)
        mock_meeting.organization_id = str(org_id)
        mock_meeting.title = "Meeting with Attendees"
        mock_meeting.meeting_type = "business"
        mock_meeting.meeting_date = datetime(2026, 3, 10).date()
        mock_meeting.start_time = datetime(2026, 3, 10, 19, 0).time()
        mock_meeting.location = "Station 1"
        mock_meeting.called_by = None
        mock_meeting.agenda = None
        mock_meeting.event_id = None
        mock_meeting.attendees = [mock_attendee]

        # First execute returns the meeting, second returns the user
        meeting_result = MagicMock()
        meeting_result.scalar_one_or_none.return_value = mock_meeting

        user_result = MagicMock()
        user_result.scalar_one_or_none.return_value = mock_user

        mock_db.execute = AsyncMock(side_effect=[meeting_result, user_result])

        with patch(
            "app.services.minute_service.generate_uuid", return_value="gen-uuid"
        ):
            result = await service.create_from_meeting(meeting_id, org_id, user_id)

        assert result is not None
        created = mock_db.add.call_args[0][0]
        assert len(created.attendees) == 1
        assert created.attendees[0]["name"] == "Jack Doe"
        assert created.attendees[0]["present"] is True

    @pytest.mark.unit
    async def test_create_from_meeting_scopes_attendee_name_lookup_to_org(
        self, service, mock_db, org_id, user_id
    ):
        """MM-16: att.user_id comes off an already org-scoped MeetingAttendee
        row today (every write path onto it validates membership first), but
        the name lookup must not rely on that being the only guard — a
        future write path that skipped it would otherwise leak a cross-org
        member's name into the copied minutes (pitfall 14a), same shape as
        MM-14's waiver/grantor lookups."""
        meeting_id = uuid4()

        mock_attendee = MagicMock()
        mock_attendee.user_id = str(uuid4())
        mock_attendee.present = True
        mock_attendee.excused = False

        mock_meeting = MagicMock()
        mock_meeting.id = str(meeting_id)
        mock_meeting.organization_id = str(org_id)
        mock_meeting.title = "Meeting with Attendees"
        mock_meeting.meeting_type = "business"
        mock_meeting.meeting_date = datetime(2026, 3, 10).date()
        mock_meeting.start_time = datetime(2026, 3, 10, 19, 0).time()
        mock_meeting.location = "Station 1"
        mock_meeting.called_by = None
        mock_meeting.agenda = None
        mock_meeting.event_id = None
        mock_meeting.attendees = [mock_attendee]

        meeting_result = MagicMock()
        meeting_result.scalar_one_or_none.return_value = mock_meeting

        captured_where = []
        user_result = MagicMock()
        user_result.scalar_one_or_none.return_value = None

        async def _execute(stmt):
            captured_where.append(
                str(stmt.whereclause.compile(compile_kwargs={"literal_binds": True}))
            )
            return meeting_result if len(captured_where) == 1 else user_result

        mock_db.execute = AsyncMock(side_effect=_execute)

        with patch(
            "app.services.minute_service.generate_uuid", return_value="gen-uuid"
        ):
            await service.create_from_meeting(meeting_id, org_id, user_id)

        # captured_where[0] is the Meeting fetch (already asserted org-scoped
        # elsewhere); captured_where[1] is the attendee name lookup this
        # finding is about.
        assert len(captured_where) == 2
        assert "organization_id" in captured_where[1]

    @pytest.mark.unit
    async def test_create_from_meeting_special_type(
        self, service, mock_db, org_id, user_id
    ):
        """create_from_meeting maps 'special' meeting type correctly."""
        meeting_id = uuid4()

        mock_meeting = MagicMock()
        mock_meeting.id = str(meeting_id)
        mock_meeting.organization_id = str(org_id)
        mock_meeting.title = "Emergency Special Meeting"
        mock_meeting.meeting_type = "special"
        mock_meeting.meeting_date = datetime(2026, 3, 10).date()
        mock_meeting.start_time = None
        mock_meeting.location = None
        mock_meeting.called_by = None
        mock_meeting.agenda = None
        mock_meeting.event_id = None
        mock_meeting.attendees = []

        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = mock_meeting
        mock_db.execute.return_value = mock_result

        with patch(
            "app.services.minute_service.generate_uuid", return_value="gen-uuid"
        ):
            from_meeting = await service.create_from_meeting(
                meeting_id, org_id, user_id
            )

        assert from_meeting is not None
        created = mock_db.add.call_args[0][0]
        assert created.meeting_type == MinutesMeetingType.SPECIAL
        # Special meetings should use special sections
        section_keys = [s["key"] for s in created.sections]
        assert "purpose" in section_keys


# ============================================
# Workflow Integration Tests
# ============================================


class TestWorkflowTransitions:
    """Test the full approval workflow: draft -> submitted -> approved/rejected."""

    @pytest.mark.unit
    async def test_full_approval_flow(self, service, mock_db, org_id, user_id):
        """Draft -> Submit -> Approve follows the correct state transitions."""
        approver_id = uuid4()
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        # Submit
        await service.submit_for_approval(minutes.id, org_id, user_id)
        assert minutes.status == MinutesStatus.SUBMITTED

        # Approve
        await service.approve_minutes(minutes.id, org_id, approver_id)
        assert minutes.status == MinutesStatus.APPROVED
        assert minutes.approved_by == str(approver_id)

    @pytest.mark.unit
    async def test_rejection_and_resubmit_flow(self, service, mock_db, org_id, user_id):
        """Draft -> Submit -> Reject -> Edit -> Resubmit."""
        reviewer_id = uuid4()
        minutes = _make_minutes(status=MinutesStatus.DRAFT.value)
        service.get_minutes = AsyncMock(return_value=minutes)

        # Submit
        await service.submit_for_approval(minutes.id, org_id, user_id)
        assert minutes.status == MinutesStatus.SUBMITTED

        # Reject
        await service.reject_minutes(
            minutes.id, org_id, reviewer_id, "Missing attendance"
        )
        assert minutes.status == MinutesStatus.REJECTED
        assert minutes.rejection_reason == "Missing attendance"

        # Edit (updates reset to draft)
        data = MinutesUpdate(title="Updated with attendance")
        await service.update_minutes(minutes.id, org_id, data)
        assert minutes.status == MinutesStatus.DRAFT
        assert minutes.rejected_at is None

        # Resubmit
        await service.submit_for_approval(minutes.id, org_id, user_id)
        assert minutes.status == MinutesStatus.SUBMITTED
