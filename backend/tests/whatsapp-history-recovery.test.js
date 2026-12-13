'use strict';
const assert = require('node:assert/strict');
const { Sequelize } = require('sequelize');
const { planRecovery, applyRecovery, snapshotModels, recoveryTenant } = require('../services/whatsappHistoryRecovery');
const now = Math.floor(Date.now() / 1000);
const jid = '905550000001@c.us';
const bundle = { tenantId: null, from: now - 120000, until: now - 3600, chats: [{ id: jid, name: 'Synthetic contact', complete: true,
    rows: [{ id: 'synthetic-wa-1', chatId: jid, timestamp: now - 7200, fromMe: false, type: 'chat', body: 'Recovered fixture' }] }] };
async function main() {
    assert.equal(recoveryTenant(['--platform']), null);
    const tenant = '11111111-1111-4111-a111-111111111111';
    assert.equal(recoveryTenant(['--tenant=' + tenant]), tenant);
    for (const args of [[], ['--tenant='], ['--tenant=foreign'], ['--tenant=' + tenant, '--platform'], ['--tenant=' + tenant, '--tenant=' + tenant]]) assert.throws(() => recoveryTenant(args));
    const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    const factories = require('../models/Conversation');
    const models = { sequelize, Customer: require('../models/Customer')(sequelize), Conversation: factories.Conversation(sequelize), Message: factories.Message(sequelize) };
    try {
        await sequelize.sync({ force: true });
        const customer = await models.Customer.create({ phone: '905550000001', name: 'KEEP custom name' });
        const conv = await models.Conversation.create({ customerId: customer.id, status: 'closed', assignedTo: null, unreadCount: 7, metadata: { unchanged: true } });
        const old = await models.Message.create({ customerId: customer.id, conversationId: conv.id, whatsappId: 'existing-0001', direction: 'incoming', content: 'KEEP previous message' });
        const before = JSON.stringify(await snapshotModels(models));
        const history = structuredClone(bundle);
        history.chats[0].rows.push({ ...history.chats[0].rows[0], id: 'false_' + jid + '_existing-0001', body: 'Different later edit MUST NOT overwrite existing' });
        const plan = planRecovery(await snapshotModels(models), history, { tenantId: null });
        assert.equal(plan.messages.length, 1); assert.equal(plan.skipped, 1);
        assert.equal(JSON.stringify(await snapshotModels(models)), before, 'Preview is read-only');
        let updates = 0;
        for (const model of [models.Customer, models.Conversation, models.Message]) model.addHook('beforeUpdate', () => { updates++; throw Error('No update allowed'); });
        const result = await applyRecovery(models, history, { tenantId: null, writersStopped: true });
        assert.equal(result.inserted, 1); assert.equal(updates, 0);
        assert.equal((await old.reload()).content, 'KEEP previous message');
        assert.equal((await customer.reload()).name, 'KEEP custom name');
        assert.equal((await conv.reload()).unreadCount, 7); assert.equal(conv.status, 'closed');
        assert.equal((await applyRecovery(models, history, { tenantId: null, writersStopped: true })).inserted, 0, 'Reruns are idempotent');
        await assert.rejects(applyRecovery(models, history, { tenantId: null, writersStopped: false }));
        assert.throws(() => planRecovery(awaitless(), { ...bundle, tenantId: 'foreign' }, { tenantId: null }));
        const foreign = await models.Customer.create({ phone: '905550000099', name: 'Foreign', tenantId: '11111111-1111-4111-a111-111111111111' });
        const unmapped = structuredClone(bundle); unmapped.chats[0].id = '905550000099@c.us'; unmapped.chats[0].rows[0].chatId = unmapped.chats[0].id; unmapped.chats[0].rows[0].id = 'new-foreign-number';
        const isolated = planRecovery(await snapshotModels(models), unmapped, { tenantId: null });
        assert.notEqual(isolated.messages[0].customerId, foreign.id); assert.equal(isolated.conversations[0].isHiddenFromStaff, true);
        const missingMedia = structuredClone(unmapped); missingMedia.chats[0].rows[0].type = 'image'; missingMedia.chats[0].rows[0].hasMedia = true;
        const beforeCount = await models.Message.count();
        await assert.rejects(applyRecovery(models, missingMedia, { tenantId: null, writersStopped: true }));
        assert.equal(await models.Message.count(), beforeCount, 'Incomplete recovery is atomic');
        const incomplete = structuredClone(unmapped); incomplete.chats[0].complete = false;
        await assert.rejects(applyRecovery(models, incomplete, { tenantId: null, writersStopped: true }));
        const failed = structuredClone(unmapped);
        failed.chats[0].rows.push({ ...failed.chats[0].rows[0], id: 'force-failure-2' });
        await sequelize.query("CREATE TRIGGER synthetic_insert_failure BEFORE INSERT ON Messages WHEN NEW.whatsappId = 'force-failure-2' BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END");
        const customersBefore = await models.Customer.count();
        const conversationsBefore = await models.Conversation.count();
        await assert.rejects(applyRecovery(models, failed, { tenantId: null, writersStopped: true }));
        assert.equal(await models.Message.count(), beforeCount);
        assert.equal(await models.Customer.count(), customersBefore);
        assert.equal(await models.Conversation.count(), conversationsBefore);
        console.log('History recovery: read-only preview, historical bounds, insert-only/idempotent apply, tenant isolation, no previous row updates and fail-closed media/coverage passed.');
    } finally { await sequelize.close(); }
}
function awaitless() { return { customers: [], conversations: [], messages: [] }; }
main().catch(error => { console.error(error); process.exitCode = 1; });
