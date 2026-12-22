"""A request names one row; fulfilment must offer the variant it stood for.

The member-facing catalog collapses rows that share a product and a
size/colour/style into one line and sums their availability
(``_group_requestable``) — deliberately, so ten serialized radios read as
"7 available" rather than as ten indistinguishable rows. The request then
stores a single ``item_id`` out of that collapsed line, and nothing validates
the quantity against it at request time.

Fulfilment used to narrow with ``InventoryItem.id == req.item_id``: one row,
out of however many the member was shown the sum of. A member could ask for
ten radios against a line advertising ten and leave the quartermaster looking
at the one row holding one.

These pin the widened narrowing: the request resolves to the *variant*, not to
the row that happened to represent it, while everything outside that variant
stays out.
"""

import uuid

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.inventory import (
    create_equipment_request,
    fulfill_equipment_request,
    review_equipment_request,
)
from app.models.audit import AuditLog
from app.models.inventory import (
    CheckOutRecord,
    EquipmentRequest,
    ItemAssignment,
    ItemIssuance,
    ItemVariantGroup,
    RequestStatus,
)
from app.models.user import User
from app.schemas.inventory import (
    EquipmentRequestCreate,
    EquipmentRequestFulfill,
    EquipmentRequestReview,
)
from app.services.inventory_service import InventoryService

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def org_and_member(db_session: AsyncSession):
    org_id, user_id = _uid(), _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, :n, 'fire_department', :s, 'UTC')"
        ),
        {"id": org_id, "n": "Sibling Dept", "s": f"sib-{org_id[:8]}"},
    )
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :o, :u, 'Rio', 'Vance', :e, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "o": org_id,
            "u": f"rio{user_id[:6]}",
            "e": f"rio{user_id[:6]}@test.com",
        },
    )
    await db_session.flush()
    return org_id, user_id


async def _category(svc, org_id, user_id, name="Uniforms"):
    category, _ = await svc.create_category(
        organization_id=uuid.UUID(org_id),
        category_data={"name": name, "item_type": "uniform"},
        created_by=uuid.UUID(user_id),
    )
    return category


async def _group(db_session, org_id, name="Duty Polo"):
    group = ItemVariantGroup(id=_uid(), organization_id=org_id, name=name, active=True)
    db_session.add(group)
    await db_session.flush()
    return group


async def _item(svc, org_id, user_id, category, *, name, **extra):
    item, err = await svc.create_item(
        organization_id=uuid.UUID(org_id),
        item_data={
            "name": name,
            "condition": "good",
            "status": "available",
            "tracking_type": extra.pop("tracking_type", "pool"),
            "quantity": extra.pop("quantity", 5),
            "category_id": category.id,
            **extra,
        },
        created_by=uuid.UUID(user_id),
    )
    assert err is None
    return item


async def _request(db_session, org_id, user_id, category, item, **extra):
    req = EquipmentRequest(
        id=_uid(),
        organization_id=org_id,
        requester_id=user_id,
        item_name=extra.pop("item_name", "Duty Polo"),
        category_id=category.id,
        item_id=item.id if item is not None else None,
        quantity=extra.pop("quantity", 1),
        requested_duration="ongoing",
        **extra,
    )
    db_session.add(req)
    await db_session.flush()
    return req


def _ids(result):
    return {option["item_id"] for option in result["options"]}


async def _approve_request(db_session, request_id, user):
    result = await review_equipment_request(
        request_id=request_id,
        review_data=EquipmentRequestReview(status="approved", notify_member=False),
        background_tasks=BackgroundTasks(),
        db=db_session,
        current_user=user,
    )
    assert result["status"] == "approved"


