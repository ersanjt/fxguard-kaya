/** Permission-gated contact, connection and group controls. No automatic remote retries. */
(function () {
    'use strict';
    let a;
    const keys = ['create_customers', 'delete_customers', 'manage_whatsapp_numbers', 'create_whatsapp_groups', 'add_whatsapp_group_members', 'remove_whatsapp_group_members'];
    const labels = [
        ['افزودن مخاطب', 'Add contacts', 'Kişi ekleme'], ['حذف مخاطب با حفظ سوابق', 'Remove contacts, keep history', 'Geçmişi koruyarak kişi kaldırma'],
        ['مدیریت شماره‌های متصل', 'Manage connected numbers', 'Bağlı numaraları yönetme'], ['ساخت گروه واتساپ', 'Create WhatsApp groups', 'WhatsApp grubu oluşturma'],
        ['افزودن عضو به گروه', 'Add group members', 'Gruba üye ekleme'], ['حذف عضو از گروه', 'Remove group members', 'Gruptan üye çıkarma']
    ];
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const t = (fa, en, tr) => a?.lang() === 'fa' ? fa : a?.lang() === 'tr' ? tr || en : en;
    function has(key) { return a?.user()?.permissions?.[key] === true; }
    function admin(u) { return u && (['owner', 'admin'].includes(u.role) || u.isMainAdmin || u.isProtectedAdmin); }
    function renderPermissions(u, actor) {
        if (!admin(actor)) return '';
        return '<fieldset class="wa-group-permissions"><legend>' + t('مخاطبان، شماره‌ها و گروه‌ها', 'Contacts, numbers and groups', 'Kişiler, numaralar ve gruplar') + '</legend>' + keys.map((k, i) => '<label style="display:block;margin:12px 0"><input type="checkbox" data-cg-perm="' + k + '"' + (u.permissions?.[k] ? ' checked' : '') + '> ' + esc(t(...labels[i])) + '</label>').join('') + '<p>' + t('مدیریت اعضا به دسترسی نمایش شماره و مدیر بودن خط متصل در خود گروه هم نیاز دارد.', 'Member management also requires phone visibility and the connected number to be a group administrator.', 'Üye yönetimi için numara görünürlüğü ve bağlı numaranın grup yöneticisi olması da gerekir.') + '</p><button type="button" class="btn-secondary" data-cg-save="' + esc(u.id) + '">' + t('ذخیره این دسترسی‌ها', 'Save these permissions', 'Bu izinleri kaydet') + '</button></fieldset>';
    }
    function dialog(title, body) {
        const d = document.createElement('dialog'); d.className = 'wa-message-dialog wa-group-dialog';
        d.innerHTML = '<form><h3>' + esc(title) + '</h3><div data-content>' + body + '</div><p data-error role="status"></p><div class="wa-message-dialog-actions"><button type="button" class="wa-message-cancel" data-close>' + t('بستن', 'Close', 'Kapat') + '</button></div></form>';
        document.body.appendChild(d); d.querySelector('form').onsubmit = e => e.preventDefault();
        d.querySelector('[data-close]').onclick = () => d.close(); d.addEventListener('close', () => d.remove(), { once: true }); d.showModal(); return d;
    }
    const notice = () => t('عملیات با شمارهٔ واتساپ متصل انجام می‌شود و ممکن است به اعضا اعلان بدهد. دعوت خصوصی خودکار ارسال نمی‌شود.', 'Actions use the connected WhatsApp number and may notify members. No automatic private invitations are sent.', 'İşlemler bağlı WhatsApp numarasıyla yapılır ve üyelere bildirim gidebilir. Otomatik özel davet gönderilmez.');
    function message(code) {
        const known = {
            GROUP_ADMIN_REQUIRED: ['شمارهٔ متصل مدیر این گروه نیست.', 'The connected number is not a group administrator.'],
            GROUP_CHANGED: ['اعضا یا مدیران تغییر کرده‌اند؛ گروه را دوباره باز کنید.', 'Membership changed. Reopen the group.'],
            GROUP_PERMISSION_REQUIRED: ['مجوز مدیریت گروه و نمایش شماره‌ها لازم است.', 'Group management and phone visibility permissions are required.'],
            CHECK_PREVIOUS_RESULT: ['ابتدا نتیجهٔ عملیات قبلی را بررسی کنید.', 'Check the previous operation first.'],
            MEMBER_NOT_ADDED: ['عضو اضافه نشد؛ محدودیت حریم خصوصی یا عضویت را بررسی کنید.', 'Member was not added. Check privacy or membership restrictions.'],
            QR_CONNECTION_REQUIRED: ['این قابلیت به اتصال QR فعال نیاز دارد.', 'An active QR connection is required.']
        };
        return known[code] ? t(...known[code]) : t('عملیات تأیید نشد: ', 'Action was not confirmed: ', 'İşlem doğrulanmadı: ') + String(code || 'CHECK_RESULT');
    }
    async function check(d, id) {
        const r = await a.api('/api/conversations/group-operations/' + encodeURIComponent(id));
        showResult(d, r.ok ? r.data : { state: 'unknown', code: r.data?.code, operationId: id });
    }
    function showResult(d, r) {
        const box = d.querySelector('[data-content]');
        box.innerHTML = '<p>' + esc(r.state === 'confirmed' ? t('عملیات در واتساپ تأیید شد. برای نمایش گروه جدید، فهرست گروه‌ها را همگام کنید.', 'Confirmed in WhatsApp. Sync groups to display a new group.', 'WhatsApp işlemi doğruladı. Yeni grubu görmek için grupları eşitleyin.') : message(r.code)) + '</p>';
        if (r.state === 'confirmed' && r.participants?.length) box.innerHTML += '<ul>' + r.participants.map(p => '<li><bdi>' + esc(p.phone) + '</bdi>: ' + (p.added ? '✓' : t('اضافه نشد', 'Not added', 'Eklenmedi')) + '</li>').join('') + '</ul>';
        if (!['confirmed', 'rejected'].includes(r.state)) {
            box.innerHTML += '<p>' + t('درخواست تکرار نمی‌شود؛ فقط نتیجه بررسی خواهد شد.', 'The request will not be repeated; only its result will be checked.', 'İstek tekrarlanmaz; yalnızca sonucu kontrol edilir.') + '</p><button type="button" class="btn-secondary" data-check>' + t('بررسی نتیجه', 'Check result', 'Sonucu kontrol et') + '</button>';
            box.querySelector('[data-check]').onclick = async e => { e.target.disabled = true; try { await check(d, r.operationId); } finally { if (e.target.isConnected) e.target.disabled = false; } };
        }
    }
    async function submit(d, payload) {
        const id = crypto.randomUUID();
        d.querySelectorAll('button').forEach(b => { if (!b.hasAttribute('data-close')) b.disabled = true; });
        try {
            const r = await a.api('/api/conversations/group-operations', { method: 'POST', body: JSON.stringify({ ...payload, operationId: id }) });
            showResult(d, r.ok ? r.data : { state: r.status === 400 || r.status === 403 ? 'rejected' : 'unknown', code: r.data?.code, operationId: id });
        } catch (_) { showResult(d, { state: 'unknown', operationId: id }); }
    }
    async function pending() {
        const r = await a.api('/api/conversations/group-operations');
        if (!r.ok) { a.toast(message(r.data?.code), true); return true; }
        if (r.data.length) {
            const d = dialog(t('عملیات قبلی', 'Previous operation', 'Önceki işlem'), ''); await check(d, r.data[0].operationId); return true;
        }
        return false;
    }
    async function create() {
        if (!has('create_whatsapp_groups') || await pending()) return;
        const d = dialog(t('ساخت گروه', 'Create group', 'Grup oluştur'), '<p>' + notice() + '</p><label>' + t('نام گروه', 'Group name', 'Grup adı') + '<input name="title" maxlength="100" required></label><label>' + t('شماره‌ها با کد کشور؛ هر خط یک شماره، حداکثر ۱۰ عضو', 'International numbers, one per line, up to 10 members', 'Ülke kodlu numaralar; satır başına bir, en fazla 10 üye') + '<textarea name="phones" rows="5" dir="ltr" required></textarea></label><label><input type="checkbox" data-confirm> ' + t('ساخت گروه و اعلان به اعضا را تأیید می‌کنم', 'I confirm creating the group and notifying its members', 'Grup oluşturmayı ve üyelere bildirim gitmesini onaylıyorum') + '</label><button type="button" class="btn-primary" data-create>' + t('ساخت گروه', 'Create group', 'Grup oluştur') + '</button>');
        d.querySelector('[data-create]').onclick = () => {
            if (!d.querySelector('form').reportValidity() || !d.querySelector('[data-confirm]').checked) return;
            const phones = d.querySelector('[name=phones]').value.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            if (phones.length > 10) { d.querySelector('[data-error]').textContent = t('حداکثر ۱۰ شماره', 'Up to 10 numbers', 'En fazla 10 numara'); return; }
            submit(d, { action: 'create', title: d.querySelector('[name=title]').value.trim(), phones });
        };
    }
    async function members() {
        const conversationId = a.conversation();
        if (!a.isGroup() || await pending()) return;
        const d = dialog(t('مدیریت اعضای گروه', 'Manage group members', 'Grup üyelerini yönet'), t('در حال بررسی…', 'Checking…', 'Kontrol ediliyor…'));
        const r = await a.api('/api/conversations/' + encodeURIComponent(conversationId) + '/group');
        if (!r.ok) { d.querySelector('[data-content]').textContent = message(r.data?.code); return; }
        const s = r.data;
        d.querySelector('[data-content]').innerHTML = '<p>' + notice() + '</p>' + (!s.connectedAdmin ? '<p role="status">' + message('GROUP_ADMIN_REQUIRED') + '</p>' : '') + '<ul class="wa-group-members">' + s.members.map((p, i) => '<li><bdi>' + esc(p.name || p.id.replace(/@.*/, '')) + '</bdi> ' + (p.admin ? t('مدیر', 'Admin', 'Yönetici') : '') + (p.self ? ' · ' + t('خط متصل', 'Connected number', 'Bağlı numara') : '') + (s.connectedAdmin && has('remove_whatsapp_group_members') && !p.self && !p.owner ? '<button type="button" class="btn-secondary" data-remove="' + i + '">' + t('حذف عضو', 'Remove member', 'Üyeyi çıkar') + '</button>' : '') + '</li>').join('') + '</ul>' + (s.connectedAdmin && has('add_whatsapp_group_members') ? '<label>' + t('شماره عضو جدید با کد کشور', 'New member international number', 'Yeni üyenin ülke kodlu numarası') + '<input name="phone" dir="ltr" inputmode="tel"></label><button type="button" class="btn-primary" data-add>' + t('افزودن عضو', 'Add member', 'Üye ekle') + '</button>' : '');
        function confirmAction(payload, label) {
            const c = dialog(label, '<p>' + esc(label) + '</p><p>' + notice() + '</p><button type="button" class="btn-primary" data-go>' + t('بله، تأیید می‌کنم', 'Yes, confirm', 'Evet, onaylıyorum') + '</button>');
            c.querySelector('[data-go]').onclick = () => { d.close(); submit(c, { ...payload, conversationId, expectedVersion: s.version }); };
        }
        d.querySelectorAll('[data-remove]').forEach(b => { b.onclick = () => confirmAction({ action: 'remove', memberId: s.members[Number(b.dataset.remove)].id }, t('حذف این عضو از گروه؟', 'Remove this member from the group?', 'Bu üye gruptan çıkarılsın mı?')); });
        const add = d.querySelector('[data-add]'); if (add) add.onclick = () => { const phone = d.querySelector('[name=phone]').value.trim(); if (phone) confirmAction({ action: 'add', phone }, t('افزودن به گروه: ', 'Add to group: ', 'Gruba ekle: ') + phone); };
    }
    function refresh() {
        document.querySelectorAll('#btnAddWhatsappStandby, #btnSaveWhatsappConnection, #whatsappNumberFailoverEnabled').forEach(b => { b.disabled = !has('manage_whatsapp_numbers'); });
        const newGroup = document.getElementById('btnCreateWaGroup');
        if (newGroup) { newGroup.hidden = !has('create_whatsapp_groups'); newGroup.textContent = t('ساخت گروه', 'Create group', 'Grup oluştur'); }
        const group = document.getElementById('btnManageWaGroup');
        if (group) { group.hidden = !a?.isGroup() || !['add_whatsapp_group_members', 'remove_whatsapp_group_members'].some(has); group.textContent = t('اعضای گروه', 'Group members', 'Grup üyeleri'); }
    }
    document.addEventListener('click', async e => {
        if (e.target.closest('#btnCreateWaGroup')) return create();
        if (e.target.closest('#btnManageWaGroup')) return members();
        const save = e.target.closest('[data-cg-save]');
        if (!save || !a) return;
        const p = {}; save.closest('fieldset').querySelectorAll('[data-cg-perm]').forEach(b => { p[b.dataset.cgPerm] = b.checked; });
        save.disabled = true;
        try { const r = await a.api('/api/users/' + encodeURIComponent(save.dataset.cgSave) + '/contact-group-permissions', { method: 'PUT', body: JSON.stringify(p) }); a.toast(r.ok ? t('ذخیره شد', 'Saved', 'Kaydedildi') : r.data?.error || 'Error', !r.ok); if (r.ok) await a.refreshUser(); }
        finally { if (save.isConnected) save.disabled = false; }
    }, true);
    window.KayaGroupManagement = { configure: adapter => { a = adapter; }, renderPermissions, refresh };
}());
