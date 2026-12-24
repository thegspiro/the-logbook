#!/usr/bin/env python3
"""Put people at the storeroom's counter, for the quartermaster guides.

The Quartermaster series (Script 22) is filmed in the same invented storeroom
as the Inventory Manager's, so this runs after both stages of
seed_inventory.py and adds what a quartermaster works with: gear in members'
hands, sizes, requests, notices, loans, a kit, limits, two members leaving and
a store order window.

    python3 video-production/demo/seed_inventory.py --stage people
    python3 video-production/demo/seed_inventory.py --stage storeroom
    python3 video-production/demo/seed_quartermaster.py

Everyone here is invented. As in seed_inventory.py, SQL only moves dates into
the past, and the DB_* variables must be exported.
"""

import argparse
import os
import uuid
from datetime import datetime, timedelta, timezone

# seed_inventory puts seed_demo_data's folder on the path, so items and pick
# come through it.
from seed_inventory import (
    QUARTERMASTER,
    Seeder,
    ago,
    ahead,
    check_database,
    database,
    items,
    pick,
)

NOW = datetime.now(timezone.utc)

#: first name, last name, username, days since they joined
NEWCOMERS = [
    ("Dana", "Cole", "dcole", 9),
    ("Riley", "Santos", "rsantos", 9),
    ("Jordan", "Blake", "jblake", 9),
    ("Casey", "Nguyen", "cnguyen", 9),
    ("Morgan", "Ellis", "mellis", 9),
    ("Avery", "Lane", "alane", 9),
    ("Walt", "Jensen", "wjensen", 4100),
    ("Pat", "Lindgren", "plindgren", 1900),
]

#: name, item type
CATEGORIES = [
    ("Uniform Shirts", "uniform"),
    ("Uniform Extras", "uniform"),
    ("Jackets", "uniform"),
    ("Gloves", "ppe"),
    ("Boots", "ppe"),
    ("Flashlights", "tool"),
]

#: product, category, price, how many of each size
SIZED = [
    (
        "Duty Shirt",
        "Uniform Shirts",
        38,
        {"s": 9, "m": 16, "l": 21, "xl": 14, "xxl": 6},
    ),
    ("Station Sweatshirt", "Uniform Extras", 44, {"s": 6, "m": 12, "l": 12, "xl": 8}),
    ("Winter Jacket", "Jackets", 145, {"s": 1, "m": 3, "l": 2, "xl": 2}),
    ("Work Gloves", "Gloves", 18, {"s": 12, "m": 34, "l": 40, "xl": 15}),
    ("Structural Gloves", "Gloves", 96, {"s": 8, "m": 40, "l": 0, "xl": 6}),
    ("Ranchhide Structural Gloves", "Gloves", 88, {"l": 5}),
    ("Station Boots", "Boots", 129, {"8": 3, "9": 5, "10": 6, "11": 5, "12": 3}),
]

#: name, category, price, how many
COUNTED = [
    ("Winter Hat", "Uniform Extras", 16, 0),
    ("Duty Belt", "Uniform Extras", 21, 18),
]

#: shirt, jacket, waist, inseam, boot, glove, hat; None is a blank box
SIZES = {
    "lortega": ("l", "l", "34", "32", "10", "l", "7 1/4"),
    "nwhitfield": ("m", "m", "31", "30", "8", "m", "7"),
    "praman": ("s", "s", "29", "30", "8", "s", "6 7/8"),
    "sreyes": ("l", "l", "34", "32", "11", "l", "7 3/8"),
    "gtanaka": ("m", "m", "32", "30", "9", "m", "7"),
    "bharlow": ("xl", "xl", "38", "34", "12", "l", "7 1/2"),
    "anovak": ("m", "m", "32", "32", "9", "m", "7 1/8"),
    "dpark": ("l", None, "34", "30", "10", "l", None),
    "dcole": ("m", "m", "32", "32", None, "l", None),
    "rsantos": ("l", "l", "34", "32", None, "l", "7 1/4"),
    "jblake": ("l", "xl", "36", "34", "11", "xl", "7 1/2"),
    "alane": ("s", "s", "28", "30", "8", "s", "6 7/8"),
}
SIZE_FIELDS = (
    "shirt_size",
    "jacket_size",
    "pant_waist",
    "pant_inseam",
    "boot_size",
    "glove_size",
    "hat_size",
)

