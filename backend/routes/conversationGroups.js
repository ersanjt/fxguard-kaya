'use strict';
const router = require('express').Router();
const service = require('../services/whatsappGroups');
function handle(fn) { return async (req, res, next) => { try { res.set('Cache-Control', 'no-store').json(await fn(req)); } catch (e) { if (e.status) return res.status(e.status).json({ error: e.code, code: e.code }); next(e); } }; }
router.get('/group-operations', handle(service.pending));
router.get('/group-operations/:operationId', handle(service.status));
router.post('/group-operations', handle(service.execute));
router.get('/:id/group', handle(service.info));
module.exports = router;
