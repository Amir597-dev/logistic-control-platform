"""Builds docs/uat/LCS-UAT-Workbook.xlsx from the UAT Markdown (ADR 0011).

The Markdown files in docs/uat are the source of truth; run this after editing them:

    python scripts/build-uat-workbook.py

Sheets: Instructions, Summary (formulas), Scenarios, Defect log, Risks, Sign-off.
Yellow cells are for the client's testers to fill in. Requires openpyxl.
"""

from __future__ import annotations

import re
from datetime import date
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parent.parent
UAT = ROOT / "docs" / "uat"
OUTPUT = UAT / "LCS-UAT-Workbook.xlsx"

FONT = "Arial"
HEADER_FILL = PatternFill("solid", start_color="1F3A5F")
INPUT_FILL = PatternFill("solid", start_color="FFF2CC")
EXAMPLE_FILL = PatternFill("solid", start_color="E2EFDA")
THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
WRAP = Alignment(wrap_text=True, vertical="top")

STATUSES = ["Not run", "Passed", "Failed", "Blocked", "Passed with remarks"]
CLASSES = ["Defect", "Clarification", "Scope change", "Future enhancement"]
SEVERITIES = ["1 - Critical", "2 - High", "3 - Medium", "4 - Low"]
DEFECT_STATUSES = ["Open", "In progress", "Fixed", "Retest passed", "Closed", "Rejected"]
DECISIONS = ["Accepted", "Change request", "Rejected", "Pending"]
FREE_DEFECT_ROWS = 60


def markdown_table(path: Path) -> list[list[str]]:
    """Rows of the first Markdown table in the file (header first), markup removed."""
    rows: list[list[str]] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.startswith("|"):
            if rows:
                break
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if all(re.fullmatch(r"-+", cell) for cell in cells):
            continue
        rows.append([re.sub(r"\*\*|`", "", cell) for cell in cells])
    return rows


def font(**kwargs) -> Font:
    return Font(name=FONT, **kwargs)


def header(sheet, row: int, titles: list[str], widths: list[int]) -> None:
    for column, (title, width) in enumerate(zip(titles, widths), start=1):
        cell = sheet.cell(row=row, column=column, value=title)
        cell.font = font(bold=True, color="FFFFFF")
        cell.fill = HEADER_FILL
        cell.alignment = Alignment(wrap_text=True, vertical="center")
        cell.border = BORDER
        sheet.column_dimensions[get_column_letter(column)].width = width
    sheet.freeze_panes = sheet.cell(row=row + 1, column=1)


def body(cell, fill: PatternFill | None = None) -> None:
    cell.font = font()
    cell.alignment = WRAP
    cell.border = BORDER
    if fill:
        cell.fill = fill


def dropdown(sheet, options: list[str], cells: str) -> None:
    validation = DataValidation(type="list", formula1=f'"{",".join(options)}"', allow_blank=True)
    validation.add(cells)
    sheet.add_data_validation(validation)


def instructions(book: Workbook) -> None:
    sheet = book.active
    sheet.title = "Instructions"
    sheet.column_dimensions["A"].width = 110
    lines = [
        ("Logistics Control System – User Acceptance Test workbook", font(bold=True, size=14)),
        (f"Generated {date.today().isoformat()} from docs/uat (ADR 0011). Quotation QTN LCS 2026 1128.", font(italic=True)),
        ("", font()),
        ("How to use", font(bold=True)),
        ("1. Run each scenario on staging with the approved sample data, as the role named.", font()),
        ("2. Fill only the yellow cells: Actual result, Evidence (screenshot name, record number), Status, Tester, Date.", font()),
        ("3. Record every problem on the Defect log sheet and put its ID in the scenario's Defect ID cell.", font()),
        ("4. Classify feedback: Defect (does not match the approved requirement), Clarification, Scope change (new rule: impact assessed first), Future enhancement.", font()),
        ("5. Decide each item on the Risks sheet (Accepted / Change request).", font()),
        ("6. Acceptance (spec 12.4): every Critical scenario Passed, no open severity 1 or 2 defect, other defects with an agreed disposition. Then sign the Sign-off sheet.", font()),
        ("", font()),
        ("Legend", font(bold=True)),
        ("Yellow cell: to be filled in by the client's tester.", font()),
        ("Green row: example of the expected format (Defect log row 2); replace or delete it.", font()),
        ("Summary sheet: calculated from the Scenarios and Defect log sheets; do not edit.", font()),
    ]
    for row, (text, style) in enumerate(lines, start=1):
        cell = sheet.cell(row=row, column=1, value=text)
        cell.font = style
        cell.alignment = Alignment(wrap_text=True)
    sheet.cell(row=13, column=1).fill = INPUT_FILL
    sheet.cell(row=14, column=1).fill = EXAMPLE_FILL


