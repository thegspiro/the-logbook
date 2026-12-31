"""What a member signed in at a shared station may reach.

A station is given a list of areas. A session opened at it may call the
endpoints of those areas, plus the few in ``ALWAYS`` that every screen needs,
and nothing else. Checked for every request in ``get_current_user``.

**Closed by default.** An endpoint that no rule names is refused, so a new one
stays off stations until somebody adds it here. This only narrows: the
endpoint's own permission check still runs, so a station never lets a member do
what they could not do on their own phone.
"""

import re
from collections.abc import Iterable
from typing import NamedTuple, Optional

_API = "/api/v1"

# What a station's screen sends when somebody touches it (``useIdleTimer``), and
# the one request that counts as activity there. Pages that reload themselves
# would otherwise keep a station nobody is using signed in.
STATION_TOUCH_PATH = f"{_API}/auth/session-settings"


class Rule(NamedTuple):
    """``path`` is matched whole, against the path after ``/api/v1``."""

    methods: frozenset[str]
    path: re.Pattern[str]


class StationArea(NamedTuple):
    key: str
    label: str
    # Shown to whoever sets the station up.
    description: str
    # The organization module the area belongs to; None when it is always on.
    module: Optional[str]
    rules: tuple[Rule, ...]
    # The labels and documents it prints. One address prints for every module and
    # takes the module in the body, where the rules above cannot see it.
    prints: frozenset[str] = frozenset()


_ANY = frozenset({"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"})
_READ = frozenset({"GET", "HEAD"})


def _everything_under(prefix: str) -> Rule:
    return Rule(_ANY, re.compile(rf"{re.escape(prefix)}(/.*)?"))


def _call(method: str, path: str) -> Rule:
    methods = _READ if method == "GET" else frozenset({method})
    return Rule(methods, re.compile(path))


# Needed by the shell around every page.
ALWAYS: tuple[Rule, ...] = (
    _call("GET", r"/auth/(me|session-settings)"),
    _call("POST", r"/auth/logout"),
    _call("PUT", r"/station-session/return-point"),
    _call("GET", r"/organization/modules"),
    _call("GET", r"/operational-ranks/?"),
    _call("POST", r"/errors/log"),
)

_ID = r"[^/]+"
# Where lists share the address of one record ("/items/export" beside
# "/items/{id}"), so that a rule for the record does not open them.
_UUID = r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"


def _read(*paths: str) -> tuple[Rule, ...]:
    return tuple(_call("GET", path) for path in paths)


# Lists that pickers and headings read. Each keeps its own permission check.
_MEMBERS = _read(r"/users/?")
_ROOMS = _read(r"/locations/?")
_PRINTING = (
    *_read(r"/label-printers/?", rf"/label-preset/{_ID}"),
    # The printer and label size last chosen, which the page puts back next time.
    _call("PUT", rf"/label-preset/{_ID}"),
    _call("POST", r"/labels/(preview|generate|print)"),
    _call("POST", r"/station-documents/(preview|print)"),
)
_SCAN_A_MEMBER = (_call("POST", r"/member-badges/resolve"),)
_SETTINGS = _read(r"/organization/settings")
# A member's own request to be excused, which replying "Not going" can send.
# Deciding requests stays off stations.
_ASK_TO_BE_EXCUSED = tuple(
    rule
    for base in (r"/meetings/waiver-requests", r"/training/waivers/requests")
    for rule in (
        _call("GET", rf"{base}/(policy|eligibility|series-eligibility|mine)"),
        _call(
            "POST",
            rf"{base}(/(series|with-attachments|series/with-attachments|declined-without-asking))?",
        ),
    )
)

# What My Training offers on a member's own request once it is sent.
_OWN_WAIVER_REQUESTS = (
    *_ASK_TO_BE_EXCUSED,
    # Whether the member decides any requests, and how many wait. Counts only.
    *_read(r"/training/waivers/requests/attention"),
    _call(
        "POST",
        rf"/training/waivers/requests/({_ID}/(withdraw|confirm|respond)"
        rf"|series/{_ID}/withdraw)",
    ),
)

