/**
 * Kaya CRM — large attachments, lost acknowledgements and storage failure integration regressions
 * @file    gateway/tests/durable-media.test.js
 * @layer   gateway
 * @owner   Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see     docs/CODEBASE-MAP.md
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const { DurableInbox } = require('../src/durableInbox');
const { prepareInboundMedia } = require('../src/durableMedia');

async function fixture(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kaya-media-test-'));
    t.after(async () => {
        assert(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
        assert(path.basename(root).startsWith('kaya-media-test-'));
        await fs.rm(root, { recursive: true, force: true });
    });
    return root;
}

test('a 20 MiB attachment survives a lost HTTP ack, repairs damaged media and retries with a small stable payload', async (t) => {
    const root = await fixture(t);
    const uploads = path.join(root, 'uploads');
    const committed = new Set();
    const requests = [];
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => {
            body += chunk;
        });
        req.on('end', () => {
            if (Buffer.byteLength(body) > 1024) {
                res.writeHead(413);
                res.end();
                return;
            }
            const payload = JSON.parse(body);
            committed.add(payload.id);
            requests.push(payload);
            // The first response is lost after persistence; the sender must safely retry.
            const ok = requests.length > 1;
            res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok }));
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(
        () =>
            new Promise((resolve) => {
                server.closeAllConnections();
                server.close(resolve);
            })
    );
    const endpoint = `http://127.0.0.1:${server.address().port}/incoming`;
    const deliver = async (payload) => {
        const prepared = await prepareInboundMedia(payload, uploads);
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(prepared),
        });
        if (!response.ok || !(await response.json()).ok) throw new Error('unacknowledged');
    };
    const bytes = Buffer.alloc(20 * 1024 * 1024, 0x5a);
    const payload = {
        id: 'large-document',
        type: 'document',
        media: {
            filename: '../../document.pdf',
            mimetype: 'application/pdf',
            data: bytes.toString('base64'),
        },
    };
    assert(Buffer.byteLength(JSON.stringify(payload)) > 25 * 1024 * 1024);
    const inbox = new DurableInbox({
        directory: path.join(root, 'journal'),
        deliver,
        onError() {},
    });
    await inbox.init();
    await fs.writeFile(inbox.pauseFile, 'hold');
    await inbox.enqueue(payload);
    await inbox.flush();
    await fs.unlink(inbox.pauseFile);
    await assert.rejects(inbox.flush(), /unacknowledged/);
    assert.equal((await inbox.status()).pending, 1);
    assert.equal((await inbox.status()).acknowledged, 0);
    await inbox.stop();
    const mediaFile = path.join(uploads, path.basename(requests[0].media.url));
    await fs.writeFile(mediaFile, 'damaged after delivery');
    const restarted = new DurableInbox({ directory: inbox.directory, deliver });
    await restarted.flush();
    await restarted.stop();
    assert.equal(committed.size, 1);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].media.url, requests[1].media.url);
    assert.equal(requests[1].media.data, undefined);
    assert.equal(
        crypto
            .createHash('sha256')
            .update(await fs.readFile(mediaFile))
            .digest('hex'),
        crypto.createHash('sha256').update(bytes).digest('hex')
    );
    assert.equal((await fs.readdir(uploads)).length, 1);
    assert.equal((await restarted.status()).pending, 0);
    const receiptFiles = await fs.readdir(restarted.done);
    const receipt = await fs.readFile(path.join(restarted.done, receiptFiles[0]), 'utf8');
    assert(Buffer.byteLength(receipt) < 512);
    assert.equal(JSON.parse(receipt).payload, undefined);
});

test('unavailable attachment storage keeps the full event pending and never calls the backend', async (t) => {
    const root = await fixture(t);
    const uploads = path.join(root, 'blocked');
    await fs.writeFile(uploads, 'not a directory');
    let backendCalls = 0;
    const inbox = new DurableInbox({
        directory: path.join(root, 'journal'),
        onError() {},
        deliver: async (payload) => {
            await prepareInboundMedia(payload, uploads);
            backendCalls++;
        },
    });
    await inbox.init();
    await fs.writeFile(inbox.pauseFile, 'hold');
    await inbox.enqueue({ id: 'storage-failed', media: { filename: 'a.pdf', data: 'YWJj' } });
    await inbox.flush();
    await fs.unlink(inbox.pauseFile);
    await assert.rejects(inbox.flush());
    await inbox.stop();
    assert.equal(backendCalls, 0);
    assert.equal((await inbox.status()).pending, 1);
    const files = await fs.readdir(inbox.pending);
    assert.equal(
        JSON.parse(await fs.readFile(path.join(inbox.pending, files[0]), 'utf8')).payload.media
            .data,
        'YWJj'
    );
});
