"""Two mistakes in a screenshot entry that leave a plausible picture behind.

**A shot relying on its neighbours' department settings.** Several shots switch
the department's call tracking, and the setting outlives the shot. The single
close-out checklist exists only under ``detailed``; under ``count_only`` the
same button opens a three-step wizard. ``02-39-finalize-checklist`` did not set
the mode, and in manifest order it runs after shots that leave ``count_only``
behind, so a full run filed the wizard under the checklist's name.

**A key written twice in one entry.** JavaScript keeps the last value without a
word, so the earlier line, and any comment explaining it, does nothing. Editing
the first of the two then changes nothing either.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
MANIFEST = REPO_ROOT / "scripts" / "screenshots" / "manifest.mjs"

# An entry is a bare object or a call such as ``eventScreenshot("…", {``, so any
# line at two spaces starts or ends one.
ENTRY_EDGE = re.compile(r"^  \S")
ENTRY_KEY = re.compile(r"^    (\w+)(?::|\()")


def _prepare_sources() -> dict[str, str]:
    """Each shot's ``prepare`` source, read by importing the manifest."""
    node = shutil.which("node")
    if node is None:  # pragma: no cover - CI images all ship node
        raise unittest.SkipTest("node is required to read the screenshot manifest")
    script = (
        f"import {{ SHOTS }} from {json.dumps(str(MANIFEST))};"
        "console.log(JSON.stringify(Object.fromEntries("
        "SHOTS.map((s) => [s.id, String(s.prepare ?? '')]))));"
    )
    proc = subprocess.run(
        [node, "--input-type=module", "-e", script],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)


def _repeated_keys() -> list[str]:
    """Keys that one entry of ``SHOTS`` sets more than once.

    Read from the text because the evaluated object has already lost the
    duplicate. Prettier fixes an entry's own keys at four spaces, which is what
    tells them from the keys of anything nested inside.
    """
    repeated: list[str] = []
    in_shots = False
    seen: dict[str, int] = {}
    for number, line in enumerate(MANIFEST.read_text().splitlines(), start=1):
        if line.startswith("export const SHOTS = ["):
            in_shots = True
        elif in_shots and line == "];":
            break
        elif in_shots and ENTRY_EDGE.match(line):
            seen = {}
        elif in_shots and (match := ENTRY_KEY.match(line)):
            key = match.group(1)
            if key in seen:
                repeated.append(f"{key} on lines {seen[key]} and {number}")
            seen[key] = number
    if not in_shots:
        raise AssertionError("SHOTS was not found in the manifest")
    return repeated


class ManifestEntryTests(unittest.TestCase):
    def test_every_close_out_checklist_shot_sets_its_own_call_tracking(self) -> None:
        shots = {
            shot_id: source
            for shot_id, source in _prepare_sources().items()
            if shot_id.endswith("-finalize-checklist")
        }

        self.assertIn("02-39-finalize-checklist", shots)
        self.assertIn("03-45-finalize-checklist", shots)
        missing = [
            shot_id
            for shot_id, source in shots.items()
            if 'setCallTracking("detailed")' not in source
        ]
        self.assertEqual(missing, [])

    def test_no_entry_sets_the_same_key_twice(self) -> None:
        self.assertEqual(_repeated_keys(), [])


if __name__ == "__main__":
    unittest.main()