# How the department is set up. Pages read some of it, but nobody changes it
# from a screen in a shared room, whichever area it falls under.
_DEPARTMENT_SETTINGS = re.compile(
    r"/(apparatus/(types|statuses|maintenance-types|evoc-levels)"
    r"|compliance/config"
    r"|crr/(settings|activity-types|measures|tags)"
    r"|events/settings"
    r"|inventory/(allowances|setup)"
    r"|scheduling/((shift-|eligibility/)?settings|external-hours/(agencies|apparatus))"
    r"|training/(certifications/alert-settings|module-config/config"
    r"|shift-evaluation-templates|submissions/config"
    r"|waivers/requests/policy))(/.*)?"
    # What every crew is asked to check. Doing a check, and counting or
    # replacing what is on the truck, are not here.
    r"|/equipment-checks/((templates|compartments|inventory-links)(/.*)?"
    rf"|items/{_ID})/?"
)

# Who may drive a rig, who may teach, and what makes a member qualified. Read at a
# station, but granted from the officer's own phone or computer: whoever came
# next to a screen left signed in could certify themselves.
_QUALIFYING = re.compile(
    r"/(apparatus/operators|training/instructors/qualifications"
    r"|qualifications/department)(/.*)?"
    # A course can certify a qualification, and whoever is recorded as completing
    # it then holds it. So the same goes for what a course is, and for every way
    # an officer gives credit for one. Attaching a certificate stays, as does a
    # member sending in their own training, which waits for a review.
    r"|/training/records(/[^/]+)?/?"
    r"|/training/(courses|course-links|double-credit|sessions/approve)(/.*)?"
)

# Never opened at a station, though an area covers the address. A member's
# private calendar link works without a sign-in until it is reset, and so does an
# outside preceptor's evaluation link until it expires. Matching people to an
# outside training provider and importing past shifts or training are office work,
# with lists that show members' email addresses. The last two are run by other
# systems and not by a page.
_NEVER = re.compile(
    r"/(scheduling/(calendar-feed|history-import)"
    r"|training/(external|import|shift-evaluations/preceptor-links"
    r"|certifications/process-alerts|xapi))(/.*)?"
)

# Why a member was excused can be a diagnosis or a treatment, so nobody reads or
# decides it from a screen in a shared room. A member's own requests
# (``_OWN_WAIVER_REQUESTS``) are the exception.
# The time-off list and one request answer with the member's own at a station.
_MAY_BE_MEDICAL = re.compile(
    r"/training/(waivers|requirements/[^/]+/overrides)(/.*)?"
    r"|/scheduling/time-off/[^/]+/review"
    # What protective gear was exposed to, such as blood or chemicals, and at which
    # call. The page shows it beside the name of the member who wears that gear.
    r"|/inventory/items/[^/]+/exposures(/.*)?"
)

# SEC: an officer's view of a knowledge test carries its answers, and so does the
# question library, so a station opens only what sitting a test needs. Writing
# and grading tests wait for the officer's own phone or computer. What is left
# answers an officer as it does any member (``at_station`` in knowledge_tests.py).
_KNOWLEDGE_TESTS = re.compile(r"/training/knowledge-test(s|-library)(/.*)?")
_ATTEMPT = rf"/training/knowledge-tests/attempts/{_UUID}"
_SIT_A_KNOWLEDGE_TEST = (
    *_read(
        rf"/training/knowledge-tests(/{_UUID}(/attempts)?)?",
        _ATTEMPT,
    ),
    _call("POST", rf"/training/knowledge-tests/{_UUID}/attempts"),
    _call("PUT", rf"{_ATTEMPT}/answers"),
    _call("POST", rf"{_ATTEMPT}/(leave|return|submit|evidence/{_ID})"),
    _call("DELETE", rf"{_ATTEMPT}/evidence/{_ID}"),
)

