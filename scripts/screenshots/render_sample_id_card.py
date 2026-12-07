#!/usr/bin/env python3
"""Write a two-sided sample ID card PDF to stdout without issuing a badge."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))


def main() -> None:
    from app.utils.id_card_renderer import (
        IdCardCertification,
        IdCardDepartment,
        IdCardSpec,
        render_id_cards,
    )

    card = IdCardSpec(
        name="Jordan Avery",
        barcode_value="SAMPLE-NOT-A-BADGE",
        certifications=[
            IdCardCertification("Firefighter I", "Exp Mar 14, 2027"),
            IdCardCertification(
                "Emergency Medical Technician", "Exp Jan 31, 2028"
            ),
        ],
    )
    department = IdCardDepartment(
        name="Oakville Fire Department",
        return_lines=[
            "Oakville Fire Department",
            "100 Station Road",
            "Oakville, NY 12000",
        ],
    )
    pdf = render_id_cards([card], department, sides="both")
    sys.stdout.buffer.write(pdf.getvalue())


if __name__ == "__main__":
    main()
