/**
 * Structured error logging and log-value sanitizing.
 */

const MAX_LOG_VALUE_LENGTH = 200;

/**
 * Make a client-supplied value safe for a single log line (no forged lines, bounded length).
 * @param {unknown} value Untrusted value.
 * @returns {string} Printable single-line text.
 */
function toLogValue(value) {
    return String(value ?? '').slice(0, MAX_LOG_VALUE_LENGTH).replaceAll(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '?');
}

/**
 * Emit a processing failure as one JSON line.
 * @param {{message?: string, stderr?: string, stack?: string, path?: string}} errorData Failure details.
 * @returns {void}
 */
function logError(errorData) {
    const entry = {
        timestamp: new Date().toISOString(),
        error: errorData?.message || 'Unknown Error',
        details: errorData?.stderr || errorData?.stack || 'No details',
        path: errorData?.path || 'N/A'
    };

    console.error('[ERROR LOG]', JSON.stringify(entry));
}

module.exports = {
    logError,
    toLogValue
};
