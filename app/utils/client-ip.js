/**
 * Client address resolution for request logging, rate limiting and queue fairness.
 */

const net = require('node:net');

const IPV6_PREFIX_GROUPS = 4;

/**
 * Resolve request origin IP. Forwarded headers count only as far as the Express `trust proxy` setting allows.
 * @param {import('express').Request} req Express request object.
 * @returns {string} Client IP string (IPv4-mapped IPv6 addresses are shown as IPv4).
 */
function getClientIp(req) {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

/**
 * Reduce an address to the unit one client controls: an IPv4 address or an IPv6 /64 network.
 * Without this a single IPv6 subscriber could rotate through 2^64 addresses to evade every limit.
 * @param {string} ip Client address.
 * @returns {string} Key for per-client limits.
 */
function toClientKey(ip) {
    if (!net.isIPv6(ip)) return ip;

    const [head, tail] = ip.split('%')[0].split('::');
    const headGroups = head ? head.split(':') : [];
    const tailGroups = tail ? tail.split(':') : [];
    const zeros = tail === undefined ? 0 : 8 - headGroups.length - tailGroups.length;
    return [...headGroups, ...new Array(Math.max(0, zeros)).fill('0'), ...tailGroups]
        .slice(0, IPV6_PREFIX_GROUPS)
        .map((group) => Number.parseInt(group, 16).toString(16))
        .join(':')
        .concat('::/64');
}

/**
 * Per-client key used by rate limits and the slice queue.
 * @param {import('express').Request} req Express request object.
 * @returns {string} Client key.
 */
function getClientKey(req) {
    return toClientKey(getClientIp(req));
}

module.exports = { getClientIp, getClientKey, toClientKey };
