/** Optional text archive transfer; never sends to WhatsApp. */
(function () {
    'use strict';
    let a;
    const keys = ['export_chat_history', 'import_chat_history'];
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const t = (fa, en, tr) => a?.lang() === 'fa' ? fa : a?.lang() === 'tr' ? tr : en;
    const has = key => a?.user()?.permissions?.[key] === true;
    function error(code) {
        const known = {
            CHAT_MUST_BE_ASSIGNED_TO_YOU: ['مکالمه باید به خود شما تخصیص داده شده باشد.', 'The conversation must be assigned to you.', 'Konuşma size atanmış olmalıdır.'],
            CHAT_TRANSFER_PERMISSION_REQUIRED: ['مجوز انتقال تاریخچه و نمایش شماره لازم است.', 'History transfer and phone visibility permissions are required.', 'Geçmiş aktarımı ve numara görünürlüğü izinleri gerekir.'],
            CHAT_PREVIEW_EXPIRED: ['پیش‌نمایش منقضی شده؛ دوباره بررسی کنید.', 'Preview expired. Preview again.', 'Önizleme süresi doldu. Yeniden inceleyin.'],
            INVALID_CHAT_DATE: ['ترتیب تاریخ و اختلاف ساعت فایل را بررسی کنید.', 'Check the file date order and UTC offset.', 'Dosyanın tarih sırasını ve UTC farkını kontrol edin.']
        };
        return known[code] ? t(...known[code]) : t('فایل پذیرفته نشد یا دسترسی کافی نیست. حداکثر ۱ مگابایت و ۳۰۰۰ پیام؛ فایل TXT استاندارد واتساپ یا JSON پنل را انتخاب و تنظیمات تاریخ را بررسی کنید.', 'File rejected or access denied. Up to 1 MiB and 3,000 messages. Select standard WhatsApp TXT or panel JSON and check date settings.', 'Dosya reddedildi veya erişim yok. En fazla 1 MiB ve 3.000 mesaj. Standart WhatsApp TXT veya panel JSON seçin ve tarih ayarlarını kontrol edin.');
    }
    function renderPermissions(user, actor) {
        if (!actor || !(['owner', 'admin'].includes(actor.role) || actor.isMainAdmin || actor.isProtectedAdmin)) return '';
        return '<fieldset class="wa-group-permissions"><legend>' + t('انتقال اختیاری تاریخچه', 'Optional history transfer', 'İsteğe bağlı geçmiş aktarımı') + '</legend>' + keys.map((key, i) => '<label style="display:block;margin:12px 0"><input type="checkbox" data-ct-perm="' + key + '"' + (user.permissions?.[key] ? ' checked' : '') + '> ' + (i ? t('ورود تاریخچه با پیش‌نمایش', 'Import history with preview', 'Önizlemeli geçmiş aktarımı') : t('خروجی تاریخچه متنی', 'Export text history', 'Metin geçmişini dışa aktarma')) + '</label>').join('') + '<p>' + t('پیش‌فرض خاموش و اختیاری؛ کارمند فقط چت تخصیص‌یافته به خودش را با مجوز نمایش شماره منتقل می‌کند.', 'Optional and disabled by default. Employees need an assigned chat and phone visibility.', 'İsteğe bağlıdır ve varsayılan olarak kapalıdır. Çalışanların atanmış bir sohbete ve numara görünürlüğüne ihtiyacı vardır.') + '</p><button type="button" class="btn-secondary" data-ct-save="' + esc(user.id) + '">' + t('ذخیره دسترسی انتقال تاریخچه', 'Save history permissions', 'Geçmiş izinlerini kaydet') + '</button></fieldset>';
    }
    function refresh() {
        const b = document.getElementById('btnChatHistoryTransfer');
        if (b) { b.hidden = !a?.conversation() || !keys.some(has); b.textContent = t('انتقال تاریخچه', 'History transfer', 'Geçmiş aktarımı'); }
    }
    function open() {
        const id = a.conversation(); if (!id) return;
        const d = document.createElement('dialog'); d.className = 'chat-transfer-dialog';
        d.innerHTML = '<div class="chat-transfer-head"><h2>' + t('انتقال اختیاری تاریخچه', 'Optional history transfer', 'İsteğe bağlı geçmiş aktarımı') + '</h2><button type="button" class="btn-secondary" data-close aria-label="Close">×</button></div><p><bdi>' + esc(a.title()) + '</bdi></p><p>' + t('فقط در صورت نیاز؛ پیام قبلی، تخصیص و شمارنده تغییر نمی‌کند و چیزی به واتساپ ارسال نمی‌شود. فایل شخصی یا مربوط به چت دیگری را وارد نکنید.', 'Use only when needed. Existing messages, assignments and counters stay unchanged. Nothing is sent to WhatsApp. Do not import private files or another chat.', 'Yalnızca gerektiğinde kullanın. Mevcut mesajlar, atamalar ve sayaçlar değişmez. WhatsApp mesajı gönderilmez. Özel dosyaları veya başka sohbetleri aktarmayın.') + '</p>' + (has(keys[0]) ? '<button type="button" class="btn-secondary" data-export>' + t('دانلود خروجی متنی پنل (JSON)', 'Download panel text export (JSON)', 'Panel metin dışa aktarımını indir (JSON)') + '</button>' : '') + (has(keys[1]) ? '<hr><label>' + t('فایل TXT واتساپ یا JSON پنل؛ حداکثر ۱ مگابایت', 'WhatsApp TXT or panel JSON; up to 1 MiB', 'WhatsApp TXT veya panel JSON; en fazla 1 MiB') + '<input type="file" accept=".txt,.json" data-file></label><div class="chat-transfer-options"><label>' + t('ترتیب تاریخ TXT', 'TXT date order', 'TXT tarih sırası') + '<select data-order><option value="">—</option><option value="DMY">DD/MM/YYYY</option><option value="MDY">MM/DD/YYYY</option><option value="YMD">YYYY/MM/DD</option></select></label><label>' + t('اختلاف ساعت فایل با UTC به دقیقه', 'File UTC offset in minutes', 'Dosyanın dakika cinsinden UTC farkı') + '<input type="number" data-offset min="-720" max="840" step="15" placeholder="180 = UTC+03:00"></label></div><p>' + t('رسانه و ZIP پشتیبانی نمی‌شوند. برای تغییر ساعت تابستانی فایل را تقسیم کنید. متن و نام فرستندهٔ فایل تأییدنشده است.', 'Media and ZIP are unsupported. Split files across daylight-saving offset changes. File text and sender labels are unverified.', 'Medya ve ZIP desteklenmez. Yaz saati farkı değişikliklerinde dosyayı bölün. Dosya metni ve gönderen etiketleri doğrulanmamıştır.') + '</p><button type="button" class="btn-secondary" data-preview>' + t('بررسی و پیش‌نمایش', 'Check and preview', 'Kontrol et ve önizle') + '</button><div data-sample></div><label><input type="checkbox" data-confirm> ' + t('مقصد و تاریخ‌ها را بررسی کردم؛ فقط موارد جدید/نامشابه وارد شوند.', 'I checked the destination and dates; import new, dissimilar entries only.', 'Hedefi ve tarihleri kontrol ettim; yalnızca yeni, benzer olmayan kayıtları aktar.') + '</label><button type="button" class="btn-primary" data-apply disabled>' + t('ورود به همین مکالمه', 'Import into this conversation', 'Bu konuşmaya aktar') + '</button>' : '') + '<p data-status role="status" aria-live="polite"></p>';
        document.body.appendChild(d); d.showModal();
        const exportButton = d.querySelector('[data-export]');
        if (exportButton) exportButton.insertAdjacentHTML('beforebegin', '<div class="chat-transfer-options"><label>' + t('خروجی از تاریخ (اختیاری، UTC)', 'Export from date (optional, UTC)', 'Başlangıç tarihi (isteğe bağlı, UTC)') + '<input type="date" data-export-from></label><label>' + t('خروجی تا تاریخ (UTC)', 'Export until date (UTC)', 'Bitiş tarihi (UTC)') + '<input type="date" data-export-until></label></div>');
        d.querySelector('[data-close]').onclick = () => d.close(); d.addEventListener('close', () => d.remove(), { once: true });
        let input, preview, version = 0, busy = false;
        const status = s => { d.querySelector('[data-status]').textContent = s; };
        const reset = () => { version++; input = preview = null; const b = d.querySelector('[data-apply]'); if (b) b.disabled = true; const s = d.querySelector('[data-sample]'); if (s) s.textContent = ''; const c = d.querySelector('[data-confirm]'); if (c) c.checked = false; };
        const confirm = d.querySelector('[data-confirm]');
        if (confirm) confirm.addEventListener('change', () => { d.querySelector('[data-apply]').disabled = busy || !preview?.insertable || !confirm.checked; });
        d.querySelectorAll('[data-file],[data-order],[data-offset]').forEach(e => e.addEventListener('change', reset));
        const ex = d.querySelector('[data-export]');
        if (ex) ex.onclick = async () => {
            ex.disabled = true;
            try {
                const from = d.querySelector('[data-export-from]').value, until = d.querySelector('[data-export-until]').value;
                if (!!from !== !!until) { status(error('INVALID_CHAT_DATE')); return; }
                const query = from ? '?' + new URLSearchParams({ from: from + 'T00:00:00.000Z', until: until + 'T23:59:59.999Z' }) : '';
                const r = await a.api('/api/conversations/' + encodeURIComponent(id) + '/history-transfer/export' + query);
                if (!r.ok) { status(error(r.data?.code)); return; }
                const url = URL.createObjectURL(new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' }));
                const link = document.createElement('a'); link.href = url; link.download = 'chat-text-history.json'; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
                status(t('خروجی متنی دانلود شد؛ رسانه در خروجی نیست.', 'Text export downloaded; media is excluded.', 'Metin dışa aktarımı indirildi; medya dahil değildir.'));
            } catch (_) { status(error()); } finally { ex.disabled = false; }
        };
        const pv = d.querySelector('[data-preview]'); if (!pv) return;
        pv.onclick = async () => {
            if (busy) return; reset(); const generation = version; busy = true; pv.disabled = true;
            try {
                const file = d.querySelector('[data-file]').files[0];
                if (!file || file.size > 1024 * 1024 || !/\.(txt|json)$/i.test(file.name)) { status(error()); return; }
                const offset = d.querySelector('[data-offset]').value;
                const payload = { text: await file.text(), format: /\.json$/i.test(file.name) ? 'json' : 'txt', dateOrder: d.querySelector('[data-order]').value, utcOffsetMinutes: offset === '' ? null : Number(offset) };
                if (generation !== version) return;
                const r = await a.api('/api/conversations/' + encodeURIComponent(id) + '/history-transfer/preview', { method: 'POST', body: JSON.stringify(payload) });
                if (generation !== version || !d.isConnected) return;
                if (!r.ok) { status(error(r.data?.code)); return; }
                input = payload; preview = r.data;
                d.querySelector('[data-sample]').innerHTML = '<p>' + esc(t('قابل ورود: ', 'To import: ', 'Aktarılacak: ')) + r.data.insertable + ' · ' + esc(t('موجود یا مشابه: ', 'Existing or similar: ', 'Mevcut veya benzer: ')) + r.data.existingOrSimilar + '</p>' + r.data.sample.map(row => '<blockquote><bdi>' + esc(row.timestamp) + '</bdi><br><bdi>' + esc(row.sender) + '</bdi><pre>' + esc(row.content) + '</pre></blockquote>').join('');
                d.querySelector('[data-apply]').disabled = !r.data.insertable || !confirm.checked; status(t('تاریخ‌ها به UTC هستند؛ پیش‌نمایش را بررسی کنید.', 'Dates are in UTC; review the preview.', 'Tarihler UTC biçimindedir; önizlemeyi inceleyin.'));
            } catch (_) { status(error()); } finally { busy = false; pv.disabled = false; }
        };
        d.querySelector('[data-apply]').onclick = async e => {
            if (busy || !preview || !input || !d.querySelector('[data-confirm]').checked || a.conversation() !== id) return;
            busy = true; e.target.disabled = true;
            try {
                const r = await a.api('/api/conversations/' + encodeURIComponent(id) + '/history-transfer/import', { method: 'POST', body: JSON.stringify({ ...input, previewToken: preview.previewToken }) });
                reset(); status(r.ok ? t('تعداد پیام واردشده: ', 'Imported messages: ', 'İçe aktarılan mesaj: ') + r.data.inserted : error(r.data?.code));
                if (r.ok && a.conversation() === id) await a.reload(id);
            } catch (_) { reset(); status(t('نتیجه نامشخص؛ دوباره پیش‌نمایش بگیرید تا موارد مشابه رد شوند.', 'Result unknown; preview again to skip similar entries.', 'Sonuç belirsiz; benzer kayıtları atlamak için yeniden önizleyin.')); }
            finally { busy = false; }
        };
    }
    document.addEventListener('click', async e => {
        if (e.target.closest('#btnChatHistoryTransfer') && a) return open();
        const b = e.target.closest('[data-ct-save]'); if (!b || !a) return;
        const payload = {}; b.closest('fieldset').querySelectorAll('[data-ct-perm]').forEach(c => { payload[c.dataset.ctPerm] = c.checked; }); b.disabled = true;
        try { const r = await a.api('/api/users/' + encodeURIComponent(b.dataset.ctSave) + '/chat-transfer-permissions', { method: 'PUT', body: JSON.stringify(payload) }); a.toast(r.ok ? t('ذخیره شد', 'Saved', 'Kaydedildi') : r.data?.error || 'Error', !r.ok); if (r.ok) await a.refreshUser(); }
        catch (_) { a.toast(t('ذخیره تأیید نشد', 'Save not confirmed', 'Kayıt doğrulanmadı'), true); } finally { if (b.isConnected) b.disabled = false; }
    });
    window.KayaChatTransfer = { configure: adapter => { a = adapter; }, refresh, renderPermissions };
}());
