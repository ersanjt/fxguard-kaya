'use strict';

const { createHash } = require('crypto');
const { performance } = require('perf_hooks');
const { Op } = require('sequelize');
const models = require('../models');
const { getCurrentTenant, requirePanelSettingsKey } = require('../lib/tenantContext');
const { validatePolicy, localClock, excluded, consecutiveMissing, systemReminder } = require('../lib/staffAttendancePolicy');

function scope() {
    const tenant = getCurrentTenant();
    if (!tenant || !tenant.id) throw Object.assign(new Error('زمینه سازمان لازم است'), { status: 400 });
    return { tenantId: tenant.id, panelKey: requirePanelSettingsKey() };
}
function key(...parts) { return createHash('sha256').update(JSON.stringify(parts)).digest('hex'); }
function conflict() { return Object.assign(new Error('اطلاعات تغییر کرده است؛ صفحه را دوباره بارگذاری کنید.'), { status: 409 }); }
function unique(error) { return error && error.name === 'SequelizeUniqueConstraintError'; }

async function getPolicy() {
    const s = scope();
    return models.StaffAttendancePolicy.findOne({ where: { ...s, id: key(s.panelKey) } });
}

async function savePolicy(input, expectedVersion, actorId, now = new Date()) {
    const s = scope();
    const config = validatePolicy(input);
    const staff = await models.User.findAll({ where: { id: config.staffIds, isActive: true }, attributes: ['id'] });
    if (config.enabled && staff.length !== config.staffIds.length) throw Object.assign(new Error('فهرست کارکنان فعال این سازمان معتبر نیست'), { status: 400 });
    const clock = localClock(now, config.timeZone);
    // Enabling/changing rules always starts tomorrow or later; never retroactively classify staff.
    const existing = await getPolicy();
    const scheduleKeys = ['timeZone', 'deadline', 'effectiveFrom', 'staffIds', 'workdays', 'channels'];
    const restart = !existing?.config.enabled || scheduleKeys.some(k => JSON.stringify(config[k]) !== JSON.stringify(existing.config[k]));
    if (config.enabled && restart && config.effectiveFrom <= clock.date) {
        throw Object.assign(new Error('شروع پایش فعال باید از فردا یا پس از آن باشد'), { status: 400 });
    }
    const values = { config, changedBy: actorId, activatedAt: config.enabled ? (restart ? now : existing.activatedAt) : null,
        lastTickAt: config.enabled && !restart ? existing.lastTickAt : null };
    if (!existing) {
        if (expectedVersion !== 0) throw conflict();
        try { return await models.StaffAttendancePolicy.create({ ...s, ...values, id: key(s.panelKey), version: 1 }); }
        catch (e) { if (unique(e)) throw conflict(); throw e; }
    }
    const [count] = await models.StaffAttendancePolicy.update({ ...values, version: existing.version + 1 },
        { where: { ...s, id: existing.id, version: expectedVersion } });
    if (!count) throw conflict();
    return getPolicy();
}

async function evidenceForToday(policy, now, onlyUserId) {
    const p = policy.config;
    const date = localClock(now, p.timeZone).date;
    const users = await models.User.findAll({ where: { id: onlyUserId ? p.staffIds.filter(id => id === onlyUserId) : p.staffIds, isActive: true },
        attributes: ['id', 'name', 'lastLoginAt', 'lastSeenAt', 'phone', 'telegramChatId'] });
    const from = new Date(now.getTime() - 48 * 3600000);
    const ids = users.map(u => u.id);
    const [logs, attendance] = await Promise.all([
        models.ActivityLog.findAll({ where: { userId: ids, action: 'user_login', createdAt: { [Op.between]: [from, now] } }, attributes: ['userId', 'createdAt'] }),
        models.Attendance.findAll({ where: { userId: ids, date }, attributes: ['userId', 'checkInAt'] }),
    ]);
    function today(value) {
        return value && !Number.isNaN(new Date(value).getTime()) && new Date(value) <= now
            && localClock(new Date(value), p.timeZone).date === date;
    }
    return users.map(user => ({ user, present: today(user.lastSeenAt) || today(user.lastLoginAt)
        || logs.some(l => l.userId === user.id && today(l.createdAt))
        || attendance.some(a => a.userId === user.id && today(a.checkInAt)),
    exempt: excluded(p, date, user.id) }));
}

