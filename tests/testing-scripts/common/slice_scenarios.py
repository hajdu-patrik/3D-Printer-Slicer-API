"""The slice matrix scenarios run by the full suite and by the focused runners."""

from __future__ import annotations

from common.slice_matrix_runner import (
    ExpectedFailure,
    ORCA_SLICE_ENDPOINT,
    PRUSA_SLICE_ENDPOINT,
    SliceScenario,
)

FULL_API_SCENARIOS = (
    SliceScenario(
        key="orca_fdm",
        report_title="Full API Orca FDM Test Report",
        endpoint=ORCA_SLICE_ENDPOINT,
        technology="FDM",
        material="PLA",
        layer_heights=(0.1, 0.2, 0.3),
        report_filename="full_api_orca_fdm_test_result.md",
    ),
    SliceScenario(
        key="prusa_fdm",
        report_title="Full API Prusa FDM Test Report",
        endpoint=PRUSA_SLICE_ENDPOINT,
        technology="FDM",
        material="PLA",
        layer_heights=(0.1, 0.2, 0.3),
        report_filename="full_api_prusa_fdm_test_result.md",
    ),
    SliceScenario(
        key="prusa_sl1",
        report_title="Full API Prusa SL1 Test Report",
        endpoint=PRUSA_SLICE_ENDPOINT,
        technology="SLA",
        material="Standard",
        layer_heights=(0.05, 0.025),
        report_filename="full_api_prusa_sl1_test_result.md",
        expected_failures=(
            ExpectedFailure(
                file="direct/Creeper.stl",
                status=422,
                error_codes=("MODEL_OUT_OF_PRINTER_BOUNDS",),
                reason="Model exceeds the SLA profile build volume and must be rejected fail-fast.",
            ),
        ),
    ),
)

SCENARIOS_BY_KEY = {scenario.key: scenario for scenario in FULL_API_SCENARIOS}
