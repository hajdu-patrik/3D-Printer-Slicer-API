/**
 * Python runtime diagnostics for the detailed health check.
 */

const { execFile } = require('node:child_process');
const { PYTHON_EXECUTABLE } = require('../config/python');
const { buildChildEnv } = require('../utils/child-process');

const VERSION_CHECK_TIMEOUT_MS = 2000;

/**
 * Check Python availability and version.
 * @returns {Promise<{available: boolean, version: string | null}>} Status.
 */
function checkPythonAvailability() {
    return new Promise((resolve) => {
        const options = { timeout: VERSION_CHECK_TIMEOUT_MS, env: buildChildEnv() };
        execFile(PYTHON_EXECUTABLE, ['--version'], options, (err, stdout, stderr) => {
            const version = `${stdout}${stderr}`.trim();
            const available = !err && version !== '';
            resolve({ available, version: available ? version : null });
        });
    });
}

module.exports = { checkPythonAvailability };
