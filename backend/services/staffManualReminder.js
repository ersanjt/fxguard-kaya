'use strict';
const { createHash } = require('crypto');
const { User, StaffManualReminder } = require('../models');
const monitor = require('./staffAttendanceMonitor');
const { canSuperviseStaff } = require('../lib/staffSupervision');
const { isMainAdmin } = require('../lib/permissions');
const { isValidUUID } = require('../lib/validation');
const { ACTIVE_PRESENCE_STATUSES, isPresenceFresh } = require('../lib/staffPresence');
const { staffOnboarding } = require('../lib/staffOnboarding');

function fail(message, status) { return Object.assign(new Error(message), { status }); }
function canRemind(actor, user) {
    return !!actor && (actor.role === 'owner' || isMainAdmin(actor)) && !isMainAdmin(user) && canSuperviseStaff(actor, user);
}
async function target(actor, userId) {
    monitor.scope();
    if (!isValidUUID(userId)) throw fail('شناسه کارمند نامعتبر است', 400);
    const user = await User.findByPk(userId, { attributes: ['id', 'name', 'email', 'role', 'departmentId', 'isActive',
        'firstName', 'lastName', 'phone', 'totpEnabled', 'telegramChatId', 'status', 'lastSeenAt'] });
    if (!user) throw fail('کارمند یافت نشد', 404);
    if (!canRemind(actor, user)) throw fail('دسترسی به یادآوری این حساب ندارید', 403);
    return user;
}
function online(user, now) {
    return ACTIVE_PRESENCE_STATUSES.includes(user.status) && isPresenceFresh(user.lastSeenAt, now.getTime());
}
function result(row) {
    return { id: row.id, userId: row.userId, kind: row.kind, senderType: row.senderType,
        state: row.state, deliveries: row.deliveries, createdAt: row.createdAt };
}
function dailyKey(s, userId, kind, now) {
    return createHash('sha256').update(JSON.stringify([s.tenantId, s.panelKey, userId, kind, now.toISOString().slice(0, 10)])).digest('hex');
}
async function preview(actor, userId, kind, now = new Date()) {
    if (!['attendance', 'setup'].includes(kind)) throw fail('نوع یادآوری نامعتبر است', 400);
    const user = await target(actor, userId);
    const readiness = staffOnboarding(user);
    const settings = await require('./panelSettingsLoader').getPanelSettings();
    const recent = await StaffManualReminder.findOne({ where: { ...monitor.scope(), cooldownKey: dailyKey(monitor.scope(), user.id, kind, now) } });
    const org = String(settings.siteName || 'سازمان').replace(/[\r\n]/g, ' ').slice(0, 100);
    const text = kind === 'attendance'
        ? 'همکار محترم، در آخرین بررسی وضعیت آنلاین شما در سامانه مشاهده نشد. لطفاً در ساعت کاری خود وارد شوید و اگر مشکل ورود یا کار با سامانه دارید به مدیر اطلاع دهید. این پیام یادآوری است و ثبت غیبت محسوب نمی‌شود.'
        : 'همکار محترم، لطفاً پس از ورود به سامانه، از بخش «پروفایل من» نام، نام خانوادگی و شماره موبایل خود را تکمیل کنید، احراز هویت دومرحله‌ای را فعال کنید و حساب تلگرام خود را به بات سازمان متصل کنید. اگر برای راه‌اندازی نیاز به کمک دارید به مدیر اطلاع دهید.';
    return { userId: user.id, name: user.name, kind, online: online(user, now), readiness, recent: recent ? result(recent) : null,
        message: text + '\n— سیستم ' + org,
        channels: { whatsapp: readiness.phoneConfigured, telegram: readiness.telegramLinked && !!settings.telegramBotToken },
        notice: 'ارسال فقط با تأیید شما؛ روزانه حداکثر یک بار برای هر نوع یادآوری. پذیرش سرویس به معنی خوانده‌شدن نیست.' };
}
async function sendReminder(actor, input, { now = new Date(), send = monitor.defaultSend } = {}) {
    const s = monitor.scope();
    if (!input || !isValidUUID(input.requestId)) throw fail('شناسه درخواست نامعتبر است', 400);
    const user = await target(actor, input.userId);
    if (!['attendance', 'setup'].includes(input.kind)) throw fail('نوع یادآوری نامعتبر است', 400);
    const existing = await StaffManualReminder.findOne({ where: { ...s, id: input.requestId } });
    if (existing) {
        if (existing.userId !== user.id || existing.kind !== input.kind) throw fail('شناسه درخواست قبلاً استفاده شده است', 409);
        return result(existing);
    }
    const p = await preview(actor, user.id, input.kind, now);
    if (input.kind === 'attendance' && p.online) throw fail('این همکار اکنون آنلاین است؛ یادآوری عدم حضور ارسال نشد', 409);
    const cooldownKey = dailyKey(s, user.id, input.kind, now);
    let row;
    try {
        row = await StaffManualReminder.create({ ...s, id: input.requestId, cooldownKey, userId: user.id,
            requestedBy: actor.id, kind: input.kind, senderType: 'system', deliveries: { whatsapp: 'queued', telegram: 'queued' } });
    } catch (e) {
        if (e.name !== 'SequelizeUniqueConstraintError') throw e;
        const prior = await StaffManualReminder.findOne({ where: { ...s, cooldownKey } });
        if (!prior) throw fail('شناسه درخواست قبلاً استفاده شده است', 409);
        return result(prior);
    }
    for (const channel of ['whatsapp', 'telegram']) {
        const fresh = await target(actor, user.id);
        if (input.kind === 'attendance' && online(fresh, new Date(now.getTime()))) {
            await row.update({ deliveries: { ...row.deliveries, [channel]: 'skipped_online' } });
            continue;
        }
        await row.update({ deliveries: { ...row.deliveries, [channel]: 'started' } });
        let outcome;
        try { outcome = await send(channel, fresh, p.message); } catch (_) { outcome = { state: 'unknown' }; }
        const state = ['accepted', 'unavailable', 'failed'].includes(outcome?.state) ? outcome.state : 'unknown';
        await row.update({ deliveries: { ...row.deliveries, [channel]: state } });
    }
    await row.update({ state: 'completed' });
    return result(row);
}
async function getResult(actor, id) {
    if (!isValidUUID(id)) throw fail('شناسه درخواست نامعتبر است', 400);
    const row = await StaffManualReminder.findOne({ where: { ...monitor.scope(), id } });
    if (!row) throw fail('درخواست یافت نشد', 404);
    await target(actor, row.userId);
    return result(row);
}
module.exports = { preview, sendReminder, getResult, canRemind };
