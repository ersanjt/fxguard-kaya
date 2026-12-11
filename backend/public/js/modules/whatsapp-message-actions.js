/** Accessible message correction controls; server remains the authorization authority.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
(function () {
    'use strict';
    let adapter;
    const messages = new Map();
    const esc = value => String(value || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const text = (fa, en, tr) => adapter?.lang() === 'fa' ? fa : adapter?.lang() === 'tr' ? (tr || en) : en;
    function systemAdmin(user) { return !!user && (['owner', 'admin'].includes(user.role) || user.isMainAdmin || user.isProtectedAdmin); }
    function render(message, context) {
        messages.set(message.id, { message, ...context });
        if (messages.size > 2000) messages.delete(messages.keys().next().value);
        const meta = message.metadata || {};
        if (meta.waRevokedForEveryone) return '<span class="wa-message-state">' + text('حذف برای همه تأیید شد', 'Deleted for everyone', 'Herkesten silindi') + '</span>';
        const edited = meta.waEditedAt ? '<span class="wa-message-state">' + text('ویرایش‌شده', 'Edited', 'Düzenlendi') + '</span>' : '';
        const user = context.user;
        if (!user || message.direction !== 'outgoing' || !message.userId || message.isAutoReply ||
            (!systemAdmin(user) && message.userId !== user.id)) return edited;
        const mutation = meta.waMutation;
        const button = (action, label) => '<button type="button" class="wa-message-action" data-wa-action="' + action + '" data-message-id="' + esc(message.id) + '">' + esc(label) + '</button>';
        if (mutation && ['pending', 'unknown'].includes(mutation.state)) return edited + button('status', text('بررسی نتیجه', 'Check result', 'Sonucu kontrol et'));
        const age = Date.now() - new Date(message.timestamp).getTime();
        const disabled = (label, reason) => '<button type="button" class="wa-message-action wa-message-action-unavailable" disabled title="' + esc(reason) + '" aria-label="' + esc(label + ': ' + reason) + '">' + esc(label) + '</button>';
        const permissionReason = text('این مجوز برای حساب واردشده فعال نیست؛ مدیر سیستم باید آن را برای همین حساب ذخیره کند.', 'This permission is off for the signed-in account. A system administrator must save the grant for this account.');
        let commonReason = '';
        if (meta.sendSource !== 'crm_panel') commonReason = text('منشأ ارسال این پیام از پنل قابل تأیید نیست.', 'This message cannot be verified as a panel send.');
        else if (!['sent', 'delivered', 'read'].includes(message.status) || !message.whatsappId) commonReason = text('ارسال این پیام هنوز در واتساپ تأیید نشده است.', 'WhatsApp delivery has not been confirmed.');
        else if (String(message.whatsappId).startsWith('wamid.') || meta.sentViaTemplate) commonReason = text('این اتصال از اصلاح این پیام پشتیبانی نمی‌کند.', 'This connection does not support correcting this message.');
        else if (!Number.isFinite(age) || age < 0) commonReason = text('زمان ارسال پیام قابل تأیید نیست.', 'The send time cannot be verified.');
        let controls = edited;
        const editLabel = text('ویرایش', 'Edit', 'Düzenle');
        const revokeLabel = text('حذف برای همه', 'Delete for everyone', 'Herkesten sil');
        const editReason = user.permissions?.edit_whatsapp_messages !== true ? permissionReason : commonReason ||
            (age >= 900000 ? text('مهلت ویرایش ۱۵ دقیقه‌ای این پیام گذشته است.', 'The 15-minute edit window has ended.') :
                message.type !== 'text' || message.hasMedia ? text('ویرایش فقط برای پیام متنی پشتیبانی می‌شود.', 'Only text messages can be edited.') : '');
        const revokeReason = user.permissions?.revoke_whatsapp_messages !== true ? permissionReason : commonReason ||
            (age >= 172800000 ? text('مهلت حذف برای همهٔ این پیام گذشته است.', 'The delete-for-everyone window has ended.') : '');
        controls += editReason ? disabled(editLabel, editReason) : button('edit', editLabel);
        controls += revokeReason ? disabled(revokeLabel, revokeReason) : button('revoke', revokeLabel);
        return controls;
    }
    function renderPermissions(user, actor) {
        if (!systemAdmin(actor)) return '';
        return '<section class="user-edit-perm-group wa-action-grants" data-wa-user-id="' + esc(user.id) + '">' +
            '<h4>' + text('اصلاح پیام‌های واتساپ', 'WhatsApp message corrections', 'WhatsApp mesaj düzeltmeleri') + '</h4>' +
            '<p>' + text('پیش‌فرض خاموش؛ کارشناس فقط پیام خودش را اصلاح می‌کند. مدیر دارای دسترسی می‌تواند پیام سایر کارکنان را هم اصلاح کند.',
                'Off by default. Staff can correct their own panel messages; an authorized system administrator can also correct other staff messages.') + '</p>' +
            '<p>' + text('نقش مالک یا مدیریت کاربران به‌تنهایی این دو مجوز را فعال نمی‌کند. تیک‌ها را برای حسابی که با آن وارد مکالمات می‌شوید انتخاب کنید و «ذخیره دسترسی اصلاح پیام» را بزنید.',
                'Owner/user-management access does not enable these grants. Select them for the account used in conversations, then click Save message permissions.') + '</p>' +
            ['edit_whatsapp_messages', 'revoke_whatsapp_messages'].map((key, i) =>
                '<label class="user-edit-perm-item"><input type="checkbox" data-wa-permission="' + key + '"' + (user.permissions?.[key] === true ? ' checked' : '') + '><span>' +
                (i === 0 ? text('ویرایش متن تا ۱۵ دقیقه', 'Edit text within 15 minutes', '15 dakika içinde düzenle') : text('حذف برای همه تا دو روز، با تأیید', 'Delete for everyone within two days, with confirmation', 'İki gün içinde onayla herkesten sil')) + '</span></label>').join('') +
            '<button type="button" class="btn-secondary" data-wa-save-permissions>' + text('ذخیره دسترسی اصلاح پیام', 'Save message permissions', 'Mesaj izinlerini kaydet') + '</button></section>';
    }
    function dialogFor(entry, action) {
        const dialog = document.createElement('dialog');
        dialog.className = 'wa-message-dialog';
        dialog.setAttribute('data-wa-kind', action);
        dialog.setAttribute('aria-labelledby', 'waActionDialogTitle');
        dialog.innerHTML = '<form method="dialog"><h3 id="waActionDialogTitle"></h3><p class="wa-action-conversation"></p><pre class="wa-action-preview"></pre><p class="wa-action-warning"></p>' +
            (action === 'edit' ? '<label>' + text('متن جایگزین', 'Replacement text', 'Yeni metin') + '<textarea maxlength="4000" rows="6" required></textarea></label>' : '') +
            '<p class="wa-action-result" role="status"></p><div class="wa-action-buttons"><button type="button" class="btn-secondary wa-action-cancel" data-wa-cancel>' + text('انصراف', 'Cancel', 'Vazgeç') + '</button><button type="submit" class="btn-primary"></button></div></form>';
        const isDelete = action === 'revoke';
        dialog.querySelector('h3').textContent = isDelete ? text('تأیید حذف پیام برای همه', 'Confirm deletion for everyone', 'Herkesten silmeyi onayla') : action === 'edit' ? text('ویرایش پیام واتساپ', 'Edit WhatsApp message', 'WhatsApp mesajını düzenle') : text('بررسی نتیجه عملیات', 'Check operation result', 'İşlem sonucunu kontrol et');
        dialog.querySelector('.wa-action-conversation').textContent = text('مکالمه: ', 'Conversation: ', 'Sohbet: ') + (entry.conversationName || entry.conversationId);
        dialog.querySelector('pre').textContent = entry.message.content || text('پیوست', 'Attachment', 'Ek');
        dialog.querySelector('.wa-action-warning').textContent = isDelete ? text('این اقدام حذف برای همه را از واتساپ درخواست می‌کند. نسخه‌های ذخیره‌شده یا اعلان‌ها ممکن است باقی بمانند. ادامه می‌دهید؟',
            'This requests deletion for everyone in WhatsApp. Saved copies or notifications may remain. Continue?') : action === 'edit' ? text('مهلت ویرایش از زمان ارسال اصلی ۱۵ دقیقه است؛ امضای فرستنده حفظ می‌شود.', 'Editing is limited to 15 minutes from the original send time; the sender signature is preserved.') : text('این بررسی پیام را دوباره ارسال، ویرایش یا حذف نمی‌کند.', 'Checking does not resend, edit or delete the message again.');
        if (action === 'edit') dialog.querySelector('textarea').value = entry.message.content || '';
        const submit = dialog.querySelector('[type="submit"]');
        submit.textContent = isDelete ? text('بله، حذف برای همه', 'Yes, delete for everyone', 'Evet, herkesten sil') : action === 'edit' ? text('ثبت ویرایش', 'Save edit', 'Düzenlemeyi kaydet') : text('بررسی نتیجه', 'Check result', 'Sonucu kontrol et');
        dialog.querySelector('[data-wa-cancel]').onclick = () => dialog.close();
        dialog.addEventListener('close', () => dialog.remove(), { once: true });
        let submitting = false;
        dialog.querySelector('form').addEventListener('submit', async event => {
            event.preventDefault();
            if (submitting) return;
            submitting = true; submit.disabled = true;
            const message = entry.message;
            const operationId = action === 'status' ? message.metadata?.waMutation?.id : crypto.randomUUID();
            const root = '/api/conversations/' + encodeURIComponent(entry.conversationId) + '/messages/' + encodeURIComponent(message.id) + '/actions/';
            try {
                const result = await adapter.api(root + (action === 'status' ? operationId : action), action === 'status' ? {} : {
                    method: 'POST', body: JSON.stringify({ operationId, expectedUpdatedAt: message.updatedAt,
                        confirmForEveryone: isDelete, content: dialog.querySelector('textarea')?.value })
                });
                if (result.data?.state === 'confirmed') {
                    adapter.toast(text('عملیات در واتساپ تأیید شد', 'WhatsApp confirmed the operation', 'WhatsApp işlemi onayladı'));
                    dialog.close();
                } else {
                    dialog.querySelector('.wa-action-result').textContent = result.data?.error || text('نتیجه تأیید نشده است؛ مکالمه را تازه‌سازی و «بررسی نتیجه» را انتخاب کنید.', 'Result not confirmed. Refresh the conversation and choose Check result.');
                    if (!result.data?.state && result.data?.code) { submitting = false; submit.disabled = false; }
                }
                if (adapter.conversation() === entry.conversationId) await adapter.reload(entry.conversationId);
            } catch (_) {
                dialog.querySelector('.wa-action-result').textContent = text('ارتباط قطع شد؛ نتیجه را از «بررسی نتیجه» پیگیری کنید.', 'Connection interrupted. Use Check result before attempting another action.');
            }
        });
        document.body.appendChild(dialog);
        dialog.showModal();
        (dialog.querySelector('textarea') || dialog.querySelector('[data-wa-cancel]')).focus();
    }
    document.addEventListener('click', async event => {
        if (!adapter) return;
        const button = event.target.closest('[data-wa-action]');
        if (button) {
            event.preventDefault(); event.stopPropagation();
            const entry = messages.get(button.dataset.messageId);
            if (!entry || entry.conversationId !== adapter.conversation()) return;
            if (document.querySelector('.wa-message-dialog')) return;
            dialogFor(entry, button.dataset.waAction);
        }
        const save = event.target.closest('[data-wa-save-permissions]');
        if (save) {
            const group = save.closest('[data-wa-user-id]');
            if (!group || save.disabled) return;
            const permissions = {};
            group.querySelectorAll('[data-wa-permission]').forEach(input => { permissions[input.dataset.waPermission] = input.checked; });
            save.disabled = true;
            try {
                const result = await adapter.api('/api/users/' + encodeURIComponent(group.dataset.waUserId) + '/message-actions', { method: 'PUT', body: JSON.stringify(permissions) });
                if (!result.ok) return adapter.toast(result.data?.error || text('ذخیره انجام نشد', 'Save failed'), true);
                await adapter.refreshUser();
                adapter.toast(text('دسترسی اصلاح پیام ذخیره شد', 'Message permissions saved', 'Mesaj izinleri kaydedildi'));
            } catch (_) { adapter.toast(text('ذخیره انجام نشد؛ دوباره بررسی کنید', 'Save failed; check and try again'), true); }
            finally { save.disabled = false; }
        }
    // Existing dashboard modals stop bubbling at their inner panel. Handle these
    // scoped controls during capture so saving also works inside those modals.
    }, true);
    window.KayaMessageActions = { configure(value) { adapter = value; }, render, renderPermissions };
})();
