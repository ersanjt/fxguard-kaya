'use strict';
/* global window */

// Internal, authenticated, read-only history export. No sends, read receipts,
// edits, revocations, membership changes or CRM writes are performed here.
function validateRange(query, now = Date.now()) {
    const from = Number(query.from);
    const until = Number(query.until);
    const chatId = String(query.chatId || '');
    if (
        !/^\d{5,24}(?:-\d{5,24})?@(c\.us|s\.whatsapp\.net|lid|g\.us)$/.test(chatId) ||
        !Number.isSafeInteger(from) ||
        !Number.isSafeInteger(until) ||
        from <= 0 ||
        until <= from ||
        until - from > 48 * 3600 ||
        until * 1000 > now - 20 * 60000
    ) {
        throw Object.assign(new Error('INVALID_HISTORICAL_RANGE'), { status: 400 });
    }
    return { chatId, from, until };
}

async function readHistoryPage(client, range) {
    // Keep every helper inside this callback: Puppeteer serializes it.
    return client.pupPage.evaluate(async ({ chatId, from, until }) => {
        const jid = (v) =>
            typeof v === 'string'
                ? v
                : v?._serialized || (v?.user && v?.server ? v.user + '@' + v.server : '');
        const models = (c) => c?.getModelsArray?.() || c?.models || [];
        let chats = window.Store?.Chat;
        if (!chats && typeof window.require === 'function') {
            const collections = window.require('WAWebCollections');
            chats = collections?.ChatCollection || collections?.Chat;
        }
        let chat = chats?.get?.(chatId) || models(chats).find((c) => jid(c.id) === chatId);
        if (!chat && window.WWebJS?.getChat)
            chat = await window.WWebJS.getChat(chatId, { getAsModel: false });
        if (!chat) throw new Error('HISTORY_CHAT_NOT_AVAILABLE');
        chatId = jid(chat.id) || chatId;
        const seen = new Map();
        function collect(items) {
            for (const m of items || []) {
                const id = m?.id?._serialized || m?.id?.id;
                if (id) seen.set(id, m);
            }
        }
        collect(models(chat.msgs));
        let exhausted = false;
        let loads = 0;
        const oldest = () => Math.min(...[...seen.values()].map((m) => Number(m.t) || Infinity));
        while (oldest() > from && loads < 4 && seen.size < 10000) {
            const loader = window.require?.('WAWebChatLoadMessages');
            if (!loader?.loadEarlierMsgs) throw new Error('HISTORY_LOADER_UNAVAILABLE');
            const earlier = await loader.loadEarlierMsgs({ chat });
            loads++;
            if (!Array.isArray(earlier) || !earlier.length) {
                exhausted = true;
                break;
            }
            const size = seen.size;
            collect(earlier);
            collect(models(chat.msgs));
            if (seen.size === size) break;
        }
        function key64(v) {
            if (typeof v === 'string') return v;
            if (v?._b64) return v._b64;
            if (v?.buffer) {
                const bytes = new Uint8Array(v.buffer, v.byteOffset || 0, v.byteLength || v.length);
                let text = '';
                for (const byte of bytes) text += String.fromCharCode(byte);
                return btoa(text);
            }
            return '';
        }
        const rows = [];
        for (const m of seen.values()) {
            const ts = Number(m.t);
            if (m.id?.fromMe || m.fromMe || !Number.isSafeInteger(ts) || ts < from || ts > until)
                continue;
            const type = String(m.type || 'chat');
            if (
                m.isStatusV3 ||
                m.broadcast ||
                [
                    'e2e_notification',
                    'protocol',
                    'ciphertext',
                    'notification_template',
                    'revoked',
                    'gp2',
                    'notification',
                ].includes(type)
            )
                continue;
            const media = ['image', 'video', 'ptt', 'audio', 'document', 'sticker'].includes(type);
            const md = m.mediaData || {};
            let body = String(m.body || m.caption || '');
            if (
                media &&
                (/^data:|^\/9j\/|^iVBORw0KGgo|^JVBERi0|^T2dnUw/.test(body) ||
                    (body.length >= 240 && /^[A-Za-z0-9+/]+=*$/.test(body)))
            )
                body = String(m.caption || '');
            rows.push({
                id: String(m.id?.id || ''),
                serializedId: String(m.id?._serialized || ''),
                chatId,
                timestamp: ts,
                fromMe: false,
                type,
                body,
                hasMedia: media,
                senderId: jid(m.author || m.id?.participant),
                senderName: String(m.notifyName || ''),
                quotedId: String(m.quotedStanzaID || ''),
                location:
                    type === 'location'
                        ? { latitude: m.lat, longitude: m.lng, description: m.loc }
                        : null,
                mediaMeta: media
                    ? {
                          type,
                          mediaKey: key64(m.mediaKey || md.mediaKey),
                          filehash: key64(m.filehash || md.filehash),
                          directPath: m.directPath || md.directPath || '',
                          url:
                              m.deprecatedMms3Url ||
                              md.deprecatedMms3Url ||
                              m.mediaUrl ||
                              md.mediaUrl ||
                              '',
                          mimetype: m.mimetype || md.mimetype || '',
                          filename: m.filename || md.filename || '',
                      }
                    : null,
            });
        }
        rows.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
        return {
            chatId,
            rows,
            complete: exhausted || oldest() <= from,
            exhausted,
            oldest: Number.isFinite(oldest()) ? oldest() : null,
            loads,
            scanned: seen.size,
        };
    }, range);
}

function registerHistoryRecovery(
    app,
    { getClient, isReady, beginOperation = () => {}, endOperation = () => {} }
) {
    let busy = false;
    app.get('/api/recovery/history', async (req, res) => {
        let range;
        try {
            range = validateRange(req.query);
        } catch (_) {
            return res.status(400).json({ code: 'INVALID_HISTORICAL_RANGE' });
        }
        if (!isReady() || !getClient()?.pupPage)
            return res.status(503).json({ code: 'WHATSAPP_NOT_READY' });
        if (busy) return res.status(409).json({ code: 'HISTORY_EXPORT_BUSY' });
        busy = true;
        try {
            beginOperation();
            const result = await readHistoryPage(getClient(), range);
            res.set('Cache-Control', 'no-store');
            return res.json(result);
        } catch (_) {
            return res.status(503).json({ code: 'HISTORY_EXPORT_UNAVAILABLE' });
        } finally {
            endOperation();
            busy = false;
        }
    });
}

module.exports = { validateRange, readHistoryPage, registerHistoryRecovery };
