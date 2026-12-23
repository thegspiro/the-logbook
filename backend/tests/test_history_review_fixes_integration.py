"""History behaviour the 2026-12-23 review corrected, against the database:
what counts as cleared for the public, one record per member account, the change
history's order, what a roster import keeps, albums and the public timeline."""

import uuid
from datetime import date

import pytest
from sqlalchemy import insert, select

from app.models.history import (
    ClearanceDecisionKind,
    ClearancePurpose,
    ClearanceStatus,
    HistoryClearanceRequest,
    HistoryMedia,
    HistoryRevision,
    MediaKind,
    PublicationLevel,
    RevisionKind,
)
from app.services.history_apparatus_service import HistoryApparatusService
from app.services.history_article_service import HistoryArticleService
from app.services.history_clearance_service import HistoryClearanceService
from app.services.history_collection_service import HistoryAlbumService
from app.services.history_import_service import HistoryImportService, ImportNotReady
from app.services.history_public_service import TIMELINE_KINDS, HistoryPublicService
from app.services.history_service import HistoryService, Viewer
from tests.test_history_import import HEADER, _decide, _people, _rows
from tests.test_history_module import _Dept, _org, _person, _position, _user
from tests.test_history_public import EVERYTHING, _go_public

pytestmark = pytest.mark.integration


@pytest.fixture
async def dept(db_session):
    org_id = await _org(db_session)
    historian_pos = await _position(
        db_session,
        org_id,
        "Historian",
        ["history.view", "history.manage", "history.publish"],
        slug="historian",
    )
    president_pos = await _position(
        db_session, org_id, "President", ["members.view"], slug="president"
    )
    historian = await _user(db_session, org_id, "Hannah", historian_pos)
    member = await _user(db_session, org_id, "Mark")
    president = await _user(db_session, org_id, "Pat", president_pos)
    return _Dept(org_id, historian, member, president, president_pos)


async def _with_list(db, dept):
    await HistoryClearanceService(db).replace_steps(
        dept.org_id, [{"name": "President", "position_id": dept.president_position}]
    )


async def _cleared(db, dept, person, purpose):
    clearance = HistoryClearanceService(db)
    request, _ = await clearance.submit(person, purpose, str(dept.historian.id))
    outcome = await clearance.decide(
        request, ClearanceDecisionKind.CLEARED, None, str(dept.president.id)
    )
    assert outcome.request.status == ClearanceStatus.CLEARED


class TestClearance:
    async def test_a_review_for_members_does_not_clear_it_for_the_public(
        self, db_session, dept
    ):
        await _with_list(db_session, dept)
        service = HistoryService(db_session)
        person = await _person(db_session, dept)
        await _cleared(db_session, dept, person, ClearancePurpose.REVIEW)
        with pytest.raises(ValueError, match="clearance list"):
            await service.publish(
                person, PublicationLevel.PUBLIC, str(dept.historian.id)
            )
        await _cleared(db_session, dept, person, ClearancePurpose.PUBLIC)
        person = await service.publish(
            person, PublicationLevel.PUBLIC, str(dept.historian.id)
        )
        assert person.publication_level == PublicationLevel.PUBLIC

    async def test_sending_it_again_says_so_rather_than_that_it_changed(
        self, db_session, dept
    ):
        await _with_list(db_session, dept)
        clearance = HistoryClearanceService(db_session)
        person = await _person(db_session, dept)
        actor = str(dept.historian.id)
        await clearance.submit(person, ClearancePurpose.REVIEW, actor)
        await clearance.submit(person, ClearancePurpose.PUBLIC, actor)
        notes = (
            await db_session.execute(
                select(HistoryRevision.note).where(
                    HistoryRevision.record_id == person.id,
                    HistoryRevision.kind == RevisionKind.WITHDRAWN,
                )
            )
        ).scalars()
        assert list(notes) == ["Withdrawn: sent again for review"]
        pending = (
            await db_session.execute(
                select(HistoryClearanceRequest.purpose).where(
                    HistoryClearanceRequest.record_id == person.id,
                    HistoryClearanceRequest.status == ClearanceStatus.PENDING,
                )
            )
        ).scalars()
        assert list(pending) == [ClearancePurpose.PUBLIC]


