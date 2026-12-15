'use strict';
process.env.NODE_ENV = 'test';
process.env.USE_SQLITE = 'true';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const models = require('../models');
const { Customer, Conversation, Message, User } = models;
const { runWithTenant } = require('../lib/tenantContext');
const { resolveIncomingCustomer } = require('../lib/incomingConversationIdentity');
assert.equal(models.sequelize.options.storage, ':memory:', 'Synthetic database only');
const lid = '200000000000001';
const phone = '15550001111';
const now = Date.now();
const tenantA = { id: randomUUID(), slug: 'fixture-a' };
const tenantB = { id: randomUUID(), slug: 'fixture-b' };

async function customer(tenant, number, fields = {}) {
    return runWithTenant(tenant, () =>
        Customer.create({
            name: 'Synthetic identity',
            phone: number,
            source: 'whatsapp',
            customFields: { whatsappLid: lid, ...fields },
        })
    );
}
async function conversation(tenant, c, age, fields = {}) {
    return runWithTenant(tenant, () =>
        Conversation.create({
            customerId: c.id,
            status: 'open',
            isHiddenFromStaff: false,
            lastMessageAt: new Date(now - age),
            metadata: { whatsappLid: lid, whatsappChatId: lid + '@lid' },
            ...fields,
        })
    );
}
async function snapshot() {
    const result = {};
    for (const table of [Customer, Conversation, Message, User]) {
        result[table.name] = await table.findAll({
            raw: true,
            skipTenantScope: true,
            order: [['id', 'ASC']],
        });
    }
    return result;
}
const choose = (tenant = tenantA, preferred = phone) =>
    runWithTenant(tenant, () => resolveIncomingCustomer(lid, preferred));

async function main() {
    await models.sequelize.sync({ force: true });
    const phoneCopy = await customer(tenantA, phone);
    const lidCopy = await customer(tenantA, lid);
    await conversation(tenantA, phoneCopy, 3600000);
    const live = await conversation(tenantA, lidCopy, 1000);
    let before = await snapshot();
    assert.equal(
        (await choose()).id,
        lidCopy.id,
        'Active LID conversation wins over an older canonical phone copy'
    );
    assert.deepEqual(
        await snapshot(),
        before,
        'Selection cannot rewrite contacts, assignments or history'
    );
    await live.update({ lastMessageAt: null });
    assert.equal((await choose()).id, phoneCopy.id, 'Null timestamps do not outrank real activity');
    await live.update({ lastMessageAt: new Date(now) });
    const staff = await conversation(tenantA, phoneCopy, 300000, {
        lastOutgoingMessageAt: new Date(now - 2000),
        lastOutgoingIsAutoReply: false,
    });
    assert.equal((await choose()).id, phoneCopy.id, 'A human staff reply anchors the identity');
    await staff.update({
        lastOutgoingIsAutoReply: true,
        lastOutgoingMessageAt: new Date(now + 1000),
    });
    assert.equal((await choose()).id, lidCopy.id, 'Automatic responses cannot steal routing');
    await staff.update({ lastOutgoingIsAutoReply: false, status: 'archived' });
    assert.equal(
        (await choose()).id,
        lidCopy.id,
        'Archived human replies do not take over an active conversation'
    );
    await staff.update({ status: 'open', isHiddenFromStaff: true });
    assert.equal(
        (await choose()).id,
        lidCopy.id,
        'Hidden conversations do not outrank the visible active chat'
    );
    await staff.update({ isHiddenFromStaff: false, status: 'closed' });
    assert.equal((await choose()).id, lidCopy.id, 'Closed conversations are excluded');
    // More than the old eight-row limit, with the true live alias inserted last.
    for (let i = 0; i < 12; i++) {
        const extra = await customer(tenantA, '15550002' + String(i).padStart(3, '0'));
        await conversation(tenantA, extra, 86400000 + i);
    }
    assert.equal((await choose()).id, lidCopy.id, 'All recorded aliases are considered');
    await Conversation.bulkCreate(
        Array.from({ length: 70 }, () => ({
            tenantId: tenantA.id,
            customerId: lidCopy.id,
            status: 'archived',
            metadata: { whatsappLid: lid },
            lastMessageAt: new Date(now + 10000),
        }))
    );
    assert.equal(
        (await choose()).id,
        lidCopy.id,
        'Many historical conversations do not truncate identity discovery'
    );
    const other = await customer(tenantB, lid);
    await conversation(tenantB, other, 0, {
        lastOutgoingMessageAt: new Date(now + 5000),
        lastOutgoingIsAutoReply: false,
    });
    assert.equal(
        (await choose()).id,
        lidCopy.id,
        'Newer activity in another tenant cannot capture a message'
    );
    assert.equal((await choose(tenantB)).id, other.id);
    assert.equal(
        await choose(null),
        null,
        'No tenant context cannot discover tenant-owned identities'
    );
    const metadataOnlyLid = '200000000000002';
    const metadataOnly = await customer(tenantA, '15550003333', { whatsappLid: 'unrelated' });
    await conversation(tenantA, metadataOnly, 0, {
        metadata: { whatsappChatId: metadataOnlyLid + '@lid' },
    });
    assert.equal(
        (await runWithTenant(tenantA, () => resolveIncomingCustomer(metadataOnlyLid))).id,
        metadataOnly.id
    );
    const group = await customer(tenantA, '200000000000003', {
        isGroup: true,
        whatsappLid: '200000000000003',
    });
    await conversation(tenantA, group, 0, {
        metadata: { isGroup: true, whatsappLid: '200000000000003' },
    });
    assert.equal(
        await runWithTenant(tenantA, () => resolveIncomingCustomer('200000000000003')),
        null
    );
    before = await snapshot();
    assert.equal(
        await runWithTenant(tenantA, () => resolveIncomingCustomer('200000000000001@g.us')),
        null
    );
    assert.equal(await runWithTenant(tenantA, () => resolveIncomingCustomer("1' OR 1=1")), null);
    await Promise.all(Array.from({ length: 15 }, () => choose()));
    assert.deepEqual(
        await snapshot(),
        before,
        'Parallel read-only selection preserves every existing row'
    );
    await models.sequelize.close();
    console.log(
        'Incoming identity: LID/phone aliases, human vs automatic activity, hidden/closed/archive, tenants, metadata, groups and read-only parallel selection passed'
    );
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
