'use strict';
const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const service = require('../services/chatTransfer');
const limit = rateLimit({ windowMs: 60000, limit: 8, standardHeaders: true, legacyHeaders: false, keyGenerator: req => String(req.userId || req.ip), message: { code: 'CHAT_TRANSFER_RATE_LIMIT' } });
function handle(fn) { return async (req, res, next) => { try { res.set('Cache-Control', 'no-store').json(await fn(req)); } catch (e) { if (e.status) return res.status(e.status).json({ code: e.code, error: e.code }); next(e); } }; }
router.get('/:id/history-transfer/export', limit, handle(service.exportChat));
router.post('/:id/history-transfer/preview', limit, handle(service.preview));
router.post('/:id/history-transfer/import', limit, handle(service.apply));
module.exports = router;
