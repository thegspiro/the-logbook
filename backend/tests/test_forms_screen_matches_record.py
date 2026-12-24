"""Where the Forms screens and the stored record told different stories.

- Reprocess answered with no submitter name, so the row it replaced turned
  from a member's name into their raw id.
- A Member Lookup answer is stored as an id, and nothing gave the screen a
  name to show for it.
- A field width the response refuses could be saved, after which every read of
  the form failed.
- A question others branch from could be turned into a heading, which nobody
  can answer, so the questions under it never appeared again.
- Adding a second integration with the same module was refused as "An
  unexpected error occurred".
- Reprocessing with no integration left erased the recorded result.
"""

import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import text

from app.models.forms import FormSubmission
from app.services.forms_service import FormsService
from tests.test_form_sensitive_fields import bench  # noqa: F401  (fixture)

pytestmark = pytest.mark.integration

INTEREST_FIELDS = [
    {"label": "First Name", "field_type": "text"},
    {"label": "Last Name", "field_type": "text"},
    {"label": "Email", "field_type": "email"},
]


def _field_ids(form: dict) -> dict[str, str]:
    return {f["label"]: f["id"] for f in form["fields"]}


def _interest_integration(form: dict) -> dict:
    ids = _field_ids(form)
    return {
        "target_module": "membership",
        "integration_type": "membership_interest",
        "field_mappings": {
            ids["First Name"]: "first_name",
            ids["Last Name"]: "last_name",
            ids["Email"]: "email",
        },
    }


class TestNamesOnSubmissions:
    async def test_one_submission_names_its_submitter(self, bench):  # noqa: F811
        form = await bench.make_form([{"label": "Note", "field_type": "text"}])
        ids = _field_ids(form)
        sent = await bench.submit(form["id"], {ids["Note"]: "hello"})

        await bench.reset()
        read = await bench.client.get(f"/forms/{form['id']}/submissions/{sent['id']}")

        assert read.status_code == 200, read.text
        assert read.json()["submitter_name"] == "manager Officer"

    async def test_a_member_answer_comes_with_the_members_name(
        self, bench  # noqa: F811
    ):
        member_id = str(bench.viewer.id)
        form = await bench.make_form(
            [{"label": "Buddy", "field_type": "member_lookup"}]
        )
        buddy = _field_ids(form)["Buddy"]
        await bench.submit(form["id"], {buddy: member_id})

        (row,) = await bench.list_submissions(form["id"])

        assert row["data"][buddy] == member_id
        assert row["member_names"] == {member_id: "viewer Officer"}

    async def test_a_withheld_member_answer_is_not_named(self, bench):  # noqa: F811
        member_id = str(bench.viewer.id)
        form = await bench.make_form(
            [
                {
                    "label": "Reported member",
                    "field_type": "member_lookup",
                    "is_sensitive": True,
                }
            ]
        )
        field_id = _field_ids(form)["Reported member"]
        await bench.submit(form["id"], {field_id: member_id})

        (withheld,) = await bench.list_submissions(form["id"])
        assert withheld["sensitive_withheld"] is True
        assert withheld["member_names"] == {}

        bench.act_as(bench.viewer)
        (revealed,) = await bench.list_submissions(form["id"])
        assert revealed["member_names"] == {member_id: "viewer Officer"}


class TestFieldEdits:
    async def test_a_width_the_form_cannot_show_is_refused(self, bench):  # noqa: F811
        form = await bench.make_form([{"label": "Note", "field_type": "text"}])
        field_id = _field_ids(form)["Note"]

        refused = await bench.patch_field(form["id"], field_id, {"width": "wide"})
        assert refused.status_code == 422

        await bench.reset()
        read = await bench.client.get(f"/forms/{form['id']}")
        assert read.status_code == 200

    @pytest.mark.parametrize(
        ("new_type", "operator", "value"),
        [("section_header", "equals", "4"), ("text", "at_least", "4")],
    )
    async def test_a_type_its_follow_ups_cannot_branch_from_is_refused(
        self, bench, new_type, operator, value  # noqa: F811
    ):
        form = await bench.make_form(
            [
                {"label": "Hours", "field_type": "number"},
                {"label": "Why so many?", "field_type": "text"},
            ]
        )
        ids = _field_ids(form)
        linked = await bench.patch_field(
            form["id"],
            ids["Why so many?"],
            {
                "condition_field_id": ids["Hours"],
                "condition_operator": operator,
                "condition_value": value,
            },
        )
        assert linked.status_code == 200, linked.text

        refused = await bench.patch_field(
            form["id"], ids["Hours"], {"field_type": new_type}
        )

        assert refused.status_code == 400, refused.text
        assert "Why so many?" in refused.json()["detail"]


class TestIntegrations:
    async def test_a_second_integration_with_a_module_says_why_it_is_refused(
        self, bench  # noqa: F811
    ):
        form = await bench.make_form(INTEREST_FIELDS)
        body = _interest_integration(form)
        await bench.reset()
        first = await bench.client.post(f"/forms/{form['id']}/integrations", json=body)
        assert first.status_code == 201, first.text

        second = await bench.client.post(f"/forms/{form['id']}/integrations", json=body)

        assert second.status_code == 400, second.text
        assert "already" in second.json()["detail"]

    async def test_reprocessing_with_nothing_to_run_keeps_the_result(
        self, bench  # noqa: F811
    ):
        form = await bench.make_form([{"label": "Note", "field_type": "text"}])
        ids = _field_ids(form)
        sent = await bench.submit(form["id"], {ids["Note"]: "hello"})
        recorded = {"membership_interest": {"success": True, "message": "Added"}}
        submission = await bench.db.get(FormSubmission, sent["id"])
        submission.integration_processed = True
        submission.integration_result = recorded
        await bench.db.commit()

        await bench.reset()
        answer = await bench.client.post(
            f"/forms/{form['id']}/submissions/{sent['id']}/reprocess"
        )

        assert answer.status_code == 400, answer.text
        (row,) = await bench.list_submissions(form["id"])
        assert row["integration_result"] == recorded


class TestPagingIsStable:
    async def test_submissions_sent_in_the_same_second_are_each_listed_once(
        self, bench  # noqa: F811
    ):
        form = await bench.make_form([{"label": "Note", "field_type": "text"}])
        moment = datetime(2026, 9, 1, 12, 0, tzinfo=timezone.utc)
        ids = sorted(str(uuid.uuid4()) for _ in range(6))
        for submission_id in ids:
            await bench.db.execute(
                text(
                    "INSERT INTO form_submissions (id, organization_id, form_id, "
                    "data, submitted_at, is_public_submission, "
                    "integration_processed) VALUES (:i, :o, :f, '{}', :t, 0, 0)"
                ),
                {"i": submission_id, "o": bench.org_id, "f": form["id"], "t": moment},
            )

        service = FormsService(bench.db)
        listed = []
        for skip in range(6):
            rows, _ = await service.get_submissions(
                form["id"], bench.org_id, skip=skip, limit=1
            )
            listed += [str(r.id) for r in rows]

        assert listed == sorted(ids, reverse=True)
