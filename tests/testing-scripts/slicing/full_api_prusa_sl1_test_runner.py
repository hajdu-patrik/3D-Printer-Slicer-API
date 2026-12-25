"""Run Prusa SL1 (SLA) full API matrix for all files under tests/testing-files."""

from __future__ import annotations

import sys
from pathlib import Path

_TESTING_SCRIPTS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_TESTING_SCRIPTS))

from common.slice_matrix_runner import run_scenario
from common.slice_scenarios import SCENARIOS_BY_KEY


def main() -> int:
    try:
        result = run_scenario(_TESTING_SCRIPTS, SCENARIOS_BY_KEY["prusa_sl1"])
    except Exception as exc:
        print(f"[PRUSA SL1 TEST] ERROR: {exc}")
        return 1

    return 0 if result.failed_count == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
