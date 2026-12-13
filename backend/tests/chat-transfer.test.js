'use strict';
process.env.NODE_ENV = 'test'; process.env.USE_SQLITE = 'true';
process.env.JWT_SECRET = 'synthetic-chat-transfer-preview-test-key-only';
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const m = require('../models');
const { runWithTenant } = require('../lib/tenantContext');
const { parseFile } = require('../lib/chatTransferFile');
const { getPermissions } = require('../lib/permissions');
const file = text => ({ format: 'txt', text, dateOrder: 'DMY', utcOffsetMinutes: 180 });
async function main() {
    const parsed = parseFile(file('12/12/2026, 15:00 - Messages are encrypted\n12/12/2026, 15:01 - Test: سلام ۱۲۳\ncontinued\n12/12/2026, 15:02 - Test: <script>unsafe()</script>'));
    assert.equal(parsed.skipped, 1); assert.equal(parsed.rows.length, 2);
    assert.equal(parsed.rows[0].content, 'سلام ۱۲۳\ncontinued'); assert.equal(parsed.rows[0].timestamp, '2026-12-12T12:01:00.000Z');
    assert.equal(parseFile(file('[12/12/26, 3:02:01 PM] Test: ok')).rows[0].timestamp, '2026-12-12T12:02:01.000Z');
    assert.equal(parseFile(file('۱۲/۱۲/۲۰۲۶, ۱۵:۰۱ - Test: ۱۲۳')).rows[0].content, '۱۲۳');
    for (const bad of [file('31/02/2026, 15:00 - Test: x'), file('unexpected header'), { ...file('12/12/26, 15:00 - Test: x'), utcOffsetMinutes: null }, { format: 'json', text: JSON.stringify({ format: 'crm-chat-text-v1', messages: [{ timestamp: '2026-02-30T00:00:00Z', content: 'x' }] }) }, { format: 'txt', text: 'x'.repeat(1048577) }]) assert.throws(() => parseFile(bad));
    await m.sequelize.sync({ force: true });
    const tenant = await m.Tenant.create({ slug: 'transfer-test', name: 'Synthetic', panelKey: 't_transfer' });
    const other = await m.Tenant.create({ slug: 'transfer-other', name: 'Other', panelKey: 't_transfer_other' });
    const ctx = { id: tenant.id, slug: tenant.slug, panelKey: tenant.panelKey, isPlatform: false };
    let owner, agent, manager, colleague, conv, otherConv, foreignConv, acting;
    await runWithTenant(ctx, async () => {
        owner = await m.User.create({ email: 'owner@transfer.test', password: 'synthetic', role: 'owner' });
        agent = await m.User.create({ email: 'agent@transfer.test', password: 'synthetic', role: 'agent', permissions: { view_customer_phone: true } });
        manager = await m.User.create({ email: 'manager@transfer.test', password: 'synthetic', role: 'manager' });
        colleague = await m.User.create({ email: 'colleague@transfer.test', password: 'synthetic', role: 'agent' });
        const customer = await m.Customer.create({ name: 'Synthetic chat', phone: '905000001111' });
        conv = await m.Conversation.create({ customerId: customer.id, assignedTo: agent.id, unreadCount: 7, lastMessagePreview: 'Keep unchanged' });
        otherConv = await m.Conversation.create({ customerId: customer.id, assignedTo: colleague.id });
        await m.Message.create({ conversationId: conv.id, customerId: customer.id, direction: 'incoming', content: 'Existing', timestamp: new Date('2026-12-12T12:00:00Z'), whatsappId: 'SYNTHETIC_PROVIDER_ID' });
    });
    await runWithTenant({ id: other.id, panelKey: other.panelKey, slug: other.slug }, async () => {
        const customer = await m.Customer.create({ name: 'Foreign', phone: '905000002222' }); foreignConv = await m.Conversation.create({ customerId: customer.id });
    });
    const app = express(); app.use(express.json({ limit: '2mb' }));
    app.use((req, _res, next) => runWithTenant(ctx, () => { req.userId = acting.id; req.user = acting; next(); }));
    app.use('/chats', require('../routes/chatTransfer'));
    app.use('/users', require('../routes/chatTransferPermissions'));
    app.use((e, _req, res, _next) => res.status(e.status || 500).json({ error: e.code || e.message }));
    const path = '/chats/' + conv.id + '/history-transfer';
    const payload = file('12/12/2026, 15:00 - Test: Existing\n12/12/2026, 15:01 - Test: New message');
    const caps = { export_chat_history: true, import_chat_history: true };
    assert.equal(getPermissions(owner).import_chat_history, false, 'optional even for owner');
    acting = manager; assert.equal((await request(app).put('/users/' + agent.id + '/chat-transfer-permissions').send(caps)).status, 403);
    acting = agent; assert.equal((await request(app).post(path + '/preview').send(payload)).status, 403);
    acting = owner; assert.equal((await request(app).put('/users/' + agent.id + '/chat-transfer-permissions').send(caps)).status, 200);
    acting = agent;
    assert.equal((await request(app).post('/chats/' + otherConv.id + '/history-transfer/preview').send(payload)).status, 403, 'shared inbox is not an assigned chat');
    assert.equal((await request(app).post('/chats/' + foreignConv.id + '/history-transfer/preview').send(payload)).status, 404);
    const beforeCount = await m.Message.count({ skipTenantScope: true });
    const preview = await request(app).post(path + '/preview').send(payload); assert.equal(preview.status, 200); assert.equal(preview.body.insertable, 1); assert.equal(preview.body.existingOrSimilar, 1);
    assert.equal(await m.Message.count({ skipTenantScope: true }), beforeCount, 'preview has no writes');
    const tampered = await request(app).post(path + '/import').send({ ...payload, text: payload.text + ' changed', previewToken: preview.body.previewToken }); assert.equal(tampered.status, 409);
    const beforeConv = (await m.Conversation.findByPk(conv.id, { skipTenantScope: true })).toJSON();
    const beforeUser = (await m.User.findByPk(agent.id, { skipTenantScope: true })).toJSON();
    const old = (await m.Message.findOne({ where: { whatsappId: 'SYNTHETIC_PROVIDER_ID' }, skipTenantScope: true })).toJSON();
    const applied = await request(app).post(path + '/import').send({ ...payload, previewToken: preview.body.previewToken }); assert.equal(applied.status, 200); assert.equal(applied.body.inserted, 1);
    // Use service directly below to keep the public rate limiter active and unchanged.
    const service = require('../services/chatTransfer');
    await runWithTenant(ctx, async () => {
        const req = body => ({ userId: agent.id, params: { id: conv.id }, body });
        assert.equal((await service.apply(req({ ...payload, previewToken: preview.body.previewToken }))).inserted, 0, 'retry is idempotent');
        const overlapping = file('12/12/2026, 15:01 - Different label: New message\n12/12/2026, 15:02 - Test: Another message');
        const p = await service.preview(req(overlapping)); assert.equal(p.insertable, 1); assert.equal(p.existingOrSimilar, 1);
        const realCreate = m.Message.create;
        m.Message.create = async () => { throw new Error('SYNTHETIC_INSERT_FAILURE'); };
        try { await assert.rejects(service.apply(req({ ...overlapping, previewToken: p.previewToken })), /SYNTHETIC_INSERT_FAILURE/); }
        finally { m.Message.create = realCreate; }
        assert.equal(await m.Message.count({ where: { content: 'Another message' } }), 0, 'failed import is rolled back');
        // Two independent transactions compete for one deterministic provider-free archive identity.
        const concurrent = await Promise.allSettled([service.apply(req({ ...overlapping, previewToken: p.previewToken })), service.apply(req({ ...overlapping, previewToken: p.previewToken }))]);
        assert.ok(concurrent.some(r => r.status === 'fulfilled'));
        assert.equal(await m.Message.count({ where: { content: 'Another message' } }), 1);
        assert.equal((await service.preview(req(overlapping))).insertable, 0);
        const exportData = await service.exportChat(req({})); assert.equal(exportData.format, 'crm-chat-text-v1'); assert.equal(JSON.stringify(exportData).includes('SYNTHETIC_PROVIDER_ID'), false);
        const ranged = await service.exportChat({ ...req({}), query: { from: '2026-12-12T12:01:00Z', until: '2026-12-12T12:01:59Z' } }); assert.equal(ranged.messages.length, 1);
        await assert.rejects(service.exportChat({ ...req({}), query: { from: 'bad-date', until: 'bad-date' } }), e => e.code === 'INVALID_CHAT_DATE');
        const roundTrip = { format: 'json', text: JSON.stringify(exportData) }; assert.equal((await service.preview(req(roundTrip))).insertable, 0);
        const expired = jwt.sign({ sub: agent.id }, process.env.JWT_SECRET, { audience: 'chat-transfer-preview', expiresIn: -1 }); await assert.rejects(service.apply(req({ ...payload, previewToken: expired })), e => e.code === 'CHAT_PREVIEW_EXPIRED');
        await agent.update({ permissions: { ...agent.permissions, import_chat_history: false } });
        await assert.rejects(service.apply(req({ ...overlapping, previewToken: p.previewToken })), e => e.status === 403, 'fresh permissions revoke outstanding previews');
        await agent.update({ permissions: beforeUser.permissions });
    });
    assert.deepEqual((await m.Conversation.findByPk(conv.id, { skipTenantScope: true })).toJSON(), beforeConv, 'no assignment, preview, unread or timestamp mutation');
    const userAfter = (await m.User.findByPk(agent.id, { skipTenantScope: true })).toJSON(); delete userAfter.updatedAt; delete beforeUser.updatedAt; assert.deepEqual(userAfter, beforeUser);
    assert.deepEqual((await m.Message.findByPk(old.id, { skipTenantScope: true })).toJSON(), old, 'existing messages unchanged');
    const imported = await m.Message.findOne({ where: { content: 'New message' }, skipTenantScope: true }); assert.equal(imported.whatsappId, null); assert.equal(imported.metadata.unverifiedFileSource, true); assert.equal(imported.hasMedia, false);
    console.log('✓ Chat transfer: strict parsing, permissions, tenant/assignment boundaries, preview binding, idempotency, overlapping files, revocation, roundtrip and preservation');
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => m.sequelize.close());
