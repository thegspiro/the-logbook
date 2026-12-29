"""Every CSV a person opens starts with a byte order mark.

Excel on Windows reads a CSV with no byte order mark in the machine's legacy
code page, so "José Núñez" arrives as "JosÃ© NÃºÃ±ez" in the file an officer
opened. ``for_excel`` adds the mark. The sweep below fails on an endpoint that
sends a CSV without it.
"""

import ast
import csv
import io
from pathlib import Path

import pytest

from app.services.report_export import render_report_csv
from app.services.report_tables import ExportColumn, ExportTable
from app.utils.csv_export import UTF8_BOM, for_excel, stream_for_excel

pytestmark = pytest.mark.unit

ENDPOINTS = Path(__file__).resolve().parents[1] / "app" / "api"

#: CSV read by another program, not opened by a person. QuickBooks reads the
#: first heading as text, and a mark in front of it can stop the match.
MACHINE_READ = {("finance.py", "generate_export")}


async def _joined(chunks) -> str:
    return "".join([chunk async for chunk in chunks])


class TestForExcel:
    def test_a_whole_file_starts_with_the_mark(self):
        assert for_excel("Name\r\nJosé\r\n") == "\ufeffName\r\nJosé\r\n"

    def test_the_first_heading_reads_back_unchanged(self):
        sent = for_excel("Name,Rank\r\nJosé,Chief\r\n").encode()
        rows = list(csv.DictReader(io.StringIO(sent.decode("utf-8-sig"))))
        assert rows == [{"Name": "José", "Rank": "Chief"}]

    async def test_a_stream_is_marked_once_at_the_start(self):
        async def chunks():
            yield "Name\r\n"
            yield "José\r\n"

        assert await _joined(stream_for_excel(chunks())) == "\ufeffName\r\nJosé\r\n"

    async def test_a_plain_generator_streams_too(self):
        lines = (line for line in ["Name\r\n", "José\r\n"])
        assert await _joined(stream_for_excel(lines)) == "\ufeffName\r\nJosé\r\n"

    def test_the_mark_is_what_excel_looks_for(self):
        assert UTF8_BOM.encode() == b"\xef\xbb\xbf"


def _keyword(call: ast.Call, name: str):
    return next((k.value for k in call.keywords if k.arg == name), None)


def _is_marked(node) -> bool:
    """``for_excel(x)``, ``iter([for_excel(x)])`` or ``stream_for_excel(x)``."""
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "iter"
        and isinstance(node.args[0], ast.List)
    ):
        return all(_is_marked(item) for item in node.args[0].elts)
    return (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id in {"for_excel", "stream_for_excel"}
    )


def _csv_responses(tree: ast.Module):
    """``(function, response call)`` for each response declared as CSV."""
    for function in ast.walk(tree):
        if not isinstance(function, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for node in ast.walk(function):
            if not isinstance(node, ast.Call):
                continue
            media_type = _keyword(node, "media_type")
            if isinstance(media_type, ast.Constant) and str(
                media_type.value
            ).startswith("text/csv"):
                yield function.name, node


def test_every_csv_response_is_marked_for_excel():
    unmarked = []
    found = 0
    for path in sorted(ENDPOINTS.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for function, call in _csv_responses(tree):
            found += 1
            if (path.name, function) in MACHINE_READ:
                continue
            content = call.args[0] if call.args else _keyword(call, "content")
            if not _is_marked(content):
                unmarked.append(f"{path.name}:{call.lineno} {function}")
    # A sweep that finds nothing would pass for the wrong reason.
    assert found >= 20
    assert unmarked == []


def test_a_report_csv_is_marked_for_excel():
    """Reports pick the format first, so their media type is a variable the
    sweep above cannot read."""
    table = ExportTable(
        report_type="member_roster",
        title="Roster",
        columns=[ExportColumn("name", "Name")],
        rows=[{"name": "José"}],
    )
    assert render_report_csv(table) == "\ufeffName\nJosé\n".encode()
