'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
function load(relative, mocks) {
    const filename = path.join(__dirname, '..', relative);
    const realRequire = createRequire(filename);
    const context = { module: { exports: {} }, exports: {}, require: name => Object.hasOwn(mocks, name) ? mocks[name] : realRequire(name), __dirname: path.dirname(filename), process: { env: {} }, Buffer, console };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    return context.module.exports;
}
async function main() {
    const posts = [];
    const cfg = { cloudEnabled: true, cloudAccessToken: 'synthetic-fixture-only', cloudPhoneNumberId: 'fixture-number', gatewayEnabled: true, gatewayUrl: 'http://fixture.invalid', connectionMode: 'cloud_first' };
    const cloud = load('lib/whatsappCloudApi.js', {
        axios: { post: async (url, body) => { posts.push({ url, body }); return { data: { messages: [{ id: 'wamid.sent-fixture' }] } }; } },
        './whatsappConnectionLoader': { getWhatsappConnectionConfig: async () => cfg, isCloudApiConfigured: async () => true },
    });
    for (const media of [null, { url: 'https://example.invalid/image.png', mimetype: 'image/png' }, { url: 'https://example.invalid/voice.ogg', mimetype: 'audio/ogg', sendAsVoice: true }, { url: 'https://example.invalid/receipt.pdf', mimetype: 'application/pdf' }]) {
        await cloud.sendMessage({ to: '15550000000', message: 'Fixture reply', media, replyTo: 'wamid.original-fixture' }, cfg);
        assert.equal(posts.at(-1).body.context.message_id, 'wamid.original-fixture');
    }
    const sent = posts.length;
    await assert.rejects(cloud.sendMessage({ to: '15550000000', message: 'Fixture', replyTo: 'QR_STANZA' }, cfg));
    await assert.rejects(cloud.sendMessage({ to: '15550000000', message: 'Fixture', replyTo: 'wamid.original-fixture', templateName: 'fixture' }, cfg));
    assert.equal(posts.length, sent, 'Invalid reply transport must not send a plain/template message');

    let gatewayPosts = 0;
    let cloudPosts = 0;
    let rejectGateway = false;
    const transport = load('lib/gatewayClient.js', {
        axios: { post: async () => { gatewayPosts++; if (rejectGateway) throw new Error('Synthetic native failure'); return { data: { messageId: 'native-fixture' } }; } },
        './whatsappCloudApi': { sendMessage: async () => { cloudPosts++; throw new Error('provider fixture failure'); } },
        './whatsappConnectionLoader': { getWhatsappConnectionConfig: async () => cfg },
        './whatsappOutboundPolicy': { isMetaReengagementError: () => true, buildTemplatePayload: () => { throw new Error('Reply must never become a template'); } },
        './tenantContext': { getCurrentTenant: () => null },
        '../services/whatsappNumbers': {
            resolveOutboundNumberChain: async () => [{ number: { id: 'source-number' }, cfg }, { number: { id: 'other-number' }, cfg }],
            markNumberResult: async () => {},
        },
    });
    await transport.sendWhatsAppMessageWithConfig({ to: '15550000000', message: 'Fixture', replyTo: 'QR_STANZA' }, cfg);
    assert.equal(gatewayPosts, 1); assert.equal(cloudPosts, 0);
    await assert.rejects(transport.sendWhatsAppMessageWithConfig({ to: '15550000000', message: 'Fixture', replyTo: 'wamid.original-fixture' }, cfg));
    assert.equal(gatewayPosts, 1, 'Cloud reply failures must not fall back to an unquoted QR send');
    assert.equal(cloudPosts, 1);
    rejectGateway = true;
    await assert.rejects(transport.sendWhatsAppMessage({ to: '15550000000', message: 'Fixture', replyTo: 'QR_STANZA' }, { replyNumberId: 'source-number' }));
    assert.equal(gatewayPosts, 2, 'A reply failure must not send through a different business number');
    await assert.rejects(transport.sendWhatsAppMessage({ to: '15550000000', message: 'Fixture', replyTo: 'QR_STANZA' }, { replyNumberId: 'removed-number' }));
    assert.equal(gatewayPosts, 2);

    let ambiguousPosts = 0, cloudTimeoutPosts = 0;
    const uncertain = load('lib/gatewayClient.js', {
        axios: { post: async () => { ambiguousPosts++; const e = new Error('send_timeout'); e.code = 'ECONNABORTED'; throw e; } },
        './whatsappCloudApi': { sendMessage: async () => { cloudTimeoutPosts++; const e = new Error('timeout'); e.code = 'ETIMEDOUT'; throw e; } },
        './whatsappConnectionLoader': { getWhatsappConnectionConfig: async () => cfg },
        './tenantContext': { getCurrentTenant: () => null },
        '../services/whatsappNumbers': {
            resolveOutboundNumberChain: async () => [{ number: { id: 'first' }, cfg: { ...cfg, connectionMode: 'gateway' } }, { number: { id: 'second' }, cfg }],
            markNumberResult: async () => {},
        },
    });
    await assert.rejects(uncertain.sendWhatsAppMessage({ to: '15550000000', message: 'Uncertain fixture' }));
    assert.equal(ambiguousPosts, 1, 'Timeout must never retry through another number');
    await assert.rejects(uncertain.sendWhatsAppMessageWithConfig({ to: '15550000000', message: 'Uncertain Cloud fixture' }, cfg));
    assert.equal(cloudTimeoutPosts, 1);
    assert.equal(ambiguousPosts, 1, 'Cloud timeout must not fall back to the QR provider');

    // Exercise the actual early validation before any intro/create/send branch can run.
    const outbound = fs.readFileSync(path.join(__dirname, '../lib/conversationOutbound.js'), 'utf8');
    const start = outbound.indexOf('async function deliverOutboundConversationMessage(');
    const end = outbound.indexOf("    if (conversation.status === 'archived'", start);
    let queried;
    const guard = vm.createContext({ Message: { findOne: async query => { queried = query.where; return null; } } });
    vm.runInContext(outbound.slice(start, end) + 'return { providerReplyTo }; }', guard);
    const rejected = await guard.deliverOutboundConversationMessage({}, { id: 'conversation-a', customer: {} }, { content: 'Fixture', replyTo: 'foreign-stanza' });
    assert.equal(rejected.status, 400);
    assert.equal(queried.conversationId, 'conversation-a');
    assert.equal(queried.whatsappId, 'foreign-stanza');
    console.log('WhatsApp replies: Cloud text/media context, provider binding, and same-conversation validation passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