class TestVariantSiblingsAreOffered:

    async def test_a_duplicate_pool_row_is_offered_alongside_the_named_one(
        self, db_session, org_and_member
    ):
        """The case Codex raised: two pool rows share an identity in a group."""
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        category = await _category(svc, org_id, user_id)
        group = await _group(db_session, org_id)
        named = await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Duty Polo — XL — Navy",
            standard_size="xl",
            color="Navy",
            quantity=2,
            variant_group_id=group.id,
        )
        twin = await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Duty Polo — XL — Navy",
            standard_size="xl",
            color="Navy",
            quantity=9,
            variant_group_id=group.id,
        )
        req = await _request(
            db_session,
            org_id,
            user_id,
            category,
            named,
            quantity=9,
            requested_size="xl",
        )

        result = await svc.get_fulfillment_options(uuid.UUID(req.id), uuid.UUID(org_id))

        assert _ids(result) == {named.id, twin.id}
        # The catalog advertised 11 for this variant; the row the request
        # happened to name holds 2. Before the widening this read False.
        assert result["can_fulfill_now"] is True

        user = await db_session.get(User, user_id)
        request_id = uuid.UUID(req.id)
        await _approve_request(db_session, request_id, user)
        fulfilled = await fulfill_equipment_request(
            request_id=request_id,
            fulfill_data=EquipmentRequestFulfill(
                item_id=uuid.UUID(twin.id), fulfillment_type="issuance"
            ),
            background_tasks=BackgroundTasks(),
            db=db_session,
            current_user=user,
        )

        issuance = await db_session.get(
            ItemIssuance, fulfilled["fulfillment_reference_id"]
        )
        assert issuance.item_id == twin.id
        assert issuance.quantity_issued == 9
        await db_session.refresh(named)
        await db_session.refresh(twin)
        assert named.quantity == 2
        assert twin.quantity == 0

    async def test_serialized_rows_of_one_variant_are_all_offered(
        self, db_session, org_and_member
    ):
        """A single-unit selection can use any serialized row of the variant."""
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        category = await _category(svc, org_id, user_id, name="Comms")
        group = await _group(db_session, org_id, name="Portable Radio")
        radios = [
            await _item(
                svc,
                org_id,
                user_id,
                category,
                name="Portable Radio",
                tracking_type="individual",
                quantity=1,
                serial_number=f"SN-{n}",
                variant_group_id=group.id,
            )
            for n in range(4)
        ]
        req = await _request(
            db_session,
            org_id,
            user_id,
            category,
            radios[0],
            item_name="Portable Radio",
            quantity=3,
        )

        default = await svc.get_fulfillment_options(uuid.UUID(req.id), org_id)
        assert not _ids(default)
        assert default["can_fulfill_now"] is False
        adjusted = await svc.get_fulfillment_options(
            uuid.UUID(req.id), org_id, quantity=1
        )
        assert _ids(adjusted) == {radio.id for radio in radios}
        assert adjusted["can_fulfill_now"] is True

    async def test_a_name_based_product_resolves_without_a_variant_group(
        self, db_session, org_and_member
    ):
        """A product is name-based when the rows carry no group."""
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        category = await _category(svc, org_id, user_id)
        named = await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Duty Polo — XL — Navy",
            standard_size="xl",
            color="Navy",
        )
        twin = await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Duty Polo — XL — Navy",
            standard_size="xl",
            color="Navy",
        )
        req = await _request(db_session, org_id, user_id, category, named)

        result = await svc.get_fulfillment_options(uuid.UUID(req.id), uuid.UUID(org_id))

        assert _ids(result) == {named.id, twin.id}


