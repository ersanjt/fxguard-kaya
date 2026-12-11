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
function customerMessageLanguage(customer, conversation) {
    const preferred = normalizeLanguage(customer && customer.customFields && customer.customFields.preferredLanguage);
    if (preferred) return preferred;
    // A group ID is not a phone number. Keep the existing group default.
    if ((conversation && conversation.metadata && conversation.metadata.isGroup) || (customer && (customer.isGroup || /@g\.us$/i.test(customer.phone || '')))) return 'fa';
    const phone = languagePhone(customer && customer.phone);
    if (/^90[2-5]\d{9}$/.test(phone)) return 'tr';
    if (/^98[1-9]\d{9}$/.test(phone)) return 'fa';
    for (const [prefix, lengths] of Object.entries(ARABIC_PREFIX_LENGTHS)) {
        if (phone.startsWith(prefix) && lengths.includes(phone.length)) return 'ar';
    }
    return 'en';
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
    const support = { fa: 'پشتیبانی', tr: 'Destek', ar: 'الدعم', en: 'Support' };
    const agent = { fa: 'کارشناس', tr: 'Temsilci', ar: 'الموظف المختص', en: 'Support agent' };
    const fields = { ...values };
    if (!fields.deptName || fields.deptName === 'پشتیبانی') fields.deptName = support[language];
    if (!fields.name || fields.name === 'کارشناس') fields.name = agent[language];
    return chooseTemplate(kind, language, configured).replace(/\{\{(name|deptName)\}\}/g, (_match, field) => String(fields[field] || ''));
}
function automaticMessageVariants(kind, customer, conversation, configured, values) {
    const localized = renderAutomaticMessage(kind, customer, conversation, configured, values);
    const legacy = renderAutomaticMessage(kind, { customFields: { preferredLanguage: 'fa' } }, null, configured, values);
    return Array.from(new Set([localized, legacy]));
}
module.exports = { customerMessageLanguage, renderAutomaticMessage, automaticMessageVariants, languagePhone };
