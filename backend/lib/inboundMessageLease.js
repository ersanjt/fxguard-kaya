/** Crash-recoverable ownership for inbound processing; database uniqueness remains authoritative. */
'use strict';

const { randomUUID } = require('node:crypto');
const active = new Set();
const PREFIX = 'wa:incoming:lease:v2:';
const TTL_SECONDS = 120;
const RENEW =
    "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('EXPIRE',KEYS[1],ARGV[2]) else return 0 end";
const RELEASE =
    "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end";

function retryError() {
    const error = new Error('Incoming message ownership unavailable; retry required');
    error.code = 'INBOUND_LEASE_BUSY';
    return error;
}

async function withInboundMessageLease(redis, messageId, operation) {
    if (!messageId) return operation(async () => {});
    const key = PREFIX + messageId;
    if (active.has(key)) throw retryError();
    active.add(key);
    const token = randomUUID();
    let owned = false;
    let lost = false;
    let timer;
    const remote = redis && !redis.isStub;
    const assertOwned = async () => {
        if (lost || (remote && (await redis.get(key)) !== token)) throw retryError();
    };
    try {
        if (remote) {
            owned = Boolean(await redis.set(key, token, { NX: true, EX: TTL_SECONDS }));
            if (!owned) throw retryError();
            timer = setInterval(() => {
                redis
                    .eval(RENEW, { keys: [key], arguments: [token, String(TTL_SECONDS)] })
                    .then((result) => {
                        if (!result) lost = true;
                    })
                    .catch(() => {
                        lost = true;
                    });
            }, 30000);
            timer.unref();
        }
        return await operation(assertOwned);
    } finally {
        if (timer) clearInterval(timer);
        if (owned) await redis.eval(RELEASE, { keys: [key], arguments: [token] }).catch(() => {});
        active.delete(key);
    }
}

function isDelayedInbound(timestamp, now = Date.now()) {
    const value = Number(timestamp);
    const milliseconds = value < 1e12 ? value * 1000 : value;
    return Number.isFinite(milliseconds) && milliseconds > 0 && now - milliseconds > 1200000;
}

module.exports = { withInboundMessageLease, isDelayedInbound };
