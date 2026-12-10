/** Fail-closed WhatsApp edits/revokes with durable idempotent receipts.
 * Never calls Message.delete(): that method can silently fall back to delete-for-me.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
/* global window */
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const LIMITS = { edit: 15 * 60 * 1000, revoke: 48 * 60 * 60 * 1000 };
const digest = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const uuid = (value) =>
    typeof value === 'string' &&
    /^[\da-f]{8}-[\da-f]{4}-[1-5][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value);
function rejection(operationId, code) {
    return { operationId, state: 'rejected', code };
}
function createMessageActions({
    getClient,
    isReady,
    resolveChatId,
    receiptDir,
    timeoutMs = 10000,
    now = Date.now,
}) {
    const active = new Map();
    const fileFor = (id) => path.join(receiptDir, id + '.json');
    async function bounded(promise) {
        let timer;
        try {
            return await Promise.race([
                promise,
                new Promise((_, reject) => {
                    timer = setTimeout(() => reject(new Error('action_timeout')), 10000);
                }),
            ]);
        } finally {
            clearTimeout(timer);
        }
    }
    async function read(id) {
        try {
            return JSON.parse(await fs.readFile(fileFor(id), 'utf8'));
        } catch (e) {
            if (e.code === 'ENOENT') return null;
            throw e;
        }
    }
    async function persist(receipt, create = false) {
        await fs.mkdir(receiptDir, { recursive: true, mode: 0o700 });
        const file = fileFor(receipt.operationId);
        const target = create ? file : file + '.tmp';
        const handle = await fs.open(target, create ? 'wx' : 'w', 0o600);
        try {
            await handle.writeFile(JSON.stringify(receipt));
            await handle.sync();
        } finally {
            await handle.close();
        }
        if (!create) await fs.rename(target, file);
        // Windows cannot fsync a directory handle; Linux production must persist the rename.
        if (process.platform !== 'win32') {
            const dir = await fs.open(receiptDir, 'r');
            try {
                await dir.sync();
            } finally {
                await dir.close();
            }
        }
    }
    async function locate(receipt) {
        const client = getClient();
        let msg = receipt.serializedId ? await client.getMessageById(receipt.serializedId) : null;
        const matches = (message) =>
            !!message &&
            ((receipt.action === 'revoke' && matchesRevocation(message, receipt)) ||
                (message.id?.id === receipt.messageId &&
                    remoteId(message.id?.remote) === receipt.chatId &&
                    message.fromMe === true));
        if (!matches(msg)) {
            const chat = await client.getChatById(receipt.chatId);
            const messages = await chat.fetchMessages({ limit: 500 });
            msg = messages.find(matches);
        }
        return matches(msg) ? msg : null;
    }
    function remoteId(value) {
        return typeof value === 'string' ? value : value?._serialized;
    }
    function matchesRevocation(message, receipt) {
        if (message?.type !== 'revoked') return false;
        // Newer WhatsApp revocation events have their own stanza ID. The driver
        // exposes the original owned message key as protocolMessageKey.
        return [message.id, message.protocolMessageKey, message._data?.protocolMessageKey].some(
            (key) =>
                key?.id === receipt.messageId &&
                remoteId(key.remote) === receipt.chatId &&
                (key.fromMe === true || (key === message.id && message.fromMe === true))
        );
    }
    async function reconcile(receipt) {
        if (['confirmed', 'rejected'].includes(receipt.state) || !isReady()) return receipt;
        try {
            const msg = await locate(receipt);
            if (
                msg &&
                ((receipt.action === 'edit' && digest(msg.body || '') === receipt.newBodyHash) ||
                    (receipt.action === 'revoke' && matchesRevocation(msg, receipt)))
            ) {
                receipt = { ...receipt, state: 'confirmed' };
                await persist(receipt);
            }
        } catch (_) {
            /* retain unknown intent; never automatically repeat it */
        }
        return receipt;
    }
    async function perform(payload) {
        const { operationId, action, messageId, serializedId, expectedBodyHash, content } =
            payload || {};
        if (!uuid(operationId)) return rejection(operationId, 'INVALID_OPERATION');
        if (
            !Object.hasOwn(LIMITS, action) ||
            typeof messageId !== 'string' ||
            !/^[\w-]{5,200}$/.test(messageId) ||
            (expectedBodyHash != null &&
                (typeof expectedBodyHash !== 'string' ||
                    !/^[\da-f]{64}$/.test(expectedBodyHash))) ||
            (action === 'edit' && expectedBodyHash == null) ||
            (serializedId != null &&
                (typeof serializedId !== 'string' || serializedId.length > 512)) ||
            (action === 'edit' &&
                (typeof content !== 'string' || !content.trim() || content.length > 4096))
        )
            return rejection(operationId, 'INVALID_PAYLOAD');
        if (!isReady()) return rejection(operationId, 'WHATSAPP_NOT_READY');
        const chatId = await resolveChatId(payload.to);
        if (!chatId) return rejection(operationId, 'INVALID_CHAT');
        const fingerprint = digest(
            JSON.stringify([
                action,
                chatId,
                messageId,
                serializedId || null,
                expectedBodyHash,
                content || '',
            ])
        );
        const previous = await read(operationId);
        if (previous) {
            if (previous.fingerprint !== fingerprint)
                return rejection(operationId, 'IDEMPOTENCY_CONFLICT');
            return reconcile(previous);
        }
        const receipt = {
            operationId,
            action,
            chatId,
            messageId,
            serializedId,
            fingerprint,
            newBodyHash: action === 'edit' ? digest(content) : null,
            state: 'pending',
        };
        const msg = await locate(receipt);
        if (!msg) return rejection(operationId, 'MESSAGE_NOT_FOUND_OR_NOT_OWN');
        const age = now() - Number(msg.timestamp) * 1000;
        if (!Number.isFinite(age) || age < 0 || age >= LIMITS[action])
            return rejection(operationId, 'WINDOW_EXPIRED');
        if (msg.type === 'revoked' || (action === 'edit' && (msg.type !== 'chat' || msg.hasMedia)))
            return rejection(operationId, 'UNSUPPORTED_MESSAGE');
        if (expectedBodyHash != null && digest(msg.body || '') !== expectedBodyHash)
            return rejection(operationId, 'MESSAGE_CHANGED');
        await persist(receipt, true); // fsync before any external side effect
        const client = getClient();
        let onRevoke, timer;
        try {
            if (action === 'edit') {
                const edited = await bounded(msg.edit(content, { linkPreview: false }));
                receipt.state =
                    edited && edited.id?.id === messageId && edited.body === content
                        ? 'confirmed'
                        : 'rejected';
                if (receipt.state === 'rejected') receipt.code = 'WHATSAPP_REJECTED';
            } else {
                const confirmation = new Promise((resolve) => {
                    onRevoke = (after) => {
                        if (matchesRevocation(after, receipt)) resolve(true);
                    };
                    client.on('message_revoke_everyone', onRevoke);
                    timer = setTimeout(() => resolve(false), timeoutMs);
                });
                const dispatched = await bounded(
                    client.pupPage.evaluate(async (serialized) => {
                        const store = window.require('WAWebCollections');
                        const message =
                            store.Msg.get(serialized) ||
                            (await store.Msg.getMessagesById([serialized]))?.messages?.[0];
                        if (
                            !message ||
                            !message.id.fromMe ||
                            !window.require('WAWebMsgActionCapability').canSenderRevokeMsg(message)
                        )
                            return false;
                        const chat =
                            store.Chat.get(message.id.remote) ||
                            (await store.Chat.find(message.id.remote));
                        const { Cmd } = window.require('WAWebCmd');
                        if (
                            window.WWebJS.compareWwebVersions(
                                window.Debug.VERSION,
                                '>=',
                                '2.3000.0'
                            )
                        )
                            await Cmd.sendRevokeMsgs(
                                chat,
                                { list: [message], type: 'message' },
                                { clearMedia: false }
                            );
                        else
                            await Cmd.sendRevokeMsgs(chat, [message], {
                                clearMedia: false,
                                type: 'Sender',
                            });
                        return true;
                    }, msg.id._serialized)
                );
                receipt.state = !dispatched
                    ? 'rejected'
                    : (await confirmation)
                      ? 'confirmed'
                      : 'unknown';
                if (!dispatched) receipt.code = 'WHATSAPP_REJECTED';
            }
        } catch (_) {
            receipt.state = 'unknown';
        } finally {
            if (timer) clearTimeout(timer);
            if (onRevoke) client.removeListener('message_revoke_everyone', onRevoke);
        }
        await persist(receipt);
        return reconcile(receipt);
    }
    async function execute(payload) {
        const id = payload?.operationId;
        if (!uuid(id)) return rejection(id, 'INVALID_OPERATION');
        // Serialize all requests, including conflicting retries, within this process.
        if (active.has(id)) await active.get(id);
        const promise = perform(payload);
        active.set(id, promise);
        try {
            return await promise;
        } finally {
            if (active.get(id) === promise) active.delete(id);
        }
    }
    async function status(id) {
        if (!uuid(id)) return rejection(id, 'INVALID_OPERATION');
        if (active.has(id)) await active.get(id);
        const receipt = await read(id);
        return receipt
            ? reconcile(receipt)
            : { operationId: id, state: 'unknown', code: 'RECEIPT_NOT_FOUND' };
    }
    function publicResult(receipt) {
        return {
            operationId: receipt.operationId,
            state: receipt.state,
            code: receipt.code || null,
        };
    }
    return { execute, status, publicResult };
}
function registerMessageActions(app, options) {
    const actions = createMessageActions(options);
    app.post('/api/message-actions', async (req, res) => {
        try {
            res.json(actions.publicResult(await actions.execute(req.body)));
        } catch (_) {
            res.status(503).json({
                operationId: req.body?.operationId,
                state: 'unknown',
                code: 'ACTION_UNAVAILABLE',
            });
        }
    });
    app.get('/api/message-actions/:id', async (req, res) => {
        try {
            res.json(actions.publicResult(await actions.status(req.params.id)));
        } catch (_) {
            res.status(503).json({
                operationId: req.params.id,
                state: 'unknown',
                code: 'ACTION_UNAVAILABLE',
            });
        }
    });
}
module.exports = { createMessageActions, registerMessageActions, LIMITS };