#: tracked gear in members' hands: item, member, days ago
HELD = [
    ("Portable Radio 14", "anovak", 610),
    ("Portable Radio 3", "nwhitfield", 480),
    ("Turnout Coat 3", "anovak", 720),
    ("Turnout Pants 3", "anovak", 720),
    ("Turnout Coat 4", "dpark", 410),
    ("Structural Helmet 2", "bharlow", 540),
    ("Flashlight 1", "sreyes", 300),
    ("Flashlight 4", "dpark", 250),
    ("Flashlight 5", "bharlow", 120),
    ("Structural Helmet 3", "wjensen", 1500),
    ("Turnout Coat 5", "wjensen", 1500),
    ("Flashlight 6", "plindgren", 800),
]

#: counted gear in members' hands: item, member, how many, days ago
ISSUED = [
    ("Duty Shirt — L", "sreyes", 3, 200),
    ("Duty Shirt — XL", "bharlow", 2, 190),
    ("Duty Shirt — M", "gtanaka", 2, 160),
    ("Duty Shirt — L", "dpark", 1, 60),
    ("Duty Shirt — L", "wjensen", 2, 300),
    ("Winter Jacket — L", "sreyes", 1, 330),
    ("Winter Jacket — M", "gtanaka", 1, 330),
    ("Winter Jacket — M", "anovak", 1, 330),
    ("Winter Jacket — XL", "bharlow", 1, 330),
    ("Work Gloves — L", "bharlow", 1, 250),
    ("Work Gloves — S", "praman", 2, 90),
    ("Station Boots — 9", "gtanaka", 1, 160),
]

#: loaned item, member, days out, days until it is due (negative is late)
LOANS = [
    ("Loaner Radio 1", "gtanaka", 4, 3),
    ("Loaner Radio 2", "dpark", 11, -4),
    ("Loaner Radio 4", "bharlow", 21, -12),
]

#: requester, item, size, quantity, why, approved with this note (or pending)
REQUESTS = [
    ("bharlow", "Work Gloves", "l", 1, "Palms wore through.", None),
    ("anovak", "Structural Gloves", "l", 1, "Mine are a size too small.", None),
    ("sreyes", "Winter Hat", None, 1, "Lost my old one.", "Ordering this week."),
]

#: the kit every recruit gets: item, how many, member's own size, optional
KIT = [
    ("Duty Shirt — M", 3, True, False),
    ("Station Sweatshirt — M", 2, True, False),
    ("Station Boots — 9", 1, True, False),
    ("Work Gloves — M", 2, True, False),
    ("Duty Belt", 1, False, False),
    ("Winter Hat", 1, False, True),
]
#: one more line that names no catalog item, which a kit cannot hand out
KIT_EXTRA = "Name tag"

#: store customers: member, product, variant, quantity, whether they have paid
STORE_ORDERS = [
    ("sreyes", "Department Hoodie", "L", 1, True),
    ("gtanaka", "Department Hoodie", "M", 2, True),
    ("bharlow", "Department Hoodie", "XL", 1, True),
    ("anovak", "Department Hoodie", "M", 1, True),
    ("dpark", "Ball Cap", None, 2, False),
    (QUARTERMASTER, "Department Hoodie", "L", 1, False),
]


