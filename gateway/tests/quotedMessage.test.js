'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { quotedSendOptions } = require('../src/quotedMessage');
const chatId = '120363000000000001@g.us';
function fixture(type = 'chat', fromMe = false) {
    const id = {
        id: 'STANZA123',
        remote: chatId,
        _serialized: `${fromMe}_${chatId}_STANZA123_905000000000@c.us`,
    };
    const message = { id, type };
    const client = {
        pupPage: {
            evaluate: async (_fn, value) => {
                assert.equal(value, id._serialized);
                return true;
            },
        },
        getChatById: async (recipient) => {
            assert.equal(recipient, chatId);
            return {
                fetchMessages: async (options) => {
                    assert.equal(options.limit, 500);
                    return [message];
                },
            };
        },
        getMessageById: async (value) => {
            assert.equal(value, id._serialized);
            return message;
        },
    };
    return { message, client };
}
for (const type of ['chat', 'image', 'ptt', 'audio', 'document', 'video']) {
    test(`legacy ${type} reply uses the exact serialized WhatsApp ID`, async () => {
        const { client, message } = fixture(type);
        assert.deepEqual(await quotedSendOptions(client, chatId, 'STANZA123'), {
            quotedMessageId: message.id._serialized,
            ignoreQuoteErrors: false,
        });
    });
}
test('serialized outgoing reply remains intact', async () => {
    const { client, message } = fixture('chat', true);
    assert.equal(
        (await quotedSendOptions(client, chatId, message.id._serialized)).quotedMessageId,
        message.id._serialized
    );
});
test('cross-chat serialized references are rejected before provider lookup', async () => {
    let touched = false;
    await assert.rejects(
        quotedSendOptions(
            {
                getMessageById: async () => {
                    touched = true;
                },
            },
            chatId,
            'false_other@g.us_STANZA123'
        ),
        { code: 'WA_REPLY_WRONG_CHAT' }
    );
    assert.equal(touched, false);
});
test('missing, revoked and mismatched legacy references cannot become plain messages', async () => {
    for (const message of [
        null,
        { ...fixture().message, type: 'revoked' },
        {
            ...fixture().message,
            id: { id: 'STANZA123', remote: 'other@g.us', _serialized: 'foreign' },
        },
    ]) {
        const client = {
            getChatById: async () => ({ fetchMessages: async () => (message ? [message] : []) }),
        };
        await assert.rejects(quotedSendOptions(client, chatId, 'STANZA123'), {
            code: 'WA_REPLY_NOT_FOUND',
        });
    }
});
test('an ordinary send does not query WhatsApp history', async () => {
    assert.deepEqual(await quotedSendOptions({}, chatId, null), {});
    await assert.rejects(quotedSendOptions({}, chatId, {}), { code: 'WA_REPLY_INVALID' });
});
test('provider refusing a quote fails before sending', async () => {
    const { client } = fixture();
    client.pupPage.evaluate = async () => false;
    await assert.rejects(quotedSendOptions(client, chatId, 'STANZA123'), {
        code: 'WA_REPLY_UNAVAILABLE',
    });
});
test('history lookup has a bounded failure instead of an unquoted fallback', async () => {
    const client = { getChatById: async () => new Promise(() => {}) };
    await assert.rejects(quotedSendOptions(client, chatId, 'STANZA123', 5), {
        code: 'WA_REPLY_LOOKUP_TIMEOUT',
    });
});
