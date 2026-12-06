/**
 * Kaya CRM — private Telegram identity and one-time account linking
 * @file backend/services/telegramStaffAccess.js
 * @layer backend
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
const { Op } = require('sequelize');
const { tenantAccessState } = require('../lib/tenantTrial');
const { parseSkillsColumn } = require('../lib/tenantSkills');

function privateActor(update) {
    if (!update || update.edited_message) return null;
    const callback = update.callback_query;
    const message = callback ? callback.message : update.message;
    const from = callback ? callback.from : message && message.from;
    const chat = message && message.chat;
    if (!chat || chat.type !== 'private' || !from || from.is_bot) return null;
    if (!Number.isSafeInteger(chat.id) || chat.id <= 0 || from.id !== chat.id) return null;
    return { chatId: chat.id, from, message };
}

async function accessibleTenant(models, user) {
    if (!user || user.isActive !== true || !user.tenantId) return null;
    const row = await models.Tenant.findByPk(user.tenantId);
    if (!row) return null;
    const tenant = row.get ? row.get({ plain: true }) : { ...row };
    tenant.isPlatform = tenant.slug === 'platform';
    tenant.enabledSkills = parseSkillsColumn(tenant.enabledSkills);
    return tenantAccessState(tenant).ok ? tenant : null;
}

async function linkedIdentity(models, chatId) {
    const matches = await models.User.findAll({
        where: { telegramChatId: String(chatId) }, limit: 2, skipTenantScope: true,
    });
    if (!matches.length) return { user: null, tenant: null };
    if (matches.length !== 1) return { denied: true };
    const tenant = await accessibleTenant(models, matches[0]);
    return tenant ? { user: matches[0], tenant } : { denied: true };
}

let linking = Promise.resolve();
function linkAccount(models, chatId, token) {
    const result = linking.then(async () => {
        if (!Number.isSafeInteger(chatId) || chatId <= 0 || !/^[a-f0-9]{32}$/.test(String(token || ''))) return { code: 'INVALID' };
        const user = await models.User.findOne({ where: { telegramLinkToken: token }, skipTenantScope: true });
        const tenant = await accessibleTenant(models, user);
        if (!tenant) return { code: 'INVALID' };
        const expiry = new Date(user.telegramLinkTokenExpiry).getTime();
        if (!Number.isFinite(expiry) || expiry <= Date.now()) return { code: 'EXPIRED' };
        const existing = await models.User.findAll({ where: { telegramChatId: String(chatId) }, limit: 2, skipTenantScope: true });
        if (existing.some((row) => row.id !== user.id)) return { code: 'IN_USE' };
        const [changed] = await models.User.update({
            telegramChatId: String(chatId), telegramLinkToken: null, telegramLinkTokenExpiry: null,
        }, {
            where: { id: user.id, isActive: true, telegramLinkToken: token, telegramLinkTokenExpiry: { [Op.gt]: new Date() } },
            skipTenantScope: true,
        });
        return changed === 1 ? { user, tenant } : { code: 'INVALID' };
    });
    linking = result.catch(() => {});
    return result;
}

module.exports = { privateActor, linkedIdentity, accessibleTenant, linkAccount };
