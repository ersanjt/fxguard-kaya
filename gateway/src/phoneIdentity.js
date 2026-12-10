'use strict';

// Cache-only identity lookup. Never contacts WhatsApp, reads messages, or merges contacts.
function phoneDigits(value) {
    const text = String(value || '')
        .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 1776))
        .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632))
        .trim();
    if (!/^[+\d\s().-]+$/.test(text)) return '';
    const digits = text.replace(/\D/g, '').replace(/^00/, '');
    return /^[1-9]\d{7,14}$/.test(digits) ? digits : '';
}

function cachedPhoneIdentity(rows, query) {
    const phone = phoneDigits(query);
    if (!phone) return { phone: '', chatIds: [] };
    const ids = new Set();
    for (const row of rows || []) {
        if (!row || row.isGroup || phoneDigits(row.phone) !== phone) continue;
        const id = String(row.id || '');
        if (/^\d{8,20}@lid$/.test(id)) ids.add(id);
        else if (id === phone + '@c.us' || id === phone + '@s.whatsapp.net') ids.add(id);
        // Do not infer identity from the request, display name, or an unverified lid hint.
        if (ids.size >= 8) break;
    }
    return { phone, chatIds: [...ids] };
}

module.exports = { cachedPhoneIdentity, phoneDigits };