# SEC: a file stays on the screen's computer after the member signs out, for the
# next person to open: a whole exported list, or an attached certificate. The
# Pi's browser is set to save nothing, but a station can be any browser. Labels
# and check sheets are printed and vehicle photos are shown on the page, so they
# are not here.
_FILES = re.compile(
    r"/.+/export(/.*)?|/events/[^/]+/rsvps/export-record"
    r"|/.+/(download|import-template|csv-sample)"
    r"|/apparatus/[^/]+/documents/[^/]+/file"
)

# An exception lets a member drive without the certification their rig requires,
# and the list gives everyone's reasons and restrictions. Asking for one grants
# nothing, so an officer refused a driver can still do that; the list and every
# decision wait for the chief's own phone or computer.
_DRIVER_EXCEPTIONS = re.compile(r"/apparatus/driver-exceptions(/.*)?")
_ASK_FOR_A_DRIVER_EXCEPTION = (
    _call("GET", r"/apparatus/driver-exceptions/approvers"),
    _call("POST", r"/apparatus/driver-exceptions"),
)

# SEC: officers' work about everybody, which an officer who walks away would leave
# open: every member's shift reports and evaluations with their comments, the
# review of a report, deciding whether training or outside shifts members logged
# count (with their notes and why one was turned down), the compliance records signed
# in the officer's name or emailed to an address typed in, and the NFC tag register. What stays is writing a report, the officer's
# own, and those about the member. ``at_station`` in shift_completion.py,
# shift_evaluations.py and training_submissions.py holds one record to the same.
_OFFICE_WORK = re.compile(
    r"/training/shift-reports/(all|by-status|pending-review|flagged|batch-review"
    r"|trainee/.+|[^/]+/review)"
    r"|/training/shift-evaluations/members/.+"
    r"|/training/submissions/(all|pending|crew/[^/]+/approve"
    r"|[^/]+/(review|reverse-approval))"
    r"|/scheduling/external-hours/[^/]+/(approve|reject|restore)"
    r"|/scheduling/members/.+"
    # Time members logged before a shift, which counts once an officer approves it.
    # Starting and ending one's own stays. So is crediting past outreach sheets.
    r"|/scheduling/pre-shift-work/(pending|[^/]+/review)"
    r"|/scheduling/shifts/[^/]+/pre-shift-work|/scheduling/outreach-credit"
    r"|/compliance/(attestations|reports|monthly-emails)(/.*)?"
    # Members who say they were at an event: their reasons, and times that count
    # as attendance once approved. Asking, and taking it back, stay.
    r"|/events/attendance-petitions/pending"
    r"|/events/[^/]+/attendance-petitions/[^/]+/(approve|reject)"
    # The register of every tag, where one can be pointed at another item, marked
    # lost or unlinked. Reading a tag and adding one to an item stay. So does the
    # list of one item's tags, which names what is on the item in hand.
    r"|/inventory/nfc-tags(/.*)?"
    # The self-service kiosk acts for whoever's card is tapped, not for the member
    # signed in, and is a screen of its own.
    r"|/inventory/kiosk/.+"
    # Whether the department accepts a loss, which a second manager decides, and
    # what a member is charged for one. Reporting a loss stays.
    r"|/inventory/(charges|issuances/[^/]+/charge|write-offs/[^/]+/review)"
    # Putting recalled medical stock back into use. Recording a recall, which
    # takes stock out of use, stays.
    r"|/medical-supplies/recalls/[^/]+/lift"
    # Messages that reach the crew or the whole membership under the signed-in
    # member's name. A reminder's wording is fixed, but every press sends it again.
    r"|/events/[^/]+/(notify|volunteer-call|send-reminders)"
    r"|/apparatus-events/events/[^/]+/(crew-message|seat-call)"
)
# SEC: changes that reach a whole list or a whole group at once. One request from a
# screen left signed in could fill the department's records with a file somebody
# else brought, or retire, issue or fold together more than anyone could put right
# by hand. What stays works on the things at the counter: one item, a delivery
# typed in line by line, gear handed to one member or taken back.
_MANY_AT_ONCE = re.compile(
    r"/(inventory|medical-supplies)/items/import|/events/import-csv"
    r"|/inventory/items/(bulk|create-variants|[^/]+/bulk-issue)"
    r"|/medical-supplies/items/bulk-retire"
    r"|/inventory/impact-planner(/.*)?|/inventory/vendors/[^/]+/merge"
)
# SEC: how every member stands, and what each still owes, on one screen for whoever
# comes next: the officers' overviews and reports. One member's record, a class
# list and a shift's crew are what a station is for, and stay.
# What members said of a course, and how they scored in it, is here too: the page
# lists everybody's, comments included.
_EVERYBODYS_STANDING = re.compile(
    r"/compliance/(annual-report|contributed-hours|incomplete-records"
    r"|iso-readiness|record-completeness)"
    r"|/training/(certifications/expiring|competency/department|compliance-matrix"
    r"|dashboard-summary|effectiveness/.+|expiring-certifications"
    r"|programs/programs/[^/]+/(eligibility|enrollments)"
    r"|records/member-status"
    r"|reports/compliance-forecast)"
    r"|/scheduling/(reports(/.*)?|seat-hours)"
)
# SEC: Training is read by its whole address, so a page a station leaves out
# (trainingAdminAreasFor.ts) would still answer whoever typed its address: skill
# sign-offs waiting with an officer's notes, every member's skill levels, class
# rosters. What a member reads about themselves stays.
_HIDDEN_TRAINING_PAGES = re.compile(
    r"/training/(cohorts(?!/mine$)(/.*)?|competency/(matrices|members)(/.*)?"
    r"|course-links(/.*)?|double-credit|multi-agency(/.*)?"
    r"|recertification/pathways(/.*)?|skill-evaluations(/.*)?"
    r"|submissions/pending/count)"
)
# SEC: calling an event or a shift off sends the reason somebody types to everybody
# who was coming, under the signed-in officer's name, and deleting one takes it out
# of the records without a word. A shift can still be changed and staffed. A vehicle
# leaving the fleet, archived or deleted, does not come back either.
_CALLING_IT_OFF = (
    _call("POST", rf"/events/{_ID}/(cancel|cancel-series|postpone)"),
    _call("DELETE", rf"/events/{_ID}(/series)?"),
    _call("POST", rf"/scheduling/shifts/{_ID}/cancel"),
    _call("DELETE", rf"/scheduling/shifts/{_ID}"),
    _call("POST", rf"/apparatus/{_ID}/archive"),
    _call("DELETE", rf"/apparatus/{_ID}"),
)
# Lists of everybody's that share an address with adding one's own.
_EVERYBODYS_LISTS = _read(
    r"/scheduling/external-hours/?", rf"/events/{_ID}/attendance-petitions"
)