def scenarios(book: Workbook) -> int:
    rows = markdown_table(UAT / "uat-scenarios.md")
    source_header, data = rows[0], rows[1:]
    sheet = book.create_sheet("Scenarios")
    titles = source_header + ["Actual result", "Evidence", "Status", "Defect ID", "Tester", "Date"]
    widths = [9, 13, 30, 12, 45, 45, 9, 28, 40, 24, 16, 11, 16, 12]
    header(sheet, 1, titles, widths)
    for index, values in enumerate(data, start=2):
        for column, value in enumerate(values, start=1):
            body(sheet.cell(row=index, column=column, value=value))
        for column in range(len(values) + 1, len(titles) + 1):
            cell = sheet.cell(row=index, column=column, value="Not run" if titles[column - 1] == "Status" else None)
            body(cell, INPUT_FILL)
        sheet.cell(row=index, column=len(titles)).number_format = "yyyy-mm-dd"
    last = len(data) + 1
    status_column = get_column_letter(titles.index("Status") + 1)
    dropdown(sheet, STATUSES, f"{status_column}2:{status_column}{last}")
    sheet.auto_filter.ref = f"A1:{get_column_letter(len(titles))}{last}"
    return last


def defect_log(book: Workbook) -> int:
    rows = markdown_table(UAT / "defect-log.md")
    sheet = book.create_sheet("Defect log")
    titles = ["ID", "Scenario", "Found by", "Area", "Description", "Classification", "Severity",
              "Status", "Fix / test", "Retest by", "Retest date"]
    header(sheet, 1, titles, [9, 10, 14, 14, 60, 16, 13, 14, 40, 14, 12])
    example = ["UAT-D-001", "UAT-08", "Client tester", "Orders",
               "Example: Service Charge shown as USD 600 for a 1,000 t order (expected USD 6,000)",
               "Defect", "2 - High", "Open", "", "", ""]
    severity = {str(n): label for n, label in enumerate(SEVERITIES, start=1)}
    internal = [[r[0], "", r[1], r[2], r[3], r[4], severity.get(r[5], r[5]), r[6], r[7], "", ""]
                for r in rows[1:]]
    row = 2
    for values, fill in [(example, EXAMPLE_FILL)] + [(values, None) for values in internal]:
        for column, value in enumerate(values, start=1):
            body(sheet.cell(row=row, column=column, value=value or None), fill)
        row += 1
    last = row + FREE_DEFECT_ROWS - 1
    for free in range(row, last + 1):
        for column in range(1, len(titles) + 1):
            body(sheet.cell(row=free, column=column), INPUT_FILL)
        sheet.cell(row=free, column=11).number_format = "yyyy-mm-dd"
    dropdown(sheet, CLASSES, f"F2:F{last}")
    dropdown(sheet, SEVERITIES, f"G2:G{last}")
    dropdown(sheet, DEFECT_STATUSES, f"H2:H{last}")
    sheet.auto_filter.ref = f"A1:K{last}"
    return last


def risks(book: Workbook) -> None:
    rows = markdown_table(UAT / "known-risks.md")
    sheet = book.create_sheet("Risks")
    titles = rows[0] + ["Client decision", "Decided by", "Date"]
    header(sheet, 1, titles, [8, 45, 35, 50, 35, 18, 18, 18, 12])
    for index, values in enumerate(rows[1:], start=2):
        for column, value in enumerate(values, start=1):
            body(sheet.cell(row=index, column=column, value=value))
        for column in range(len(values) + 1, len(titles) + 1):
            body(sheet.cell(row=index, column=column), INPUT_FILL)
    dropdown(sheet, DECISIONS, f"G2:G{len(rows)}")


