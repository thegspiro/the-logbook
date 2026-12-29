#!/usr/bin/env python3
"""Fill a demo department with a storeroom, for the inventory guides.

The Inventory Manager series (Script 23) is filmed from recorded API answers
(see lib/replay.ts), and this is the department those answers come from. Run it
only to record them again, against a database that
scripts/screenshots/bootstrap_demo.py has just set up:

    python3 video-production/demo/seed_inventory.py --stage people
    python3 video-production/demo/seed_inventory.py --stage storeroom

The first stage makes the members and rooms and stops before any stock exists,
which is where Episode 2 begins. The second fills the storeroom for the rest.

Everyone and everything here is invented, the makers and vendors included. What
the API can do it does; the direct SQL updates only move timestamps into the
past, which the API rightly refuses to do. They use the same DB_* environment
variables the backend does, which must be exported here even when the backend
takes its own from a .env file.
"""

import argparse
import os
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "screenshots"))

from seed_demo_data import Api, items, pick  # noqa: E402

TODAY = datetime.now(ZoneInfo("America/New_York")).date()

#: The one filmed as the inventory manager, and the quartermaster beside them.
MANAGER = "nwhitfield"
QUARTERMASTER = "lortega"

#: first name, last name, username, rank, position (a slug, or the custom one)
MEMBERS = [
    ("Nora", "Whitfield", MANAGER, "firefighter", "Inventory Manager"),
    ("Luis", "Ortega", QUARTERMASTER, "firefighter", "quartermaster"),
    ("Priya", "Raman", "praman", "firefighter", "ems_supply_officer"),
    ("Sam", "Reyes", "sreyes", "lieutenant", None),
    ("Grace", "Tanaka", "gtanaka", "captain", None),
    ("Ben", "Harlow", "bharlow", "firefighter", None),
    ("Alice", "Novak", "anovak", "firefighter", None),
    ("Devon", "Park", "dpark", "firefighter", None),
]

#: No built-in position looks after stock alone, so this department makes one.
#: These are the permissions Episode 1's production note names.
MANAGER_PERMISSIONS = [
    "members.view",
    "inventory.view",
    "inventory.manage",
    "inventory.check_view",
    "inventory.view_medical",
    "inventory.manage_medical",
    "locations.view",
    "locations.create",
    "apparatus.view",
]

ROOMS = ["Gear Room", "Apparatus Bay", "EMS Supply Closet"]

#: name, kind, room, the area it stands in
AREAS = [
    ("Rack A", "rack", "Gear Room", None),
    ("Top Shelf", "shelf", "Gear Room", "Rack A"),
    ("Middle Shelf", "shelf", "Gear Room", "Rack A"),
    ("Bottom Shelf", "shelf", "Gear Room", "Rack A"),
    ("Turnout Rack", "rack", "Gear Room", None),
    ("Uniform Bins", "bin", "Gear Room", None),
    ("Supply Cabinet", "cabinet", "Gear Room", None),
    ("Radio Drawer", "drawer", "Gear Room", "Supply Cabinet"),
    ("SCBA Cabinet", "cabinet", "Apparatus Bay", None),
    ("Tool Wall", "other", "Apparatus Bay", None),
    ("EMS Cabinet", "cabinet", "EMS Supply Closet", None),
    ("Airway Shelf", "shelf", "EMS Supply Closet", "EMS Cabinet"),
    ("Fluids Shelf", "shelf", "EMS Supply Closet", "EMS Cabinet"),
]

PRESETS = [
    "turnout_gear",
    "helmets",
    "boots_gloves_hoods",
    "scba",
    "station_uniforms",
    "hand_tools",
    "power_equipment",
    "hose_appliances",
    "radios",
    "station_supplies",
]

#: name, item type, low stock threshold
OWN_CATEGORIES = [
    ("Exam Gloves", "consumable", 30),
    ("Batteries", "consumable", 10),
    ("Meters & Cameras", "electronics", None),
]

