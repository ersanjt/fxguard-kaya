/**
 * Reviewed bulk campaigns. Uses the existing WhatsApp transport, without failover,
 * so an operator cannot accidentally send a reviewed campaign from another line.
 * @owner Ersan Jahed Tabrizi
 */
const express = require('express');
const crypto = require('crypto');
const { Op } = require('sequelize');
const { Customer, User, Conversation, Message } = require('../models');
const { canBulkMessage, isMainAdmin, canViewCustomerPhone } = require('../lib/permissions');
const { redactCustomerPhone } = require('../lib/customerPhoneVisibility');
const { getAccessibleCustomerIds } = require('../lib/customerAccess');
const { getCurrentTenantId } = require('../lib/tenantContext');
const { isValidUUID } = require('../lib/validation');
const { normalizeStaffPhone } = require('../services/staffLifecycleDiff');
const { gatewayGet, gatewayPost, getWhatsappConnectionConfig, sendWhatsAppMessageWithConfig } = require('../lib/gatewayClient');
const { logActivity } = require('../services/activityLog');
const router = express.Router();

const MAX = Math.max(1, Math.min(100, Number(process.env.BULK_MAX_RECIPIENTS) || 100));
const GATEWAY_MAX = 20;
const REVIEW_TTL = 5 * 60 * 1000;
const reviews = new Map();
const jobs = new Map();
const starting = new Set();
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const error = (message, status = 400) => Object.assign(new Error(message), { status });
const tenantKey = () => String(getCurrentTenantId() || 'platform');
const actorKey = req => tenantKey() + ':' + String(req.userId);
const canStaff = user => !!user && (isMainAdmin(user) || ['owner', 'admin'].includes(user.role));
const mask = phone => phone ? '•••• ' + String(phone).slice(-4) : '';
const enabled = () => process.env.ENABLE_BULK_MESSAGING !== 'false';

router.use((req, res, next) => {
    if (!req.canAccess('conversations') || !canBulkMessage(req.user)) return res.status(403).json({ error: 'دسترسی به ارسال انبوه ندارید' });
    next();
});

function prune() {
    const now = Date.now();
    for (const [id, review] of reviews) if (review.expires < now) reviews.delete(id);
    for (const [id, job] of jobs) if (job.finishedAt && now - job.finishedAt > 7200000) jobs.delete(id);
}

async function channels() {
    const cfg = await getWhatsappConnectionConfig();
    let number = '';
    if (cfg.gatewayEnabled !== false && cfg.gatewayUrl) {
        try {
            const { data } = await gatewayGet('/api/status', { cfg, timeout: 4000 });
            if (data && (data.whatsapp === true || data.status === 'ready')) number = normalizeStaffPhone(data.number) || '';
        } catch (_) { /* A disconnected line must not be offered. */ }
    }
    return { cfg, number, cloudReady: !!(cfg.cloudEnabled && cfg.cloudAccessToken && cfg.cloudPhoneNumberId) };
}

function replaceVars(text, row) {
    const now = new Date();
    const values = {
        name: row.name || '', phone: row.phone || '', email: row.email || '',
        date: now.toLocaleDateString('fa-IR'), time: now.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
    };
    return String(text || '').replace(/\{(name|phone|email|date|time)\}/gi, (_, key) => values[key.toLowerCase()]);
}

