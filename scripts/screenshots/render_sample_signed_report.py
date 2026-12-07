#!/usr/bin/env python3
"""Write an example Hours by Position PDF with signature lines to stdout."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))


def main() -> None:
    from app.services.report_export import render_report_pdf
    from app.services.report_tables import build_export_table

    table = build_export_table(
        "position_hours",
        {
            "entries": [
                {
                    "member_name": name,
                    "position": position,
                    "hours": hours,
                    "shifts": shifts,
                    "calls": calls,
                }
                for name, position, hours, shifts, calls in (
                    ("Jordan Avery", "Driver/Operator", 48, 4, 11),
                    ("Riley Chen", "Driver/Operator", 36, 3, 9),
                    ("Dana Ruiz", "Officer", 36, 3, 9),
                )
            ],
            "summary": {
                "total_hours": 120,
                "total_shifts": 10,
                "total_calls": 29,
                "members": 3,
            },
        },
    )
    sys.stdout.buffer.write(
        render_report_pdf(
            table,
            org_name="Oakville Fire Department",
            logo=None,
            generated_at="Dec 6, 2026, 11:00 AM",
            generated_by="Jordan Avery",
            parameters=[("Reporting period", "Nov 1–30, 2026")],
            report_number="RPT-2026-012",
            signature_lines=True,
        )
    )


if __name__ == "__main__":
    main()