async function preview(now = new Date()) {
    const policy = await getPolicy();
    if (!policy) return { configured: false, enabled: false, data: [] };
    const rows = await evidenceForToday(policy, now);
    return { configured: true, enabled: policy.config.enabled, date: localClock(now, policy.config.timeZone).date,
        data: rows.map(({ user, present, exempt }) => ({ userId: user.id, name: user.name, present, exempt,
            telegramLinked: !!user.telegramChatId, mobileConfigured: /^\+?[1-9]\d{7,14}$/.test(String(user.phone || '').replace(/[\s()-]/g, '')) })) };
}

async function defaultSend(channel, user, text) {
    // Dedicated system transport: never use an employee sender ID or create a customer/chat.
    scope();
    if (channel === 'telegram') {
        if (!/^\d+$/.test(String(user.telegramChatId || ''))) return { state: 'unavailable' };
        const settings = await require('./panelSettingsLoader').getPanelSettings();
        // No global/env token fallback: a different tenant's bot must never be used.
        const token = String(settings.telegramBotToken || '').trim();
        if (!token) return { state: 'unavailable' };
        try {
            const result = await require('axios').post(`https://api.telegram.org/bot${token}/sendMessage`,
                { chat_id: String(user.telegramChatId), text, disable_web_page_preview: true }, { timeout: 12000 });
            const id = result.data?.ok && result.data?.result?.message_id;
            return id ? { state: 'accepted', id: String(id) } : { state: 'unknown' };
        } catch (_) {
            // Never log Axios errors: request URLs include the bot token. Never retry ambiguous requests.
            return { state: 'unknown' };
        }
    }
    const phone = String(user.phone || '').replace(/[\s()-]/g, '');
    if (!/^\+?[1-9]\d{7,14}$/.test(phone)) return { state: 'unavailable' };
    const cfg = await require('../lib/whatsappConnectionLoader').getWhatsappConnectionConfig();
    const payload = { to: phone.replace(/^\+/, ''), message: text };
    let id;
    const cloudReady = cfg.cloudEnabled && cfg.cloudAccessToken && cfg.cloudPhoneNumberId;
    if ((cfg.connectionMode === 'gateway' || !cloudReady) && cfg.gatewayEnabled !== false && cfg.gatewayUrl) {
        const result = await require('../lib/gatewayClient').gatewayPost('/api/send-message', payload, { cfg, timeout: 12000 });
        id = result.data?.messageId;
    } else if (cloudReady) {
        // Respect the provider's session/template restrictions. No fallback to another sender.
        const result = await require('../lib/whatsappCloudApi').sendMessage(payload, cfg);
        id = result.messageId;
    } else return { state: 'unavailable' };
    return id ? { state: 'accepted', id: String(id) } : { state: 'unknown' };
}