# SEC: Training is read widely but changed narrowly. Most of its changes are an
# officer deciding about somebody else (enrolling them in a program, marking a
# step or the whole of it done, accepting a test), and finishing a program can
# make a member an operator. So each change a station may make is named here: a
# member's own, the paperwork of a class, and scoring a test as it is run.
# Accepting, releasing or voiding that test is not here, and an official test
# finished at a station waits for that whoever ran it (``complete_test``).
_TRAINING_SUBMISSION = rf"/training/submissions/{_ID}"
_SKILL_TEST = r"/training/skills-testing/tests"
_TRAINING_CHANGES = (
    _call("POST", r"/training/submissions(/(crew|with-attachment))?"),
    _call("PATCH", _TRAINING_SUBMISSION),
    _call("DELETE", rf"{_TRAINING_SUBMISSION}(/attachments/{_ID})?"),
    _call("POST", rf"{_TRAINING_SUBMISSION}/(attachments|submit)"),
    # ``_MAY_BE_MEDICAL`` narrows this to the member's own.
    _everything_under("/training/waivers/requests"),
    *_SIT_A_KNOWLEDGE_TEST,
    # Attaching the paperwork to a record. The record itself is ``_QUALIFYING``.
    _call("POST", rf"/training/records/{_ID}/attachments"),
    _call("DELETE", rf"/training/records/{_ID}/attachments/{_ID}"),
    _call("POST", rf"{_SKILL_TEST}(/{_ID}/(complete|cancel))?"),
    _call("PUT", rf"{_SKILL_TEST}/{_ID}"),
    _call("DELETE", rf"{_SKILL_TEST}/{_ID}/discard"),
)
# SEC: Scheduling is changed one shift at a time here: running it, staffing it and
# closing it out, and a member's own sign-ups, time off, trades and hours. What
# shapes many shifts to come waits for the manager's own device: which platoon
# each member is in, the rotations that build months of shifts from it, the shift
# templates and the department's vehicles.
_SCHEDULING_CHANGES = (
    *(
        _everything_under(f"/scheduling/{kind}")
        for kind in (
            "assignments",
            "attendance",
            "calls",
            "dashboard",
            "external-hours",
            "pre-shift-work",
            "shifts",
            "standing-shifts",
            "swap-requests",
            "time-off",
        )
    ),
)
# Writing up a shift, which Scheduling opens too. Signing off a skill a report
# recorded is an evaluator's decision, and counts toward the trainee's program.
_SHIFT_WRITE_UPS = (
    _everything_under("/training/shift-reports"),
    _everything_under("/training/shift-evaluations"),
)

