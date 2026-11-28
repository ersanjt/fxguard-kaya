/**
 * پیام فارسی رویدادهای حساب کارمند برای مالک و چت‌های تلگرام پنل.
 * رمز، کلید اتنتیکیتور و شناسهٔ چت در متن نمی‌آید.
 */
const logger = require('../config/logger');
const { getPanelSettings, getPanelAlertConfig } = require('./panelSettingsLoader');
const telegramService = require('./telegramService');
const { classifyUserAgent } = require('../lib/staffDevice');
const { ROLE_LABELS_FA } = require('./staffLifecycleDiff');

function staffName(user) {
    if (!user) return 'کارمند';
    const name = String(user.name || user.username || '').trim();
    return name || 'کارمند';
}

function staffWho(user) {
    const name = staffName(user);
    const role = ROLE_LABELS_FA[user && user.role] || '';
    return role ? `${name} (${role})` : name;
}

function changeLine(change) {
    if (!change) return '';
    if (change.key === 'password') return 'رمز عبور عوض شد';
    if (change.key === 'avatar') return 'عکس پروفایل عوض شد';
    if (change.key === 'permissions') return 'دسترسی بخش‌ها عوض شد';
    const label = String(change.label || '').trim();
    const from = change.from != null ? String(change.from) : '';
    const to = change.to != null ? String(change.to) : '';
    if (label && from && to) return `${label}: ${from} ← ${to}`;
    if (label) return `${label} عوض شد`;
    return '';
}

function formatOwnerStaffMessage(input = {}) {
    const kind = input.kind;
    const who = staffWho(input.user);
    const device = input.deviceLabel || (input.userAgent ? classifyUserAgent(input.userAgent).label : '');
    const actorName = input.actorName || (input.actor ? staffName(input.actor) : '');
    const self = actorName && actorName === staffName(input.user);

    if (kind === 'login') {
        return ['ورود به پنل', `کارمند: ${who}`, device && device !== 'نامشخص' ? `دستگاه: ${device}` : '']
            .filter(Boolean)
            .join('\n');
    }
    if (kind === 'logout') {
        return ['خروج از پنل', `کارمند: ${who}`].join('\n');
    }
    if (kind === 'password') {
        return ['تغییر رمز عبور', `کارمند: ${who}`, self || !actorName ? 'توسط: خودش' : `توسط: ${actorName}`, 'رمز جدید در این پیام نیست.'].join('\n');
    }
    if (kind === 'totp_on') return ['گوگل اتنتیکیتور روشن شد', `کارمند: ${who}`].join('\n');
    if (kind === 'totp_off') return ['گوگل اتنتیکیتور خاموش شد', `کارمند: ${who}`].join('\n');
    if (kind === 'telegram_on') return ['تلگرام وصل شد', `کارمند: ${who}`].join('\n');
    if (kind === 'telegram_off') return ['تلگرام قطع شد', `کارمند: ${who}`].join('\n');
    if (kind === 'profile') {
        const lines = (Array.isArray(input.changes) ? input.changes : []).map(changeLine).filter(Boolean);
        if (!lines.length) return '';
        const by = actorName ? (self ? 'توسط: خودش' : `توسط: ${actorName}`) : '';
        return ['تغییر حساب کارمند', `کارمند: ${who}`, ...lines, by].filter(Boolean).join('\n');
    }
    return '';
}

async function ownerChatIds(user) {
    const { User } = require('../models');
    const { Op } = require('sequelize');
    const where = {
        role: 'owner',
        isActive: true,
        telegramChatId: { [Op.ne]: null },
    };
    if (user && user.tenantId) where.tenantId = user.tenantId;
    const owners = await User.findAll({
        where,
        attributes: ['telegramChatId'],
        skipTenantScope: true,
        raw: true,
    });
    const ids = new Set();
    for (const row of owners) {
        const id = String(row.telegramChatId || '').trim();
        if (id) ids.add(id);
    }
    return ids;
}

async function notifyOwnerStaffEvent(input = {}) {
    const text = formatOwnerStaffMessage(input);
    if (!text) return { ok: false, skipped: true, reason: 'empty' };
    const settings = await getPanelSettings();
    const alert = getPanelAlertConfig(settings);
    if (alert.telegramNotifyAuthEvents === false) {
        return { ok: false, skipped: true, reason: 'auth_telegram_off' };
    }
    const ids = new Set((alert.telegramChatIds || []).map((id) => String(id).trim()).filter(Boolean));
    try {
        for (const id of await ownerChatIds(input.user)) ids.add(id);
    } catch (err) {
        logger.warn('owner telegram chat lookup failed', { error: err.message });
    }
    if (!alert.telegramBotToken || ids.size === 0) {
        return { ok: false, skipped: true, reason: 'telegram_not_configured' };
    }
    return telegramService.sendMessage(text, {
        botToken: alert.telegramBotToken,
        chatIds: [...ids],
        timeoutMs: alert.telegramTimeoutMs,
    }, { parse_mode: null });
}

function queueOwnerStaffEvent(input) {
    setImmediate(() => {
        notifyOwnerStaffEvent(input).catch((err) => {
            logger.warn('owner staff telegram failed', { error: err.message || String(err), kind: input && input.kind });
        });
    });
}

module.exports = {
    formatOwnerStaffMessage,
    notifyOwnerStaffEvent,
    queueOwnerStaffEvent,
};
