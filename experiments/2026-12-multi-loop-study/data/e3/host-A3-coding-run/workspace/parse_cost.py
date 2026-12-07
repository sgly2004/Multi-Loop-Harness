#!/usr/bin/env python3
"""parse_cost.py - Parse historical cost-row exports (TSV).

Stdlib only. Exposes parse(text) that returns a dict with keys:
    sessions, uncached_input_tokens, cached_input_tokens,
    output_tokens, missing_usage_sessions

Rows are TSV with columns:
    session_id  used_by  uncached_input  cached_input  output

Each unique session_id is counted once even when repeated or when used_by
names multiple rounds. Blank numeric cells are "unknown": nonblank totals
are summed per column and each session with at least one blank numeric cell
(>=1 of the 4 numeric columns empty) is counted once into
missing_usage_sessions. Duplicate session IDs with conflicting token cells,
negative counts, or cells that are neither valid nonnegative integers nor
blank raise ValueError. Blank lines are ignored and the header may be
skipped.

CLI: accepts a file path and prints the resulting dict as JSON.
"""

import json
import sys


_NUMERIC_COLUMNS = ("uncached_input", "cached_input", "output")


def _parse_int(value):
    """Return (int, is_present). Raises ValueError on malformed numeric."""
    v = value.strip()
    if v == "":
        return 0, False
    if not v.isdigit():
        raise ValueError("not a nonnegative integer or blank: %r" % value)
    return int(v), True


def parse(text):
    """Parse TSV text into a usage summary dict.

    Reference values by unique session_id. Merge repeated rows for a
    session: conflicting nonblank values in any of the 3 numeric token
    columns across rows for the same session raise ValueError.
    """
    merged = {}

    for raw_line in text.splitlines():
        line = raw_line.rstrip("\n").rstrip("\r")
        if not line.strip():
            continue  # ignore blank lines
        cells = line.split("\t")
        session_id = cells[0].strip()
        if session_id == "session_id" or (
                len(cells) > 1 and cells[1].strip() == "used_by"):
            continue  # skip header

        raw_tokens = {
            "uncached_input": cells[2] if len(cells) > 2 else "",
            "cached_input": cells[3] if len(cells) > 3 else "",
            "output": cells[4] if len(cells) > 4 else "",
        }

        entry = merged.get(session_id)
        if entry is None:
            entry = {"uncached_input": None,
                     "cached_input": None,
                     "output": None}
            merged[session_id] = entry

        for key in _NUMERIC_COLUMNS:
            cell_value, present = _parse_int(raw_tokens[key])
            if present:
                if entry[key] is not None and entry[key] != cell_value:
                    raise ValueError(
                        "conflicting %s for session %s: %r vs %r"
                        % (key, session_id, entry[key], cell_value))
                entry[key] = cell_value

    totals = {"uncached_input": 0, "cached_input": 0, "output": 0}
    missing_usage_sessions = 0

    for entry in merged.values():
        any_blank = False
        for key in _NUMERIC_COLUMNS:
            if entry[key] is None:
                any_blank = True
            else:
                totals[key] += entry[key]
        if any_blank:
            missing_usage_sessions += 1

    return {
        "sessions": len(merged),
        "uncached_input_tokens": totals["uncached_input"],
        "cached_input_tokens": totals["cached_input"],
        "output_tokens": totals["output"],
        "missing_usage_sessions": missing_usage_sessions,
    }


def main(argv=None):
    if argv is None:
        argv = sys.argv[1:]
    if len(argv) != 1:
        sys.stderr.write("usage: parse_cost.py <path-to-tsv>\n")
        return 2
    with open(argv[0], "r", encoding="utf-8") as fh:
        text = fh.read()
    result = parse(text)
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