# SEC: Events is read widely but changed narrowly: replies, attendance, guests and
# closing an event out. Creating, publishing or editing one tells everybody it
# concerns under the signed-in officer's name, an edit can reach a whole series, and
# handing one over leaves another account running it for good. So setting an event
# up waits for the officer's own device, as do the templates events are made from,
# the files on them and the rigs planned for them.
_EVENT = rf"/events/{_ID}"
_APPARATUS_EVENT = rf"/apparatus-events/events/{_ID}"
_EVENT_CHANGES = (
    # A member's own reply, arrival and request to be marked present.
    _call("POST", rf"{_EVENT}/(rsvp|rsvp-series|self-check-in|attendance-petitions)"),
    _call("DELETE", rf"{_EVENT}/attendance-petitions/mine"),
    # Who is coming and who came.
    _call("POST", rf"{_EVENT}/(check-in|add-attendee|bulk-add-attendees)"),
    _call("PATCH", rf"{_EVENT}/rsvps/{_ID}/override"),
    _call("DELETE", rf"{_EVENT}/rsvps/{_ID}"),
    _call("POST", rf"{_EVENT}/(promote-waitlist|staffing)"),
    # Visitors, and the code they scan.
    _call("POST", rf"{_EVENT}/guest-check-in-link(/rotate)?"),
    _call("PUT", rf"{_EVENT}/guest-headcount"),
    _call("POST", rf"{_EVENT}/external-attendees"),
    _call("PATCH", rf"{_EVENT}/external-attendees/{_ID}(/check-in)?"),
    _call("DELETE", rf"{_EVENT}/external-attendees/{_ID}"),
    # Closing it out.
    _call(
        "POST",
        rf"{_EVENT}/(record-times|end-event|finalize-attendance|reopen-attendance)",
    ),
    _call("PUT", rf"{_EVENT}/outreach-closeout"),
    # The seats on a rig at an event, one at a time.
    _call("PUT", rf"{_APPARATUS_EVENT}/seats/{_ID}/assignment"),
    _call("POST", rf"{_APPARATUS_EVENT}/seats/{_ID}/(claim|release)"),
    _call("POST", rf"{_APPARATUS_EVENT}/requests/{_ID}/(approve|decline|withdraw)"),
)