def summary(book: Workbook, scenario_last: int, defect_last: int) -> None:
    sheet = book.create_sheet("Summary", 1)
    sheet.column_dimensions["A"].width = 46
    sheet.column_dimensions["B"].width = 14
    sheet["A1"] = "UAT summary (calculated – do not edit)"
    sheet["A1"].font = font(bold=True, size=13)
    s = f"Scenarios!$K$2:$K${scenario_last}"
    critical = f"Scenarios!$G$2:$G${scenario_last}"
    severity = f"'Defect log'!$G$3:$G${defect_last}"
    status = f"'Defect log'!$H$3:$H${defect_last}"
    lines = [
        ("Scenarios", f"=COUNTA(Scenarios!$A$2:$A${scenario_last})", "0"),
        ("Passed (incl. with remarks)", f'=COUNTIF({s},"Passed")+COUNTIF({s},"Passed with remarks")', "0"),
        ("Failed", f'=COUNTIF({s},"Failed")', "0"),
        ("Blocked", f'=COUNTIF({s},"Blocked")', "0"),
        ("Not run", f'=COUNTIF({s},"Not run")', "0"),
        ("Progress (run / total)", "=IFERROR((B3-B7)/B3,0)", "0.0%"),
        ("Critical scenarios", f'=COUNTIF({critical},"Yes")', "0"),
        ("Critical scenarios passed",
         f'=COUNTIFS({critical},"Yes",{s},"Passed")+COUNTIFS({critical},"Yes",{s},"Passed with remarks")', "0"),
        ("Open severity 1–2 defects (excl. example row)",
         f'=SUMPRODUCT(((LEFT({severity},1)="1")+(LEFT({severity},1)="2"))*(({status}="Open")+({status}="In progress")))', "0"),
        ("Acceptance criteria met", '=IF(AND(B9=B10,B11=0,B9>0),"YES","NO")', "@"),
    ]
    for row, (label, formula, number_format) in enumerate(lines, start=3):
        sheet.cell(row=row, column=1, value=label).font = font()
        cell = sheet.cell(row=row, column=2, value=formula)
        cell.font = font(bold=row == 12)
        cell.number_format = number_format
        for column in (1, 2):
            sheet.cell(row=row, column=column).border = BORDER
    sheet["A14"] = "Acceptance (spec 12.4): all critical scenarios pass and no severity 1 or 2 defect is open."
    sheet["A14"].font = font(italic=True)


def sign_off(book: Workbook) -> None:
    sheet = book.create_sheet("Sign-off")
    sheet.column_dimensions["A"].width = 34
    sheet.column_dimensions["B"].width = 40
    sheet["A1"] = "UAT approval (Phase 9 exit condition)"
    sheet["A1"].font = font(bold=True, size=13)
    sheet["A3"] = ("We confirm that the scenarios in this workbook were executed with the results recorded, "
                   "that the acceptance criteria on the Summary sheet are met, and that the items on the "
                   "Risks sheet were decided as recorded.")
    sheet["A3"].font = font()
    sheet["A3"].alignment = Alignment(wrap_text=True, vertical="top")
    sheet.merge_cells("A3:B3")
    sheet.row_dimensions[3].height = 48
    fields = ["Release / version tested", "Staging address", "Client decision-maker (name)", "Role",
              "Signature", "Date", "Developer representative (name)", "Signature", "Date"]
    for row, label in enumerate(fields, start=5):
        sheet.cell(row=row, column=1, value=label).font = font(bold=True)
        cell = sheet.cell(row=row, column=2)
        body(cell, INPUT_FILL)
        if label == "Date":
            cell.number_format = "yyyy-mm-dd"
        sheet.row_dimensions[row].height = 24


def main() -> None:
    book = Workbook()
    instructions(book)
    scenario_last = scenarios(book)
    defect_last = defect_log(book)
    risks(book)
    summary(book, scenario_last, defect_last)
    sign_off(book)
    book.save(OUTPUT)
    print(f"Wrote {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