#: name, category, area, maker, model, price, how many, months owned
TRACKED = [
    (
        "Portable Radio",
        "Radios & Pagers",
        "Radio Drawer",
        "Ridgeline",
        "RP-7",
        1150,
        8,
        30,
    ),
    ("SCBA Pack", "SCBA", "SCBA Cabinet", "Northstar", "Air 45", 6200, 6, 44),
    (
        "Turnout Coat",
        "Turnout Gear",
        "Turnout Rack",
        "Hallmark",
        "Guardian",
        1650,
        6,
        60,
    ),
    (
        "Turnout Pants",
        "Turnout Gear",
        "Turnout Rack",
        "Hallmark",
        "Guardian",
        1240,
        6,
        60,
    ),
    (
        "Structural Helmet",
        "Helmets",
        "Top Shelf",
        "Copperline",
        "Classic 10",
        420,
        5,
        52,
    ),
    (
        "Gas Meter",
        "Meters & Cameras",
        "Middle Shelf",
        "Clearwell",
        "Quad 4",
        980,
        3,
        26,
    ),
    (
        "Thermal Camera",
        "Meters & Cameras",
        "Middle Shelf",
        "Clearwell",
        "TC-320",
        5400,
        2,
        20,
    ),
    ("Chainsaw", "Power Equipment", "Tool Wall", "Bramley", "20 inch", 760, 2, 38),
    ("Halligan Bar", "Hand Tools", "Tool Wall", "Bramley", "30 inch", 240, 4, 70),
]

#: name, category, area, unit, price, on hand, reorder point
COUNTED = [
    ("Exam Gloves, Medium", "Exam Gloves", "Bottom Shelf", "box", 14, 26, None),
    ("Exam Gloves, Large", "Exam Gloves", "Bottom Shelf", "box", 14, 9, None),
    ("Exam Gloves, Extra Large", "Exam Gloves", "Bottom Shelf", "box", 14, 17, 8),
    ("AA Batteries", "Batteries", "Supply Cabinet", "pack", 11, 5, 8),
    ("Meter Batteries", "Batteries", "Supply Cabinet", "each", 23, 3, 4),
    ("Fog Nozzle, 1.75 inch", "Hose & Appliances", "Middle Shelf", "each", 610, 2, 3),
    ("Spanner Wrench", "Hose & Appliances", "Middle Shelf", "each", 28, 12, 4),
    ("Absorbent, 40 lb", "Station Supplies", "Bottom Shelf", "bag", 19, 14, 6),
    ("Caution Tape", "Station Supplies", "Bottom Shelf", "roll", 9, 11, 4),
]

MEDICAL_CATEGORIES = ["Airway", "Bleeding Control", "Fluids"]

#: name, category, area, unit, reorder point, also called,
#: lots: (number, days to expiry, quantity)
MEDICAL = [
    (
        "Bag Valve Mask, Adult",
        "Airway",
        "Airway Shelf",
        "each",
        4,
        [],
        [("BV-2207", 410, 6)],
    ),
    (
        "Non-Rebreather Mask",
        "Airway",
        "Airway Shelf",
        "each",
        10,
        ["NRB"],
        [("NR-5518", 24, 8), ("NR-6140", 500, 12)],
    ),
    (
        "Tourniquet",
        "Bleeding Control",
        "Airway Shelf",
        "each",
        6,
        [],
        [("TQ-0931", 63, 5), ("TQ-1188", 900, 6)],
    ),
    (
        "Hemostatic Gauze",
        "Bleeding Control",
        "Airway Shelf",
        "each",
        6,
        [],
        [("HG-3305", 47, 2)],
    ),
    (
        "Normal Saline, 1000 mL",
        "Fluids",
        "Fluids Shelf",
        "bag",
        10,
        ["NS"],
        [("NS-4471", 140, 16), ("NS-4602", 320, 12)],
    ),
    (
        "Trauma Dressing",
        "Bleeding Control",
        "Airway Shelf",
        "each",
        6,
        [],
        [("TD-1010", -20, 6)],
    ),
]

RIGS = [
    ("M-1", "Medic 1", "ambulance", 2022, "Lakeshore", "Type I"),
    ("E-1", "Engine 1", "engine", 2021, "Summit", "Pumper"),
]

