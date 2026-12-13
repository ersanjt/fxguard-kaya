'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { isGroupSystemEvent } = require('../src/whatsappGroupEvents');
const backend = require('../../backend/lib/whatsappGroupEvents');
const source = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
const group = '120363000000001@g.us';
test('system types require group identity and never depend on the body', () => {
    for (const type of [
        'gp2',
        'group_notification',
        'notification',
        'notification_template',
        'groups_v4_invite',
    ]) {
        for (const payload of [
            { type, from: group },
            { type, chatId: group },
            { type, chat: { isGroup: true } },
            { type, id: { remote: { _serialized: group } } },
        ]) {
            assert.equal(isGroupSystemEvent(payload), true);
            assert.equal(backend.isGroupSystemEvent(payload), true);
        }
        assert.equal(isGroupSystemEvent({ type, from: '905550001122@c.us' }), false);
    }
    for (const type of ['chat', 'image', 'ptt', 'audio', 'document', 'video', 'sticker']) {
        assert.equal(
            isGroupSystemEvent({ type, from: group, body: 'فعالیت در گروه واتساپ' }),
            false
        );
    }
});
function extract(name) {
    const start = source.indexOf('async function ' + name + '(');
    return source.slice(start, source.indexOf('\n}', start) + 2);
}
test('backend defense acknowledges system events without any model, Redis, socket or outbound dependency', async () => {
    const text = fs.readFileSync(
        path.join(__dirname, '../../backend/services/incomingMessage.js'),
        'utf8'
    );
    const start = text.indexOf('async function processIncomingMessage(');
    const context = vm.createContext({ isNonChatGroupEvent: isGroupSystemEvent });
    vm.runInContext(text.slice(start, text.indexOf('\n}', start) + 2), context);
    const result = await context.processIncomingMessage(
        { type: 'gp2', from: group, body: 'event' },
        {}
    );
    assert.equal(result.skipped, 'group_system_event');
    assert.equal(result.ok, true);
});
test('store polling and delivery ignore system events before side effects', async () => {
    const context = vm.createContext({ isGroupSystemEvent });
    for (const name of ['ingestStoreInboundMessage', 'deliverIncomingMessage']) {
        vm.runInContext(extract(name), context);
        await context[name]({
            id: 'synthetic-event',
            type: 'gp2',
            from: group,
            chatId: group,
            media: { data: 'must-not-persist' },
        });
    }
    // No media, Redis, DB, queue, socket or transport dependencies are present.
});
test('native message events stop before contacts, media, dedupe, cache and sockets', async () => {
    const start = source.indexOf('    async function forwardWhatsAppEventToBackend(');
    const end = source.indexOf("\n    c.on('message'", start);
    const context = vm.createContext({
        isGroupSystemEvent,
        isWhatsAppGroupChat: () => true,
        timeoutReject: () => new Promise(() => {}),
    });
    vm.runInContext(source.slice(start, end), context);
    await context.forwardWhatsAppEventToBackend({
        type: 'gp2',
        from: group,
        id: { id: 'system' },
        getChat: async () => ({ isGroup: true }),
    });
});
test('group join discovers metadata without a fake message, preview, timestamp or unread event', async () => {
    let handler;
    const remembered = [];
    const warnings = [];
    const start = source.indexOf("    c.on('group_join'");
    const end = source.indexOf('\n    });', start) + 8;
    vm.runInNewContext(source.slice(start, end), {
        c: {
            on(name, fn) {
                assert.equal(name, 'group_join');
                handler = fn;
            },
        },
        rememberSeenChat: (...args) => remembered.push(args),
        logger: { warn: (...v) => warnings.push(v) },
        formatGatewayError: (e) => e.message,
    });
    await handler({
        getChat: async () => ({ id: { _serialized: group }, name: 'Synthetic group' }),
    });
    assert.deepEqual(remembered, [[group, 'Synthetic group', true, null, null]]);
    assert.equal(warnings.length, 0);
});
