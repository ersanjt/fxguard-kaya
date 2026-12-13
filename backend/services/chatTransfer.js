'use strict';
const jwt = require('jsonwebtoken');
const { Transaction, Op } = require('sequelize');
const m = require('../models');
const { getPermissions } = require('../lib/permissions');
const { sameTenant } = require('../lib/tenantContext');
const { canAccessConversationAsync } = require('../lib/conversationAccess');
const { parseFile, hash, MAX_ROWS, MAX_BYTES } = require('../lib/chatTransferFile');
const { isValidUUID } = require('../lib/validation');
let sqliteImportBusy = false;
function fail(code, status = 400) { throw Object.assign(new Error(code), { code, status }); }
async function authorize(req, action, transaction) {
    const user = await m.User.findByPk(req.userId, { transaction });
    const p = getPermissions(user);
    if (!user || user.isActive === false || !p.conversations || !p[action] || !p.view_customer_phone) fail('CHAT_TRANSFER_PERMISSION_REQUIRED', 403);
    if (!isValidUUID(req.params.id)) fail('CHAT_NOT_FOUND', 404);
    const conv = await m.Conversation.findByPk(req.params.id, { transaction });
    if (!conv || !sameTenant(user.tenantId, conv.tenantId) || !await canAccessConversationAsync(user, user.id, conv)) fail('CHAT_NOT_FOUND', 404);
    // Shared inbox visibility alone does not authorize an employee to transfer another employee's chat.
    if (!['owner', 'admin', 'manager', 'supervisor'].includes(user.role) && conv.assignedTo !== user.id) fail('CHAT_MUST_BE_ASSIGNED_TO_YOU', 403);
    return { user, conv };
}
function identity(conv, row) {
    const h = hash([conv.tenantId || null, conv.id, row.key]);
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-5' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32);
}
function similar(row) { return hash([Math.floor(Date.parse(row.timestamp) / 60000), String(row.content || '').replace(/\r\n?/g, '\n').trim()]); }
async function plan(conv, file, transaction) {
    const times = file.rows.map(r => Date.parse(r.timestamp));
    const rows = await m.Message.findAll({ where: { conversationId: conv.id, tenantId: conv.tenantId, timestamp: { [Op.between]: [new Date(Math.min(...times) - 60000), new Date(Math.max(...times) + 60000)] } }, attributes: ['id', 'content', 'timestamp', 'type'], limit: 10001, raw: true, transaction });
    if (rows.length > 10000) fail('CHAT_IMPORT_NARROW_DATE_RANGE');
    const ids = new Set(rows.map(r => r.id));
    const prior = new Set(rows.filter(r => r.type === 'text').map(similar));
    const candidates = file.rows.filter(r => !ids.has(identity(conv, r)) && !prior.has(similar(r)));
    return { candidates, existingOrSimilar: file.rows.length - candidates.length };
}
function secret() { if (!process.env.JWT_SECRET) fail('CHAT_TRANSFER_UNAVAILABLE', 503); return process.env.JWT_SECRET; }
async function preview(req) {
    const { user, conv } = await authorize(req, 'import_chat_history');
    const file = parseFile(req.body);
    const p = await plan(conv, file);
    const token = jwt.sign({ sub: user.id, tenant: user.tenantId || null, conversation: conv.id, digest: file.digest }, secret(), { algorithm: 'HS256', audience: 'chat-transfer-preview', expiresIn: '10m' });
    return { previewToken: token, total: file.rows.length, insertable: p.candidates.length, existingOrSimilar: p.existingOrSimilar, skippedSystemLines: file.skipped,
        sample: file.rows.slice(0, 5).map(({ timestamp, sender, content }) => ({ timestamp, sender, content: content.slice(0, 500) })) };
}
async function apply(req) {
    const { user, conv } = await authorize(req, 'import_chat_history');
    const file = parseFile(req.body);
    let token;
    try { token = jwt.verify(req.body.previewToken, secret(), { algorithms: ['HS256'], audience: 'chat-transfer-preview' }); } catch (_) { fail('CHAT_PREVIEW_EXPIRED', 409); }
    if (token.sub !== user.id || token.tenant !== (user.tenantId || null) || token.conversation !== conv.id || token.digest !== file.digest) fail('CHAT_PREVIEW_CHANGED', 409);
    const sqlite = m.sequelize.getDialect() === 'sqlite';
    if (sqlite && sqliteImportBusy) fail('CHAT_IMPORT_BUSY_RETRY_PREVIEW', 409);
    if (sqlite) sqliteImportBusy = true;
    try {
        return await m.sequelize.transaction(sqlite ? { type: Transaction.TYPES.IMMEDIATE } : {}, async transaction => {
            const fresh = await authorize(req, 'import_chat_history', transaction);
            if (!sqlite) await m.Conversation.findByPk(fresh.conv.id, { transaction, lock: transaction.LOCK.UPDATE });
            const p = await plan(fresh.conv, file, transaction);
            for (const row of p.candidates) {
                await m.Message.create({ id: identity(fresh.conv, row), tenantId: fresh.conv.tenantId, customerId: fresh.conv.customerId, conversationId: fresh.conv.id,
                    userId: null, whatsappId: null, direction: 'incoming', type: 'text', content: row.content, timestamp: new Date(row.timestamp), status: 'read', hasMedia: false, isAutoReply: false,
                    metadata: { importedChatHistory: true, unverifiedFileSource: true, importedBy: user.id, senderName: row.sender, chatTransferKey: row.key } }, { transaction, hooks: false });
            }
            await m.ActivityLog.create({ userId: user.id, action: 'chat_history_import', entityType: 'conversation', entityId: conv.id, summary: 'ورود اختیاری تاریخچه متنی', metadata: { inserted: p.candidates.length, existingOrSimilar: p.existingOrSimilar } }, { transaction });
            return { inserted: p.candidates.length, existingOrSimilar: p.existingOrSimilar };
        });
    } catch (e) {
        if (e.name === 'SequelizeUniqueConstraintError' || e.original?.code === 'SQLITE_BUSY') fail('CHAT_IMPORT_BUSY_RETRY_PREVIEW', 409);
        throw e;
    } finally { if (sqlite) sqliteImportBusy = false; }
}
async function exportChat(req) {
    const { user, conv } = await authorize(req, 'export_chat_history');
    const where = { conversationId: conv.id, tenantId: conv.tenantId };
    const from = req.query?.from, until = req.query?.until;
    if (from || until) {
        if (typeof from !== 'string' || typeof until !== 'string' || !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(until)) || Date.parse(from) >= Date.parse(until)) fail('INVALID_CHAT_DATE');
        where.timestamp = { [Op.between]: [new Date(from), new Date(until)] };
    }
    const rows = await m.Message.findAll({ where, order: [['timestamp', 'ASC'], ['id', 'ASC']], limit: MAX_ROWS + 1 });
    if (rows.length > MAX_ROWS) fail('CHAT_EXPORT_TOO_LARGE');
    const text = rows.filter(r => r.type === 'text' && !r.hasMedia && !r.metadata?.isGroupSystemEvent);
    await m.ActivityLog.create({ userId: user.id, action: 'chat_history_export', entityType: 'conversation', entityId: conv.id, summary: 'خروجی اختیاری تاریخچه متنی', metadata: { count: text.length } });
    const result = { format: 'crm-chat-text-v1', exportedAt: new Date().toISOString(), omittedMedia: rows.length - text.length,
        messages: text.map(r => ({ timestamp: new Date(r.timestamp).toISOString(), content: r.content || '', sender: r.metadata?.senderName || (r.direction === 'outgoing' ? 'کارمند' : '') })) };
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > MAX_BYTES) fail('CHAT_EXPORT_TOO_LARGE');
    return result;
}
module.exports = { preview, apply, exportChat, authorize };
