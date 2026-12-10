#!/usr/bin/env python3
"""Score one Debug Sprint repository with the official public test suite.

Usage: score.py <repo-dir>

Prints one JSON line: the passed/failed counts, the failing test ids and the
sha256 of the edited source. Both sides of the paired pilot are judged by this
same independent script, never by a framework's internal PASS.
"""
import hashlib
import json
import pathlib
import re
import subprocess
import sys

repo = pathlib.Path(sys.argv[1]).resolve()
proc = subprocess.run(
    [sys.executable, "-m", "pytest", "-q", "--no-header", "-p", "no:cacheprovider", "-r", "f", "test_suite.py"],
    cwd=repo,
    capture_output=True,
    text=True,
)
text = proc.stdout + proc.stderr


def count(pattern: str) -> int:
    found = re.search(pattern, text)
    return int(found.group(1)) if found else 0


passed = count(r"(\d+) passed")
failed = count(r"(\d+) failed")
errors = count(r"(\d+) error")
failing = sorted(
    [m.group(1) for m in re.finditer(r"^FAILED (\S+)", text, re.M)]
    + [m.group(1) for m in re.finditer(r"^ERROR (\S+)", text, re.M)]
)
source = repo / "signal_toolkit.py"
digest = hashlib.sha256(source.read_bytes()).hexdigest() if source.exists() else ""
print(json.dumps({
    "repo": str(repo),
    "passed": passed,
    "failed": failed,
    "errors": errors,
    "total": passed + failed + errors,
    "all_passed": bool(passed) and failed == 0 and errors == 0,
    "failing_tests": failing,
    "signal_toolkit_sha256": digest,
    "exit_code": proc.returncode,
}, ensure_ascii=False))
