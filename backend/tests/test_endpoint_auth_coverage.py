"""
Guard: no NEW unauthenticated v1 endpoint slips in by accident.

Every handler under app/api/v1/endpoints should declare an auth dependency
(get_current_user / require_permission / ...) unless it is intentionally
public (auth bootstrap, token-authenticated, or public reference data). This
test re-runs that audit and fails if an unauthenticated endpoint appears that
is not on the reviewed allowlist below — forcing a deliberate decision rather
than a silent exposure of a sensitive route.
"""

import ast
import glob
import os

AUTH_DEPS = {
    "get_current_user",
    "get_current_active_user",
    "get_current_user_optional",
    "require_permission",
    "require_all_permissions",
    "require_role",
    # Per-applicant access (app/api/prospect_access.py); each resolves the
    # caller through get_current_user before deciding.
    "require_prospect_access",
    "require_interview_access",
    "require_pipeline_reader",
    "require_view_all",
    # Shift-report review (endpoints/shift_completion.py): training.manage or
    # the department's reviewer role, resolved through get_current_user.
    "require_report_reviewer",
}

# Reviewed, intentionally-public endpoints, keyed by (module, function). These
# are auth bootstrap, token-authenticated (the token is the credential), or
# public reference data. Adding to this set is a deliberate security decision.
ALLOWLISTED_PUBLIC = {
    ("auth.py", "get_login_branding"),
    ("auth.py", "get_oauth_config"),
    # Tells anonymous pages (login, forgot-password, public form submission)
    # whether to render a challenge widget. Necessarily pre-session, and every
    # field it returns is already public — the site key ships in the widget
    # markup the browser renders. The secret key is never included.
    ("auth.py", "get_captcha_config"),
    ("auth.py", "oauth_google_initiate"),
    ("auth.py", "oauth_google_callback"),
    ("auth.py", "oauth_microsoft_initiate"),
    ("auth.py", "oauth_microsoft_callback"),
    # Authentik sign-in: the same pre-session OAuth pair as Google/Microsoft.
    ("auth.py", "oauth_authentik_initiate"),
    ("auth.py", "oauth_authentik_callback"),
    ("auth.py", "register"),
    ("auth.py", "login"),
    # Second factor of login: caller is pre-auth by definition; gated by the
    # short-lived mfa_pending token from the password step + login rate limit.
    ("auth.py", "mfa_login"),
    # Offers the second-factor choices (and a passkey challenge) for that same
    # pending sign-in; gated by the same mfa_pending token and rate limit.
    ("auth.py", "mfa_challenge"),
    ("auth.py", "refresh_token"),
    ("auth.py", "forgot_password"),
    ("auth.py", "reset_password"),
    ("auth.py", "validate_reset_token"),
    ("event_requests.py", "submit_public_event_request"),
    ("event_requests.py", "check_request_status"),
    ("event_requests.py", "public_cancel_request"),
    # The requester's feedback on a completed request, through the same status
    # link: the token is the credential, per-IP rate limited like cancel, and
    # it answers only for a Completed request whose department set a form.
    ("event_requests.py", "get_request_feedback_form"),
    ("event_requests.py", "send_request_feedback"),
    ("event_requests.py", "get_outreach_type_labels"),
    ("events.py", "get_public_calendar"),
    ("elections.py", "lookup_ballot_by_token"),
    ("elections.py", "cast_vote_with_token"),
    ("elections.py", "submit_ballot_with_token"),
    ("elections.py", "verify_vote_receipt"),
    ("elections.py", "verify_vote_receipt_post"),
    # OAuth redirect target: unauthenticated by design — identity comes from
    # the signed `state` token issued by the authorize endpoint plus the
    # double-submitted nonce cookie (see salesforce_oauth_callback docstring).
    ("salesforce_sync.py", "salesforce_oauth_callback"),
    # Same shape for Google Calendar and Outlook: signed state + nonce cookie + the
    # single-use pending attempt stored on the integration.
    ("google_calendar_oauth.py", "google_calendar_oauth_callback"),
    ("outlook_calendar_oauth.py", "outlook_calendar_oauth_callback"),
    # QuickBooks Online: Intuit redirects the browser here, possibly after the
    # session lapsed. Same three bindings (signed state, nonce cookie, single-use
    # pending attempt on the connection), and the Treasurer must still hold
    # finance.manage (quickbooks_sync_service.complete_connect).
    ("quickbooks_online.py", "quickbooks_oauth_callback"),
    # A shared station's own screen, which nobody is signed in on. Setting one up
    # only hands out a code that means nothing until an IT Manager accepts it, and
    # the polling screen proves itself with its setup cookie; per-IP limited.
    ("stations.py", "start_device_setup"),
    ("stations.py", "check_device_setup"),
    # The rest of that screen: the httpOnly device cookie is the credential
    # (_require_device). open_station signs in only a member who approved this
    # station's current code from their own signed-in phone.
    ("stations.py", "get_device_status"),
    ("stations.py", "new_sign_in_code"),
    ("stations.py", "get_room_check_in"),
    ("stations.py", "cancel_device_sign_in"),
    ("stations.py", "open_station"),
    # The device cookie again, then the member's own card and PIN: both checked
    # together, five wrong PINs turn it off, per-IP limited.
    ("stations.py", "sign_in_with_card"),
    # Scanned by a phone that may not be signed in yet. Holds the code for that
    # phone and answers with the station's name; approving it needs a session and
    # a fresh second factor.
    ("stations.py", "claim_station_code"),
    ("stations.py", "get_claimed_station"),
}

BACKEND_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENDPOINTS_DIR = os.path.join(BACKEND_ROOT, "app", "api", "v1", "endpoints")


def _names(node):
    out = []
    for n in ast.walk(node):
        if isinstance(n, ast.Name):
            out.append(n.id)
        elif isinstance(n, ast.Attribute):
            out.append(n.attr)
    return out


def _unauthenticated_endpoints():
    found = set()
    for path in glob.glob(os.path.join(ENDPOINTS_DIR, "*.py")):
        tree = ast.parse(open(path, encoding="utf-8").read())
        for node in ast.walk(tree):
            if not isinstance(node, (ast.AsyncFunctionDef, ast.FunctionDef)):
                continue
            is_route = any(
                isinstance(d, ast.Call)
                and isinstance(d.func, ast.Attribute)
                and d.func.attr in {"get", "post", "put", "patch", "delete"}
                for d in node.decorator_list
            )
            if not is_route:
                continue
            defaults = list(node.args.defaults) + [
                d for d in node.args.kw_defaults if d is not None
            ]
            has_auth = any(
                isinstance(d, ast.Call) and any(n in AUTH_DEPS for n in _names(d))
                for d in defaults
            )
            if not has_auth:
                found.add((os.path.basename(path), node.name))
    return found


def test_no_unreviewed_unauthenticated_endpoints():
    unexpected = _unauthenticated_endpoints() - ALLOWLISTED_PUBLIC
    assert not unexpected, (
        "New unauthenticated v1 endpoint(s) — add an auth dependency or, if "
        "intentionally public, add to ALLOWLISTED_PUBLIC with justification:\n"
        + "\n".join(f"  {m}:{fn}" for m, fn in sorted(unexpected))
    )
