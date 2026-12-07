"""Coverage for the current screenshot placeholder formats."""

import unittest

from screenshots import apply_placeholders, status_report


class ScreenshotPlaceholderTest(unittest.TestCase):
    def test_tracker_and_applier_recognize_plural_and_indented_markers(self):
        for marker in (
            "> **Screenshots needed:** the roster and a member card",
            "  > **Screenshot needed:** the Retry notice",
            "<!-- Screenshots needed: the item form and picker -->",
        ):
            with self.subTest(marker=marker):
                assert status_report.MARKER.match(marker)
                assert apply_placeholders.MARKER.match(marker)

    def test_indented_placeholder_preserves_neighboring_blockquotes(self):
        lines = [
            "- A list item",
            "",
            "  > A note",
            "  >",
            "  > **Screenshot needed:** the Retry notice",
            "  > with the button.",
            "  >",
            "  > **Screenshots needed:** two other views",
        ]
        index = apply_placeholders.locate(
            lines, {"line": 1, "anchor": "the Retry notice"}
        )
        assert index == 4
        start = apply_placeholders.block_start(lines, index)
        end = apply_placeholders.block_end(lines, index)
        apply_placeholders.demote_trailing_separator(lines, end)
        lines[start:end] = apply_placeholders.separated(
            lines, start, "  ![Retry notice](./images/retry.png)"
        )
        assert lines == [
            "- A list item",
            "",
            "  > A note",
            "",
            "  ![Retry notice](./images/retry.png)",
            "",
            "  > **Screenshots needed:** two other views",
        ]
        assert status_report.IMAGE.match(lines[4])