async function resolveRecipients(req, audience, ids) {
    if (audience === 'staff' && !canStaff(req.user)) throw error('دسترسی به ارسال برای کارکنان ندارید', 403);
    const model = audience === 'staff' ? User : Customer;
    const rows = await model.findAll({
        where: { id: { [Op.in]: ids } },
        attributes: ['id', 'name', 'phone', 'email', audience === 'staff' ? 'isActive' : 'status'],
        raw: true,
    });
    const byId = new Map(rows.map(row => [String(row.id), row]));
    const accessible = audience === 'customers' ? await getAccessibleCustomerIds(req) : null;
    const allowed = accessible === null ? null : new Set(accessible.map(String));
    const selected = [], skipped = { unavailable: 0, inactive: 0, noPhone: 0, duplicate: 0, total: 0 };
    const phones = new Set();
    for (const id of ids) {
        const row = byId.get(id);
        if (!row || (allowed && !allowed.has(id))) { skipped.unavailable++; continue; }
        if (audience === 'staff' ? row.isActive !== true && row.isActive !== 1 : row.status !== 'active') {
            skipped.inactive++; continue;
        }
        // Only canonical private phone numbers; no groups, LIDs or arbitrary JIDs.
        const phone = normalizeStaffPhone(row.phone);
        if (!phone || /@g\.us|@lid/i.test(String(row.phone))) { skipped.noPhone++; continue; }
        if (phones.has(phone)) { skipped.duplicate++; continue; }
        phones.add(phone);
        selected.push({ id, name: row.name, phone, email: row.email });
    }
    skipped.total = skipped.unavailable + skipped.inactive + skipped.noPhone + skipped.duplicate;
    return { selected, skipped };
}

router.get('/config', async (req, res, next) => {
    try {
        const ch = await channels();
        const staffAllowed = canStaff(req.user);
        const staff = staffAllowed ? await User.findAll({
            where: { isActive: true }, attributes: ['id', 'name', 'phone', 'role'], order: [['name', 'ASC']], raw: true,
        }) : [];
        res.json({
            enabled: enabled(), maxRecipients: MAX, gatewayMax: GATEWAY_MAX, gatewayMinDelay: 30,
            gatewayReady: !!ch.number, gatewayNumber: mask(ch.number), cloudReady: ch.cloudReady,
            templateName: ch.cfg.cloudBulkTemplateName || '', templateLanguage: ch.cfg.cloudBulkTemplateLanguage || 'fa',
            staffAllowed, staff: staff.map(row => ({
                id: row.id, name: row.name, role: row.role, phone: mask(normalizeStaffPhone(row.phone)),
            })),
        });
    } catch (err) { next(err); }
});

router.post('/preview', async (req, res, next) => {
    try {
        if (!enabled()) throw error('ارسال انبوه غیرفعال است', 403);
        prune();
        const { audience, recipientIds, mode, message, templateName, templateLanguage, templateParam, delaySec, gatewayConsent } = req.body || {};
        if (!['customers', 'staff'].includes(audience) || !['cloud', 'gateway'].includes(mode)) throw error('گیرنده یا کانال نامعتبر است');
        if (!Array.isArray(recipientIds) || !recipientIds.length || recipientIds.length > MAX || recipientIds.some(id => !isValidUUID(id))) throw error('فهرست گیرندگان معتبر را انتخاب کنید');
        const ids = [...new Set(recipientIds.map(String))];
        const ch = await channels();
        if (mode === 'cloud' && !ch.cloudReady) throw error('Cloud API تنظیم نشده است');
        if (mode === 'gateway' && (!ch.number || gatewayConsent !== true)) throw error('Gateway متصل و تأیید ریسک لازم است');
        if (mode === 'gateway' && ids.length > Math.min(MAX, GATEWAY_MAX)) throw error('سقف ارسال Gateway: ۲۰ گیرنده');
        const delay = Number(delaySec);
        if (!Number.isInteger(delay) || delay < (mode === 'gateway' ? 30 : 2) || delay > 60) throw error('فاصله زمانی معتبر نیست');
        const content = String(message || '').trim();
        const tpl = String(templateName || '').trim();
        const lang = String(templateLanguage || '').trim();
        const param = String(templateParam || '').trim();
        if (audience === 'customers' && !canViewCustomerPhone(req.user) && /\{phone\}/i.test(content + ' ' + param)) throw error('دسترسی به متغیر شماره مشتری ندارید', 403);
        if (mode === 'gateway' && (!content || content.length > 4096)) throw error('متن پیام باید بین ۱ و ۴۰۹۶ کاراکتر باشد');
        if (mode === 'cloud' && (!/^[a-z0-9_]{1,128}$/.test(tpl) || !/^[a-z]{2,3}(_[A-Za-z]{2,4})?$/.test(lang) || param.length > 1024)) throw error('نام، زبان یا پارامتر قالب معتبر نیست');
        const { selected, skipped } = await resolveRecipients(req, audience, ids);
        if (!selected.length) throw error('هیچ گیرنده مجاز با شماره معتبر وجود ندارد');
        const token = crypto.randomUUID();
        // One live review per operator. Never store access tokens in the review or response.
        for (const [id, old] of reviews) if (old.actor === actorKey(req)) reviews.delete(id);
        const review = {
            actor: actorKey(req), expires: Date.now() + REVIEW_TTL, audience, ids, mode, content, tpl, lang, param, delay,
            sender: mode === 'gateway' ? ch.number : ch.cfg.cloudPhoneNumberId, selected, skipped,
        };
        reviews.set(token, review);
        // A user who may send but cannot view customer phones must not get them through preview variables.
        const visibleRows = audience === 'customers' ? selected.map(row => redactCustomerPhone(row, req.user)) : selected;
        const showPhone = audience === 'staff' || canViewCustomerPhone(req.user);
        const sampleRow = visibleRows[0];
        res.json({
            token, audience, mode, sender: mode === 'gateway' ? mask(ch.number) : 'Meta Cloud API',
            total: selected.length, skipped, delaySec: delay, estimatedSeconds: Math.max(0, selected.length - 1) * delay,
            recipients: visibleRows.map(row => ({ id: row.id, name: row.name || '—', phone: showPhone ? mask(row.phone) : '' })),
            sample: mode === 'gateway' ? replaceVars(content, sampleRow) : replaceVars(param, sampleRow),
        });
    } catch (err) { next(err); }
});

