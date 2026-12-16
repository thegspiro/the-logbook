"""Draw the questions for one knowledge-test attempt.

The unit of a draw is either one standalone question or one scenario: the
questions of a scenario are drawn together, kept in their own order, and
shuffled as a block among the rest. ``question_count`` and draw-rule counts
are counted in units.

Draw rules run first, in order, each taking ``count`` random units that match
all of its filters (source bank, topic category, question type) from the units
no earlier rule took. A scenario matches a category when it or any of its
questions carries it, and a type when any of its questions is of it. If the
test also sets ``question_count``, the rest of the paper is filled at random
from what is left; without rules, ``question_count`` draws that many units
from everything.
"""

from __future__ import annotations

import random
from dataclasses import dataclass, field
from typing import Any, Optional, Sequence


class DrawError(ValueError):
    """The test's rules ask for more questions than its sources hold."""


@dataclass
class Unit:
    key: str
    questions: list
    scenario: Any = None
    source: Optional[str] = None  # bank id, or None for the test's own
    order: int = 0
    categories: set = field(default_factory=set)
    types: set = field(default_factory=set)


@dataclass(frozen=True)
class Rule:
    count: int
    bank_id: Optional[str] = None
    category_id: Optional[str] = None
    question_type: Optional[str] = None

    def label(self) -> str:
        parts = [
            p
            for p in (
                self.question_type and f"type {self.question_type}",
                self.category_id and "the chosen topic",
                self.bank_id and "the chosen bank",
            )
            if p
        ]
        return " and ".join(parts) or "any question"


def build_units(questions: Sequence[Any], scenarios: dict[str, Any]) -> list[Unit]:
    """Group active questions into drawable units.

    ``questions`` arrive in the authored order (the test's own, then each
    linked bank's); ``scenarios`` holds the active scenarios by id. A question
    whose scenario is inactive or missing is left out: retiring a scenario
    retires its questions with it.
    """
    units: list[Unit] = []
    by_scenario: dict[str, Unit] = {}
    for i, q in enumerate(questions):
        if q.scenario_id:
            scenario = scenarios.get(q.scenario_id)
            if scenario is None:
                continue
            unit = by_scenario.get(scenario.id)
            if unit is None:
                unit = Unit(
                    key=f"s:{scenario.id}",
                    questions=[],
                    scenario=scenario,
                    source=scenario.bank_id,
                    order=i,
                )
                if scenario.category_id:
                    unit.categories.add(scenario.category_id)
                by_scenario[scenario.id] = unit
                units.append(unit)
        else:
            unit = Unit(key=f"q:{q.id}", questions=[], source=q.bank_id, order=i)
            units.append(unit)
        unit.questions.append(q)
        if q.category_id:
            unit.categories.add(q.category_id)
        unit.types.add(q.question_type)
    for unit in by_scenario.values():
        unit.questions.sort(
            key=lambda q: (q.scenario_position or 0, q.sort_order or 0, q.id)
        )
    return units


def _matches(unit: Unit, rule: Rule) -> bool:
    if rule.bank_id and unit.source != rule.bank_id:
        return False
    if rule.category_id and rule.category_id not in unit.categories:
        return False
    if rule.question_type and rule.question_type not in unit.types:
        return False
    return True


def _apply_rules(
    units: list[Unit], rules: Sequence[Rule], rng: random.Random
) -> tuple[list[Unit], list[Unit]]:
    """Give every rule its count of distinct units, chosen at random.

    Rules overlap (3 HazMat, then 2 numeric, where some HazMat questions are
    numeric), so taking each rule's units in turn can starve a later rule
    that a different choice would have satisfied. Each rule's slots are
    matched to units instead (augmenting paths over a shuffled pool), which
    finds an allocation whenever one exists.
    """
    pool = list(units)
    rng.shuffle(pool)
    candidates: list[list[int]] = []
    for rule in rules:
        fits = [i for i, u in enumerate(pool) if _matches(u, rule)]
        if len(fits) < rule.count:
            raise DrawError(
                f"A draw rule asks for {rule.count} of {rule.label()} "
                f"but only {len(fits)} are available"
            )
        candidates.extend([fits] * rule.count)
    owner: dict[int, int] = {}

    def assign(slot: int, seen: set[int]) -> bool:
        for i in candidates[slot]:
            if i in seen:
                continue
            seen.add(i)
            if i not in owner or assign(owner[i], seen):
                owner[i] = slot
                return True
        return False

    for slot in range(len(candidates)):
        if not assign(slot, set()):
            raise DrawError(
                "The draw rules overlap: no paper can meet all of them at once"
            )
    chosen = [pool[i] for i in sorted(owner)]
    left = [u for i, u in enumerate(pool) if i not in owner]
    return chosen, left


def draw_units(
    units: list[Unit],
    *,
    rules: Sequence[Rule],
    question_count: Optional[int],
    shuffle: bool,
    rng: random.Random,
) -> list[Unit]:
    """The units on one paper, in the order they are asked."""
    chosen: list[Unit] = []
    if rules:
        chosen, left = _apply_rules(units, rules, rng)
        if question_count and question_count > len(chosen):
            extra = question_count - len(chosen)
            if extra > len(left):
                raise DrawError(
                    f"The test asks {question_count} questions but only "
                    f"{len(chosen) + len(left)} are available"
                )
            chosen.extend(rng.sample(left, extra))
    elif question_count and question_count < len(units):
        chosen = rng.sample(units, question_count)
    else:
        if question_count and question_count > len(units):
            raise DrawError(
                f"The test asks {question_count} questions but only "
                f"{len(units)} are available"
            )
        chosen = list(units)
    if shuffle:
        rng.shuffle(chosen)
    else:
        chosen.sort(key=lambda u: u.order)
    return chosen


def check_drawable(
    units: list[Unit],
    rules: Sequence[Rule],
    question_count: Optional[int],
    *,
    max_questions: Optional[int] = None,
) -> None:
    """Raise :class:`DrawError` if no paper could be drawn.

    Rules draw greedily in order, so this runs the draw itself rather than
    reasoning about overlaps.
    """
    if not units:
        raise DrawError("A published test needs at least one active question")
    if max_questions is not None:
        # The largest paper a draw could produce: scenario blocks count as one
        # unit but bring all their questions.
        if rules or question_count:
            drawn = max(question_count or 0, sum(r.count for r in rules))
        else:
            drawn = len(units)
        sizes = sorted((len(u.questions) for u in units), reverse=True)
        largest = sum(sizes[:drawn])
        if largest > max_questions:
            raise DrawError(
                f"A paper could hold {largest} questions; an attempt takes at "
                f"most {max_questions}. Lower the question count."
            )
    draw_units(
        units,
        rules=rules,
        question_count=question_count,
        shuffle=False,
        rng=random.Random(0),
    )
