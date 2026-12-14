'use strict';

const express = require('express');
const models = require('../models');
const { requireSection } = require('../middleware/auth');
const { requirePanelSettingsKey } = require('../lib/tenantContext');
const { canAccessConversationAsync } = require('../lib/conversationAccess');
const { fail } = require('../lib/fxAccounting');
const accounting = require('../services/fxAccounting');
const reader = require('../services/fxReceiptReader');
const router = express.Router();
const { isValidUUID } = require('../lib/validation');

router.use(requireSection('accounting'));
router.param('id', (req, _res, next, id) => {
    if (!isValidUUID(id)) fail('شناسه نامعتبر است');
    next();
});
function manager(req, _res, next) {
    if (!['owner', 'admin'].includes(req.user.role)) fail('فقط مدیر سیستم می‌تواند دفتر را راه‌اندازی کند', 403);
    next();
}
const wrap = (fn) => async (req, res, next) => {
    try { await fn(req, res); } catch (error) {
        if (error.status) return res.status(error.status).json({ error: error.message });
        next(error);
    }
};
function postingInput(body) {
    const data = {};
    for (const key of ['requestId', 'kind', 'entryId', 'account', 'toAccount', 'counterAccount', 'currency', 'amount', 'baseValue', 'payCurrency', 'receiveCurrency', 'payAmount', 'receiveAmount', 'description']) {
        if (body[key] !== undefined) {
            if (!['string', 'number'].includes(typeof body[key])) fail('مقادیر فرم نامعتبر است');
            data[key] = String(body[key]).trim();
        }
    }
    return data;
}
async function accessibleMessage(id, user) {
    if (!isValidUUID(id)) fail('شناسه پیام نامعتبر است');
    const message = await models.Message.findByPk(id);
    if (!message) fail('پیام پیدا نشد', 404);
    const conversation = await models.Conversation.findByPk(message.conversationId);
    if (!conversation || !await canAccessConversationAsync(user, user.id, conversation)) fail('دسترسی به فیش مجاز نیست', 403);
    return message;
}
async function draftFor(req) {
    const draft = await models.FxReceiptDraft.findOne({ where: { id: req.params.id, panelKey: requirePanelSettingsKey() } });
    if (!draft) fail('فیش پیدا نشد', 404);
    await accessibleMessage(draft.messageId, req.user);
    return draft;
}

router.get('/settings', wrap(async (_req, res) => res.json({ data: await accounting.getBook() })));
router.put('/settings', manager, wrap(async (req, res) => res.json({ data: await accounting.setupBook(req.body.baseCurrency) })));
router.get('/report', wrap(async (_req, res) => res.json({ data: await accounting.report() })));
router.get('/export', manager, wrap(async (_req, res) => {
    const report = await accounting.report();
    const entries = report.book ? await models.FxAccountingEntry.findAll({ where: { bookId: report.book.id }, order: [['createdAt', 'ASC']] }) : [];
    res.set('Content-Disposition', 'attachment; filename="fx-accounting.json"');
    res.json({ schemaVersion: 1, exportedAt: new Date().toISOString(), ...report, entries });
}));
router.post('/entries', wrap(async (req, res) => res.status(201).json({ data: await accounting.post(postingInput(req.body || {}), req.user) })));
router.get('/receipts', wrap(async (req, res) => {
    const drafts = await models.FxReceiptDraft.findAll({ where: { panelKey: requirePanelSettingsKey() }, order: [['createdAt', 'DESC']], limit: 100 });
    const data = [];
    for (const draft of drafts) {
        try {
            const message = await accessibleMessage(draft.messageId, req.user);
            data.push({ ...draft.toJSON(), imageUrl: (message.mediaData || {}).url || null });
        } catch (error) { if (![403, 404].includes(error.status)) throw error; }
    }
    res.json({ data });
}));
router.post('/receipts', wrap(async (req, res) => {
    const message = await accessibleMessage(req.body.messageId, req.user);
    const draft = await reader.capture(message);
    if (!draft) fail('فقط تصویر ورودی واتساپ قابل انتخاب است');
    res.status(201).json({ data: draft });
}));
router.post('/receipts/:id/extract', wrap(async (req, res) => res.json({ data: await reader.extract(await draftFor(req)) })));
router.post('/receipts/:id/approve', wrap(async (req, res) => {
    const draft = await draftFor(req);
    const input = postingInput(req.body || {});
    if (input.kind !== 'receive') fail('فیش بانکی فقط به‌عنوان دریافت قابل ثبت است');
    input.requestId = 'receipt:' + draft.id;
    input.receiptFields = { ...reader.cleanFields(req.body.receiptFields || draft.fields), amount: input.amount, currency: input.currency };
    // Preserve reviewed metadata in the immutable journal description.
    input.description = String(input.description || '').slice(0, 500);
    res.status(201).json({ data: await accounting.post(input, req.user, draft.id) });
}));
router.post('/receipts/:id/dismiss', wrap(async (req, res) => {
    const draft = await draftFor(req);
    await models.FxReceiptDraft.update({ status: 'dismissed' }, { where: { id: draft.id, status: 'pending' } });
    res.json({ data: await draft.reload() });
}));

module.exports = router;
