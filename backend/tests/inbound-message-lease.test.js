'use strict';
const assert = require('node:assert/strict');
const { withInboundMessageLease } = require('../lib/inboundMessageLease');

class RedisFixture {
    constructor() {
        this.rows = new Map();
        this.options = [];
    }
    async get(k) {
        return this.rows.get(k) || null;
    }
    async set(k, v, options) {
        this.options.push(options);
        if (this.rows.has(k)) return null;
        this.rows.set(k, v);
        return 'OK';
    }
    async eval(script, { keys: [k], arguments: [token] }) {
        if (this.rows.get(k) !== token) return 0;
        if (script.includes("'DEL'")) this.rows.delete(k);
        return 1;
    }
}

async function main() {
    const redis = new RedisFixture();
    // The old two-day marker must not be mistaken for a committed database row.
    redis.rows.set('wa:incoming:fixture', '1');
    let writes = 0;
    await withInboundMessageLease(redis, 'fixture', async (check) => {
        await check();
        writes++;
    });
    assert.equal(writes, 1);
    assert.deepEqual(redis.options[0], { NX: true, EX: 120 });
    assert.equal(redis.rows.size, 1, 'Successful processing releases its lease');
    await assert.rejects(
        withInboundMessageLease(redis, 'failure', async () => {
            throw new Error('fixture failure');
        }),
        /fixture failure/
    );
    await withInboundMessageLease(redis, 'failure', async (check) => {
        await check();
        writes++;
    });
    let resume;
    const first = withInboundMessageLease(redis, 'parallel', async (check) => {
        await new Promise((r) => {
            resume = r;
        });
        await check();
    });
    await new Promise((r) => setImmediate(r));
    await assert.rejects(
        withInboundMessageLease(redis, 'parallel', async () => {
            writes++;
        }),
        { code: 'INBOUND_LEASE_BUSY' }
    );
    resume();
    await first;
    assert.equal(writes, 2, 'Concurrent duplicate cannot enter processing');
    redis.rows.set('wa:incoming:lease:v2:crashed', 'old-worker');
    await assert.rejects(
        withInboundMessageLease(redis, 'crashed', async () => {
            writes++;
        }),
        { code: 'INBOUND_LEASE_BUSY' }
    );
    redis.rows.delete('wa:incoming:lease:v2:crashed'); // Simulate Redis TTL after a worker crash.
    await withInboundMessageLease(redis, 'crashed', async (check) => {
        await check();
        writes++;
    });
    await assert.rejects(
        withInboundMessageLease(redis, 'stolen', async (check) => {
            redis.rows.set('wa:incoming:lease:v2:stolen', 'next-owner');
            await check();
        }),
        { code: 'INBOUND_LEASE_BUSY' }
    );
    assert.equal(
        redis.rows.get('wa:incoming:lease:v2:stolen'),
        'next-owner',
        'Old owner cannot delete replacement lock'
    );
    const unavailable = {
        async set() {
            throw new Error('Redis unavailable');
        },
    };
    await assert.rejects(
        withInboundMessageLease(unavailable, 'outage', async () => {
            writes++;
        }),
        /Redis unavailable/
    );
    assert.equal(writes, 3, 'Redis failure never acknowledges an unpersisted message');
    await withInboundMessageLease({ isStub: true }, 'local', async (check) => {
        await check();
    });
    console.log(
        'Inbound lease: stale markers, failure retry, concurrency, crash expiry, ownership and Redis outage passed'
    );
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
