'use strict';

/**
 * Client address for logs, alerts, and rate limits.
 * Express `req.ip` already applies `trust proxy`. The left-most
 * X-Forwarded-For value is chosen by the caller, so it is not used here.
 */
const net = require('net');

function normalizeClientIp(value) {
    let s = String(value == null ? '' : value).trim();
    if (!s) return '';
    if (s.toLowerCase().startsWith('::ffff:')) s = s.slice(7);
    const zone = s.indexOf('%');
    if (zone > 0) s = s.slice(0, zone);
    if (net.isIP(s) === 0) return '';
    return s;
}

function clientIp(req) {
    const fromExpress = normalizeClientIp(req && req.ip);
    if (fromExpress) return fromExpress;
    const headers = (req && req.headers) || {};
    const real = normalizeClientIp(headers['x-real-ip']);
    if (real) return real;
    const sock = req && (req.socket || req.connection);
    const peer = normalizeClientIp(sock && sock.remoteAddress);
    if (peer) return peer;
    return 'unknown';
}

module.exports = {
    normalizeClientIp,
    clientIp
};
