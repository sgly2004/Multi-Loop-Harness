#!/usr/bin/env python3
"""Parse historical cost-row exports (TSV) into usage totals.

Input rows are TSV with columns: session_id, used_by, uncached_input,
cached_input, output.

- Each unique session_id is counted exactly once, even if a session is
  repeated or its used_by cell names multiple rounds.
- Blank numeric cells mean "unknown": nonblank values across all fields are
  summed, and each session with incomplete usage (any blank numeric cell) is
  counted once in ``missing_usage_sessions``.
- A ValueError is raised for duplicate session IDs whose token cells conflict,
  for negative counts, and for any cell that is neither a valid nonnegative
  integer nor blank.
- Blank lines are ignored and the header row is skipped.
"""

import json
import re
import sys

_NONNEG_INT_RE = re.compile(r"\d+\Z")


def _parse_numeric(cell, where):
    """Return the int for a nonblank cell, or None for a blank one.

    A blank cell is one that strips to the empty string. Any other value must
    be a valid nonnegative integer string, otherwise ValueError is raised.
    """
    if cell == "":
        return None
    if not _NONNEG_INT_RE.match(cell):
        raise ValueError(
            "neither a valid nonnegative integer nor blank: {!r} ({}).".format(
                cell, where
            )
        )
    return int(cell)


def parse(text):
    """Parse cost-row TSV ``text`` into a usage summary dict.

    Returns dict with keys ``sessions``, ``uncached_input_tokens``,
    ``cached_input_tokens``, ``output_tokens``, ``missing_usage_sessions``.
    """
    # session_id -> [uncached_input, cached_input, output] (each None | int)
    seen = {}

    for lineno, raw_line in enumerate(text.splitlines(), start=1):
        line = raw_line.strip()
        if not line:
            continue  # ignore blank lines

        parts = [p.strip() for p in line.split("\t")]
        # Pad so a blank trailing cell (which drops its trailing tab) still
        # reads as unknown, per the "blank numeric cells mean unknown" rule.
        if len(parts) < 5:
            parts.extend([""] * (5 - len(parts)))

        sid, used_by, unc, cach, out = parts[0], parts[1], parts[2], parts[3], parts[4]

        # Skip the header row.
        if sid == "session_id" and used_by == "used_by":
            continue

        nums = [
            _parse_numeric(unc, "uncached_input of row {}".format(lineno)),
            _parse_numeric(cach, "cached_input of row {}".format(lineno)),
            _parse_numeric(out, "output of row {}".format(lineno)),
        ]

        entry = seen.get(sid)
        if entry is None:
            seen[sid] = list(nums)
            continue

        # Duplicate session: nonblank token cells must agree.
        for idx, value in enumerate(nums):
            if value is not None and entry[idx] is not None and entry[idx] != value:
                raise ValueError(
                    "Conflicting token cell for duplicate session {!r} at line "
                    "{}: got {} but an earlier row set it to {}.".format(
                        sid, lineno, value, entry[idx]
                    )
                )
            if value is not None and entry[idx] is None:
                entry[idx] = value

    sessions = 0
    uncached_total = cached_total = output_total = 0
    missing_usage = 0

    for cell in seen.values():
        sessions += 1
        incomplete = False
        if cell[0] is not None:
            uncached_total += cell[0]
        else:
            incomplete = True
        if cell[1] is not None:
            cached_total += cell[1]
        else:
            incomplete = True
        if cell[2] is not None:
            output_total += cell[2]
        else:
            incomplete = True
        if incomplete:
            missing_usage += 1

    return {
        "sessions": sessions,
        "uncached_input_tokens": uncached_total,
        "cached_input_tokens": cached_total,
        "output_tokens": output_total,
        "missing_usage_sessions": missing_usage,
    }


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 1:
        print("usage: parse_cost.py <path-to-tsv>", file=sys.stderr)
        return 2
    path = argv[0]
    with open(path, "r", encoding="utf-8") as fh:
        text = fh.read()
    result = parse(text)
    json.dump(result, sys.stdout, indent=2)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
