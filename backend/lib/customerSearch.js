'use strict';

const { Op, fn, col, where } = require('sequelize');

function numericSearch(value) {
    const text = String(value || '')
        .replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 1776))
        .replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632))
        .trim();
    if (!/^[+\d\s().-]+$/.test(text)) return '';
    return text.replace(/\D/g, '').replace(/^00/, '');
}

async function cachedPhoneAliases(phone) {
    if (!/^[1-9]\d{7,14}$/.test(phone)) return [];
    try {
        // Use this request's tenant connection only, never the platform fallback.
        const { getPanelSettingsKey } = require('./tenantContext');
        if (!getPanelSettingsKey()) return [];
        const { getWhatsappConnectionConfig, gatewayGet } = require('./gatewayClient');
        const cfg = await getWhatsappConnectionConfig();
        if (cfg.gatewayEnabled !== true || !cfg.gatewayUrl) return [];
        const result = await gatewayGet('/api/chats/phone-identity?phone=' + encodeURIComponent(phone), { cfg, timeout: 1500 });
        const data = result.data;
        if (!data || data.phone !== phone || !Array.isArray(data.chatIds)) return [];
        return [...new Set(data.chatIds.slice(0, 8).filter(id => typeof id === 'string' &&
            (/^\d{8,20}@lid$/.test(id) || id === phone + '@c.us' || id === phone + '@s.whatsapp.net'))
            .flatMap(id => [id, id.split('@')[0]]))];
    } catch (_) {
        // Offline/older gateways retain ordinary stored-number and name search.
        return [];
    }
}

async function buildCustomerSearchWhere(value, { includeEmail = false, alias = '', lookupPhone = false } = {}) {
    const term = String(value || '').replace(/[%_\\]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!term) return null;
    const alternatives = ['name', 'phone', ...(includeEmail ? ['email'] : [])]
        .map(key => ({ [key]: { [Op.like]: '%' + term + '%' } }));
    const digits = numericSearch(term);
    if (digits.length >= 3 && digits.length <= 15) {
        let phoneColumn = col(alias ? alias + '.phone' : 'phone');
        for (const separator of [' ', '+', '-', '(', ')', '.']) phoneColumn = fn('replace', phoneColumn, separator, '');
        alternatives.push(where(phoneColumn, { [Op.like]: '%' + digits + '%' }));
        if (lookupPhone) {
            const aliases = await cachedPhoneAliases(digits);
            if (aliases.length) alternatives.push({ phone: { [Op.in]: aliases } });
        }
    }
    return { [Op.or]: alternatives };
}

module.exports = { buildCustomerSearchWhere, numericSearch };
