'use strict';
const router = require('express').Router();
const { User, ActivityLog, sequelize } = require('../models');
const { KEYS, canGrant, validateChanges } = require('../lib/contactGroupPermissions');
const { sameTenant } = require('../lib/tenantContext');
const { isValidUUID } = require('../lib/validation');
router.put('/:id/contact-group-permissions', async (req, res, next) => {
    try {
        const actor = await User.findByPk(req.userId);
        if (!canGrant(actor)) return res.status(403).json({ error: 'فقط مدیر سیستم مجاز است' });
        const body = req.body;
        if (!isValidUUID(req.params.id) || !body || Array.isArray(body) || Object.keys(body).some(k => !KEYS.includes(k)) || KEYS.some(k => typeof body[k] !== 'boolean')) return res.status(400).json({ error: 'دسترسی‌های معتبر را مشخص کنید' });
        const invalid = validateChanges(actor, body);
        if (invalid) return res.status(invalid.status).json({ error: invalid.error });
        await sequelize.transaction(async transaction => {
            const target = await User.findByPk(req.params.id, { transaction });
            if (!target || !sameTenant(target.tenantId, actor.tenantId)) { const e = new Error('کاربر یافت نشد'); e.status = 404; throw e; }
            const before = require('../lib/permissions').getPermissions(target);
            await target.update({ permissions: { ...(target.permissions || {}), ...body } }, { transaction });
            await ActivityLog.create({ userId: actor.id, action: 'contact_group_permissions', entityType: 'user', entityId: target.id,
                summary: 'تغییر دسترسی مخاطبان و گروه‌ها', metadata: { before: Object.fromEntries(KEYS.map(k => [k, before[k]])), after: body } }, { transaction });
        });
        res.json({ ok: true, permissions: body });
    } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); }
});
module.exports = router;
