'use strict';
const { createHash } = require('node:crypto');
const { Transaction } = require('sequelize');

function providerId(value) {
    const text = String(value || '');
    return /^(?:true|false)_/.test(text) ? text.replace(/^(?:true|false)_[^_]+_/, '').split('_')[0] : text;
}
function uuid(namespace, value) {
    const h = createHash('sha256').update(namespace + ':' + value).digest('hex');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-5' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32);
}
function object(value) {
    if (typeof value === 'string') { try { return JSON.parse(value); } catch (_) { return {}; } }
    return value && typeof value === 'object' ? value : {};
}
function sameTenant(row, tenantId) { return (row.tenantId || null) === tenantId; }
function phone(value) { return String(value || '').replace(/@(c\.us|s\.whatsapp\.net)$/, '').replace(/^\+/, ''); }
function recoveryTenant(args) {
    const explicit = args.filter(a => a.startsWith('--tenant='));
    if (explicit.length === 1 && !args.includes('--platform') && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(explicit[0].slice(9))) return explicit[0].slice(9);
    if (!explicit.length && args.includes('--platform')) return null;
    throw new Error('EXPLICIT_TENANT_REQUIRED');
}

function validateBundle(bundle, tenantId, now) {
    if (tenantId !== null && !/^[a-f0-9-]{36}$/i.test(String(tenantId))) throw new Error('EXPLICIT_TENANT_REQUIRED');
    if (!Object.hasOwn(bundle, 'tenantId') || bundle.tenantId !== tenantId) throw new Error('TENANT_MISMATCH');
    if (!Number.isSafeInteger(bundle.from) || !Number.isSafeInteger(bundle.until) || bundle.from <= 0 || bundle.until <= bundle.from ||
        bundle.until - bundle.from > 172800 || bundle.until * 1000 > now - 1200000) throw new Error('INVALID_HISTORICAL_RANGE');
    if (!Array.isArray(bundle.chats) || bundle.chats.length > 2000) throw new Error('INVALID_HISTORY_BUNDLE');
}