class TestOneRecordPerAccount:
    async def test_a_second_record_for_an_account_is_refused(self, db_session, dept):
        service = HistoryService(db_session)
        actor = str(dept.historian.id)
        account = str(dept.member.id)
        await service.create_from_member(dept.org_id, account, actor)
        with pytest.raises(ValueError, match="already has a history record"):
            await service.create_from_member(dept.org_id, account, actor)

        other = await _person(db_session, dept, last_name="Other")
        with pytest.raises(ValueError, match="already has a history record"):
            await service.update_person(
                other,
                {"user_id": account},
                edit_kind="minor",
                edit_note=None,
                actor_id=actor,
            )

    async def test_a_record_keeps_its_own_account_when_saved(self, db_session, dept):
        service = HistoryService(db_session)
        actor = str(dept.historian.id)
        account = str(dept.member.id)
        person = await service.create_from_member(dept.org_id, account, actor)
        saved = await service.update_person(
            person,
            {"user_id": account, "nickname": "Mac"},
            edit_kind="minor",
            edit_note=None,
            actor_id=actor,
        )
        assert (saved.user_id, saved.nickname) == (account, "Mac")


class TestChangeHistory:
    async def test_steps_in_one_second_read_newest_first(self, db_session, dept):
        person = await _person(db_session, dept)
        at = await db_session.scalar(
            select(HistoryRevision.created_at).where(
                HistoryRevision.record_id == person.id
            )
        )
        steps = [
            (2, RevisionKind.SUBSTANTIAL),
            (2, RevisionKind.SUBMITTED),
            (2, RevisionKind.CLEARED),
            (2, RevisionKind.PUBLISHED),
            (3, RevisionKind.MINOR),
        ]
        await db_session.execute(
            insert(HistoryRevision),
            [
                {
                    # Ids that sort against the order the steps happened in.
                    "id": f"{index}{str(uuid.uuid4())[1:]}",
                    "organization_id": dept.org_id,
                    "record_type": "member",
                    "record_id": person.id,
                    "revision_number": number,
                    "kind": kind,
                    "created_at": at,
                }
                for index, (number, kind) in enumerate(steps)
            ],
        )
        found = await HistoryService(db_session).revisions(
            dept.org_id, "member", person.id
        )
        assert [r.kind for r in found] == [
            RevisionKind.MINOR,
            RevisionKind.PUBLISHED,
            RevisionKind.CLEARED,
            RevisionKind.SUBMITTED,
            RevisionKind.SUBSTANTIAL,
            RevisionKind.CREATED,
        ]


async def _import(db, dept, text):
    return await HistoryImportService(db).create_draft(
        dept.org_id, str(dept.historian.id), "roster.csv", text
    )


def _pair(dept):
    return dept.org_id, str(dept.historian.id)


class TestImport:
    async def test_a_name_part_the_import_split_out_can_be_cleared(
        self, db_session, dept
    ):
        draft = await _import(db_session, dept, 'Name\n"Smith, John Robert"\n')
        rows = await _rows(db_session, draft)
        await _decide(
            db_session, _pair(dept), draft, rows[2], edits={"middle_name": ""}
        )
        detail = await HistoryImportService(db_session).detail(draft)
        assert detail["rows"][0]["values"] == {
            "last_name": "Smith",
            "first_name": "John",
        }
        # Typing the file's own value back is no longer a correction.
        await _decide(
            db_session, _pair(dept), draft, rows[2], edits={"middle_name": "Robert"}
        )
        assert rows[2].edits is None

    async def _commit(self, db, dept, body):
        header = HEADER.strip() + ",Death Date,Line of Duty Death\n"
        draft = await _import(db, dept, header + body)
        service = HistoryImportService(db)
        rows = await _rows(db, draft)
        await _decide(db, _pair(dept), draft, rows[2], decision="create")
        await _decide(
            db,
            _pair(dept),
            draft,
            rows[3],
            decision="same_as",
            target_row_id=rows[2].id,
        )
        titles = [
            {"text": t["text"], "action": "create"}
            for t in (await service.detail(draft))["titles"]
        ]
        await service.set_titles(dept.org_id, draft.id, titles, str(dept.historian.id))
        await service.commit(dept.org_id, draft.id, str(dept.historian.id))
        (person,) = await _people(db, dept.org_id)
        return person

    async def test_two_lines_for_the_same_years_are_one_period_with_both_titles(
        self, db_session, dept
    ):
        person = await self._commit(
            db_session,
            dept,
            "Adams,Abe,,1950,1955,Hoseman,,,,\nAdams,Abe,,1950,1955,Foreman,,,,\n",
        )
        (period,) = person.service_periods
        assert sorted(t.title.name for t in period.titles) == ["Foreman", "Hoseman"]

    async def test_a_repeated_lines_own_details_are_kept(self, db_session, dept):
        person = await self._commit(
            db_session,
            dept,
            "Adams,Abe,7,1950,1955,,,Joined with his father,,\n"
            "Adams,Abe,12,1960,1962,,1929-03-02,Chief in 1961,1962,yes\n",
        )
        assert person.badge_number == "7"
        assert person.birth_date == date(1929, 3, 2)
        assert person.death_date == date(1962, 1, 1)
        assert person.is_line_of_duty_death
        assert person.is_memorial
        assert person.research_notes == (
            "Joined with his father\n"
            "Chief in 1961\n"
            "Line 3 of the imported file also gives: Badge number 12"
        )

    async def test_dates_that_disagree_between_lines_name_the_line(
        self, db_session, dept
    ):
        with pytest.raises(ImportNotReady, match="^Line 2: .*before the birth date"):
            await self._commit(
                db_session,
                dept,
                "Adams,Abe,,1950,1955,,1929-03-02,,,\nAdams,Abe,,,,,,,1920,\n",
            )


