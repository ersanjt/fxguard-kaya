/** No WhatsApp connection: exercise actual revoke browser function against a fake Store.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createMessageActions } = require('../src/messageActions');
const hash = (value) => createHash('sha256').update(value).digest('hex');
async function fixture(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kaya-message-actions-'));
    t.after(async () => {
        assert.ok(dir.startsWith(path.join(os.tmpdir(), 'kaya-message-actions-')));
        await fs.rm(dir, { recursive: true, force: true });
    });
    const client = new EventEmitter();
    const state = {
        canRevoke: true,
        editCalls: 0,
        revokeCalls: 0,
        localDeletes: 0,
        ack: true,
        editAccepted: true,
    };
    const id = {
        id: 'QA_MESSAGE_123456',
        remote: '120363000001@g.us',
        fromMe: true,
        _serialized: 'true_120363000001@g.us_QA_MESSAGE_123456',
    };
    const message = {
        id,
        body: 'Original',
        fromMe: true,
        timestamp: Math.floor(Date.now() / 1000),
        type: 'chat',
        hasMedia: false,
        async edit(content) {
            state.editCalls++;
            if (!state.editAccepted) return null;
            this.body = content;
            return this;
        },
    };
    client.getMessageById = async () => message;
    client.getChatById = async () => ({ fetchMessages: async () => [message] });
    const store = { Msg: { get: () => message }, Chat: { get: () => ({}) } };
    const window = {
        require(name) {
            if (name === 'WAWebCollections') return store;
            if (name === 'WAWebMsgActionCapability')
                return { canSenderRevokeMsg: () => state.canRevoke };
            if (name === 'WAWebCmd')
                return {
                    Cmd: {
                        sendRevokeMsgs: async () => {
                            state.revokeCalls++;
                            if (state.ack) {
                                message.type = 'revoked';
                                client.emit('message_revoke_everyone', message);
                            }
                        },
                        sendDeleteMsgs: async () => {
                            state.localDeletes++;
                            throw new Error('Delete-for-me must never run');
                        },
                    },
                };
            throw new Error(name);
        },
        WWebJS: { compareWwebVersions: () => true },
        Debug: { VERSION: '2.3000.0' },
    };
    client.pupPage = {
        evaluate: (fn, id) => vm.runInNewContext('(' + fn.toString() + ')(id)', { window, id }),
    };
    const options = {
        getClient: () => client,
        isReady: () => true,
        resolveChatId: async (to) => to,
        receiptDir: dir,
        timeoutMs: 5,
    };
    const payload = {
        operationId: randomUUID(),
        action: 'edit',
        to: id.remote,
        messageId: id.id,
        serializedId: id._serialized,
        expectedBodyHash: hash('Original'),
        content: 'Corrected',
    };
    return { actions: createMessageActions(options), options, state, message, payload };
}
test('edit confirms actual returned text; concurrent retry/restart does not edit twice', async (t) => {
    const f = await fixture(t);
    const results = await Promise.all([f.actions.execute(f.payload), f.actions.execute(f.payload)]);
    assert.ok(results.every((r) => r.state === 'confirmed'));
    assert.equal(f.state.editCalls, 1);
    assert.equal((await createMessageActions(f.options).execute(f.payload)).state, 'confirmed');
    assert.equal(f.state.editCalls, 1);
    assert.equal(
        (await f.actions.execute({ ...f.payload, content: 'Other' })).code,
        'IDEMPOTENCY_CONFLICT'
    );
});
test('revoke confirms event and never calls local deletion; expired WA capability fails closed', async (t) => {
    const f = await fixture(t);
    const revoke = { ...f.payload, action: 'revoke', content: undefined };
    f.state.canRevoke = false;
    assert.equal((await f.actions.execute(revoke)).state, 'rejected');
    assert.equal(f.state.revokeCalls, 0);
    assert.equal(f.state.localDeletes, 0);
    f.state.canRevoke = true;
    assert.equal(
        (await f.actions.execute({ ...revoke, operationId: randomUUID() })).state,
        'confirmed'
    );
    assert.equal(f.state.revokeCalls, 1);
    assert.equal(f.state.localDeletes, 0);
});
test('missing acknowledgment stays unknown, survives restart, reconciles without another revoke', async (t) => {
    const f = await fixture(t);
    f.state.ack = false;
    const payload = { ...f.payload, action: 'revoke', content: undefined };
    assert.equal((await f.actions.execute(payload)).state, 'unknown');
    assert.equal((await createMessageActions(f.options).execute(payload)).state, 'unknown');
    assert.equal(f.state.revokeCalls, 1);
    f.message.type = 'revoked';
    assert.equal(
        (await createMessageActions(f.options).status(payload.operationId)).state,
        'confirmed'
    );
    assert.equal(f.state.revokeCalls, 1);
});
test('ownership, chat, body, time, media type and unsupported edit are checked before changing WA', async (t) => {
    const f = await fixture(t);
    f.message.fromMe = false;
    assert.equal((await f.actions.execute(f.payload)).state, 'rejected');
    f.message.fromMe = true;
    f.message.id.remote = 'other@g.us';
    assert.equal((await f.actions.execute(f.payload)).state, 'rejected');
    f.message.id.remote = '120363000001@g.us';
    f.message.body = 'Changed elsewhere';
    assert.equal((await f.actions.execute(f.payload)).code, 'MESSAGE_CHANGED');
    f.message.body = 'Original';
    f.message.timestamp -= 901;
    assert.equal((await f.actions.execute(f.payload)).code, 'WINDOW_EXPIRED');
    f.message.timestamp = Math.floor(Date.now() / 1000);
    f.message.hasMedia = true;
    assert.equal((await f.actions.execute(f.payload)).code, 'UNSUPPORTED_MESSAGE');
    assert.equal(f.state.editCalls, 0);
    f.message.hasMedia = false;
    f.state.editAccepted = false;
    assert.equal((await f.actions.execute(f.payload)).state, 'rejected');
    assert.equal(f.message.body, 'Original');
});
