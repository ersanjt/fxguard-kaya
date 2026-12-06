/**
 * Contact form routes — public endpoints for landing page
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const { ContactLead } = require('../models');
const { normalizeContactPurpose, normalizeContactLang } = require('../lib/contactLead');

const contactLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: { error: 'تعداد ارسال فرم زیاد است. چند دقیقه صبر کنید.' },
    standardHeaders: true,
    legacyHeaders: false,
});

/**
 * @param {object} logger
 * @returns {express.Router}
 */
function createContactRouter(logger) {
    const router = express.Router();

    router.post('/contact', contactLimiter, async (req, res) => {
        const { purpose, name, email, phone, message } = req.body || {};
        if (!email || !name || !message) {
            return res.status(400).json({ error: 'نام، ایمیل و پیام الزامی است.' });
        }

        const nameStr = String(name).trim();
        const emailStr = String(email).trim();
        const messageStr = String(message).trim();
        if (!nameStr || !messageStr) return res.status(400).json({ error: 'نام و پیام الزامی است.' });

        if (nameStr.length > 200) {
            return res.status(400).json({ error: 'نام بیش از حد مجاز است.' });
        }
        if (emailStr.length > 255) {
            return res.status(400).json({ error: 'ایمیل نامعتبر است.' });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailStr)) {
            return res.status(400).json({ error: 'فرمت ایمیل نامعتبر است.' });
        }
        if (messageStr.length > 5000) {
            return res.status(400).json({ error: 'پیام بیش از حد مجاز است.' });
        }

        const purposeVal = normalizeContactPurpose(purpose);
        const langVal = normalizeContactLang(req.body && req.body.lang);
        const sourceVal = ('landing:' + langVal).slice(0, 64);

        let lead;
        try {
                lead = await ContactLead.create({
                    purpose: purposeVal,
                    name: nameStr,
                    email: emailStr,
                    phone: phone ? String(phone).trim().slice(0, 50) : null,
                    message: messageStr,
                    source: sourceVal,
                });
        } catch (leadErr) {
            logger.warn('Contact form: lead persist failed', { code: leadErr.name });
            return res.status(503).json({ error: 'درخواست ثبت نشد. دوباره تلاش کنید یا با فروش در واتساپ تماس بگیرید.' });
        }
        res.status(202).json({ ok: true, message: 'درخواست شما ثبت شد. تیم فروش آن را بررسی می‌کند.' });
        // Email is a notification; the committed lead is the acknowledgement boundary.
        setImmediate(async () => {
        try {
            const emailService = require('../services/emailService');
            const { getPanelSettings, getPanelEmailConfig } = require('../services/panelSettingsLoader');
            const panelSettings = await getPanelSettings();
            const panelEmailConfig = getPanelEmailConfig(panelSettings);
            const envEnabled = emailService.isEnabled();
            if (!panelEmailConfig && !envEnabled && !emailService.isContactConfigured()) {
                logger.warn('Contact form: email disabled, skipping send');
                return;
            }
            const delivery = await emailService.sendContactForm({
                purpose: purposeVal,
                name: nameStr,
                email: emailStr,
                phone: phone ? String(phone).trim().slice(0, 50) : '',
                message: messageStr,
                lang: langVal,
                emailConfig: panelEmailConfig
            });
            if (!delivery || !delivery.ok) logger.warn('Contact notification pending; lead retained', { leadId: lead.id });
        } catch (err) {
            logger.warn('Contact notification failed; lead retained', { leadId: lead.id, code: err.code || err.name });
        }
        });
    });

    return router;
}

module.exports = { createContactRouter };
