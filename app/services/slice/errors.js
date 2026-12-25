/**
 * Slice pipeline errors and their mapping to stable API responses.
 */

const { DEFAULTS, UPLOAD_EXTENSIONS } = require('../../config/constants');
const { logError } = require('../../utils/logger');

/**
 * Expected request failure with a ready-made client response.
 */
class RequestError extends Error {
    /**
     * @param {number} status HTTP status.
     * @param {string} errorCode Stable API error code.
     * @param {string} message Client-facing message.
     * @param {Record<string, unknown>} [details] Extra response fields.
     */
    constructor(status, errorCode, message, details = {}) {
        super(message);
        this.name = 'RequestError';
        this.status = status;
        this.body = { success: false, error: message, errorCode, ...details };
    }
}

/**
 * Human-readable list of accepted upload extensions.
 * @returns {string} Comma-separated sorted extension list.
 */
function getSupportedExtensionsText() {
    return [...UPLOAD_EXTENSIONS].sort((a, b) => a.localeCompare(b)).join(', ');
}

/**
 * Build the response for an unsupported upload format.
 * @returns {RequestError} Error with the client response.
 */
function createUnsupportedFormatError() {
    return new RequestError(
        400,
        'UNSUPPORTED_FILE_FORMAT',
        `Unsupported file format. Supported file extensions: ${getSupportedExtensionsText()}`
    );
}

/**
 * Processing failures a client can act on, first match wins.
 * `output` is the lowercased message and process output of the failure.
 */
const FAILURE_RULES = Object.freeze([
    {
        matches: (err, output) => err.killed === true || output.includes('etimedout'),
        toError: () => new RequestError(
            422,
            'FILE_PROCESSING_TIMEOUT',
            `Processing exceeded ${DEFAULTS.SLICE_TIMEOUT_MINUTES} minutes. The uploaded file may be too complex or invalid for automatic slicing. Please simplify or correct the file and try again.`
        )
    },
    {
        matches: (err) => err.code === 'INVALID_SOURCE_GEOMETRY',
        toError: () => new RequestError(
            400,
            'INVALID_SOURCE_GEOMETRY',
            'Uploaded model contains invalid or non-printable source data. Automatic repair is disabled to preserve exact model fidelity. Please upload a corrected model file.'
        )
    },
    {
        matches: (err) => err.code === 'INVALID_SOURCE_ARCHIVE',
        toError: () => new RequestError(
            400,
            'INVALID_SOURCE_ARCHIVE',
            'Uploaded ZIP file is invalid or does not contain a supported model file.'
        )
    },
    {
        matches: (err, output) => output.includes('unknown file format') && output.includes('input file must have'),
        toError: createUnsupportedFormatError
    },
    {
        matches: (err, output) => output.includes('process not compatible with printer'),
        toError: () => new RequestError(
            422,
            'ORCA_PROFILE_INCOMPATIBLE',
            'Orca profile preset combination is incompatible. Please check machine/process profile pairing.'
        )
    }
]);

/**
 * Convert any pipeline failure into a `{status, body}` result. Internal details are only logged.
 * @param {Error & {stderr?: string, killed?: boolean, code?: string}} err Pipeline failure.
 * @param {string} inputFile Uploaded input path (for the log).
 * @returns {{status: number, body: Record<string, unknown>}} Response.
 */
function toErrorResult(err, inputFile) {
    if (err instanceof RequestError) return err;

    console.error('[CRITICAL ERROR]', err.message);
    const output = `${err.message}\n${err.stderr || ''}`.toLowerCase();
    const rule = FAILURE_RULES.find(({ matches }) => matches(err, output));
    if (rule) return rule.toError();

    logError({ message: err.message, stderr: err.stderr, stack: err.stack, path: inputFile });
    return new RequestError(
        500,
        'INTERNAL_PROCESSING_ERROR',
        'Slicing failed. The error has been logged for review.'
    );
}

module.exports = { RequestError, toErrorResult };