#: unit: compartment, then lines of (what the line says, the supply it draws
#: on, how many, the lot aboard)
CHECKLISTS = {
    "M-1": (
        "Medic 1 Supply Check",
        "Airway Bag",
        [
            ("Bag valve mask", "Bag Valve Mask, Adult", 1, "BV-2207"),
            ("Non-rebreather masks", "Non-Rebreather Mask", 4, "NR-5518"),
            ("Tourniquets", "Tourniquet", 2, "TQ-0931"),
            ("Saline, 1000 mL", "Normal Saline, 1000 mL", 6, "NS-4471"),
            ("Hemostatic gauze", "Hemostatic Gauze", 2, "HG-3305"),
            ("Burn sheet", None, 2, None),
        ],
    ),
    "E-1": (
        "Engine 1 First Aid Check",
        "First Aid Bag",
        [
            ("Tourniquets", "Tourniquet", 1, "TQ-0931"),
            ("Saline, 1000 mL", "Normal Saline, 1000 mL", 2, "NS-4471"),
        ],
    ),
}

VENDORS = [
    {
        "name": "Keystone Fire Supply",
        "account_number": "OAK-2291",
        "phone": "(203) 555-0171",
        "email": "orders@keystonefire.example.org",
        "payment_terms": "Net 30",
        "is_preferred": True,
        "contacts": [{"name": "Marta Quinn", "phone": "(203) 555-0172"}],
    },
    {
        "name": "Harbor Medical",
        "account_number": "51180",
        "phone": "(203) 555-0184",
        "payment_terms": "Net 30",
    },
]

#: How the old spreadsheet spelt a vendor, which is what an item still says.
MISSPELT_VENDORS = ["Bramley Tool", "Bramley Tools Inc", "bramley tool co."]


def ago(days: int) -> str:
    return str(TODAY - timedelta(days=days))


def ahead(days: int) -> str:
    return str(TODAY + timedelta(days=days))


def check_database() -> None:
    """Stop before the first API write if the direct updates could not follow."""
    needed = ("DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME")
    missing = [name for name in needed if name not in os.environ]
    if missing:
        raise SystemExit(
            f"export {', '.join(missing)} first: the backend's own .env is not read"
        )
    database().close()


def database():
    import pymysql

    return pymysql.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "3306")),
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        database=os.environ["DB_NAME"],
        autocommit=True,
    )


