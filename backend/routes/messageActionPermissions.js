/** Dedicated administrator-only grants; protected user identity/role stays immutable.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
const router = require('express').Router();
const { User, ActivityLog, sequelize } = require('../models');
const { KEYS, canGrant, validateChanges } = require('../lib/messageActionPermissions');
const { sameTenant } = require('../lib/tenantContext');
const { isValidUUID } = require('../lib/validation');
router.put('/:id/message-actions', async (req, res, next) => {
    try {
        const actor = await User.findByPk(req.userId);
        if (!canGrant(actor)) return res.status(403).json({ error: 'فقط مدیر سیستم مجاز است' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const body = req.body || {};
        if (Object.keys(body).some(k => !KEYS.includes(k)) || KEYS.some(k => typeof body[k] !== 'boolean'))
            return res.status(400).json({ error: 'فقط دو دسترسی اصلاح پیام مجاز است' });
        const invalid = validateChanges(actor, body);
        if (invalid) return res.status(invalid.status).json({ error: invalid.error });
        await sequelize.transaction(async transaction => {
            const user = await User.findByPk(req.params.id, { transaction });
            if (!user || !sameTenant(user.tenantId, actor.tenantId)) {
                const e = new Error('کاربر یافت نشد'); e.status = 404; throw e;
            }
            const before = Object.fromEntries(KEYS.map(k => [k, user.permissions?.[k] === true]));
            await user.update({ permissions: { ...(user.permissions || {}), ...body } }, { transaction });
            await ActivityLog.create({ userId: actor.id, action: 'message_action_permissions', entityType: 'user',
                entityId: user.id, summary: 'تغییر دسترسی ویرایش/حذف پیام واتساپ', metadata: { before, after: body } }, { transaction });
        });
        res.json({ ok: true, permissions: body });
    } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); }
});
module.exports = router;
