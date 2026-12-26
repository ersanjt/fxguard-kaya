/** Reviewed campaigns — all WhatsApp calls are mocked; never contacts a real gateway. */
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const { randomUUID } = require('crypto');
const { Op } = require('sequelize');
const makeId = () => randomUUID();
const staffId = makeId(), inactiveId = makeId(), duplicateId = makeId(), customerId = makeId(), otherStaff = makeId();
const staff = [
    { id: staffId, name: 'Staff A', phone: '+905551110001', isActive: true },
    { id: inactiveId, name: 'Inactive', phone: '+905551110002', isActive: false },
    { id: duplicateId, name: 'Duplicate', phone: '905551110001', isActive: true },
    { id: otherStaff, name: 'Staff B', phone: '+905551110003', isActive: true },
];
const customers = [{ id: customerId, name: 'Customer', phone: '+905551110004', status: 'active' }];
const sent = [];
let customerWrites = 0;
let sender = '905551110880';
let tenant = 'tenant-a';
let fail = false;
const fakeModel = rows => ({
    findAll: async ({ where }) => rows.filter(row => where.id ? where.id[Op.in].includes(row.id) : row.isActive === where.isActive),
});
function stub(path, exports) {
    require.cache[require.resolve(path)] = { id: require.resolve(path), filename: require.resolve(path), loaded: true, exports };
}
stub('../models', {
    User: fakeModel(staff), Customer: fakeModel(customers),
    Conversation: { findOne: async () => { customerWrites++; return { id: 'conv' }; } },
    Message: { create: async () => { customerWrites++; return { update: async () => {} }; } },
});
stub('../lib/customerAccess', { getAccessibleCustomerIds: async () => [customerId] });
stub('../lib/tenantContext', { getCurrentTenantId: () => tenant });
stub('../services/activityLog', { logActivity: async () => {} });
stub('../lib/gatewayClient', {
    getWhatsappConnectionConfig: async () => ({ gatewayUrl: 'http://mock.invalid', gatewayEnabled: true, cloudEnabled: false }),
    gatewayGet: async () => ({ data: { status: 'ready', whatsapp: true, number: sender } }),
    gatewayPost: async (path, payload) => {
        assert.equal(path, '/api/send-message');
        sent.push(payload);
        if (fail) throw new Error('mock transport failure');
        return { data: { success: true, messageId: 'mock-message' } };
    },
    sendWhatsAppMessageWithConfig: async () => { throw new Error('Unexpected cloud send'); },
});
const app = express();
app.use(express.json());
app.use((req, res, next) => {
    req.userId = req.get('x-user') || 'owner';
    req.user = { id: req.userId, role: req.get('x-role') || 'owner', permissions: { bulk_messaging: true } };
    req.canAccess = () => true;
    next();
});
app.use('/campaign', require('../routes/bulkCampaign'));
app.use((err, req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
const api = request(app);
const base = { audience: 'staff', recipientIds: [staffId, inactiveId, duplicateId, customerId], mode: 'gateway', message: 'Hello {name}', delaySec: 30, gatewayConsent: true };
const preview = (body = base) => api.post('/campaign/preview').send(body);
async function waitJob(id) {
    for (let i = 0; i < 40; i++) {
        const result = await api.get('/campaign/status/' + id);
        if (['done', 'stopped'].includes(result.body.status)) return result.body;
        await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('job did not finish');
}
async function main() {
    let r = await api.get('/campaign/config');
    assert.equal(r.status, 200); assert.equal(r.body.gatewayNumber, '•••• 0880');
    assert.equal(r.body.staff.length, 3); assert.equal(r.body.staff.some(row => row.id === inactiveId), false);
    assert.equal(r.body.cloudReady, false);
    r = await preview({ ...base, gatewayConsent: false }); assert.equal(r.status, 400);
    r = await preview({ ...base, delaySec: 5 }); assert.equal(r.status, 400);
    r = await api.post('/campaign/preview').set('x-role', 'agent').send(base); assert.equal(r.status, 403);
    r = await preview();
    assert.equal(r.status, 200); assert.equal(r.body.total, 1); assert.equal(r.body.skipped.total, 3);
    assert.equal(r.body.sample, 'Hello Staff A'); assert.equal(r.body.recipients[0].phone, '•••• 0001');
    assert.equal(sent.length, 0, 'preview cannot send');
    const token = r.body.token;
    r = await api.post('/campaign/send').set('x-user', 'other').send({ token }); assert.equal(r.status, 409);
    tenant = 'tenant-b';
    r = await api.post('/campaign/send').send({ token }); assert.equal(r.status, 409);
    tenant = 'tenant-a';
    sender = '905551110868';
    r = await api.post('/campaign/send').send({ token }); assert.equal(r.status, 409);
    assert.equal(sent.length, 0);
    sender = '905551110880';
    r = await api.post('/campaign/send').send({ token }); assert.equal(r.status, 202);
    const job = await waitJob(r.body.id);
    assert.equal(job.status, 'done'); assert.equal(job.sent, 1);
    assert.deepEqual(sent, [{ to: '905551110001', message: 'Hello Staff A' }]);
    assert.equal(customerWrites, 0, 'staff campaigns cannot create customer or conversation records');
    r = await api.post('/campaign/send').send({ token }); assert.equal(r.status, 409);
    r = await preview({ ...base, recipientIds: [staffId, otherStaff] });
    fail = true;
    r = await api.post('/campaign/send').send({ token: r.body.token });
    const stopped = await waitJob(r.body.id);
    assert.equal(stopped.status, 'stopped'); assert.equal(stopped.failed, 1); assert.equal(stopped.stopped, 1);
    assert.equal(sent.length, 2, 'does not retry on a failed transport');
    r = await preview({ ...base, audience: 'customers', recipientIds: [staffId, customerId] });
    assert.equal(r.body.total, 1); assert.equal(r.body.recipients[0].id, customerId);
    assert.equal(sent.length, 2);
    const restrictedPhone = await api.post('/campaign/preview').set('x-role', 'agent').send({
        ...base, audience: 'customers', recipientIds: [customerId], message: 'Phone: {phone}',
    });
    assert.equal(restrictedPhone.status, 403);
    const customerReview = await api.post('/campaign/preview').set('x-role', 'agent').send({
        ...base, audience: 'customers', recipientIds: [customerId], message: 'Hello {name}',
    });
    assert.equal(customerReview.status, 200);
    assert.equal(customerReview.body.recipients[0].phone, '');
    assert.equal(customerReview.body.sample, 'Hello Customer');
    fail = false;
    r = await preview({ ...base, recipientIds: [staffId, otherStaff] });
    staff[0].isActive = false;
    const changedReview = await api.post('/campaign/send').send({ token: r.body.token });
    assert.equal(changedReview.status, 409);
    staff[0].isActive = true;
    r = await preview({ ...base, recipientIds: [staffId, otherStaff] });
    r = await api.post('/campaign/send').send({ token: r.body.token });
    assert.equal(r.status, 202);
    const runningId = r.body.id;
    const inaccessible = await api.get('/campaign/status/' + runningId).set('x-user', 'other');
    assert.equal(inaccessible.status, 404);
    await api.post('/campaign/stop/' + runningId).send({});
    const cancelled = await waitJob(runningId);
    assert.equal(cancelled.status, 'stopped');
    assert(cancelled.sent <= 1);
    assert.equal(customerWrites, 0);
    console.log('Reviewed campaign tests passed (mock transport; no real sends)');
}
main().catch(err => { console.error(err); process.exitCode = 1; });
