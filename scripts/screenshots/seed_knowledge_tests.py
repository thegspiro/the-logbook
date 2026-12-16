#!/usr/bin/env python3
"""Seed the online knowledge tests guide on the loopback screenshot stack."""

from pathlib import Path

from seed_demo_data import Api, Seeder, items as response_items

API_URL = "http://127.0.0.1:3001"
TESTS = "/training/knowledge-tests"
LIBRARY = "/training/knowledge-test-library"
TEST_NAME = "Engine 4 Training and EMS Review"
BANK_NAME = "Shared Dispatch Drills"
IMAGE = f"http://localhost:3000/@fs/{Path(__file__).with_name('knowledge-test-panel.svg').resolve()}"


def options(*choices):
    return [{"text": text, "correct": correct} for text, correct in choices]


def items(**labels):
    return [{"id": key, "text": label} for key, label in labels.items()]


def examples(ems_id, apparatus_id):
    return [
        (
            "single_choice",
            "Which compartment holds the trauma bag on the training engine?",
            {
                "options": options(
                    ("Driver-side compartment", True),
                    ("Cab", False),
                    ("Rear step", False),
                ),
            },
        ),
        (
            "multiple_choice",
            "Select the two radio items on the drill packing list.",
            {
                "options": options(
                    ("Portable radio", True),
                    ("Hydrant wrench", False),
                    ("Spare battery", True),
                    ("Clipboard", False),
                ),
            },
        ),
        (
            "true_false",
            "Use the incident number shown on the dispatch sheet in the training report.",
            {
                "options": options(("True", True), ("False", False)),
            },
        ),
        (
            "rating_scale",
            "How confident are you giving a radio handoff during a drill?",
            {
                "config": {
                    "min_label": "Not yet confident",
                    "max_label": "Very confident",
                },
            },
        ),
        (
            "open_ended",
            "Write a two-sentence handoff for the simulated patient encounter.",
            {
                "config": {
                    "rubric": "Include the chief complaint, a relevant finding and the change observed during transport."
                },
            },
        ),
        (
            "short_text",
            "Enter the abbreviation for personal protective equipment.",
            {
                "config": {
                    "accepted_answers": ["PPE", "personal protective equipment"]
                },
            },
        ),
        (
            "matching",
            "Match each item to its compartment on the training engine.",
            {
                "category_id": ems_id,
                "config": {
                    "premises": items(
                        radio="Portable radio",
                        bag="Trauma bag",
                        wrench="Hydrant wrench",
                    ),
                    "responses": items(
                        cab="Cab",
                        driver="Driver-side compartment",
                        rear="Rear compartment",
                    ),
                    "pairs": {"radio": "cab", "bag": "driver", "wrench": "rear"},
                },
            },
        ),
        (
            "ordering",
            "Put the station drill documentation steps in order.",
            {
                "config": {
                    "items": items(
                        open="Open the drill record",
                        enter="Enter attendance",
                        save="Save the record",
                    )
                },
            },
        ),
        (
            "fill_in_blank",
            "On the drill sheet, use the {{channel}} channel and meet at {{location}}.",
            {
                "config": {
                    "blanks": [
                        {"id": "channel", "accepted_answers": ["Training"]},
                        {"id": "location", "accepted_answers": ["Bay 2"]},
                    ]
                },
            },
        ),
        (
            "numeric",
            "The drill inventory calls for a 50 ft rope. Enter its length in feet.",
            {
                "config": {"answer": 50, "unit": "ft", "tolerance": 1},
            },
        ),
        (
            "image_based",
            "Which marked control is the intake on this training panel?",
            {
                "image_url": IMAGE,
                "category_id": apparatus_id,
                "options": options(("A", True), ("B", False)),
            },
        ),
        (
            "hotspot",
            "Click the intake on the training panel.",
            {
                "image_url": IMAGE,
                "config": {
                    "regions": [
                        {
                            "id": "intake",
                            "shape": "rect",
                            "x": 0.18,
                            "y": 0.3,
                            "width": 0.21,
                            "height": 0.46,
                        }
                    ]
                },
            },
        ),
        (
            "categorization",
            "Sort the equipment into EMS or Water supply.",
            {
                "config": {
                    "categories": items(ems="EMS", water="Water supply"),
                    "items": [
                        {"id": "bag", "text": "Trauma bag", "category_id": "ems"},
                        {
                            "id": "dressings",
                            "text": "Spare dressings",
                            "category_id": "ems",
                        },
                        {
                            "id": "wrench",
                            "text": "Hydrant wrench",
                            "category_id": "water",
                        },
                    ],
                },
            },
        ),
        (
            "options_grid",
            "Choose each item's home on the demo equipment checklist.",
            {
                "config": {
                    "columns": items(
                        cab="Cab", side="Side compartment", station="Station"
                    ),
                    "rows": [
                        {"id": "radio", "text": "Portable radio", "column_id": "cab"},
                        {"id": "light", "text": "Flashlight", "column_id": "side"},
                        {"id": "board", "text": "Clipboard", "column_id": "station"},
                    ],
                },
            },
        ),
        (
            "calculated_numeric",
            "A drill uses {{packs}} packs of {{items}} training dressings. How many dressings is that?",
            {
                "config": {
                    "variables": [
                        {"name": "packs", "min": 2, "max": 5},
                        {"name": "items", "min": 4, "max": 8},
                    ],
                    "formula": "packs * items",
                    "unit": "dressings",
                    "answer_decimals": 0,
                },
            },
        ),
        (
            "image_labeling",
            "Label the intake and discharge on the training panel.",
            {
                "image_url": IMAGE,
                "config": {
                    "labels": items(intake="Intake", discharge="Discharge", cap="Cap"),
                    "zones": [
                        {
                            "id": "a",
                            "x": 0.22,
                            "y": 0.39,
                            "width": 0.13,
                            "height": 0.28,
                            "label_id": "intake",
                        },
                        {
                            "id": "b",
                            "x": 0.65,
                            "y": 0.39,
                            "width": 0.13,
                            "height": 0.28,
                            "label_id": "discharge",
                        },
                    ],
                },
            },
        ),
        (
            "inline_dropdown",
            "Log the drill under {{record}} and file the training sheet with {{recipient}}.",
            {
                "config": {
                    "dropdowns": [
                        {
                            "id": "record",
                            "options": items(
                                training="Training", maintenance="Maintenance"
                            ),
                            "correct_option_id": "training",
                        },
                        {
                            "id": "recipient",
                            "options": items(
                                officer="Training Officer", treasurer="Treasurer"
                            ),
                            "correct_option_id": "officer",
                        },
                    ]
                },
            },
        ),
        (
            "highlight_text",
            "Highlight the sentence that gives the staging instruction.",
            {
                "config": {
                    "passage": "Engine 4 is responding. [[Stage in the east lot.]] The drill starts at 09:00.",
                    "unit": "sentence",
                },
            },
        ),
        (
            "file_upload",
            "Upload a photo of the training checklist or a short simulated radio handoff video.",
            {
                "config": {
                    "rubric": "Show the completed checklist or give a clear simulated handoff.",
                    "max_files": 2,
                },
            },
        ),
    ]


