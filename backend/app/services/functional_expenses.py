"""Which function an expense served: program, management & general, fundraising.

A nonprofit reports its expenses by function (IRS Form 990 Part IX). A payment
takes, in order: its own ``functional_class`` override, else its grant line's
when it is charged to a grant, else its budget category's, else the nearest
ancestor category's, else none — reported as unclassified rather than
guessed, so a department sees what it has not yet set up.

The resolver is shared by the functional expenses report and the request
detail pages, so the class a page shows is the class the report counts
(CLAUDE.md pitfall #29).
"""

from dataclasses import dataclass
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.finance import Budget, BudgetCategory, FunctionalClass
from app.models.grant import GrantApplication, GrantBudgetItem

# A category tree is shallow; this only stops a cycle someone wrote by hand.
_MAX_DEPTH = 20


@dataclass(frozen=True)
class _Category:
    name: str
    functional_class: Optional[FunctionalClass]
    parent_id: Optional[str]


class FunctionalClassifier:
    """The department's categories, budget lines and grant lines, loaded once
    per report."""

    def __init__(
        self,
        categories: dict[str, _Category],
        line_categories: dict[str, str],
        grant_line_classes: Optional[dict[str, Optional[FunctionalClass]]] = None,
    ):
        self._categories = categories
        self._line_categories = line_categories
        self._grant_line_classes = grant_line_classes or {}

    @classmethod
    async def load(cls, db: AsyncSession, org_id: str) -> "FunctionalClassifier":
        categories = {
            row.id: _Category(row.name, row.functional_class, row.parent_category_id)
            for row in (
                await db.execute(
                    select(
                        BudgetCategory.id,
                        BudgetCategory.name,
                        BudgetCategory.functional_class,
                        BudgetCategory.parent_category_id,
                    ).where(BudgetCategory.organization_id == org_id)
                )
            ).all()
        }
        lines = {
            budget_id: category_id
            for budget_id, category_id in (
                await db.execute(
                    select(Budget.id, Budget.category_id).where(
                        Budget.organization_id == org_id
                    )
                )
            ).all()
        }
        grant_lines = {
            line_id: functional_class
            for line_id, functional_class in (
                await db.execute(
                    select(GrantBudgetItem.id, GrantBudgetItem.functional_class)
                    .join(
                        GrantApplication,
                        GrantBudgetItem.application_id == GrantApplication.id,
                    )
                    .where(GrantApplication.organization_id == org_id)
                )
            ).all()
        }
        return cls(categories, lines, grant_lines)

    def category_of(self, budget_id: Optional[str]) -> Optional[str]:
        return self._line_categories.get(budget_id) if budget_id else None

    def category_name(self, category_id: Optional[str]) -> Optional[str]:
        category = self._categories.get(category_id) if category_id else None
        return category.name if category else None

    def category_class(self, category_id: Optional[str]) -> Optional[FunctionalClass]:
        """The category's class, or the nearest ancestor's."""
        seen: set[str] = set()
        while category_id and category_id not in seen and len(seen) < _MAX_DEPTH:
            seen.add(category_id)
            category = self._categories.get(category_id)
            if category is None:
                return None
            if category.functional_class is not None:
                return category.functional_class
            category_id = category.parent_id
        return None

    def resolve(
        self,
        override: Optional[FunctionalClass],
        budget_id: Optional[str],
        grant_budget_item_id: Optional[str] = None,
    ) -> Optional[FunctionalClass]:
        if override is not None:
            return override
        grant_class = (
            self._grant_line_classes.get(grant_budget_item_id)
            if grant_budget_item_id
            else None
        )
        if grant_class is not None:
            return grant_class
        return self.category_class(self.category_of(budget_id))
