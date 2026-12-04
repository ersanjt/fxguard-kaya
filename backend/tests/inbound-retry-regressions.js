/**
 * Kaya CRM — database persistence failures must not acknowledge an uncommitted WhatsApp event
 * @file    backend/tests/inbound-retry-regressions.js
 * @layer   backend
 * @owner   Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see     docs/CODEBASE-MAP.md
 */
'use strict';
const assert = require('node:assert/strict');

module.exports = async function inboundRetryRegressions({ test, req }) {
    const { Message } = require('../models');
    const redis = require('../server').app.get('redisClient');
    const original = { isStub: redis.isStub, set: redis.set, del: redis.del };
    const locks = new Map();
    function event(id) {
        return { id, from: '120363999222111000@g.us', to: '120363999222111000@g.us',
            body: 'Durable inbox regression', timestamp: Math.floor(Date.now() / 1000), type: 'chat',
            contact: { name: 'Regression group' }, chat: { id: '120363999222111000@g.us', name: 'Regression group', isGroup: true } };
    }
    redis.isStub = false;
    redis.set = async (key, value, opts) => {
        if (opts && opts.NX && locks.has(key)) return null;
        locks.set(key, value);
        return 'OK';
    };
    redis.del = async key => locks.delete(key);
    try {
        await test('A failed inbound database write is retried and persists exactly one WhatsApp row', async () => {
            const payload = event('durable-db-failure-1');
            Message.addHook('beforeCreate', 'durable-inbox-failure', row => {
                if (row.whatsappId === payload.id) throw new Error('Injected persistence failure');
            });
            try {
                assert.equal((await req.post('/api/webhook/incoming-message').send(payload)).status, 500);
            } finally { Message.removeHook('beforeCreate', 'durable-inbox-failure'); }
            assert.equal(await Message.count({ where: { whatsappId: payload.id } }), 0);
            assert(!locks.has('wa:incoming:' + payload.id));
            assert.equal((await req.post('/api/webhook/incoming-message').send(payload)).status, 200);
            assert.equal((await req.post('/api/webhook/incoming-message').send(payload)).status, 200);
            assert.equal(await Message.count({ where: { whatsappId: payload.id } }), 1);
        });
        await test('An in-flight Redis lock is not accepted as proof of a committed database row', async () => {
            const payload = event('durable-inflight-1');
            locks.set('wa:incoming:' + payload.id, 'busy');
            assert.equal((await req.post('/api/webhook/incoming-message').send(payload)).status, 500);
            assert.equal(await Message.count({ where: { whatsappId: payload.id } }), 0);
            locks.delete('wa:incoming:' + payload.id);
            assert.equal((await req.post('/api/webhook/incoming-message').send(payload)).status, 200);
            assert.equal(await Message.count({ where: { whatsappId: payload.id } }), 1);
        });
    } finally { Object.assign(redis, original); }
};