// Produces insert-only actions. Existing objects are never mutated, even when
// history contains a newer edit, deletion, name, assignment or read status.
function planRecovery(snapshot, bundle, { tenantId, now = Date.now() }) {
    validateBundle(bundle, tenantId, now);
    const customers = snapshot.customers.filter(c => sameTenant(c, tenantId));
    const conversations = snapshot.conversations.filter(c => sameTenant(c, tenantId));
    const existing = new Set(snapshot.messages.filter(m => sameTenant(m, tenantId)).map(m => providerId(m.whatsappId)).filter(Boolean));
    const actions = { customers: [], conversations: [], messages: [], skipped: 0, blocked: [], incompleteChats: [] };
    const candidates = new Map();
    for (const chat of bundle.chats) {
        if (!/^\d{5,24}(?:-\d{5,24})?@(c\.us|s\.whatsapp\.net|lid|g\.us)$/.test(chat.id || '')) throw new Error('INVALID_CHAT_ID');
        if (!chat.complete) { actions.incompleteChats.push(chat.id); continue; }
        const isGroup = /@g\.us$/.test(chat.id);
        const isLid = /@lid$/.test(chat.id);
        if (!Array.isArray(chat.rows)) throw new Error('INVALID_HISTORY_ROWS');
        if (!chat.rows.length) continue;
        const verifiedPhone = /^[1-9]\d{7,14}$/.test(chat.phone || '') ? chat.phone : '';
        let matches = customers.filter(c => {
            const cf = object(c.customFields);
            if (c.phone === chat.id || cf.whatsappLid === chat.id) return true;
            if (isGroup) return !!cf.isGroup && String(c.phone) === chat.id.replace(/@g\.us$/, '');
            if (/@g\.us$|@lid$/.test(c.phone || '') || cf.isGroup) return false;
            return isLid ? !!verifiedPhone && phone(c.phone) === verifiedPhone : phone(c.phone) === phone(chat.id);
        });
        // A conversation's recorded LID is a stronger mapping than a name or
        // a guessed number; never guess a telephone number from LID digits.
        for (const conv of conversations) {
            if (object(conv.metadata).whatsappLid !== chat.id) continue;
            const c = customers.find(c => c.id === conv.customerId);
            if (c && !matches.some(m => m.id === c.id)) matches.push(c);
        }
        // A recorded full JID/LID is an exact identity anchor. A legacy number
        // without the JID suffix may also match, but must not override that
        // unique anchor. Conflicting recorded anchors still block recovery.
        const anchored = matches.filter(c => c.phone === chat.id || object(c.customFields).whatsappLid === chat.id ||
            conversations.some(v => v.customerId === c.id && object(v.metadata).whatsappLid === chat.id));
        if (anchored.length === 1) matches = anchored;
        if (matches.length > 1) { actions.blocked.push({ chatId: chat.id, reason: 'AMBIGUOUS_CUSTOMER' }); continue; }
        let customer = matches[0];
        let newCustomer = false;
        if (!customer) {
            newCustomer = true;
            customer = { id: uuid('wa-recovery-customer', String(tenantId) + ':' + chat.id), tenantId,
                phone: isGroup || isLid && !verifiedPhone ? chat.id : verifiedPhone || phone(chat.id),
                name: String(chat.name || verifiedPhone || chat.id).slice(0, 255), source: 'whatsapp',
                isRestrictedFromStaff: true, customFields: { isGroup, ...(isLid ? { whatsappLid: chat.id } : {}) } };
        }
        let choices = conversations.filter(c => c.customerId === customer.id);
        const active = choices.filter(c => !['closed', 'archived'].includes(c.status));
        if (active.length === 1) choices = active;
        if (choices.length > 1) { actions.blocked.push({ chatId: chat.id, reason: 'AMBIGUOUS_CONVERSATION' }); continue; }
        const newConversation = !choices.length;
        const conversation = choices[0] || { id: uuid('wa-recovery-conversation', String(tenantId) + ':' + chat.id), tenantId,
            customerId: customer.id, source: 'whatsapp', status: 'open', priority: 'normal', unreadCount: 0,
            isHiddenFromStaff: true, metadata: { isGroup, recoveredHistory: true, ...(isLid ? { whatsappLid: chat.id } : {}) } };
        const selected = [];
        for (const row of chat.rows || []) {
            const id = providerId(row.id);
            if (!/^[a-zA-Z0-9-]{6,128}$/.test(id) || row.chatId !== chat.id || row.fromMe !== false ||
                !Number.isSafeInteger(row.timestamp) || row.timestamp < bundle.from || row.timestamp > bundle.until) throw new Error('INVALID_HISTORY_ROW');
            if (existing.has(id)) { actions.skipped++; continue; }
            const signature = JSON.stringify({ ...row, mediaData: row.mediaData || null });
            if (candidates.has(id)) {
                if (candidates.get(id) !== signature) throw new Error('CONFLICTING_PROVIDER_ID');
                actions.skipped++; continue;
            }
            candidates.set(id, signature);
            if (row.hasMedia && (!row.mediaData || !/^\/uploads\/wa-recovery-[a-f0-9]{64}\.[a-z0-9]{1,5}$/.test(row.mediaData.url || ''))) {
                actions.blocked.push({ chatId: chat.id, id, reason: 'MEDIA_NOT_RECOVERED' }); continue;
            }
            const type = ({ chat: 'text', image: 'image', sticker: 'image', ptt: 'audio', audio: 'audio', video: 'video', document: 'document', location: 'location', vcard: 'contact', multi_vcard: 'contact' })[row.type];
            if (!type) { actions.blocked.push({ chatId: chat.id, id, reason: 'UNSUPPORTED_MESSAGE_TYPE' }); continue; }
            selected.push({ id: uuid('wa-recovery-message', String(tenantId) + ':' + id), tenantId, customerId: customer.id,
                conversationId: conversation.id, userId: null, whatsappId: id, direction: 'incoming', content: String(row.body || ''),
                type, hasMedia: !!row.hasMedia, mediaData: row.hasMedia ? { url: row.mediaData.url, filename: String(row.mediaData.filename || ''), mimetype: String(row.mediaData.mimetype || ''), size: row.mediaData.size, sha256: row.mediaData.sha256 } : null, status: 'delivered', isAutoReply: false,
                timestamp: new Date(row.timestamp * 1000), metadata: { recoveredHistory: true, recoveryRange: [bundle.from, bundle.until],
                    waChatId: chat.id, whatsappSerializedId: row.serializedId || null,
                    ...(isGroup ? { senderId: row.senderId || null, senderName: row.senderName || null } : {}),
                    ...(row.quotedId ? { recoveredQuotedStanzaId: row.quotedId } : {}), ...(row.location ? { location: row.location } : {}) } });
        }
        if (selected.length) {
            if (newCustomer) { actions.customers.push(customer); customers.push(customer); }
            if (newConversation) { actions.conversations.push(conversation); conversations.push(conversation); }
            actions.messages.push(...selected);
        }
    }
    return actions;
}

async function snapshotModels(models, transaction) {
    const options = { raw: true, skipTenantScope: true, transaction };
    const [customers, conversations, messages] = await Promise.all([
        models.Customer.findAll(options), models.Conversation.findAll(options),
        models.Message.findAll({ ...options, attributes: ['id', 'tenantId', 'whatsappId'] }),
    ]);
    return { customers, conversations, messages };
}

async function applyRecovery(models, bundle, { tenantId, writersStopped, now = Date.now() }) {
    if (writersStopped !== true || models.sequelize.getDialect() !== 'sqlite') throw new Error('EXCLUSIVE_SQLITE_MAINTENANCE_REQUIRED');
    return models.sequelize.transaction({ type: Transaction.TYPES.IMMEDIATE }, async transaction => {
        const plan = planRecovery(await snapshotModels(models, transaction), bundle, { tenantId, now });
        if (plan.blocked.length || plan.incompleteChats.length) throw new Error('RECOVERY_REQUIRES_COMPLETE_VERIFIED_EXPORT');
        const options = { transaction, hooks: false, skipTenantScope: true };
        for (const row of plan.customers) await models.Customer.create(row, options);
        for (const row of plan.conversations) await models.Conversation.create(row, options);
        for (const row of plan.messages) await models.Message.create(row, options);
        return { inserted: plan.messages.length, createdCustomers: plan.customers.length, createdConversations: plan.conversations.length, skipped: plan.skipped };
    });
}

module.exports = { providerId, planRecovery, applyRecovery, snapshotModels, recoveryTenant };
