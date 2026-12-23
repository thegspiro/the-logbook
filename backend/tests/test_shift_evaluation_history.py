"""A submitted evaluation stays editable, and every change is kept.

Owner decision 2026-12-15 (SCH2-42): each change to a submitted evaluation is
kept with its author and shown.
"""

import pytest
from sqlalchemy import text

from app.models.user import User
from app.services.shift_evaluation_link_service import ShiftEvaluationLinkService
from app.services.shift_evaluation_service import ShiftEvaluationService
from tests.test_shift_evaluation_links import _answers, _link, _outside
from tests.test_shift_evaluations import _complete, _member, _scene

pytestmark = pytest.mark.integration


async def _save(db, scene, body, author):
    return await ShiftEvaluationService(db).save(
        scene.shift,
        scene.trainee.id,
        scene.enrollment.id,
        scene.org_id,
        body,
        author,
    )


async def _changes(db, evaluation, org_id):
    detail = await ShiftEvaluationService(db).detail(evaluation, org_id)
    return [
        (
            change.changed_by_name,
            {d.label: (d.before, d.after) for d in change.differences},
        )
        for change in detail.changes
    ]


async def test_a_change_is_kept_with_its_author(db_session):
    scene = await _scene(db_session)
    training_officer = await _member(db_session, scene.org_id, "Tess")
    await _save(db_session, scene, _complete(), scene.officer)
    edited = _complete(closing_comments="Needs more practice.")
    edited.responses["radio_report"].rating = 4
    edited.statistics["calls"] = 8

    evaluation = await _save(db_session, scene, edited, training_officer)

    (change,) = await _changes(db_session, evaluation, scene.org_id)
    author, differences = change
    assert author == training_officer.display_name
    rating = [value for label, value in differences.items() if value == ("3", "4")]
    assert len(rating) == 1
    differences = {k: v for k, v in differences.items() if v != ("3", "4")}
    assert differences.pop("Evaluator") == (
        scene.officer.display_name,
        training_officer.display_name,
    )
    assert differences.pop("Calls") == ("7", "8")
    assert list(differences.values()) == [("Solid shift.", "Needs more practice.")]


async def test_an_unrated_item_uses_the_forms_own_words(db_session):
    scene = await _scene(db_session)
    await _save(db_session, scene, _complete(), scene.officer)
    edited = _complete()
    edited.responses["radio_report"].rating = None
    edited.responses["radio_report"].not_applicable = True

    evaluation = await _save(db_session, scene, edited, scene.officer)

    ((_, differences),) = await _changes(db_session, evaluation, scene.org_id)
    assert list(differences.values()) == [("3", "Not Observed")]


async def test_changes_read_newest_first_each_against_the_next(db_session):
    scene = await _scene(db_session)
    for comment in ("One", "Two", "Three"):
        evaluation = await _save(
            db_session, scene, _complete(closing_comments=comment), scene.officer
        )

    changes = await _changes(db_session, evaluation, scene.org_id)

    assert [list(differences.values()) for _, differences in changes] == [
        [("Two", "Three")],
        [("One", "Two")],
    ]


async def test_saving_the_same_answers_is_not_a_change(db_session):
    scene = await _scene(db_session)
    await _save(db_session, scene, _complete(), scene.officer)

    evaluation = await _save(db_session, scene, _complete(), scene.officer)

    assert await _changes(db_session, evaluation, scene.org_id) == []


async def test_a_draft_keeps_no_history(db_session):
    scene = await _scene(db_session)
    await _save(db_session, scene, _complete(submit=False), scene.officer)
    await _save(
        db_session,
        scene,
        _complete(submit=False, closing_comments="Later"),
        scene.officer,
    )

    evaluation = await _save(db_session, scene, _complete(), scene.officer)

    assert await _changes(db_session, evaluation, scene.org_id) == []


async def test_a_preceptors_own_ratings_survive_an_officers_edit(db_session):
    scene = await _scene(db_session)
    _, entry = await _outside(db_session, scene)
    link = await _link(db_session, scene, entry)
    submitted = await ShiftEvaluationLinkService(db_session).submit(
        link.token, _answers(), ip_address=None, user_agent=None
    )
    assert submitted is not None
    preceptor = submitted.preceptor_name
    officer = await db_session.get(User, scene.officer.id)

    edited = await ShiftEvaluationService(db_session).save_for_entry(
        entry,
        submitted.scope_key,
        scene.org_id,
        _complete(preceptor_name="Somebody Else", closing_comments="Rewritten"),
        officer,
    )

    (change,) = await _changes(db_session, edited, scene.org_id)
    author, differences = change
    assert author == officer.display_name
    assert differences["Preceptor"] == (preceptor, "Somebody Else")
    assert differences["Evaluator"] == ("", officer.display_name)


async def test_the_ratings_are_encrypted_at_rest(db_session):

    scene = await _scene(db_session)
    await _save(db_session, scene, _complete(closing_comments="68 y/o"), scene.officer)
    evaluation = await _save(
        db_session, scene, _complete(closing_comments="Edited"), scene.officer
    )

    stored = await db_session.scalar(
        text("SELECT replaced FROM shift_evaluation_versions WHERE evaluation_id = :e"),
        {"e": evaluation.id},
    )

    assert stored
    assert "68 y/o" not in stored
