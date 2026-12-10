'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sanitizeOutboundMetadata } = require('../lib/messageActionPermissions');

(async () => {
    const source = fs.readFileSync(path.join(__dirname, '../lib/conversationOutbound.js'), 'utf8');
    const start = source.indexOf('async function deliverOutboundConversationMessage(');
    const end = source.indexOf("    if (conversation.status === 'archived'", start);
    let original = { id: 'original-a', whatsappId: 'STANZA_A', metadata: { waSerializedId: 'true_chat_STANZA_A', waNumberId: 'source-slot' } };
    const guard = vm.createContext({ Message: { findOne: async ({ where }) => {
        assert.equal(where.conversationId, 'conversation-a');
        return original;
    } } });
    vm.runInContext(source.slice(start, end) + 'return { replyReference, providerReplyTo, replyNumberId }; }', guard);
    const reference = await guard.deliverOutboundConversationMessage({}, { id: 'conversation-a', customer: {} }, { replyTo: 'STANZA_A' });
    assert.equal(reference.replyReference.messageId, 'original-a');
    assert.equal(reference.replyReference.whatsappId, 'STANZA_A');
    assert.equal(reference.providerReplyTo, 'true_chat_STANZA_A');
    assert.equal(reference.replyNumberId, 'source-slot');
    original = { ...original, metadata: { waRevokedForEveryone: { at: 'fixture' } } };
    assert.equal((await guard.deliverOutboundConversationMessage({}, { id: 'conversation-a', customer: {} }, { replyTo: 'STANZA_A' })).status, 400);
    const forged = sanitizeOutboundMetadata({ replyTo: { messageId: 'foreign-message', preview: 'secret' }, forwarded: true });
    assert.equal(forged.replyTo, undefined);
    assert.equal(forged.forwarded, true);

    const ui = fs.readFileSync(path.join(__dirname, '../public/js/dashboard/src/chunk-03.js'), 'utf8');
    const renderStart = ui.indexOf('        function renderQuotedReply(');
    const context = vm.createContext({ LANG: 'fa', escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') });
    vm.runInContext(ui.slice(renderStart, ui.indexOf('        function setReplyTo(', renderStart)), context);
    const reply = { conversationId: 'conversation-a', metadata: { replyTo: { messageId: 'original-a' } } };
    const quoted = { id: 'original-a', conversationId: 'conversation-a', content: '<img src=x onerror=alert(1)>' };
    const html = context.renderQuotedReply(reply, [quoted]);
    assert(html.includes('&lt;img') && !html.includes('<img'), 'Quoted text must be escaped');
    assert(!context.renderQuotedReply(reply, [{ ...quoted, conversationId: 'conversation-b', content: 'FOREIGN_SECRET' }]).includes('FOREIGN_SECRET'));
    assert(!context.renderQuotedReply(reply, [{ ...quoted, content: 'DELETED_SECRET', metadata: { waRevokedForEveryone: {} } }]).includes('DELETED_SECRET'));
    assert(context.renderQuotedReply(reply, []).includes('پیام مورد پاسخ'), 'Unloaded references use a safe label, without fetching old chats');
    assert.equal(context.renderQuotedReply({ metadata: {} }, []), '');
    console.log('Reply references: trusted same-chat IDs, no copied bodies, escaped previews and revoked/foreign redaction passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