class TestAlbums:
    async def _photos(self, db, dept, count):
        ids = [str(uuid.uuid4()) for _ in range(count)]
        await db.execute(
            insert(HistoryMedia),
            [
                {
                    "id": i,
                    "organization_id": dept.org_id,
                    "title": "Parade",
                    "kind": MediaKind.PHOTO,
                    "original_filename": "parade.jpg",
                }
                for i in ids
            ],
        )
        return ids

    async def test_a_cover_must_be_one_of_the_albums_photos(self, db_session, dept):
        inside, outside = await self._photos(db_session, dept, 2)
        albums = HistoryAlbumService(db_session)
        album = await albums.create_album(
            dept.org_id, {"name": "Parade"}, str(dept.historian.id)
        )
        await albums.set_entries(album, [("media", inside)])
        with pytest.raises(ValueError, match="cover.*in the album"):
            await albums.update_album(album, {"cover_media_id": outside})
        await albums.update_album(album, {"cover_media_id": inside})
        assert album.cover_media_id == inside


class TestApparatusSearch:
    @pytest.mark.parametrize("search", ["²", "٣", "9" * 30])
    async def test_an_odd_number_finds_nothing_rather_than_failing(
        self, db_session, dept, search
    ):
        found = await HistoryApparatusService(db_session).list_apparatus(
            Viewer.of(dept.historian), search=search
        )
        assert found[1] == 0


class TestPublicTimeline:
    async def test_two_terms_in_one_title_are_two_entries(self, db_session, dept):
        service = HistoryService(db_session)
        actor = str(dept.historian.id)
        await HistoryPublicService(db_session).update_settings(
            dept.org_id, EVERYTHING, actor
        )
        title = await service.create_title(dept.org_id, "Foreman", actor)
        await service.update_title(title, {"show_on_timeline": True})
        person = await _person(db_session, dept)
        await service.replace_periods(
            person,
            [
                {
                    "start_date": date(year, 1, 1),
                    "titles": [
                        {"title_id": title.id, "held_from_date": date(year, 1, 1)}
                    ],
                }
                for year in (1950, 1960)
            ],
            edit_kind="minor",
            edit_note=None,
            actor_id=actor,
        )
        await _go_public(db_session, HistoryService, person)
        public = HistoryPublicService(db_session)
        entries = await public.timeline_entries(
            await public.records(dept.org_id, TIMELINE_KINDS)
        )
        assert [e["date"].year for e in entries] == [1950, 1960]
        assert len({e["key"] for e in entries}) == 2


class TestPublishedOnly:
    """The History home lists what is published. It used to ask for the first
    few records and drop the drafts, so a page of drafts hid everything."""

    async def test_the_roster_can_leave_drafts_out(self, db_session, dept):
        service = HistoryService(db_session)
        await _person(db_session, dept, last_name="Adams")
        shown = await _person(db_session, dept, last_name="Young")
        await service.publish(shown, PublicationLevel.MEMBERS, str(dept.historian.id))
        found, total = await service.list_people(
            Viewer.of(dept.historian), published=True, limit=1
        )
        assert [p.id for p in found] == [shown.id]
        assert total == 1

    async def test_the_articles_can_leave_drafts_out(self, db_session, dept):
        service = HistoryArticleService(db_session)
        actor = str(dept.historian.id)
        for title in ("A draft", "The mill fire"):
            await service.create(
                dept.org_id,
                {"title": title},
                [{"kind": "text", "html": "<p>It began at night.</p>"}],
                {},
                actor,
                "Hannah Historian",
            )
        everything, _ = await service.list_articles(Viewer.of(dept.historian))
        [mill] = [a for a in everything if a.title == "The mill fire"]
        mill.publication_level = PublicationLevel.MEMBERS
        await db_session.flush()
        found, total = await service.list_articles(
            Viewer.of(dept.historian), published=True
        )
        assert [a.title for a in found] == ["The mill fire"]
        assert total == 1
