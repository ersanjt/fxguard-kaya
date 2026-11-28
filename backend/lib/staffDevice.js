/**
 * دسته‌بندی دستگاه ورود کارکنان از User-Agent.
 * رمز، توکن و شناسهٔ چت اینجا نیست.
 */

function classifyUserAgent(ua) {
    const raw = String(ua || '');
    if (!raw.trim()) return { key: 'unknown', label: 'نامشخص' };
    if (/KayaStaff-Android/i.test(raw)) return { key: 'app', label: 'اپ اندروید' };
    if (/KayaStaff-iOS/i.test(raw)) return { key: 'app', label: 'اپ آیفون' };
    if (/iPad|Tablet|SM-T|\bTab\b/i.test(raw)) return { key: 'tablet', label: 'تبلت' };
    if (/Mobile|Android|iPhone/i.test(raw)) return { key: 'mobile', label: 'موبایل' };
    if (/Windows|Macintosh|Linux|X11|CrOS/i.test(raw)) return { key: 'desktop', label: 'کامپیوتر' };
    return { key: 'other', label: 'سایر' };
}

function istanbulDayStart(now = new Date()) {
    const day = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Istanbul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(now);
    return new Date(`${day}T00:00:00+03:00`);
}

module.exports = { classifyUserAgent, istanbulDayStart };