STATION_AREAS: dict[str, StationArea] = {
    area.key: area
    for area in (
        StationArea(
            key="inventory",
            label="Inventory",
            description="Items, issuing, checkouts, storage areas and checklists",
            module="inventory",
            rules=(
                _everything_under("/inventory"),
                _everything_under("/equipment-checks"),
                *_ROOMS,
                *_PRINTING,
                *_SCAN_A_MEMBER,
                *_SETTINGS,
                *_read(
                    r"/admin-hub/inventory/summary",
                    r"/facilities/?",
                    r"/roles/?",
                    r"/scheduling/apparatus-options",
                    # A checklist line can name a medical supply.
                    r"/medical-supplies/(categories|summary)",
                    rf"/medical-supplies/items(/{_UUID})?",
                ),
                _call("POST", r"/medical-supplies/items/create-if-absent"),
            ),
            prints=frozenset({"inventory", "storage_areas", "apparatus_check_sheet"}),
        ),
        StationArea(
            key="medical_supplies",
            label="Medical supplies",
            description="Medical stock, lots, expiry dates and recalls",
            module="medical_supplies",
            rules=(_everything_under("/medical-supplies"), *_ROOMS),
        ),
        StationArea(
            key="events",
            label="Events",
            description="The calendar, sign-ups, attendance and outreach events",
            module=None,
            rules=(
                *_read(r"/(events|apparatus-events)(/.*)?"),
                *_EVENT_CHANGES,
                _everything_under("/member-audience"),
                _everything_under("/crr"),
                *_MEMBERS,
                *_ROOMS,
                *_read(
                    r"/admin-hub/events/summary",
                    # The roles an event can ask for. The requests themselves stay
                    # off stations: each is a member of the public's name, contact
                    # details and address.
                    r"/event-requests/outreach-roles",
                    r"/integrations/connected",
                    r"/dashboard/community-engagement(/events)?",
                    r"/outreach-goals/?",
                    r"/roles/?",
                    r"/scheduling/apparatus-options",
                    rf"/scheduling/shifts/{_UUID}"
                    r"(/(standing-claim|trade-candidates))?",
                    r"/training/(categories|courses|requirements)/?",
                    rf"/training/programs/programs(/{_ID}/phases)?",
                    rf"/training/sessions/by-event/{_ID}(/approval)?",
                ),
                *_ASK_TO_BE_EXCUSED,
                # The seats on an event's sign-up sheet. A sheet is a shift, and
                # ``get_current_user`` refuses the crews' own shifts here
                # (``sheet_only_shift``).
                Rule(
                    frozenset({"POST", "DELETE"}),
                    re.compile(rf"/scheduling/shifts/{_UUID}/(signup|waitlist)"),
                ),
                _call("POST", rf"/scheduling/shifts/{_UUID}/assignments"),
                _call("POST", r"/scheduling/swap-requests"),
            ),
        ),
        StationArea(
            key="scheduling",
            label="Scheduling",
            description="Shifts, sign-ups, time off, trades and shift reports",
            module="scheduling",
            rules=(
                *_read(r"/scheduling(/.*)?"),
                *_SCHEDULING_CHANGES,
                *_SHIFT_WRITE_UPS,
                *_ASK_FOR_A_DRIVER_EXCEPTION,
                *_MEMBERS,
                *_PRINTING,
                *_SETTINGS,
                *_read(
                    r"/admin-hub/scheduling/summary",
                    r"/apparatus-events/calendar",
                    r"/equipment-checks/templates",
                    r"/qualifications/?",
                    r"/training/module-config/(config|skill-names)",
                    r"/training/programs/programs",
                    r"/users/leaves-of-absence/me",
                    r"/users/membership-tiers/names",
                ),
            ),
            prints=frozenset({"shift_roster"}),
        ),
        StationArea(
            key="apparatus",
            label="Apparatus",
            description="Vehicle records, maintenance, fuel and operators",
            module="apparatus",
            rules=(
                _everything_under("/apparatus"),
                *_MEMBERS,
                *_ROOMS,
                *_PRINTING,
                *_read(r"/scheduling/shift-settings"),
            ),
            prints=frozenset({"apparatus"}),
        ),
        StationArea(
            key="training",
            label="Training",
            description="Courses, records, programs, skills tests and submissions",
            module="training",
            rules=(
                *_read(r"/(training|compliance|qualifications)(/.*)?"),
                *_TRAINING_CHANGES,
                *_SHIFT_WRITE_UPS,
                *_MEMBERS,
                *_ROOMS,
                *_SCAN_A_MEMBER,
                *_SETTINGS,
                *_read(
                    r"/admin-hub/training/summary",
                    r"/admin-hours/categories",
                    r"/event-requests/outreach-roles",
                    r"/events/(templates|visible-event-types)?",
                    r"/events",
                    r"/inventory/members-summary",
                    r"/roles/?",
                    r"/scheduling/(apparatus-options|settings|shift-settings)",
                    r"/users/membership-tiers/names",
                ),
            ),
        ),
    )
}