class TestTheNarrowingStillHolds:
    """Widening to a variant must not become widening to a category."""

    @pytest.mark.parametrize(
        ("fulfillment_type", "holding_model"),
        [("checkout", CheckOutRecord), ("assignment", ItemAssignment)],
    )
    async def test_one_individual_sibling_does_not_satisfy_multiple_units(
        self, db_session, org_and_member, fulfillment_type, holding_model
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        category = await _category(svc, org_id, user_id)
        group = await _group(db_session, org_id)
        stock = {"name": "Duty Polo", "variant_group_id": group.id}
        pool = await _item(svc, org_id, user_id, category, **stock)
        individual = await _item(
            svc,
            org_id,
            user_id,
            category,
            tracking_type="individual",
            quantity=1,
            **stock,
        )
        req = await _request(db_session, org_id, user_id, category, pool, quantity=2)
        request_id, individual_id = uuid.UUID(req.id), uuid.UUID(individual.id)
        await _approve_request(
            db_session, request_id, await db_session.get(User, user_id)
        )
        args = {
            "request_id": request_id,
            "organization_id": org_id,
            "fulfilled_by": user_id,
            "fulfillment_type": fulfillment_type,
            "item_id": individual_id,
        }

        options = await svc.get_fulfillment_options(request_id, org_id)
        assert _ids(options) == {pool.id}
        options_with_override = await svc.get_fulfillment_options(
            request_id, org_id, include_incompatible=True
        )
        assert (
            next(
                option
                for option in options_with_override["options"]
                if option["item_id"] == str(individual_id)
            )["compatible"]
            is False
        )

        fulfilled, error = await svc.fulfill_equipment_request(**args)
        assert fulfilled is None
        assert "documented substitution override" in error
        await db_session.refresh(req)
        assert req.status == RequestStatus.APPROVED
        holdings = await db_session.scalars(
            select(holding_model).where(holding_model.item_id == str(individual_id))
        )
        assert not holdings.all()

        adjusted = await svc.get_fulfillment_options(request_id, org_id, quantity=1)
        assert str(individual_id) in _ids(adjusted)
        fulfilled, error = await svc.fulfill_equipment_request(**args, quantity=1)
        assert error is None
        holding = await db_session.get(
            holding_model, fulfilled.fulfillment_reference_id
        )
        assert holding.item_id == str(individual_id)

    @pytest.mark.parametrize(
        "adjustment",
        [
            dict(quantity=1),
            dict(substitution_override_reason="Member accepted one pair"),
        ],
        ids=["adjust-quantity", "document-override"],
    )
    async def test_serialized_width_in_a_pool_product_requires_single_unit_or_override(
        self, db_session, org_and_member, adjustment
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        category = await _category(svc, org_id, user_id, name="Boots")
        group = await _group(db_session, org_id, name="Station Boot")
        stock = {"name": "Station Boot", "variant_group_id": group.id}
        wide = await _item(
            svc,
            org_id,
            user_id,
            category,
            size="10 (wide)",
            quantity=1,
            tracking_type="individual",
            **stock,
        )
        await _item(svc, org_id, user_id, category, size="10", quantity=9, **stock)
        user = await db_session.get(User, user_id)
        (product,) = await svc.get_requestable_catalog(org_id, user=user)
        assert product["tracking_type"] == "pool"
        wide_variant = next(v for v in product["variants"] if v["size"] == "10 (wide)")
        wide_id = wide.id
        assert wide_variant["item_id"] == wide_id
        created = await create_equipment_request(
            request_data=EquipmentRequestCreate(
                item_name=product["name"],
                item_id=uuid.UUID(wide_variant["item_id"]),
                category_id=uuid.UUID(category.id),
                quantity=2,
                requested_duration="temporary",
                requested_size=wide_variant["size"],
            ),
            background_tasks=BackgroundTasks(),
            db=db_session,
            current_user=user,
        )
        request_id = uuid.UUID(created["id"])
        await _approve_request(db_session, request_id, user)

        options = await svc.get_fulfillment_options(request_id, org_id)
        assert options["options"] == []
        assert options["can_fulfill_now"] is False
        adjusted = await svc.get_fulfillment_options(request_id, org_id, quantity=1)
        assert _ids(adjusted) == {wide_id}
        assert adjusted["can_fulfill_now"] is True
        args = dict(
            request_id=request_id,
            organization_id=org_id,
            fulfilled_by=user_id,
            fulfillment_type="checkout",
        )
        fulfilled, error = await svc.fulfill_equipment_request(**args)
        assert fulfilled is None
        assert "A single individual item cannot fulfill multiple units" in error
        req = await db_session.get(EquipmentRequest, str(request_id))
        assert req.status == RequestStatus.APPROVED
        assert req.fulfillment_reference_id is None
        assert not (
            await db_session.scalars(
                select(CheckOutRecord).where(CheckOutRecord.item_id == wide_id)
            )
        ).all()

        fulfilled, error = await svc.fulfill_equipment_request(**args, **adjustment)
        assert error is None
        (loan,) = (
            await db_session.scalars(
                select(CheckOutRecord).where(CheckOutRecord.item_id == wide_id)
            )
        ).all()
        assert fulfilled.fulfillment_reference_id == loan.id

    async def test_a_different_boot_width_requires_an_override(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        category = await _category(svc, org_id, user_id, name="Boots")
        group = await _group(db_session, org_id, name="Station Boot")
        stock = {"name": "Station Boot", "variant_group_id": group.id}
        wide = await _item(
            svc, org_id, user_id, category, size="10 (wide)", quantity=2, **stock
        )
        regular = await _item(
            svc, org_id, user_id, category, size="10", quantity=9, **stock
        )
        user = await db_session.get(User, user_id)
        (product,) = await svc.get_requestable_catalog(org_id, user=user)
        assert {v["size"]: v["available"] for v in product["variants"]} == {
            "10": 9,
            "10 (wide)": 2,
        }
        req = await _request(db_session, org_id, user_id, category, wide)
        request_id, regular_id = uuid.UUID(req.id), uuid.UUID(regular.id)

        options = await svc.get_fulfillment_options(request_id, org_id)
        assert _ids(options) == {wide.id}

        await _approve_request(db_session, request_id, user)
        args = {
            "request_id": request_id,
            "organization_id": org_id,
            "fulfilled_by": user_id,
            "fulfillment_type": "issuance",
            "item_id": regular_id,
        }
        fulfilled, error = await svc.fulfill_equipment_request(**args)
        assert fulfilled is None
        assert "documented substitution override" in error

        fulfilled, error = await svc.fulfill_equipment_request(
            **args, substitution_override_reason="Member accepted regular-width boots"
        )
        assert error is None
        issuance = await db_session.get(
            ItemIssuance, fulfilled.fulfillment_reference_id
        )
        assert issuance.item_id == str(regular_id)

    async def test_a_different_size_is_not_offered(self, db_session, org_and_member):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        category = await _category(svc, org_id, user_id)
        group = await _group(db_session, org_id)
        named = await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Duty Polo — XL — Navy",
            standard_size="xl",
            color="Navy",
            variant_group_id=group.id,
        )
        substitute = await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Duty Polo — L — Navy",
            standard_size="l",
            color="Navy",
            variant_group_id=group.id,
        )
        req = await _request(db_session, org_id, user_id, category, named)

        result = await svc.get_fulfillment_options(uuid.UUID(req.id), uuid.UUID(org_id))

        assert _ids(result) == {named.id}

        request_id, substitute_id = uuid.UUID(req.id), uuid.UUID(substitute.id)
        user = await db_session.get(User, user_id)
        await _approve_request(db_session, request_id, user)

        async def submit(reason=None):
            return await fulfill_equipment_request(
                request_id=request_id,
                fulfill_data=EquipmentRequestFulfill(
                    item_id=substitute_id,
                    fulfillment_type="issuance",
                    substitution_override_reason=reason,
                ),
                background_tasks=BackgroundTasks(),
                db=db_session,
                current_user=await db_session.get(User, user_id),
            )

        with pytest.raises(HTTPException) as exc:
            await submit()
        assert exc.value.status_code == 400
        assert "documented substitution override" in exc.value.detail

        reason = "Member requested the smaller size at pickup"
        fulfilled = await submit(reason)
        issuance = await db_session.get(
            ItemIssuance, fulfilled["fulfillment_reference_id"]
        )
        assert issuance.item_id == str(substitute_id)
        audit = (
            await db_session.execute(
                select(AuditLog).where(
                    AuditLog.user_id == user_id,
                    AuditLog.event_type == "equipment_request_fulfilled",
                )
            )
        ).scalar_one()
        assert audit.event_data["fulfillment_reference_id"] == issuance.id
        assert audit.event_data["substitution_override_reason"] == reason

    async def test_a_different_colour_is_not_offered(self, db_session, org_and_member):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        category = await _category(svc, org_id, user_id)
        group = await _group(db_session, org_id)
        named = await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Duty Polo — XL — Navy",
            standard_size="xl",
            color="Navy",
            variant_group_id=group.id,
        )
        await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Duty Polo — XL — White",
            standard_size="xl",
            color="White",
            variant_group_id=group.id,
        )
        req = await _request(db_session, org_id, user_id, category, named)

        result = await svc.get_fulfillment_options(uuid.UUID(req.id), uuid.UUID(org_id))

        assert _ids(result) == {named.id}

    async def test_an_identical_row_in_another_group_is_not_offered(
        self, db_session, org_and_member
    ):
        """Two groups may hold the same size and colour and still be two
        different products — a dress shirt is not a duty polo."""
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        category = await _category(svc, org_id, user_id)
        mine = await _group(db_session, org_id, name="Duty Polo")
        theirs = await _group(db_session, org_id, name="Dress Shirt")
        named = await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Duty Polo — XL — Navy",
            standard_size="xl",
            color="Navy",
            variant_group_id=mine.id,
        )
        await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Dress Shirt — XL — Navy",
            standard_size="xl",
            color="Navy",
            variant_group_id=theirs.id,
        )
        req = await _request(db_session, org_id, user_id, category, named)

        result = await svc.get_fulfillment_options(uuid.UUID(req.id), uuid.UUID(org_id))

        assert _ids(result) == {named.id}

    async def test_another_orgs_row_is_never_offered(self, db_session, org_and_member):
        """The widening runs inside the org-scoped base query, and the
        identity lookup is scoped too (CLAUDE.md pitfall #14)."""
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        category = await _category(svc, org_id, user_id)
        group = await _group(db_session, org_id)
        named = await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Duty Polo — XL — Navy",
            standard_size="xl",
            color="Navy",
            variant_group_id=group.id,
        )
        req = await _request(db_session, org_id, user_id, category, named)

        # The same request read as some other organization stays invisible.
        assert (
            await svc.get_fulfillment_options(uuid.UUID(req.id), uuid.uuid4()) is None
        )

    async def test_a_cross_org_item_id_offers_nothing(self, db_session, org_and_member):
        """The identity lookup is org-scoped, so a foreign ``item_id`` resolves
        to nothing rather than widening to this org's catalog.

        The FK on ``equipment_requests.item_id`` carries no tenancy clause, and
        is ``ON DELETE SET NULL`` — so a *dangling* id cannot exist, but a row
        pointing at another organization's item can. The create endpoint 404s
        that today; this is the layer behind it (CLAUDE.md pitfall #14).
        """
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        category = await _category(svc, org_id, user_id)
        # Something in this org that a widening bug would happily return.
        await _item(
            svc,
            org_id,
            user_id,
            category,
            name="Duty Polo — XL — Navy",
            standard_size="xl",
            color="Navy",
        )

        other_org_id, other_user_id = _uid(), _uid()
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug, "
                "timezone) VALUES (:id, :n, 'fire_department', :s, 'UTC')"
            ),
            {"id": other_org_id, "n": "Other Dept", "s": f"oth-{other_org_id[:8]}"},
        )
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) "
                "VALUES (:id, :o, :u, 'Sam', 'Ford', :e, 'hashed', 'active')"
            ),
            {
                "id": other_user_id,
                "o": other_org_id,
                "u": f"sam{other_user_id[:6]}",
                "e": f"sam{other_user_id[:6]}@test.com",
            },
        )
        await db_session.flush()
        other_category = await _category(svc, other_org_id, other_user_id)
        foreign = await _item(
            svc,
            other_org_id,
            other_user_id,
            other_category,
            name="Duty Polo — XL — Navy",
            standard_size="xl",
            color="Navy",
        )

        req = await _request(db_session, org_id, user_id, category, foreign)

        result = await svc.get_fulfillment_options(uuid.UUID(req.id), uuid.UUID(org_id))

        assert result["options"] == []
