'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
    verifiedPhonePair,
    registerVerifiedPhoneIdentity,
} = require('../src/verifiedPhoneIdentity');
const lid = '145170000000000@lid';

test('verified identity requires exact provider LID/PN pairing and excludes the business account', () => {
    assert.equal(verifiedPhonePair([{ lid, pn: '989350001122@c.us' }], lid), '989350001122');
    for (const rows of [
        [{ lid: '145170000000001@lid', pn: '989350001122@c.us' }],
        [{ lid, pn: '989350001122@lid' }],
        [{ lid, pn: '145170000000000@c.us' }],
        [
            { lid, pn: '989350001122@c.us' },
            { lid, pn: '905550001122@c.us' },
        ],
    ])
        assert.equal(verifiedPhonePair(rows, lid), null);
    assert.equal(
        verifiedPhonePair([{ lid, pn: '989350001122@c.us' }], lid, ['989350001122@c.us']),
        null
    );
    assert.equal(
        verifiedPhonePair([{ lid, pn: '989350001122@c.us' }], '120363000000000@g.us'),
        null
    );
});

function fixture(client) {
    let handler;
    let operations = 0;
    let ready = true;
    registerVerifiedPhoneIdentity(
        {
            get(route, fn) {
                assert.equal(route, '/api/contacts/verified-phone');
                handler = fn;
            },
        },
        {
            getClient: () => client,
            isReady: () => ready,
            beginOperation: () => operations++,
            endOperation: () => operations--,
        }
    );
    return {
        setClient(v) {
            client = v;
        },
        setReady(v) {
            ready = v;
        },
        get operations() {
            return operations;
        },
        async request(chatId) {
            const result = { status: 200, headers: {}, body: null };
            const response = {
                set(k, v) {
                    result.headers[k] = v;
                },
                status(v) {
                    result.status = v;
                    return this;
                },
                json(v) {
                    result.body = v;
                    return this;
                },
            };
            await handler({ query: { chatId } }, response);
            return result;
        },
    };
}
test('identity requests are read-only, single-flight and cached; session replacement invalidates the cache', async () => {
    let calls = 0,
        release;
    const client = {
        getContactLidAndPhone: async (ids) => {
            calls++;
            assert.deepEqual(ids, [lid]);
            await new Promise((r) => {
                release = r;
            });
            return [{ lid, pn: '989350001122@c.us' }];
        },
    };
    const f = fixture(client);
    const first = f.request(lid),
        second = f.request(lid);
    assert.equal(calls, 1);
    assert.equal(f.operations, 1);
    release();
    const responses = await Promise.all([first, second]);
    assert(
        responses.every(
            (r) =>
                r.body.verified &&
                r.body.phone === '989350001122' &&
                r.headers['Cache-Control'] === 'no-store'
        )
    );
    await f.request(lid);
    assert.equal(calls, 1);
    assert.equal(f.operations, 0);
    f.setClient({
        getContactLidAndPhone: async () => {
            calls++;
            return [{ lid, pn: '905550001122@c.us' }];
        },
    });
    assert.equal((await f.request(lid)).body.phone, '905550001122');
    assert.equal(calls, 2);
    assert.equal((await f.request('989350001122@c.us')).status, 400);
    f.setReady(false);
    assert.equal((await f.request(lid)).status, 503);
});
test('provider errors do not reveal details, guess a phone, or retry on each auto message', async () => {
    let calls = 0;
    const f = fixture({
        getContactLidAndPhone: async () => {
            calls++;
            throw Error('private provider details');
        },
    });
    const first = await f.request(lid);
    await f.request(lid);
    assert.deepEqual(first.body, { chatId: lid, phone: null, verified: false });
    assert.equal(calls, 1);
    assert.equal(f.operations, 0);
});
test(
    'a stalled provider lookup is bounded and releases its operation guard',
    { timeout: 7000 },
    async () => {
        let calls = 0;
        const f = fixture({
            getContactLidAndPhone: () => {
                calls++;
                return new Promise(() => {});
            },
        });
        const result = await f.request(lid);
        assert.deepEqual(result.body, { chatId: lid, phone: null, verified: false });
        assert.equal(f.operations, 0);
        await f.request(lid);
        assert.equal(calls, 1);
    }
);
test('the identity route is registered after existing Gateway authentication', () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
    assert(
        source.indexOf("require('./verifiedPhoneIdentity').registerVerifiedPhoneIdentity") >
            source.indexOf("app.use('/api/', requireGatewaySecret)")
    );
});
