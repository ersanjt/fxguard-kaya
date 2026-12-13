'use strict';

const { isValidUUID } = require('./validation');

function invalid() {
    const error = new Error('تنظیمات یادآوری حضور نامعتبر است؛ روزها، ساعت، منطقه زمانی و کارکنان را مشخص کنید.');
    error.status = 400;
    return error;
}

function localClock(now, timeZone) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit',
        day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    const p = Object.fromEntries(parts.map(v => [v.type, v.value]));
    const date = `${p.year}-${p.month}-${p.day}`;
    return { date, minute: Number(p.hour) * 60 + Number(p.minute), weekday: new Date(date + 'T12:00:00Z').getUTCDay() };
}

function validDate(date) {
    return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
        && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}

function validatePolicy(input) {
    if (!input || typeof input !== 'object' || typeof input.enabled !== 'boolean') throw invalid();
    const { timeZone, deadline, effectiveFrom, staffIds, workdays, channels } = input;
    try { localClock(new Date(), timeZone); } catch (_) { throw invalid(); }
    if (typeof timeZone !== 'string' || !timeZone || !/^([01]\d|2[0-3]):[0-5]\d$/.test(deadline || '')
        || !validDate(effectiveFrom) || !Array.isArray(staffIds) || staffIds.length > 500
        || !staffIds.every(isValidUUID) || !Array.isArray(workdays) || !workdays.length
        || !workdays.every(d => Number.isInteger(d) && d >= 0 && d <= 6)
        || !Array.isArray(channels) || !channels.length || !channels.every(c => ['telegram', 'whatsapp'].includes(c))
        || !Number.isInteger(input.reviewAfterDays) || input.reviewAfterDays < 1 || input.reviewAfterDays > 30
        || (input.enabled && !staffIds.length)) throw invalid();
    const exceptions = input.exceptions || [];
    if (!Array.isArray(exceptions) || exceptions.length > 500 || !exceptions.every(e => e
        && validDate(e.from) && validDate(e.to) && e.to >= e.from
        && (e.userId === null || staffIds.includes(e.userId))
        && ['leave', 'holiday', 'technical'].includes(e.reason))) throw invalid();
    return { enabled: input.enabled, timeZone, deadline, effectiveFrom,
        staffIds: [...new Set(staffIds)], workdays: [...new Set(workdays)], channels: [...new Set(channels)],
        reviewAfterDays: input.reviewAfterDays,
        exceptions: exceptions.map(e => ({ from: e.from, to: e.to, userId: e.userId, reason: e.reason })) };
}

function excluded(policy, date, userId) {
    return policy.exceptions.some(e => date >= e.from && date <= e.to && (!e.userId || e.userId === userId));
}

function previousDate(date) {
    return new Date(Date.parse(date + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
}

// Only observed working days count; a monitoring gap breaks the streak.
function consecutiveMissing(policy, date, userId, cases) {
    let count = 1;
    for (let d = previousDate(date), n = 0; n < 366 && d >= policy.effectiveFrom; d = previousDate(d), n++) {
        const weekday = new Date(d + 'T12:00:00Z').getUTCDay();
        if (excluded(policy, d, userId)) break;
        if (!policy.workdays.includes(weekday)) continue;
        const row = cases.find(c => c.date === d && c.userId === userId);
        if (!row || row.presenceObserved || row.status === 'excused' || row.status === 'present') break;
        count++;
    }
    return count;
}

function systemReminder(org, days) {
    const period = days === 1 ? 'امروز' : `${days} روز کاری متوالی`;
    return `همکار محترم، برای ${period} ورود یا فعالیتی از شما در سامانه ثبت نشده است. اگر مرخصی هستید یا مشکل دسترسی دارید، لطفاً به مدیر اطلاع دهید. این یادآوری به معنی تأیید غیبت غیرموجه نیست.\n— سیستم ${String(org || 'سازمان').replace(/[\r\n]/g, ' ').slice(0, 100)}`;
}

module.exports = { validatePolicy, localClock, validDate, excluded, consecutiveMissing, systemReminder };
