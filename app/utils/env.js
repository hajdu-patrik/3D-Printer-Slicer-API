/**
 * Environment value parsing helpers.
 */

/**
 * Parse a positive integer with fallback.
 * @param {string | number | undefined} value Raw value.
 * @param {number} fallback Fallback when parsing fails or value is not positive.
 * @returns {number} Parsed positive integer.
 */
function parsePositiveInt(value, fallback) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Parse a non-negative integer (0 allowed) with fallback.
 * @param {string | number | undefined} value Raw value.
 * @param {number} fallback Fallback when parsing fails or value is negative.
 * @returns {number} Parsed non-negative integer.
 */
function parseNonNegativeInt(value, fallback) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * Parse comma-separated values, dropping empty items.
 * @param {string | undefined} value Raw value.
 * @returns {string[]} Trimmed items.
 */
function parseCsv(value) {
    return String(value || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
}

module.exports = { parsePositiveInt, parseNonNegativeInt, parseCsv };
