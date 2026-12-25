                        const name = (data.userName || '').trim() || tt('کاربر', 'User', 'Kullanıcı');
                        toast(name + tt(' دعوت را رد کرد', ' declined the invite', ' daveti reddetti'));
                    });
                    socket.on('call_end', function(data) {
                        if (data && isSameCallThread(data.threadId)) endInternalCall();
                    });
                    socket.on('call_reject', function(data) {
                        if (data && isSameCallThread(data.threadId)) { hideInternalCallModal(); internalCallPendingOffer = null; internalCallIsIncoming = false; toast(t('call_rejected')); }
                    });
                    socket.on('unanswered_alert', function(data) {
                        playNotificationSound('alert');
                        const cust = (data.customer && (typeof customerUiName === 'function' ? customerUiName(data.customer) : (data.customer.name || ''))) || tt('مشتری', 'Customer', 'Müşteri');
                        const mins = data.minutesWaiting || 0;
                        const waitStr = mins < 60 ? (mins + tt(' دقیقه', ' min', ' dk')) : (mins < 1440 ? (Math.floor(mins / 60) + tt(' ساعت', ' hr', ' sa')) : (Math.floor(mins / 1440) + tt(' روز', ' days', ' gün')));
                        const msg = tt('مکالمه بدون پاسخ: ', 'Unanswered: ', 'Cevapsız: ') + cust + ' — ' + waitStr;
                        toast(msg, 8000);
                        const active = document.querySelector('.nav-link.active');
                        if (active && active.getAttribute('data-page') === 'conversations') debouncedLoadConversations(400);
                    });
                    socket.on('conversation_escalated', function(data) {
                        playNotificationSound('alert');
                        const cust = (data.customer && (typeof customerUiName === 'function' ? customerUiName(data.customer) : (data.customer.name || ''))) || tt('مشتری', 'Customer', 'Müşteri');
                        const dept = data.department || tt('پشتیبانی', 'Support', 'Destek');
                        const msg = tt('ارجاع: ', 'Escalated: ', 'Yönlendirildi: ') + cust + tt(' به ', ' to ', ' → ') + dept;
                        toast(msg, 10000);
                        const active = document.querySelector('.nav-link.active');
                        if (active && active.getAttribute('data-page') === 'conversations') debouncedLoadConversations(400);
                    });
                    socket.on('important_announcement', function(data) {
                        playNotificationSound('alert');
                        window._lastImportantAnnouncementId = data.id;
                        const a = { id: data.id, title: data.title, body: data.body, fromUser: data.fromUser, targetType: 'all', targetId: null, createdAt: new Date().toISOString() };
                        showAnnouncementModal(a);
                        loadAnnouncements();
                        loadGeneralAnnouncementsMarquee();
                        if (typeof updateNavBadges === 'function') updateNavBadges();
                    });
                    socket.on('main_admin_critical_alert', function(data) {
                        try {
                            playNotificationSound('alert');
                            const sev = (data && data.severity) || 'ALERT';
                            const title = (data && data.title) || tt('هشدار سیستم', 'System alert', 'Sistem uyarısı');
                            const body = String((data && data.body) || '').replace(/\n/g, ' ').trim();
                            const preview = body.length > 160 ? body.slice(0, 160) + '…' : body;
                            const msg = sev + ': ' + title + (preview ? ' — ' + preview : '');
                            toast(msg, 14000);
                        } catch (e) {}
                    });
                    socket.on('connect_error', function() { socket = null; });
                }
            } catch (e) { socket = null; }
        }
        function disconnectSocket() {
            if (socket) { socket.disconnect(); socket = null; }
        }
        let navBadgeRefreshInterval = null;
        function startNavBadgeRefresh() {
            if (navBadgeRefreshInterval) return;
            if (typeof fetchWhatsappHeaderStatus === 'function') fetchWhatsappHeaderStatus();
            navBadgeRefreshInterval = setInterval(function() {
                if (!hasStaffAuth()) return;
                fetchDashboardStats().then(function(res) {
                    if (res.ok && res.data) updateNavBadges(res.data);
                }).catch(function(){});
                if (typeof fetchWhatsappHeaderStatus === 'function') fetchWhatsappHeaderStatus();
            }, 120000);
        }
        function stopNavBadgeRefresh() { if (navBadgeRefreshInterval) { clearInterval(navBadgeRefreshInterval); navBadgeRefreshInterval = null; } }
        let callRingtoneInterval = null;
        let callRingtoneCtx = null;
        function showDesktopNotification(data, sounded) {
            try {
                if (!('Notification' in window) || Notification.permission === 'denied') return;
                if (Notification.permission === 'default') { Notification.requestPermission(function(p) { if (p === 'granted' && data) showDesktopNotification(data, sounded); }); return; }
                const cust = (data.customer && (typeof customerUiName === 'function' ? customerUiName(data.customer) : (data.customer.name || ''))) || tt('مشتری', 'Customer', 'Müşteri');
                let preview = (data.message && data.message.content) ? String(data.message.content).slice(0, 80) : '';
                if (preview.length >= 80) preview += '…';
                const notifIcon = typeof resolvePanelFaviconHref === 'function' ? resolvePanelFaviconHref(PANEL_BRANDING_STATE || {}) : '/brand/kaya-favicon-32.png';
                const n = new Notification(tt('پیام جدید از ', 'New message from ', 'Yeni mesaj: ') + cust, { body: preview || tt('پیام واتساپ', 'WhatsApp message', 'WhatsApp mesajı'), icon: notifIcon, silent: !!sounded });
                n.onclick = function() { window.focus(); n.close(); if (data.conversationId) { showPage('conversations'); setTimeout(function() { openChat(data.conversationId, cust, typeof customerUiPhone === 'function' ? customerUiPhone(data.customer) : '', data.customer && data.customer.profilePic); }, 200); } };
            } catch (e) {}
        }

        // Each note is [frequency in Hz, offset in seconds, duration in seconds].
        const notificationTones = {
            conversation: [[880, 0, 0.32]],
            internal: [[523.25, 0, 0.10], [659.25, 0.12, 0.12]],
            alert: [[784, 0, 0.14], [659.25, 0.15, 0.14], [523.25, 0.30, 0.28]]
        };
        let notificationAudio = null;
        function prepareNotificationAudio() {
            try {
                if (!notificationAudio || notificationAudio.state === 'closed') {
                    notificationAudio = new (window.AudioContext || window.webkitAudioContext)();
                }
                if (notificationAudio.state !== 'running') notificationAudio.resume().catch(function() {});
            } catch (e) {}
        }
        document.addEventListener('click', prepareNotificationAudio, { once: true });
        document.addEventListener('keydown', prepareNotificationAudio, { once: true });

        function playNotificationSound(kind) {
            prepareNotificationAudio();
            const ctx = notificationAudio;
            // Avoid queuing old notifications while autoplay is blocked.
            if (!ctx || ctx.state !== 'running') return false;
            try {
                const now = ctx.currentTime;
                for (const [frequency, offset, duration] of notificationTones[kind]) {
                    const start = now + offset;
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    osc.connect(gain);
                    gain.connect(ctx.destination);
                    osc.frequency.value = frequency;
                    osc.type = 'sine';
                    gain.gain.setValueAtTime(0, start);
                    gain.gain.linearRampToValueAtTime(0.06, start + 0.015);
                    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
                    osc.start(start);
                    osc.stop(start + duration);
                }
                return true;
            } catch (e) { return false; }
        }
        function playCallRingtone() {
            stopCallRingtone();
            try {
                const ctx = new (window.AudioContext || window.webkitAudioContext)();
                callRingtoneCtx = ctx;
                const playTone = function() {
                    if (!callRingtoneCtx) return;
                    const c = callRingtoneCtx;
                    const melody = [{ f: 523.25, t: 0 }, { f: 659.25, t: 0.12 }, { f: 783.99, t: 0.24 }, { f: 1046.5, t: 0.36 }];
                    const t0 = c.currentTime;
                    melody.forEach(function(n, i) {
                        const osc = c.createOscillator();
                        const osc2 = c.createOscillator();
                        const gain = c.createGain();
                        osc.type = 'sine';
                        osc2.type = 'sine';
                        osc.frequency.value = n.f;
                        osc2.frequency.value = n.f * 1.25;
                        osc.connect(gain);
                        osc2.connect(gain);
                        gain.connect(c.destination);
                        const st = t0 + n.t;
                        gain.gain.setValueAtTime(0, st);
                        gain.gain.linearRampToValueAtTime(0.06, st + 0.02);
                        gain.gain.exponentialRampToValueAtTime(0.001, st + 0.22);
                        osc.start(st);
                        osc.stop(st + 0.22);
                        osc2.start(st);
                        osc2.stop(st + 0.22);
                    });
                };
                playTone();
                callRingtoneInterval = setInterval(playTone, 2000);
            } catch (e) {}
        }
        function stopCallRingtone() {
            if (callRingtoneInterval) { clearInterval(callRingtoneInterval); callRingtoneInterval = null; }
            callRingtoneCtx = null;
        }
        function playCallConnected() {
            stopCallRingtone();
            try {
                const ctx = new (window.AudioContext || window.webkitAudioContext)();
                const osc1 = ctx.createOscillator();
                const osc2 = ctx.createOscillator();
                const osc3 = ctx.createOscillator();
                const gain = ctx.createGain();
                osc1.type = 'sine';
                osc2.type = 'sine';
                osc3.type = 'sine';
                osc1.frequency.value = 523.25;
                osc2.frequency.value = 659.25;
                osc3.frequency.value = 783.99;
                osc1.connect(gain);
                osc2.connect(gain);
                osc3.connect(gain);
                gain.connect(ctx.destination);
                const t = ctx.currentTime;
                gain.gain.setValueAtTime(0, t);
                gain.gain.linearRampToValueAtTime(0.08, t + 0.04);
                gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
                osc1.start(t);
                osc1.stop(t + 0.4);
                osc2.start(t);
                osc2.stop(t + 0.4);
                osc3.start(t);
                osc3.stop(t + 0.4);
            } catch (e) {}
        }
        function isImageExt(name) { return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name || ''); }
        function isPdfExt(name) { return /\.pdf$/i.test(name || ''); }
        function isVideoExt(name) { return /\.(mp4|webm|mov)$/i.test(name || ''); }
        function isAudioExt(name) { return /\.(mp3|ogg|wav|m4a|aac|oga|opus)$/i.test(name || ''); }
        function internalAttachmentKind(a) {
            const hay = String((a && a.name) || '') + ' ' + String((a && a.url) || '').split('?')[0];
            if (isImageExt(hay)) return 'image';
            if (isVideoExt(hay)) return 'video';
            if (isAudioExt(hay)) return 'audio';
            if (isPdfExt(hay)) return 'pdf';
            return 'file';
        }
        function isInternalPlaceholderContent(content) {
            const c = String(content || '').trim();
            return !c || c === '(پیوست)' || c === '(Attachment)' || c === '(Ek)';
        }
        function renderInternalAttachment(a) {
            const allowDl = a.allowDownload !== false;
            const name = a.name || t('file');
            let fullUrl = (a.url && a.url.startsWith('/')) ? (window.API || '') + a.url : a.url;
            fullUrl = ensureHttpsUrl(fullUrl);
            const safeUrl = escapeHtml(fullUrl);
            const safeName = escapeHtml(name);
            const kind = internalAttachmentKind(a);
            const viewOnlyCls = allowDl ? '' : ' internal-att-viewonly';
            const viewOnlyBadge = allowDl ? '' : '<span class="internal-att-badge">' + (LANG === 'fa' ? 'فقط نمایش' : (LANG === 'tr' ? 'Sadece görüntüleme' : 'View only')) + '</span>';
            const saveLabel = LANG === 'fa' ? 'ذخیره' : (LANG === 'tr' ? 'Kaydet' : 'Save');
            const dlLink = allowDl ? '<a href="' + safeUrl + '" target="_blank" rel="noopener noreferrer" class="internal-att-dl" download="' + safeName + '">' + saveLabel + '</a>' : '';
            const noCtx = allowDl ? '' : ' oncontextmenu="return false;"';
            if (kind === 'image') {
                const img = '<img src="' + safeUrl + '" alt="' + safeName + '" loading="lazy"' + (allowDl ? '' : ' class="internal-att-nosave"') + noCtx + ' onerror="this.onerror=null;this.style.display=\'none\';var f=this.closest(\'.internal-att\');if(f){var s=f.querySelector(\'.internal-att-fallback\');if(s)s.style.display=\'inline\';}">';
                const media = allowDl
                    ? '<a href="' + safeUrl + '" target="_blank" rel="noopener noreferrer" class="internal-att-image-link">' + img + '</a>'
                    : img;
                return '<div class="internal-att internal-att-image' + viewOnlyCls + '">' + media + '<span class="internal-att-fallback" style="display:none;">🖼 ' + safeName + '</span>' + viewOnlyBadge + '</div>';
            }
            if (kind === 'video') {
                const vAttrs = allowDl ? '' : ' controlsList="nodownload noplaybackrate" disablepictureinpicture';
                return '<div class="internal-att internal-att-video' + viewOnlyCls + '"><video src="' + safeUrl + '" controls preload="metadata" playsinline' + vAttrs + noCtx + '></video>' + dlLink + viewOnlyBadge + '</div>';
            }
            if (kind === 'audio') {
                const aAttrs = allowDl ? '' : ' controlsList="nodownload noplaybackrate"';
                return '<div class="internal-att internal-att-audio' + viewOnlyCls + '"><audio src="' + safeUrl + '" controls preload="metadata"' + aAttrs + noCtx + '></audio>' + dlLink + viewOnlyBadge + '</div>';
            }
            if (kind === 'pdf') {
                return '<div class="internal-att internal-att-pdf' + viewOnlyCls + '"><iframe src="' + safeUrl + (allowDl ? '' : '#toolbar=0') + '" class="internal-att-pdf-frame" title="' + safeName + '"' + noCtx + '></iframe>' + dlLink + viewOnlyBadge + '</div>';
            }
            if (allowDl) {
                return '<div class="internal-att internal-att-file"><a href="' + safeUrl + '" target="_blank" rel="noopener noreferrer" class="internal-att-file-link">📎 ' + safeName + '</a></div>';
            }
            return '<div class="internal-att internal-att-file' + viewOnlyCls + '"><span class="internal-att-file-name">📎 ' + safeName + '</span>' + viewOnlyBadge + '</div>';
        }
        function internalMessageInnerHtml(m) {
            const atts = (m && m.attachments && m.attachments.length) ? m.attachments : [];
            const attHtml = atts.map(renderInternalAttachment).join('');
            const showText = !isInternalPlaceholderContent(m && m.content) || atts.length === 0;
            return (showText ? '<div>' + linkifyMessageContent((m && m.content) || '') + '</div>' : '') + attHtml;
        }
        function buildInternalMessageHtml(m, me, clustered) {
            const isOut = String(m.fromUserId) === String(me);
            const avatarHtml = clustered ? '<span class="msg-avatar" aria-hidden="true"></span>' : internalMsgAvatarHtml(m.fromUser);
            const nameBit = (!isOut && !clustered && m.fromUser && m.fromUser.name) ? (escapeHtml(m.fromUser.name) + ' · ') : '';
            const timeStr = nameBit + (m.createdAt ? fmtTZ(m.createdAt, 'time') : '');
            const day = (typeof internalDayKey === 'function') ? internalDayKey(m.createdAt) : '';
            return '<div class="msg ' + (isOut ? 'out' : 'in') + (clustered ? ' is-clustered' : '') + '" data-from="' + escapeHtml(String(m.fromUserId || '')) + '" data-day="' + escapeHtml(day) + '">' + avatarHtml + '<div class="msg-body">' + internalMessageInnerHtml(m) + '<div class="time">' + timeStr + '</div></div></div>';
        }
        let internalChatStickBottom = true;
        function updateInternalChatJumpBtn() {
            const list = document.getElementById('internalChatMessages');
            const jump = document.getElementById('internalChatJumpLatest');
            if (!jump) return;
            if (!list || internalChatStickBottom) jump.setAttribute('hidden', '');
            else jump.removeAttribute('hidden');
        }
        function bindInternalChatScroll() {
            const list = document.getElementById('internalChatMessages');
            if (!list || list._internalScrollBound) return;
            list._internalScrollBound = true;
            list.addEventListener('scroll', function() {
                const gap = list.scrollHeight - list.scrollTop - list.clientHeight;
                internalChatStickBottom = gap < 72;
                updateInternalChatJumpBtn();
            }, { passive: true });
        }
        function scrollInternalChatToBottom(force) {
            const list = document.getElementById('internalChatMessages');
            if (!list) return;
            if (!force && !internalChatStickBottom) { updateInternalChatJumpBtn(); return; }
            list.scrollTop = list.scrollHeight;
            internalChatStickBottom = true;
            updateInternalChatJumpBtn();
        }
        function toggleInternalFileOption() {
            if (typeof updateInternalFileChip === 'function') { updateInternalFileChip(); return; }
            const fi = document.getElementById('internalChatFile');
            const opt = document.getElementById('internalChatFileOption');
            if (opt) opt.style.display = (fi && fi.files && fi.files[0]) ? 'inline' : 'none';
        }
        function appendInternalMessage(m) {
            const list = document.getElementById('internalChatMessages');
            if (!list || !currentInternalThreadId) return;
            const emptyEl = list.querySelector('.empty');
            if (emptyEl) emptyEl.remove();
            const me = (currentUser && currentUser.id) || '';
            const last = list.querySelector('.msg:last-of-type');
            const day = (typeof internalDayKey === 'function') ? internalDayKey(m.createdAt) : '';
            const lastDay = last ? last.getAttribute('data-day') : '';
            const clustered = !!(last && last.getAttribute('data-from') === String(m.fromUserId || '') && lastDay === day);
            var html = '';
            if (day && day !== lastDay && typeof formatInternalDayLabel === 'function') {
                html += '<div class="internal-chat-day-sep"><span>' + escapeHtml(formatInternalDayLabel(m.createdAt)) + '</span></div>';
            }
            html += buildInternalMessageHtml(m, me, clustered);
            list.insertAdjacentHTML('beforeend', html);
            scrollInternalChatToBottom(String(m.fromUserId) === String(me));
        }
        const STAFF_ACTIVITY_INTERVAL_VISIBLE = 15000;
        const STAFF_ACTIVITY_INTERVAL_HIDDEN = 30000;
        function startStaffActivityLive() {
            if (staffActivityInterval) clearInterval(staffActivityInterval);
            const ms = (typeof document !== 'undefined' && document.hidden) ? STAFF_ACTIVITY_INTERVAL_HIDDEN : STAFF_ACTIVITY_INTERVAL_VISIBLE;
            staffActivityInterval = setInterval(loadStaffActivity, ms);
            if (typeof document !== 'undefined' && document.addEventListener) {
                document.removeEventListener('visibilitychange', _staffActivityVisibilityHandler);
                document.addEventListener('visibilitychange', _staffActivityVisibilityHandler);
            }
        }
        function _staffActivityVisibilityHandler() {
            if (!staffActivityInterval) return;
            clearInterval(staffActivityInterval);
            const ms = document.hidden ? STAFF_ACTIVITY_INTERVAL_HIDDEN : STAFF_ACTIVITY_INTERVAL_VISIBLE;
            staffActivityInterval = setInterval(loadStaffActivity, ms);
        }
        function stopStaffActivityLive() {
            if (staffActivityInterval) { clearInterval(staffActivityInterval); staffActivityInterval = null; }
            if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', _staffActivityVisibilityHandler);
            staffActivityAttendanceInitDone = false;
        }

        function doHeaderSearch() {
            const inp = document.getElementById('headerSearch');
            const modalInp = document.getElementById('headerSearchModalInput');
            const q = (inp && inp.value) ? inp.value.trim() : ((modalInp && modalInp.value) ? modalInp.value.trim() : '');
            if (!q) return;
            const active = document.querySelector('.nav-link.active');
            const page = active ? active.getAttribute('data-page') : '';
            const canConv = typeof canAccessSection === 'function' ? canAccessSection('conversations') : false;
            const canCust = typeof canAccessSection === 'function' ? canAccessSection('customers') : false;
            const closeModal = typeof closeHeaderSearchPopup === 'function' ? closeHeaderSearchPopup : function() {};
            if (page === 'customers' && canCust) {
                const el = document.getElementById('customerSearch');
                if (el) el.value = q;
                showPage('customers');
                if (typeof loadCustomers === 'function') loadCustomers();
                closeModal();
            } else if ((page === 'conversations' || !canCust) && canConv) {
                const el = document.getElementById('convSearch');
                if (el) el.value = q;
                showPage('conversations');
                if (typeof loadConversations === 'function') loadConversations();
                closeModal();
            } else if (canCust) {
                const el = document.getElementById('customerSearch');
                if (el) el.value = q;
                showPage('customers');
                if (typeof loadCustomers === 'function') loadCustomers();
                closeModal();
            } else {
                toast(LANG === 'en' ? 'Search is not available for your role.' : 'جستجو برای نقش شما در دسترس نیست.', true);
            }
        }

        function toast(msg, isErr) {
            const el = document.getElementById('toast');
            if (!el) return;
            el.textContent = msg;
            el.className = 'toast' + (isErr ? ' err' : '');
            el.style.display = 'block';
            setTimeout(function() { el.style.display = 'none'; }, 3500);
        }

        function setLoading(listId, count) {
            const list = document.getElementById(listId);
            if (!list) return;
            const isTicketList = listId === 'ticketList';
            const isCustomerList = listId === 'customerList';
            let html = '';
            for (let i = 0; i < (count || 5); i++) {
                if (isTicketList) html += '<div class="ticket-card ticket-card-skeleton"><div class="ticket-card-body"><div class="loading-skeleton" style="height:12px;width:80px;margin-bottom:8px;"></div><div class="loading-skeleton" style="height:16px;width:90%;margin-bottom:6px;"></div><div class="loading-skeleton" style="height:12px;width:60%;"></div></div><div class="ticket-card-badges"><span class="loading-skeleton" style="height:24px;width:50px;border-radius:8px;"></span><span class="loading-skeleton" style="height:24px;width:60px;border-radius:8px;"></span></div></div>';
                else if (isCustomerList) html += '<div class="customer-card customer-card-skeleton"><div class="loading-skeleton" style="width:18px;height:18px;border-radius:4px;flex-shrink:0;"></div><div class="loading-skeleton" style="width:44px;height:44px;border-radius:12px;flex-shrink:0;"></div><div class="customer-card-body" style="flex:1;min-width:0;"><div class="loading-skeleton" style="height:14px;width:40%;margin-bottom:8px;"></div><div class="loading-skeleton" style="height:12px;width:55%;"></div></div><div class="loading-skeleton" style="width:88px;height:12px;border-radius:6px;"></div></div>';
                else html += '<div class="loading-skeleton loading-row"></div>';
            }
            list.innerHTML = html;
        }

        function teardownActiveSession(redirectLogin, opts) {
            const o = opts || {};
            if (presenceInterval) { clearInterval(presenceInterval); presenceInterval = null; }
            if (ratesInterval) { clearInterval(ratesInterval); ratesInterval = null; }
            if (tickerTimeInterval) { clearInterval(tickerTimeInterval); tickerTimeInterval = null; }
            stopStaffActivityLive();
            stopNavBadgeRefresh();
            disconnectSocket();
            persistAuthToken(null);
            currentUser = null;
            // فقط خروج صریح کاربر کوکی httpOnly را پاک کند — kick خودکار با logout
            // باعث پاک شدن کوکیِ تازهٔ ورود و حلقهٔ login↔dashboard می‌شود
            if (o.clearCookie) {
                try {
                    fetch((typeof API === 'string' ? API : '') + '/api/auth/logout', {
                        method: 'POST',
                        credentials: 'include',
                        headers: { Accept: 'application/json' },
                        cache: 'no-store'
                    }).catch(function () {});
                } catch (_e) {}
            }
            if (redirectLogin !== false) {
                if (window.LoginBootstrap && typeof window.LoginBootstrap.setLoggedOut === 'function') {
                    window.LoginBootstrap.setLoggedOut();
                } else {
                    document.documentElement.classList.remove('auth-has-token', 'auth-verifying');
                }
                const appEl = document.getElementById('app');
                if (appEl) appEl.classList.remove('show', 'app-loading', 'app-ready');
                redirectToLoginPage({ reauth: true });
            }
        }

        async function apiFetch(url, opts) {
            if (window.CRM && window.CRM.Api && typeof window.CRM.Api.fetch === 'function') {
                return window.CRM.Api.fetch(url, opts);
            }
            const opt = opts || {};
            const h = opt.auth === false ? { 'Content-Type': 'application/json' } : headers();
            if (opt.body instanceof FormData) { delete h['Content-Type']; }
            let r, text;
            let _ac = null, _to = null;
            if (opt.timeoutMs && typeof AbortController !== 'undefined') {
                _ac = new AbortController();
                _to = setTimeout(function () { try { _ac.abort(); } catch (_e) {} }, opt.timeoutMs);
            }
            try {
                r = await fetch(API + url, {
                    ...opt,
                    credentials: 'include',
                    cache: opt.cache || 'no-store',
                    headers: { Accept: 'application/json', ...h, ...opt.headers },
                    body: opt.body,
                    signal: _ac ? _ac.signal : opt.signal
                });
                text = await r.text();
            } catch (e) {
                return { ok: false, needLogin: false, timeout: !!(_ac && _ac.signal && _ac.signal.aborted), error: t('api_err_network') };
            } finally {
                if (_to) clearTimeout(_to);
            }
            if ((text || '').trim().startsWith('<')) {
                var _st = r && r.status ? r.status : 0;
                var _sample = String(text || '').slice(0, 280).toLowerCase();
                var _isCf = _sample.indexOf('cloudflare') !== -1 || _sample.indexOf('just a moment') !== -1;
                var _msg = _isCf
                    ? t('api_err_html_cf')
                    : (t('api_err_html') + (_st ? ' (HTTP ' + _st + ')' : ''));
                try { console.warn('[apiFetch] non-JSON HTML', { url: API + url, status: _st }); } catch (_e) {}
                return { ok: false, needLogin: false, status: _st || undefined, error: _msg };
            }
            let data;
            try { data = JSON.parse(text); } catch (_) {
                return { ok: false, needLogin: false, error: t('api_err_invalid') };
            }
            if (r.status === 401) {
                if (!opt.softAuth) teardownActiveSession(true);
                return {
                    ok: false,
                    needLogin: !opt.softAuth,
                    softAuth: !!opt.softAuth,
                    status: 401,
                    data: data,
                    error: (data && data.error) ? data.error : t('api_err_reauth')
                };
            }
            if (r.status === 402) {
                if (typeof showTenantPaywall === 'function') showTenantPaywall(data);
                return {
                    ok: false,
                    needLogin: false,
                    paymentRequired: true,
                    status: 402,
                    data: data,
                    error: (data && data.error) ? data.error : t('tenant_paywall_body')
                };
            }
            if (r.status === 429) {
                return { ok: false, needLogin: false, status: 429, data: data, error: (data && data.error) || t('api_err_429') };
            }
            if (!r.ok && data && (data.error || data.message)) {
                var errVal = data.error || data.message;
                return { ok: false, needLogin: r.status === 401, status: r.status, data: data, error: typeof errVal === 'string' ? errVal : (errVal && errVal.message) || null };
            }
            if (!r.ok) {
                var failMsg = (r.status === 502 || r.status === 503)
                    ? t('api_err_gateway')
                    : (t('api_err_http') + ' (HTTP ' + (r.status || '?') + ')');
                return { ok: false, needLogin: r.status === 401, status: r.status, data: data, error: failMsg };
            }
            return { ok: r.ok, status: r.status, data: data };
        }
        function getApiError(res) {
            if (window.CRM && window.CRM.Api && typeof window.CRM.Api.getError === 'function') {
                return window.CRM.Api.getError(res);
            }
            if (res && typeof res.error === 'string' && res.error.trim()) return res.error;
            if (res && res.data) {
                var e = res.data.error || res.data.message;
                if (typeof e === 'string' && e.trim()) return e;
            }
            if (res && (res.status === 502 || res.status === 503)) {
                return t('api_err_gateway');
            }
            return t('api_err_http') + (res && res.status ? ' (HTTP ' + res.status + ')' : '');
        }

        function showTotpPromptIfNeeded() {
            if (!currentUser) return;
            if (currentUser.totpEnabled) return;
            if (localStorage.getItem('totp_prompt_dismissed')) return;
            const ban = document.getElementById('totpPromptBanner');
            if (ban) ban.style.display = 'block';
        }
        function setElText(id, text) { const el = document.getElementById(id); if (el) el.textContent = text || '\u2014'; }
        function updateProfileAvatarPreview(urlOrName) {
            const el = document.getElementById('profileAvatarPreview');
            if (!el) return;
            const raw = (typeof urlOrName === 'string' && urlOrName.trim()) ? urlOrName.trim() : '';
            let url = null;
            if (raw.indexOf('http') === 0) url = raw;
            else if (raw.indexOf('/') === 0) url = (window.location.origin || '') + raw;
            const name = !url ? raw : (currentUser && (currentUser.firstName || currentUser.lastName || currentUser.name)) ? [currentUser.firstName, currentUser.lastName].filter(Boolean).join(' ').trim() || currentUser.name : '';
            const initial = (name && name[0]) ? name[0].toUpperCase() : '?';
            if (url) {
                const img = new Image();
                img.onload = function() { el.innerHTML = ''; el.appendChild(img); };
                img.onerror = function() { el.innerHTML = '<span>' + escapeHtml(initial) + '</span>'; };
                img.src = url;
                img.style.width = '100%';
                img.style.height = '100%';
                img.style.objectFit = 'cover';
            } else {
                el.innerHTML = '<span>' + escapeHtml(initial) + '</span>';
            }
        }
        async function loadProfile() {
            // Paint immediately from the cached user so the page is never blank,
            // then refresh from the server with a timeout so a slow/hung
            // /api/users/me request can't leave the profile stuck on empty "—"
            // placeholders (previously this awaited the request before rendering
            // anything, so a slow response showed an empty profile until the user
            // navigated to another section and back).
            if (currentUser) renderProfile(currentUser);
            const res = await apiFetch('/api/users/me', { timeoutMs: 12000 });
            const u = (res.ok && res.data) ? (currentUser = res.data) : currentUser;
            renderProfile(u);
            setupProfileEventHandlers();
            await refreshTelegramProfileSection();
            applyProfileMobileApps();
        }
        function isDirectMobileInstallUrl(url) {
            var u = String(url || '').trim();
            if (!u) return false;
            return /\.(apk|ipa)(\?|#|$)/i.test(u) || /\/uploads\/(releases|mobile)\//i.test(u);
        }
        function bindProfileAppTile(el, url, missingKey) {
            if (!el) return;
            var ready = !!(url && (/^https?:\/\//i.test(url) || url.charAt(0) === '/'));
            var meta = el.querySelector('.profile-app-tile-sub');
            var miss = missingKey || 'profile_mobile_missing';
            el.dataset.missingKey = miss;
            el.classList.toggle('is-ready', ready);
            el.classList.toggle('is-unavailable', !ready);
            el.setAttribute('aria-disabled', ready ? 'false' : 'true');
            if (ready) {
                el.href = url;
                el.target = '_blank';
                el.rel = 'noopener noreferrer';
                if (isDirectMobileInstallUrl(url)) el.setAttribute('download', '');
                else el.removeAttribute('download');
                if (meta) meta.textContent = t('profile_mobile_ready');
            } else {
                el.href = '#';
                el.removeAttribute('download');
                el.removeAttribute('target');
                if (meta) meta.textContent = t(miss);
            }
            if (!el._crmAppTileBound) {
                el._crmAppTileBound = true;
                el.addEventListener('click', function(e) {
                    if (el.classList.contains('is-unavailable')) {
                        e.preventDefault();
                        if (typeof toast === 'function') toast(t(el.dataset.missingKey || 'profile_mobile_apps_empty'), true);
                    }
                });
            }
        }
        async function applyProfileMobileApps() {
            var androidEl = document.getElementById('profileAndroidAppLink');
            var iosEl = document.getElementById('profileIosAppLink');
            var emptyEl = document.getElementById('profileMobileAppsEmpty');
            var settingsBtn = document.getElementById('profileMobileAppsOpenSettings');
            if (!androidEl && !iosEl) return;
            var branding = (typeof PANEL_BRANDING_STATE !== 'undefined' && PANEL_BRANDING_STATE) ? PANEL_BRANDING_STATE : {};
            var androidUrl = String(branding.androidAppUrl || '').trim();
            var iosUrl = String(branding.iosAppUrl || '').trim();
            if (!androidUrl) {
                try {
                    var cfg = await apiFetch('/api/config');
                    if (cfg && cfg.ok && cfg.data && cfg.data.androidAppUpdate && cfg.data.androidAppUpdate.apkUrl) {
                        androidUrl = String(cfg.data.androidAppUpdate.apkUrl).trim();
                    }
                } catch (_e) {}
            }
            bindProfileAppTile(androidEl, androidUrl, 'profile_mobile_android_missing');
            bindProfileAppTile(iosEl, iosUrl, 'profile_mobile_ios_missing');
            var any = !!(androidUrl || iosUrl);
            if (emptyEl) emptyEl.style.display = any ? 'none' : '';
            var canSettings = typeof canAccessSection === 'function' && canAccessSection('panel_settings');
            if (settingsBtn) {
                settingsBtn.style.display = canSettings ? '' : 'none';
                if (!settingsBtn._crmAppSettingsBound) {
                    settingsBtn._crmAppSettingsBound = true;
                    settingsBtn.addEventListener('click', function(e) {
                        e.preventDefault();
                        if (typeof showPage === 'function') showPage('panel-settings');
                    });
                }
            }
        }
        function renderProfile(u) {
            if (u) {
                setUserDisplay(u);
                const roleLabel = (LANG === 'fa' ? { owner: 'مالک', admin: 'ادمین', manager: 'مدیر', supervisor: 'ناظر', agent: 'کارمند' } : { owner: 'Owner', admin: 'Admin', manager: 'Manager', supervisor: 'Supervisor', agent: 'Agent' })[u.role] || u.role;
                const branchName = (u.branch && u.branch.name) ? u.branch.name : '\u2014';
                const deptName = (u.department && u.department.name) ? u.department.name : '\u2014';
                const lastLogin = u.lastLoginAt ? fmtTZ(u.lastLoginAt, 'datetime') : '\u2014';
                const displayName = [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.name || '\u2014';
                setElText('profileDisplayUsername', u.username ? '@' + u.username : '\u2014');
                setElText('profileDisplayName', displayName);
                setElText('profileDisplayEmail', u.email || '\u2014');
                setElText('profileRoleBadge', roleLabel);
                const branchBadge = document.getElementById('profileBranchBadge');
                if (branchBadge) {
                    branchBadge.textContent = branchName;
                    branchBadge.style.display = (u.branch && u.branch.name) ? '' : 'none';
                }
                setElText('profileDepartmentText', (LANG === 'fa' ? 'دپارتمان: ' : 'Dept: ') + deptName);
                setElText('profileLastLogin', (LANG === 'fa' ? 'آخرین ورود: ' : 'Last login: ') + lastLogin);
                setElText('profileEmail', u.email);
                setElText('profileDepartment', deptName);
                const waSenderEl = document.getElementById('profileWhatsappSenderName');
                if (waSenderEl) {
                    const waName = (u.whatsappSenderName || '').trim() || displayName;
                    waSenderEl.textContent = waName || '\u2014';
                }
                const canEditEmail = !!(currentUser && currentUser.permissions && currentUser.permissions.manage_users);
                const emailGroup = document.getElementById('profileEmailGroup');
                const emailReadonlyRow = document.getElementById('profileEmailReadonlyRow');
                const emailInput = document.getElementById('profileEmailInput');
                if (emailGroup && emailReadonlyRow && emailInput) {
                    if (canEditEmail) {
                        emailGroup.style.display = '';
                        emailReadonlyRow.style.display = 'none';
                        emailInput.value = u.email || '';
                    } else {
                        emailGroup.style.display = 'none';
                        emailReadonlyRow.style.display = '';
                    }
                }
                const usernameEl = document.getElementById('profileUsername');
                const firstEl = document.getElementById('profileFirstName');
                const lastEl = document.getElementById('profileLastName');
                const dobEl = document.getElementById('profileDateOfBirth');
                if (usernameEl) usernameEl.value = u.username || '';
                if (firstEl) firstEl.value = u.firstName || '';
                if (lastEl) lastEl.value = u.lastName || '';
                if (dobEl) dobEl.value = u.dateOfBirth || '';
                if (document.getElementById('profilePhone')) document.getElementById('profilePhone').value = u.phone || '';
                const avatarEl = document.getElementById('profileAvatar');
                if (avatarEl) { avatarEl.value = u.avatar || ''; if (!avatarEl._bound) { avatarEl._bound = true; avatarEl.addEventListener('input', function() { updateProfileAvatarPreview(avatarEl.value); }); avatarEl.addEventListener('blur', function() { updateProfileAvatarPreview(avatarEl.value || displayName); }); } }
                const avatarFileEl = document.getElementById('profileAvatarFile');
                if (avatarFileEl && !avatarFileEl._bound) { avatarFileEl._bound = true; avatarFileEl.addEventListener('change', function() { if (avatarFileEl.files && avatarFileEl.files[0]) uploadProfileAvatar(avatarFileEl.files[0]); }); }
                if (document.getElementById('profilePassword')) document.getElementById('profilePassword').value = '';
                updateProfileAvatarPreview(u.avatar || displayName);
                const profileFields = ['profileUsername','profileFirstName','profileLastName','profileDateOfBirth','profilePhone','profileAvatar','profilePassword','profileEmailInput','profileAvatarFile'];
                profileFields.forEach(function(fid) { const el = document.getElementById(fid); if (el) el.disabled = false; });
                const profileSaveBtn = document.getElementById('profileSaveBtn');
                if (profileSaveBtn) profileSaveBtn.style.display = '';
                const profileProtectedBanner = document.getElementById('profileProtectedBanner');
                if (profileProtectedBanner) profileProtectedBanner.style.display = 'none';
            }
            const statusEl = document.getElementById('profileTotpStatus');
            const actionsEl = document.getElementById('profileTotpActions');
            if (statusEl && actionsEl) {
                const enabled = !!(u && u.totpEnabled);
                statusEl.innerHTML = enabled ? '<span class="badge done">' + t('totp_active') + '</span>' : '<span class="badge pending">' + t('totp_inactive') + '</span>';
                if (enabled) {
                    actionsEl.innerHTML = '<button type="button" class="btn-secondary" id="totpDisableBtnDynamic">' + t('totp_disable_btn') + '</button>';
                } else {
                    actionsEl.innerHTML = '<button type="button" class="btn-primary" id="totpSetupBtnDynamic">' + t('totp_setup_btn') + '</button>';
                }
            }
        }
        async function refreshTelegramProfileSection() {
            const statusEl = document.getElementById('telegramLinkStatus');
            const btnGen = document.getElementById('btnGenerateTelegramToken');
            const btnUnlink = document.getElementById('btnUnlinkTelegram');
            const tokenBox = document.getElementById('telegramTokenBox');
            if (!statusEl && !btnGen) return;
            const res = await apiFetch('/api/auth/telegram-status');
            if (res.needLogin) return;
            const linked = !!(res.ok && res.data && res.data.linked);
            if (statusEl) {
                statusEl.innerHTML = linked
                    ? '<span class="badge done">' + (LANG === 'fa' ? 'تلگرام متصل است' : 'Telegram linked') + '</span>'
                    : '<span class="badge pending">' + (LANG === 'fa' ? 'تلگرام متصل نیست' : 'Telegram not linked') + '</span>';
            }
            if (btnUnlink) btnUnlink.style.display = linked ? '' : 'none';
            if (btnGen) btnGen.style.display = linked ? 'none' : '';
            if (tokenBox && linked) tokenBox.style.display = 'none';
        }
        async function generateTelegramLinkToken() {
            const btn = document.getElementById('btnGenerateTelegramToken');
            if (btn) btn.disabled = true;
            try {
                const res = await apiFetch('/api/auth/telegram-link-token', { method: 'POST', body: JSON.stringify({}) });
                if (res.needLogin) return;
                if (!res.ok) {
                    toast(getApiError(res), true);
                    return;
                }
                const d = res.data || {};
                const codeEl = document.getElementById('telegramLinkTokenText');
                const tokenBox = document.getElementById('telegramTokenBox');
                const wrap = document.getElementById('telegramBotUrlWrap');
                const linkEl = document.getElementById('telegramBotUrl');
                if (codeEl) codeEl.textContent = d.token || '';
                if (tokenBox) tokenBox.style.display = d.token ? '' : 'none';
                if (wrap && linkEl) {
                    if (d.botUrl) {
                        wrap.style.display = '';
                        linkEl.href = d.botUrl;
                    } else {
                        wrap.style.display = 'none';
                    }
                }
                toast(LANG === 'fa' ? 'کد اتصال آماده است. در بات بفرستید: /link و سپس کد' : 'Code ready. In the bot send: /link then the code');
            } finally {
                if (btn) btn.disabled = false;
            }
        }
        function copyTelegramToken() {
            const codeEl = document.getElementById('telegramLinkTokenText');
            const text = (codeEl && codeEl.textContent) ? codeEl.textContent.trim() : '';
            if (!text) {
                toast(LANG === 'fa' ? 'ابتدا کد را بسازید' : 'Generate a code first', true);
                return;
            }
            const line = '/link ' + text;
            function done(ok) {
                toast(ok ? (LANG === 'fa' ? 'کپی شد (دستور کامل)' : 'Copied (full command)') : (LANG === 'fa' ? 'کپی نشد' : 'Copy failed'), !ok);
            }
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(line).then(function() { done(true); }, function() { done(false); });
            } else {
                try {
                    const ta = document.createElement('textarea');
                    ta.value = line;
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand('copy');
                    document.body.removeChild(ta);
                    done(true);
                } catch (e) {
                    done(false);
                }
            }
        }
        async function unlinkTelegram() {
            const msg = LANG === 'fa' ? 'قطع اتصال تلگرام از حساب؟' : 'Disconnect Telegram from your account?';
            if (typeof confirm === 'function' && !confirm(msg)) return;
            const res = await apiFetch('/api/auth/telegram-link', { method: 'DELETE' });
            if (res.needLogin) return;
            if (!res.ok) {
                toast(getApiError(res), true);
                return;
            }
            toast((res.data && res.data.message) || (LANG === 'fa' ? 'اتصال قطع شد' : 'Disconnected'));
            await refreshTelegramProfileSection();
        }
        if (typeof window !== 'undefined') {
            window.generateTelegramLinkToken = generateTelegramLinkToken;
            window.copyTelegramToken = copyTelegramToken;
            window.unlinkTelegram = unlinkTelegram;
        }
        async function uploadProfileAvatar(file) {
            const formData = new FormData();
            formData.append('file', file);
            const r = await fetch((API || '') + '/api/upload', { method: 'POST', credentials: 'include', body: formData });
            const data = await r.json().catch(function() { return {}; });
            if (data.url) {
                const avatarInput = document.getElementById('profileAvatar');
                const avatarValue = data.url;
                if (avatarInput) { avatarInput.value = avatarValue; updateProfileAvatarPreview(avatarValue); }
                const patchRes = await apiFetch('/api/users/me', { method: 'PATCH', body: JSON.stringify({ avatar: avatarValue }) });
                if (patchRes.ok) { if (patchRes.data) currentUser = patchRes.data; setUserDisplay(currentUser); toast(t('saved') || (LANG === 'fa' ? 'تصویر بارگذاری و ذخیره شد' : 'Image uploaded and saved')); }
                else { toast(t('saved') || (LANG === 'fa' ? 'تصویر بارگذاری شد — ذخیره تغییرات را بزنید' : 'Image uploaded — click Save to persist')); }
            } else { toast((data.error) || t('err_generic'), true); }
        }
        async function saveProfile() {
            const username = document.getElementById('profileUsername') && document.getElementById('profileUsername').value;
            const firstName = document.getElementById('profileFirstName') && document.getElementById('profileFirstName').value;
            const lastName = document.getElementById('profileLastName') && document.getElementById('profileLastName').value;
            const dateOfBirth = document.getElementById('profileDateOfBirth') && document.getElementById('profileDateOfBirth').value;
            const phone = document.getElementById('profilePhone') && document.getElementById('profilePhone').value;
            const avatar = document.getElementById('profileAvatar') && document.getElementById('profileAvatar').value;
            const password = document.getElementById('profilePassword') && document.getElementById('profilePassword').value;
            const body = { username: (username || '').trim() || null, firstName: (firstName || '').trim() || null, lastName: (lastName || '').trim() || null, dateOfBirth: (dateOfBirth || '').trim() || null, phone: (phone || '').trim() || null, avatar: (avatar || '').trim() || null };
            const canEditEmail = !!(currentUser && currentUser.permissions && currentUser.permissions.manage_users);
            if (canEditEmail) {
                const emailInput = document.getElementById('profileEmailInput');
                if (emailInput && emailInput.offsetParent !== null) {
                    const emailVal = (emailInput.value || '').trim();
                    if (emailVal) body.email = emailVal;
                }
            }
            const usernameTrim = (username || '').trim();
            if (usernameTrim) body.username = usernameTrim;
            if (password) body.password = password;
            const btn = document.getElementById('profileSaveBtn');
            if (btn) { btn.disabled = true; btn.textContent = (LANG === 'fa' ? 'در حال ذخیره...' : LANG === 'tr' ? 'Kaydediliyor...' : 'Saving...'); }
            const res = await apiFetch('/api/users/me', { method: 'PATCH', body: JSON.stringify(body) });
            if (btn) { btn.disabled = false; btn.textContent = t('profile_save') || (LANG === 'fa' ? 'ذخیره تغییرات' : 'Save changes'); }
            if (res.needLogin) return;
            if (res.ok) {
                toast(t('saved'));
                if (res.data) currentUser = res.data;
                const passEl = document.getElementById('profilePassword');
                if (passEl) passEl.value = '';
                setUserDisplay(currentUser);
                loadProfile();
            } else {
                toast((res.data && res.data.error) || t('err_generic'), true);
            }
        }
        function closeTotpSetupModal() { document.getElementById('totpSetupModal').style.display = 'none'; }
        async function openTotpSetup() {
            const res = await apiFetch('/api/auth/totp/setup');
            if (res.needLogin || !res.ok) { toast((res.data && res.data.error) || t('err_generic'), true); return; }
            const d = res.data;
            var safeQr = (d.qrCode && (String(d.qrCode).startsWith('data:') || String(d.qrCode).startsWith('https:'))) ? d.qrCode : '';
            document.getElementById('totpSetupQr').innerHTML = safeQr ? '<img src="' + safeQr.replace(/"/g, '&quot;') + '" alt="QR" style="max-width:220px; height:auto;">' : '';
            document.getElementById('totpSetupSecret').textContent = d.secret ? t('modal_totp_secret') + ' ' + d.secret : '';
            document.getElementById('totpSetupCode').value = '';
            document.getElementById('totpSetupModal').style.display = 'flex';
        }
        async function confirmTotpSetup() {
            const code = (document.getElementById('totpSetupCode') && document.getElementById('totpSetupCode').value || '').replace(/\s/g, '');
            if (!code || code.length !== 6) { toast(t('enter_6_digit'), true); return; }
            const res = await apiFetch('/api/auth/totp/confirm-setup', { method: 'POST', body: JSON.stringify({ code: code }) });
            if (res.needLogin) return;
            if (res.ok) { toast(t('toast_totp_enabled')); closeTotpSetupModal(); currentUser.totpEnabled = true; loadProfile(); document.getElementById('totpPromptBanner').style.display = 'none'; } else { toast((res.data && res.data.error) || t('err_generic'), true); }
        }
        function closeTotpDisableModal() { document.getElementById('totpDisableModal').style.display = 'none'; document.getElementById('totpDisablePassword').value = ''; }
        function openTotpDisableModal() { document.getElementById('totpDisablePassword').value = ''; document.getElementById('totpDisableModal').style.display = 'flex'; }
        async function disableTotpSubmit() {
            const password = document.getElementById('totpDisablePassword') && document.getElementById('totpDisablePassword').value;
            if (!password) { toast(t('enter_password'), true); return; }
            const res = await apiFetch('/api/auth/totp/disable', { method: 'POST', body: JSON.stringify({ password: password }) });
            if (res.needLogin) return;
            if (res.ok) { toast(t('toast_totp_disabled')); closeTotpDisableModal(); currentUser.totpEnabled = false; loadProfile(); } else { toast((res.data && res.data.error) || t('err_generic'), true); }
        }

        async function logout() {
            try { await apiFetch('/api/auth/logout', { method: 'POST' }); } catch (_) {}
            // کوکی همین‌الان با /logout پاک شده؛ دوباره logout نزن
            teardownActiveSession(true, { clearCookie: false });
        }

        function escapeHtml(s) { if (window.CRM && window.CRM.Utils && typeof window.CRM.Utils.escapeHtml === 'function') return window.CRM.Utils.escapeHtml(s); if (!s) return ''; const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
        /** متن پیام: ابتدا escape، سپس http(s) به &lt;a&gt; امن (فقط همان پروتکل‌ها) */
        function linkifyMessageContent(raw) {
            if (raw == null || raw === '') return '';
            const s = String(raw);
            const re = /https?:\/\/[^\s<>'"]+/gi;
            let out = '';
            let last = 0;
            let m;
            while ((m = re.exec(s)) !== null) {
                const chunk = m[0];
                out += escapeHtml(s.slice(last, m.index));
                let core = chunk;
                let href = '';
                for (let tries = 0; tries < 8 && core.length >= 8; tries++) {
                    try {
                        const u = new URL(core);
                        if (u.protocol === 'http:' || u.protocol === 'https:') {
                            href = u.href;
                            break;
                        }
                    } catch (_e) { /* shrink */ }
                    core = core.slice(0, -1);
                }
                if (!href) {
                    out += escapeHtml(chunk);
                } else {
                    const tail = chunk.slice(core.length);
                    out += '<a href="' + escapeHtml(href) + '" target="_blank" rel="noopener noreferrer" class="msg-text-link">' + escapeHtml(core) + '</a>' + escapeHtml(tail);
                }
                last = m.index + chunk.length;
            }
            out += escapeHtml(s.slice(last));
            return out;
        }
        function ensureHttpsUrl(url) { if (!url || typeof url !== 'string') return url; if (url.startsWith('http:') && window.location.protocol === 'https:') return 'https:' + url.slice(5); return url; }
        /** تشخیص host/path بدون scheme (مثلاً pps.whatsapp.net/v/...) تا به جای چسباندن به origin اشتباه، https اضافه شود */
        function looksLikeSchemelessHttpHost(host) {
            if (!host || typeof host !== 'string' || host.length > 253) return false;
            if (host.indexOf('.') < 0) return false;
            var labels = host.split('.');
            if (labels.length < 2) return false;
            var tld = labels[labels.length - 1];
            if (!/^[a-z]{2,63}$/i.test(tld)) return false;
            for (var i = 0; i < labels.length; i++) {
                var lab = labels[i];
                if (!lab || lab.length > 63) return false;
                if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(lab)) return false;
            }
            return true;
        }
        /** آواتار مشتری/چت: // و مسیر نسبی (حتی بدون / اول) و data: */
        function normalizeProfilePicUrl(url) {
            if (!url || typeof url !== 'string') return '';
            var u = url.trim();
            if (!u) return '';
            if (u.indexOf('data:') === 0) return u;
            if (u.indexOf('//') === 0) return ensureHttpsUrl('https:' + u);
            if (/^https?:\/\//i.test(u)) return ensureHttpsUrl(u);
            var slashIdx = u.indexOf('/');
            var hostPart = slashIdx >= 0 ? u.slice(0, slashIdx) : u;
            if (hostPart && looksLikeSchemelessHttpHost(hostPart)) {
                return ensureHttpsUrl('https://' + u.replace(/^\/+/, ''));
            }
            var origin = window.location.origin || '';
            if (u.indexOf('/') === 0) return ensureHttpsUrl(origin + u);
            if (u.indexOf('/') > 0) return ensureHttpsUrl(origin + '/' + u.replace(/^\/+/, ''));
            if (looksLikeSchemelessHttpHost(u)) return ensureHttpsUrl('https://' + u);
            return '';
        }
        function profilePicShowsImage(url, customerId) {
            if (customerId) return true;
            if (!url || typeof url !== 'string') return false;
            var n = normalizeProfilePicUrl(url);
            return !!n && (/^https?:\/\//i.test(n) || n.indexOf('data:') === 0 || n.indexOf('/api/customers/') === 0);
        }
        function isLocalUploadAvatarPath(url) {
            if (!url || typeof url !== 'string') return false;
            var u = url.trim();
            return u.indexOf('/uploads/') === 0 || u.indexOf('uploads/') === 0;
        }
        /** آواتار مشتری — فایل محلی یا API سرور (واکشی از واتساپ) */
        function customerAvatarDisplaySrc(customerOrPic, customerId) {
            var cust = (customerOrPic && typeof customerOrPic === 'object') ? customerOrPic : null;
            var raw = cust ? String(cust.profilePic || '').trim() : String(customerOrPic || '').trim();
            var id = (cust && cust.id) ? cust.id : customerId;
            if (raw && isLocalUploadAvatarPath(raw)) {
                var localSrc = profilePicDisplaySrc(raw);
                if (localSrc) return localSrc;
            }
            if (id) return '/api/customers/' + encodeURIComponent(String(id)) + '/avatar';
            if (raw) return profilePicDisplaySrc(raw);
            return '';
        }
        function customerAvatarShowsImage(customerOrPic, customerId) {
            return !!customerAvatarDisplaySrc(customerOrPic, customerId);
        }
        /** میزبان‌های CDN پروفایل (واتساپ/متا/…) — بارگذاری از طریق پروکسی API تا مرورگر مسدود نشود */
        var PROFILE_PIC_PROXY_SUFFIXES = ['whatsapp.net', 'fbcdn.net', 'facebook.com', 'instagram.com', 'cdninstagram.com', 'googleusercontent.com'];
        function profilePicHostNeedsProxy(hostname) {
            if (!hostname || typeof hostname !== 'string') return false;
            var h = hostname.toLowerCase();
            for (var i = 0; i < PROFILE_PIC_PROXY_SUFFIXES.length; i++) {
                var s = PROFILE_PIC_PROXY_SUFFIXES[i];
                if (h === s || h.endsWith('.' + s)) return true;
            }
            return false;
        }
        /** URL نهایی برای src تصویر (همان‌origin و data بدون تغییر؛ CDNهای پروفایل → /api/profile-image) */
        function profilePicDisplaySrc(rawUrl) {
            if (!rawUrl || typeof rawUrl !== 'string') return '';
            if (!profilePicShowsImage(rawUrl)) return '';
            var n = normalizeProfilePicUrl(rawUrl);
            if (!n) return '';
            if (n.indexOf('data:') === 0) return n;
            try {
                var parsed = new URL(n);
                if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return n;
                var pageHost = '';
                try { pageHost = (window.location && window.location.hostname) ? String(window.location.hostname) : ''; } catch (_e2) {}
                if (pageHost && parsed.hostname.toLowerCase() === pageHost.toLowerCase()) return n;
                if (profilePicHostNeedsProxy(parsed.hostname)) {
                    return '/api/profile-image?url=' + encodeURIComponent(n);
                }
            } catch (_e) {}
            return n;
        }
        function crmAvatarImgErr(img) {
            try {
                if (!img) return;
                img.style.display = 'none';
                try { img.removeAttribute('src'); } catch (_) { img.src = ''; }
                var p = img.parentElement;
                if (p) {
                    p.classList.add('avatar-img-failed');
                    if (p.classList.contains('conv-item-avatar') || p.classList.contains('chat-header-avatar')) {
                        p.classList.add('conv-avatar-wa-default');
                    }
                    var fb = p.querySelector('.avatar-fallback, .customer-card-avatar-fallback');
                    if (fb) { fb.style.display = 'flex'; fb.style.visibility = 'visible'; fb.style.opacity = '1'; }
                }
            } catch (_) {}
        }
        window.crmAvatarImgErr = crmAvatarImgErr;
        /** وقتی پروکسی /api/profile-image به‌جای خطا PNG ۱×۱ برمی‌گرداند، حرف اول را نشان بده */
        function crmAvatarImgLoaded(img) {
            try {
                if (!img) return;
                var s = String(img.currentSrc || img.src || '');
                if (s.indexOf('/api/profile-image') === -1 && s.indexOf('/api/customers/') === -1) return;
                if (img.naturalWidth <= 1 && img.naturalHeight <= 1) crmAvatarImgErr(img);
            } catch (_e) {}
        }
        window.crmAvatarImgLoaded = crmAvatarImgLoaded;
        function resolveAvatarUrl(avatar) {
            if (!avatar) return '';
            return profilePicDisplaySrc(avatar) || normalizeProfilePicUrl(avatar);
        }
        function internalMsgAvatarHtml(fromUser, extraClass) {
            const u = fromUser || {};
            var dedicated = (u.whatsappSenderName || '').trim();
            var parts = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
            const name = dedicated || parts || (u.name || u.username || u.email || '').trim();
            const initial = name[0] ? name[0].toUpperCase() : '?';
            const cls = 'msg-avatar' + (extraClass ? ' ' + extraClass : '');
            const rawAv = (u.avatar || '').trim();
            const pic = rawAv ? resolveAvatarUrl(rawAv) : '';
            if (pic && profilePicShowsImage(rawAv)) {
                return '<span class="' + cls + '"><span class="avatar-fallback">' + escapeHtml(initial) + '</span><img src="' + escapeHtml(pic) + '" alt="" referrerpolicy="no-referrer" loading="lazy" onerror="crmAvatarImgErr(this)" onload="crmAvatarImgLoaded(this)"></span>';
            }
            return '<span class="' + cls + '"><span class="avatar-fallback">' + escapeHtml(initial) + '</span></span>';
        }
        function userDisplay(u) { return (u && (u.username || u.name || u.email)) || ''; }
        function userDisplayHtml(u) { return escapeHtml(userDisplay(u)); }

        function refreshDashboard() {
            const btn = document.getElementById('dashboardRefreshBtn');
            if (btn) { btn.classList.add('loading'); btn.disabled = true; }
            loadDashboard().then(function() {
                if (btn) { btn.classList.remove('loading'); btn.disabled = false; }
            }).catch(function() { if (btn) { btn.classList.remove('loading'); btn.disabled = false; } });
        }
        function setDashboardError(container, cardsTitleEl, message) {
            if (container) container.innerHTML = '<div class="dashboard-load-error empty">' + escapeHtml(message || t('loading_err')) + '</div>';
            if (cardsTitleEl) cardsTitleEl.style.display = 'none';
        }
        function dashFormatNum(v) {
            var num = (v != null && typeof v === 'number') ? v : parseFloat(v);
            if (isNaN(num)) num = 0;
            var lang = (typeof window !== 'undefined' && window.LANG) || (typeof LANG !== 'undefined' ? LANG : 'fa');
            if (lang !== 'fa') {
                return Math.round(num) === num ? Math.round(num).toLocaleString('en-US') : Number(num).toLocaleString('en-US', { maximumFractionDigits: 1 });
            }
            if (typeof formatPrice === 'function') return formatPrice(num);
            return String(num).replace(/\d/g, function(d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; });
        }
        function dashFormatDurationMinutes(mins) {
            var m = Math.max(0, Math.round(Number(mins) || 0));
            var minL = t('dashboard_min') || tt('دقیقه', 'min', 'dk');
            var hourL = t('dashboard_hour') || tt('ساعت', 'h', 'sa');
            var dayL = t('dashboard_day') || tt('روز', 'd', 'gün');
            if (m < 60) return dashFormatNum(m) + ' ' + minL;
            var h = Math.floor(m / 60);
            if (h < 48) return dashFormatNum(h) + ' ' + hourL;
            var d = Math.floor(h / 24);
            var rh = h % 24;
            if (!rh) return dashFormatNum(d) + ' ' + dayL;
            return dashFormatNum(d) + ' ' + dayL + ' ' + dashFormatNum(rh) + ' ' + hourL;
        }
        function dashStatIsQuiet(item) {
            if (!item || item.warn) return false;
            var raw = String(item.num == null ? '' : item.num);
            if (raw.indexOf('/') !== -1) return false;
            var nstr = raw.replace(/[۰-۹]/g, function(d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); }).replace(/[^\d]/g, '');
            if (!nstr) return false;
            return parseInt(nstr, 10) === 0;
        }
        function renderDashboardStatBox(item, primary) {
            var quiet = dashStatIsQuiet(item);
            var cls = 'dashboard-stat-box' + (item.warn ? ' warn' : '') + (primary ? ' dashboard-stat-box--primary' : '') + (quiet ? ' is-quiet' : '');
            var convTab = item.convTab ? (' data-conv-tab="' + escapeHtml(item.convTab) + '"') : '';
            var aria = escapeHtml(String(item.num) + ' ' + String(item.label || ''));
            return '<a href="#' + escapeHtml(item.page) + '" class="' + cls + '" data-dashboard-page="' + escapeHtml(item.page) + '"' + convTab + ' aria-label="' + aria + '"><span class="stat-number">' + escapeHtml(String(item.num)) + '</span><span class="stat-label">' + escapeHtml(item.label) + '</span></a>';
        }
        function renderDashBlotterCell(item) {
            var quiet = dashStatIsQuiet(item);
            var cls = 'dash-blotter-cell' + (item.warn ? ' warn' : '') + (quiet ? ' is-quiet' : '');
            var convTab = item.convTab ? (' data-conv-tab="' + escapeHtml(item.convTab) + '"') : '';
            var aria = escapeHtml(String(item.num) + ' ' + String(item.label || ''));
            return '<a href="#' + escapeHtml(item.page) + '" class="' + cls + '" data-dashboard-page="' + escapeHtml(item.page) + '"' + convTab + ' aria-label="' + aria + '"><span class="stat-label">' + escapeHtml(item.label) + '</span><span class="stat-number">' + escapeHtml(String(item.num)) + '</span></a>';
        }
        function renderDashDefRow(item) {
            var quiet = dashStatIsQuiet(item);
            var cls = 'dash-def-row' + (item.warn ? ' warn' : '') + (quiet ? ' is-quiet' : '');
            var convTab = item.convTab ? (' data-conv-tab="' + escapeHtml(item.convTab) + '"') : '';
            var aria = escapeHtml(String(item.label || '') + ' ' + String(item.num));
            return '<a href="#' + escapeHtml(item.page) + '" class="' + cls + '" data-dashboard-page="' + escapeHtml(item.page) + '"' + convTab + ' aria-label="' + aria + '"><span class="dash-def-label">' + escapeHtml(item.label) + '</span><span class="dash-def-num">' + escapeHtml(String(item.num)) + '</span></a>';
        }
        function paintDashboardGreeting() {
            var el = document.getElementById('dashboardGreeting');
            if (!el) return;
            var u = currentUser || {};
            var first = String(u.firstName || '').trim();
            if (!first) {
                var full = [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || String(u.name || '').trim();
                first = full.split(/\s+/)[0] || '';
            }
            if (first) {
                var tmpl = t('dashboard_hello') || tt('سلام، {name}', 'Hello, {name}', 'Merhaba, {name}');
                el.textContent = String(tmpl).replace('{name}', first);
            } else {
                el.textContent = t('page_dashboard') || tt('داشبورد', 'Dashboard', 'Kontrol Paneli');
            }
        }
        var _dashWaStatus = null;
        function dashCloudRulesApply(st) {
            return !!(st && (st.cloudReady || st.cloudApi));
        }
        function dashQueueIsGroup(c) {
            var meta = c && c.metadata;
            if (typeof meta === 'string') {
                try { meta = JSON.parse(meta); } catch (_e) { meta = {}; }
            }
            meta = meta || {};
            var phone = (c && c.customer && c.customer.phone) || '';
            return !!(meta.isGroup) || /@g\.us$/i.test(phone);
        }
        function dashWindowState(c) {
            var at = c && c.lastIncomingMessageAt;
            if (!at) return { state: 'closed', remainMin: 0 };
            var age = Date.now() - new Date(at).getTime();
            var limit = 24 * 60 * 60 * 1000;
            if (!isFinite(age) || age < 0 || age >= limit) return { state: 'closed', remainMin: 0 };
            return { state: 'open', remainMin: Math.max(1, Math.ceil((limit - age) / 60000)) };
        }
        function dashWindowRemainLabel(mins) {
            var minL = t('dashboard_min') || tt('دقیقه', 'min', 'dk');
            var hourL = t('dashboard_hour') || tt('ساعت', 'h', 'sa');
            if (mins < 60) return dashFormatNum(mins) + ' ' + minL;
            return dashFormatNum(Math.ceil(mins / 60)) + ' ' + hourL;
        }
        function dashWaChipModel(st) {
            if (!st) {
                var header = document.getElementById('headerWhatsappStatus');
                var on = !!(header && header.classList.contains('connected'));
                return {
                    cls: on ? 'is-on' : 'is-off',
                    text: on
                        ? (t('dashboard_wa_on') || tt('واتساپ متصل', 'WhatsApp connected', 'WhatsApp bağlı'))
                        : (t('dashboard_wa_off') || tt('واتساپ قطع', 'WhatsApp offline', 'WhatsApp kapalı'))
                };
            }
            var cloud = !!(st.cloudReady || st.cloudApi);
            var qr = !!st.gatewayReady || (!!st.whatsapp && !st.cloudApi);
            if (cloud && qr) return { cls: 'is-on', text: t('dashboard_wa_both') || tt('Cloud و QR متصل', 'Cloud and QR connected', 'Cloud ve QR bağlı') };
            if (st.cloudApi || (cloud && st.connectionMode === 'cloud')) return { cls: 'is-on', text: t('dashboard_wa_cloud') || tt('Cloud API متصل', 'Cloud API connected', 'Cloud API bağlı') };
            if (cloud) return { cls: 'is-partial', text: t('dashboard_wa_partial') || tt('Cloud آماده · QR قطع', 'Cloud ready · QR offline', 'Cloud hazır · QR kapalı') };
            if (qr || st.whatsapp) return { cls: 'is-on', text: t('dashboard_wa_qr') || tt('QR متصل', 'QR connected', 'QR bağlı') };
            return { cls: 'is-off', text: t('dashboard_wa_off') || tt('واتساپ قطع', 'WhatsApp offline', 'WhatsApp kapalı') };
        }
        function syncDashboardWaChip() {
            var chip = document.getElementById('dashboardWaChip');
            if (!chip) return;
            var perms = (currentUser && currentUser.permissions) || {};
            if (perms.whatsapp === false) {
                chip.hidden = true;
                chip.textContent = '';
                return;
            }
            var model = dashWaChipModel(_dashWaStatus);
            chip.hidden = false;
            chip.className = 'dash-wa-chip ' + model.cls;
            chip.textContent = model.text;
        }
        function paintDashboardWaPolicy() {
            var el = document.getElementById('dashboardQueuePolicy');
            if (!el) return;
            var st = _dashWaStatus;
            if (!st) { el.hidden = true; el.textContent = ''; return; }
            var cloud = dashCloudRulesApply(st);
            var qr = !!st.gatewayReady || (!!st.whatsapp && !st.cloudApi);
            var key = 'dashboard_wa_policy_off';
            if (cloud && qr) key = 'dashboard_wa_policy_both';
            else if (st.cloudApi || (cloud && st.connectionMode === 'cloud')) key = 'dashboard_wa_policy_cloud';
            else if (cloud) key = 'dashboard_wa_policy_partial';
            else if (qr || st.whatsapp) key = 'dashboard_wa_policy_qr';
            el.hidden = false;
            el.textContent = t(key) || '';
        }
        async function refreshDashboardWaStatus() {
            var perms = (currentUser && currentUser.permissions) || {};
            if (!currentUser || perms.whatsapp === false || typeof apiFetch !== 'function') {
                syncDashboardWaChip();
                paintDashboardWaPolicy();
                return;
            }
            try {
                var res = await apiFetch('/api/gateway/status', { timeoutMs: 10000 });
                var data = res && res.data;
                if (data && (res.ok || data.connectionMode || data.cloudReady != null || data.whatsapp != null)) {
                    _dashWaStatus = data;
                }
            } catch (_e) { /* keep the previous status */ }
            syncDashboardWaChip();
            paintDashboardWaPolicy();
        }
        function dashConvLooksLikeJid(s) {
            if (!s) return true;
            if (window.CRM && CRM.Utils && typeof CRM.Utils.looksLikeTechnicalWhatsAppLabel === 'function' && CRM.Utils.looksLikeTechnicalWhatsAppLabel(s)) return true;
            return /@g\.us$/i.test(s) || /^گروه\s+\d/i.test(s) || /^\d{10,}@/.test(s);
        }
        function dashQueueDisplay(c) {
            var cust = (c && c.customer) || {};
            var metaObj = (c && c.metadata) || {};
            if (typeof metaObj === 'string') {
                try { metaObj = JSON.parse(metaObj); } catch (_e) { metaObj = {}; }
            }
            metaObj = metaObj || {};
            var isGroup = !!(metaObj.isGroup) || /@g\.us$/i.test(cust.phone || '');
            var name = '';
            if (isGroup) {
                var groupName = String(metaObj.groupName || metaObj.name || metaObj.subject || metaObj.formattedTitle || '').trim();
                var custName = String(cust.name || '').trim();
                if (groupName && !dashConvLooksLikeJid(groupName)) name = groupName;
                else if (custName && !dashConvLooksLikeJid(custName)) name = custName;
                else name = LANG === 'fa' ? 'گروه واتساپ' : (LANG === 'tr' ? 'WhatsApp grubu' : 'WhatsApp group');
            } else if (typeof customerUiName === 'function') {
                name = customerUiName(cust);
            } else {
                name = String(cust.name || '').trim() || (t('customer') || tt('مشتری', 'Customer', 'Müşteri'));
            }
            var phone = '';
            if (!isGroup && typeof customerUiPhone === 'function') phone = customerUiPhone(cust) || '';
            var previewFn = function(raw) {
                var p = (typeof convListPreviewText === 'function') ? convListPreviewText(raw) : String(raw || '').trim();
                p = String(p || '').replace(/@\d{6,}(?:@g\.us)?/gi, ' ').replace(/\s+/g, ' ').trim();
                return p;
            };
            var preview = previewFn((c && c.lastMessagePreview) || '');
            var pic = (cust.profilePic && String(cust.profilePic).trim()) ? String(cust.profilePic).trim() : '';
            return {
                name: name,
                phone: phone,
                isGroup: isGroup,
                customerId: cust.id || '',
                profilePic: pic,
                preview: preview
            };
        }
        function dashboardQueueSkeleton() {
            return '<div class="dash-queue-skel loading-skeleton" aria-hidden="true"></div><div class="dash-queue-skel loading-skeleton" aria-hidden="true"></div><div class="dash-queue-skel loading-skeleton" aria-hidden="true"></div>';
        }
        async function fetchDashboardQueue(canConversations, stats) {
            if (!canConversations || typeof apiFetch !== 'function') return { rows: [], kind: 'none' };
            var urls = [
                { url: '/api/conversations?unanswered=1&limit=12', kind: 'unanswered' },
                { url: '/api/conversations?unread=1&limit=12', kind: 'unread' },
                { url: '/api/conversations?status=open&limit=12', kind: 'open' }
            ];
            var merged = [];
            var ids = {};
            var primaryKind = 'open';
            var i;
            var j;
            for (i = 0; i < urls.length && merged.length < 12; i++) {
                try {
                    var res = await apiFetch(urls[i].url, { timeoutMs: 12000 });
                    if (!res || !res.ok) continue;
                    var payload = res.data || {};
                    var rows = payload.data || payload.rows || [];
                    if (!Array.isArray(rows) || !rows.length) continue;
                    if (urls[i].kind !== 'open' && primaryKind === 'open') primaryKind = urls[i].kind;
                    for (j = 0; j < rows.length && merged.length < 12; j++) {
                        var id = rows[j] && rows[j].id;
                        if (!id || ids[id]) continue;
                        ids[id] = true;
                        merged.push(rows[j]);
                    }
                } catch (_e) { /* try next */ }
            }
            return { rows: merged, kind: merged.length ? primaryKind : 'none' };
        }
        function dashQueueWaitLabel(c) {
            if (!c || !c.lastIncomingMessageAt) return '';
            if (c.lastOutgoingMessageAt && new Date(c.lastIncomingMessageAt) <= new Date(c.lastOutgoingMessageAt)) return '';
            var mins = Math.floor((Date.now() - new Date(c.lastIncomingMessageAt).getTime()) / 60000);
            if (!isFinite(mins) || mins < 0) return '';
            if (mins < 60) return dashFormatNum(mins) + ' ' + (t('dashboard_min') || tt('دقیقه', 'min', 'dk'));
            if (mins < 1440) return dashFormatNum(Math.floor(mins / 60)) + ' ' + (t('dashboard_hour') || tt('ساعت', 'h', 'sa'));
            return dashFormatNum(Math.floor(mins / 1440)) + ' ' + (t('dashboard_day') || tt('روز', 'd', 'gün'));
        }
        function dashQueueAvatarHtml(info) {
            var initial = info.isGroup ? '👥' : ((info.name && info.name[0]) ? info.name[0].toUpperCase() : '?');
            var picSrc = '';
            if (typeof customerAvatarDisplaySrc === 'function') {
                picSrc = customerAvatarDisplaySrc({ profilePic: info.profilePic, id: info.customerId }, info.customerId) || '';
            } else if (typeof resolveAvatarUrl === 'function') {
                picSrc = resolveAvatarUrl(info.profilePic) || '';
            }
            var canShow = picSrc && (typeof profilePicShowsImage !== 'function' || profilePicShowsImage(info.profilePic, info.customerId));
            return '<span class="dash-queue-avatar' + (info.isGroup ? ' is-group' : '') + '"><span class="avatar-fallback">' + escapeHtml(initial) + '</span>' + (canShow ? '<img src="' + escapeHtml(picSrc) + '" alt="" referrerpolicy="no-referrer" loading="lazy" onerror="crmAvatarImgErr(this)" onload="crmAvatarImgLoaded(this)">' : '') + '</span>';
        }
        function renderDashboardQueue(queueEl, wrapEl, allLink, result, canConversations) {
            if (wrapEl) wrapEl.hidden = !canConversations;
            if (!queueEl) return;
            var countEl = document.getElementById('dashboardQueueCount');
            if (!canConversations) {
                queueEl.innerHTML = '';
                if (countEl) { countEl.hidden = true; countEl.textContent = ''; }
                return;
            }
            var rows = ((result && result.rows) || []).slice();
            if (dashCloudRulesApply(_dashWaStatus)) {
                rows.sort(function(a, b) {
                    var ao = (!dashQueueIsGroup(a) && dashWindowState(a).state !== 'open') ? 1 : 0;
                    var bo = (!dashQueueIsGroup(b) && dashWindowState(b).state !== 'open') ? 1 : 0;
                    return ao - bo;
                });
            }
            if (allLink) {
                var tab = result && result.kind === 'unread' ? 'unread' : (result && result.kind === 'open' ? 'open' : 'unanswered');
                allLink.setAttribute('data-conv-tab', tab);
            }
            if (countEl) {
                countEl.hidden = false;
                countEl.textContent = dashFormatNum(rows.length);
                countEl.classList.toggle('is-zero', !rows.length);
            }
            if (!rows.length) {
                queueEl.innerHTML = '<div class="dash-queue-empty"><p>' + escapeHtml(t('dashboard_queue_empty') || tt('الان چیزی در صف پاسخ نیست.', 'Nothing waiting in the queue.', 'Kuyrukta bekleyen yok.')) + '</p><a href="#conversations" class="dash-queue-empty-cta" data-dashboard-page="conversations">' + escapeHtml(t('dashboard_queue_empty_cta') || tt('رفتن به مکالمات', 'Open conversations', 'Konuşmalara git')) + '</a></div>';
                return;
            }
            queueEl.innerHTML = rows.map(function(c) {
                var info = dashQueueDisplay(c);
                var unread = Number(c.unreadCount) || 0;
                var timeStr = c.lastMessageAt
                    ? (typeof timeAgo === 'function' ? timeAgo(c.lastMessageAt) : (typeof fmtTZ === 'function' ? fmtTZ(c.lastMessageAt, 'time') : ''))
                    : '';
                if (LANG === 'fa' && timeStr) {
                    timeStr = String(timeStr).replace(/\d/g, function(d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; });
                }
                var tally = unread > 99 ? '99+' : String(unread);
                var preview = info.preview || '';
                var wait = dashQueueWaitLabel(c);
                var windowHtml = '';
                var windowCls = '';
                if (dashCloudRulesApply(_dashWaStatus) && !dashQueueIsGroup(c)) {
                    var win = dashWindowState(c);
                    windowCls = win.state === 'open' ? ' is-window-open' : ' is-window-closed';
                    var winText = win.state === 'open'
                        ? (t('dashboard_wa_window_open') || tt('پنجره باز · {time}', 'Window open · {time}', 'Pencere açık · {time}')).replace('{time}', dashWindowRemainLabel(win.remainMin))
                        : (t('dashboard_wa_window_closed') || tt('فقط قالب', 'Template only', 'Yalnızca şablon'));
                    windowHtml = '<span class="dash-queue-window is-' + win.state + '">' + escapeHtml(winText) + '</span>';
                }
                var tallyHtml = unread
                    ? '<span class="dash-queue-tally">' + escapeHtml(tally) + '</span>'
                    : '<span class="dash-queue-tally is-zero"></span>';
                var waitHtml = wait ? '<span class="dash-queue-wait">' + escapeHtml((t('dashboard_queue_waiting') || tt('منتظر {time}', 'Waiting {time}', '{time} bekliyor')).replace('{time}', wait)) + '</span>' : '';
                var timeHtml = wait ? '' : (timeStr ? '<time class="dash-queue-time">' + escapeHtml(timeStr) + '</time>' : '');
                return '<a href="#conversations" class="dash-queue-row' + windowCls + '" data-id="' + escapeHtml(String(c.id || '')) + '" data-name="' + escapeHtml(info.name || '') + '" data-phone="' + escapeHtml(info.phone || '') + '" data-profile-pic="' + escapeHtml(info.profilePic || '') + '" data-is-group="' + (info.isGroup ? '1' : '0') + '" data-customer-id="' + escapeHtml(String(info.customerId || '')) + '">' + dashQueueAvatarHtml(info) + '<div class="dash-queue-main"><span class="dash-queue-name">' + escapeHtml(info.name) + '</span>' + (preview ? '<span class="dash-queue-preview">' + escapeHtml(preview.slice(0, 90)) + '</span>' : '') + '</div><div class="dash-queue-meta">' + windowHtml + waitHtml + timeHtml + tallyHtml + '</div></a>';
            }).join('');
        }
        function refreshDashboardUiAfterLang() {
            try {
                if (typeof loadDashboard === 'function') loadDashboard();
                if (typeof fetchRates === 'function') fetchRates();
                if (typeof loadCustomers === 'function') {
                    var custPage = document.getElementById('pageCustomers');
                    if (custPage && custPage.classList.contains('show')) loadCustomers();
                }
                if (typeof loadServicesPage === 'function') {
                    var svcPage = document.getElementById('pageServices');
                    if (svcPage && svcPage.classList.contains('show')) loadServicesPage();
                }
            } catch (_e) { /* ignore */ }
        }
        window.refreshDashboardUiAfterLang = refreshDashboardUiAfterLang;
        function dashboardSummarySkeleton(count) {
            var n = count || 4;
            var html = '';
            for (var i = 0; i < n; i++) html += '<div class="dash-blotter-cell dashboard-stat-skeleton loading-skeleton" aria-hidden="true"></div>';
            return html;
        }
        function dashboardDefSkeleton(count) {
            var n = count || 5;
            var html = '';
            for (var i = 0; i < n; i++) html += '<div class="dash-def-row dashboard-stat-skeleton loading-skeleton" aria-hidden="true"></div>';
            return html;
        }
        let _loadDashboardSeq = 0;
        async function loadDashboard(_attempt) {
            const container = document.getElementById('dashboardCards');
            const summaryEl = document.getElementById('dashboardSummary');
            const kpiPrimaryEl = document.getElementById('dashboardKpiPrimary');
            const quickEl = document.getElementById('dashboardQuickActions');
            const attentionEl = document.getElementById('dashboardAttention');
            const cardsTitleEl = document.getElementById('dashboardCardsTitle');
            const lastUpdatedEl = document.getElementById('dashboardLastUpdated');
            const queueEl = document.getElementById('dashboardQueue');
            const queueWrapEl = document.getElementById('dashboardQueueWrap');
            const queueAllLink = document.querySelector('#dashboardQueueWrap .dash-panel-link');
            if (!container) return;
            const seq = ++_loadDashboardSeq;
            paintDashboardGreeting();
            syncDashboardWaChip();
            if (!currentUser || !currentUser.id) {
                if (kpiPrimaryEl && !kpiPrimaryEl.innerHTML) kpiPrimaryEl.innerHTML = typeof dashboardSummarySkeleton === 'function' ? dashboardSummarySkeleton(4) : '';
                if (summaryEl && !summaryEl.innerHTML) summaryEl.innerHTML = typeof dashboardDefSkeleton === 'function' ? dashboardDefSkeleton(6) : '';
                if ((_attempt || 0) < 20) {
                    setTimeout(function () { if (seq === _loadDashboardSeq) loadDashboard((_attempt || 0) + 1); }, 500);
                } else {
                    var waitMsg = LANG === 'fa' ? 'نشست تأیید نشد. صفحه را رفرش کنید.' : 'Session not ready. Please refresh.';
                    if (summaryEl) summaryEl.innerHTML = '<div class="dashboard-load-error empty">' + waitMsg + '</div>';
                    if (kpiPrimaryEl) kpiPrimaryEl.innerHTML = '';
                    setDashboardError(container, cardsTitleEl, waitMsg);
                }
                return;
            }
            const can = (typeof canAccessSection === 'function')
                ? canAccessSection
                : function(section) {
                    if (section === 'profile' || section === 'dashboard') return true;
                    const key = section === 'rates_charts' ? 'rates' : section;
                    const perms = (currentUser && currentUser.permissions) || {};
                    return perms[key] === true;
                };
            var waStatusPromise = refreshDashboardWaStatus();
            const n = function(v) { return (v != null && typeof v === 'number') ? v : 0; };
            const CARD_DEFS = [
                { page: 'conversations', section: 'conversations', title: t('nav_conversations'), icon: 'icon-chat', statKey: 'unreadConversations', statAltKey: 'openConversations', statSuffix: t('dashboard_stat_unread'), statAltSuffix: t('filter_open'), badgeWarn: true },
                { page: 'customers', section: 'customers', title: t('nav_customers'), icon: 'icon-users', statKey: 'totalCustomers', statSuffix: t('nav_customers').toLowerCase() },
                { page: 'tickets', section: 'tickets', title: t('nav_tickets'), icon: 'icon-ticket', statKey: 'ticketsOpen', statSuffix: t('status_open').toLowerCase() },
                { page: 'tasks', section: 'tasks', title: t('nav_tasks'), icon: 'icon-task', statKey: 'tasksPending', statSuffix: t('status_pending').toLowerCase() },
                { page: 'announcements', section: 'announcements', title: t('nav_announcements'), icon: 'icon-megaphone', statKey: 'announcementsCount', statSuffix: t('nav_announcements').toLowerCase() },
                { page: 'departments', section: 'departments', title: t('nav_departments'), icon: 'icon-building' },
                { page: 'users', section: 'users', title: t('nav_users'), icon: 'icon-user' },
                { page: 'branches', section: 'branches', title: t('nav_branches'), icon: 'icon-building-2' },
                { page: 'processes', section: 'processes', title: t('nav_processes'), icon: 'icon-expand' },
                { page: 'clinic-appointments', section: 'clinic', title: t('nav_clinic_appointments'), icon: 'icon-calendar' },
                { page: 'clinic-patients', section: 'clinic', title: t('nav_clinic_patients'), icon: 'icon-users' },
                { page: 'clinic-doctors', section: 'clinic', title: t('nav_clinic_doctors'), icon: 'icon-user' },
                { page: 'clinic-packages', section: 'clinic', title: t('nav_clinic_packages'), icon: 'icon-file-plus' },
                { page: 'whatsapp', section: 'whatsapp', title: t('nav_whatsapp'), icon: 'icon-phone' },
                { page: 'message-templates', section: 'conversations', title: t('nav_message_templates'), icon: 'icon-file-plus' },
                { page: 'rates', section: 'rates', title: t('nav_rates'), icon: 'icon-chart' },
                { page: 'rates-charts', section: 'rates', title: t('nav_rates_charts'), icon: 'icon-trending-up' },
                { page: 'services', section: 'services', title: t('nav_services'), icon: 'icon-file-plus' },
                { page: 'profile', section: 'profile', title: t('nav_profile'), icon: 'icon-user' },
                { page: 'internal-chat', section: 'internal_chat', title: t('nav_internal_chat'), icon: 'icon-chat' },
                { page: 'supervision', section: 'supervision', title: t('nav_supervision'), icon: 'icon-chart' },
                { page: 'system-status', section: 'system_status', title: t('nav_system_status'), icon: 'icon-chart' },
                { page: 'staff-activity', section: 'staff_activity', title: t('nav_staff_activity'), icon: 'icon-user-online' },
                { page: 'panel-settings', section: 'panel_settings', title: t('nav_panel_settings'), icon: 'icon-settings' }
            ];
            const CARD_GROUPS = [
                { key: 'communications', titleKey: 'dashboard_group_communications', pages: ['conversations', 'customers', 'tickets'] },
                { key: 'whatsapp', titleKey: 'dashboard_group_whatsapp', pages: ['whatsapp', 'message-templates'] },
                { key: 'clinic', titleKey: 'nav_clinic', pages: ['clinic-appointments', 'clinic-patients', 'clinic-doctors', 'clinic-packages'] },
                { key: 'organization', titleKey: 'dashboard_group_organization', pages: ['tasks', 'processes', 'users', 'departments', 'branches'] },
                { key: 'finance', titleKey: 'dashboard_group_finance', pages: ['rates', 'rates-charts', 'services'] },
                { key: 'monitoring', titleKey: 'dashboard_group_monitoring', pages: ['supervision', 'system-status', 'staff-activity'] },
                { key: 'account', titleKey: 'dashboard_group_account', pages: ['profile', 'internal-chat', 'announcements', 'panel-settings'] }
            ];
            function cardStatText(c, stats) {
                stats = stats || {};
                if (!c.statKey) return null;
                if (c.statKey === 'unreadConversations' && n(stats.unreadConversations) > 0) {
                    return dashFormatNum(stats.unreadConversations) + ' ' + c.statSuffix;
                }
                if (c.statAltKey && stats[c.statAltKey] != null) {
                    return dashFormatNum(stats[c.statAltKey]) + ' ' + (c.statAltSuffix || '');
                }
                if (stats[c.statKey] != null) {
                    return dashFormatNum(stats[c.statKey]) + ' ' + (c.statSuffix || '');
                }
                return null;
            }
            const paintCards = function(stats) {
                stats = stats || {};
                const defByPage = {};
                CARD_DEFS.forEach(function(c) { defByPage[c.page] = c; });
                const tenantSkills = (typeof currentUser !== 'undefined' && currentUser && currentUser.tenant && Array.isArray(currentUser.tenant.enabledSkills))
                    ? currentUser.tenant.enabledSkills
                    : null;
                const fxLocked = stats.planLimits && stats.planLimits.fxEnabled === false
                    && (!tenantSkills || tenantSkills.indexOf('fx_rates') >= 0);
                const hidden = (typeof HIDDEN_SECTIONS !== 'undefined' && Array.isArray(HIDDEN_SECTIONS)) ? HIDDEN_SECTIONS : [];
                let html = '';
                CARD_GROUPS.forEach(function(grp) {
                    let groupHtml = '';
                    grp.pages.forEach(function(page) {
                        const c = defByPage[page];
                        if (!c || !can(c.section)) return;
                        if (hidden.indexOf(page) >= 0 || (page === 'rates-charts' && hidden.indexOf('rates') >= 0)) return;
                        const stat = cardStatText(c, stats);
                        const badgeWarn = c.badgeWarn && c.statKey === 'unreadConversations' && n(stats.unreadConversations) > 0;
                        const badge = stat ? ('<span class="card-badge' + (badgeWarn ? ' warn' : '') + '">' + escapeHtml(stat) + '</span>') : '';
                        groupHtml += '<a href="#' + escapeHtml(c.page) + '" class="dashboard-card" data-page="' + escapeHtml(c.page) + '"><div class="card-icon"><svg viewBox="0 0 24 24"><use href="#' + c.icon + '"/></svg></div><div class="card-title">' + escapeHtml(c.title) + '</div>' + badge + '</a>';
                    });
                    if (!groupHtml && grp.key === 'finance' && fxLocked && can('rates')) {
                        groupHtml = '<div class="dashboard-card dashboard-card--locked"><div class="card-title">' + escapeHtml(t('dash_fx_locked_title')) + '</div><p class="card-meta">' + escapeHtml(t('dash_fx_locked_body')) + '</p></div>';
                    }
                    if (groupHtml) {
                        html += '<section class="dashboard-card-group"><h4 class="dashboard-group-title" data-i18n="' + grp.titleKey + '">' + t(grp.titleKey) + '</h4><div class="dashboard-cards-in-group">' + groupHtml + '</div></section>';
                    }
                });
                container.innerHTML = html || ('<div class="empty">' + (LANG === 'fa' ? 'دسترسی به بخشی وجود ندارد.' : t('no_data')) + '</div>');
                if (cardsTitleEl) cardsTitleEl.style.display = html ? '' : 'none';
            };
            if (kpiPrimaryEl) kpiPrimaryEl.innerHTML = can('conversations') ? dashboardSummarySkeleton(4) : '';
            if (summaryEl) summaryEl.innerHTML = dashboardDefSkeleton(6);
            if (queueEl && can('conversations')) queueEl.innerHTML = dashboardQueueSkeleton();
            if (queueWrapEl) queueWrapEl.hidden = !can('conversations');
            if (!container.querySelector('.dashboard-card')) paintCards({});
            let res;
            try {
                res = await fetchDashboardStats({ force: !!_attempt });
            } catch (e) {
                if (seq !== _loadDashboardSeq) return;
                if (summaryEl) summaryEl.innerHTML = '<div class="dashboard-load-error empty">' + t('loading_err') + '</div>';
                if (kpiPrimaryEl) kpiPrimaryEl.innerHTML = '';
                if (queueEl) queueEl.innerHTML = '<p class="dash-queue-error">' + escapeHtml(t('loading_err')) + '</p>';
                setDashboardError(container, cardsTitleEl, t('loading_err'));
                return;
            }
            if (seq !== _loadDashboardSeq) return;
            if (res.needLogin) return;
            if (!res.ok) {
                var errMsg = (res.status === 429)
                    ? tt('در حال بارگذاری آمار… چند ثانیه دیگر تلاش کنید.', 'Loading stats… please try again in a few seconds.', 'İstatistikler yükleniyor… birkaç saniye sonra tekrar deneyin.')
                    : ((res.data && res.data.error) ? res.data.error : t('loading_err'));
                if (summaryEl) summaryEl.innerHTML = '<div class="dashboard-load-error empty">' + escapeHtml(errMsg) + '</div>';
                if (kpiPrimaryEl) kpiPrimaryEl.innerHTML = '';
                if (queueEl) queueEl.innerHTML = '<p class="dash-queue-error">' + escapeHtml(errMsg) + '</p>';
                setDashboardError(container, cardsTitleEl, errMsg);
                if (res.status === 429 && (_attempt || 0) < 2) {
                    setTimeout(function () { if (seq === _loadDashboardSeq) loadDashboard((_attempt || 0) + 1); }, 2500);
                }
                return;
            }
            const stats = res.data || {};
            if (lastUpdatedEl) {
                var now = new Date();
                var timeStr = typeof fmtTZ === 'function' ? fmtTZ(now, 'time') : now.toLocaleTimeString();
                lastUpdatedEl.textContent = (t('dashboard_updated_at') || '') + ' ' + timeStr;
            }
            if (attentionEl) { attentionEl.innerHTML = ''; attentionEl.style.display = 'none'; }
            if (quickEl) quickEl.innerHTML = '';
            if (attentionEl && (n(stats.unreadConversations) > 0 || n(stats.unansweredConversations) > 0 || n(stats.unassignedConversations) > 0 || n(stats.tasksPending) > 0 || n(stats.unreadAnnouncements) > 0)) {
                const parts = [];
                if (can('conversations') && n(stats.unansweredConversations) > 0) parts.push('<a href="#conversations" class="dashboard-attention-link" data-dashboard-page="conversations" data-conv-tab="unanswered">' + dashFormatNum(stats.unansweredConversations) + ' ' + t('dashboard_stat_unanswered') + '</a>');
                if (can('conversations') && n(stats.unreadConversations) > 0) parts.push('<a href="#conversations" class="dashboard-attention-link" data-dashboard-page="conversations" data-conv-tab="unread">' + dashFormatNum(stats.unreadConversations) + ' ' + t('dashboard_stat_unread') + '</a>');
                if (can('conversations') && n(stats.unassignedConversations) > 0) parts.push('<a href="#conversations" class="dashboard-attention-link" data-dashboard-page="conversations" data-conv-tab="unassigned">' + dashFormatNum(stats.unassignedConversations) + ' ' + t('dashboard_stat_unassigned') + '</a>');
                if (can('tasks') && n(stats.tasksPending) > 0) parts.push('<a href="#tasks" class="dashboard-attention-link" data-dashboard-page="tasks">' + dashFormatNum(stats.tasksPending) + ' ' + t('dashboard_stat_tasks') + '</a>');
                if (can('announcements') && n(stats.unreadAnnouncements) > 0) parts.push('<a href="#announcements" class="dashboard-attention-link" data-dashboard-page="announcements">' + dashFormatNum(stats.unreadAnnouncements) + ' ' + t('dashboard_stat_announcements') + '</a>');
                if (parts.length) {
                    var needsLabel = (t('dashboard_needs_attention') || tt('نیاز به توجه', 'Needs attention', 'Dikkat')).replace(/[:：]\s*$/, '');
                    attentionEl.innerHTML = '<span class="dashboard-attention-label">' + escapeHtml(needsLabel) + '</span><span class="dashboard-attention-chips">' + parts.join('<span class="dash-att-sep" aria-hidden="true">·</span>') + '</span>';
                    attentionEl.style.display = 'flex';
                }
            }
            if (kpiPrimaryEl && can('conversations')) {
                const primaryItems = [
                    { page: 'conversations', num: dashFormatNum(n(stats.openConversations)), label: t('dashboard_stat_conversations'), warn: false, convTab: 'open' },
                    { page: 'conversations', num: dashFormatNum(n(stats.unreadConversations)), label: t('dashboard_stat_unread'), warn: n(stats.unreadConversations) > 0, convTab: 'unread' },
                    { page: 'conversations', num: dashFormatNum(n(stats.unansweredConversations)), label: t('dashboard_stat_unanswered'), warn: n(stats.unansweredConversations) > 0, convTab: 'unanswered' },
                    { page: 'conversations', num: dashFormatNum(n(stats.unassignedConversations)), label: t('dashboard_stat_unassigned'), warn: n(stats.unassignedConversations) > 0, convTab: 'unassigned' }
                ];
                kpiPrimaryEl.innerHTML = primaryItems.map(function(item) { return renderDashBlotterCell(item); }).join('');
            } else if (kpiPrimaryEl) kpiPrimaryEl.innerHTML = '';
            if (summaryEl) {
                const summaryItems = [];
                if (can('conversations')) summaryItems.push({ page: 'conversations', num: dashFormatNum(n(stats.todayMessages)), label: t('dashboard_stat_messages_today'), convTab: 'all' });
                if (can('tickets')) summaryItems.push({ page: 'tickets', num: dashFormatNum(n(stats.ticketsOpen)), label: t('dashboard_stat_tickets') });
                if (can('tasks')) summaryItems.push({ page: 'tasks', num: dashFormatNum(n(stats.tasksPending)), label: t('dashboard_stat_tasks'), warn: n(stats.tasksPending) > 0 });
                if (can('customers')) summaryItems.push({ page: 'customers', num: dashFormatNum(n(stats.totalCustomers)), label: t('dashboard_stat_customers') });
                if (can('staff_activity')) {
                    summaryItems.push({ page: 'staff-activity', num: dashFormatNum(n(stats.staffOnline)), label: t('dashboard_stat_online') });
                    summaryItems.push({ page: 'staff-activity', num: dashFormatNum(n(stats.loginsToday)), label: t('dashboard_stat_logins_today') });
                }
                if (stats.avgResponseTimeMinutes != null && can('conversations')) {
                    var avgMins = n(stats.avgResponseTimeMinutes);
                    summaryItems.push({ page: 'conversations', num: dashFormatDurationMinutes(avgMins), label: t('dashboard_avg_response') || t('avg_response_time') || 'Avg response time', convTab: 'all', warn: avgMins >= 60 });
                }
                if (stats.avgRating != null && can('conversations')) summaryItems.push({ page: 'conversations', num: dashFormatNum(stats.avgRating) + '/' + dashFormatNum(5), label: (t('dashboard_stat_satisfaction') || 'Satisfaction') + (stats.ratedConversationsCount ? ' (' + dashFormatNum(stats.ratedConversationsCount) + ')' : ''), convTab: 'all' });
                if (can('announcements') && n(stats.unreadAnnouncements) > 0) summaryItems.push({ page: 'announcements', num: dashFormatNum(n(stats.unreadAnnouncements)), label: t('dashboard_stat_announcements'), warn: true });
                summaryEl.innerHTML = summaryItems.map(function(item) { return renderDashDefRow(item); }).join('') || '<div class="dash-def-empty">' + tt('آمار دیگری برای نمایش نیست.', 'No additional stats.', 'Başka istatistik yok.') + '</div>';
            }
            var queueResult = { rows: [], kind: 'none' };
            if (can('conversations')) {
                try { queueResult = await fetchDashboardQueue(true, stats); } catch (_qErr) { queueResult = { rows: [], kind: 'none' }; }
                if (seq !== _loadDashboardSeq) return;
            }
            try { await waStatusPromise; } catch (_waErr) { /* status chip keeps the last known state */ }
            if (seq !== _loadDashboardSeq) return;
            renderDashboardQueue(queueEl, queueWrapEl, queueAllLink, queueResult, can('conversations'));
            if (quickEl) {
                const quickBtns = [];
                if (can('conversations')) quickBtns.push({ label: t('dashboard_quick_new_conv'), icon: 'icon-chat', quickAction: 'conv-new' });
                if (can('customers')) quickBtns.push({ label: t('dashboard_quick_new_customer'), icon: 'icon-user-plus', quickAction: 'customer-new' });
                if (can('tickets')) quickBtns.push({ label: t('dashboard_quick_new_ticket'), icon: 'icon-ticket', quickAction: 'ticket-new' });
                const quickHtml = quickBtns.map(function(b) {
                    return '<button type="button" class="btn-quick" data-quick-action="' + escapeHtml(b.quickAction) + '"><svg viewBox="0 0 24 24"><use href="#' + escapeHtml(b.icon) + '"/></svg>' + escapeHtml(b.label) + '</button>';
                }).join('');
                quickEl.innerHTML = quickHtml || '';
            }
            paintCards(stats);
            updateNavBadges(stats);
            renderProductFitCard(stats.productFit);
            renderContactFunnelCard(stats.contactFunnel);
            renderCommercialBanner(
                stats.planLimits,
                stats.whatsappTrial,
                stats.tenant || (typeof currentUser !== 'undefined' && currentUser && currentUser.tenant) || null
            );
        }

        function commercialHomeKind(plan, trial, tenant) {
            if (tenant && tenant.locked) return 'tenant_expired';
            if (tenant && tenant.status === 'trial') return 'tenant_trial';
            var status = trial && trial.status;
            if (status === 'active') return 'trial_active';
            if (status === 'expired') return 'trial_expired';
            if (plan && plan.tier === 'start') return 'start';
            return 'none';
        }

        function renderCommercialBanner(plan, trial, tenant) {
            var el = document.getElementById('dashboardCommercialBanner');
            if (!el) return;
            var kind = commercialHomeKind(plan, trial, tenant);
            if (kind === 'none') {
                el.hidden = true;
                el.innerHTML = '';
                return;
            }
            var title = '';
            var body = '';
            var actions = '';
            var extraClass = '';
            if (kind === 'tenant_trial') {
                extraClass = ' is-tenant-trial';
                title = t('tenant_trial_title');
                body = t('tenant_trial_body').replace('{days}', String(tenant.remainingDays != null ? tenant.remainingDays : '—'));
                actions = '<button type="button" class="btn-primary btn-sm" id="btnDashTenantPay">' + escapeHtml(t('tenant_pay_btn')) + '</button>';
            } else if (kind === 'tenant_expired') {
                extraClass = ' is-tenant-lock';
                title = t('tenant_paywall_title');
                body = tenant && tenant.lockCode === 'TENANT_SUSPENDED' ? t('tenant_paywall_suspended') : t('tenant_paywall_body');
                actions = '<button type="button" class="btn-primary btn-sm" id="btnDashTenantPay">' + escapeHtml(t('tenant_pay_btn')) + '</button>';
            } else if (kind === 'trial_active') {
                title = t('dash_trial_title');
                body = t('whatsapp_trial_active').replace('{days}', String(trial.remainingDays != null ? trial.remainingDays : trial.days));
                actions = '<a href="#whatsapp" class="btn-secondary btn-sm">' + escapeHtml(t('dash_trial_open_wa')) + '</a>';
                if (trial.canConvert) {
                    actions += '<button type="button" class="btn-primary btn-sm" id="btnDashTrialConvert">' + escapeHtml(t('whatsapp_trial_convert')) + '</button>';
                }
            } else if (kind === 'trial_expired') {
                title = t('dash_trial_expired_title');
                body = t('whatsapp_trial_expired');
                actions = '<a href="#whatsapp" class="btn-secondary btn-sm">' + escapeHtml(t('dash_trial_open_wa')) + '</a>';
            } else {
                title = t('dash_plan_start_title');
                var staffCap = plan.staffLimit == null ? '∞' : String(plan.staffLimit);
                var branchCap = plan.branchLimit == null ? '∞' : String(plan.branchLimit);
                var staff = (plan.staffCount != null ? plan.staffCount : '—') + ' / ' + staffCap;
                var branches = (plan.branchCount != null ? plan.branchCount : '—') + ' / ' + branchCap;
                body = t('dash_plan_start_body').replace('{staff}', staff).replace('{branches}', branches);
                if (typeof canAccessSection === 'function' && canAccessSection('panel_settings')) {
                    actions += '<a href="#panel-settings" class="btn-secondary btn-sm">' + escapeHtml(t('dash_plan_open_settings')) + '</a>';
                }
                actions += '<a href="/procurement" target="_blank" rel="noopener" class="btn-secondary btn-sm">' + escapeHtml(t('dash_plan_procurement')) + '</a>';
            }
            el.innerHTML = '<div class="commercial-home-card' + extraClass + '"><h3>' + escapeHtml(title) + '</h3><p>' + escapeHtml(body) + '</p><div class="commercial-home-actions">' + actions + '</div></div>';
            el.hidden = false;
        }

        function showTenantPaywall(payload) {
            var el = document.getElementById('tenantPaywall');
            if (!el) return;
            var data = payload || {};
            if (data.data && (data.data.code || data.data.lockCode)) data = data.data;
            var code = data.code || data.lockCode || 'TRIAL_EXPIRED';
            var titleEl = document.getElementById('tenantPaywallTitle');
            var bodyEl = document.getElementById('tenantPaywallBody');
            if (titleEl) titleEl.textContent = t('tenant_paywall_title');
            if (bodyEl) {
                bodyEl.textContent = code === 'TENANT_SUSPENDED'
                    ? t('tenant_paywall_suspended')
                    : (data.error || t('tenant_paywall_body'));
            }
            el.hidden = false;
            el.setAttribute('aria-hidden', 'false');
            document.body.classList.add('tenant-paywall-open');
            ensureTenantCryptoPaywall();
        }
        window.showTenantPaywall = showTenantPaywall;

        function hideTenantPaywall() {
            var el = document.getElementById('tenantPaywall');
            if (el) {
                el.hidden = true;
                el.setAttribute('aria-hidden', 'true');
            }
            document.body.classList.remove('tenant-paywall-open');
        }

        var _tenantCryptoCfg = null;
        var _tenantQuoteOnly = false;
        var _tenantCryptoNetwork = null;
        var _tenantCryptoWa = '';

        function tenantSalesWhatsAppUrl(text) {
            var phone = '';
            if (_tenantCryptoCfg && _tenantCryptoCfg.whatsapp) phone = String(_tenantCryptoCfg.whatsapp).replace(/\D/g, '');
            if (!phone && _tenantCryptoWa) phone = String(_tenantCryptoWa).replace(/\D/g, '');
            if (!phone) phone = '905010676486';
            return 'https://wa.me/' + phone + '?text=' + encodeURIComponent(text || '');
        }

        function setTenantCryptoMsg(text, isError) {
            var msg = document.getElementById('tenantPaywallCryptoMsg');
            if (!msg) return;
            if (!text) {
                msg.hidden = true;
                msg.textContent = '';
                msg.classList.remove('is-error');
                return;
            }
            msg.hidden = false;
            msg.textContent = text;
            msg.classList.toggle('is-error', !!isError);
        }

        function selectTenantCryptoNetwork(networkId) {
            if (!_tenantCryptoCfg || !_tenantCryptoCfg.wallets) return;
            var wallet = null;
            for (var i = 0; i < _tenantCryptoCfg.wallets.length; i++) {
                if (_tenantCryptoCfg.wallets[i].id === networkId) {
                    wallet = _tenantCryptoCfg.wallets[i];
                    break;
                }
            }
            if (!wallet && _tenantCryptoCfg.wallets.length) wallet = _tenantCryptoCfg.wallets[0];
            if (!wallet) return;
            _tenantCryptoNetwork = wallet.id;
            var nets = document.getElementById('tenantPaywallNetworks');
            if (nets) {
                var buttons = nets.querySelectorAll('.tenant-paywall-net-btn');
                for (var b = 0; b < buttons.length; b++) {
                    buttons[b].classList.toggle('is-active', buttons[b].getAttribute('data-network') === wallet.id);
                }
            }
            var box = document.getElementById('tenantPaywallWalletBox');
            var addr = document.getElementById('tenantPaywallAddress');
            var qr = document.getElementById('tenantPaywallQr');
            var amount = document.getElementById('tenantPaywallAmount');
            if (box) box.hidden = false;
            if (addr) addr.textContent = wallet.address || '';
            if (qr) {
                if (wallet.qrUrl) {
                    qr.src = wallet.qrUrl;
                    qr.alt = wallet.asset + ' ' + wallet.network;
                    qr.hidden = false;
                } else {
                    qr.hidden = true;
                }
            }
            if (amount) {
                amount.textContent = wallet.amountLabel
                    ? (t('tenant_paywall_send') + ' ' + wallet.amountLabel + ' · ' + wallet.network)
                    : '';
            }
        }

        function renderTenantCryptoPaywall(cfg) {
            var wrap = document.getElementById('tenantPaywallCrypto');
            var claimBtn = document.getElementById('btnTenantPaywallClaim');
            var checkoutBtn = document.getElementById('btnTenantPaywallCheckout');
            if (!wrap) return;
            _tenantCryptoCfg = cfg && cfg.enabled ? cfg : null;
            if (_tenantCryptoCfg && _tenantCryptoCfg.whatsapp) {
                _tenantCryptoWa = String(_tenantCryptoCfg.whatsapp);
            }
            if (!_tenantCryptoCfg || !_tenantCryptoCfg.wallets || !_tenantCryptoCfg.wallets.length) {
                wrap.hidden = true;
                if (claimBtn) claimBtn.hidden = true;
                if (checkoutBtn) checkoutBtn.hidden = false;
                return;
            }
            wrap.hidden = false;
            if (claimBtn) claimBtn.hidden = false;
            if (checkoutBtn) {
                checkoutBtn.hidden = true;
            }
            var nets = document.getElementById('tenantPaywallNetworks');
            if (nets) {
                nets.innerHTML = _tenantCryptoCfg.wallets.map(function (w) {
                    return '<button type="button" class="tenant-paywall-net-btn" role="option" data-network="' +
                        escapeHtml(w.id) + '">' + escapeHtml(w.asset + ' · ' + w.network) + '</button>';
                }).join('');
            }
            var preferred = _tenantCryptoCfg.preferredNetwork || 'usdt_trc20';
            selectTenantCryptoNetwork(preferred);
            setTenantCryptoMsg('', false);
        }

        async function ensureTenantCryptoPaywall() {
            try {
                var res = await apiFetch('/api/billing/config');
                var data = (res && res.data) ? res.data : null;
                _tenantQuoteOnly = !!(data && data.mode === 'quote');
                var quoteBtn = document.getElementById('btnTenantPaywallQuote');
                if (quoteBtn) quoteBtn.hidden = !_tenantQuoteOnly;
                if (_tenantQuoteOnly) {
                    renderTenantCardGateways(null);
                    renderTenantCryptoPaywall(null);
                    var payBtn = document.getElementById('btnTenantPaywallCheckout');
                    if (payBtn) payBtn.hidden = true;
                    var body = document.getElementById('tenantPaywallBody');
                    if (body) body.textContent = t('tenant_paywall_quote_body');
                    return;
                }
                renderTenantCardGateways(data && data.gateways);
                if (data && data.crypto && data.crypto.enabled) {
                    renderTenantCryptoPaywall(data.crypto);
                } else if (data && data.mode === 'crypto') {
                    renderTenantCryptoPaywall(data.crypto || data);
                } else {
                    renderTenantCryptoPaywall(null);
                }
            } catch (_) {
                renderTenantCardGateways(null);
                renderTenantCryptoPaywall(null);
            }
            if (_tenantGatewayCfg) {
                var legacyBtn = document.getElementById('btnTenantPaywallCheckout');
                if (legacyBtn) legacyBtn.hidden = true;
            }
        }

        var _tenantGatewayCfg = null;
        var _paddleReady = null;

        function setTenantCardMsg(text, isError) {
            var msg = document.getElementById('tenantPaywallCardMsg');
            if (!msg) return;
            msg.hidden = !text;
            msg.textContent = text || '';
            msg.classList.toggle('is-error', !!isError);
        }

        function renderTenantCardGateways(gw) {
            var wrap = document.getElementById('tenantPaywallCard');
            if (!wrap) return;
            var iy = !!(gw && gw.iyzico && gw.iyzico.enabled);
            var pd = !!(gw && gw.paddle && gw.paddle.enabled);
            _tenantGatewayCfg = (iy || pd) ? gw : null;
            wrap.hidden = !_tenantGatewayCfg;
            var iyBtn = document.getElementById('btnTenantPayIyzico');
            var pdBtn = document.getElementById('btnTenantPayPaddle');
            if (iyBtn) iyBtn.hidden = !iy;
            if (pdBtn) pdBtn.hidden = !pd;
            var price = document.getElementById('tenantPayIyzicoPrice');
            if (price) {
                price.textContent = iy
                    ? (gw.iyzico.amount + ' ' + gw.iyzico.currency + ' / ' + gw.iyzico.periodDays + ' ' + t('tenant_paywall_days'))
                    : '';
            }
            setTenantCardMsg('', false);
        }

        function tenantPayConsentOk() {
            var box = document.getElementById('tenantPaywallConsent');
            if (box && box.checked) return true;
            setTenantCardMsg(t('tenant_paywall_consent_required'), true);
            if (box) box.focus();
            return false;
        }

        function openTenantIyzicoForm() {
            var form = document.getElementById('tenantPaywallBilling');
            if (!form) return;
            form.hidden = false;
            var nameInput = form.querySelector('[name="fullName"]');
            if (nameInput && !nameInput.value && typeof currentUser !== 'undefined' && currentUser && currentUser.name) {
                nameInput.value = String(currentUser.name);
            }
            if (nameInput) nameInput.focus();
        }

        async function submitTenantIyzicoCheckout(form) {
            if (!tenantPayConsentOk()) return;
            var billing = {};
            ['fullName', 'companyName', 'identityNumber', 'taxOffice', 'country', 'city', 'address', 'gsmNumber'].forEach(function (k) {
                var el = form.querySelector('[name="' + k + '"]');
                billing[k] = el ? String(el.value || '').trim() : '';
            });
            var btn = document.getElementById('btnTenantIyzicoContinue');
            if (btn) btn.disabled = true;
            setTenantCardMsg(t('tenant_paywall_redirecting'), false);
            try {
                var res = await apiFetch('/api/billing/iyzico/checkout', {
                    method: 'POST',
                    body: JSON.stringify({ billing: billing, acceptTerms: true, locale: typeof LANG !== 'undefined' ? LANG : 'en' })
                });
                var url = res && res.ok && res.data ? String(res.data.url || '') : '';
                if (url.indexOf('https://') === 0) {
                    window.location.href = url;
                    return;
                }
                var field = res && res.data && res.data.field;
                if (field) {
                    var bad = form.querySelector('[name="' + field + '"]');
                    if (bad) bad.focus();
                    setTenantCardMsg(t('tenant_billing_invalid_' + field) || (res.data && res.data.error), true);
                } else {
                    setTenantCardMsg((res && res.data && res.data.error) || (res && res.error) || t('tenant_paywall_card_fail'), true);
                }
            } catch (err) {
                setTenantCardMsg((err && err.message) || t('tenant_paywall_card_fail'), true);
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        function loadPaddleJs() {
            if (window.Paddle) return Promise.resolve(window.Paddle);
            if (_paddleReady) return _paddleReady;
            _paddleReady = new Promise(function (resolve, reject) {
                var s = document.createElement('script');
                s.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
                s.async = true;
                s.onload = function () { window.Paddle ? resolve(window.Paddle) : reject(new Error('paddle_unavailable')); };
                s.onerror = function () { _paddleReady = null; reject(new Error('paddle_unavailable')); };
                document.head.appendChild(s);
            });
            return _paddleReady;
        }

        async function waitTenantActivation(attempt) {
            var n = attempt || 0;
            try {
                var res = await apiFetch('/api/tenants/me');
                var tenant = res && res.data && res.data.tenant;
                if (tenant && !tenant.locked && tenant.status === 'active') {
                    setTenantCardMsg(t('tenant_paywall_card_ok'), false);
                    setTimeout(function () { hideTenantPaywall(); window.location.reload(); }, 900);
                    return;
                }
            } catch (_) {}
            if (n >= 20) {
                setTenantCardMsg(t('tenant_paywall_card_pending'), false);
                return;
            }
            setTimeout(function () { waitTenantActivation(n + 1); }, 3000);
        }

        async function startTenantPaddleCheckout() {
            if (!tenantPayConsentOk()) return;
            var btn = document.getElementById('btnTenantPayPaddle');
            if (btn) btn.disabled = true;
            setTenantCardMsg(t('tenant_paywall_opening'), false);
            try {
                var res = await apiFetch('/api/billing/paddle/transaction', {
                    method: 'POST',
                    body: JSON.stringify({ acceptTerms: true })
                });
                var d = res && res.ok ? res.data : null;
                if (!d || !d.transactionId || !d.clientToken) {
                    setTenantCardMsg((res && res.data && res.data.error) || t('tenant_paywall_card_fail'), true);
                    return;
                }
                var Paddle = await loadPaddleJs();
                if (!window.__fxgPaddleInit) {
                    if (d.environment === 'sandbox' && Paddle.Environment) Paddle.Environment.set('sandbox');
                    Paddle.Initialize({
                        token: d.clientToken,
                        eventCallback: function (ev) {
                            if (ev && ev.name === 'checkout.completed') {
                                setTenantCardMsg(t('tenant_paywall_card_activating'), false);
                                waitTenantActivation(0);
                            }
                        }
                    });
                    window.__fxgPaddleInit = true;
                }
                setTenantCardMsg('', false);
                Paddle.Checkout.open({
                    transactionId: d.transactionId,
                    settings: { displayMode: 'overlay', locale: (typeof LANG !== 'undefined' && LANG === 'tr') ? 'tr' : 'en' }
                });
            } catch (err) {
                var failMsg = err && err.message && err.message !== 'paddle_unavailable' ? err.message : '';
                setTenantCardMsg(failMsg || t('tenant_paywall_card_fail'), true);
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        document.addEventListener('submit', function (e) {
            var form = e.target;
            if (!form || form.id !== 'tenantPaywallBilling') return;
            e.preventDefault();
            submitTenantIyzicoCheckout(form);
        });

        (function announceGatewayReturn() {
            var m = /[?&]billing=(success|received|review|failed|error)\b/.exec(window.location.search || '');
            if (!m) return;
            var key = 'tenant_billing_return_' + m[1];
            try {
                var u = new URL(window.location.href);
                u.searchParams.delete('billing');
                window.history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
            } catch (_) {}
            setTimeout(function () {
                if (typeof toast === 'function') toast(t(key), m[1] === 'failed' || m[1] === 'error');
            }, 1200);
        })();

        async function claimTenantCryptoPayment() {
            var claimBtn = document.getElementById('btnTenantPaywallClaim');
            var txInput = document.getElementById('tenantPaywallTxId');
            var txId = txInput ? String(txInput.value || '').trim() : '';
            if (!_tenantCryptoNetwork) {
                setTenantCryptoMsg(t('tenant_paywall_pick_network'), true);
                return;
            }
            if (!txId) {
                setTenantCryptoMsg(t('tenant_paywall_txid_required'), true);
                return;
            }
            if (claimBtn) claimBtn.disabled = true;
            setTenantCryptoMsg(t('tenant_paywall_claiming'), false);
            var holdClaim = false;
            try {
                var res = await apiFetch('/api/billing/crypto/claim', {
                    method: 'POST',
                    body: JSON.stringify({ network: _tenantCryptoNetwork, txId: txId })
                });
                if (res && res.ok && res.data && res.data.ok) {
                    holdClaim = true;
                    setTenantCryptoMsg(res.data.message || t('tenant_paywall_claim_ok'), false);
                    if (res.data.activated || res.data.alreadyActive) {
                        if (typeof toast === 'function') toast(t('tenant_paywall_claim_ok'));
                        setTimeout(function () {
                            hideTenantPaywall();
                            window.location.reload();
                        }, 900);
                        return;
                    }
                    setTenantCryptoMsg(res.data.message || t('tenant_paywall_claim_pending'), false);
                    if (txInput) txInput.disabled = true;
                    if (claimBtn) claimBtn.textContent = t('tenant_paywall_claim_pending_btn');
                    return;
                }
                setTenantCryptoMsg((res && res.error) || t('tenant_paywall_claim_fail'), true);
            } catch (err) {
                setTenantCryptoMsg((err && err.message) || t('tenant_paywall_claim_fail'), true);
            } finally {
                if (claimBtn && !holdClaim) claimBtn.disabled = false;
            }
        }

        async function startTenantCheckout() {
            var btn = document.getElementById('btnTenantPaywallCheckout');
            var dashBtn = document.getElementById('btnDashTenantPay');
            if (btn) btn.disabled = true;
            if (dashBtn) dashBtn.disabled = true;
            try {
                await ensureTenantCryptoPaywall();
                if (_tenantQuoteOnly) {
                    window.location.href = 'https://fxguard.io/contact?purpose=quote';
                    return;
                }
                if ((_tenantCryptoCfg && _tenantCryptoCfg.enabled) || _tenantGatewayCfg) {
                    showTenantPaywall({ code: 'TRIAL_EXPIRED' });
                    if (!_tenantGatewayCfg && typeof toast === 'function') toast(t('tenant_paywall_crypto_lead'));
                    return;
                }
                var email = (typeof currentUser !== 'undefined' && currentUser && currentUser.email) ? currentUser.email : '';
                var res = await apiFetch('/api/billing/checkout', {
                    method: 'POST',
                    body: JSON.stringify({ email: email })
                });
                if (res.ok && res.data && res.data.mode === 'crypto' && res.data.crypto) {
                    renderTenantCryptoPaywall(res.data.crypto);
                    showTenantPaywall({ code: 'TRIAL_EXPIRED' });
                    return;
                }
                if (res.ok && res.data && res.data.url) {
                    window.location.href = res.data.url;
                    return;
                }
                var msg = (typeof currentUser !== 'undefined' && currentUser && currentUser.tenant && currentUser.tenant.slug)
                    ? ('Hi, I want to activate FXGuard Cloud after trial. Panel: ' + currentUser.tenant.slug)
                    : 'Hi, I want to activate FXGuard Cloud after the free trial.';
                window.open(tenantSalesWhatsAppUrl(msg), '_blank', 'noopener');
                if (typeof toast === 'function') {
                    toast((res && res.error) || t('tenant_paywall_billing_off'), true);
                }
            } finally {
                if (btn) btn.disabled = false;
                if (dashBtn) dashBtn.disabled = false;
            }
        }
        window.startTenantCheckout = startTenantCheckout;

        function renderContactFunnelCard(funnel) {
            var el = document.getElementById('dashboardContactFunnel');
            if (!el) return;
            if (!funnel) { el.hidden = true; el.innerHTML = ''; return; }
            var by = funnel.byPurpose || {};
            var keys = ['demo', 'trial', 'purchase', 'quote', 'license', 'managed', 'support', 'other'];
            var rows = keys.map(function(k) {
                var n = by[k] || 0;
                return '<li><span>' + escapeHtml(t('lead_purpose_' + k)) + '</span><strong>' + n + '</strong></li>';
            }).join('');
            el.innerHTML = '<div class="product-fit-card">' +
                '<h3 class="product-fit-title">' + escapeHtml(t('contact_funnel_title')) + '</h3>' +
                '<p class="product-fit-share">' + escapeHtml(String(funnel.total || 0)) + ' — ' + escapeHtml(t('contact_funnel_total')) + '</p>' +
                (funnel.stripePaid ? ('<p class="product-fit-hint text-muted">' + escapeHtml(String(funnel.stripePaid)) + ' — ' + escapeHtml(t('contact_funnel_stripe')) + '</p>') : '') +
                '<ul class="contact-funnel-list">' + rows + '</ul>' +
                '</div>';
            el.hidden = false;
        }

        function renderProductFitCard(fit) {
            var el = document.getElementById('dashboardProductFit');
            if (!el) return;
            if (!fit) { el.hidden = true; el.innerHTML = ''; return; }
            var pct = fit.panelSharePct;
            var shareLine = (pct == null)
                ? escapeHtml(t('product_fit_none'))
                : (escapeHtml(String(pct)) + '% — ' + escapeHtml(t('product_fit_share')));
            var warn = pct != null && fit.panelShareOk === false;
            var html = '<div class="product-fit-card' + (warn ? ' product-fit-card--warn' : '') + '">' +
                '<h3 class="product-fit-title">' + escapeHtml(t('product_fit_title')) + '</h3>' +
                '<p class="product-fit-share">' + shareLine + '</p>' +
                '<p class="product-fit-hint text-muted">' + escapeHtml(t('product_fit_target')) + '</p>';
            if (fit.seanEllis && fit.seanEllis.ask) {
                html += '<p class="product-fit-ask">' + escapeHtml(t('product_fit_ask')) + '</p>' +
                    '<div class="product-fit-actions">' +
                    '<button type="button" class="btn-secondary btn-sm" data-fit-answer="very">' + escapeHtml(t('product_fit_very')) + '</button>' +
                    '<button type="button" class="btn-secondary btn-sm" data-fit-answer="somewhat">' + escapeHtml(t('product_fit_somewhat')) + '</button>' +
                    '<button type="button" class="btn-secondary btn-sm" data-fit-answer="not">' + escapeHtml(t('product_fit_not')) + '</button>' +
                    '</div>';
            }
            html += '</div>';
            el.innerHTML = html;
            el.hidden = false;
            el.querySelectorAll('[data-fit-answer]').forEach(function(btn) {
                btn.addEventListener('click', function() {
                    var answer = btn.getAttribute('data-fit-answer');
                    apiFetch('/api/analytics/product-fit/survey', { method: 'POST', body: JSON.stringify({ answer: answer }) }).then(function(res) {
                        if (res.ok && res.data && res.data.productFit) renderProductFitCard(res.data.productFit);
                    });
                });
            });
        }

        window._marqueeAnnouncements = [];
        function pauseAnnouncementMarquee() { const el = document.querySelector('.announcement-marquee-inner'); if (el) el.classList.add('paused'); }
        function resumeAnnouncementMarquee() { const el = document.querySelector('.announcement-marquee-inner'); if (el) el.classList.remove('paused'); }
        function getAnnMarqueeDismissedKey() {
            const uid = (currentUser && currentUser.id) ? String(currentUser.id) : 'guest';
            return 'ann_marquee_dismissed_' + uid;
        }
        function closeAnnouncementMarquee() { 
            const el = document.getElementById('announcementMarquee'); 
            if (el) { 
                el.style.display = 'none'; 
                const ids = (window._marqueeAnnouncements || []).map(function(a) { return String(a.id); });
                try { localStorage.setItem(getAnnMarqueeDismissedKey(), JSON.stringify(ids)); } catch (e) {}
            }
            // Show toggle button
            const toggleBtn = document.getElementById('headerAnnToggleBtn');
            if (toggleBtn) toggleBtn.style.display = 'flex';
        }
        /** دکمهٔ «بیشتر» نوار اعلان — رفتن به صفحهٔ اعلان‌ها */
        function handleAnnMoreClick(e) {
            if (e && e.preventDefault) e.preventDefault();
            if (typeof showPage === 'function') showPage('announcements');
        }
        function openAnnouncementMarquee() {
            const el = document.getElementById('announcementMarquee');
            if (el) el.style.display = 'flex';
            // Hide toggle button
            const toggleBtn = document.getElementById('headerAnnToggleBtn');
            if (toggleBtn) toggleBtn.style.display = 'none';
        }
        function toggleAnnouncementMarquee() {
            const el = document.getElementById('announcementMarquee');
            if (el && el.style.display !== 'none') {
                closeAnnouncementMarquee();
            } else {
                showAnnouncementMarquee();
            }
        }
        function showAnnouncementMarquee() {
            const el = document.getElementById('announcementMarquee');
            if (el && window._marqueeAnnouncements && window._marqueeAnnouncements.length > 0) {
                el.style.display = 'flex';
            }
            // Hide toggle button
            const toggleBtn = document.getElementById('headerAnnToggleBtn');
            if (toggleBtn) toggleBtn.style.display = 'none';
        }
        function checkAnnouncementMarqueeVisibility() {
            const el = document.getElementById('announcementMarquee');
            const toggleBtn = document.getElementById('headerAnnToggleBtn');
            const announcements = window._marqueeAnnouncements || [];
            if (el && el.style.display !== 'none') {
                if (toggleBtn) toggleBtn.style.display = 'none';
            } else if (announcements.length > 0 && toggleBtn) {
                toggleBtn.style.display = 'flex';
            } else if (toggleBtn) {
                toggleBtn.style.display = 'none';
            }
        }
        function handleMarqueeItemClick(e) {
            const item = e.target.closest('.announcement-marquee-item');
            if (!item) return;
            const id = item.getAttribute('data-id');
            if (!id) return;
            marqueeAnnouncementClick(id);
        }
        function pauseTickerRatesMarquee() { const el = document.getElementById('ratesMarqueeInner'); if (el) el.classList.add('paused'); }
        function resumeTickerRatesMarquee() { const el = document.getElementById('ratesMarqueeInner'); if (el) el.classList.remove('paused'); }
        function renderMarqueeItem(a) {
            const badge = a.isImportant ? '<span class="ann-marquee-badge important">' + (t('ann_type_important') || 'Important') + '</span>' : '<span class="ann-marquee-badge info">' + (t('ann_type_info') || 'Info') + '</span>';
            const text = (a.title || '') + (a.body ? (LANG === 'fa' ? ': ' : ': ') + String(a.body).substring(0, 80) + (a.body.length > 80 ? '…' : '') : '');
            return '<div class="announcement-marquee-item' + (a.isImportant ? ' ann-important' : '') + '" data-id="' + escapeHtml(a.id) + '" style="cursor:pointer;"><span class="ann-marquee-badge-wrap">' + badge + '</span><span class="ann-marquee-sep">|</span><span class="ann-marquee-text">' + escapeHtml(text) + '</span></div>';
        }
        function marqueeAnnouncementClick(id) {
            const a = (window._marqueeAnnouncements || []).find(function(x) { return String(x.id) === String(id); });
            if (a) {
                apiFetch('/api/announcements/' + id + '/read', { method: 'POST' }).then(function() {
                    loadGeneralAnnouncementsMarquee();
                    fetchDashboardStats().then(function(r) { if (r.ok && r.data && typeof updateNavBadges === 'function') updateNavBadges(r.data); }).catch(function(){});
                });
                showAnnouncementModal(a);
            } else {
                showPage('announcements');
                setTimeout(function() {
                    const el = document.querySelector('.announcement-item[data-id="' + id + '"]');
                    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('highlight'); }
                }, 300);
            }
        }
        async function loadGeneralAnnouncementsMarquee() {
            const banner = document.getElementById('announcementMarquee');
            if (!banner) return;
            if (HIDDEN_SECTIONS && HIDDEN_SECTIONS.indexOf('announcements') >= 0) { banner.style.display = 'none'; return; }
            try {
                const res = await apiFetch('/api/announcements/for-me');
                if (res.needLogin || !res.ok) { banner.style.display = 'none'; return; }
                const list = (res.data && res.data.data) ? res.data.data : [];
                let general = list.filter(function(a) { return a.targetType === 'all'; });
                const seenIds = {};
                general = general.filter(function(a) { if (a.id && seenIds[a.id]) return false; if (a.id) seenIds[a.id] = true; return true; });
                if (general.length === 0) { banner.style.display = 'none'; return; }
                window._marqueeAnnouncements = general;
                const inner = banner.querySelector('.announcement-marquee-inner');
                const countEl = document.getElementById('annMarqueeCount');
                if (countEl) { countEl.textContent = general.length; countEl.style.display = general.length > 1 ? 'inline' : 'none'; }
                if (inner) {
                    const html = general.map(renderMarqueeItem).join('');
                    inner.innerHTML = html;
                    delete inner.dataset.marqueeDuplicated;
                    const track = banner.querySelector('.announcement-marquee-track');
                    function updateMarqueeMode() {
                        if (!track) return;
                        const fits = inner.scrollWidth <= track.clientWidth;
                        if (!fits && !inner.dataset.marqueeDuplicated) {
                            inner.innerHTML = inner.innerHTML + inner.innerHTML;
                            inner.dataset.marqueeDuplicated = '1';
                        }
                        inner.classList.toggle('centered', fits);
                        inner.classList.toggle('scrolling', !fits);
                        track.classList.toggle('announcement-centered', fits);
                    }
                    inner.classList.remove('centered', 'scrolling');
                    if (track) {
                        requestAnimationFrame(updateMarqueeMode);
                        if (typeof ResizeObserver !== 'undefined') {
                            if (track._marqueeRo) track._marqueeRo.disconnect();
                            track._marqueeRo = new ResizeObserver(updateMarqueeMode);
                            track._marqueeRo.observe(track);
                        }
                    } else {
                        inner.classList.add('scrolling');
                    }
                }
                const currentIds = general.map(function(a) { return String(a.id); });
                let dismissedIds = [];
                try {
                    const stored = localStorage.getItem(getAnnMarqueeDismissedKey());
                    if (stored) dismissedIds = JSON.parse(stored) || [];
                } catch (e) {}
                const hasNew = currentIds.some(function(id) { return dismissedIds.indexOf(id) === -1; });
                const toggleBtn = document.getElementById('headerAnnToggleBtn');
                if (dismissedIds.length > 0 && !hasNew) {
                    banner.style.display = 'none';
                    if (toggleBtn) toggleBtn.style.display = 'flex';
                } else {
                    banner.style.display = 'block';
                    if (toggleBtn) toggleBtn.style.display = 'none';
                }
            } catch (e) { banner.style.display = 'none'; }
        }

        let announcementsTab = 'all';
        let announcementsData = [];
        let announcementsSearchQuery = '';
        let announcementsSort = 'newest';
        function toggleAnnouncementSendForm() {
            const box = document.getElementById('announcementSendBox');
            const toggle = document.getElementById('annSendFormToggle');
            const textSpan = toggle ? toggle.querySelector('.ann-send-toggle-text') : null;
            if (box && toggle) {
                box.classList.toggle('collapsed');
                const isCollapsed = box.classList.contains('collapsed');
                toggle.setAttribute('aria-expanded', !isCollapsed);
                if (textSpan) textSpan.textContent = t(isCollapsed ? 'ann_expand' : 'ann_collapse');
            }
        }
        function resetAnnouncementForm() {
            const titleEl = document.getElementById('annTitle');
            const bodyEl = document.getElementById('annBody');
            const importantEl = document.getElementById('annImportant');
            if (titleEl) titleEl.value = '';
            if (bodyEl) bodyEl.value = '';
            if (importantEl) importantEl.checked = false;
            const hintEl = document.getElementById('annImportantHint');
            if (hintEl) hintEl.style.display = 'none';
            toast(LANG === 'fa' ? 'فرم پاک شد' : 'Form cleared');
        }
        function toggleAnnImportantHint() {
            const importantEl = document.getElementById('annImportant');
            const hintEl = document.getElementById('annImportantHint');
            if (hintEl && importantEl) hintEl.style.display = importantEl.checked ? 'block' : 'none';
        }
        function filterAnnouncementsBySearch(q) {
            announcementsSearchQuery = (q || '').trim().toLowerCase();
            renderAnnouncementsList();
        }
        function setAnnouncementsTab(tab) {
            announcementsTab = tab || 'all';
            document.querySelectorAll('.announcements-tab').forEach(function(b) { b.classList.toggle('active', b.getAttribute('data-tab') === announcementsTab); });
            renderAnnouncementsList();
        }
        function setAnnouncementsSort(sort) {
            announcementsSort = sort || 'newest';
            const sel = document.getElementById('announcementSort');
            if (sel) sel.value = announcementsSort;
            renderAnnouncementsList();
        }
        function filterAnnouncementsByTab(list) {
            if (announcementsTab === 'all') return list;
            if (announcementsTab === 'general') return list.filter(function(a) { return a.targetType === 'all'; });
            if (announcementsTab === 'department') return list.filter(function(a) { return a.targetType === 'department'; });
            if (announcementsTab === 'personal') return list.filter(function(a) { return a.targetType === 'user'; });
            return list;
        }
        function sortAnnouncements(list) {
            const arr = list.slice();
            if (announcementsSort === 'oldest') arr.sort(function(a, b) { return new Date(a.createdAt || 0) - new Date(b.createdAt || 0); });
            else if (announcementsSort === 'important') arr.sort(function(a, b) { const ai = a.isImportant ? 1 : 0; const bi = b.isImportant ? 1 : 0; if (bi !== ai) return bi - ai; return new Date(b.createdAt || 0) - new Date(a.createdAt || 0); });
            else arr.sort(function(a, b) { return new Date(b.createdAt || 0) - new Date(a.createdAt || 0); });
            return arr;
        }
        function annTargetLabel(a) {
            if (a.targetType === 'all') return t('ann_all');
            if (a.targetType === 'department' && a.targetId) return a.targetName || t('ann_one_dept');
            if (a.targetType === 'user' && a.targetId) return a.targetName || t('ann_one_user');
            return '';
        }
        async function loadAnnouncements() {
            const list = document.getElementById('announcementList');
            if (!list) return;
            list.innerHTML = t('loading');
            const res = await apiFetch('/api/announcements/for-me');
            if (res.needLogin) return;
            if (!res.ok) { list.innerHTML = '<div class="empty">' + escapeHtml(res.data && res.data.error ? res.data.error : t('err_generic')) + '</div>'; return; }
            announcementsData = (res.data && res.data.data) || [];
            renderAnnouncementsList();
            // mark همه اعلان‌های خوانده‌نشده به عنوان خوانده‌شده
            const unread = announcementsData.filter(function(a) { return !a.read; });
            if (unread.length > 0) {
                Promise.all(unread.map(function(a) {
                    return apiFetch('/api/announcements/' + a.id + '/read', { method: 'POST' }).catch(function(){});
                })).then(function() {
                    unread.forEach(function(a) { a.read = true; });
                    renderAnnouncementsList();
                    fetchDashboardStats().then(function(r) {
                        if (r.ok && r.data && typeof updateNavBadges === 'function') updateNavBadges(r.data);
                    }).catch(function(){});
                });
            }
        }
        function renderAnnouncementsList() {
            const list = document.getElementById('announcementList');
            if (!list) return;
            let filtered = filterAnnouncementsByTab(announcementsData);
            if (announcementsSearchQuery) {
                const q = announcementsSearchQuery;
                filtered = filtered.filter(function(a) {
                    const title = (a.title || '').toLowerCase();
                    const body = (a.body || '').toLowerCase();
                    const fromName = (a.fromUser && a.fromUser.name || '').toLowerCase();
                    return title.indexOf(q) >= 0 || body.indexOf(q) >= 0 || fromName.indexOf(q) >= 0;
                });
            }
            filtered = sortAnnouncements(filtered);
            if (filtered.length === 0) { list.className = 'announcements-list empty'; list.innerHTML = '<span class="empty-icon">📢</span><p class="empty-text">' + (t('ann_empty') || (LANG === 'fa' ? 'اعلانی وجود ندارد.' : 'No announcements.')) + '</p><p class="empty-hint">' + (t('ann_empty_hint') || '') + '</p>'; return; }
            list.classList.remove('empty');
            list.innerHTML = filtered.map(function(a) {
                const fromName = (a.fromUser && a.fromUser.name) ? a.fromUser.name : '';
                const targetStr = annTargetLabel(a);
                const readCls = a.read ? ' ann-read' : '';
                const impBadge = a.isImportant ? '<span class="ann-badge-important">' + (t('ann_type_important') || 'Important') + '</span>' : '';
                const typeIcon = a.isImportant ? '<span class="ann-card-type-icon ann-card-type-important" title="' + (t('ann_type_important') || '') + '">⚠</span>' : '<span class="ann-card-type-icon ann-card-type-info" title="' + (t('ann_type_info') || '') + '">ℹ</span>';
                const timeStr = a.createdAt ? fmtTZ(a.createdAt, 'datetime') : '';
                const bodyHtml = (escapeHtml(a.body || '') || '').replace(/\n/g, '<br>');
                const delBtn = a.canDelete ? '<button type="button" class="ann-delete-btn btn-secondary btn-sm" data-id="' + escapeHtml(a.id) + '" title="' + (t('ann_delete') || '') + '">' + (LANG === 'fa' ? 'حذف' : 'Delete') + '</button>' : '';
                return '<div class="announcement-card' + readCls + (a.isImportant ? ' ann-card-important' : '') + '" data-id="' + escapeHtml(a.id) + '"><div class="announcement-card-header">' + typeIcon + '<span class="announcement-card-title">' + escapeHtml(a.title || '') + '</span><div class="announcement-card-header-right">' + impBadge + delBtn + '</div></div><div class="announcement-card-body">' + bodyHtml + '</div><div class="announcement-card-meta"><span>' + t('ann_from') + ' ' + escapeHtml(fromName) + '</span><span>' + t('ann_to') + ' ' + escapeHtml(targetStr) + '</span><span class="announcement-card-time">' + (t('ann_sent_at') ? t('ann_sent_at') + ' ' : '') + timeStr + '</span></div></div>';
            }).join('');
            list.querySelectorAll('.announcement-card').forEach(function(card) {
                card.onclick = function(e) { if (!e.target.closest('.ann-delete-btn')) markAnnouncementReadAndShow(card.getAttribute('data-id')); };
            });
            list.querySelectorAll('.ann-delete-btn').forEach(function(btn) {
                btn.onclick = function(e) { e.stopPropagation(); deleteAnnouncement(btn.getAttribute('data-id')); };
            });
        }
        async function markAnnouncementReadAndShow(id) {
            if (!id) return;
            let a = announcementsData.find(function(x) { return x.id === id; });
            const needRead = !a || !a.read;
            if (needRead) {
                await apiFetch('/api/announcements/' + id + '/read', { method: 'POST' });
                fetchDashboardStats({ force: true }).then(function(r) { if (r.ok && r.data && typeof updateNavBadges === 'function') updateNavBadges(r.data); }).catch(function(){});
            }
            if (!a) {
                const res = await apiFetch('/api/announcements/for-me');
                if (res.ok && res.data && res.data.data) {
                    a = res.data.data.find(function(x) { return x.id === id; });
                    if (a) { a.read = true; announcementsData = res.data.data; renderAnnouncementsList(); }
                }
            } else if (needRead) {
                a.read = true;
                renderAnnouncementsList();
            }
            if (a) showAnnouncementModal(a);
        }
        function showAnnouncementModal(a) {
            const modal = document.getElementById('announcementModal');
            const box = document.getElementById('announcementModalBox');
            if (!modal) return;
            document.getElementById('annModalTitle').textContent = a.title || '';
            document.getElementById('annModalBody').innerHTML = (escapeHtml(a.body || '') || '').replace(/\n/g, '<br>');
            const metaEl = document.getElementById('annModalMeta');
            if (metaEl) {
                const fromName = (a.fromUser && a.fromUser.name) ? a.fromUser.name : '';
                const targetStr = annTargetLabel(a);
                const timeStr = a.createdAt ? fmtTZ(a.createdAt, 'datetime') : '';
                metaEl.innerHTML = (t('ann_from') || '') + ' ' + escapeHtml(fromName) + ' · ' + (t('ann_to') || '') + ' ' + escapeHtml(targetStr) + (timeStr ? ' · ' + (t('ann_sent_at') || '') + ' ' + timeStr : '');
                metaEl.style.display = 'block';
            }
            const badgeEl = document.getElementById('annModalTypeBadge');
            if (badgeEl) {
                badgeEl.textContent = a.isImportant ? (t('ann_type_important') || 'Important') : (t('ann_type_info') || 'Info');
                badgeEl.className = 'announcement-modal-type-badge' + (a.isImportant ? ' important' : ' info');
                badgeEl.style.display = 'inline-block';
            }
            if (box) box.classList.toggle('announcement-modal-important', !!a.isImportant);
            modal.style.display = 'flex';
        }
        async function loadAnnouncementTargets() {
            const typeSel = document.getElementById('annTargetType');
            const idSel = document.getElementById('annTargetId');
            const wrap = document.getElementById('annTargetIdWrap');
            const typeWrap = typeSel ? typeSel.closest('.announcements-send-field') : null;
            if (!typeSel || !idSel) return;
            const res = await apiFetch('/api/announcements/targets');
            if (res.needLogin || !res.ok) return;
            const users = (res.data && res.data.users) || [];
            const departments = (res.data && res.data.departments) || [];
            const isManager = currentUser && currentUser.role === 'manager';
            if (isManager && departments.length >= 1) {
                typeSel.value = 'department';
                idSel.innerHTML = '';
                departments.forEach(function(d) { idSel.innerHTML += '<option value="' + d.id + '">' + escapeHtml(d.name) + '</option>'; });
                wrap.style.display = 'block';
                const labelEl = wrap.querySelector('label');
                if (labelEl) labelEl.textContent = (LANG === 'fa' ? 'دپارتمان' : LANG === 'tr' ? 'Departman' : 'Department');
                if (typeWrap) typeWrap.style.display = 'none';
            } else if (isManager && departments.length === 0) {
                if (typeWrap) typeWrap.style.display = 'none';
                wrap.style.display = 'none';
                toast(LANG === 'fa' ? 'شما به هیچ دپارتمانی تخصیص ندارید.' : 'You are not assigned to any department.', true);
            } else {
                if (typeWrap) typeWrap.style.display = 'block';
                typeSel.onchange = function() {
                    const v = typeSel.value;
                    wrap.style.display = (v === 'department' || v === 'user') ? 'block' : 'none';
                    idSel.innerHTML = '<option value="">' + t('ann_select') + '</option>';
                    if (v === 'department') departments.forEach(function(d) { idSel.innerHTML += '<option value="' + d.id + '">' + escapeHtml(d.name) + '</option>'; });
                    if (v === 'user') users.forEach(function(u) { idSel.innerHTML += '<option value="' + u.id + '">' + escapeHtml(u.name) + (u.department && u.department.name ? ' (' + u.department.name + ')' : '') + '</option>'; });
                };
                typeSel.dispatchEvent(new Event('change'));
            }
        }
        async function sendAnnouncement() {
            const title = (document.getElementById('annTitle') && document.getElementById('annTitle').value) || '';
            const body = (document.getElementById('annBody') && document.getElementById('annBody').value) || '';
            if (!title.trim() || !body.trim()) { toast(t('ann_title') + ' ' + (LANG === 'fa' ? 'و متن الزامی است' : 'and message are required'), true); return; }
            const targetType = (document.getElementById('annTargetType') && document.getElementById('annTargetType').value) || 'all';
            const targetId = (document.getElementById('annTargetId') && document.getElementById('annTargetId').value) || '';
            if (targetType !== 'all' && !targetId) { toast(t('ann_select'), true); return; }
            const isImportant = (document.getElementById('annImportant') && document.getElementById('annImportant').checked) || false;
            const payload = { title: title.trim(), body: body.trim(), isImportant: isImportant, targetType: targetType, targetId: targetType === 'all' ? null : targetId };
            const res = await apiFetch('/api/announcements', { method: 'POST', body: JSON.stringify(payload) });
            if (res.needLogin) return;
            if (res.ok) {
                document.getElementById('annTitle').value = '';
                document.getElementById('annBody').value = '';
                document.getElementById('annImportant').checked = false;
                toast(LANG === 'fa' ? 'اعلان ارسال شد.' : 'Announcement sent.');
                loadAnnouncements();
                loadGeneralAnnouncementsMarquee();
                if (typeof updateNavBadges === 'function') updateNavBadges();
            } else { toast((res.data && res.data.error) || t('err_generic'), true); }
        }
        function closeAnnouncementModal() {
            const id = window._lastImportantAnnouncementId;
            if (id) {
                window._lastImportantAnnouncementId = null;
                apiFetch('/api/announcements/' + id + '/read', { method: 'POST' }).then(function() { loadAnnouncements(); loadGeneralAnnouncementsMarquee(); fetchDashboardStats({ force: true }).then(function(r) { if (r.ok && r.data && typeof updateNavBadges === 'function') updateNavBadges(r.data); }).catch(function(){}); });
            }
            const m = document.getElementById('announcementModal'); if (m) m.style.display = 'none';
        }
        async function deleteAnnouncement(id) {
            if (!id) return;
            if (!confirm(t('ann_delete_confirm') || (LANG === 'fa' ? 'حذف این اعلان؟' : 'Delete this announcement?'))) return;
            const res = await apiFetch('/api/announcements/' + id, { method: 'DELETE' });
            if (res.needLogin) return;
            if (res.ok) {
                toast(LANG === 'fa' ? 'اعلان حذف شد' : 'Announcement deleted');
                announcementsData = announcementsData.filter(function(a) { return a.id !== id; });
                renderAnnouncementsList();
                loadGeneralAnnouncementsMarquee();
                if (typeof updateNavBadges === 'function') updateNavBadges();
            } else { toast((res.data && res.data.error) || t('err_generic'), true); }
        }

        let convQuickTab = 'all';
        let convCurrentPage = 1;

        /* ========== Kaya CRM chunk-02 | login، apiFetch، delegated handlers | docs/CODEBASE-MAP.md ========== */
        /* ========== Global Delegated Event Handler for Dynamic Content ========== */
        function setupGlobalDelegatedHandlers() {
            if (window._crmDelegatedHandlersBound) return;
            window._crmDelegatedHandlersBound = true;
            document.addEventListener('change', function(e) {
                const el = e.target;
                if (!el || !el.classList || !el.classList.contains('stmt-check')) return;
                const row = el.closest && el.closest('tr[data-id]');
                const id = row && row.getAttribute('data-id');
                if (id && typeof toggleStmtMark === 'function') toggleStmtMark(el, id);
            });
            // Global document-level click handler to catch dynamically generated buttons with onclick
            document.addEventListener('click', function(e) {
                const target = e.target;
                const targetEl = (target && target.nodeType === 1) ? target : (target && target.parentElement);
                const ratesAct = targetEl && targetEl.closest && targetEl.closest('[data-rates-act]');
                if (ratesAct) {
                    const row = ratesAct.closest('.rates-currency-row');
                    const key = row && row.getAttribute('data-key');
                    if (key) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (ratesAct.getAttribute('data-rates-act') === 'edit' && typeof openCurrencyModal === 'function') openCurrencyModal(key);
                        else if (ratesAct.getAttribute('data-rates-act') === 'delete' && typeof deleteCurrency === 'function') deleteCurrency(key);
                    }
                    return;
                }
                const histItem = targetEl && targetEl.closest && targetEl.closest('.cust-hist-item, .customer-timeline-conv');
                if (histItem && typeof openChatFromHistory === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    openChatFromHistory(histItem);
                    return;
                }
                const staffConv = targetEl && targetEl.closest && targetEl.closest('.staff-conv-item[data-convid]');
                if (staffConv && typeof openChat === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    openChat(staffConv.getAttribute('data-convid'), staffConv.getAttribute('data-custname') || '', '');
                    if (typeof showPage === 'function') showPage('conversations');
                    if (typeof closeStaffDetailModal === 'function') closeStaffDetailModal();
                    return;
                }
                const fxBtn = targetEl && targetEl.closest && targetEl.closest('[data-fx]');
                if (fxBtn) {
                    const act = fxBtn.getAttribute('data-fx');
                    const id = fxBtn.getAttribute('data-id') || '';
                    e.preventDefault();
                    e.stopPropagation();
                    if (act === 'cashbox-add' && typeof openCashBoxModal === 'function') openCashBoxModal();
                    else if (act === 'cashbox-edit' && typeof openCashBoxModal === 'function') openCashBoxModal(id);
                    else if (act === 'cashbox-delete' && typeof deleteCashBox === 'function') deleteCashBox(id);
                    else if (act === 'bank-add' && typeof openBankAccountModal === 'function') openBankAccountModal();
                    else if (act === 'bank-edit' && typeof openBankAccountModal === 'function') openBankAccountModal(id);
                    else if (act === 'bank-delete' && typeof deleteBankAccount === 'function') deleteBankAccount(id);
                    else if (act === 'tx-edit' && typeof openTransactionModalForEdit === 'function') openTransactionModalForEdit(id);
                    else if (act === 'tx-approve' && typeof approveTransaction === 'function') approveTransaction(id);
                    else if (act === 'tx-reject' && typeof rejectTransaction === 'function') rejectTransaction(id);
                    else if (act === 'tx-view' && typeof viewTransactionDetail === 'function') viewTransactionDetail(id);
                    else if (act === 'tx-customer' && typeof showPage === 'function' && typeof showCustomerHistory === 'function') {
                        showPage('customers');
                        showCustomerHistory(id);
                    }
                    else if (act === 'service-edit' && typeof openServiceModal === 'function') openServiceModal(id);
                    else if (act === 'service-delete' && typeof deleteService === 'function') deleteService(id);
                    else if (act === 'services-tab' && typeof switchServicesTab === 'function') switchServicesTab(fxBtn.getAttribute('data-tab') || '');
                    else if (act === 'rates-chart' && typeof setRatesChartCurrency === 'function') setRatesChartCurrency(fxBtn.getAttribute('data-currency') || id);
                    else if (act === 'rates-retry' && typeof loadRatesCharts === 'function') loadRatesCharts();
                    else if (act === 'doc-delete' && typeof deleteCustomerDoc === 'function') deleteCustomerDoc(id, fxBtn.getAttribute('data-cust-id') || '');
                    else if (act === 'tag-remove' && typeof removeCustomerModalTag === 'function') removeCustomerModalTag(id);
                    else if (act === 'process-start' && typeof openProcessStartInstanceModal === 'function') openProcessStartInstanceModal(id);
                    else if (act === 'process-edit' && typeof openProcessTemplateModal === 'function') openProcessTemplateModal(id);
                    else if (act === 'process-delete' && typeof deleteProcessTemplate === 'function') deleteProcessTemplate(id);
                    else if (act === 'process-advance' && typeof advanceProcessInstance === 'function') advanceProcessInstance(fxBtn.getAttribute('data-complete') === '1');
                    else if (act === 'sup-internal' && typeof openSupInternalChatDetail === 'function') openSupInternalChatDetail(id);
                    else if (act === 'perm-group' && typeof userPermsSelectGroup === 'function') {
                        userPermsSelectGroup(fxBtn.getAttribute('data-group') || '', fxBtn.getAttribute('data-on') === '1');
                    }
                    return;
                }
                const staffRow = targetEl && targetEl.closest && targetEl.closest('.staff-row[data-user-id], .sup-user-card[data-user-id]');
                if (staffRow && typeof openStaffDetailModal === 'function' && !(targetEl.closest && targetEl.closest('a, button'))) {
                    e.preventDefault();
                    e.stopPropagation();
                    openStaffDetailModal(staffRow.getAttribute('data-user-id'));
                    return;
                }
                const deptEdit = targetEl && targetEl.closest && targetEl.closest('.dept-edit-btn[data-idx]');
                if (deptEdit && typeof editDepartment === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    editDepartment(parseInt(deptEdit.getAttribute('data-idx'), 10));
                    return;
                }
                const branchEdit = targetEl && targetEl.closest && targetEl.closest('.branch-edit-btn');
                if (branchEdit && typeof editBranch === 'function') {
                    const card = branchEdit.closest('.branch-card');
                    if (card) {
                        e.preventDefault();
                        e.stopPropagation();
                        editBranch(card.getAttribute('data-id'), card.getAttribute('data-name') || '', card.getAttribute('data-city') || '', card.getAttribute('data-country') || '');
                    }
                    return;
                }
                // تب‌های مودال ویرایش کاربر (اطلاعات پایه / دسترسی‌ها) — delegation تا همیشه کار کند
                const userEditTabEl = targetEl && targetEl.closest && targetEl.closest('#userEditModal .user-edit-tab[data-tab]');
                if (userEditTabEl) {
                    e.preventDefault();
                    e.stopPropagation();
                    document.querySelectorAll('#userEditModal .user-edit-tab').forEach(function(b) {
                        const on = b === userEditTabEl;
                        b.classList.toggle('active', on);
                        b.setAttribute('aria-selected', on ? 'true' : 'false');
                    });
                    document.querySelectorAll('#userEditModal .user-edit-tab-panel').forEach(function(p) {
                        p.classList.remove('active');
                        p.style.display = 'none';
                    });
                    const panelId = userEditTabEl.getAttribute('aria-controls');
                    const pan = panelId && document.getElementById(panelId);
                    if (pan) {
                        pan.classList.add('active');
                        pan.style.display = 'block';
                    }
                    return;
                }
                // سایدبار و تب موبایل — بعد از حذف onclick توسط CSP هم باید کار کنند
                const mobileMore = targetEl && targetEl.closest && targetEl.closest('.mobile-tab-item[data-page="more"]');
                if (mobileMore) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof toggleSidebarMobile === 'function') toggleSidebarMobile();
                    return;
                }
                const navGo = targetEl && targetEl.closest && targetEl.closest('.sidebar .nav-link[data-page], .mobile-tab-item[data-page]');
                if (navGo && typeof showPage === 'function') {
                    var navPage = navGo.getAttribute('data-page') || '';
                    if (navPage && navPage !== 'more') {
                        e.preventDefault();
                        e.stopPropagation();
                        showPage(navPage);
                        return;
                    }
                }
                // داشبورد — کارت‌ها، آمار، اقدام سریع، نوار «نیاز به توجه» (بدون inline onclick)
                const dashCard = targetEl && targetEl.closest && targetEl.closest('.dashboard-card[data-page]');
                if (dashCard && typeof showPage === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    showPage(dashCard.getAttribute('data-page') || '');
                    return;
                }
                const dashStat = targetEl && targetEl.closest && targetEl.closest('.dashboard-stat-box[data-dashboard-page], .dash-blotter-cell[data-dashboard-page], .dash-def-row[data-dashboard-page], .dash-panel-link[data-dashboard-page], .dash-queue-empty-cta[data-dashboard-page]');
                if (dashStat && typeof showPage === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    var _statPage = dashStat.getAttribute('data-dashboard-page') || '';
                    var _statConvTab = dashStat.getAttribute('data-conv-tab');
                    if (_statConvTab && _statPage === 'conversations') window._pendingConvQuickTab = _statConvTab;
                    showPage(_statPage);
                    return;
                }
                const dashQueue = targetEl && targetEl.closest && targetEl.closest('.dash-queue-row[data-id]');
                if (dashQueue && typeof showPage === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    var _qid = dashQueue.getAttribute('data-id') || '';
                    var _qname = dashQueue.getAttribute('data-name') || '';
                    var _qphone = dashQueue.getAttribute('data-phone') || '';
                    var _qpic = dashQueue.getAttribute('data-profile-pic') || '';
                    var _qgroup = dashQueue.getAttribute('data-is-group') === '1';
                    var _qcust = dashQueue.getAttribute('data-customer-id') || '';
                    if (typeof persistLastConv === 'function') persistLastConv(_qid, _qname, _qphone, _qpic, _qgroup, _qcust);
                    showPage('conversations');
                    if (_qid && typeof openChat === 'function') {
                        openChat(_qid, _qname, _qphone, _qpic, _qgroup, _qcust);
                    }
                    return;
                }
                const dashAtt = targetEl && targetEl.closest && targetEl.closest('.dashboard-attention-link[data-dashboard-page]');
                if (dashAtt && typeof showPage === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    var _dashPage = dashAtt.getAttribute('data-dashboard-page') || '';
                    var _dashConvTab = dashAtt.getAttribute('data-conv-tab');
                    if (_dashConvTab && _dashPage === 'conversations') window._pendingConvQuickTab = _dashConvTab;
                    showPage(_dashPage);
                    return;
                }
                const dashQuick = targetEl && targetEl.closest && targetEl.closest('.btn-quick[data-quick-action]');
                if (dashQuick) {
                    var _qa = dashQuick.getAttribute('data-quick-action');
                    e.preventDefault();
                    e.stopPropagation();
                    if (_qa === 'conv-new' && typeof showPage === 'function' && typeof openNewConvModal === 'function') {
                        showPage('conversations');
                        openNewConvModal();
                    } else if (_qa === 'customer-new' && typeof showPage === 'function' && typeof openCustomerModal === 'function') {
                        showPage('customers');
                        openCustomerModal();
                    } else if (_qa === 'ticket-new' && typeof showPage === 'function' && typeof toggleTicketForm === 'function') {
                        showPage('tickets');
                        setTimeout(function() { toggleTicketForm(true); }, 350);
                    }
                    return;
                }
                // کلیک روی اسم فرستنده در گروه → باز کردن مکالمه خصوصی
                const senderEl = target.closest('.msg-sender-clickable');
                if (senderEl) {
                    e.preventDefault(); e.stopPropagation();
                    const sPhone = senderEl.getAttribute('data-sender-phone');
                    const sName = senderEl.getAttribute('data-sender-name');
                    if (sPhone && typeof openPrivateChatFromGroup === 'function') {
                        openPrivateChatFromGroup(sPhone, sName);
                    } else {
                        toast(LANG === 'fa' ? 'شماره این عضو در دسترس نیست' : 'Phone number not available', true);
                    }
                    return;
                }
                // دکمه مکالمه جدید در حالت خالی لیست
                if (target.closest('#emptyConvNewBtn') && typeof openNewConvModal === 'function') {
                    e.preventDefault(); e.stopPropagation(); openNewConvModal();
                    return;
                }
                const newConvCust = targetEl && targetEl.closest && targetEl.closest('.new-conv-customer-item[data-start-conv-id]');
                if (newConvCust && typeof startNewConversation === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    startNewConversation(newConvCust.getAttribute('data-start-conv-id') || '', newConvCust.getAttribute('data-start-conv-name') || '');
                    return;
                }
                // تب‌های سریع تسک (همه، در انتظار، در حال انجام، ...)
                const taskTabBtn = target.closest('.task-quick-tabs .task-tab');
                if (taskTabBtn && typeof setTaskQuickTab === 'function') {
                    var tab = taskTabBtn.getAttribute('data-tab');
                    if (tab) { e.preventDefault(); e.stopPropagation(); setTaskQuickTab(tab); }
                    return;
                }
                // تسک جدید — دکمه باز کردن فرم
                if (target.closest('#btnTaskCreate') && typeof toggleTaskForm === 'function') {
                    e.preventDefault(); e.stopPropagation(); toggleTaskForm();
                    return;
                }
                // دکمه تسک جدید در حالت خالی لیست
                if (target.closest('#emptyTaskFormBtn') && typeof toggleTaskForm === 'function') {
                    e.preventDefault(); e.stopPropagation(); toggleTaskForm();
                    return;
                }
                // اعمال فیلتر تسک‌ها
                if (target.closest('#btnApplyTaskFilters') && typeof loadTasks === 'function') {
                    e.preventDefault(); e.stopPropagation(); loadTasks();
                    return;
                }
                // ثبت تسک جدید
                if (target.closest('#btnTaskSubmit') && typeof addTask === 'function') {
                    e.preventDefault(); e.stopPropagation(); addTask();
                    return;
                }
                // انصراف از فرم تسک
                if (target.closest('#btnTaskCancel') && typeof toggleTaskForm === 'function') {
                    e.preventDefault(); e.stopPropagation(); toggleTaskForm();
                    return;
                }
                // تیکت — باز/بسته کردن فرم ثبت
                if ((target.closest('#btnTicketCreate') || target.closest('#emptyTicketCreateBtn') || target.closest('#btnTicketFormCancel')) && typeof toggleTicketForm === 'function') {
                    e.preventDefault(); e.stopPropagation(); toggleTicketForm();
                    return;
                }
                if ((target.closest('.header-quick-btn[data-perm="tickets"]') || target.closest('.header-quick-btn[data-quick-action="ticket-new"]')) && typeof showPage === 'function' && typeof toggleTicketForm === 'function') {
                    e.preventDefault(); e.stopPropagation();
                    showPage('tickets');
                    setTimeout(function() { toggleTicketForm(true); }, 350);
                    return;
                }
                if (target.closest('#btnTicketSubmit') && typeof addTicket === 'function') {
                    e.preventDefault(); e.stopPropagation(); addTicket();
                    return;
                }
                if (target.closest('#btnApplyTicketFilters') && typeof applyTicketFilters === 'function') {
                    e.preventDefault(); e.stopPropagation(); applyTicketFilters();
                    return;
                }
                const ticketCardDelete = target.closest('.ticket-card-delete[data-ticket-id]');
                if (ticketCardDelete && typeof deleteTicketConfirm === 'function') {
                    e.preventDefault(); e.stopPropagation();
                    deleteTicketConfirm(ticketCardDelete.getAttribute('data-ticket-id'));
                    return;
                }
                const ticketCardEl = target.closest('.ticket-card[data-ticket-id]');
                if (ticketCardEl && !target.closest('.ticket-card-delete') && typeof loadTicketDetail === 'function') {
                    e.preventDefault(); e.stopPropagation();
                    loadTicketDetail(ticketCardEl.getAttribute('data-ticket-id'));
                    return;
                }
                if ((target.closest('#btnTicketBack') || target.closest('.ticket-back-btn')) && typeof showTicketList === 'function') {
                    e.preventDefault(); e.stopPropagation(); showTicketList();
                    return;
                }
                if (target.closest('#btnTicketStartProcess') && typeof startProcessFromTicket === 'function') {
                    e.preventDefault(); e.stopPropagation(); startProcessFromTicket();
                    return;
                }
                if (target.closest('#btnTicketApplyDetail') && typeof updateTicketFromDetail === 'function') {
                    e.preventDefault(); e.stopPropagation(); updateTicketFromDetail();
                    return;
                }
                if (target.closest('#ticketEditBtn') && typeof toggleTicketEditMode === 'function') {
                    e.preventDefault(); e.stopPropagation(); toggleTicketEditMode();
                    return;
                }
                if (target.closest('#ticketArchiveBtn') && typeof archiveTicket === 'function') {
                    e.preventDefault(); e.stopPropagation(); archiveTicket();
                    return;
                }
                if (target.closest('#ticketDeleteBtn') && typeof deleteTicketConfirm === 'function') {
                    e.preventDefault(); e.stopPropagation(); deleteTicketConfirm();
                    return;
                }
                if (target.closest('#btnTicketReplySubmit') && typeof submitTicketReply === 'function') {
                    e.preventDefault(); e.stopPropagation(); submitTicketReply();
                    return;
                }
                const taskCardDelete = target.closest('.task-card-delete[data-task-id]');
                if (taskCardDelete && typeof deleteTaskConfirm === 'function') {
                    e.preventDefault(); e.stopPropagation();
                    deleteTaskConfirm(taskCardDelete.getAttribute('data-task-id'));
                    return;
                }
                if (target.closest('#taskDeleteBtn') && typeof deleteTaskConfirm === 'function') {
                    e.preventDefault(); e.stopPropagation(); deleteTaskConfirm();
                    return;
                }
                // کلیک روی آیتم تسک — باز کردن جزئیات
                const taskItem = target.closest('.task-list-item[data-task-id]');
                if (taskItem && !target.closest('.task-card-delete') && typeof loadTaskDetail === 'function') {
                    var tid = taskItem.getAttribute('data-task-id');
                    if (tid) { e.preventDefault(); e.stopPropagation(); loadTaskDetail(tid); }
                    return;
                }
                // دکمه بازگشت به لیست تسک‌ها
                if (target.closest('.task-back-btn') && typeof showTaskList === 'function') {
                    e.preventDefault(); e.stopPropagation(); showTaskList();
                    return;
                }
                // بارگذاری بیشتر تسک‌ها
                if (target.closest('#btnLoadMoreTasks') && typeof loadMoreTasks === 'function') {
                    e.preventDefault(); e.stopPropagation(); loadMoreTasks();
                    return;
                }
                // دکمه ثبت پیگیری تسک
                if (target.closest('#btnTaskUpdateSubmit') && typeof addTaskUpdate === 'function') {
                    e.preventDefault(); e.stopPropagation(); addTaskUpdate();
                    return;
                }
                // دکمه اعمال تغییرات جزئیات تسک
                if (target.closest('#btnTaskDetailUpdate') && typeof updateTaskFromDetail === 'function') {
                    e.preventDefault(); e.stopPropagation(); updateTaskFromDetail();
                    return;
                }
                // تمپلیت‌های پیام — افزودن تمپلیت متنی
                if (target.closest('#btnAddTextTemplate') && typeof openTemplateModal === 'function') {
                    e.preventDefault(); e.stopPropagation(); openTemplateModal();
                    return;
                }
                // تمپلیت‌های پیام — بارگذاری فایل
                if (target.closest('#btnAddFileTemplate') && typeof openFileTemplateModal === 'function') {
                    e.preventDefault(); e.stopPropagation(); openFileTemplateModal();
                    return;
                }
                // مودال تمپلیت متنی — بستن و ذخیره
                if (target.closest('#closeTemplateModalBtn') || target.closest('#cancelTemplateModalBtn')) {
                    if (typeof closeTemplateModal === 'function') { e.preventDefault(); closeTemplateModal(); }
                    return;
                }
                if (target.closest('#saveTemplateBtn') && typeof saveTemplate === 'function') {
                    e.preventDefault(); e.stopPropagation(); saveTemplate();
                    return;
                }
                // مودال فایل — بستن و ذخیره
                if (target.closest('#closeFileTemplateModalBtn') || target.closest('#cancelFileTemplateModalBtn')) {
                    if (typeof closeFileTemplateModal === 'function') { e.preventDefault(); closeFileTemplateModal(); }
                    return;
                }
                if (target.closest('#saveFileTemplateBtn') && typeof saveFileTemplate === 'function') {
                    e.preventDefault(); e.stopPropagation(); saveFileTemplate();
                    return;
                }
                // ویرایش و حذف تمپلیت متنی
                if (target.closest('.btn-tpl-edit') && typeof editTemplate === 'function') {
                    var tid = (target.closest('.btn-tpl-edit') || {}).getAttribute('data-id');
                    if (tid) { e.preventDefault(); e.stopPropagation(); editTemplate(tid); }
                    return;
                }
                if (target.closest('.btn-tpl-delete') && typeof deleteTemplate === 'function') {
                    var tid = (target.closest('.btn-tpl-delete') || {}).getAttribute('data-id');
                    if (tid) { e.preventDefault(); e.stopPropagation(); deleteTemplate(tid); }
                    return;
                }
                // لینک‌های آمار واتساپ — مشاهده مکالمات
                const statLink = target.closest('.whatsapp-stat-link[data-stat]');
                if (statLink && typeof showPage === 'function' && typeof setConvQuickTab === 'function') {
                    const stat = statLink.getAttribute('data-stat');
                    if (stat) { e.preventDefault(); e.stopPropagation(); window._pendingConvQuickTab = stat; showPage('conversations'); }
                    return;
                }
                // دکمه‌های اتصال واتساپ
                if (target.closest('#btnStartGateway') && typeof startGateway === 'function') { e.preventDefault(); e.stopPropagation(); startGateway(); return; }
                if (target.closest('#btnStartWhatsApp') && typeof startWhatsAppClient === 'function') { e.preventDefault(); e.stopPropagation(); startWhatsAppClient(); return; }
                if (target.closest('#btnRefreshStatus') && typeof refreshWhatsappStatusDebounced === 'function') { e.preventDefault(); e.stopPropagation(); refreshWhatsappStatusDebounced(); return; }
                if (target.closest('#btnDisconnectWhatsApp') && typeof disconnectWhatsApp === 'function') { e.preventDefault(); e.stopPropagation(); disconnectWhatsApp(); return; }
                if (target.closest('#btnWhatsappTrialStart') && typeof startWhatsappOwnNumberTrial === 'function') { e.preventDefault(); e.stopPropagation(); startWhatsappOwnNumberTrial(); return; }
                if (target.closest('#btnWhatsappTrialConvert, #btnDashTrialConvert') && typeof convertWhatsappOwnNumberTrial === 'function') { e.preventDefault(); e.stopPropagation(); convertWhatsappOwnNumberTrial(); return; }
                if (target.closest('#btnDashTenantPay, #btnTenantPaywallCheckout') && typeof startTenantCheckout === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    startTenantCheckout();
                    return;
                }
                if (target.closest('#btnTenantPayIyzico')) {
                    e.preventDefault();
                    e.stopPropagation();
                    openTenantIyzicoForm();
                    return;
                }
                if (target.closest('#btnTenantPayPaddle')) {
                    e.preventDefault();
                    e.stopPropagation();
                    startTenantPaddleCheckout();
                    return;
                }
                if (target.closest('#btnTenantPaywallLogout') && typeof logout === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    logout();
                    return;
                }
                if (target.closest('#btnTenantPaywallClaim')) {
                    e.preventDefault();
                    e.stopPropagation();
                    claimTenantCryptoPayment();
                    return;
                }
                if (target.closest('#btnTenantPaywallCopy')) {
                    e.preventDefault();
                    e.stopPropagation();
                    var addrEl = document.getElementById('tenantPaywallAddress');
                    var text = addrEl ? String(addrEl.textContent || '').trim() : '';
                    if (text && navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(text).then(function () {
                            if (typeof toast === 'function') toast(t('tenant_paywall_copied'));
                        }).catch(function () {});
                    }
                    return;
                }
                var netBtn = target.closest('.tenant-paywall-net-btn');
                if (netBtn && netBtn.getAttribute('data-network')) {
                    e.preventDefault();
                    e.stopPropagation();
                    selectTenantCryptoNetwork(netBtn.getAttribute('data-network'));
                    return;
                }
                if (target.closest('#btnTenantPaywallWa')) {
                    e.preventDefault();
                    e.stopPropagation();
                    var slug = (typeof currentUser !== 'undefined' && currentUser && currentUser.tenant && currentUser.tenant.slug) ? currentUser.tenant.slug : '';
                    var txEl = document.getElementById('tenantPaywallTxId');
                    var txHint = txEl && txEl.value ? ('\nTXID: ' + String(txEl.value).trim()) : '';
                    var waMsg = slug
                        ? ('Hi, I want to activate FXGuard Cloud after trial. Panel: ' + slug + txHint)
                        : ('Hi, I want to activate FXGuard Cloud after the free trial.' + txHint);
                    window.open(tenantSalesWhatsAppUrl(waMsg), '_blank', 'noopener');
                    return;
                }
                if (target.closest('#btnSaveCustomDomain') && typeof saveTenantCustomDomain === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    saveTenantCustomDomain();
                    return;
                }
                if (target.closest('#btnSaveSkills') && typeof saveTenantSkills === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    saveTenantSkills();
                    return;
                }
                if (target.closest('#btnSkillsResetDefaults') && typeof resetTenantSkillsToDefaults === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    resetTenantSkillsToDefaults();
                    return;
                }
                if (target.closest('#whatsappManageConvsLink') || target.closest('#whatsappUnassignedManageLink')) { e.preventDefault(); e.stopPropagation(); if (typeof showPage === 'function') showPage('conversations'); return; }
                if (target.closest('#whatsappEditDeptsLink')) { e.preventDefault(); e.stopPropagation(); if (typeof showPage === 'function') showPage('departments'); return; }
                // ذخیره تنظیمات واتساپ
                if (target.closest('#btnSaveWhatsappWelcome') && typeof saveWhatsappWelcomeConfig === 'function') { e.preventDefault(); e.stopPropagation(); saveWhatsappWelcomeConfig(); return; }
                if (target.closest('#btnSaveWhatsappAI') && typeof saveWhatsappAIConfig === 'function') { e.preventDefault(); e.stopPropagation(); saveWhatsappAIConfig(); return; }
                if (target.closest('#whatsappAiClearKey') && typeof clearWhatsappAiKey === 'function') { e.preventDefault(); e.stopPropagation(); clearWhatsappAiKey(); return; }
                if (target.closest('#btnSaveWhatsappAutoMessages') && typeof saveWhatsappAutoMessagesConfig === 'function') { e.preventDefault(); e.stopPropagation(); saveWhatsappAutoMessagesConfig(); return; }
                if (target.closest('#btnSaveWhatsappUnanswered') && typeof saveWhatsappUnansweredConfig === 'function') { e.preventDefault(); e.stopPropagation(); saveWhatsappUnansweredConfig(); return; }
                if (target.closest('#btnSaveWhatsappConnection') && typeof saveWhatsappConnectionSettings === 'function') { e.preventDefault(); e.stopPropagation(); saveWhatsappConnectionSettings(); return; }
                if (target.closest('#btnWhatsappEmbeddedSignup') && typeof launchWhatsappEmbeddedSignup === 'function') { e.preventDefault(); e.stopPropagation(); launchWhatsappEmbeddedSignup(); return; }
                if (target.closest('#btnWhatsappEmbeddedSignupHelp') && typeof showWhatsappEmbeddedSignupBillingHelp === 'function') { e.preventDefault(); e.stopPropagation(); showWhatsappEmbeddedSignupBillingHelp(); return; }
                if (target.closest('#btnCopyWhatsappWebhook') && typeof copyWhatsappWebhookUrl === 'function') { e.preventDefault(); e.stopPropagation(); copyWhatsappWebhookUrl(); return; }
                if (target.closest('.whatsapp-conn-tab') && typeof switchWhatsappConnectionTab === 'function') { e.preventDefault(); var tb = target.closest('.whatsapp-conn-tab'); if (tb) switchWhatsappConnectionTab(tb.getAttribute('data-tab')); return; }
                // ویرایش و حذف فایل تمپلیت
                if (target.closest('.btn-ft-edit') && typeof editFileTemplate === 'function') {
                    var fid = (target.closest('.btn-ft-edit') || {}).getAttribute('data-id');
                    if (fid) { e.preventDefault(); e.stopPropagation(); editFileTemplate(fid); }
                    return;
                }
                if (target.closest('.btn-ft-delete') && typeof deleteFileTemplate === 'function') {
                    var fid = (target.closest('.btn-ft-delete') || {}).getAttribute('data-id');
                    if (fid) { e.preventDefault(); e.stopPropagation(); deleteFileTemplate(fid); }
                    return;
                }
                // Chat back button (mobile) — fallback for returning to conversation list
                if (target.closest('.chat-back-btn') && typeof closeChatMobile === 'function') {
                    e.preventDefault();
                    closeChatMobile();
                    return;
                }
                const msgReplyBtn = target.closest('.msg-reply-btn[data-wa-id]');
                if (msgReplyBtn && typeof setReplyTo === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    const waId = msgReplyBtn.getAttribute('data-wa-id');
                    const prev = msgReplyBtn.getAttribute('data-preview');
                    setReplyTo(waId, prev != null ? prev : '');
                    return;
                }
                const msgSaveBtn = target.closest('.msg-save-btn[data-msg-id]');
                if (msgSaveBtn && typeof saveStaffMessageToDevice === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    saveStaffMessageToDevice(msgSaveBtn);
                    return;
                }
                const msgForwardBtn = target.closest('.msg-forward-btn[data-msg-id]');
                if (msgForwardBtn && typeof openForwardMsgModal === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    openForwardMsgModal(msgForwardBtn.getAttribute('data-msg-id') || '', msgForwardBtn.getAttribute('data-preview') || '');
                    return;
                }
                const forwardCust = target.closest('.forward-customer-item[data-forward-customer-id]');
                if (forwardCust && typeof forwardMessageToCustomer === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    forwardMessageToCustomer(forwardCust.getAttribute('data-forward-customer-id') || '', forwardCust.getAttribute('data-forward-customer-name') || '');
                    return;
                }
                // چت داخلی — دکمه‌ها و المان‌های کلیکی
                if (target.closest('.internal-chat-new-btn') && typeof showNewChatForm === 'function') { e.preventDefault(); e.stopPropagation(); showNewChatForm(); return; }
                if (target.closest('.internal-chat-empty-new-btn') && typeof showNewChatForm === 'function') { e.preventDefault(); e.stopPropagation(); showNewChatForm(); return; }
                if (target.id === 'internalNewChatForm' && typeof hideNewChatForm === 'function') { e.preventDefault(); e.stopPropagation(); hideNewChatForm(); return; }
                if ((target.closest('#btnInternalCancelChat') || target.closest('#btnInternalCancelChatX')) && typeof hideNewChatForm === 'function') { e.preventDefault(); e.stopPropagation(); hideNewChatForm(); return; }
                if (target.id === 'internalNewChatForm' && typeof hideNewChatForm === 'function') { e.preventDefault(); hideNewChatForm(); return; }
                if (target.closest('.internal-chat-back-btn') && typeof backToInternalChatList === 'function') { e.preventDefault(); e.stopPropagation(); backToInternalChatList(); return; }
                if (target.closest('#internalChatJumpLatest') && typeof scrollInternalChatToBottom === 'function') { e.preventDefault(); e.stopPropagation(); scrollInternalChatToBottom(true); return; }
                if (target.closest('.internal-chat-attach-btn-sm')) { e.preventDefault(); e.stopPropagation(); const f = document.getElementById('internalChatFile'); if (f) f.click(); return; }
                if (target.closest('.internal-chat-send-btn-sm') && typeof sendInternalMessage === 'function') {
                    if (target.closest('.internal-chat-send-btn-sm').classList.contains('is-idle')) { e.preventDefault(); return; }
                    e.preventDefault(); e.stopPropagation(); sendInternalMessage(); return;
                }
                if (target.closest('#internalChatFloatingBtn') && typeof toggleInternalChatFloating === 'function') { e.preventDefault(); e.stopPropagation(); toggleInternalChatFloating(); return; }
                if (target.closest('.internal-chat-popup-minimize') && typeof toggleInternalChatPopupMinimize === 'function') { e.preventDefault(); e.stopPropagation(); toggleInternalChatPopupMinimize(); return; }
                if (target.closest('.internal-chat-popup-expand') && typeof openInternalChatFromPopup === 'function') { e.preventDefault(); e.stopPropagation(); openInternalChatFromPopup(); return; }
                if (target.closest('.internal-chat-popup-close') && typeof closeInternalChatPopup === 'function') { e.preventDefault(); e.stopPropagation(); closeInternalChatPopup(); return; }
                if (target.closest('.internal-chat-popup-attach-btn')) { e.preventDefault(); e.stopPropagation(); const pf = document.getElementById('internalChatPopupFile'); if (pf) pf.click(); return; }
                if (target.closest('.internal-chat-popup-send-btn') && typeof sendInternalMessageFromPopup === 'function') { e.preventDefault(); e.stopPropagation(); sendInternalMessageFromPopup(); return; }
                const internalThreadItem = target.closest('.internal-chat-thread-item[data-id]');
                if (internalThreadItem && typeof openInternalThread === 'function') { var tid = internalThreadItem.getAttribute('data-id'); if (tid) { e.preventDefault(); e.stopPropagation(); openInternalThread(tid); } return; }
                const popupThreadItem = target.closest('.internal-chat-popup-thread-item[data-id]');
                if (popupThreadItem && typeof selectThreadInPopup === 'function') { const pid = popupThreadItem.getAttribute('data-id'); if (pid) { e.preventDefault(); e.stopPropagation(); selectThreadInPopup(pid); } return; }
                if (target.closest('.internal-chat-popup-new-btn')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof closeInternalChatPopup === 'function') closeInternalChatPopup();
                    if (typeof showPage === 'function') showPage('internal-chat');
                    setTimeout(function() { if (typeof showNewChatForm === 'function') showNewChatForm(); }, 200);
                    return;
                }
                if (target.closest('#btnInternalStartChat') && typeof startInternalChat === 'function') { e.preventDefault(); e.stopPropagation(); startInternalChat(); return; }
                if ((target.closest('#internalChatHeaderPerson') || target.closest('#internalChatManageBtn') || target.closest('[data-action="manage-thread"]')) && typeof showInternalThreadManageModal === 'function') { e.preventDefault(); e.stopPropagation(); showInternalThreadManageModal(); return; }
                if (target.closest('#internalChatFileChipClear')) {
                    e.preventDefault(); e.stopPropagation();
                    const f = document.getElementById('internalChatFile');
                    if (f) f.value = '';
                    if (typeof toggleInternalFileOption === 'function') toggleInternalFileOption();
                    return;
                }
                const chipRm = target.closest('.internal-new-chat-chip-remove[data-user-id]');
                if (chipRm && typeof setInternalNewChatUserSelected === 'function') {
                    e.preventDefault(); e.stopPropagation();
                    setInternalNewChatUserSelected(chipRm.getAttribute('data-user-id'), false);
                    return;
                }
                if (target.closest('#btnInternalRenameThread') && typeof renameInternalThread === 'function') { e.preventDefault(); e.stopPropagation(); renameInternalThread(); return; }
                if (target.closest('#btnInternalAddMembers') && typeof addInternalThreadMembers === 'function') { e.preventDefault(); e.stopPropagation(); addInternalThreadMembers(); return; }
                if (target.closest('#btnInternalLeaveThread') && typeof leaveInternalThread === 'function') { e.preventDefault(); e.stopPropagation(); leaveInternalThread(); return; }
                const removeMemberBtn = target.closest('.internal-thread-remove-member[data-user-id]');
                if (removeMemberBtn && typeof removeInternalThreadMember === 'function') { e.preventDefault(); e.stopPropagation(); removeInternalThreadMember(removeMemberBtn.getAttribute('data-user-id')); return; }
                if (target.closest('.internal-call-btn[data-call-type="voice"]') && typeof startInternalCall === 'function') { e.preventDefault(); e.stopPropagation(); startInternalCall('voice'); return; }
                if (target.closest('.internal-call-btn[data-call-type="video"]') && typeof startInternalCall === 'function') { e.preventDefault(); e.stopPropagation(); startInternalCall('video'); return; }
                if (target.closest('#internalCallAcceptBtn') && typeof acceptInternalCall === 'function') { e.preventDefault(); e.stopPropagation(); acceptInternalCall(); return; }
                if (target.closest('#internalCallRejectBtn') && typeof rejectInternalCall === 'function') { e.preventDefault(); e.stopPropagation(); rejectInternalCall(); return; }
                if (target.closest('#internalCallEndBtn') && typeof endInternalCall === 'function') { e.preventDefault(); e.stopPropagation(); endInternalCall(); return; }
                if (target.closest('#internalCallAddBtn') && typeof showAddToCallModal === 'function') { e.preventDefault(); e.stopPropagation(); showAddToCallModal(); return; }
                if (target.closest('#internalCallMicBtn') && typeof toggleInternalCallMic === 'function') { e.preventDefault(); e.stopPropagation(); toggleInternalCallMic(); return; }
                if (target.closest('#internalCallCameraBtn') && typeof toggleInternalCallCamera === 'function') { e.preventDefault(); e.stopPropagation(); toggleInternalCallCamera(); return; }
                if (target.closest('#addToCallInviteBtn') && typeof inviteSelectedToCall === 'function') { e.preventDefault(); e.stopPropagation(); inviteSelectedToCall(); return; }
                if (target.closest('#internalCallInviteModal .accept') && typeof acceptInternalCallInvite === 'function') { e.preventDefault(); e.stopPropagation(); acceptInternalCallInvite(); return; }
                if (target.closest('#internalCallInviteModal .reject') && typeof rejectInternalCallInvite === 'function') { e.preventDefault(); e.stopPropagation(); rejectInternalCallInvite(); return; }
                // Handle internal chat popup header click (minimize)
                if (target.closest('.internal-chat-popup-header-compact') && !target.closest('.internal-chat-popup-actions') && typeof toggleInternalChatPopupMinimize === 'function') { e.preventDefault(); e.stopPropagation(); toggleInternalChatPopupMinimize(); return; }
                // صفحه کاربران — CSP / حذف onclick (backup به toggleUserForm/addUser نیاز به window دارد)
                if (target.closest('#btnAddUser') && typeof toggleUserForm === 'function') { e.preventDefault(); e.stopPropagation(); toggleUserForm(); return; }
                if (target.closest('#btnCancelUserForm') && typeof toggleUserForm === 'function') { e.preventDefault(); e.stopPropagation(); toggleUserForm(); return; }
                if (target.closest('#btnSubmitNewUser') && typeof addUser === 'function') { e.preventDefault(); e.stopPropagation(); addUser(); return; }
                const ueBtn = target.closest('#userList .btn-user-list-edit[data-user-id]');
                if (ueBtn && typeof openUserEdit === 'function') { e.preventDefault(); e.stopPropagation(); openUserEdit(ueBtn.getAttribute('data-user-id')); return; }
                const usBtn = target.closest('#userList .btn-user-list-staff[data-user-id]');
                if (usBtn && typeof openStaffDetailModal === 'function') { e.preventDefault(); e.stopPropagation(); openStaffDetailModal(usBtn.getAttribute('data-user-id')); return; }
                const uCard = target.closest('#userList .user-card[data-user-id].user-card-clickable');
                if (uCard && !target.closest('.user-card-actions') && typeof openStaffDetailModal === 'function') { e.preventDefault(); e.stopPropagation(); openStaffDetailModal(uCard.getAttribute('data-user-id')); return; }
                // احراز دو مرحله‌ای — دکمه‌های پروفایل
                if (target.closest('#totpSetupBtnDynamic') && typeof openTotpSetup === 'function') { e.preventDefault(); e.stopPropagation(); openTotpSetup(); return; }
                if (target.closest('#totpDisableBtnDynamic') && typeof openTotpDisableModal === 'function') { e.preventDefault(); e.stopPropagation(); openTotpDisableModal(); return; }
                if (target.closest('#closeTotpSetupModalBtn') && typeof closeTotpSetupModal === 'function') { e.preventDefault(); e.stopPropagation(); closeTotpSetupModal(); return; }
                if (target.closest('#closeTotpDisableModalBtn') && typeof closeTotpDisableModal === 'function') { e.preventDefault(); e.stopPropagation(); closeTotpDisableModal(); return; }
                if (target.closest('#confirmTotpSetupBtn') && typeof confirmTotpSetup === 'function') { e.preventDefault(); e.stopPropagation(); confirmTotpSetup(); return; }
                if (target.closest('#disableTotpSubmitBtn') && typeof disableTotpSubmit === 'function') { e.preventDefault(); e.stopPropagation(); disableTotpSubmit(); return; }
                // دکمه تمپلیت پیام در چت مکالمات
                if (target.closest('#waAttachTemplateBtn') && typeof toggleTemplateDropdown === 'function') { e.preventDefault(); e.stopPropagation(); toggleTemplateDropdown(); return; }
                // آیتم‌های دراپ‌داون تمپلیت — کلیک برای درج در چت
                // آیتم فایل template در dropdown
                const fileTplItem = target.closest('.chat-file-tpl-item[data-file-id]');
                if (fileTplItem) {
                    var fid = fileTplItem.getAttribute('data-file-id');
                    const fname = fileTplItem.getAttribute('data-filename') || fileTplItem.getAttribute('data-file-name') || '';
                    const fmime = fileTplItem.getAttribute('data-mimetype') || '';
                    const furl = fileTplItem.getAttribute('data-file-url') || '';
                    if (fid && typeof sendMsg === 'function') {
                        e.preventDefault(); e.stopPropagation();
                        if (typeof setChatTemplateDropdownOpen === 'function') setChatTemplateDropdownOpen(false);
                        else if (typeof closeWaTemplateDropdown === 'function') closeWaTemplateDropdown();
                        apiFetch('/api/file-templates/' + fid + '/use', { method: 'POST' }).catch(function(){});
                        apiFetch('/api/conversations/' + currentConvId + '/send', { method: 'POST', body: JSON.stringify({ content: '', media: { url: furl, filename: fname, mimetype: fmime } }) }).then(function(r) { if (!r.ok) toast((r.data && r.data.error) || t('err_generic'), true); });
                    }
                    return;
                }
                const tplItem = target.closest('.chat-template-dropdown-item[data-id]');
                if (tplItem && tplItem.hasAttribute('data-content')) {
                    var tid = tplItem.getAttribute('data-id');
                    const c = typeof unescapeFromDataAttr === 'function' ? unescapeFromDataAttr(tplItem.getAttribute('data-content') || '') : (tplItem.getAttribute('data-content') || '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
                    if (typeof insertTemplateIntoChat === 'function') {
                        e.preventDefault(); e.stopPropagation();
                        insertTemplateIntoChat(c, tid);
                        if (typeof setChatTemplateDropdownOpen === 'function') setChatTemplateDropdownOpen(false);
                        else if (typeof closeWaTemplateDropdown === 'function') closeWaTemplateDropdown();
                    }
                    return;
                }
                // کلیک روی آیتم تاریخچه مکالمات یا تاریخچه کامل در کارت مشتری — باز کردن مکالمه
                const custHistItem = target.closest('.cust-hist-item[data-convid]');
                const timelineConvItem = target.closest('.customer-timeline-conv[data-convid], .customer-timeline-item.customer-timeline-conv[data-convid]');
                const historyItem = custHistItem || timelineConvItem;
                if (historyItem && typeof openChatFromHistory === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    openChatFromHistory(historyItem);
                    return;
                }
                /* onclick روی DOM می‌ماند؛ CSP با script-src-attr 'unsafe-inline' (همان helmet) مجاز است — بدون new Function / unsafe-eval */
                // Handle buttons with specific functions
                if (target.matches('[onclick*="openNewConvModal"]')) {
                    e.preventDefault();
                    openNewConvModal();
                }
                else if (target.matches('[onclick*="openCustomerModal"]') || target.closest('#emptyCustomerAddBtn')) {
                    e.preventDefault();
                    const customerId = (target.closest('[data-id]') || target).getAttribute('data-id') || '';
                    openCustomerModal(customerId);
                }
                else if (target.closest('.customer-modal-save') || target.matches('[onclick*="saveCustomerFromModal"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof saveCustomerFromModal === 'function') saveCustomerFromModal();
                    return;
                }
                else if (target.closest('.customer-modal-close') || (target.matches('[onclick*="closeCustomerModal"]') && !target.closest('.customer-modal-save'))) {
                    if (target.closest('#customerModal') || target.matches('[onclick*="closeCustomerModal"]')) {
                        e.preventDefault();
                        if (typeof closeCustomerModal === 'function') closeCustomerModal();
                        return;
                    }
                }
                else if (target.closest('#customerRetryBtn') || target.closest('#customerRefreshBtn')) {
                    e.preventDefault();
                    window._custListRateLimitedUntil = 0;
                    if (typeof loadCustomers === 'function') loadCustomers();
                }
                else if (target.closest('.customer-avatar-clickable')) {
                    e.preventDefault();
                    const avatar = target.closest('.customer-avatar-clickable');
                    const src = avatar && avatar.getAttribute('data-profile-pic');
                    if (src && typeof openImagePreviewModal === 'function') openImagePreviewModal(src);
                }
                else if (target.closest('.image-preview-close') || (target.closest('#imagePreviewModal') && target.id === 'imagePreviewModal')) {
                    e.preventDefault();
                    if (typeof closeImagePreviewModal === 'function') closeImagePreviewModal();
                }
                else if (target.closest('#btnTicketCreate') || target.closest('#emptyTicketCreateBtn') || target.closest('#btnTicketFormCancel')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof toggleTicketForm === 'function') toggleTicketForm();
                    return;
                }
                else if (target.closest('.header-quick-btn[data-perm="tickets"]') || target.closest('.header-quick-btn[data-quick-action="ticket-new"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof showPage === 'function') showPage('tickets');
                    setTimeout(function() {
                        if (typeof toggleTicketForm === 'function') toggleTicketForm(true);
                    }, 350);
                    return;
                }
                else if (target.closest('#btnTicketSubmit') || target.matches('[onclick*="addTicket"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof addTicket === 'function') addTicket();
                    return;
                }
                else if (target.closest('#btnApplyTicketFilters') || target.matches('[onclick*="applyTicketFilters"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof applyTicketFilters === 'function') applyTicketFilters();
                    return;
                }
                else if (target.closest('#btnTicketBack') || target.closest('.ticket-back-btn') || target.matches('[onclick*="showTicketList"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof showTicketList === 'function') showTicketList();
                    return;
                }
                else if (target.closest('#btnTicketStartProcess') || target.matches('[onclick*="startProcessFromTicket"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof startProcessFromTicket === 'function') startProcessFromTicket();
                    return;
                }
                else if (target.closest('#btnTicketApplyDetail') || target.matches('[onclick*="updateTicketFromDetail"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof updateTicketFromDetail === 'function') updateTicketFromDetail();
                    return;
                }
                else if (target.closest('#ticketEditBtn') || target.matches('[onclick*="toggleTicketEditMode"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof toggleTicketEditMode === 'function') toggleTicketEditMode();
                    return;
                }
                else if (target.closest('#ticketArchiveBtn') || target.matches('[onclick*="archiveTicket"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof archiveTicket === 'function') archiveTicket();
                    return;
                }
                else if (target.closest('#ticketDeleteBtn') || target.matches('[onclick*="deleteTicketConfirm"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof deleteTicketConfirm === 'function') deleteTicketConfirm();
                    return;
                }
                else if (target.closest('.task-card-delete[data-task-id]') || target.closest('#taskDeleteBtn')) {
                    e.preventDefault();
                    e.stopPropagation();
                    var taskDel = target.closest('.task-card-delete[data-task-id]');
                    var taskDelId = taskDel ? taskDel.getAttribute('data-task-id') : null;
                    if (typeof deleteTaskConfirm === 'function') deleteTaskConfirm(taskDelId);
                    return;
                }
                else if (target.closest('#btnTicketReplySubmit') || target.matches('[onclick*="submitTicketReply"]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof submitTicketReply === 'function') submitTicketReply();
                    return;
                }
                else if (target.closest('.ticket-card[data-ticket-id]')) {
                    e.preventDefault();
                    e.stopPropagation();
                    var ticketCard = target.closest('.ticket-card');
                    var ticketId = (ticketCard && (ticketCard.getAttribute('data-ticket-id') || '')) || '';
                    if (ticketId && typeof loadTicketDetail === 'function') loadTicketDetail(ticketId);
                    return;
                }
                else if (target.matches('[onclick*="startCustomerChat"]') || target.closest('.customer-send-btn')) {
                    e.preventDefault();
                    e.stopPropagation();
                    var btn = target.closest('.customer-send-btn') || target;
                    var custId = btn.getAttribute('data-customer-id') || btn.getAttribute('data-cust-id') || '';
                    var custName = btn.getAttribute('data-customer-name') || btn.getAttribute('data-cust-name') || '';
                    var custPhone = btn.getAttribute('data-customer-phone') || btn.getAttribute('data-cust-phone') || '';
                    if (custId) startCustomerChat(custId, custName, custPhone);
                }
                else if (target.closest('.customer-delete-btn')) {
                    e.preventDefault();
                    e.stopPropagation();
                    var delBtn = target.closest('.customer-delete-btn');
                    var delId = delBtn.getAttribute('data-customer-id') || '';
                    var delName = delBtn.getAttribute('data-customer-name') || '';
                    if (delId && typeof deleteCustomer === 'function') deleteCustomer(delId, delName);
                }
                else if (target.closest('.bulk-customer-check')) {
                    e.stopPropagation();
                    toggleBulkSelect(target.closest('.bulk-customer-check'));
                }
                else if (target.closest('.customer-card') && !target.closest('.customer-card-skeleton')) {
                    const card = target.closest('.customer-card');
                    if (!card || target.closest('.bulk-customer-check') || target.closest('.customer-send-btn') || target.closest('.customer-delete-btn')) return;
                    e.preventDefault();
                    var custId = card.getAttribute('data-customer-id');
                    var custName = card.getAttribute('data-customer-name') || '';
                    var custPhone = card.getAttribute('data-customer-phone') || '';
                    if (custId && typeof showCustomerHistory === 'function') showCustomerHistory(custId, custName);
                }
                else if (target.matches('[onclick*="openTransactionModal"]')) {
                    e.preventDefault();
                    var custId = target.getAttribute('data-cust-id') || '';
                    if (custId) openTransactionModal(custId);
                }
            }, true); // Use capturing phase to catch before other handlers
            document.addEventListener('keydown', function(e) {
                if (e.key === 'Escape') {
                    const manage = document.getElementById('internalThreadManageModal');
                    if (manage && manage.style.display === 'flex' && typeof closeInternalThreadManageModal === 'function') {
                        e.preventDefault(); closeInternalThreadManageModal(); return;
                    }
                    if (typeof hideNewChatForm === 'function') {
                        const form = document.getElementById('internalNewChatForm');
                        if (form && form.style.display !== 'none') { e.preventDefault(); hideNewChatForm(); return; }
                    }
                    const wrap = document.getElementById('internalChatLayoutWrap');
                    if (wrap && wrap.classList.contains('internal-chat-mobile-chat-open') && typeof backToInternalChatList === 'function') {
                        e.preventDefault(); backToInternalChatList();
                    }
                }
            }, true);
            document.addEventListener('keydown', function(e) {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                const active = document.activeElement;
                if (!active || !active.closest) return;
                if (active.closest('.customer-avatar-clickable')) {
                    const avatar = active.closest('.customer-avatar-clickable');
                    const src = avatar && avatar.getAttribute('data-profile-pic');
                    if (src) { e.preventDefault(); if (typeof openImagePreviewModal === 'function') openImagePreviewModal(src); }
                    return;
                }
                if (active.closest('.bulk-customer-check') || active.closest('.customer-send-btn') || active.closest('.customer-delete-btn')) return;
                const card = active.closest('.customer-card:not(.customer-card-skeleton)');
                if (card) {
                    const custId = card.getAttribute('data-customer-id');
                    const custName = card.getAttribute('data-customer-name') || '';
                    if (custId) { e.preventDefault(); if (typeof showCustomerHistory === 'function') showCustomerHistory(custId, custName); }
                    return;
                }
                const taskItem = active.closest('.task-list-item[data-task-id]');
                if (taskItem && !active.closest('.task-card-delete') && typeof loadTaskDetail === 'function') {
                    const tid = taskItem.getAttribute('data-task-id');
                    if (tid) { e.preventDefault(); loadTaskDetail(tid); }
                }
                const threadKey = active.closest('.internal-chat-thread-item[data-id]');
                if (threadKey && typeof openInternalThread === 'function') {
                    const tid = threadKey.getAttribute('data-id');
                    if (tid) { e.preventDefault(); openInternalThread(tid); }
                    return;
                }
                // چت داخلی — Enter برای ارسال پیام
                if (active.id === 'internalChatInput' && e.key === 'Enter' && !e.shiftKey && typeof sendInternalMessage === 'function') { e.preventDefault(); sendInternalMessage(); return; }
                if (active.id === 'internalChatPopupInput' && typeof handlePopupChatKeydown === 'function') { handlePopupChatKeydown(e); return; }
                // msgInput Enter → فقط در chunk-03 روی خود input بایند شده (اینجا دوباره sendMsg نزن)
            }, true);
            document.addEventListener('input', function(e) {
                if (e.target.id === 'internalChatSearch' && typeof filterInternalThreads === 'function') filterInternalThreads(e.target.value);
                if (e.target.id === 'internalNewChatSearch' && typeof filterInternalNewChatUsers === 'function') filterInternalNewChatUsers(e.target.value);
                if (e.target.id === 'internalThreadAddSearch' && typeof filterInternalThreadAddMembers === 'function') filterInternalThreadAddMembers(e.target.value);
                if (e.target.id === 'internalChatInput' && typeof updateInternalComposerState === 'function') updateInternalComposerState();
            }, true);
            document.addEventListener('change', function(e) {
                if (e.target.classList && e.target.classList.contains('internal-new-chat-user')) {
                    if (typeof setInternalNewChatUserSelected === 'function') setInternalNewChatUserSelected(e.target.value, e.target.checked);
                    else {
                        const row = e.target.closest('.internal-new-chat-user-row');
                        if (row) row.classList.toggle('is-selected', e.target.checked);
                    }
                }
                if (e.target.classList && e.target.classList.contains('internal-thread-add-user') && typeof setInternalThreadAddUserSelected === 'function') {
                    setInternalThreadAddUserSelected(e.target.value, e.target.checked);
                }
                if (e.target.id === 'internalChatFile' && typeof toggleInternalFileOption === 'function') toggleInternalFileOption();
                if (e.target.id === 'internalChatPopupFile') {
                    const f = e.target.files && e.target.files[0];
                    const label = document.getElementById('internalChatPopupFileLabel');
                    if (label) { label.textContent = f ? f.name : ''; label.style.display = f ? 'inline' : 'none'; }
                }
                if (e.target.id === 'ticketReplyFile') {
                    const f = e.target.files && e.target.files[0];
                    const label = document.getElementById('ticketReplyAttachments');
                    if (label) label.textContent = f ? f.name : '';
                }
            }, true);
            document.addEventListener('paste', function(e) {
                if (!e.target || e.target.id !== 'internalChatInput') return;
                const items = e.clipboardData && e.clipboardData.items;
                if (!items) return;
                for (var i = 0; i < items.length; i++) {
                    if (items[i].kind === 'file' && items[i].type && items[i].type.indexOf('image/') === 0) {
                        const file = items[i].getAsFile();
                        const fi = document.getElementById('internalChatFile');
                        if (fi && file && typeof DataTransfer !== 'undefined') {
                            const dt = new DataTransfer();
                            dt.items.add(file);
                            fi.files = dt.files;
                            if (typeof toggleInternalFileOption === 'function') toggleInternalFileOption();
                        }
                        break;
                    }
                }
            }, true);
        }
        
        /* ========== Remove All Inline Handlers (CSP Compliance) ========== */
        function removeAllInlineHandlers() {
            // onclick روی المنت‌ها می‌ماند (helmet: script-src-attr 'unsafe-inline') — بدون new Function / unsafe-eval
            document.querySelectorAll('[onkeyup]').forEach(function(el) {
                el.removeAttribute('onkeyup');
            });
            document.querySelectorAll('[onchange]').forEach(function(el) {
                el.removeAttribute('onchange');
            });
            document.querySelectorAll('[onkeypress]').forEach(function(el) {
                el.removeAttribute('onkeypress');
            });
        }

        function scheduleRemoveAllInlineHandlers() {
            if (window._crmStripInlineScheduled) return;
            window._crmStripInlineScheduled = true;
            requestAnimationFrame(function() {
                window._crmStripInlineScheduled = false;
                try { removeAllInlineHandlers(); } catch (err) { console.error(err); }
            });
        }
        function initCspInlineMutationStrip() {
            if (window._crmInlineMutObs) return;
            const root = document.getElementById('app');
            if (!root || typeof MutationObserver === 'undefined') return;
            var mutT = null;
            var mo = new MutationObserver(function() {
                if (mutT) clearTimeout(mutT);
                mutT = setTimeout(function() {
                    mutT = null;
                    scheduleRemoveAllInlineHandlers();
                }, 50);
            });
            mo.observe(root, { childList: true, subtree: true });
            window._crmInlineMutObs = mo;
        }

        /* Auth UI lives on /login only — dashboard binds accessibility helpers only */
        function setupLoginEventHandlers() {
            const skipLink = document.getElementById('skipLink');
            if (skipLink && !skipLink._crmSkipBound) {
                skipLink._crmSkipBound = true;
                skipLink.addEventListener('click', function(e) {
                    e.preventDefault();
                    const m = document.getElementById('mainContent');
                    if (m) m.focus();
                });
            }
        }
