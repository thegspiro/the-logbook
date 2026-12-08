#!/usr/bin/env python3
"""Write a sample circulated minutes PDF to stdout."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))


def main() -> None:
    from app.utils.minutes_pdf import render_minutes_pdf

    data = {
        "title": "Monthly Business Meeting",
        "attendees": [
            {
                "name": f"Demo Member {number:02}",
                "role": "Firefighter",
                "status": "present",
            }
            for number in range(1, 61)
        ],
        "approval": None,
    }
    metadata = {
        "org_name": "Oakville Fire Department",
        "report_number": "MIN-2026-012",
    }
    sys.stdout.buffer.write(render_minutes_pdf(data, metadata).getvalue())


if __name__ == "__main__":
    main()
