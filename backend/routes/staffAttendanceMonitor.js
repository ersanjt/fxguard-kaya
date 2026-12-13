'use strict';
const router = require('express').Router();
const { User, StaffAttendanceCase, StaffAttendanceNotice } = require('../models');
const { isMainAdmin } = require('../lib/permissions');
const { parsePagination } = require('../lib/validation');
const service = require('../services/staffAttendanceMonitor');

router.use((req, res, next) => {
    if (!req.user || !req.canAccess('staff_activity') || !(isMainAdmin(req.user) || req.user.role === 'owner')) {
        return res.status(403).json({ error: 'تنظیم و بررسی حضور فقط برای مالک یا مدیر اصلی مجاز است' });
    }
    service.scope();
    res.set('Cache-Control', 'no-store');
    next();
});

router.get('/', async (req, res, next) => {
    try {
        const [policy, staff] = await Promise.all([service.getPolicy(), User.findAll({ where: { isActive: true }, attributes: ['id', 'name', 'role'] })]);
        res.json({ policy: policy ? { config: policy.config, version: policy.version } : null, staff });
    } catch (e) { next(e); }
});
router.put('/', async (req, res, next) => {
    try {
        const policy = await service.savePolicy(req.body.config, req.body.version, req.user.id);
        res.json({ policy: { config: policy.config, version: policy.version } });
    } catch (e) { next(e); }
});
router.get('/preview', async (req, res, next) => {
    try { res.json(await service.preview()); } catch (e) { next(e); }
});
router.get('/manual/preview/:userId', async (req, res, next) => {
    try { res.json(await require('../services/staffManualReminder').preview(req.user, req.params.userId, req.query.kind)); }
    catch (e) { next(e); }
});
router.post('/manual', async (req, res, next) => {
    try { res.json(await require('../services/staffManualReminder').sendReminder(req.user, req.body)); }
    catch (e) { next(e); }
});
router.get('/manual/operations/:id', async (req, res, next) => {
    try { res.json(await require('../services/staffManualReminder').getResult(req.user, req.params.id)); }
    catch (e) { next(e); }
});
router.get('/cases', async (req, res, next) => {
    try {
        const { limit, offset, page } = parsePagination(req.query.page, req.query.limit, 50);
        const s = service.scope();
        const result = await StaffAttendanceCase.findAndCountAll({ where: s, limit, offset, order: [['date', 'DESC'], ['id', 'ASC']] });
        const ids = result.rows.map(r => r.id);
        const notices = await StaffAttendanceNotice.findAll({ where: { ...s, caseId: ids }, attributes: ['caseId', 'channel', 'state', 'senderType'] });
        res.json({ data: result.rows.map(r => ({ ...r.toJSON(), notices: notices.filter(n => n.caseId === r.id) })), total: result.count, page });
    } catch (e) { next(e); }
});
router.post('/cases/:id/review', async (req, res, next) => {
    try { res.json(await service.reviewCase(req.params.id, req.body, req.user.id)); } catch (e) { next(e); }
});

module.exports = router;
