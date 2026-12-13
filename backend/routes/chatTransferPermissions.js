'use strict';
const router = require('express').Router();
const { User, ActivityLog, sequelize } = require('../models');
const { KEYS, canGrant, validateChanges } = require('../lib/chatTransferPermissions');
const { sameTenant } = require('../lib/tenantContext');
const { canMutateUser } = require('../lib/permissions');
const { isValidUUID } = require('../lib/validation');
router.put('/:id/chat-transfer-permissions', async (req, res, next) => {
    try {
        const actor = await User.findByPk(req.userId);
        if (!canGrant(actor)) return res.status(403).json({ error: 'فقط مدیر سیستم مجاز است' });
        const body = req.body;
        if (!isValidUUID(req.params.id) || !body || Array.isArray(body) || Object.keys(body).some(k => !KEYS.includes(k)) || KEYS.some(k => typeof body[k] !== 'boolean')) return res.status(400).json({ error: 'دسترسی‌های معتبر را مشخص کنید' });
        const invalid = validateChanges(actor, body);
        if (invalid) return res.status(invalid.status).json({ error: invalid.error });
        await sequelize.transaction(async transaction => {
            const target = await User.findByPk(req.params.id, { transaction });
            if (!target || !sameTenant(target.tenantId, actor.tenantId)) throw Object.assign(new Error('کاربر یافت نشد'), { status: 404 });
            if (target.id !== actor.id && !canMutateUser(actor, target)) throw Object.assign(new Error('دسترسی کافی نیست'), { status: 403 });
            await target.update({ permissions: { ...(target.permissions || {}), ...body } }, { transaction });
            await ActivityLog.create({ userId: actor.id, action: 'chat_transfer_permissions', entityType: 'user', entityId: target.id, summary: 'تغییر مجوز انتقال تاریخچه', metadata: { permissions: body } }, { transaction });
        });
        res.json({ ok: true });
    } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); }
});
module.exports = router;