class Seeder:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url
        self.api = Api(base_url)
        self.users: dict[str, str] = {}
        self.stock: dict[str, str] = {}

    def sign_in(self, username: str) -> Api:
        api = Api(self.base_url)
        api.login_as(username, os.environ["SCREENSHOT_ADMIN_PASSWORD"])
        return api

    # -- stage one: people and rooms ----------------------------------------

    def people(self) -> None:
        self.api.login()
        flags = self.api.get("/organization/modules")["module_settings"]
        self.api.patch(
            "/organization/modules",
            {key: True for key in flags if key != "testing"},
        )
        self.api.post(
            "/roles",
            {
                "name": "Inventory Manager",
                "description": "Looks after the department's stock and its records.",
                "permissions": MANAGER_PERMISSIONS,
            },
        )
        positions: dict[str, str] = {}
        for position in items(self.api.get("/roles"), "roles"):
            positions[position["slug"]] = positions[position["name"]] = position["id"]
        for index, (first, last, username, rank, position) in enumerate(MEMBERS):
            self.api.post(
                "/users",
                {
                    "username": username,
                    "email": f"{username}@oakvillefd.example.org",
                    "first_name": first,
                    "last_name": last,
                    "membership_number": f"{index + 101}",
                    "phone": f"(203) 555-01{index + 10}",
                    "rank": rank,
                    "hire_date": str(date(2012 + index, 1 + index, 14)),
                    "send_welcome_email": False,
                    "password": os.environ["SCREENSHOT_ADMIN_PASSWORD"],
                    "role_ids": [positions["member"]]
                    + ([positions[position]] if position else []),
                },
            )
        with database() as connection, connection.cursor() as cursor:
            # An account an administrator makes must choose its own password at
            # first sign-in, which is not what these videos are about.
            cursor.execute("UPDATE users SET must_change_password = 0")

    def rigs(self) -> None:
        """The two trucks whose supplies the storeroom keeps up."""
        station = items(self.api.get("/locations"), "locations")[0]
        types = {
            str(pick(t, "code")): t["id"]
            for t in items(self.api.get("/apparatus/types"), "types")
        }
        in_service = next(
            s
            for s in items(self.api.get("/apparatus/statuses"), "statuses")
            if "in_service" in str(pick(s, "code"))
        )
        for unit, name, code, year, make, model in RIGS:
            self.api.post(
                "/apparatus",
                {
                    "unitNumber": unit,
                    "name": name,
                    "apparatusTypeId": types[code],
                    "statusId": in_service["id"],
                    "year": year,
                    "make": make,
                    "model": model,
                    "primaryStationId": str(pick(station, "id")),
                    "seatingCapacity": 4,
                    "minStaffing": 2,
                },
            )

    # -- stage two: the storeroom -------------------------------------------

    def places(self) -> None:
        self.api = self.sign_in(MANAGER)
        self.rooms = {}
        for name in ROOMS:
            row = self.api.post("/locations", {"name": name, "is_active": True})
            self.rooms[name] = str(pick(row, "id"))
        self.areas: dict[str, tuple[str, str]] = {}
        for order, (name, kind, room, parent) in enumerate(AREAS):
            row = self.api.post(
                "/inventory/storage-areas",
                {
                    "name": name,
                    "storage_type": kind,
                    "location_id": self.rooms[room],
                    "parent_id": self.areas[parent][0] if parent else None,
                    "sort_order": order,
                },
            )
            self.areas[name] = (str(pick(row, "id")), self.rooms[room])

    def categories(self) -> None:
        self.api.post("/inventory/setup/category-presets", {"keys": PRESETS})
        for name, kind, threshold in OWN_CATEGORIES:
            self.api.post(
                "/inventory/categories",
                {"name": name, "item_type": kind, "low_stock_threshold": threshold},
            )
        for name in MEDICAL_CATEGORIES:
            self.api.post(
                "/medical-supplies/categories", {"name": name, "item_type": "medical"}
            )
        rows = items(self.api.get("/inventory/categories"), "categories")
        rows += items(self.api.get("/medical-supplies/categories"), "categories")
        self.kinds = {str(pick(c, "name")): c for c in rows}
        # Gas meters and cameras are inspected, like anything a life hangs on.
        self.api.patch(
            f"/inventory/categories/{self.kinds['Meters & Cameras']['id']}",
            {"requires_maintenance": True, "requires_serial_number": True},
        )

    def where(self, area: str) -> dict[str, str]:
        area_id, room_id = self.areas[area]
        return {"storage_area_id": area_id, "location_id": room_id}

    def gear(self) -> None:
        tag = 1000
        for name, kind, area, maker, model, price, count, months in TRACKED:
            for number in range(1, count + 1):
                tag += 1
                label = f"{name} {number}"
                payload = {
                    "name": label,
                    "category_id": self.kinds[kind]["id"],
                    "manufacturer": maker,
                    "model_number": model,
                    "serial_number": f"{maker[:2].upper()}{tag * 37}",
                    "asset_tag": f"OFD-{tag}",
                    "purchase_date": ago(months * 30),
                    "purchase_price": price,
                    "replacement_cost": price,
                    "condition": "good",
                    "tracking_type": "individual",
                    "quantity": 1,
                    "inspection_interval_days": (
                        None if kind == "Radios & Pagers" else 365
                    ),
                    **self.where(area),
                }
                if maker == "Bramley":
                    payload["vendor"] = MISSPELT_VENDORS[tag % 3]
                self.stock[label] = str(
                    pick(self.api.post("/inventory/items", payload), "id")
                )
        for name, kind, area, unit, price, on_hand, reorder in COUNTED:
            row = self.api.post(
                "/inventory/items",
                {
                    "name": name,
                    "category_id": self.kinds[kind]["id"],
                    "unit_of_measure": unit,
                    "purchase_price": price,
                    "replacement_cost": price,
                    "tracking_type": "pool",
                    "quantity": on_hand,
                    "reorder_point": reorder,
                    # Hose and nozzles are tested once a year, and say so.
                    "inspection_interval_days": (
                        365 if kind == "Hose & Appliances" else None
                    ),
                    **self.where(area),
                },
            )
            self.stock[name] = str(pick(row, "id"))

    def supplies(self) -> None:
        self.lots: dict[str, str] = {}
        for name, kind, area, unit, reorder, other_names, lots in MEDICAL:
            row = self.api.post(
                "/medical-supplies/items",
                {
                    "name": name,
                    "category_id": self.kinds[kind]["id"],
                    "unit_of_measure": unit,
                    "tracking_type": "pool",
                    "quantity": 1,
                    "reorder_point": reorder,
                    "also_called": other_names,
                    **self.where(area),
                },
            )
            item_id = self.stock[name] = str(pick(row, "id"))
            path = f"/medical-supplies/items/{item_id}/lots"
            for number, days, quantity in lots:
                lot = self.api.post(
                    path,
                    {
                        "lot_number": number,
                        "expiration_date": ahead(days),
                        "quantity": quantity,
                        "received_date": ago(60),
                        "idempotency_key": str(uuid4()),
                    },
                )
                self.lots[number] = str(pick(lot, "id"))
            # The one unit a counted item must start with lands as a lot with no
            # number or date, and these are stocked from dated lots alone. A lot
            # that still holds units cannot be deleted, so it is emptied first.
            for lot in items(self.api.get(path), "lots"):
                if not pick(lot, "lot_number", "lotNumber"):
                    spare = f"/medical-supplies/lots/{pick(lot, 'id')}"
                    self.api.patch(
                        spare,
                        {
                            "quantity": 0,
                            "expected_quantity": pick(lot, "quantity"),
                        },
                    )
                    self.api.delete(spare)

    def trucks(self) -> None:
        """Checklists for the two rigs, with real lots aboard."""
        chief = Api(self.base_url)
        chief.login()
        rigs = {
            str(pick(r, "unit_number", "unitNumber")): str(pick(r, "id"))
            for r in items(chief.get("/apparatus?page_size=100"), "items")
        }
        for unit, (name, bag, lines) in CHECKLISTS.items():
            template = chief.post(
                "/equipment-checks/templates",
                {
                    "name": name,
                    "check_timing": "start_of_shift",
                    "apparatus_id": rigs[unit],
                    "is_active": True,
                    "compartments": [
                        {
                            "name": bag,
                            "sort_order": 0,
                            "items": [
                                {
                                    "name": line,
                                    "sort_order": order,
                                    "check_type": "quantity",
                                    "required_quantity": count,
                                    "expected_quantity": count,
                                    "has_expiration": True,
                                    "expiration_date": None if supply else ahead(19),
                                    "expiration_warning_days": 30,
                                    "inventory_item_id": (
                                        self.stock[supply] if supply else None
                                    ),
                                }
                                for order, (line, supply, count, _) in enumerate(lines)
                            ],
                        }
                    ],
                },
            )
            detail = chief.get(f"/equipment-checks/templates/{pick(template, 'id')}")
            stocked = {
                str(pick(p, "name")): str(pick(p, "id"))
                for c in items(detail, "compartments")
                for p in items(c, "items")
            }
            for line, _, count, lot in lines:
                if not lot:
                    continue
                path = f"/equipment-checks/items/{stocked[line]}"
                # A line nobody has counted is taken as full, so it is emptied
                # before the lot goes aboard or the truck would hold double.
                chief.put(f"{path}/quantity", {"quantity": 0})
                chief.post(
                    f"{path}/swap",
                    {"inventory_lot_id": self.lots[lot], "quantity": count},
                )
            chief.put(
                f"/equipment-checks/templates/{pick(template, 'id')}",
                {"is_active": True},
            )

    def uniforms(self) -> None:
        """T-shirts only: the polo is what Episode 4 makes."""
        self.api.post(
            "/inventory/items/create-variants",
            {
                "base_name": "Station T-Shirt",
                "sizes": ["s", "m", "l", "xl", "xxl"],
                "colors": ["Navy", "Gray"],
                "category_id": self.kinds["Station Uniforms"]["id"],
                "quantity_per_variant": 6,
                "tracking_type": "pool",
                "create_variant_group": True,
                **self.where("Uniform Bins"),
            },
        )
        for shirt in items(self.api.get("/inventory/items?limit=500"), "items"):
            if (
                shirt["name"].startswith("Station T-Shirt")
                and shirt.get("color") == "Navy"
                and str(pick(shirt, "standard_size", "size")).lower() == "xl"
            ):
                self.api.patch(f"/inventory/items/{shirt['id']}", {"quantity": 0})

    def upkeep(self) -> None:
        """A year of inspections, one repair in hand and one set nearly due out."""
        inspected = [
            # item, days since the last inspection
            *((f"SCBA Pack {n}", 200 + n * 9) for n in range(1, 6)),
            ("SCBA Pack 6", 376),
            *((f"Turnout Coat {n}", 120 + n * 7) for n in range(1, 6)),
            *((f"Turnout Pants {n}", 120 + n * 7) for n in range(1, 6)),
            ("Turnout Coat 6", 349),
            ("Turnout Pants 6", 349),
            *((f"Structural Helmet {n}", 150 + n * 11) for n in range(1, 6)),
            ("Gas Meter 1", 352),
            ("Gas Meter 2", 381),
            ("Thermal Camera 1", 90),
            ("Chainsaw 1", 180),
        ]
        for name, days in inspected:
            self.api.post(
                "/inventory/maintenance",
                {
                    "item_id": self.stock[name],
                    "maintenance_type": "inspection",
                    "description": "Yearly inspection.",
                    "completed_date": ago(days),
                    "next_due_date": ahead(365 - days),
                    "passed": True,
                    "is_completed": True,
                    "performed_by": self.users[MANAGER],
                },
            )
        self.api.post(
            "/inventory/maintenance",
            {
                "item_id": self.stock["Chainsaw 2"],
                "maintenance_type": "repair",
                "scheduled_date": ago(6),
                "description": "Pull cord sticks. Sent to the shop.",
                "is_completed": False,
            },
        )
        for name, role, made, out in (
            ("Turnout Coat 6", "coat", 3520, 120),
            ("Turnout Pants 6", "pants", 3520, 120),
            ("Turnout Coat 1", "coat", 1500, 2150),
        ):
            self.api.post(
                f"/inventory/items/{self.stock[name]}/nfpa-compliance",
                {
                    "manufacture_date": ago(made),
                    "first_in_service_date": ago(made - 60),
                    "expected_retirement_date": ahead(out),
                    "ensemble_role": role,
                },
            )

    def buying(self) -> None:
        vendors = {}
        for vendor in VENDORS:
            row = self.api.post("/inventory/vendors", vendor)
            vendors[vendor["name"]] = str(pick(row, "id"))
        keystone, harbor = vendors["Keystone Fire Supply"], vendors["Harbor Medical"]
        for (
            name,
            item,
            quantity,
            vendor,
            cost,
            due,
            urgency,
            steps,
        ) in (
            ("Exam Gloves, Extra Large", None, 20, harbor, 14, 9, "normal", 2),
            ("Spanner Wrench", None, 6, keystone, 28, -5, "normal", 2),
            ("Absorbent, 40 lb", None, 10, keystone, 19, 14, "low", 0),
        ):
            request = self.api.post(
                "/inventory/reorder-requests",
                {
                    "item_id": self.stock[item or name],
                    "item_name": name,
                    "quantity_requested": quantity,
                    "vendor_id": vendor,
                    "estimated_unit_cost": cost,
                    "expected_delivery_date": ahead(due),
                    "urgency": urgency,
                },
            )
            path = f"/inventory/reorder-requests/{pick(request, 'id')}"
            for step in ("approve", "mark_ordered")[:steps]:
                version = pick(self.api.get(path), "version")
                body = {"action": step, "expected_version": version}
                if step == "mark_ordered":
                    body |= {"vendor_id": vendor, "purchase_order_number": "PO-1184"}
                self.api.post(f"{path}/transition", body)

    def let_go(self) -> None:
        """What is worn out: a write-off waiting, and gear in members' hands."""
        quartermaster = self.sign_in(QUARTERMASTER)
        self.api.patch(
            f"/inventory/items/{self.stock['Structural Helmet 4']}",
            {"condition": "damaged", "status": "in_maintenance"},
        )
        quartermaster.post(
            "/inventory/write-offs",
            {
                "item_id": self.stock["Structural Helmet 4"],
                "reason": "damaged_beyond_repair",
                "description": (
                    "Shell cracked at the brim. Turned in after the barn fire."
                ),
            },
        )
        for name, member in (
            ("Portable Radio 1", "sreyes"),
            ("Portable Radio 2", "gtanaka"),
            ("Turnout Coat 2", "bharlow"),
            ("Turnout Pants 2", "bharlow"),
        ):
            quartermaster.post(
                f"/inventory/items/{self.stock[name]}/assign",
                {
                    "item_id": self.stock[name],
                    "user_id": self.users[member],
                    "assignment_type": "permanent",
                },
            )

    def tags_and_labels(self) -> None:
        with database() as connection, connection.cursor() as cursor:
            cursor.execute(
                "UPDATE organizations SET settings = JSON_MERGE_PATCH("
                "COALESCE(settings, '{}'), %s)",
                ('{"inventory": {"nfc_tracking_enabled": true}}',),
            )
        labelled = [
            item_id
            for name, item_id in self.stock.items()
            if not name.startswith(("Portable Radio", "Gas Meter", "Thermal Camera"))
        ]
        self.api.post("/inventory/labels/mark-printed", {"item_ids": labelled})

    def backdate(self) -> None:
        """Make the storeroom older than this afternoon."""
        with database() as connection, connection.cursor() as cursor:
            cursor.execute(
                "UPDATE inventory_items SET created_at = created_at - INTERVAL 400 DAY"
            )
            # Everything was first seen when it was added; most was handled
            # again this year, and the last few of each kind were not.
            cursor.execute(
                "UPDATE inventory_nfc_scans SET scanned_at = scanned_at"
                " - INTERVAL 40 DAY"
            )
            for name, days in (
                ("Halligan Bar 4", 395),
                ("Portable Radio 8", 372),
                ("Structural Helmet 5", 310),
                ("Spanner Wrench", 240),
                ("Chainsaw 1", 205),
            ):
                cursor.execute(
                    "UPDATE inventory_nfc_scans SET scanned_at = UTC_TIMESTAMP()"
                    " - INTERVAL %s DAY WHERE item_id = %s",
                    (days, self.stock[name]),
                )
            cursor.execute(
                "DELETE FROM inventory_nfc_scans WHERE item_id = %s",
                (self.stock["Thermal Camera 2"],),
            )

    def find_people(self) -> None:
        self.api.login()
        self.users = {
            u["username"]: str(u["id"])
            for u in items(self.api.get("/users?limit=200"), "users")
        }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default="http://localhost:3001")
    parser.add_argument("--stage", choices=["people", "storeroom"], required=True)
    args = parser.parse_args()
    check_database()
    seeder = Seeder(args.base_url)
    stages = {
        "people": (seeder.people, seeder.rigs),
        "storeroom": (
            seeder.find_people,
            seeder.places,
            seeder.categories,
            seeder.gear,
            seeder.supplies,
            seeder.trucks,
            seeder.uniforms,
            seeder.upkeep,
            seeder.buying,
            seeder.let_go,
            seeder.tags_and_labels,
            seeder.backdate,
        ),
    }
    for step in stages[args.stage]:
        print(f"==> {step.__name__}", flush=True)
        step()


if __name__ == "__main__":
    main()
