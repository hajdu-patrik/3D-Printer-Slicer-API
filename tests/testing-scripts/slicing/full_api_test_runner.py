"""Run split full API suite (Orca FDM, Prusa FDM, Prusa SL1).

This runner executes the three dedicated matrix scenarios and writes:
- per-scenario markdown reports
- one consolidated suite summary (`full_api_test_result.md`)
"""

from __future__ import annotations

import sys
from datetime import datetime, timezone
from pathlib import Path

_TESTING_SCRIPTS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_TESTING_SCRIPTS))

from common.slice_matrix_runner import build_suite_summary_markdown, run_scenario
from common.slice_scenarios import FULL_API_SCENARIOS

SCRIPTS_ROOT = _TESTING_SCRIPTS
RESULTS_DIR = SCRIPTS_ROOT / "results"
REPORT_PATH = RESULTS_DIR / "full_api_test_result.md"


def main() -> int:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)

    scenario_results = []

    for scenario in FULL_API_SCENARIOS:
        try:
            scenario_results.append(run_scenario(SCRIPTS_ROOT, scenario))
        except Exception as exc:
            print(f"[FULL API SUITE] ERROR in {scenario.key}: {exc}")
            return 1

    generated_at = datetime.now(timezone.utc).isoformat()
    suite_summary = build_suite_summary_markdown(
        suite_title="Full API Split Suite Report",
        generated_at=generated_at,
        scenario_results=scenario_results,
    )
    REPORT_PATH.write_text(suite_summary, encoding="utf-8")

    total = sum(item.total for item in scenario_results)
    failed = sum(item.failed_count for item in scenario_results)
    print(f"[FULL API SUITE] Completed. total={total} failed={failed}")
    print(f"[FULL API SUITE] Summary report: {REPORT_PATH}")

    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
