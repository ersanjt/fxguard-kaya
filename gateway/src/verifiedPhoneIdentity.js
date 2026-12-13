'use strict';

function verifiedPhonePair(rows, chatId, ownPhones = []) {
    if (!/^\d{8,20}@lid$/.test(chatId || '')) return null;
    const own = new Set(
        ownPhones.map((v) =>
            String(v || '')
                .replace(/@(c\.us|s\.whatsapp\.net)$/, '')
                .replace(/^\+/, '')
        )
    );
    const phones = new Set();
    for (const row of Array.isArray(rows) ? rows : []) {
        if (row?.lid !== chatId || !/^[1-9]\d{7,14}@(c\.us|s\.whatsapp\.net)$/.test(row?.pn || ''))
            continue;
        const phone = row.pn.split('@')[0];
        if (phone === chatId.split('@')[0] || own.has(phone)) return null;
        phones.add(phone);
    }
    return phones.size === 1 ? [...phones][0] : null;
}

function registerVerifiedPhoneIdentity(
    app,
    { getClient, isReady, beginOperation = () => {}, endOperation = () => {} }
) {
    const cache = new Map();
    let previousClient;
    let previousOwn;
    app.get('/api/contacts/verified-phone', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const chatId = String(req.query.chatId || '');
        if (!/^\d{8,20}@lid$/.test(chatId))
            return res.status(400).json({ code: 'INVALID_IDENTITY_TARGET' });
        const client = getClient();
        if (!isReady() || typeof client?.getContactLidAndPhone !== 'function')
            return res.status(503).json({ code: 'IDENTITY_UNAVAILABLE' });
        const ownPhones = [client.info?.wid?._serialized, client.info?.me?._serialized];
        const own = ownPhones.join(',');
        if (client !== previousClient || own !== previousOwn) {
            cache.clear();
            previousClient = client;
            previousOwn = own;
        }
        let entry = cache.get(chatId);
        if (!entry || entry.expires <= Date.now()) {
            if (cache.size >= 500) cache.delete(cache.keys().next().value);
            entry = { expires: Infinity, promise: null };
            entry.promise = (async () => {
                let timer;
                beginOperation();
                try {
                    const rows = await Promise.race([
                        client.getContactLidAndPhone([chatId]),
                        new Promise((_, reject) => {
                            timer = setTimeout(() => reject(new Error('IDENTITY_TIMEOUT')), 2200);
                        }),
                    ]);
                    return verifiedPhonePair(rows, chatId, ownPhones);
                } catch (_) {
                    return null;
                } finally {
                    clearTimeout(timer);
                    endOperation();
                }
            })();
            cache.set(chatId, entry);
            entry.promise.then((phone) => {
                entry.expires = Date.now() + (phone ? 300000 : 30000);
            });
        }
        const phone = await entry.promise;
        return res.json({ chatId, phone, verified: !!phone });
    });
}

module.exports = { verifiedPhonePair, registerVerifiedPhoneIdentity };
