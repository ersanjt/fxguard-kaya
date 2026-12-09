'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../public/js/dashboard/src/chunk-03.js'), 'utf8');
function func(name) { const start = source.indexOf('        async function ' + name + '('); return source.slice(start, source.indexOf('\n        }', start) + 10); }
function fixture(file) {
    const input = { value: 'Fixture response' };
    const fileInput = { files: file ? [file] : [], value: file ? 'fixture-file' : '' };
    const reply = { whatsappId: 'ORIGINAL_STANZA', conversationId: 'conversation-a' };
    const calls = [];
    const context = vm.createContext({
        window: { _replyingTo: reply }, currentConvId: 'conversation-a', API: '', LANG: 'fa', Blob, FormData,
        document: { getElementById: id => id === 'msgInput' ? input : id === 'msgFileInput' ? fileInput : null },
        cancelReply() { context.window._replyingTo = null; }, clearFilePreview() {}, closeWaPickers() {}, updateWaComposerState() {},
        toast() {}, t: key => key, loadConversations() {}, loadMessages() {},
        fetch: async () => ({ ok: true, json: async () => ({ url: '/uploads/fixture-only.ogg', name: 'fixture-only.ogg' }) }),
        apiFetch: async (url, options) => { calls.push({ url, body: JSON.parse(options.body) }); return { ok: true, data: {} }; },
    });
    const start = source.indexOf('        function captureReplyContext()');
    vm.runInContext(source.slice(start, source.indexOf('        var _waPickerOpen', start)) + '\nvar _convSendInFlight=false;\n' + func('sendMsg') + func('sendVoiceMessage') + func('sendWaGifFromPicker'), context);
    return { context, reply, input, fileInput, calls };
}
(async () => {
    for (const kind of ['text', 'image', 'voice', 'gif']) {
        const f = fixture(kind === 'image' ? new Blob(['synthetic'], { type: 'image/png' }) : null);
        if (kind === 'voice') await f.context.sendVoiceMessage(new Blob([new Uint8Array(300)], { type: 'audio/ogg' }));
        else if (kind === 'gif') await f.context.sendWaGifFromPicker('https://example.invalid/fixture.gif');
        else await f.context.sendMsg();
        assert.equal(f.calls[0].body.replyTo, 'ORIGINAL_STANZA', kind);
        assert.equal(f.calls[0].url, '/api/conversations/conversation-a/send');
        assert.equal(f.context.window._replyingTo, null);
    }
    const failed = fixture();
    failed.context.apiFetch = async () => ({ ok: false, data: { error: 'Synthetic rejection' } });
    await failed.context.sendMsg();
    assert.equal(failed.input.value, 'Fixture response');
    assert.equal(failed.context.window._replyingTo, failed.reply, 'A failed send retains its reply and draft');

    const switched = fixture(new Blob(['synthetic'], { type: 'image/png' }));
    let finishUpload;
    switched.context.fetch = () => new Promise(resolve => { finishUpload = resolve; });
    const sending = switched.context.sendMsg();
    switched.context.currentConvId = 'conversation-b';
    const nextReply = { conversationId: 'conversation-b', whatsappId: 'NEW_QUOTE' };
    switched.context.window._replyingTo = nextReply;
    switched.input.value = 'New chat draft';
    finishUpload({ ok: true, json: async () => ({ url: '/uploads/fixture-only.png' }) });
    await sending;
    assert.equal(switched.calls[0].url, '/api/conversations/conversation-a/send');
    assert.equal(switched.calls[0].body.replyTo, 'ORIGINAL_STANZA');
    assert.equal(switched.input.value, 'New chat draft');
    assert.equal(switched.context.window._replyingTo, nextReply);
    console.log('Reply composer: text/image/voice/GIF, failure preservation and chat-switch race passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