async function runForCurrentTenant({ now = new Date(), send = defaultSend } = {}) {
    const started = performance.now();
    const s = scope();
    const policy = await getPolicy();
    if (!policy || !policy.config.enabled) return { enabled: false, notices: 0 };
    const p = validatePolicy(policy.config), clock = localClock(now, p.timeZone);
    const previousTick = policy.lastTickAt && new Date(policy.lastTickAt);
    // Claim each tick by CAS, avoiding overlapping workers and stale configuration writes.
    const [claimed] = await models.StaffAttendancePolicy.update({ lastTickAt: now }, { where: {
        ...s, id: policy.id, version: policy.version, lastTickAt: policy.lastTickAt,
    } });
    if (!claimed) return { skipped: true, notices: 0 };
    const evidence = await evidenceForToday(policy, now);
    // A later login resolves only an unreviewed case, never overwrites a human decision.
    for (const { user, present, exempt } of evidence) {
        if (!present && !exempt) continue;
        await models.StaffAttendanceCase.update({ status: present ? 'present' : 'excused', presenceObserved: present,
            reason: exempt ? 'exception' : null, version: models.sequelize.literal('version + 1') },
        { where: { ...s, userId: user.id, date: clock.date, status: 'pending_review' } });
    }
    const [hour, minute] = p.deadline.split(':').map(Number);
    const deadline = hour * 60 + minute;
    // No catch-up burst after downtime, activation, or a missed day. Fail closed without a recent tick.
    if (clock.date < p.effectiveFrom || !p.workdays.includes(clock.weekday)
        || clock.minute < deadline || clock.minute >= deadline + 60 || !previousTick
        || now - previousTick > 15 * 60000 || now - previousTick < 60000
        || localClock(previousTick, p.timeZone).date !== clock.date) return { skipped: true, notices: 0 };
    const history = await models.StaffAttendanceCase.findAll({ where: { ...s, date: { [Op.lt]: clock.date } }, order: [['date', 'DESC']], limit: 500 * 366 });
    const settings = await require('./panelSettingsLoader').getPanelSettings();
    let notices = 0;
    for (const { user, present, exempt } of evidence) {
        if (present || exempt) continue;
        const consecutiveDays = consecutiveMissing(p, clock.date, user.id, history);
        const caseId = key(s.panelKey, user.id, clock.date);
        try {
            await models.StaffAttendanceCase.create({ ...s, id: caseId, userId: user.id, date: clock.date,
                consecutiveDays, reviewRequired: consecutiveDays >= p.reviewAfterDays });
        } catch (e) { if (!unique(e)) throw e; }
        for (const channel of p.channels) {
            const elapsed = performance.now() - started;
            const sendNow = new Date(now.getTime() + elapsed);
            const sendClock = localClock(sendNow, p.timeZone);
            // A slow provider must not hold the scheduler for hours or send outside today's deadline window.
            if (elapsed >= 120000 || sendClock.date !== clock.date || sendClock.minute >= deadline + 60) return { notices };
            const fresh = await getPolicy();
            if (!fresh?.config.enabled || fresh.version !== policy.version) return { notices };
            // Re-check current presence and exemptions immediately before claiming an outbound notice.
            const check = (await evidenceForToday(fresh, sendNow, user.id)).find(e => e.user.id === user.id);
            const row = await models.StaffAttendanceCase.findOne({ where: { ...s, id: caseId } });
            if (!check || check.present || check.exempt || row?.status !== 'pending_review') continue;
            let notice;
            const destination = channel === 'telegram' ? check.user.telegramChatId
                : String(check.user.phone || '').replace(/[\s()+-]/g, '');
            // Shared personal numbers/linked accounts must not receive multiple reminders for different logins.
            const recipientKey = key(s.tenantId, s.panelKey, clock.date, channel, destination || user.id);
            try {
                notice = await models.StaffAttendanceNotice.create({ ...s, id: key(caseId, channel), recipientKey, caseId, channel, senderType: 'system', state: 'started' });
            } catch (e) {
                if (!unique(e)) throw e;
                const existing = await models.StaffAttendanceNotice.findOne({ where: { ...s, caseId, channel } });
                if (!existing) {
                    try {
                        await models.StaffAttendanceNotice.create({ ...s, id: key(caseId, channel), caseId, channel,
                            recipientKey: key('shared', caseId, channel), senderType: 'system', state: 'shared_recipient' });
                    } catch (duplicate) { if (!unique(duplicate)) throw duplicate; }
                }
                continue;
            }
            // Durable 'started' precedes the provider call. A crash/timeout is NOT retried.
            let outcome;
            try { outcome = await send(channel, check.user, systemReminder(settings.siteName, consecutiveDays)); }
            catch (_) { outcome = { state: 'unknown' }; }
            const state = ['accepted', 'unavailable', 'failed'].includes(outcome?.state) ? outcome.state : 'unknown';
            await notice.update({ state, providerMessageId: outcome?.id ? String(outcome.id).slice(0, 255) : null });
            notices++;
        }
    }
    return { enabled: true, notices };
}

async function reviewCase(id, input, actorId, now = new Date()) {
    const s = scope();
    if (!['excused', 'unexcused'].includes(input.status) || !Number.isInteger(input.version)
        || !['manager_review', 'leave', 'technical', 'holiday'].includes(input.reason)) {
        throw Object.assign(new Error('وضعیت بررسی نامعتبر است'), { status: 400 });
    }
    const row = await models.StaffAttendanceCase.findOne({ where: { ...s, id } });
    if (!row) throw Object.assign(new Error('مورد یافت نشد'), { status: 404 });
    const policy = await getPolicy();
    // Today may still be in progress: adverse review is only available on a later local date.
    if (!policy || row.date >= localClock(now, policy.config.timeZone).date || row.userId === actorId) {
        throw Object.assign(new Error('بررسی نهایی از روز بعد و توسط مدیر دیگر انجام می‌شود'), { status: 400 });
    }
    const [count] = await models.StaffAttendanceCase.update({ status: input.status, reason: input.reason,
        reviewedBy: actorId, reviewedAt: now, version: input.version + 1 },
    { where: { ...s, id, status: 'pending_review', version: input.version, presenceObserved: false } });
    if (!count) throw conflict();
    return models.StaffAttendanceCase.findOne({ where: { ...s, id } });
}

module.exports = { scope, getPolicy, savePolicy, preview, runForCurrentTenant, reviewCase, defaultSend };
