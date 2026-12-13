'use strict';

// A country prefix is a default, never proof of a customer's preferred language.
const TEMPLATES = {
    fa: {
        department: 'شما به دپارتمان {{deptName}} وصل شدید. به زودی پاسخگوی شما خواهیم بود.',
        employee: '{{name}} از دپارتمان {{deptName}} الان به شما وصل شده و پاسخ می‌دهد.',
        ended: 'گفتگوی شما با کارشناس {{name}} از دپارتمان {{deptName}} به پایان رسید. در صورت نیاز دوباره برای ما پیام بفرستید.',
    },
    tr: {
        department: '{{deptName}} departmanına bağlandınız. En kısa sürede size yardımcı olacağız.',
        employee: '{{deptName}} departmanından {{name}} sizinle ilgileniyor.',
        ended: '{{deptName}} departmanından {{name}} ile görüşmeniz sona erdi. Yardıma ihtiyacınız olursa bize tekrar yazabilirsiniz.',
    },
    ar: {
        department: 'تم توصيلك بقسم {{deptName}}. سنساعدك في أقرب وقت ممكن.',
        employee: 'يتولى {{name}} من قسم {{deptName}} مساعدتك الآن.',
        ended: 'انتهت محادثتك مع {{name}} من قسم {{deptName}}. يمكنك مراسلتنا مجددًا إذا احتجت إلى المساعدة.',
    },
    en: {
        department: 'You are now connected to {{deptName}}. We will assist you shortly.',
        employee: '{{name}} from {{deptName}} is now assisting you.',
        ended: 'Your conversation with {{name}} from {{deptName}} has ended. Please message us again if you need assistance.',
    },
};
const ARABIC_PREFIX_LENGTHS = {
    20: [12], 212: [12], 213: [12], 216: [11], 218: [12], 222: [11],
    249: [12], 252: [11, 12], 253: [11], 269: [10], 235: [11],
    961: [10, 11], 962: [12], 963: [12], 964: [13],
    965: [11], 966: [12], 967: [12], 968: [11], 970: [12],
    971: [12], 973: [11], 974: [11],
};
function normalizeLanguage(value) {
    if (typeof value !== 'string') return null;
    const lang = value.trim().toLowerCase().split(/[-_]/)[0];
    return Object.hasOwn(TEMPLATES, lang) ? lang : null;
}
function languagePhone(value) {
    let raw = String(value || '').trim();
    if (/@lid\b|^lid@|@g\.us\b/i.test(raw)) return '';
    raw = raw.replace(/@(c\.us|s\.whatsapp\.net)$/i, '');
    raw = raw.replace(/[۰-۹]/g, ch => String(ch.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, ch => String(ch.charCodeAt(0) - 0x0660));
    if (!/^[+\d\s().-]+$/.test(raw)) return '';
    const digits = raw.replace(/[\s().-]/g, '').replace(/^\+/, '').replace(/^00/, '');
    return /^[1-9]\d{7,14}$/.test(digits) ? digits : '';
}
function fields(value) {
    if (typeof value === 'string') { try { return JSON.parse(value) || {}; } catch (_) { return {}; } }
    return value && typeof value === 'object' ? value : {};
}
function languageLids(customer, conversation) {
    const cf = fields(customer && customer.customFields);
    const meta = fields(conversation && conversation.metadata);
    const values = [cf.whatsappLid, meta.whatsappLid];
    for (const v of [customer && customer.phone, meta.whatsappChatId]) {
        if (/@lid$|^lid@/i.test(String(v || ''))) values.push(v);
    }
    return [...new Set(values.map(v => String(v || '').trim().replace(/^lid@/i, '').replace(/@lid$/i, ''))
        .filter(v => /^\d{8,20}$/.test(v)))];
}
function customerMessageLanguage(customer, conversation) {
    const cf = fields(customer && customer.customFields);
    const meta = fields(conversation && conversation.metadata);
    const preferred = normalizeLanguage(cf.preferredLanguage);
    if (preferred) return preferred;
    // A group ID is not a phone number. Keep the existing group default.
    if (meta.isGroup || cf.isGroup || (customer && (customer.isGroup || /@g\.us$/i.test(customer.phone || '')))) return 'fa';
    const phone = languagePhone(customer && customer.phone);
    // A bare LID can look like an E.164 phone, even starting with 98 or 90.
    // Its explicitly recorded identity wins over a prefix-shaped coincidence.
    if (!phone || languageLids(customer, conversation).includes(phone)) return null;
    if (/^90[2-5]\d{9}$/.test(phone)) return 'tr';
    if (/^98[1-9]\d{9}$/.test(phone)) return 'fa';
    for (const [prefix, lengths] of Object.entries(ARABIC_PREFIX_LENGTHS)) {
        if (phone.startsWith(prefix) && lengths.includes(phone.length)) return 'ar';
    }
    return 'en';
}
async function resolveLanguageCustomer(customer, conversation, lookup) {
    if (customerMessageLanguage(customer, conversation)) return customer;
    const lids = languageLids(customer, conversation);
    if (lids.length !== 1 || typeof lookup !== 'function') return customer;
    const chatId = lids[0] + '@lid';
    try {
        const result = await lookup(chatId);
        const phone = languagePhone(result && result.phone);
        const ownPhone = languagePhone(fields(conversation && conversation.metadata).linkedGatewayNumber);
        if (!result || result.verified !== true || result.chatId !== chatId || !phone || phone === lids[0] || phone === ownPhone) return customer;
        // Ephemeral rendering context only: never replace/merge stored identity.
        return { phone, customFields: fields(customer && customer.customFields) };
    } catch (_) { return customer; }
}
function chooseTemplate(kind, lang, configured) {
    const fallback = TEMPLATES[lang][kind];
    if (!fallback) throw new Error('Unknown automatic message kind');
    const raw = typeof configured === 'string' ? configured.trim() : '';
    if (!raw || Object.values(TEMPLATES).some(pack => pack[kind] === raw)) return fallback;
    if (raw.startsWith('{')) {
        try {
            const translations = JSON.parse(raw);
            if (translations && typeof translations === 'object' && !Array.isArray(translations)) {
                const translated = translations[lang];
                return typeof translated === 'string' && translated.trim() ? translated.trim() : fallback;
            }
        } catch (_) { /* A legacy literal template may begin with a placeholder. */ }
    }
    // Preserve deliberately configured custom text. Language maps can override it explicitly.
    return raw;
}
function renderAutomaticMessage(kind, customer, conversation, configured, values = {}) {
    const language = customerMessageLanguage(customer, conversation);
    if (!language) return null;
    const support = { fa: 'پشتیبانی', tr: 'Destek', ar: 'الدعم', en: 'Support' };
    const agent = { fa: 'کارشناس', tr: 'Temsilci', ar: 'الموظف المختص', en: 'Support agent' };
    const fields = { ...values };
    if (!fields.deptName || fields.deptName === 'پشتیبانی') fields.deptName = support[language];
    if (!fields.name || fields.name === 'کارشناس') fields.name = agent[language];
    return chooseTemplate(kind, language, configured).replace(/\{\{(name|deptName)\}\}/g, (_match, field) => String(fields[field] || ''));
}
function automaticMessageVariants(kind, customer, conversation, configured, values) {
    const localized = renderAutomaticMessage(kind, customer, conversation, configured, values);
    if (!localized) return [];
    const previousLanguages = Object.keys(TEMPLATES).map(lang => renderAutomaticMessage(kind, { customFields: { preferredLanguage: lang } }, null, configured, values));
    return Array.from(new Set([localized, ...previousLanguages]));
}
module.exports = { customerMessageLanguage, resolveLanguageCustomer, renderAutomaticMessage, automaticMessageVariants, languagePhone };