function signature(rows) {
    return JSON.stringify(rows.map(row => [row.id, row.phone, row.name, row.email]));
}

async function assertSender(review) {
    const ch = await channels();
    if (review.mode === 'gateway' ? ch.number !== review.sender : !ch.cloudReady || ch.cfg.cloudPhoneNumberId !== review.sender) {
        throw error('کانال یا شماره فرستنده تغییر کرده است؛ ارسال متوقف شد', 409);
    }
    return ch.cfg;
}

function publicJob(job) {
    return {
        id: job.id, status: job.status, total: job.total, sent: job.sent, failed: job.failed,
        skipped: job.skipped, audience: job.audience, mode: job.mode, current: job.current,
        stopped: job.status === 'stopped' ? job.total - job.sent - job.failed : 0,
        startedAt: job.startedAt, finishedAt: job.finishedAt, failureReason: job.failureReason || null,
    };
}

router.post('/send', async (req, res, next) => {
    const key = tenantKey();
    let reserved = false;
    try {
        if (!enabled()) throw error('ارسال انبوه غیرفعال است', 403);
        prune();
        const token = String(req.body?.token || '');
        const review = reviews.get(token);
        if (!review || review.actor !== actorKey(req) || review.expires < Date.now()) throw error('پیش‌نمایش منقضی شده؛ دوباره بررسی کنید', 409);
        if (starting.has(key) || [...jobs.values()].some(job => job.tenant === key && ['running', 'stopping'].includes(job.status))) throw error('یک ارسال در حال اجراست', 409);
        starting.add(key); reserved = true;
        const check = await resolveRecipients(req, review.audience, review.ids);
        if (signature(check.selected) !== signature(review.selected)) throw error('گیرندگان تغییر کرده‌اند؛ دوباره بررسی کنید', 409);
        await assertSender(review);
        // The review is consumed before launching any work. Repeated submission cannot resend.
        reviews.delete(token);
        const job = {
            id: crypto.randomUUID(), actor: actorKey(req), tenant: key, status: 'running', total: review.selected.length,
            audience: review.audience, mode: review.mode, sent: 0, failed: 0, current: 0, skipped: review.skipped,
            startedAt: Date.now(), finishedAt: null,
        };
        jobs.set(job.id, job);
        res.status(202).json(publicJob(job));
        (async () => {
            for (const row of review.selected) {
                if (job.status === 'stopping' || !enabled()) break;
                let msg;
                try {
                    const fresh = await resolveRecipients(req, review.audience, [row.id]);
                    if (signature(fresh.selected) !== signature([row])) throw error('گیرنده تغییر کرده است؛ ارسال متوقف شد', 409);
                    const cfg = await assertSender(review);
                    const text = replaceVars(review.content, row);
                    const params = review.param ? [replaceVars(review.param, row)] : [];
                    if (review.audience === 'customers') {
                        let conv = await Conversation.findOne({ where: { customerId: row.id, status: { [Op.notIn]: ['closed', 'archived'] } } });
                        if (!conv) conv = await Conversation.create({ customerId: row.id, status: 'open', priority: 'normal', source: 'whatsapp', branchId: req.user.branchId || null });
                        msg = await Message.create({
                            conversationId: conv.id, customerId: row.id, userId: req.userId, direction: 'outgoing',
                            content: review.mode === 'cloud' ? '[Template: ' + review.tpl + '] ' + params.join(' | ') : text,
                            type: 'text', status: 'pending', timestamp: new Date(),
                            metadata: { sendSource: 'crm_panel', bulkCampaignId: job.id },
                        });
                    }
                    // Staff notifications never create Customer, Conversation or Message records.
                    const result = review.mode === 'gateway'
                        ? await gatewayPost('/api/send-message', { to: row.phone, message: text }, { cfg, timeout: 45000 })
                        : await sendWhatsAppMessageWithConfig({ to: row.phone, templateName: review.tpl, templateLanguage: review.lang, templateBodyParams: params }, cfg, { timeout: 45000 });
                    if (!result?.data?.messageId) throw error('پاسخ قطعی ارسال دریافت نشد', 502);
                    job.sent++;
                    if (msg) {
                        try { await msg.update({ status: 'sent', whatsappId: result.data.messageId }); }
                        catch (_) { job.failureReason = 'ثبت وضعیت پیام موفق در CRM ناموفق بود'; break; }
                    }
                } catch (_) {
                    job.failed++;
                    job.failureReason = 'ارسال یا اعتبارسنجی ناموفق بود؛ برای جلوگیری از ارسال تکراری، ادامه متوقف شد';
                    if (msg) await msg.update({ status: 'failed' }).catch(() => {});
                    break;
                } finally { job.current = job.sent + job.failed; }
                if (job.current < job.total) {
                    // Cancellation takes effect between messages. Never cancel or retry an in-flight send.
                    for (let elapsed = 0; elapsed < review.delay * 1000 && job.status !== 'stopping'; elapsed += 250) await pause(250);
                }
            }
            job.status = job.current === job.total && job.failed === 0 && !job.failureReason ? 'done' : 'stopped';
            job.finishedAt = Date.now();
            await logActivity({
                userId: req.userId, branchId: req.user.branchId, departmentId: req.user.departmentId,
                action: 'bulk_message_sent', entityType: 'bulk', summary: 'Bulk campaign: ' + job.sent + '/' + job.total,
                metadata: { jobId: job.id, audience: job.audience, sent: job.sent, failed: job.failed, total: job.total },
            }).catch(() => {});
        })().catch(() => { job.status = 'stopped'; job.finishedAt = Date.now(); job.failureReason = 'ارسال متوقف شد'; });
    } catch (err) { next(err); }
    finally { if (reserved) starting.delete(key); }
});

router.get('/status/:id', (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job || job.actor !== actorKey(req)) return res.status(404).json({ error: 'ارسال یافت نشد' });
    res.json(publicJob(job));
});
router.post('/stop/:id', (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job || job.actor !== actorKey(req)) return res.status(404).json({ error: 'ارسال یافت نشد' });
    if (job.status === 'running') job.status = 'stopping';
    res.json(publicJob(job));
});

module.exports = router;