def ensure_named(api, path, name, **fields):
    for entry in api.get(path):
        if entry["name"] == name:
            return entry
    return api.post(path, {"name": name, **fields})


def seed():
    admin = Api(API_URL)
    admin.login()
    topics = LIBRARY + "/categories"
    ems_id = ensure_named(admin, topics, "EMS")["id"]
    apparatus_id = ensure_named(admin, topics, "Apparatus")["id"]
    bank = ensure_named(admin, LIBRARY + "/banks", BANK_NAME)
    bank_path = f"{LIBRARY}/banks/{bank['id']}"
    bank = admin.get(bank_path)
    title = "Engine 4 dispatch drill"
    scenario = next((s for s in bank["scenarios"] if s["title"] == title), None)
    if not scenario:
        bank = admin.post(
            bank_path + "/scenarios",
            {
                "title": title,
                "narrative": "Dispatch sends Engine 4 to a simulated incident at the training center. Stage in the east lot; the west entrance is closed for the exercise.",
                "locked_progression": True,
            },
        )
        scenario = next(s for s in bank["scenarios"] if s["title"] == title)
    for index, (prompt, choices) in enumerate(
        [
            (
                "Where does dispatch want Engine 4 to stage?",
                options(("East lot", True), ("West entrance", False)),
            ),
            (
                "Which entrance is closed for the exercise?",
                options(("West entrance", True), ("East lot", False)),
            ),
        ]
    ):
        if not any(q["prompt"] == prompt for q in bank["questions"]):
            bank = admin.post(
                bank_path + "/questions",
                {
                    "question_type": "single_choice",
                    "prompt": prompt,
                    "options": choices,
                    "scenario_id": scenario["id"],
                    "scenario_position": index,
                },
            )

    test = ensure_named(
        admin,
        TESTS,
        TEST_NAME,
        description="A simulated fire and EMS drill that demonstrates all 19 question types.",
        bank_ids=[bank["id"]],
        question_count=20,
        draw_rules=[
            {"category_id": ems_id, "question_type": "matching", "count": 1},
            {"category_id": apparatus_id, "question_type": "image_based", "count": 1},
        ],
        shuffle_questions=False,
        scoring_mode="partial",
    )
    test_path = f"{TESTS}/{test['id']}"
    test = admin.get(test_path)
    for index, (kind, prompt, fields) in enumerate(examples(ems_id, apparatus_id)):
        if not any(q["prompt"] == prompt for q in test["questions"]):
            test = admin.post(
                test_path + "/questions",
                {
                    "question_type": kind,
                    "prompt": prompt,
                    "sort_order": index,
                    **fields,
                },
            )
    if test["status"] != "published":
        admin.patch(test_path, {"status": "published"})

    reviewer_demo = next(
        user
        for user in response_items(admin.get("/users?limit=200"), "users")
        if user["username"] == Seeder.SECOND_MEMBER_USERNAME
    )
    member = Seeder(admin, API_URL).member_session(
        API_URL, reviewer_demo["id"], Seeder.SECOND_MEMBER_USERNAME
    )
    card = next(entry for entry in member.get(TESTS) if entry["id"] == test["id"])
    latest = card.get("my_latest_attempt")
    if not latest or latest["status"] != "pending_review":
        attempt = member.post(test_path + "/attempts")
        question = next(
            q for q in attempt["questions"] if q["question_type"] == "open_ended"
        )
        path = f"{TESTS}/attempts/{attempt['id']}"
        member.put(
            path + "/answers",
            {
                "answers": {
                    question[
                        "id"
                    ]: "The simulated patient reported dizziness after the drill. They were alert on contact and said the dizziness eased during the simulated transport.",
                }
            },
        )
        attempt = member.post(path + "/submit")
        if attempt["status"] != "pending_review":
            raise RuntimeError("The demo handoff did not enter the grading queue")
    print(
        f"Seeded {TEST_NAME} with 19 question types, a locked scenario and a pending review."
    )


if __name__ == "__main__":
    seed()
