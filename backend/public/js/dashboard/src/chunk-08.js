/* Optional exchange accounting. Uses the same tenant skills and staff permissions as the panel. */
var FXA = { report: null, receipts: [], requestId: null };
function fxText(fa, en, tr) { return LANG === 'en' ? en : LANG === 'tr' ? tr : fa; }
function fxHtml(value) { return escapeHtml(String(value == null ? '' : value)); }
function fxManager() { return currentUser && ['owner', 'admin'].indexOf(currentUser.role) >= 0; }
function fxError(message) {
    var el = document.getElementById('fxAccountingError');
    el.hidden = !message; el.textContent = message || '';
}
async function fxApi(url, options) {
    var res = await apiFetch('/api/fx-accounting' + url, options);
    if (!res.ok) throw new Error((res.data && res.data.error) || fxText('درخواست انجام نشد', 'Request failed', 'İstek başarısız'));
    return res.data.data;
}
function fxField(name, label, value, extra) {
    return '<label class="fx-field">' + fxHtml(label) + '<input name="' + name + '" value="' + fxHtml(value || '') + '" ' + (extra || '') + '></label>';
}
function fxAccountFields(prefix, title) {
    return '<label class="fx-field">' + fxHtml(title) + '<select name="' + prefix + 'Type"><option value="cash">' + fxText('صندوق', 'Cash', 'Kasa') + '</option><option value="bank">' + fxText('بانک', 'Bank', 'Banka') + '</option><option value="customer">' + fxText('مشتری', 'Customer', 'Müşteri') + '</option></select></label>' + fxField(prefix + 'Name', fxText('نام حساب', 'Account name', 'Hesap adı'), '', 'required maxlength="64" list="fxAccountNames"');
}
async function initFxAccounting() {
    try {
        fxError('');
        var report = await fxApi('/report');
        FXA.report = report;
        var content = document.getElementById('fxAccountingContent');
        if (!report.book) {
            content.innerHTML = '<p>' + fxText('برای شروع، ارز مبنای گزارش‌ها را تعیین کنید. این ارز پس از ایجاد دفتر ثابت می‌ماند.', 'Choose the reporting currency. It is fixed once the book is created.', 'Raporlama para birimini seçin. Defter oluşturulduktan sonra değişmez.') + '</p>' + (fxManager() ? '<form id="fxSetupForm" class="fx-form">' + fxField('baseCurrency', fxText('ارز مبنا', 'Base currency', 'Temel para birimi'), 'USD', 'required pattern="[A-Za-z]{3}" maxlength="3" dir="ltr"') + '<button class="btn-primary" type="submit">' + fxText('ایجاد دفتر', 'Create book', 'Defter oluştur') + '</button></form>' : '<p>' + fxText('مدیر سیستم باید دفتر را راه‌اندازی کند.', 'Ask the administrator to create the book.', 'Yöneticinin defteri oluşturması gerekiyor.') + '</p>');
            var setup = document.getElementById('fxSetupForm');
            if (setup) setup.onsubmit = async function(e) {
                e.preventDefault(); var btn = setup.querySelector('button'); btn.disabled = true;
                try { await fxApi('/settings', { method: 'PUT', body: JSON.stringify({ baseCurrency: setup.elements.baseCurrency.value }) }); await initFxAccounting(); } catch (err) { fxError(err.message); } finally { btn.disabled = false; }
            };
            return;
        }
        FXA.receipts = await fxApi('/receipts');
        var base = report.book.baseCurrency;
        content.innerHTML = '<div class="fx-summary"><div>' + fxText('سود امروز', 'Profit today', 'Bugünün kârı') + '<strong>' + fxHtml(report.profitToday) + ' ' + fxHtml(base) + '</strong></div><div>' + fxText('سود این ماه', 'Profit this month', 'Bu ayın kârı') + '<strong>' + fxHtml(report.profitMonth) + ' ' + fxHtml(base) + '</strong></div></div>' +
            '<p class="text-muted">' + fxText('مرز روز و ماه: UTC · میانگین موزون برای هر حساب و ارز · مقادیر ارزش‌گذاری به ارز مبنا وارد می‌شوند.', 'Day/month boundary: UTC · weighted average per account and currency · valuations use the base currency.', 'Gün/ay sınırı: UTC · hesap ve para birimi başına ağırlıklı ortalama · değerlemeler temel para birimindedir.') + '</p>' +
            '<h3>' + fxText('ثبت عملیات', 'Post operation', 'İşlem kaydet') + '</h3><form id="fxEntryForm" class="fx-form"><label class="fx-field">' + fxText('نوع عملیات', 'Operation', 'İşlem') + '<select name="kind" id="fxEntryKind">' +
            [['trade', fxText('معامله ارز', 'Currency trade', 'Döviz işlemi')], ['opening', fxText('موجودی اول دوره', 'Opening balance', 'Açılış bakiyesi')], ['receive', fxText('دریافت از مشتری', 'Customer receipt', 'Müşteriden tahsilat')], ['pay', fxText('پرداخت به مشتری', 'Customer payment', 'Müşteriye ödeme')], ['transfer', fxText('انتقال / حواله', 'Transfer / remittance', 'Transfer / havale')], ['expense', fxText('هزینه', 'Expense', 'Gider')], ['income', fxText('درآمد', 'Income', 'Gelir')]].map(function(x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join('') + '</select></label><div id="fxEntryFields" class="fx-form"></div><button class="btn-primary" type="submit">' + fxText('ثبت نهایی سند', 'Post journal entry', 'Yevmiye kaydet') + '</button></form>' +
            '<datalist id="fxAccountNames">' + report.balances.filter(function(p) { return /^(cash|bank|customer):/.test(p.account); }).map(function(p) { return '<option value="' + fxHtml(p.account.split(':').slice(1).join(':')) + '"></option>'; }).join('') + '</datalist>' +
            '<h3>' + fxText('فیش‌های واتساپ', 'WhatsApp receipts', 'WhatsApp dekontları') + '</h3><p>' + fxText('تصاویر ورودی فقط پیش‌نویس هستند. مبلغ، ارز و مشخصات را بررسی و سپس دریافت را تأیید کنید. خواندن تصویر با کلید OpenAI تنظیم‌شده انجام می‌شود.', 'Incoming images remain drafts. Review the amount, currency and details before approving. Image extraction uses the configured OpenAI key.', 'Gelen görseller taslaktır. Onaylamadan önce tutarı, para birimini ve bilgileri kontrol edin. Okuma, yapılandırılmış OpenAI anahtarıyla yapılır.') + '</p><div id="fxReceiptList"></div><div id="fxReceiptReview"></div>' +
            '<h3>' + fxText('مانده حساب‌ها به تفکیک ارز', 'Balances by currency', 'Para birimine göre bakiyeler') + '</h3><div class="fx-table-wrap"><table class="fx-table"><thead><tr>' + [fxText('حساب', 'Account', 'Hesap'), fxText('ارز', 'Currency', 'Para birimi'), fxText('مانده', 'Balance', 'Bakiye'), fxText('بهای دفتری', 'Book value', 'Defter değeri'), fxText('میانگین بها', 'Average cost', 'Ortalama maliyet')].map(function(s) { return '<th>' + s + '</th>'; }).join('') + '</tr></thead><tbody>' + report.balances.map(function(p) { return '<tr>' + [fxAccountLabel(p.account), p.currency, p.quantity, p.value, p.averageCost].map(function(v) { return '<td>' + fxHtml(v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' +
            '<h3>' + fxText('دفتر کل — ۲۰۰ سند اخیر', 'Ledger — latest 200 entries', 'Defter — son 200 kayıt') + '</h3><div class="fx-table-wrap"><table class="fx-table"><thead><tr><th>' + fxText('زمان', 'Time', 'Zaman') + '</th><th>' + fxText('شرح / حساب', 'Description / account', 'Açıklama / hesap') + '</th><th>' + fxText('ارز / مقدار', 'Currency / quantity', 'Para birimi / miktar') + '</th><th>' + fxText('بدهکار (+) / بستانکار (−) به ارز مبنا', 'Debit (+) / credit (−) in base currency', 'Temel para biriminde borç (+) / alacak (−)') + '</th></tr></thead><tbody>' + report.entries.map(function(e) { return '<tr><td>' + fxHtml(new Date(e.createdAt).toLocaleString()) + '</td><td colspan="3">' + fxHtml(e.description || fxKindLabel(e.kind)) + ' · ' + fxText('سود', 'Profit', 'Kâr') + ': ' + fxHtml(e.profit) + (e.kind !== 'reversal' ? ' <button type="button" class="btn-secondary" data-fx-reverse="' + fxHtml(e.id) + '">' + fxText('برگشت سند', 'Reverse entry', 'Kaydı ters çevir') + '</button>' : '') + '</td></tr>' + e.lines.map(function(l) { return '<tr><td></td><td>' + fxHtml(fxAccountLabel(l.account)) + '</td><td>' + fxHtml(l.currency + ' ' + l.quantity) + '</td><td dir="ltr">' + fxHtml(l.value) + '</td></tr>'; }).join(''); }).join('') + '</tbody></table></div>' + (fxManager() ? '<button type="button" id="fxExport" class="btn-secondary">' + fxText('دانلود کل دفتر (JSON)', 'Download full ledger (JSON)', 'Tüm defteri indir (JSON)') + '</button>' : '');
        document.getElementById('fxEntryKind').onchange = fxRenderEntryFields;
        document.getElementById('fxEntryForm').onsubmit = fxSubmitEntry;
        fxRenderEntryFields(); fxRenderReceipts();
        content.onclick = async function(e) {
            var btn = e.target.closest('[data-fx-reverse]');
            if (!btn || !confirm(fxText('سند معکوس ثبت شود؟ سند اصلی در دفتر باقی می‌ماند.', 'Post a reversal? The original entry stays in the ledger.', 'Ters kayıt oluşturulsun mu? Asıl kayıt defterde kalır.'))) return;
            btn.disabled = true;
            try { await fxApi('/entries', { method: 'POST', body: JSON.stringify({ kind: 'reversal', entryId: btn.dataset.fxReverse, requestId: 'reverse:' + btn.dataset.fxReverse }) }); await initFxAccounting(); } catch (err) { fxError(err.message); } finally { btn.disabled = false; }
        };
        var exportBtn = document.getElementById('fxExport');
        if (exportBtn) exportBtn.onclick = async function() {
            try {
                var res = await apiFetch('/api/fx-accounting/export');
                if (!res.ok) throw new Error((res.data || {}).error || 'Export failed');
                var url = URL.createObjectURL(new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' }));
                var a = document.createElement('a'); a.href = url; a.download = 'fx-accounting.json'; a.click(); setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
            } catch (err) { fxError(err.message); }
        };
    } catch (error) { fxError(error.message); }
}
function fxKindLabel(kind) {
    var names = { opening: fxText('موجودی اول دوره', 'Opening balance', 'Açılış bakiyesi'), trade: fxText('معامله ارز', 'Currency trade', 'Döviz işlemi'), receive: fxText('دریافت', 'Receipt', 'Tahsilat'), pay: fxText('پرداخت', 'Payment', 'Ödeme'), transfer: fxText('انتقال', 'Transfer', 'Transfer'), expense: fxText('هزینه', 'Expense', 'Gider'), income: fxText('درآمد', 'Income', 'Gelir'), reversal: fxText('برگشت سند', 'Reversal', 'Ters kayıt') };
    return names[kind] || kind;
}
function fxAccountLabel(acc) {
    var parts = acc.split(':');
    var labels = { cash: fxText('صندوق', 'Cash', 'Kasa'), bank: fxText('بانک', 'Bank', 'Banka'), customer: fxText('مشتری', 'Customer', 'Müşteri'), equity: fxText('سرمایه', 'Equity', 'Sermaye'), pnl: fxText('سود و زیان', 'P&L', 'Kâr/zarar'), fx: fxText('واسط ارزی', 'FX clearing', 'Döviz takas') };
    return (labels[parts[0]] || parts[0]) + ' / ' + (['equity', 'pnl'].indexOf(parts[0]) >= 0 ? fxKindLabel(parts[1]) : parts[0] === 'fx' ? fxText('تسویه', 'Settlement', 'Takas') : parts.slice(1).join(':'));
}
function fxRenderEntryFields() {
    var kind = document.getElementById('fxEntryKind').value;
    var html = fxAccountFields('account', fxText('حساب مبدا / دریافت', 'Source / receiving account', 'Kaynak / alıcı hesap'));
    if (kind === 'trade' || kind === 'transfer') html += fxAccountFields('to', fxText('حساب مقصد', 'Destination account', 'Hedef hesap'));
    if (kind === 'receive' || kind === 'pay') html += fxField('customerName', fxText('نام حساب مشتری', 'Customer account name', 'Müşteri hesap adı'), '', 'required maxlength="64"');
    if (kind === 'trade') {
        html += fxField('payCurrency', fxText('ارز پرداختی', 'Pay currency', 'Ödenen para birimi'), 'USD', 'required maxlength="3" dir="ltr"') + fxField('payAmount', fxText('مبلغ پرداختی', 'Pay amount', 'Ödenen tutar'), '', 'required inputmode="decimal" dir="ltr"') + fxField('receiveCurrency', fxText('ارز دریافتی', 'Receive currency', 'Alınan para birimi'), 'TRY', 'required maxlength="3" dir="ltr"') + fxField('receiveAmount', fxText('مبلغ دریافتی', 'Receive amount', 'Alınan tutar'), '', 'required inputmode="decimal" dir="ltr"');
    } else html += fxField('currency', fxText('ارز', 'Currency', 'Para birimi'), 'USD', 'required maxlength="3" dir="ltr"') + fxField('amount', fxText('مبلغ', 'Amount', 'Tutar'), '', 'required inputmode="decimal" dir="ltr"');
    if (['trade', 'opening', 'receive', 'income'].indexOf(kind) >= 0) html += fxField('baseValue', fxText('ارزش کل به ارز مبنا (برای ارز غیرمبنا)', 'Total base value (for foreign currency)', 'Toplam temel değer (yabancı para için)'), '', 'inputmode="decimal" dir="ltr"');
    html += fxField('description', fxText('شرح', 'Description', 'Açıklama'), '', 'maxlength="500"');
    document.getElementById('fxEntryFields').innerHTML = html;
    FXA.requestId = crypto.randomUUID();
}
function fxFormPayload(form) {
    var data = Object.fromEntries(new FormData(form));
    data.account = data.accountType + ':' + data.accountName.trim();
    if (data.toName) data.toAccount = data.toType + ':' + data.toName.trim();
    if (data.customerName) data.counterAccount = 'customer:' + data.customerName.trim();
    return data;
}
async function fxSubmitEntry(event) {
    event.preventDefault(); var form = event.currentTarget, btn = form.querySelector('button[type="submit"]'); btn.disabled = true;
    try {
        fxError(''); var input = fxFormPayload(form); input.requestId = FXA.requestId;
        var entry = await fxApi('/entries', { method: 'POST', body: JSON.stringify(input) });
        toast(fxText('سند ثبت شد؛ سود: ', 'Posted; profit: ', 'Kaydedildi; kâr: ') + entry.profit + ' ' + FXA.report.book.baseCurrency);
        await initFxAccounting();
    } catch (err) { fxError(err.message); } finally { btn.disabled = false; }
}
function fxRenderReceipts() {
    var box = document.getElementById('fxReceiptList');
    var pending = FXA.receipts.filter(function(d) { return d.status === 'pending'; });
    box.innerHTML = pending.length ? pending.map(function(d) {
        return '<div class="fx-receipt"><span>' + fxHtml(d.fields.amount || '—') + ' ' + fxHtml(d.fields.currency || '') + ' · ' + fxHtml(d.fields.sender || '') + ' · ' + fxHtml(({ manual: fxText('بررسی دستی', 'Manual review', 'Elle incele'), no_key: fxText('کلید هوش مصنوعی تنظیم نشده', 'AI key is missing', 'AI anahtarı yok'), read: fxText('خوانده شده؛ نیازمند تأیید', 'Read; approval required', 'Okundu; onay gerekli'), failed: fxText('خواندن ناموفق؛ دوباره تلاش کنید', 'Read failed; retry', 'Okunamadı; tekrar deneyin') })[d.extractionStatus] || d.extractionStatus) + '</span><button type="button" class="btn-secondary" data-review="' + fxHtml(d.id) + '">' + fxText('بررسی و تأیید', 'Review & approve', 'İncele ve onayla') + '</button><button type="button" class="btn-secondary" data-extract="' + fxHtml(d.id) + '">' + fxText('خواندن تصویر', 'Read image', 'Görseli oku') + '</button></div>';
    }).join('') : '<p>' + fxText('فیشی در انتظار بررسی نیست.', 'No receipts awaiting review.', 'İncelenecek dekont yok.') + '</p>';
    box.onclick = async function(e) {
        var review = e.target.closest('[data-review]'), read = e.target.closest('[data-extract]');
        if (review) fxReviewReceipt(review.dataset.review);
        if (read) {
            read.disabled = true;
            try { await fxApi('/receipts/' + read.dataset.extract + '/extract', { method: 'POST', body: '{}' }); await initFxAccounting(); } catch (err) { fxError(err.message); } finally { read.disabled = false; }
        }
    };
}
function fxReviewReceipt(id) {
    var draft = FXA.receipts.filter(function(d) { return d.id === id; })[0];
    if (!draft) return;
    var fields = draft.fields || {};
    var imageUrl = draft.imageUrl && /^\/uploads\//.test(draft.imageUrl) ? draft.imageUrl : '';
    var box = document.getElementById('fxReceiptReview');
    box.innerHTML = (imageUrl ? '<a href="' + fxHtml(imageUrl) + '" target="_blank" rel="noopener">' + fxText('مشاهده تصویر اصلی', 'View original image', 'Orijinal görseli aç') + '</a>' : '') + '<form class="fx-form" id="fxReceiptForm">' + fxAccountFields('account', fxText('حساب دریافت‌کننده', 'Receiving account', 'Alıcı hesap')) + fxField('customerName', fxText('نام حساب مشتری', 'Customer account name', 'Müşteri hesap adı'), fields.sender, 'required maxlength="64"') + fxField('amount', fxText('مبلغ تأییدشده', 'Reviewed amount', 'Kontrol edilen tutar'), fields.amount, 'required inputmode="decimal" dir="ltr"') + fxField('currency', fxText('ارز تأییدشده', 'Reviewed currency', 'Kontrol edilen para birimi'), fields.currency, 'required maxlength="3" dir="ltr"') + fxField('baseValue', fxText('ارزش کل به ارز مبنا', 'Total base value', 'Toplam temel değer'), '', 'inputmode="decimal" dir="ltr"') + fxField('sender', fxText('فرستنده', 'Sender', 'Gönderen'), fields.sender) + fxField('recipient', fxText('گیرنده', 'Recipient', 'Alıcı'), fields.recipient) + fxField('date', fxText('تاریخ روی فیش', 'Receipt date', 'Dekont tarihi'), fields.date) + fxField('trackingNumber', fxText('شماره پیگیری', 'Tracking number', 'Referans numarası'), fields.trackingNumber) + '<button type="submit" class="btn-primary">' + fxText('تأیید و ثبت نهایی دریافت', 'Approve and post receipt', 'Tahsilatı onayla ve kaydet') + '</button><button type="button" class="btn-secondary" id="fxDismissReceipt">' + fxText('این تصویر فیش نیست', 'Dismiss image', 'Görseli kapat') + '</button></form>';
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('fxDismissReceipt').onclick = async function() {
        this.disabled = true;
        try { await fxApi('/receipts/' + id + '/dismiss', { method: 'POST', body: '{}' }); await initFxAccounting(); } catch (err) { fxError(err.message); this.disabled = false; }
    };
    document.getElementById('fxReceiptForm').onsubmit = async function(e) {
        e.preventDefault(); var form = e.currentTarget, btn = form.querySelector('button'); btn.disabled = true;
        try {
            var input = fxFormPayload(form); input.kind = 'receive';
            input.receiptFields = { sender: input.sender, recipient: input.recipient, date: input.date, trackingNumber: input.trackingNumber, amount: input.amount, currency: input.currency };
            input.description = [input.sender, input.recipient, input.date, input.trackingNumber].filter(Boolean).join(' / ');
            await fxApi('/receipts/' + id + '/approve', { method: 'POST', body: JSON.stringify(input) }); await initFxAccounting();
        } catch (err) { fxError(err.message); } finally { btn.disabled = false; }
    };
}
window.initFxAccounting = initFxAccounting;
