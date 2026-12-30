"""
A new member's username is one they can sign in with.

The create screen and the member import stored any text of three characters or
more. A name with a space could never sign in, because sign-in refuses one, and
a name written as another member's email made that address match two people.
"""

import pytest
from pydantic import ValidationError

from app.schemas.auth import UserLogin
from app.schemas.user import AdminUserCreate

pytestmark = [pytest.mark.unit]


def _create(username: str) -> AdminUserCreate:
    return AdminUserCreate(
        username=username,
        email="mary.smith@example.com",
        first_name="Mary",
        last_name="Smith",
    )


@pytest.mark.parametrize(
    "username", ["john.doe@example.com", "mary smith", "mary/smith", "mary\n", "josé"]
)
def test_a_name_that_cannot_sign_in_is_refused(username):
    with pytest.raises(ValidationError, match="letters, numbers, dots"):
        _create(username)


@pytest.mark.parametrize("username", ["john.doe", "mary_smith", "m-smith2"])
def test_a_name_that_can_sign_in_is_kept(username):
    assert _create(username).username == username
    assert UserLogin(username=username, password="x").username == username
