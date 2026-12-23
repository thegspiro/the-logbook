"""Training categories, as training officers keep them.

Categories nest one level at most. The member and course forms offer the
top-level ones, so a deeper category would be one nobody could reach, and
retiring a category with others inside it would do the same to those.

Retiring only stops a category being offered. Training filed under it, and the
requirements that count it, keep it: compliance matches on the id and never
asks whether the category is still active.
"""

from typing import Any, Optional

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import list_within_detail_limit
from app.models.training import TrainingCategory
from app.utils.model_updates import apply_updates
from app.utils.org_scoping import assert_in_org


class TrainingCategoryService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def create(
        self, organization_id: str, created_by: str, data: dict[str, Any]
    ) -> TrainingCategory:
        data = {**data, "name": self._clean_name(data["name"])}
        await self._assert_name_free(organization_id, data["name"], creating=True)
        await self._assert_parent(organization_id, data.get("parent_category_id"))
        category = TrainingCategory(
            organization_id=organization_id, created_by=created_by, **data
        )
        self.db.add(category)
        await self.db.flush()
        return category

    async def update(self, category: TrainingCategory, updates: dict[str, Any]) -> None:
        updates = dict(updates)
        org_id = str(category.organization_id)
        if "name" in updates:
            updates["name"] = self._clean_name(updates["name"])

        active = updates.get("active", category.active)
        restoring = active and not category.active
        name = updates.get("name", category.name)
        parent_id = updates.get("parent_category_id", category.parent_category_id)

        if active and (restoring or name != category.name):
            await self._assert_name_free(org_id, name, category=category)
        if restoring:
            await self._assert_registry_code_free(category)
        if updates.get("parent_category_id") or (restoring and parent_id):
            await self._assert_parent(org_id, parent_id, category=category)
        if category.active and not active:
            await self._assert_empty(category)

        apply_updates(category, updates, skip={"id", "organization_id"})
        await self.db.flush()

    @staticmethod
    def _clean_name(name: Optional[str]) -> str:
        cleaned = (name or "").strip()
        if not cleaned:
            raise ValueError("A category needs a name.")
        return cleaned

    async def _assert_name_free(
        self,
        organization_id: str,
        name: str,
        *,
        category: Optional[TrainingCategory] = None,
        creating: bool = False,
    ) -> None:
        query = select(TrainingCategory).where(
            TrainingCategory.organization_id == organization_id,
            func.lower(TrainingCategory.name) == name.lower(),
        )
        if category is not None:
            query = query.where(TrainingCategory.id != category.id)
        same = (await self.db.execute(query)).scalars().all()
        if any(row.active for row in same):
            raise ValueError(f"There is already a category called “{name}”.")
        if same and creating:
            raise ValueError(
                f"“{same[0].name}” is a retired category. Restore it instead."
            )

    async def _assert_registry_code_free(self, category: TrainingCategory) -> None:
        """A registry import looks its category up by code and expects one."""
        if not category.registry_code:
            return
        other = await self.db.scalar(
            select(TrainingCategory)
            .where(
                TrainingCategory.organization_id == category.organization_id,
                TrainingCategory.registry_code == category.registry_code,
                TrainingCategory.active.is_(True),
                TrainingCategory.id != category.id,
            )
            .limit(1)
        )
        if other:
            raise ValueError(
                f"“{other.name}” already covers the same national registry topic "
                f"({category.registry_code}). Use that one."
            )

    async def _assert_parent(
        self,
        organization_id: str,
        parent_id: Optional[Any],
        *,
        category: Optional[TrainingCategory] = None,
    ) -> None:
        await assert_in_org(
            self.db,
            TrainingCategory,
            parent_id,
            organization_id,
            allow_none=True,
            label="parent category",
        )
        if not parent_id:
            return
        if category is not None and str(parent_id) == str(category.id):
            raise ValueError("A category can't go inside itself.")
        parent = await self.db.scalar(
            select(TrainingCategory).where(
                TrainingCategory.id == str(parent_id),
                TrainingCategory.organization_id == organization_id,
            )
        )
        if parent is None:
            raise ValueError("That category no longer exists.")
        if not parent.active:
            raise ValueError(f"“{parent.name}” is retired. Restore it first.")
        if parent.parent_category_id:
            raise ValueError(
                f"“{parent.name}” is already inside another category, "
                "so it can't hold one."
            )
        if category is not None and await self._subcategories(category):
            raise ValueError(
                f"“{category.name}” has subcategories, "
                "so it can't go inside another category."
            )

    async def _assert_empty(self, category: TrainingCategory) -> None:
        names = [c.name for c in await self._subcategories(category) if c.active]
        if names:
            raise ValueError(
                list_within_detail_limit(
                    f"“{category.name}” still has subcategories: ",
                    names,
                    ". Move or retire them first.",
                )
            )

    async def _subcategories(
        self, category: TrainingCategory
    ) -> list[TrainingCategory]:
        rows = await self.db.execute(
            select(TrainingCategory)
            .where(
                TrainingCategory.organization_id == category.organization_id,
                TrainingCategory.parent_category_id == category.id,
            )
            .order_by(TrainingCategory.name)
        )
        return list(rows.scalars().all())
