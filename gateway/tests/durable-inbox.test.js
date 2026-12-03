/**
 * Kaya CRM — durable inbound outage, restart, acknowledgement and pause regressions
 * @file    gateway/tests/durable-inbox.test.js
 * @layer   gateway
 * @owner   Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see     docs/CODEBASE-MAP.md
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DurableInbox } = require('../src/durableInbox');

async function fixture(t, deliver) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kaya-inbox-test-'));
    const inbox = new DurableInbox({ directory, deliver, onError() {} });
    await inbox.init();
    await fs.writeFile(inbox.pauseFile, 'test hold');
    t.after(async () => {
        await inbox.stop();
        const resolved = path.resolve(directory);
        assert(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
        assert(path.basename(resolved).startsWith('kaya-inbox-test-'));
        await fs.rm(resolved, { recursive: true, force: true });
    });
    return inbox;
}

test('backend outage retains text and base64 media on disk until a later restart succeeds', async (t) => {
    const inbox = await fixture(t, async () => {
        throw new Error('offline');
    });
    const payload = {
        id: 'wa-media-1',
        body: 'hello',
        media: { data: Buffer.from('binary media').toString('base64') },
    };
    await inbox.enqueue(payload);
    await fs.unlink(inbox.pauseFile);
    await assert.rejects(inbox.flush(), /offline/);
    assert.equal((await inbox.status()).pending, 1);
    await inbox.stop();
    const delivered = [];
    const restarted = new DurableInbox({
        directory: inbox.directory,
        deliver: async (p) => {
            delivered.push(p);
        },
    });
    await restarted.flush();
    assert.deepEqual(delivered, [payload]);
    assert.equal((await restarted.status()).pending, 0);
    assert.equal((await restarted.status()).acknowledged, 1);
    await restarted.stop();
});

test('concurrent duplicate WhatsApp events are delivered once and receipts survive restart', async (t) => {
    let count = 0;
    const inbox = await fixture(t, async () => {
        count++;
    });
    await Promise.all(
        Array.from({ length: 20 }, () => inbox.enqueue({ id: 'same-id', body: 'same event' }))
    );
    await fs.unlink(inbox.pauseFile);
    await inbox.flush();
    assert.equal(count, 1);
    const restarted = new DurableInbox({
        directory: inbox.directory,
        deliver: async () => {
            count++;
        },
    });
    await restarted.enqueue({ id: 'same-id', body: 'same event' });
    await restarted.flush();
    assert.equal(count, 1);
    await restarted.stop();
});

test('a lost HTTP acknowledgement retries without losing the journaled event', async (t) => {
    const committed = new Set();
    let fail = true;
    const inbox = await fixture(t, async (p) => {
        committed.add(p.id);
        if (fail) throw new Error('response lost after commit');
    });
    await inbox.enqueue({ id: 'committed-but-unacknowledged' });
    await fs.unlink(inbox.pauseFile);
    await assert.rejects(inbox.flush(), /response lost/);
    assert.equal((await inbox.status()).pending, 1);
    fail = false;
    await inbox.flush();
    assert.equal(committed.size, 1);
    assert.equal((await inbox.status()).acknowledged, 1);
});

test('a migration pause accepts and preserves events without forwarding them', async (t) => {
    const delivered = [];
    const inbox = await fixture(t, async (p) => {
        delivered.push(p.id);
    });
    for (const id of ['one', 'two', 'three']) await inbox.enqueue({ id });
    await inbox.flush();
    assert.equal(delivered.length, 0);
    assert.equal((await inbox.status()).pending, 3);
    await fs.unlink(inbox.pauseFile);
    await inbox.flush();
    assert.equal(delivered.length, 3);
});

test('malformed journal records fail closed and remain available for recovery', async (t) => {
    const inbox = await fixture(t, async () => {
        assert.fail('corrupt payload must not be sent');
    });
    const filename = path.join(inbox.pending, 'a'.repeat(64) + '.json');
    await fs.writeFile(filename, '{incomplete');
    await fs.unlink(inbox.pauseFile);
    await assert.rejects(inbox.flush(), SyntaxError);
    assert.equal((await inbox.status()).pending, 1);
});

test('enqueue fails instead of acknowledging when journal storage is unavailable', async (t) => {
    const inbox = await fixture(t, async () => {});
    const unexpected = path.join(inbox.directory, 'not-a-directory');
    await fs.writeFile(unexpected, 'file');
    inbox.pending = unexpected;
    await assert.rejects(inbox.enqueue({ id: 'must-not-be-dropped' }));
});
