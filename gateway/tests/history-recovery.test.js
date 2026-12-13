'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const express = require('express');
const {
    validateRange,
    readHistoryPage,
    registerHistoryRecovery,
} = require('../src/historyRecovery');

const now = Math.floor(Date.now() / 1000);
const range = { chatId: '120363000000001@g.us', from: now - 120000, until: now - 3600 };
test('history export rejects live, oversized, invalid and arbitrary chat targets', () => {
    assert.equal(validateRange(range).chatId, range.chatId);
    for (const bad of [
        { until: now },
        { from: 0 },
        { from: now - 200000 },
        { chatId: '../secrets' },
        { until: NaN },
    ]) {
        assert.throws(() => validateRange({ ...range, ...bad }));
    }
});
test('actual serialized callback reads historical incoming messages without sends or read receipts', async () => {
    let loads = 0;
    const make = (id, t, extra = {}) => ({
        id: { id, _serialized: 'false_' + range.chatId + '_' + id },
        from: range.chatId,
        t,
        type: 'chat',
        body: 'Synthetic history',
        ...extra,
    });
    const rows = [
        make('history-1', now - 7200),
        make('own-0001', now - 7200, { fromMe: true }),
        make('live-001', now),
        make('deleted1', now - 7200, { type: 'revoked' }),
        make('photo-01', now - 7000, {
            type: 'image',
            body: '/9j/' + 'A'.repeat(300),
            caption: 'Caption',
            mediaKey: 'test-key',
            directPath: '/synthetic',
        }),
    ];
    const chat = { id: range.chatId, msgs: { getModelsArray: () => rows } };
    const window = {
        Store: { Chat: { get: () => chat } },
        require: (name) => {
            assert.equal(name, 'WAWebChatLoadMessages');
            return {
                loadEarlierMsgs: async () => {
                    loads++;
                    return [make('boundary1', range.from - 1)];
                },
            };
        },
    };
    const client = {
        pupPage: {
            evaluate: (callback, arg) =>
                vm.runInNewContext('(' + callback.toString() + ')(arg)', {
                    window,
                    arg,
                    Uint8Array,
                    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
                }),
        },
    };
    const result = await readHistoryPage(client, range);
    assert.equal(result.complete, true);
    assert.equal(loads, 1);
    assert.deepEqual(
        Array.from(result.rows, (r) => r.id),
        ['history-1', 'photo-01']
    );
    assert.equal(result.rows[1].body, 'Caption');
    assert.equal(result.rows[1].hasMedia, true);
    assert.equal(rows.length, 5, 'No mutation of messages or read states');
});
test('history route is installed under the existing gateway secret boundary', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const source = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
    assert(
        source.indexOf("app.use('/api/', requireGatewaySecret)") <
            source.indexOf("require('./historyRecovery').registerHistoryRecovery")
    );
    const app = express();
    assert.doesNotThrow(() =>
        registerHistoryRecovery(app, { getClient: () => null, isReady: () => false })
    );
});

test('history export serializes requests and releases operation guard after failure', async () => {
    let handler;
    let release;
    let begins = 0;
    let ends = 0;
    let mode = 'wait';
    const client = {
        pupPage: {
            evaluate: async () => {
                if (mode === 'fail') throw new Error('private provider detail');
                if (mode === 'wait')
                    await new Promise((resolve) => {
                        release = resolve;
                    });
                return { complete: true, rows: [] };
            },
        },
    };
    registerHistoryRecovery(
        {
            get: (_path, cb) => {
                handler = cb;
            },
        },
        {
            getClient: () => client,
            isReady: () => true,
            beginOperation: () => {
                begins++;
            },
            endOperation: () => {
                ends++;
            },
        }
    );
    const response = () => ({
        code: 200,
        status(n) {
            this.code = n;
            return this;
        },
        json(data) {
            this.body = data;
            return this;
        },
        set() {},
    });
    const first = response();
    const running = handler({ query: range }, first);
    const second = response();
    await handler({ query: range }, second);
    assert.equal(second.code, 409);
    release();
    await running;
    assert.equal(first.code, 200);
    assert.equal(begins, ends);
    mode = 'fail';
    const failed = response();
    await handler({ query: range }, failed);
    assert.equal(failed.code, 503);
    assert.equal(failed.body.code, 'HISTORY_EXPORT_UNAVAILABLE');
    assert.equal(begins, ends);
    mode = 'ok';
    const last = response();
    await handler({ query: range }, last);
    assert.equal(last.code, 200);
});
