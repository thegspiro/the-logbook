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


# Rules that overlap (3 HazMat, then 2 numeric) can starve a later rule when an
# earlier one happens to take the units it needed; a fresh random draw almost
# always finds a fit, so a failed pass is retried before giving up.
RULE_ATTEMPTS = 50


def _apply_rules(
    units: list[Unit], rules: Sequence[Rule], rng: random.Random
) -> tuple[list[Unit], list[Unit]]:
    error: Optional[DrawError] = None
    for _ in range(RULE_ATTEMPTS):
        chosen: list[Unit] = []
        left = list(units)
        try:
            for rule in rules:
                candidates = [u for u in left if _matches(u, rule)]
                if len(candidates) < rule.count:
                    raise DrawError(
                        f"A draw rule asks for {rule.count} of {rule.label()} "
                        f"but only {len(candidates)} are available"
                    )
                picked = rng.sample(candidates, rule.count)
                chosen.extend(picked)
                taken = {u.key for u in picked}
                left = [u for u in left if u.key not in taken]
        except DrawError as e:
            error = e
            continue
        return chosen, left
    assert error is not None
    raise error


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
    units: list[Unit], rules: Sequence[Rule], question_count: Optional[int]
) -> None:
    """Raise :class:`DrawError` if no paper could be drawn.

    Rules draw greedily in order, so this runs the draw itself rather than
    reasoning about overlaps.
    """
    if not units:
        raise DrawError("A published test needs at least one active question")
    draw_units(
        units,
        rules=rules,
        question_count=question_count,
        shuffle=False,
        rng=random.Random(0),
    )
