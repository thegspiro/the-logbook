"""Storage form of a public submission's idempotency key (EV2-64).

The key a public page sends with a submission is a bearer secret: presenting
it again returns the first submission's reply, which for an outreach request
includes the status token that can view and cancel it. So only its SHA-256
digest is stored and compared, the way ``EventRequest.status_token_hash`` is,
and a reader of the table or a backup cannot replay it.

The key is 16–64 random characters from the page, so an unsalted digest is
enough: there is no small space of likely values to precompute.
"""

import hashlib


def hash_submission_key(submission_key: str) -> str:
    return hashlib.sha256(submission_key.encode("utf-8")).hexdigest()
