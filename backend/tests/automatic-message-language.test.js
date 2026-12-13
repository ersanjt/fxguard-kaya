'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { customerMessageLanguage, resolveLanguageCustomer, renderAutomaticMessage, languagePhone } = require('../lib/automaticMessageLanguage');
const cases = [
    ['+90 555 000 11 22', 'tr'], ['00905550001122', 'tr'], ['۹۰۵۵۵۰۰۰۱۱۲۲', 'tr'], ['905550001122@c.us', 'tr'],
    ['+989120001122', 'fa'], ['+971500001122', 'ar'], ['+966500001122', 'ar'], ['+9647700001122', 'ar'],
    ['+201000001122', 'ar'], ['+96550001122', 'ar'], ['+441234567890', 'en'], ['+9607001122', 'en'],
    ['905550001122@lid', null], ['lid@145170000000000', null], ['05550001122', null], ['invalid905550001122', null],
];
for (const [phone, language] of cases) assert.equal(customerMessageLanguage({ phone }), language, phone);
assert.equal(languagePhone('905550001122@lid'), '');
assert.equal(customerMessageLanguage({ phone: '+905550001122', customFields: { preferredLanguage: 'en-GB' } }), 'en');
assert.equal(customerMessageLanguage({ phone: '+905550001122', customFields: { preferredLanguage: '__proto__' } }), 'tr');
assert.equal(customerMessageLanguage({ phone: '120000000000000@g.us' }), 'fa');
assert.equal(customerMessageLanguage({ phone: '120000000000000@g.us', customFields: { preferredLanguage: 'tr' } }), 'tr');
const legacy = '{{name}} از دپارتمان {{deptName}} الان به شما وصل شده و پاسخ می‌دهد.';
const turkish = renderAutomaticMessage('employee', { phone: '+905550001122' }, null, legacy, { name: 'Test Agent', deptName: 'پشتیبانی' });
assert.equal(turkish, 'Destek departmanından Test Agent sizinle ilgileniyor.');
assert(!/[\u0600-\u06ff]/.test(turkish));
assert(renderAutomaticMessage('employee', { phone: '+971500001122' }, null, null, { name: 'Agent' }).includes('مساعدتك الآن'));
assert.equal(renderAutomaticMessage('employee', { phone: '+905550001122' }, null, JSON.stringify({ tr: 'Merhaba {{name}}' }), { name: '$& Tester' }), 'Merhaba $& Tester');
assert.equal(renderAutomaticMessage('employee', { phone: '+905550001122' }, null, 'Explicit custom {{name}}', { name: 'Agent' }), 'Explicit custom Agent');
assert(renderAutomaticMessage('employee', { phone: '+905550001122' }, null, JSON.stringify({ fa: 'Only Persian override' }), { name: 'Agent' }).includes('ilgileniyor'));

