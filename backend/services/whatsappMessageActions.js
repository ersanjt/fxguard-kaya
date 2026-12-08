/** Durable, tenant-scoped edit/revoke intent; local content changes only after WA confirmation.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
const crypto = require('crypto');
const models = require('../models');
const gateway = require('../lib/gatewayClient');
const { getPermissions } = require('../lib/permissions');
const { canGrant } = require('../lib/messageActionPermissions');
const { sameTenant } = require('../lib/tenantContext');
const { canAccessConversationAsync } = require('../lib/conversationAccess');
const { getCustomerSendTarget } = require('../lib/phoneUtils');
const { isValidUUID } = require('../lib/validation');
const LIMITS = { edit: 15 * 60 * 1000, revoke: 48 * 60 * 60 * 1000 };
const { encrypt, decrypt } = require('../lib/encrypt');
const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const locks = new Map();
async function withMessageLock(req, fn) {
    const key = req.params.messageId;
    const prior = locks.get(key) || Promise.resolve();
    const current = prior.catch(() => {}).then(fn);
    locks.set(key, current);
    try { return await current; } finally { if (locks.get(key) === current) locks.delete(key); }
}
function fail(status, code, message) { const e = new Error(message); e.status = status; e.code = code; throw e; }
async function context(req) {
    const { User, Conversation, Message, Customer } = models;
    const actor = await User.findByPk(req.userId);
    if (!actor || !actor.isActive || !getPermissions(actor).conversations) fail(403, 'FORBIDDEN', 'دسترسی به مکالمات ندارید');
    const conv = await Conversation.findByPk(req.params.id, { include: [{ model: Customer, as: 'customer' }] });
    if (!conv || !sameTenant(conv.tenantId, actor.tenantId)) fail(404, 'NOT_FOUND', 'مکالمه یافت نشد');
    if (!await canAccessConversationAsync(actor, actor.id, conv)) fail(403, 'FORBIDDEN', 'دسترسی به این مکالمه ندارید');
    const msg = await Message.findOne({ where: { id: req.params.messageId, conversationId: conv.id } });
    if (!msg || !sameTenant(msg.tenantId, conv.tenantId)) fail(404, 'NOT_FOUND', 'پیام یافت نشد');
    return { actor, conv, msg };
}
async function connection(numberId) {
    const base = await gateway.getWhatsappConnectionConfig();
    let cfg = base;
    if (numberId) {
        const row = await models.WhatsappNumber.findByPk(numberId);
        if (!row) fail(409, 'CONNECTION_UNAVAILABLE', 'شمارهٔ اصلی این پیام در دسترس نیست');
        cfg = await require('./whatsappNumbers').buildEffectiveConfigForNumber(row, base);
    }
    if (!cfg.gatewayEnabled || !cfg.gatewayUrl) fail(409, 'UNSUPPORTED_TRANSPORT', 'این قابلیت فقط برای اتصال QR واتساپ فعال است');
    return cfg;
}
async function finalize(ctx, operation, result) {
    if (!result || result.operationId !== operation.id || !['confirmed', 'rejected', 'unknown', 'pending'].includes(result.state))
        result = { state: 'unknown' };
    const state = result.state === 'confirmed' ? 'confirmed' : result.state === 'rejected' ? 'rejected' : 'unknown';
    await models.sequelize.transaction(async transaction => {
        const msg = await models.Message.findByPk(ctx.msg.id, { transaction });
        if (!msg || msg.metadata?.waMutation?.id !== operation.id) fail(409, 'OPERATION_CHANGED', 'وضعیت عملیات تغییر کرده است');
        if (msg.metadata.waMutation.state === 'confirmed') return;
        const audit = await models.ActivityLog.findByPk(operation.auditId, { transaction });
        if (!audit || audit.entityType !== 'message' || audit.entityId !== msg.id ||
            audit.userId !== operation.actorId || audit.metadata?.operationId !== operation.id ||
            !sameTenant(audit.tenantId, msg.tenantId)) fail(503, 'AUDIT_UNAVAILABLE', 'سوابق عملیات در دسترس نیست');
        const snapshot = JSON.parse(decrypt(audit.metadata.privateSnapshot) || 'null');
        if (!snapshot) fail(503, 'AUDIT_UNAVAILABLE', 'سوابق امن عملیات در دسترس نیست');
        const meta = { ...(msg.metadata || {}), waMutation: { ...operation, state } };
        const updates = { metadata: meta };
        if (state === 'confirmed') {
            if (operation.action === 'edit') {
                updates.content = snapshot.newContent;
                meta.customerWaText = snapshot.gatewayPayload.content;
                meta.waEditedAt = new Date().toISOString();
            } else {
                updates.content = 'این پیام برای همه حذف شد';
                updates.type = 'text'; updates.hasMedia = false; updates.mediaData = null;
                delete meta.customerWaText;
                meta.waRevokedForEveryone = { at: new Date().toISOString(), by: operation.actorId };
            }
        }
        await msg.update(updates, { transaction });
        await audit.update({ metadata: { ...audit.metadata, state, resultCode: result?.code || null } }, { transaction });
        if (state === 'confirmed') {
            const latest = await models.Message.findOne({ where: { conversationId: ctx.conv.id }, order: [['timestamp', 'DESC'], ['createdAt', 'DESC']], transaction });
            if (latest?.id === msg.id) await ctx.conv.update({ lastMessagePreview: updates.content.slice(0, 160) }, { transaction });
        }
    });
    const msg = await models.Message.findByPk(ctx.msg.id);
    const finalState = msg.metadata.waMutation.state;
    if (finalState === 'confirmed') {
        const io = ctx.io;
        if (io) await require('../lib/conversationRealtime').emitNewMessageToAuthorized(io, ctx.conv, { conversationId: ctx.conv.id, message: msg });
    }
    return { operationId: operation.id, state: finalState, message: finalState === 'confirmed' ? msg : undefined,
        error: finalState === 'rejected' ? 'واتساپ این عملیات را نپذیرفت؛ پیام تغییر نکرد' :
            finalState === 'unknown' ? 'نتیجه هنوز تأیید نشده است؛ از بررسی وضعیت استفاده کنید و پیام را دوباره ارسال نکنید' : undefined };
}
async function execute(req, action) {
    const ctx = await context(req);
    const { actor, conv, msg } = ctx;
    const key = action === 'edit' ? 'edit_whatsapp_messages' : 'revoke_whatsapp_messages';
    if (getPermissions(actor)[key] !== true) fail(403, 'PERMISSION_REQUIRED', 'مدیر سیستم دسترسی این عملیات را برای شما فعال نکرده است');
    if (!canGrant(actor) && msg.userId !== actor.id) fail(403, 'AUTHOR_REQUIRED', 'فقط پیام ارسالی خودتان قابل اصلاح است');
    if (msg.direction !== 'outgoing' || !['sent', 'delivered', 'read'].includes(msg.status) || !msg.userId || msg.isAutoReply || msg.metadata?.sendSource !== 'crm_panel' || !msg.whatsappId || msg.whatsappId.startsWith('wamid.') || msg.metadata?.sentViaTemplate)
        fail(409, 'UNSUPPORTED_MESSAGE', 'فقط پیام ارسال‌شده از پنل با اتصال QR قابل اصلاح است');
    const body = req.body || {};
    if (!isValidUUID(body.operationId)) fail(400, 'INVALID_OPERATION', 'شناسه عملیات نامعتبر است');
    if (action === 'revoke' && body.confirmForEveryone !== true) fail(400, 'CONFIRM_REQUIRED', 'تأیید حذف برای همه الزامی است');
    const text = typeof body.content === 'string' ? body.content.trim() : '';
    if (action === 'edit' && (!text || text.length > 4000 || msg.type !== 'text' || msg.hasMedia))
        fail(400, 'INVALID_TEXT', 'ویرایش فقط برای متن غیرخالی تا ۴۰۰۰ کاراکتر مجاز است');
    const bodyHash = hash(action + ':' + text);
    const existing = msg.metadata?.waMutation;
    if (existing?.id === body.operationId) {
        if (existing.action !== action || existing.bodyHash !== bodyHash || existing.actorId !== actor.id)
            fail(409, 'IDEMPOTENCY_CONFLICT', 'این شناسه برای درخواست دیگری استفاده شده است');
        return status(req, existing.id);
    }
    if (existing && ['pending', 'unknown'].includes(existing.state)) fail(409, 'PENDING_OPERATION', 'ابتدا نتیجهٔ عملیات قبلی را بررسی کنید');
    if (action === 'edit' && text === msg.content) fail(400, 'NO_CHANGE', 'متن جایگزین با پیام فعلی یکسان است');
    if (msg.metadata?.waRevokedForEveryone) fail(409, 'ALREADY_REVOKED', 'این پیام قبلاً برای همه حذف شده است');
    const age = Date.now() - new Date(msg.timestamp).getTime();
    if (!Number.isFinite(age) || age < 0 || age >= LIMITS[action]) fail(409, 'WINDOW_EXPIRED', action === 'edit' ? 'مهلت ویرایش ۱۵ دقیقه است' : 'مهلت حذف برای همه در پنل دو روز است');
    if (!body.expectedUpdatedAt || new Date(body.expectedUpdatedAt).getTime() !== new Date(msg.updatedAt).getTime())
        fail(409, 'STALE_MESSAGE', 'پیام تغییر کرده است؛ مکالمه را تازه‌سازی کنید');
    const oldWaText = msg.metadata.customerWaText || msg.content || '';
    if (action === 'edit' && (!msg.content || !oldWaText.endsWith(msg.content))) fail(409, 'UNSUPPORTED_SIGNATURE', 'قالب امضای این پیام قابل ویرایش نیست');
    const cfg = await connection(msg.metadata.waNumberId);
    const payload = { operationId: body.operationId, action, to: getCustomerSendTarget(conv.customer, conv),
        messageId: msg.whatsappId, serializedId: msg.metadata.waSerializedId || null,
        expectedBodyHash: msg.type === 'text' && !msg.hasMedia ? hash(oldWaText) : null,
        content: action === 'edit' ? oldWaText.slice(0, oldWaText.length - msg.content.length) + text : undefined };
    if (payload.content && payload.content.length > 4096) fail(400, 'INVALID_TEXT', 'طول متن همراه امضای فرستنده بیش از حد مجاز است');
    if (!payload.to) fail(409, 'NO_RECIPIENT', 'شناسهٔ واتساپ مخاطب در دسترس نیست');
    const auditId = crypto.randomUUID();
    const privateSnapshot = encrypt(JSON.stringify({ originalContent: msg.content, originalMediaData: msg.mediaData,
        originalMetadata: msg.metadata, newContent: text, gatewayPayload: payload }));
    if (!privateSnapshot || !decrypt(privateSnapshot)) fail(503, 'AUDIT_UNAVAILABLE', 'ثبت امن سوابق ممکن نیست');
    const operation = { id: body.operationId, action, actorId: actor.id, state: 'pending', bodyHash, auditId };
    await models.sequelize.transaction(async transaction => {
        const [changed] = await models.Message.update({ metadata: { ...msg.metadata, waMutation: operation },
            updatedAt: new Date(Math.max(Date.now(), new Date(msg.updatedAt).getTime() + 1)) },
        { where: { id: msg.id, updatedAt: msg.updatedAt }, transaction });
        if (changed !== 1) fail(409, 'STALE_MESSAGE', 'عملیات هم‌زمان روی این پیام انجام شده است؛ تازه‌سازی کنید');
        await models.ActivityLog.create({ id: auditId, userId: actor.id, action: 'whatsapp_message_' + action,
            entityType: 'message', entityId: msg.id, customerId: msg.customerId,
            summary: action === 'edit' ? 'درخواست ویرایش پیام واتساپ' : 'درخواست حذف پیام برای همه',
            metadata: { state: 'pending', operationId: operation.id, numberId: msg.metadata.waNumberId || null,
                privateSnapshot } }, { transaction });
    });
    let result;
    try { result = (await gateway.gatewayPost('/api/message-actions', payload, { cfg, timeout: 25000 })).data; }
    catch (_) { result = { operationId: operation.id, state: 'unknown' }; }
    ctx.io = req.app?.get('io');
    return finalize(ctx, operation, result);
}
async function status(req, operationId) {
    const ctx = await context(req);
    const operation = ctx.msg.metadata?.waMutation;
    if (!operation || operation.id !== operationId) fail(404, 'NOT_FOUND', 'عملیات یافت نشد');
    if (operation.state === 'confirmed' || operation.state === 'rejected') return { operationId, state: operation.state };
    const audit = await models.ActivityLog.findByPk(operation.auditId);
    if (!audit || !sameTenant(audit.tenantId, ctx.msg.tenantId) || audit.entityType !== 'message' ||
        audit.entityId !== ctx.msg.id || audit.userId !== operation.actorId || audit.metadata?.operationId !== operation.id)
        fail(404, 'NOT_FOUND', 'عملیات یافت نشد');
    let result;
    try {
        const cfg = await connection(audit.metadata.numberId);
        result = (await gateway.gatewayGet('/api/message-actions/' + operationId, { cfg, timeout: 10000 })).data;
    } catch (_) { result = { operationId, state: 'unknown' }; }
    ctx.io = req.app?.get('io');
    return finalize(ctx, operation, result);
}
module.exports = {
    execute: (req, action) => withMessageLock(req, () => execute(req, action)),
    status: (req, id) => withMessageLock(req, () => status(req, id)),
    LIMITS,
};