_SHIFT = re.compile(rf"{_API}/scheduling/shifts/({_UUID})(?:/|$)")


# Under the checklists' address, but filed on the rig's record in Apparatus.
_REPAIR = re.compile(rf"/equipment-checks/checks/{_ID}/repair")


def normalize_areas(areas: Iterable[str]) -> list[str]:
    """The canonical stored shape: known keys, once each, in this file's order."""
    wanted = set(areas)
    unknown = wanted - STATION_AREAS.keys()
    if unknown:
        raise ValueError("One of those areas cannot be opened at a station.")
    if not wanted:
        raise ValueError("Choose at least one area.")
    return [key for key in STATION_AREAS if key in wanted]


def _matches(rules: Iterable[Rule], method: str, rest: str) -> bool:
    return any(method in rule.methods and rule.path.fullmatch(rest) for rule in rules)


def station_allows(areas: Iterable[str], method: str, path: str) -> bool:
    """Whether a station with ``areas`` may make this request.

    An area that is stored but no longer defined opens nothing.
    """
    if not path.startswith(_API + "/"):
        return False
    rest = path[len(_API) :]
    if any(
        closed.fullmatch(rest)
        for closed in (
            _NEVER,
            _FILES,
            _OFFICE_WORK,
            _MANY_AT_ONCE,
            _EVERYBODYS_STANDING,
            _HIDDEN_TRAINING_PAGES,
        )
    ):
        return False
    if _matches((*_EVERYBODYS_LISTS, *_CALLING_IT_OFF), method, rest):
        return False
    if _MAY_BE_MEDICAL.fullmatch(rest) and not _matches(
        _OWN_WAIVER_REQUESTS, method, rest
    ):
        return False
    if _KNOWLEDGE_TESTS.fullmatch(rest) and not _matches(
        _SIT_A_KNOWLEDGE_TEST, method, rest
    ):
        return False
    if _DRIVER_EXCEPTIONS.fullmatch(rest) and not _matches(
        _ASK_FOR_A_DRIVER_EXCEPTION, method, rest
    ):
        return False
    if method not in _READ and any(
        kept.fullmatch(rest) for kept in (_DEPARTMENT_SETTINGS, _QUALIFYING)
    ):
        return False
    if _REPAIR.fullmatch(rest) and "apparatus" not in areas:
        return False
    rules = [*ALWAYS]
    for key in areas:
        area = STATION_AREAS.get(key)
        if area is not None:
            rules.extend(area.rules)
    return _matches(rules, method, rest)


def sheet_only_shift(areas: Iterable[str], path: str) -> Optional[str]:
    """The shift a request names, where the station opens only sign-up sheets.

    None when the address names no shift, or when the station has Scheduling and
    so opens every shift.
    """
    named = _SHIFT.match(path)
    return named[1] if named and "scheduling" not in areas else None


def station_prints(areas: Iterable[str], name: str) -> bool:
    """Whether a station with ``areas`` may print this label or document."""
    return any(
        key in STATION_AREAS and name in STATION_AREAS[key].prints for key in areas
    )