function serviceFixture(phone, cfg = {}, identityLookup) {
    const sends = [], messages = [], lookups = [];
    const customer = { id: 'synthetic-customer', phone, customFields: {} };
    const conversation = { id: 'synthetic-conversation', customerId: customer.id, assignedTo: 'synthetic-agent', metadata: {}, firstReplyAt: null,
        department: { id: 'synthetic-department', name: 'پشتیبانی' }, async update(values) { Object.assign(this, values); } };
    const models = {
        Customer: { findByPk: async id => id === customer.id ? customer : null },
        Conversation: { findByPk: async id => id === conversation.id ? conversation : null },
        Message: { create: async m => { messages.push(m); return m; }, findOne: async ({ where }) => messages.find(m => m.conversationId === where.conversationId && m.content === where.content) },
        WhatsappConfig: { findByPk: async key => { assert.equal(key, 'synthetic-tenant'); return { autoAssignmentMessagesEnabled: true, ...cfg }; } },
        User: { findByPk: async () => ({ name: 'Test Agent' }) }, Department: {},
    };
    const source = fs.readFileSync(path.join(__dirname, '../services/autoMessages.js'), 'utf8');
    const context = vm.createContext({ module: { exports: {} }, require(name) {
        if (name === '../models') return models;
        if (name === '../lib/automaticMessageLanguage') return require('../lib/automaticMessageLanguage');
        if (name === '../lib/gatewayClient') return { isCloudApiConfigured: () => false, sendWhatsAppMessage: async payload => { sends.push(payload); }, gatewayGet: async url => {
            lookups.push(url);
            assert(url.startsWith('/api/contacts/verified-phone?chatId='));
            if (!identityLookup) throw Error('Identity unavailable');
            return { data: await identityLookup(decodeURIComponent(url.split('chatId=')[1])) };
        } };
        if (name === '../lib/phoneUtils') return { getCustomerSendTarget: c => c.phone };
        if (name === '../lib/tenantContext') return { getPanelSettingsKey: () => 'synthetic-tenant' };
        if (name === '../lib/outgoingQueue') return { publishOutgoingMessage() { throw new Error('No real queue'); } };
        if (name === '../lib/outboundMessagePrefix') return { getUserWhatsAppSenderName: user => user && user.name };
        if (name === '../config/logger') return { error() {}, warn() {} };
        throw new Error('Unexpected dependency: ' + name);
    } });
    vm.runInContext(source, context);
    return { service: context.module.exports, sends, customer, conversation, messages, lookups };
}
(async () => {
    const lid = '989120001133@lid'; // Deliberately looks like an Iranian phone.
    const lidCustomer = { phone: '989120001133', customFields: { whatsappLid: lid } };
    const lidConversation = { metadata: { whatsappLid: lid, linkedGatewayNumber: '905550001122' } };
    assert.equal(customerMessageLanguage(lidCustomer, lidConversation), null);
    const beforeLid = JSON.stringify(lidCustomer);
    const verified = await resolveLanguageCustomer(lidCustomer, lidConversation, async chatId => ({ chatId, phone: '989350001122', verified: true }));
    assert.equal(customerMessageLanguage(verified, lidConversation), 'fa');
    assert.equal(JSON.stringify(lidCustomer), beforeLid, 'Verified resolution must not change stored identity');
    for (const bad of [
        { chatId: '111111111111111@lid', phone: '989350001122', verified: true },
        { chatId: lid, phone: '989350001122', verified: false },
        { chatId: lid, phone: '989120001133', verified: true },
        { chatId: lid, phone: '905550001122', verified: true },
        { chatId: lid, phone: '989350001122@lid', verified: true },
    ]) assert.equal(await resolveLanguageCustomer(lidCustomer, lidConversation, async () => bad), lidCustomer);
    const explicit = { phone: lid, customFields: { preferredLanguage: 'tr' } };
    assert.equal(await resolveLanguageCustomer(explicit, lidConversation, async () => { throw Error('Must not look up an explicit preference'); }), explicit);
    const conflicting = { ...lidConversation, metadata: { whatsappLid: '145170000000001@lid' } };
    assert.equal(await resolveLanguageCustomer({ phone: lid, customFields: { whatsappLid: lid } }, conflicting, async () => { throw Error('No ambiguous lookup'); }).then(c => customerMessageLanguage(c, conflicting)), null);
    assert.equal(customerMessageLanguage({ phone: lid, customFields: JSON.stringify({ preferredLanguage: 'fa-IR' }) }), 'fa');
    for (const [phone, expected] of [['+905550001122', 'ilgileniyor'], ['+971500001122', 'مساعدتك الآن'], ['+989120001122', 'پاسخ می‌دهد'], ['+441234567890', 'assisting you']]) {
        const f = serviceFixture(phone, { employeeIntroMessage: legacy });
        const before = JSON.stringify(f.customer);
        await f.service.maybeSendEmployeeIntro(f.conversation, 'synthetic-agent', { name: 'Test Agent' }, f.conversation.department);
        assert.equal(f.sends.length, 1); assert(f.sends[0].message.includes(expected)); assert.equal(f.sends[0].to, phone);
        await f.service.maybeSendEmployeeIntro(f.conversation, 'synthetic-agent', { name: 'Test Agent' }, f.conversation.department);
        assert.equal(f.sends.length, 1, 'Same assignment must not resend after localization'); assert.equal(JSON.stringify(f.customer), before);
        assert.equal(f.messages[0].content, f.sends[0].message);
    }
    const assigned = serviceFixture('+905550001122');
    await assigned.service.sendDeptAssignedMessage(assigned.conversation, assigned.conversation.department);
    await assigned.service.sendDeptAssignedMessage(assigned.conversation, assigned.conversation.department);
    assert.equal(assigned.sends.length, 1); assert(assigned.sends[0].message.includes('bağlandınız'));
    await assigned.service.sendConversationEndedMessage(assigned.conversation.id);
    await assigned.service.sendConversationEndedMessage(assigned.conversation.id);
    assert.equal(assigned.sends.length, 2); assert(assigned.sends[1].message.includes('sona erdi'));
    const disabled = serviceFixture('+905550001122', { autoAssignmentMessagesEnabled: false });
    await disabled.service.maybeSendEmployeeIntro(disabled.conversation, 'synthetic-agent', { name: 'Test Agent' }, disabled.conversation.department);
    assert.equal(disabled.sends.length, 0);
    const legacyHistory = serviceFixture('+905550001122');
    legacyHistory.messages.push({ conversationId: legacyHistory.conversation.id, direction: 'outgoing', isAutoReply: true, content: 'Test Agent از دپارتمان پشتیبانی الان به شما وصل شده و پاسخ می‌دهد.' });
    await legacyHistory.service.maybeSendEmployeeIntro(legacyHistory.conversation, 'synthetic-agent', { name: 'Test Agent' }, legacyHistory.conversation.department);
    assert.equal(legacyHistory.sends.length, 0, 'Changing the default language must not replay an existing legacy introduction');
    const resolved = serviceFixture('145170000000000@lid', {}, async chatId => ({ chatId, verified: true, phone: '989350001122' }));
    const preserved = JSON.stringify(resolved.customer);
    await resolved.service.sendDeptAssignedMessage(resolved.conversation, { id: 'sales', name: 'فروش کایا' });
    await resolved.service.maybeSendEmployeeIntro(resolved.conversation, 'synthetic-agent', { name: 'Agent' }, resolved.conversation.department);
    await resolved.service.sendConversationEndedMessage(resolved.conversation.id);
    assert.equal(resolved.sends.length, 3);
    assert(resolved.sends[0].message.startsWith('شما به دپارتمان فروش کایا'));
    assert(resolved.sends[1].message.includes('پاسخ می‌دهد'));
    assert(resolved.sends[2].message.includes('به پایان رسید'));
    assert(resolved.sends.every(v => v.to === '145170000000000@lid'), 'Localization must not change delivery identity');
    assert.equal(JSON.stringify(resolved.customer), preserved);
    const unresolved = serviceFixture('145170000000000@lid');
    const unchanged = JSON.stringify(unresolved.conversation);
    await unresolved.service.sendDeptAssignedMessage(unresolved.conversation, unresolved.conversation.department);
    await unresolved.service.maybeSendEmployeeIntro(unresolved.conversation, 'synthetic-agent', { name: 'Agent' }, unresolved.conversation.department);
    await unresolved.service.sendConversationEndedMessage(unresolved.conversation.id);
    assert.equal(unresolved.sends.length, 0, 'Unknown language must not silently become English');
    assert.equal(unresolved.messages.length, 0);
    assert.equal(JSON.stringify(unresolved.conversation), unchanged);
    const englishHistory = serviceFixture('145170000000000@lid', {}, async chatId => ({ chatId, verified: true, phone: '989350001122' }));
    const historicalMessage = { conversationId: englishHistory.conversation.id, direction: 'outgoing', isAutoReply: true, content: 'You are now connected to Support. We will assist you shortly.' };
    englishHistory.messages.push(historicalMessage);
    const originalMessage = JSON.stringify(historicalMessage);
    await englishHistory.service.sendDeptAssignedMessage(englishHistory.conversation, englishHistory.conversation.department);
    assert.equal(englishHistory.sends.length, 0, 'Existing English assignment must not be replayed after the fix');
    assert.equal(JSON.stringify(historicalMessage), originalMessage);
    console.log('Automatic message languages: prefixes, explicit preference, LID/group safety, templates, send integration and no duplicate assignments passed; transport mocked');
})().catch(error => { console.error(error); process.exitCode = 1; });
