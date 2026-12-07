"""Parse actual historical cost-row exports (TSV).

Rows are tab-separated with columns:
    session_id  used_by  uncached_input  cached_input  output

Each unique session is counted once regardless of how many times it appears
(``used_by`` may name several rounds). Blank numeric cells mean "unknown":
available nonblank totals are summed and each session with incomplete usage is
counted exactly once in ``missing_usage_sessions``.

Duplicates of a session whose token cells conflict, negative counts, and cells
that are neither valid nonnegative integers nor blank are rejected with
``ValueError``. Blank lines are ignored. Stdlib only.
"""

import json
import sys

# Shared header (allows a header row in the input to be skipped).
HEADER = ["session_id", "used_by", "uncached_input", "cached_input", "output"]
NUMERIC = ("uncached_input", "cached_input", "output")


def _parse_cell(raw, field):
    """Return the int value of a numeric cell or None when blank.

    Raises ValueError for nonblank cells that are not valid nonnegative
    integer literals.
    """
    s = raw.strip()
    if s == "":
        return None
    if not s.isdigit():
        raise ValueError(
            "%s value %r is negative or not a valid nonnegative integer"
            % (field, raw)
        )
    return int(s)


def parse(text):
    """Parse cost-row TSV text.

    Returns dict: {sessions, uncached_input_tokens, cached_input_tokens,
    output_tokens, missing_usage_sessions}.
    """
    # Per session: distinct nonblank values seen per column (for conflict
    # detection) and whether any blank numeric cell was present across rows.
    sessions = {}  # session_id -> {frozenset of values per column, saw_blank}
    blanks_by_session = {}  # session_id -> bool: saw a blank numeric cell

    for line in text.splitlines():
        if not line.strip():
            continue

        parts = line.rstrip("\n").split("\t")
        if parts[0].strip() == "session_id":
            # Header row.
            continue
        if len(parts) != 5:
            raise ValueError(
                "expected 5 tab-separated columns, got %d: %r" % (len(parts), line)
            )

        sid = parts[0].strip()
        if not sid:
            raise ValueError("empty session_id in row: %r" % line)

        if sid not in sessions:
            sessions[sid] = {}
            blanks_by_session[sid] = False

        cells = []
        for idx, field in enumerate(NUMERIC):
            col = idx + 2  # uncached_input at index 2
            value = _parse_cell(parts[col], field)
            if value is None:
                blanks_by_session[sid] = True
            else:
                seen = sessions[sid].setdefault(field, set())
                # Concurrent duplicate rows for the same session must agree.
                for prev in seen:
                    if prev != value:
                        raise ValueError(
                            "session %s has conflicting %s cells: %d vs %d"
                            % (sid, field, prev, value)
                        )
                seen.add(value)

    totals = {"uncached_input_tokens": 0, "cached_input_tokens": 0,
              "output_tokens": 0}
    missing_usage = 0

    for sid, col_sets in sessions.items():
        if blanks_by_session[sid]:
            missing_usage += 1
        # Sum the single agreed-upon nonblank value per column (or nothing if
        # the column was blank for this session).
        for field, key in (("uncached_input", "uncached_input_tokens"),
                           ("cached_input", "cached_input_tokens"),
                           ("output", "output_tokens")):
            seen = col_sets.get(field)
            if seen:
                totals[key] += sum(seen)

    return {
        "sessions": len(sessions),
        "uncached_input_tokens": totals["uncached_input_tokens"],
        "cached_input_tokens": totals["cached_input_tokens"],
        "output_tokens": totals["output_tokens"],
        "missing_usage_sessions": missing_usage,
    }


def _main(argv):
    if len(argv) != 2:
        sys.stderr.write("usage: python parse_cost.py <cost_rows.tsv>\n")
        return 2
    try:
        with open(argv[1], "r", encoding="utf-8") as fh:
            text = fh.read()
    except OSError as exc:
        sys.stderr.write("could not read %s: %s\n" % (argv[1], exc))
        return 1
    print(json.dumps(parse(text)))
    return 0


if __name__ == "__main__":
    sys.exit(_main(sys.argv))
