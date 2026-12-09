'use strict';
/* global window */

function replyError(code, message) {
    const error = new Error(message);
    error.code = code;
    error.statusCode = 400;
    return error;
}

/** Resolve legacy stanza IDs within the recipient chat; never silently drop a quote. */
async function resolveQuote(client, chatId, replyTo) {
    if (replyTo == null || replyTo === '') return {};
    if (typeof replyTo !== 'string' || replyTo.length > 512 || /\s/.test(replyTo)) {
        throw replyError('WA_REPLY_INVALID', 'شناسه پیام مورد پاسخ معتبر نیست.');
    }
    let message;
    const serialized = /^(?:true|false)_/.test(replyTo);
    if (serialized) {
        if (replyTo.split('_')[1] !== chatId) {
            throw replyError('WA_REPLY_WRONG_CHAT', 'پیام مورد پاسخ متعلق به این مکالمه نیست.');
        }
        message = await client.getMessageById(replyTo);
    } else {
        const chat = await client.getChatById(chatId);
        const recent = await chat.fetchMessages({ limit: 500 });
        message = recent.find((item) => item.id?.id === replyTo);
    }
    const remote = message?.id?.remote;
    const remoteId = typeof remote === 'string' ? remote : remote?._serialized;
    if (
        !message?.id?._serialized ||
        remoteId !== chatId ||
        (serialized ? message.id._serialized !== replyTo : message.id.id !== replyTo) ||
        ['revoked', 'ciphertext', 'protocol', 'notification_template'].includes(message.type)
    ) {
        throw replyError(
            'WA_REPLY_NOT_FOUND',
            'پیام اصلی برای ریپلای در همین چت واتساپ پیدا نشد؛ چیزی ارسال نشد.'
        );
    }
    // Match the pinned WhatsApp Web driver's capability check. Its send helper
    // can otherwise omit context when canReplyMsg is false, even in strict mode.
    const canReply = await client.pupPage.evaluate((serializedId) => {
        const original = window.require('WAWebCollections').Msg.get(serializedId);
        if (!original) return false;
        const reply = window.require('WAWebMsgReply');
        if (reply && typeof reply.canReplyMsg === 'function') {
            return !!reply.canReplyMsg(original.unsafe());
        }
        return typeof original.canReply === 'function' && !!original.canReply();
    }, message.id._serialized);
    if (!canReply) {
        throw replyError(
            'WA_REPLY_UNAVAILABLE',
            'واتساپ اجازه ریپلای به این پیام را نمی‌دهد؛ چیزی ارسال نشد.'
        );
    }
    return { quotedMessageId: message.id._serialized, ignoreQuoteErrors: false };
}

async function quotedSendOptions(client, chatId, replyTo, timeoutMs = 8000) {
    if (replyTo == null || replyTo === '') return {};
    let timer;
    try {
        return await Promise.race([
            resolveQuote(client, chatId, replyTo),
            new Promise((_, reject) => {
                timer = setTimeout(
                    () =>
                        reject(
                            replyError(
                                'WA_REPLY_LOOKUP_TIMEOUT',
                                'دریافت پیام اصلی طول کشید؛ ریپلای ارسال نشد.'
                            )
                        ),
                    timeoutMs
                );
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

module.exports = { quotedSendOptions };