class Counter(Seeder):
    """The storeroom's seeder, carried on to the counter."""

    def open(self) -> None:
        """Pick the storeroom up where seed_inventory.py left it."""
        self.find_people()
        self.chief = self.api
        self.api = self.sign_in(QUARTERMASTER)
        self._read_stock()
        areas = items(self.api.get("/inventory/storage-areas?flat=true"), "areas")
        self.areas = {
            str(pick(a, "name")): (str(pick(a, "id")), str(pick(a, "location_id")))
            for a in areas
        }

    def _read_stock(self) -> None:
        rows = items(self.api.get("/inventory/items?limit=500"), "items")
        self.stock = {str(row["name"]): str(row["id"]) for row in rows}

    def newcomers(self) -> None:
        member = next(
            r["id"]
            for r in items(self.chief.get("/roles"), "roles")
            if r["slug"] == "member"
        )
        for index, (first, last, username, days) in enumerate(NEWCOMERS):
            self.chief.post(
                "/users",
                {
                    "username": username,
                    "email": f"{username}@oakvillefd.example.org",
                    "first_name": first,
                    "last_name": last,
                    "membership_number": f"{index + 121}",
                    "phone": f"(203) 555-01{index + 30}",
                    "rank": "firefighter",
                    "hire_date": ago(days),
                    "send_welcome_email": False,
                    "password": os.environ["SCREENSHOT_ADMIN_PASSWORD"],
                    "role_ids": [member],
                },
            )
        with database() as connection, connection.cursor() as cursor:
            cursor.execute("UPDATE users SET must_change_password = 0")
        self.users = {
            u["username"]: str(u["id"])
            for u in items(self.chief.get("/users?limit=200"), "users")
        }

    def gear(self) -> None:
        for name, kind in CATEGORIES:
            self.api.post("/inventory/categories", {"name": name, "item_type": kind})
        self.kinds = {
            str(c["name"]): c
            for c in items(self.api.get("/inventory/categories"), "categories")
        }
        for product, kind, price, sizes in SIZED:
            self.api.post(
                "/inventory/items/create-variants",
                {
                    "base_name": product,
                    "sizes": list(sizes),
                    "category_id": self.kinds[kind]["id"],
                    "quantity_per_variant": 1,
                    "purchase_price": price,
                    "replacement_cost": price,
                    "tracking_type": "pool",
                    "create_variant_group": True,
                    **self.where("Uniform Bins"),
                },
            )
        for name, kind, price, on_hand in COUNTED:
            row = self.api.post(
                "/inventory/items",
                {
                    "name": name,
                    "category_id": self.kinds[kind]["id"],
                    "purchase_price": price,
                    "replacement_cost": price,
                    "tracking_type": "pool",
                    "quantity": max(on_hand, 1),
                    **self.where("Uniform Bins"),
                },
            )
            if on_hand == 0:
                self.api.patch(f"/inventory/items/{pick(row, 'id')}", {"quantity": 0})
        tracked = [(f"Flashlight {n}", "Flashlights", 74) for n in range(1, 9)]
        tracked += [(f"Loaner Radio {n}", "Radios & Pagers", 1150) for n in range(1, 5)]
        tracked += [("Portable Radio 14", "Radios & Pagers", 1150)]
        for number, (name, kind, price) in enumerate(tracked, 1401):
            self.api.post(
                "/inventory/items",
                {
                    "name": name,
                    "category_id": self.kinds[kind]["id"],
                    "manufacturer": "Ridgeline",
                    "serial_number": f"RL{number * 37}",
                    "asset_tag": f"OFD-{number}",
                    "purchase_date": ago(700),
                    "purchase_price": price,
                    "replacement_cost": price,
                    "condition": "good",
                    "tracking_type": "individual",
                    "quantity": 1,
                    **self.where("Radio Drawer" if "Radio" in name else "Middle Shelf"),
                },
            )
        self._read_stock()

    def variant(self, product: str, size: str) -> str:
        return self.stock[f"{product} — {size.upper()}"]

    def shelves(self) -> None:
        """What is on hand once everything below has been handed out."""
        for product, _kind, _price, sizes in SIZED:
            for size, count in sizes.items():
                name = f"{product} — {size.upper()}"
                handed_out = sum(q for item, _u, q, _d in ISSUED if item == name)
                self.api.patch(
                    f"/inventory/items/{self.stock[name]}",
                    {"quantity": count + handed_out},
                )

    def sizes(self) -> None:
        for username, values in SIZES.items():
            known = {f: v for f, v in zip(SIZE_FIELDS, values, strict=True) if v}
            self.api.put(
                f"/inventory/members/{self.users[username]}/size-preferences", known
            )

    def in_hand(self) -> None:
        for name, member, _days in HELD:
            self.api.post(
                f"/inventory/items/{self.stock[name]}/assign",
                {
                    "item_id": self.stock[name],
                    "user_id": self.users[member],
                    "assignment_type": "permanent",
                },
            )
        for name, member, quantity, _days in ISSUED:
            self.api.post(
                f"/inventory/items/{self.stock[name]}/issue",
                {
                    "user_id": self.users[member],
                    "quantity": quantity,
                    "idempotency_key": str(uuid.uuid4()),
                },
            )
        for name, member, _days, due in LOANS:
            self.api.post(
                "/inventory/checkout",
                {
                    "item_id": self.stock[name],
                    "user_id": self.users[member],
                    "expected_return_at": f"{ahead(max(due, 1))}T22:00:00Z",
                    "checkout_reason": "Own radio is in the shop.",
                },
            )

    def rules(self) -> None:
        for kind, limit, period in (("Uniform Shirts", 3, "annual"),):
            self.api.post(
                "/inventory/allowances",
                {
                    "category_id": self.kinds[kind]["id"],
                    "max_quantity": limit,
                    "period_type": period,
                },
            )
        lines = [
            {
                "item_id": self.stock[name],
                "item_name": name.split(" — ")[0],
                "quantity": quantity,
                "size_selectable": own_size,
                "optional": optional,
            }
            for name, quantity, own_size, optional in KIT
        ]
        lines.append(
            {
                "item_name": KIT_EXTRA,
                "category_id": self.kinds["Uniform Extras"]["id"],
                "quantity": 1,
            }
        )
        self.api.post(
            "/inventory/kits",
            {
                "name": "New recruit",
                "description": "What everybody gets on day one.",
                "line_items": lines,
            },
        )

    def asked_for(self) -> None:
        for username, product, size, quantity, why, note in REQUESTS:
            member = self.sign_in(username)
            item = self.variant(product, size) if size else self.stock[product]
            request = member.post(
                "/inventory/requests",
                {
                    "item_name": product,
                    "item_id": item,
                    "quantity": quantity,
                    "requested_duration": "ongoing",
                    "requested_size": size.upper() if size else None,
                    "reason": why,
                },
            )
            if note:
                self.api.put(
                    f"/inventory/requests/{pick(request, 'id')}/review",
                    {"status": "approved", "review_notes": note},
                )

    def coming_back(self) -> None:
        """Return notices waiting, and one shirt already put up for a charge."""
        for username, kind, item, quantity, condition, notes in (
            ("anovak", "assignment", "Turnout Coat 3", 1, "good", "Too small now."),
            ("praman", "issuance", "Work Gloves — S", 2, "good", "Never wore them."),
            (
                "dpark",
                "assignment",
                "Flashlight 4",
                1,
                "damaged",
                "Run over at a fire.",
            ),
            (
                "bharlow",
                "issuance",
                "Duty Shirt — XL",
                1,
                "damaged",
                "Bleach. My fault.",
            ),
            ("gtanaka", "issuance", "Duty Shirt — M", 1, "damaged", "Paint on it."),
        ):
            notice = self.sign_in(username).post(
                "/inventory/return-requests",
                {
                    "return_type": kind,
                    "item_id": self.stock[item],
                    f"{kind}_id": self._holding(kind, item, username),
                    "quantity_returning": quantity,
                    "reported_condition": condition,
                    "member_notes": notes,
                },
            )
            if username == "gtanaka":
                self.api.put(
                    f"/inventory/return-requests/{pick(notice, 'id')}/review",
                    {
                        "status": "received",
                        "observed_condition": condition,
                        "received_quantity": quantity,
                        "follow_up": "charge_review",
                    },
                )

    def _holding(self, kind: str, item: str, username: str) -> str:
        table = {"assignment": "item_assignments", "issuance": "item_issuances"}[kind]
        with database() as connection, connection.cursor() as cursor:
            cursor.execute(
                f"SELECT id FROM {table} WHERE item_id = %s AND user_id = %s",
                (self.stock[item], self.users[username]),
            )
            return str(cursor.fetchone()[0])

    def leaving(self) -> None:
        """Pat left last month, Walt this week."""
        for username, reason in (
            ("plindgren", "Moved out of state."),
            ("wjensen", "Stepping down after eleven years."),
        ):
            self.chief.patch(
                f"/users/{self.users[username]}/status",
                {
                    "new_status": "dropped_voluntary",
                    "reason": reason,
                    "send_property_return_email": True,
                },
            )

    def store(self) -> None:
        products = {}
        for order, (name, price, sizes) in enumerate(
            (
                ("Department Hoodie", 54, ["S", "M", "L", "XL"]),
                ("Ball Cap", 22, []),
                ("Challenge Coin", 12, []),
            )
        ):
            products[name] = self.api.post(
                "/store/products",
                {
                    "name": name,
                    "sku": f"OFD-S{order + 1}",
                    "category": "Apparel" if price > 20 else "Accessories",
                    "price": price,
                    "status": "active",
                    "sortOrder": order,
                    "requiresVariant": bool(sizes),
                    "variants": [
                        {"label": size, "isActive": True, "sortOrder": n}
                        for n, size in enumerate(sizes)
                    ],
                },
            )
        self.api.put(
            "/store/settings",
            {
                "isEnabled": True,
                "storeName": "Oakville Fire Department Store",
                "acceptedPaymentMethods": ["cash", "check"],
                "checkPayableTo": "Oakville Fire Department",
                "allowPickup": True,
                "pickupLocation": "Station 1",
            },
        )
        window = self.api.post(
            "/store/windows",
            {
                "name": "Winter Hoodie Order",
                "opensAt": (NOW - timedelta(days=1)).isoformat(),
                "closesAt": (NOW + timedelta(days=9)).isoformat(),
                "autoOpen": False,
                "autoClose": True,
                "includeAllProducts": True,
                "notifyOnOpen": False,
                "offerings": [],
            },
        )
        self.api.post(
            f"/store/windows/{pick(window, 'id')}/open", {"notifyMembers": False}
        )
        for username, name, size, quantity, paid in STORE_ORDERS:
            product = products[name]
            line = {"productId": pick(product, "id"), "quantity": quantity}
            for variant in items(product, "variants"):
                if variant["label"] == size:
                    line["variantId"] = pick(variant, "id")
            order = self.sign_in(username).post(
                "/store/orders",
                {
                    "items": [line],
                    "paymentMethod": "check",
                    "fulfillmentMethod": "pickup",
                },
            )
            if paid:
                self.api.post(f"/store/orders/{pick(order, 'id')}/mark-paid", {})

    def backdate(self) -> None:
        """Make the handing out older than this afternoon."""
        with database() as connection, connection.cursor() as cursor:
            for name, member, days in HELD:
                cursor.execute(
                    "UPDATE item_assignments SET assigned_date = assigned_date"
                    " - INTERVAL %s DAY WHERE item_id = %s AND user_id = %s",
                    (days, self.stock[name], self.users[member]),
                )
            # What seed_inventory.py handed out this afternoon.
            cursor.execute(
                "UPDATE item_assignments SET assigned_date = assigned_date"
                " - INTERVAL 260 DAY WHERE assigned_date > NOW() - INTERVAL 2 DAY"
            )
            # An item's own page reads its copy of the date.
            cursor.execute(
                "UPDATE inventory_items i JOIN item_assignments a"
                " ON a.item_id = i.id AND a.is_active"
                " SET i.assigned_date = a.assigned_date"
            )
            for name, member, _quantity, days in ISSUED:
                cursor.execute(
                    "UPDATE item_issuances SET issued_at = issued_at"
                    " - INTERVAL %s DAY WHERE item_id = %s AND user_id = %s",
                    (days, self.stock[name], self.users[member]),
                )
            for name, _member, days, due in LOANS:
                cursor.execute(
                    "UPDATE checkout_records SET checked_out_at = checked_out_at"
                    " - INTERVAL %s DAY, expected_return_at = %s,"
                    " is_overdue = %s WHERE item_id = %s",
                    (days, f"{ahead(due)} 22:00:00", due < 0, self.stock[name]),
                )
            cursor.execute(
                "UPDATE departure_clearances SET initiated_at = initiated_at"
                " - INTERVAL 30 DAY, return_deadline = return_deadline"
                " - INTERVAL 30 DAY WHERE user_id = %s",
                (self.users["plindgren"],),
            )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default="http://localhost:3001")
    args = parser.parse_args()
    check_database()
    seeder = Counter(args.base_url)
    for step in (
        seeder.open,
        seeder.newcomers,
        seeder.gear,
        seeder.shelves,
        seeder.sizes,
        seeder.in_hand,
        seeder.rules,
        seeder.asked_for,
        seeder.coming_back,
        seeder.leaving,
        seeder.store,
        seeder.backdate,
    ):
        print(f"==> {step.__name__}", flush=True)
        step()


if __name__ == "__main__":
    main()
