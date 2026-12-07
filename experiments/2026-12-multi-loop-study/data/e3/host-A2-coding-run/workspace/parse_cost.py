#!/usr/bin/env python3
"""Parse historical cost-row exports and aggregate per-session token usage.

Input is a TSV stream with columns:
    session_id  used_by  uncached_input  cached_input  output

Semantics:
  * Count each unique session once, even if it appears in several rows or
    its ``used_by`` names multiple rounds.
  * A blank numeric cell means the value is unknown for that cell.
  * Sum the *available* (non-blank) token values across the unique sessions.
  * ``missing_usage_sessions`` is the number of unique sessions that have at
    least one blank token cell (i.e. incomplete usage).

Validation (raises ValueError):
  * A duplicate ``session_id`` whose rows carry conflicting non-blank token
    values.
  * Any numeric cell that is neither blank nor a valid non-negative integer
    (including negative numbers and non-numeric garbage).
  * A blank ``session_id``.

Only the Python standard library is used.
"""

from __future__ import annotations

import csv
import io
import json
import re
import sys

_NON_NEG_INT = re.compile(r"^\d+$")

# Column name -> index in the TSV row (0-based).
_TOKEN_COLUMNS = (
    ("uncached_input", 2),
    ("cached_input", 3),
    ("output", 4),
)

_HEADER_FIRST_CELL = "session_id"


def parse(text: str) -> dict:
    """Return a usage summary for the TSV ``text``.

    The returned dict has keys: sessions, uncached_input_tokens,
    cached_input_tokens, output_tokens, missing_usage_sessions.
    """
    records: dict[str, dict[str, int | None]] = {}
    reader = csv.reader(io.StringIO(text), delimiter="\t")

    for row in reader:
        # Collapse fully-blank lines (including whitespace-only rows).
        cells = [c.strip() for c in row]
        if not any(cells):
            continue

        # Skip a header row where the first cell names the column.
        if cells[0] == _HEADER_FIRST_CELL:
            continue

        sid = cells[0]
        if not sid:
            raise ValueError("blank session_id in cost row")

        rec = records.setdefault(sid, {"uncached_input": None, "cached_input": None, "output": None})

        for col, idx in _TOKEN_COLUMNS:
            raw = cells[idx] if idx < len(cells) else ""
            if raw == "":
                # Blank -> unknown for this cell. Never a conflict with a value.
                continue
            if not _NON_NEG_INT.match(raw):
                raise ValueError(
                    "invalid %s cell for session %s: %r (must be blank or a "
                    "non-negative integer)" % (col, sid, raw)
                )
            value = int(raw)
            previous = rec[col]
            if previous is None:
                rec[col] = value
            elif previous != value:
                raise ValueError(
                    "conflicting %s for session %s: %d vs %d"
                    % (col, sid, previous, value)
                )

    uncached_total = 0
    cached_total = 0
    output_total = 0
    missing = 0
    for rec in records.values():
        if rec["uncached_input"] is not None:
            uncached_total += rec["uncached_input"]
        if rec["cached_input"] is not None:
            cached_total += rec["cached_input"]
        if rec["output"] is not None:
            output_total += rec["output"]
        if rec["uncached_input"] is None or rec["cached_input"] is None or rec["output"] is None:
            missing += 1

    return {
        "sessions": len(records),
        "uncached_input_tokens": uncached_total,
        "cached_input_tokens": cached_total,
        "output_tokens": output_total,
        "missing_usage_sessions": missing,
    }


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if len(argv) != 1:
        print("usage: parse_cost.py <cost_rows.tsv>", file=sys.stderr)
        return 2
    path = argv[0]
    with open(path, "r", encoding="utf-8") as fh:
        text = fh.read()
    result = parse(text)
    sys.stdout.write(json.dumps(result) + "\n")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ValueError as exc:
        print("error: %s" % exc, file=sys.stderr)
        sys.exit(1)
