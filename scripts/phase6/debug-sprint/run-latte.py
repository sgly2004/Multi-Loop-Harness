#!/usr/bin/env python3
"""Run the LATTE side of the Debug Sprint paired pilot with the real model.

Usage: run-latte.py <trial-dir>

The official LATTE checkout is used as it is. Task, model, teammate count and
round limit are fixed here so that only the framework differs from the CollWe
side of the pair.
"""
import asyncio
import json
import os
import pathlib
import sys
import time

latte_root = pathlib.Path(os.environ.get("LATTE_ROOT", "/private/tmp/latte-ref"))
task_dir = latte_root / "tasks" / "debug_sprint"
trial = pathlib.Path(sys.argv[1]).resolve()
run_dir = trial / "latte"

sys.path.insert(0, str(latte_root))
from scripts.run_dynamic_pipeline import run_pipeline  # noqa: E402

model = os.environ.get("EXPERIMENT_LLM_MODEL", "deepseek-v4-flash")
start = time.monotonic()
try:
    result = asyncio.run(asyncio.wait_for(
        run_pipeline(
            task_file=task_dir / "task_description.json",
            n_teammates=1,
            max_rounds=3,
            run_dir=run_dir,
            model_config={"provider": "openai", "model": model},
            allow_run_tests=True,
        ),
        timeout=2400,
    ))
except Exception as error:  # the runner must report, never hide, a failure
    cause = error
    causes = []
    while cause.__cause__ is not None:
        cause = cause.__cause__
        causes.append({"name": type(cause).__name__, "error": str(cause)[:200]})
    result = {"runner_error": type(error).__name__, "message": str(error)[:400], "causes": causes}
elapsed = time.monotonic() - start
payload = dict(result) if isinstance(result, dict) else {"result": str(result)}
payload["elapsed_seconds"] = elapsed
payload["model"] = model
(trial / "latte-result.json").write_text(json.dumps(payload, indent=2, ensure_ascii=False))
print(json.dumps(payload, ensure_ascii=False))
