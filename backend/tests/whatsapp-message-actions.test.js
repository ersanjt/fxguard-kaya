/** Real in-memory SQLite + mocked gateway, never contacts WhatsApp.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
process.env.NODE_ENV = 'test'; process.env.USE_SQLITE = 'true';
process.env.ENCRYPT_SECRET = 'test-message-audit-only-not-production';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const express = require('express');
const request = require('supertest');
const models = require('../models');
const gateway = require('../lib/gatewayClient');
const { runWithTenant } = require('../lib/tenantContext');
const permissions = require('../lib/permissions');
const { decrypt } = require('../lib/encrypt');
const service = require('../services/whatsappMessageActions');
async function main() {
    const sanitized = require('../lib/messageActionPermissions').sanitizeOutboundMetadata({
        forwardedFrom: 'QA', waMutation: { id: randomUUID(), state: 'confirmed' }, waRevokedForEveryone: true,
        waEditedAt: 'forged', waSerializedId: 'foreign-message', waNumberId: 'other-number', customerWaText: 'forged', waEditedBy: 'other-user' });
    assert.deepEqual(sanitized, { forwardedFrom: 'QA' }, 'A sender cannot forge provider identity or successful correction receipts');
    await models.sequelize.sync({ force: true });
    const alpha = await models.Tenant.create({ slug: 'actions-alpha', name: 'Alpha', panelKey: 't_actionsa' });
    const beta = await models.Tenant.create({ slug: 'actions-beta', name: 'Beta', panelKey: 't_actionsb' });
    const ctx = { id: alpha.id, slug: alpha.slug, panelKey: alpha.panelKey, isPlatform: false };
    let calls = 0, mode = 'confirmed', acting, owner, agent, manager, customer, conversation;
    gateway.getWhatsappConnectionConfig = async () => ({ gatewayEnabled: true, gatewayUrl: 'http://mock.invalid' });
    gateway.gatewayPost = async (_path, payload) => { calls++; return { data: { operationId: payload.operationId, state: mode } }; };
    gateway.gatewayGet = async path => ({ data: { operationId: path.split('/').pop(), state: mode } });
    await runWithTenant(ctx, async () => {
        owner = await models.User.create({ email: 'owner@alpha.test', password: 'not-used', role: 'owner' });
        agent = await models.User.create({ email: 'agent@alpha.test', password: 'not-used', role: 'agent' });
        manager = await models.User.create({ email: 'manager@alpha.test', password: 'not-used', role: 'manager' });
        customer = await models.Customer.create({ name: 'QA only', phone: '120363000001@g.us' });
        conversation = await models.Conversation.create({ customerId: customer.id, assignedTo: agent.id });
    });
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => runWithTenant(ctx, () => { req.userId = acting.id; req.user = acting; req.canManageUsers = () => true; next(); }));
    app.use('/users', require('../routes/messageActionPermissions'));
    app.use('/generic-users', require('../routes/users'));
    const grant = async (actor, target, values) => { acting = actor; return request(app).put('/users/' + target.id + '/message-actions').send(values); };
    const caps = { edit_whatsapp_messages: true, revoke_whatsapp_messages: true };
    assert.equal(permissions.getPermissions(owner).edit_whatsapp_messages, false, 'Owners also need explicit grants');
    assert.equal((await grant(manager, agent, caps)).status, 403);
    assert.equal((await grant(owner, agent, { ...caps, edit_whatsapp_messages: 'true' })).status, 400);
    assert.equal((await grant(owner, agent, caps)).status, 200);
    acting = manager;
    const escalated = await request(app).post('/generic-users').send({ name: 'Bad grant', email: 'bad@alpha.test', password: 'test-only', role: 'agent', permissions: caps });
    assert.equal(escalated.status, 403, 'Generic user API cannot bypass the administrator-only grants');
    const altered = await request(app).put('/generic-users/' + agent.id).send({ permissions: caps });
    assert.equal(altered.status, 403, 'Generic user update cannot bypass message grants');
    assert.equal((await grant(owner, owner, caps)).status, 200, 'Owner identity remains protected but explicit message grants are manageable');
    let foreign;
    await runWithTenant({ id: beta.id, slug: beta.slug, panelKey: beta.panelKey, isPlatform: false }, async () => {
        foreign = await models.User.create({ email: 'foreign@beta.test', password: 'not-used', role: 'owner' });
    });
    assert.equal((await grant(owner, foreign, caps)).status, 404);
    await runWithTenant(ctx, async () => {
        const fresh = async (overrides = {}) => models.Message.create({ conversationId: conversation.id, customerId: customer.id,
            userId: agent.id, direction: 'outgoing', content: 'Original', type: 'text', status: 'sent',
            whatsappId: 'QA_MESSAGE_123456', metadata: { sendSource: 'crm_panel', customerWaText: 'Agent: Original' }, ...overrides });
        const req = (msg, actor = agent, body = {}) => ({ userId: actor.id, params: { id: conversation.id, messageId: msg.id },
            body: { operationId: randomUUID(), expectedUpdatedAt: msg.updatedAt.toISOString(), content: 'Corrected', ...body } });
        let msg = await fresh();
        const edit = req(msg);
        const duplicate = await Promise.all([service.execute(edit, 'edit'), service.execute(edit, 'edit')]);
        assert.ok(duplicate.every(r => r.state === 'confirmed')); assert.equal(calls, 1);
        await msg.reload(); assert.equal(msg.content, 'Corrected'); assert.equal(msg.metadata.customerWaText, 'Agent: Corrected');
        const audit = await models.ActivityLog.findByPk(msg.metadata.waMutation.auditId);
        assert.equal(audit.metadata.originalContent, undefined);
        assert.equal(JSON.parse(decrypt(audit.metadata.privateSnapshot)).originalContent, 'Original');
        await assert.rejects(service.execute({ ...edit, body: { ...edit.body, content: 'Conflict' } }, 'edit'), e => e.code === 'IDEMPOTENCY_CONFLICT');
        msg = await fresh({ timestamp: new Date(Date.now() - 900001) });
        await assert.rejects(service.execute(req(msg), 'edit'), e => e.code === 'WINDOW_EXPIRED');
        msg = await fresh({ direction: 'incoming' });
        await assert.rejects(service.execute(req(msg), 'edit'), e => e.code === 'UNSUPPORTED_MESSAGE');
        msg = await fresh({ status: 'failed' });
        await assert.rejects(service.execute(req(msg), 'edit'), e => e.code === 'UNSUPPORTED_MESSAGE');
        msg = await fresh({ metadata: {} });
        await assert.rejects(service.execute(req(msg), 'edit'), e => e.code === 'UNSUPPORTED_MESSAGE');
        msg = await fresh({ type: 'audio', hasMedia: true, content: 'voice.ogg' });
        await assert.rejects(service.execute(req(msg), 'edit'), e => e.code === 'INVALID_TEXT');
        assert.equal((await service.execute(req(msg, agent, { confirmForEveryone: true }), 'revoke')).state, 'confirmed');
        msg = await fresh({ timestamp: new Date(Date.now() - 172800001) });
        await assert.rejects(service.execute(req(msg, agent, { confirmForEveryone: true }), 'revoke'), e => e.code === 'WINDOW_EXPIRED');
        msg = await fresh({ userId: owner.id });
        await assert.rejects(service.execute(req(msg), 'edit'), e => e.code === 'AUTHOR_REQUIRED');
        msg = await fresh();
        await assert.rejects(service.execute(req(msg, foreign), 'edit'), e => [403, 404].includes(e.status));
        await assert.rejects(service.execute(req(msg, agent, { expectedUpdatedAt: new Date(0).toISOString() }), 'edit'), e => e.code === 'STALE_MESSAGE');
        await assert.rejects(service.execute(req(msg), 'revoke'), e => e.code === 'CONFIRM_REQUIRED');
        mode = 'unknown';
        const pending = req(msg);
        assert.equal((await service.execute(pending, 'edit')).state, 'unknown');
        await msg.reload(); assert.equal(msg.content, 'Original');
        const beforeStatus = calls;
        await assert.rejects(service.execute(req(msg), 'revoke'), e => e.code === 'CONFIRM_REQUIRED');
        mode = 'confirmed';
        assert.equal((await service.status(pending, pending.body.operationId)).state, 'confirmed');
        assert.equal(calls, beforeStatus, 'Status reconciliation never sends a new mutation');
        const auditId = msg.metadata.waMutation.auditId;
        const forged = await fresh();
        await forged.update({ metadata: { ...forged.metadata, waMutation: { ...msg.metadata.waMutation, id: pending.body.operationId, auditId, state: 'unknown' } } });
        await assert.rejects(service.status(req(forged), pending.body.operationId), e => e.code === 'NOT_FOUND');
        msg = await fresh();
        const count = await models.Message.count();
        assert.equal((await service.execute(req(msg, owner, { confirmForEveryone: true }), 'revoke')).state, 'confirmed');
        await msg.reload(); assert.ok(msg.metadata.waRevokedForEveryone); assert.equal(msg.hasMedia, false);
        assert.equal(await models.Message.count(), count, 'Revocation preserves the message row');
    });
    assert.equal((await grant(owner, agent, { edit_whatsapp_messages: false, revoke_whatsapp_messages: false })).status, 200);
    await runWithTenant(ctx, async () => {
        const msg = await models.Message.create({ conversationId: conversation.id, customerId: customer.id, userId: agent.id,
            direction: 'outgoing', content: 'Original', status: 'sent', whatsappId: 'QA_MESSAGE_123456', metadata: { sendSource: 'crm_panel' } });
        await assert.rejects(service.execute({ userId: agent.id, params: { id: conversation.id, messageId: msg.id }, body: {} }, 'edit'), e => e.code === 'PERMISSION_REQUIRED');
    });
    console.log('Message actions passed: explicit grants/revocation, grant escalation prevention, tenants/authors, deadlines, confirmation, idempotency, encrypted audit, no hard delete, truthful unknown/reconciliation; no network calls');
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => models.sequelize.close());
