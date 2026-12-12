'use strict';
const crypto = require('crypto');
const m = require('../models');
const gateway = require('../lib/gatewayClient');
const { getPermissions, canViewCustomerPhone } = require('../lib/permissions');
const { sameTenant } = require('../lib/tenantContext');
const { canAccessConversationAsync } = require('../lib/conversationAccess');
const { getCustomerSendTarget } = require('../lib/phoneUtils');
const { isValidUUID } = require('../lib/validation');
const { encrypt, decrypt } = require('../lib/encrypt');
const grants = { create: 'create_whatsapp_groups', add: 'add_whatsapp_group_members', remove: 'remove_whatsapp_group_members' };
const locks = new Map();
function phone(value) {
    if (typeof value !== 'string') return null;
    const s = value.trim().replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x6f0)).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660));
    if (!/^[+\d\s().-]+$/.test(s)) return null;
    const digits = s.replace(/[\s().-]/g, '').replace(/^\+/, '').replace(/^00/, '');
    return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}
function fail(status, code) { const e = new Error(code); e.status = status; e.code = code; throw e; }
async function context(req, action, conversationId) {
    const actor = await m.User.findByPk(req.userId);
    const p = actor && getPermissions(actor);
    if (!actor?.isActive || !sameTenant(actor.tenantId, req.user.tenantId) || !p.conversations || !canViewCustomerPhone(actor) ||
        (action ? !p[grants[action]] : !Object.values(grants).some(k => p[k]))) fail(403, 'GROUP_PERMISSION_REQUIRED');
    let conv, jid;
    if (conversationId) {
        if (!isValidUUID(conversationId)) fail(400, 'INVALID_CONVERSATION');
        conv = await m.Conversation.findByPk(conversationId, { include: [{ model: m.Customer, as: 'customer' }] });
        if (!conv || !sameTenant(conv.tenantId, actor.tenantId) || !await canAccessConversationAsync(actor, actor.id, conv)) fail(404, 'GROUP_NOT_FOUND');
        jid = getCustomerSendTarget(conv.customer, conv);
        if (!/^\d{5,22}(?:-\d{5,22})?@g\.us$/.test(jid || '')) fail(400, 'NOT_A_GROUP');
    }
    const cfg = await gateway.getWhatsappConnectionConfig();
    if (!cfg.gatewayEnabled || !cfg.gatewayUrl) fail(409, 'QR_CONNECTION_REQUIRED');
    return { actor, conv, jid, cfg };
}
async function info(req) {
    const ctx = await context(req, null, req.params.id);
    return (await gateway.gatewayGet('/api/group-management/groups/' + encodeURIComponent(ctx.jid), { cfg: ctx.cfg, timeout: 10000 })).data;
}
async function finish(ctx, audit, result) {
    const meta = audit.metadata;
    if (!result || result.operationId !== audit.id || result.actorId !== ctx.actor.id || result.action !== meta.action ||
        (meta.groupId && result.groupId !== meta.groupId) || !['confirmed', 'rejected', 'pending', 'unknown'].includes(result.state)) result = { operationId: audit.id, state: 'unknown', code: 'CHECK_RESULT' };
    if (meta.state === 'confirmed' || meta.state === 'rejected') return JSON.parse(decrypt(meta.privateResult) || 'null') || { operationId: audit.id, state: meta.state };
    // A receipt confirms WhatsApp state. CRM records arrive through the regular group sync;
    // creating a group here never sends assignment/welcome messages or rewrites history.
    return m.sequelize.transaction(async transaction => {
        const current = await m.ActivityLog.findByPk(audit.id, { transaction, lock: transaction.LOCK.UPDATE });
        if (['confirmed', 'rejected'].includes(current.metadata.state)) return JSON.parse(decrypt(current.metadata.privateResult) || 'null') || { operationId: audit.id, state: current.metadata.state };
        await current.update({ metadata: { ...current.metadata, state: result.state, privateResult: encrypt(JSON.stringify(result)) } }, { transaction });
        return result;
    });
}
async function status(req) {
    if (!isValidUUID(req.params.operationId)) fail(400, 'INVALID_OPERATION');
    const audit = await m.ActivityLog.findByPk(req.params.operationId);
    if (!audit || audit.entityType !== 'whatsapp_group_operation' || audit.userId !== req.userId || !sameTenant(audit.tenantId, req.user.tenantId)) fail(404, 'OPERATION_NOT_FOUND');
    const ctx = await context(req, audit.metadata.action, audit.metadata.conversationId);
    if (['confirmed', 'rejected'].includes(audit.metadata.state)) return JSON.parse(decrypt(audit.metadata.privateResult) || 'null') || { operationId: audit.id, state: audit.metadata.state };
    let result;
    try { result = (await gateway.gatewayGet('/api/group-management/operations/' + audit.id + '?actorId=' + ctx.actor.id, { cfg: ctx.cfg, timeout: 15000 })).data; }
    catch (_) { result = null; }
    return finish(ctx, audit, result);
}
async function executeLocked(req) {
    const b = req.body || {};
    if (!isValidUUID(b.operationId) || !Object.hasOwn(grants, b.action)) fail(400, 'INVALID_OPERATION');
    const allowed = ['operationId', 'action', 'conversationId', 'title', 'phones', 'phone', 'memberId', 'expectedVersion'];
    if (Object.keys(b).some(k => !allowed.includes(k)) || (b.action !== 'create' && !b.conversationId) || (b.action === 'create' && b.conversationId)) fail(400, 'INVALID_PAYLOAD');
    if (b.action === 'create') {
        if (typeof b.title !== 'string' || !b.title.trim() || b.title.trim().length > 100 || !Array.isArray(b.phones) || b.phones.length < 1 || b.phones.length > 10 || b.phones.some(p => !phone(p)) || new Set(b.phones.map(phone)).size !== b.phones.length) fail(400, 'INVALID_PAYLOAD');
    } else if (!/^[a-f\d]{64}$/.test(b.expectedVersion || '') || (b.action === 'add' ? !phone(b.phone) : !/^\d{5,22}@(c\.us|s\.whatsapp\.net|lid)$/.test(b.memberId || ''))) fail(400, 'INVALID_PAYLOAD');
    const ctx = await context(req, b.action, b.conversationId);
    // Verify the audit encryption key before admitting a remotely consequential action.
    encrypt('group-operation-preflight');
    const payload = { operationId: b.operationId, actorId: ctx.actor.id, action: b.action };
    if (b.action === 'create') Object.assign(payload, { title: b.title, phones: b.phones });
    else Object.assign(payload, { groupId: ctx.jid, expectedVersion: b.expectedVersion, ...(b.action === 'add' ? { phone: b.phone } : { memberId: b.memberId }) });
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    let audit;
    let existed = false;
    // IMMEDIATE prevents two processes admitting different create IDs for the same actor.
    const txOptions = m.sequelize.getDialect() === 'sqlite' ? { type: 'IMMEDIATE' } : {};
    await m.sequelize.transaction(txOptions, async transaction => {
        const fresh = await m.User.findByPk(ctx.actor.id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!fresh?.isActive || !getPermissions(fresh)[grants[b.action]]) fail(403, 'GROUP_PERMISSION_REQUIRED');
        audit = await m.ActivityLog.findByPk(b.operationId, { transaction });
        if (audit) {
            if (audit.entityType !== 'whatsapp_group_operation' || audit.userId !== ctx.actor.id || !sameTenant(audit.tenantId, ctx.actor.tenantId) || audit.metadata.fingerprint !== fingerprint) fail(409, 'IDEMPOTENCY_CONFLICT');
            existed = true; return;
        }
        const previous = await m.ActivityLog.findAll({ where: { userId: ctx.actor.id, entityType: 'whatsapp_group_operation' }, transaction });
        if (previous.some(a => sameTenant(a.tenantId, ctx.actor.tenantId) && ['pending', 'unknown'].includes(a.metadata?.state))) fail(409, 'CHECK_PREVIOUS_RESULT');
        audit = await m.ActivityLog.create({ id: b.operationId, tenantId: ctx.actor.tenantId, userId: ctx.actor.id, entityType: 'whatsapp_group_operation', entityId: ctx.conv?.id || ctx.actor.id, action: 'whatsapp_group_' + b.action,
            summary: 'مدیریت گروه واتساپ', metadata: { fingerprint, action: b.action, conversationId: ctx.conv?.id || null, groupId: ctx.jid || null, state: 'pending' } }, { transaction });
    });
    if (existed) return status({ ...req, params: { operationId: b.operationId } });
    let result;
    try { result = (await gateway.gatewayPost('/api/group-management/operations', payload, { cfg: ctx.cfg, timeout: 20000 })).data; }
    catch (e) {
        const code = e.response?.data?.code;
        result = [409, 429].includes(e.response?.status) && ['RATE_LIMITED', 'GROUP_BUSY', 'INVALID_PAYLOAD', 'INVALID_OPERATION'].includes(code)
            ? { operationId: b.operationId, actorId: ctx.actor.id, action: b.action, groupId: ctx.jid || null, state: 'rejected', code } : null;
    }
    return finish(ctx, audit, result);
}
async function execute(req) {
    const key = req.userId;
    const current = (locks.get(key) || Promise.resolve()).catch(() => {}).then(() => executeLocked(req));
    locks.set(key, current);
    try { return await current; } finally { if (locks.get(key) === current) locks.delete(key); }
}
async function pending(req) {
    const actor = await m.User.findByPk(req.userId);
    if (!actor?.isActive || !sameTenant(actor.tenantId, req.user.tenantId)) fail(403, 'FORBIDDEN');
    const rows = await m.ActivityLog.findAll({ where: { userId: actor.id, entityType: 'whatsapp_group_operation' }, order: [['createdAt', 'DESC']] });
    return rows.filter(r => sameTenant(r.tenantId, actor.tenantId) && ['pending', 'unknown'].includes(r.metadata?.state)).map(r => ({ operationId: r.id, action: r.metadata.action }));
}
module.exports = { info, execute, status, pending };
