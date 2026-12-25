/**
 * Middleware that validates admin API key access for protected routes.
 */

const crypto = require('node:crypto');
const { getClientIp } = require('../utils/client-ip');
const { toLogValue } = require('../utils/logger');

/**
 * Constant-time comparison. Hashing first gives both sides equal length, so the key length does not leak either.
 * @param {string} a First string.
 * @param {string} b Second string.
 * @returns {boolean} True when strings are equal.
 */
function timingSafeCompare(a, b) {
    const digest = (value) => crypto.createHash('sha256').update(value, 'utf8').digest();
    return crypto.timingSafeEqual(digest(a), digest(b));
}

/**
 * Enforce `x-api-key` based authentication for admin operations.
 * @param {import('express').Request} req Express request object.
 * @param {import('express').Response} res Express response object.
 * @param {import('express').NextFunction} next Express next callback.
 * @returns {void}
 */
function requireAdmin(req, res, next) {
    const adminApiKey = String(process.env.ADMIN_API_KEY || '').trim();

    if (!adminApiKey) {
        console.error('[SECURITY WARNING] ADMIN_API_KEY is not configured. Protected endpoints are disabled.');
        return res.status(503).json({ success: false, error: 'Admin API key is not configured on server.' });
    }

    const apiKey = String(req.header('x-api-key') || '').trim();
    if (!apiKey || !timingSafeCompare(apiKey, adminApiKey)) {
        const clientIp = getClientIp(req);
        const requestId = req.requestId || 'n/a';
        console.warn(`[SECURITY WARNING] Unauthorized admin access attempt from ${clientIp} on ${req.method} ${toLogValue(req.originalUrl)} (requestId=${requestId})`);
        return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    next();
}

module.exports = requireAdmin;
