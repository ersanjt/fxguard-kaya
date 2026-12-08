/** Authenticated message actions, always within the existing conversation access boundary.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
const router = require('express').Router({ mergeParams: true });
const service = require('../services/whatsappMessageActions');
const rateLimit = require('express-rate-limit');
const { isValidUUID } = require('../lib/validation');
router.use((req, res, next) => {
    if (![req.params.id, req.params.messageId].every(isValidUUID)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
    next();
});
router.use(rateLimit({ windowMs: 60000, max: 20, keyGenerator: req => String(req.userId),
    standardHeaders: true, legacyHeaders: false, message: { error: 'درخواست‌های اصلاح پیام زیاد است؛ کمی صبر کنید' } }));
function handler(action) {
    return async (req, res, next) => {
        try {
            const result = action ? await service.execute(req, action) : await service.status(req, req.params.operationId);
            res.status(result.state === 'confirmed' ? 200 : result.state === 'rejected' ? 409 : 202).json(result);
        } catch (e) {
            if (e.status) return res.status(e.status).json({ error: e.message, code: e.code });
            next(e);
        }
    };
}
router.post('/edit', handler('edit'));
router.post('/revoke', handler('revoke'));
router.get('/:operationId', handler(null));
module.exports = router;
