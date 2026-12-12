'use strict';
process.env.NODE_ENV = 'test';
process.env.USE_SQLITE = 'true';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const express = require('express');
const request = require('supertest');
const models = require('../models');
assert.equal(models.sequelize.options.storage, ':memory:', 'Never run against a real database');
const { User, Customer, Conversation, Message } = models;
const gateway = require('../lib/gatewayClient');
let sendMode = 'reject', sendCalls = 0, participantCalls = 0, releaseSend, releaseNames;
const nameReleases = [];
gateway.sendWhatsAppMessage = async () => {
    sendCalls++;
    if (sendMode === 'reject') throw new Error('Synthetic rejection');
    if (sendMode === 'timeout') { const e = new Error('Synthetic timeout'); e.code = 'ECONNABORTED'; throw e; }
    if (sendMode === 'missing-id') return { data: {} };
    if (sendMode === 'deferred') await new Promise(r => { releaseSend = r; });
    return { data: { messageId: 'synthetic-' + randomUUID(), serializedId: 'fixture-serialized' } };
};
gateway.gatewayGet = async endpoint => {
    if (endpoint === '/api/status') return { data: { status: 'ready' } };
    participantCalls++;
    await new Promise(r => { releaseNames = r; nameReleases.push(r); });
    return { data: { participants: [{ id: 'synthetic-sender', name: 'Synthetic group member' }] } };
};
require('../lib/whatsappConnectionLoader').getWhatsappConnectionConfig = async () => ({ connectionMode: 'gateway', gatewayEnabled: true });
require('../services/autoMessages').maybeSendEmployeeIntro = async () => null;
const mobile = require('../lib/resolveMobileWhatsappUser');
mobile.loadMobileWhatsappUser = async () => null;
mobile.applyMobileWhatsappSenderToMessages = () => {};
mobile.serializeMobileWhatsappUser = () => null;
const logger = { info() {}, warn() {}, error() {} };
async function main() {
    await models.sequelize.sync({ force: true });
    const users = Array.from({ length: 20 }, (_, i) => ({ id: randomUUID(), name: 'Synthetic Staff ' + i,
        email: 'staff-' + i + '@example.invalid', password: 'synthetic-no-login', role: 'agent', status: 'online',
        isActive: true, tokenVersion: 0, permissions: { conversations: true } }));
    await User.bulkCreate(users, { hooks: false, individualHooks: false });
    const customers = Array.from({ length: 21 }, (_, i) => ({ id: randomUUID(), name: 'Synthetic Contact', phone: '1555000' + String(i).padStart(4, '0') }));
    customers[0].phone = '120363000000000001@g.us';
    await Customer.bulkCreate(customers);
    const convs = customers.map((c, i) => ({ id: randomUUID(), customerId: c.id, unreadCount: 3, status: 'open', metadata: { isGroup: i === 0 } }));
    await Conversation.bulkCreate(convs);
    const messages = [];
    for (let c = 0; c < convs.length; c++) for (let i = 0; i < 40; i++) messages.push({ id: randomUUID(), conversationId: convs[c].id,
        customerId: customers[c].id, direction: 'incoming', content: 'Synthetic fixture', timestamp: new Date(1700000000000 + i * 1000),
        metadata: c === 0 ? { senderId: 'synthetic-sender' } : {} });
    await Message.bulkCreate(messages);
    const app = express(); app.set('logger', logger); app.use(express.json());
    app.use((r, _s, next) => { r.user = users[Number(r.headers['x-fixture-staff'] || 0) % 20]; r.userId = r.user.id; r.canAccess = () => true; next(); });
    app.use('/conversations', require('../routes/conversations'));
    app.use((e, _r, s, _n) => s.status(500).json({ error: e.message }));
    const read = (id, user = 0, query = '') => request(app).get('/conversations/' + id + '/messages' + query).set('x-fixture-staff', String(user));
    await Promise.all(users.map(async (_u, i) => {
        for (let j = 0; j < 5; j++) { const r = await read(convs[i + 1].id, i); assert.equal(r.status, 200); assert.equal(r.body.data.length, 40); }
    }));
    // Unresolved names must not hold any read open, and simultaneous readers share one lookup.
    await Promise.all(users.map((_u, i) => read(convs[0].id, i).then(r => assert.equal(r.status, 200))));
    assert.equal(participantCalls, 1);
    releaseNames(); await new Promise(r => setImmediate(r));
    const named = await read(convs[0].id);
    assert.equal(named.body.data[0].metadata.senderName, 'Synthetic group member');
    assert.equal(participantCalls, 1);
    const { runWithTenant } = require('../lib/tenantContext');
    const names = require('../lib/groupParticipantNames');
    const tenantA = { id: randomUUID(), panelKey: 'fixture_a', slug: 'fixture-a' };
    const tenantB = { id: randomUUID(), panelKey: 'fixture_b', slug: 'fixture-b' };
    runWithTenant(tenantA, () => names.getCachedGroupParticipantNames('same-fixture@g.us'));
    runWithTenant(tenantB, () => names.getCachedGroupParticipantNames('same-fixture@g.us'));
    names.getCachedGroupParticipantNames('fixture-3@g.us'); names.getCachedGroupParticipantNames('fixture-4@g.us');
    names.getCachedGroupParticipantNames('fixture-5@g.us');
    await new Promise(r => setImmediate(r));
    assert.equal(participantCalls, 5, 'Separate tenants need separate caches; no more than four concurrent lookups');
    nameReleases.forEach(release => release()); await new Promise(r => setImmediate(r));
    const tied = await Conversation.create({ customerId: customers[1].id });
    await Message.bulkCreate(Array.from({ length: 250 }, () => ({ id: randomUUID(), conversationId: tied.id, customerId: customers[1].id,
        direction: 'incoming', content: 'Equal timestamp fixture', timestamp: new Date(1700000000000) })));
    let before = null; const seen = [];
    for (let page = 0; page < 11; page++) {
        const r = await read(tied.id, 0, '?limit=25' + (before ? '&before=' + before : ''));
        assert.equal(r.status, 200); seen.push(...r.body.data.map(m => m.id));
        if (!r.body.hasMore) break; before = r.body.oldestId;
    }
    assert.equal(seen.length, 250); assert.equal(new Set(seen).size, 250);
    for (const limit of ['-1', '0', '201', '1.5', 'abc']) assert.equal((await read(tied.id, 0, '?limit=' + limit)).status, 400);
    // Execute the actual socket registration without production timers or notifications.
    const filename = path.join(__dirname, '../socket/handlers.js');
    const realRequire = createRequire(filename), box = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module: box, exports: box.exports, Date, Map, Set,
        setInterval() {}, setTimeout, clearTimeout,
        require(name) { return name === '../services/systemEventNotifier' ? { notifySystemEvent: async () => {} } : realRequire(name); } }, { filename });
    const emitted = [], errors = [], sockets = [], callbacks = [];
    let onConnect;
    const io = { on(_name, fn) { onConnect = fn; }, fetchSockets: async () => sockets };
    box.exports.setupSocketHandlers(io, () => { throw new Error('Legacy queue must not be used for socket sends'); }, logger);
    for (const u of users) {
        const cb = {};
        const socket = { userId: u.id, user: u, tenantId: null, authTokenVersion: 0, authExpiresAt: Date.now() + 60000,
            handshake: { headers: { host: 'fixture.invalid' } }, join() {}, on(name, fn) { cb[name] = fn; },
            emit(name, payload) { (name === 'error' ? errors : emitted).push({ name, payload, recipient: u.id }); } };
        sockets.push(socket); await onConnect(socket); callbacks.push(cb);
    }
    const send = (i, content = 'Synthetic socket fixture') => callbacks[i].send_message({ conversationId: convs[i + 1].id, content });
    await Promise.all(users.map((_u, i) => send(i)));
    assert.equal(sendCalls, 20); assert.equal(errors.length, 20); assert.equal(emitted.length, 0);
    assert.equal(await Message.count({ where: { direction: 'outgoing', status: 'failed' } }), 20);
    for (const c of await Conversation.findAll()) assert.equal(c.firstReplyAt, null, 'A failed send is not a reply');
    assert.equal((await Conversation.findByPk(convs[1].id)).unreadCount, 3);
    sendMode = 'timeout'; await send(0);
    assert.equal(errors.at(-1).payload.code, 'DELIVERY_UNKNOWN'); assert.equal(emitted.length, 0);
    const unknown = await Message.findByPk(errors.at(-1).payload.messageId);
    assert.equal(unknown.status, 'pending'); assert.equal(unknown.metadata.deliveryState, 'unknown');
    sendMode = 'missing-id'; await send(0); assert.equal(errors.at(-1).payload.code, 'DELIVERY_UNKNOWN');
    sendMode = 'deferred'; const waiting = send(0);
    for (let i = 0; i < 100 && !releaseSend; i++) await new Promise(r => setTimeout(r, 5));
    assert.equal(emitted.length, 0, 'No success before the provider acknowledgement');
    assert.equal((await Conversation.findByPk(convs[1].id)).unreadCount, 3);
    releaseSend(); await waiting;
    const successes = emitted.filter(e => e.name === 'message_sent');
    assert.equal(successes.length, 20, 'One authorized event per connected user, not duplicate room events');
    assert.equal(successes[0].payload.message.status, 'sent'); assert.ok(successes[0].payload.message.whatsappId);
    assert.equal((await Conversation.findByPk(convs[1].id)).unreadCount, 0);
    sendMode = 'success';
    const updateConversation = Conversation.prototype.update;
    Conversation.prototype.update = async function(values, options) {
        if (values.lastOutgoingMessageAt) throw new Error('Synthetic derived update failure');
        return updateConversation.call(this, values, options);
    };
    const errorsBeforeDerived = errors.length;
    await send(0);
    Conversation.prototype.update = updateConversation;
    assert.equal(errors.length, errorsBeforeDerived, 'A derived inbox update cannot turn accepted delivery into failure');
    const updateMessage = Message.prototype.update;
    Message.prototype.update = async function(values, options) {
        if (values.status === 'sent') throw new Error('Synthetic receipt persistence failure');
        return updateMessage.call(this, values, options);
    };
    await send(0);
    Message.prototype.update = updateMessage;
    assert.equal(errors.at(-1).payload.code, 'DELIVERY_UNKNOWN', 'Provider acceptance plus a storage error is not safe to retry');
    const callsBefore = sendCalls;
    await User.update({ permissions: { conversations: false } }, { where: { id: users[0].id } });
    await send(0); assert.equal(sendCalls, callsBefore); assert.equal(errors.at(-1).payload.code, 'FORBIDDEN');
    const currentConv = await Conversation.findByPk(convs[1].id);
    const realtime = require('../lib/conversationRealtime');
    emitted.length = 0;
    await realtime.emitNewMessageToAuthorized(io, currentConv, { content: 'Synthetic event' });
    assert.equal(emitted.filter(e => e.recipient === users[0].id).length, 0);
    assert.equal(emitted.length, 19);
    emitted.length = 0;
    await realtime.emitNewMessageToAuthorized(io, currentConv, { content: 'Synthetic assigned event' }, 'assigned_message', users[0].id);
    assert.equal(emitted.length, 0, 'Assignment notifications cannot bypass revoked access');
    await realtime.emitNewMessageToAuthorized(io, currentConv, { content: 'Synthetic assigned event' }, 'assigned_message', users[5].id);
    assert.equal(emitted.length, 1); assert.equal(emitted[0].recipient, users[5].id);
    await User.update({ permissions: { conversations: true, view_customer_phone: true } }, { where: { id: users[6].id } });
    await User.update({ permissions: { conversations: true, view_customer_phone: false } }, { where: { id: users[7].id } });
    emitted.length = 0;
    await realtime.emitNewMessageToAuthorized(io, currentConv, { message: { metadata: { senderId: '15550000000@c.us' } } });
    assert.equal(emitted.find(e => e.recipient === users[6].id).payload.message.metadata.senderId, '15550000000@c.us');
    assert.equal(emitted.find(e => e.recipient === users[7].id).payload.message.metadata.senderId, undefined);
    await User.update({ tokenVersion: 1 }, { where: { id: users[1].id } });
    await send(1); assert.equal(sendCalls, callsBefore);
    sockets[2].authExpiresAt = Date.now() - 1; await send(2); assert.equal(sendCalls, callsBefore);
    await User.update({ isActive: false }, { where: { id: users[3].id } }); await send(3); assert.equal(sendCalls, callsBefore);
    const foreignTenant = await models.Tenant.create({ slug: 'socket-foreign', name: 'Foreign', panelKey: 'socket_foreign' });
    await User.update({ tenantId: foreignTenant.id }, { where: { id: users[4].id } }); await send(4); assert.equal(sendCalls, callsBefore);
    const hidden = await Conversation.create({ customerId: customers[1].id, isHiddenFromStaff: true, status: 'archived' });
    await callbacks[5].send_message({ conversationId: hidden.id, content: 'Forbidden fixture' }); assert.equal(sendCalls, callsBefore);
    console.log('Concurrency safety: 20 staff, live permission/version/expiry/tenant checks, definitive/unknown sends, ordered pagination and nonblocking shared group lookup passed');
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => models.sequelize.close());
