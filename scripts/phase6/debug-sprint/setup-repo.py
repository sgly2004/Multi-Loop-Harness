#!/usr/bin/env python3
"""Materialise the official LATTE Debug Sprint repository for one paired trial.

Usage: setup-repo.py <latte-task-dir> <target-repo-dir>

Both sides of the paired pilot receive a byte-identical repository: the buggy
signal_toolkit.py written by the official setup script and the public
test_suite.py that the external scorer uses.
"""
import importlib.util
import shutil
import sys
from pathlib import Path

task_dir = Path(sys.argv[1]).resolve()
target = Path(sys.argv[2]).resolve()
target.mkdir(parents=True, exist_ok=True)

spec = importlib.util.spec_from_file_location("latte_setup_data", task_dir / "setup_data.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
module.setup(target)
shutil.copy2(task_dir / "test_suite.py", target / "test_suite.py")
print(target)
