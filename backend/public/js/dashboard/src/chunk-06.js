            if (!waAlive()) return;
            if (res.needLogin) {
                st.className = 'whatsapp-status-line empty';
                st.textContent = LANG === 'fa' ? 'نشست منقضی شد — دوباره وارد شوید' : 'Session expired — sign in again';
                setWhatsappStatusBadge('disconnected');
                if (btn) { btn.style.display = 'inline-block'; btn.textContent = t('whatsapp_start_btn'); }
                return;
            }
            // No payload at all = network error or timeout. Never leave the UI stuck
            // on "checking"; show a clear error and keep retry/start buttons usable.
            if (!res.ok && !res.data) {
                st.className = 'whatsapp-status-line empty';
                st.textContent = res.timeout
                    ? (LANG === 'fa' ? 'سرور به‌موقع پاسخ نداد. دوباره تلاش کنید.' : 'Server did not respond in time. Try again.')
                    : t('whatsapp_server_err');
                setWhatsappStatusBadge('disconnected');
                if (btnDisconnect) btnDisconnect.disabled = true;
                if (btn) { btn.style.display = 'inline-block'; btn.textContent = t('whatsapp_start_btn'); }
                qrBox.style.display = 'none';
                if (qrWaitingMsg) qrWaitingMsg.style.display = 'none';
                if (qrUnavailable) qrUnavailable.style.display = 'none';
                return;
            }
            const data = res.data;
            if (data && data.error) {
                st.className = 'whatsapp-status-line empty';
                st.textContent = t('whatsapp_gateway_off');
                setWhatsappStatusBadge('disconnected');
                if (btn) { btn.style.display = 'inline-block'; btn.textContent = t('whatsapp_start_btn'); }
                qrBox.style.display = 'none';
                if (qrWaitingMsg) qrWaitingMsg.style.display = 'none';
                if (qrUnavailable) qrUnavailable.style.display = 'none';
                return;
            }
            if (!waAlive()) return;
            st.removeAttribute('data-i18n');
            st.className = 'whatsapp-status-line';
            const phase = data && data.phase;
            var isCloudApi = !!(data && data.cloudApi);
            var gatewayReady = !!(data && data.gatewayReady);
            var cloudReadyHint = !!(data && (data.cloudReadyHint || data.cloudApiPartial));
            var isCloudOnly = !!(isCloudApi && data && data.connectionMode === 'cloud');
            // کاملاً آماده = Gateway واقعاً ready، یا حالت فقط-Cloud
            var fullyReady = isCloudOnly || gatewayReady || (!!(data && data.whatsapp) && !cloudReadyHint && data.gatewayReady !== false && !isCloudApi);

            const statusLabel = fullyReady
                ? (isCloudApi
                    ? t('whatsapp_cloud_api_connected')
                    : (LANG === 'fa'
                        ? (t('whatsapp_connected') || 'متصل') + ' (Gateway)'
                        : (t('whatsapp_connected') || 'Connected') + ' (Gateway)'))
                : (cloudReadyHint
                    ? (LANG === 'fa' ? 'Cloud آماده — برای گروه‌ها Gateway/QR لازم است' : 'Cloud ready — Gateway/QR needed for groups')
                    : (phase === 'qr'
                        ? (LANG === 'fa' ? 'QR آماده — با گوشی اسکن کنید' : 'QR ready — scan with phone')
                        : (phase === 'authenticated' ? t('whatsapp_syncing') : (data && data.starting ? (LANG === 'fa' ? 'در حال اتصال...' : 'Connecting...') : t('whatsapp_disconnected')))));
            const statusText = t('whatsapp_status') + ' ' + statusLabel + (isCloudApi && fullyReady ? '' : (' | ' + t('redis') + ': ' + (data && data.redis ? t('active') : t('inactive'))));
            st.textContent = statusText;
            const authFailureEl = document.getElementById('whatsappAuthFailure');
            if (authFailureEl) {
                if (data && data.authFailure) {
                    authFailureEl.style.display = 'block';
                    authFailureEl.textContent = (LANG === 'fa' ? 'خطای احراز هویت: ' : 'Auth error: ') + data.authFailure;
                } else {
                    authFailureEl.style.display = 'none';
                    authFailureEl.textContent = '';
                }
            }
            if (fullyReady) {
                var isCloudApi = !!(data && data.cloudApi);
                isWhatsappPolling = false;
                setWhatsappStatusBadge('connected');
                qrBox.style.display = 'none';
                if (qrUnavailable) qrUnavailable.style.display = 'none';
                if (qrWaitingMsg) qrWaitingMsg.style.display = 'none';
                if (authFailureEl) authFailureEl.style.display = 'none';
                if (btnDisconnect) {
                    if (isCloudApi) {
                        btnDisconnect.style.display = 'none';
                    } else {
                        btnDisconnect.style.display = 'inline-flex';
                        btnDisconnect.textContent = t('whatsapp_disconnect_btn');
                        btnDisconnect.disabled = false;
                    }
                }
                const openWebBtn = document.querySelector('.whatsapp-actions a[href="https://web.whatsapp.com"]');
                if (openWebBtn) openWebBtn.style.display = isCloudApi ? 'none' : 'inline-flex';
                if (btn) btn.style.display = 'none';
                if (btnStartClient) btnStartClient.style.display = 'none';
                if (lastCard) {
                    lastCard.style.display = 'block';
                    const lastStatus = document.getElementById('whatsappLastStatus');
                    const lastNumber = document.getElementById('whatsappLastNumber');
                    const lastResult = document.getElementById('whatsappLastResult');
                    if (lastStatus) lastStatus.textContent = isCloudApi ? t('whatsapp_cloud_api_connected') : t('whatsapp_connected');
                    if (lastNumber) lastNumber.textContent = (data.number || data.pushname) || '—';
                    if (lastResult) lastResult.textContent = LANG === 'fa' ? 'موفق' : 'Success';
                    const cloudApiInfo = document.getElementById('whatsappCloudApiInfo');
                    if (cloudApiInfo) {
                        cloudApiInfo.textContent = t('whatsapp_cloud_api_info');
                        cloudApiInfo.style.display = isCloudApi ? 'block' : 'none';
                    }
                    if (!isCloudApi && data.number && currentUser && (currentUser.role === 'owner' || currentUser.role === 'admin')) {
                        apiFetch('/api/access-grants/sync-gateway-number', {
                            method: 'POST',
                            body: JSON.stringify({ number: String(data.number).replace(/\D/g, '') })
                        }).catch(function() {});
                    }
                }
                if (waAlive()) { loadWhatsappDeptRouting(); loadWhatsappUnassigned(); }
                return;
            }
            // Cloud آماده ولی Gateway نه → راهنما + ادامه برای QR
            if (cloudReadyHint && lastCard) {
                lastCard.style.display = 'block';
                const lastStatus = document.getElementById('whatsappLastStatus');
                const lastNumber = document.getElementById('whatsappLastNumber');
                const lastResult = document.getElementById('whatsappLastResult');
                if (lastStatus) lastStatus.textContent = LANG === 'fa' ? 'Cloud آماده / Gateway قطع' : 'Cloud OK / Gateway off';
                if (lastNumber) lastNumber.textContent = (data && data.number) || '—';
                if (lastResult) lastResult.textContent = LANG === 'fa' ? 'برای گروه‌ها QR اسکن کنید' : 'Scan QR for groups';
                const cloudApiInfo = document.getElementById('whatsappCloudApiInfo');
                if (cloudApiInfo) {
                    cloudApiInfo.textContent = LANG === 'fa'
                        ? 'Cloud API برای پیام خصوصی فعال است. برای همگام‌سازی گروه‌ها باید Gateway را با QR وصل کنید.'
                        : 'Cloud API handles private messages. Connect Gateway via QR to sync groups.';
                    cloudApiInfo.style.display = 'block';
                }
            }
            if (!waAlive()) return;
            setWhatsappStatusBadge(data && (data.starting || phase === 'qr') ? 'starting' : 'disconnected');
            if (lastCard) lastCard.style.display = 'none';
            if (btnDisconnect) { btnDisconnect.disabled = true; btnDisconnect.style.display = 'inline-flex'; }
            const openWebBtnEl = document.querySelector('.whatsapp-actions a[href="https://web.whatsapp.com"]');
            if (openWebBtnEl) openWebBtnEl.style.display = 'inline-flex';
            const cloudApiInfoEl = document.getElementById('whatsappCloudApiInfo');
            if (cloudApiInfoEl) cloudApiInfoEl.style.display = 'none';
            if (waAlive()) loadWhatsappDeptRouting();
            // QR همراه status آمده — بدون درخواست دوم نشان بده
            if (data && data.qr && typeof data.qr === 'string' && data.qr.indexOf('data:image') === 0) {
                qrImg.src = data.qr;
                qrBox.style.display = 'block';
                if (qrUnavailable) qrUnavailable.style.display = 'none';
                if (qrWaitingMsg) {
                    qrWaitingMsg.style.display = 'block';
                    qrWaitingMsg.textContent = LANG === 'fa'
                        ? 'QR را با واتساپ گوشی اسکن کنید'
                        : 'Scan this QR with WhatsApp on your phone';
                }
                if (btn) btn.style.display = 'none';
                if (btnStartClient) btnStartClient.style.display = 'none';
                isWhatsappPolling = true;
                qrRefreshInterval = setInterval(function() { loadWhatsappStatus(false); }, 1500);
                return;
            }
            const qrRes = await apiFetch('/api/gateway/qr', { timeoutMs: 13000 });
            if (!waAlive()) return;
            if (qrRes.needLogin) return;
            const qrData = qrRes.data;
            if (qrData && qrData.qr) {
                qrImg.src = qrData.qr;
                qrBox.style.display = 'block';
                if (qrUnavailable) qrUnavailable.style.display = 'none';
                if (phase === 'authenticated' && qrWaitingMsg) { qrWaitingMsg.style.display = 'block'; qrWaitingMsg.textContent = t('whatsapp_syncing'); }
                else if (phase === 'qr' && qrWaitingMsg) {
                    qrWaitingMsg.style.display = 'block';
                    qrWaitingMsg.textContent = LANG === 'fa'
                        ? 'QR را با واتساپ گوشی اسکن کنید'
                        : 'Scan this QR with WhatsApp on your phone';
                } else if (qrWaitingMsg) qrWaitingMsg.style.display = 'none';
                isWhatsappPolling = true;
                const pollMs = 1500;
                qrRefreshInterval = setInterval(function() { loadWhatsappStatus(false); }, pollMs);
            } else {
                qrBox.style.display = 'none';
                if (qrWaitingMsg) qrWaitingMsg.style.display = 'none';
                if (data && data.starting) {
                    if (btnStartClient) btnStartClient.style.display = 'none';
                    if (qrUnavailable) {
                        qrUnavailable.style.display = 'block';
                        qrUnavailable.textContent = LANG === 'fa' ? 'در حال آماده‌سازی QR... لطفاً صبر کنید.' : 'Preparing QR code... Please wait.';
                    }
                    qrRetryTimeout = setTimeout(function() { loadWhatsappStatus(false); }, WHATSAPP_QR_RETRY_MS);
                } else {
                    if (btnStartClient) { btnStartClient.style.display = 'inline-block'; btnStartClient.textContent = t('whatsapp_start_client_btn'); }
                    if (qrUnavailable) qrUnavailable.style.display = 'none';
                }
            }
            } catch (e) {
                if (!waAlive()) return;
                st.removeAttribute('data-i18n');
                st.className = 'whatsapp-status-line empty';
                st.textContent = t('whatsapp_server_err');
                setWhatsappStatusBadge('disconnected');
                qrBox.style.display = 'none';
                if (qrWaitingMsg) qrWaitingMsg.style.display = 'none';
                if (qrUnavailable) qrUnavailable.style.display = 'none';
            }
        }

        /* ========== Kaya CRM chunk-06 | واتساپ، قالب پیام، runAfterAuthReady | docs/CODEBASE-MAP.md ========== */
        var _whatsappBurstT = [];
        function clearWhatsappStatusBurst() {
            _whatsappBurstT.forEach(function(id) { try { clearTimeout(id); } catch (_e) {} });
            _whatsappBurstT = [];
        }
        /** بعد از شروع/قطع واتساپ چند بار سریع وضعیت را می‌گیرد تا UI زود به‌روز شود */
        function scheduleWhatsappStatusBurst() {
            clearWhatsappStatusBurst();
            [400, 1200, 2800, 5500, 10000, 18000].forEach(function(ms) {
                _whatsappBurstT.push(setTimeout(function() { loadWhatsappStatus(false); }, ms));
            });
        }

        async function startGateway() {
            const res = await apiFetch('/api/admin/start-gateway', { method: 'POST' });
            if (res.needLogin) return;
            const msg = (res.data && (res.data.message || res.data.error)) || t('done_msg');
            toast(msg);
            if (res.ok) scheduleWhatsappStatusBurst();
        }
        async function startWhatsAppClient() {
            const res = await apiFetch('/api/gateway/start', { method: 'POST' });
            if (res.needLogin) return;
            const msg = (res.data && (res.data.message || res.data.error)) || t('done_msg');
            toast(msg);
            if (res.ok) scheduleWhatsappStatusBurst();
        }
        async function disconnectWhatsApp() {
            const btnDisconnect = document.getElementById('btnDisconnectWhatsApp');
            if (btnDisconnect && btnDisconnect.disabled) return;
            if (btnDisconnect) btnDisconnect.disabled = true;
            toast(LANG === 'fa' ? 'در حال خروج و حذف سشن واتساپ...' : 'Logging out and clearing session...');
            try {
                const res = await apiFetch('/api/gateway/logout', { method: 'POST', body: JSON.stringify({}) });
                if (res.needLogin) { if (btnDisconnect) btnDisconnect.disabled = false; return; }
                if (!res.ok) {
                    toast((res.data && res.data.error) || res.error || t('err_generic'), true);
                    if (btnDisconnect) btnDisconnect.disabled = false;
                    return;
                }
                toast(LANG === 'fa' ? 'در حال ایجاد QR جدید...' : 'Generating new QR code...');
                setWhatsappStatusBadge('starting');
                const startRes = await apiFetch('/api/gateway/start', { method: 'POST' });
                if (startRes.ok) {
                    toast(LANG === 'fa' ? 'QR جدید در حال آماده‌سازی... لطفاً چند ثانیه صبر کنید.' : 'New QR code loading... Please wait a few seconds.');
                } else {
                    toast(LANG === 'fa' ? 'خطا در شروع مجدد واتساپ' : 'Error restarting WhatsApp', true);
                    if (btnDisconnect) btnDisconnect.disabled = false;
                }
                scheduleWhatsappStatusBurst();
            } catch (e) {
                toast((e && e.message) || t('err_generic'), true);
                if (btnDisconnect) btnDisconnect.disabled = false;
            }
        }
        function isSelfServeTenantDesk() {
            try {
                return !!(typeof currentUser !== 'undefined' && currentUser && currentUser.tenant && currentUser.tenant.slug && !currentUser.tenant.isPlatform);
            } catch (_) {
                return false;
            }
        }
        /** پنل خودخدمت بدون Gateway اختصاصی (مدیر سکو روشن نکرده) فقط Cloud API دارد. */
        function isSelfServeWhatsappCloudOnly() {
            return isSelfServeTenantDesk() && !(currentUser.tenant && currentUser.tenant.gatewayEnabled === true);
        }
        function applySelfServeWhatsappCloudLock() {
            var managed = isSelfServeTenantDesk();
            var cloudOnly = isSelfServeWhatsappCloudOnly();
            if (document.body) document.body.classList.toggle('self-serve-cloud-only', cloudOnly);
            if (!managed) return;
            var trialBanner = document.getElementById('whatsappTrialBanner');
            if (trialBanner) trialBanner.hidden = true;
            ['whatsappGatewayUrl', 'whatsappGatewayApiSecret'].forEach(function (id) {
                var input = document.getElementById(id);
                var row = input && input.closest('.whatsapp-form-row');
                if (row) row.style.display = 'none';
            });
            if (!cloudOnly) return;
            var mode = document.getElementById('whatsappConnectionMode');
            if (mode) {
                mode.value = 'cloud';
                mode.disabled = true;
                Array.prototype.forEach.call(mode.options || [], function (opt) {
                    if (opt.value !== 'cloud') opt.disabled = true;
                });
            }
            var gwEn = document.getElementById('whatsappGatewayEnabled');
            if (gwEn) {
                gwEn.checked = false;
                gwEn.disabled = true;
            }
            var gwCard = document.getElementById('whatsappGatewayChannelCard');
            if (gwCard) gwCard.style.display = 'none';
            var gwSettings = document.getElementById('whatsappGatewaySettings');
            if (gwSettings) gwSettings.style.display = 'none';
            document.querySelectorAll('.whatsapp-conn-tab[data-tab="gateway"]').forEach(function (b) {
                b.style.display = 'none';
            });
            var hint = document.querySelector('[data-i18n="whatsapp_connection_settings_hint"]');
            if (hint) hint.textContent = t('whatsapp_self_serve_cloud_only_hint');
            if (typeof switchWhatsappConnectionTab === 'function') switchWhatsappConnectionTab('cloud');
        }
        function switchWhatsappConnectionTab(tab) {
            if (isSelfServeWhatsappCloudOnly() && tab === 'gateway') tab = 'cloud';
            document.querySelectorAll('.whatsapp-conn-tab').forEach(function(b){ b.classList.toggle('active', b.getAttribute('data-tab') === tab); });
            var cloud = document.getElementById('whatsappCloudSettings');
            var gw = document.getElementById('whatsappGatewaySettings');
            if (cloud) cloud.style.display = tab === 'cloud' ? 'block' : 'none';
            if (cloud) cloud.classList.toggle('active', tab === 'cloud');
            if (gw) gw.style.display = tab === 'gateway' ? 'block' : 'none';
            if (gw) gw.classList.toggle('active', tab === 'gateway');
        }
        async function loadWhatsappConnectionSettings() {
            var res = await apiFetch('/api/whatsapp/connection');
            if (res.needLogin) return;
            var d = res.ok && res.data ? res.data : {};
            var mode = document.getElementById('whatsappConnectionMode');
            var cloudEn = document.getElementById('whatsappCloudEnabled');
            var cloudToken = document.getElementById('whatsappCloudAccessToken');
            var cloudPhone = document.getElementById('whatsappCloudPhoneNumberId');
            var cloudVerify = document.getElementById('whatsappCloudVerifyToken');
            var cloudTplName = document.getElementById('whatsappCloudBulkTemplateName');
            var cloudTplLang = document.getElementById('whatsappCloudBulkTemplateLanguage');
            var gwEn = document.getElementById('whatsappGatewayEnabled');
            var gwUrl = document.getElementById('whatsappGatewayUrl');
            var gwSecret = document.getElementById('whatsappGatewayApiSecret');
            var forcedCloud = isSelfServeWhatsappCloudOnly();
            if (mode) mode.value = forcedCloud ? 'cloud' : (d.connectionMode || 'cloud_first');
            if (typeof switchWhatsappConnectionTab === 'function') {
                switchWhatsappConnectionTab((forcedCloud ? 'cloud' : ((d.connectionMode || 'cloud_first') === 'gateway' ? 'gateway' : 'cloud')));
            }
            if (mode && !mode._crmWaModeBound) {
                mode._crmWaModeBound = true;
                mode.addEventListener('change', function () {
                    switchWhatsappConnectionTab(mode.value === 'gateway' ? 'gateway' : 'cloud');
                    // انتخاب «فقط Gateway» باید تیک فعال بودن QR را هم روشن کند
                    if (mode.value === 'gateway') {
                        var gwEnToggle = document.getElementById('whatsappGatewayEnabled');
                        if (gwEnToggle && !isSelfServeWhatsappCloudOnly()) gwEnToggle.checked = true;
                    }
                });
            }
            if (cloudEn) cloudEn.checked = d.cloudEnabled !== false;
            if (cloudToken) { cloudToken.value = ''; cloudToken.placeholder = d.cloudAccessTokenSet ? (LANG === 'fa' ? 'کلید ذخیره شده ✓ — برای تغییر وارد کنید' : 'Saved ✓ — Enter to change') : 'EAAxxx...'; }
            if (cloudPhone) cloudPhone.value = d.cloudPhoneNumberId || '';
            if (cloudVerify) cloudVerify.value = d.cloudVerifyToken || '';
            if (cloudTplName) cloudTplName.value = d.cloudBulkTemplateName || '';
            if (cloudTplLang) cloudTplLang.value = d.cloudBulkTemplateLanguage || 'fa';
            if (gwEn) gwEn.checked = forcedCloud ? false : (d.gatewayEnabled !== false);
            if (gwUrl) gwUrl.value = d.gatewayUrl || '';
            if (gwSecret) { gwSecret.value = ''; gwSecret.placeholder = d.gatewayApiSecretSet ? (LANG === 'fa' ? 'ذخیره شده ✓' : 'Saved ✓') : (LANG === 'fa' ? 'اختیاری' : 'Optional'); }
            var fo = document.getElementById('whatsappNumberFailoverEnabled');
            if (fo) fo.checked = d.numberFailoverEnabled !== false;
            if (typeof loadWhatsappNumbers === 'function') loadWhatsappNumbers();
            renderWhatsappTrialBanner(d.trial);
            applySelfServeWhatsappCloudLock();
            renderWhatsappEmbeddedSignupUi(d);
        }

        var _waEsPending = { code: null, wabaId: null, phoneNumberId: null, displayPhone: null };
        var _waEsConfig = null;
        var _waEsListenerBound = false;

        function renderWhatsappEmbeddedSignupUi(connectionData) {
            var box = document.getElementById('whatsappEmbeddedSignupBox');
            var unavailable = document.getElementById('whatsappEmbeddedSignupUnavailable');
            var statusEl = document.getElementById('whatsappEmbeddedSignupStatus');
            var billingHint = document.getElementById('whatsappEmbeddedSignupBillingHint');
            var es = (connectionData && connectionData.embeddedSignup) || _waEsConfig || {};
            _waEsConfig = es;
            var enabled = !!(es && es.enabled);
            if (box) box.hidden = !enabled;
            if (unavailable) unavailable.hidden = enabled;
            if (billingHint) billingHint.hidden = !(enabled && es.billingHintRequired !== false);
            if (statusEl) {
                if (connectionData && connectionData.embeddedSignupAt) {
                    statusEl.textContent = t('whatsapp_es_connected_at') + ' ' + String(connectionData.embeddedSignupAt).slice(0, 19).replace('T', ' ');
                } else if (connectionData && connectionData.cloudWabaId) {
                    statusEl.textContent = t('whatsapp_es_waba') + ': ' + connectionData.cloudWabaId;
                } else if (enabled) {
                    statusEl.textContent = t('whatsapp_es_ready');
                } else {
                    statusEl.textContent = '';
                }
            }
            if (enabled) ensureWhatsappEmbeddedSignupListener();
        }

        function ensureFbSdk(appId, version) {
            return new Promise(function (resolve, reject) {
                var ver = version || 'v21.0';
                if (window.FB && typeof window.FB.login === 'function') {
                    try {
                        window.FB.init({ appId: appId, autoLogAppEvents: true, xfbml: false, version: ver });
                    } catch (_) { /* already initialized */ }
                    resolve(window.FB);
                    return;
                }
                window.fbAsyncInit = function () {
                    try {
                        window.FB.init({ appId: appId, autoLogAppEvents: true, xfbml: false, version: ver });
                        resolve(window.FB);
                    } catch (e) {
                        reject(e);
                    }
                };
                if (document.getElementById('facebook-jssdk')) {
                    var wait = 0;
                    var timer = setInterval(function () {
                        wait += 1;
                        if (window.FB && typeof window.FB.login === 'function') {
                            clearInterval(timer);
                            window.fbAsyncInit();
                        } else if (wait > 50) {
                            clearInterval(timer);
                            reject(new Error('FB SDK timeout'));
                        }
                    }, 100);
                    return;
                }
                var s = document.createElement('script');
                s.id = 'facebook-jssdk';
                s.async = true;
                s.defer = true;
                s.crossOrigin = 'anonymous';
                s.src = 'https://connect.facebook.net/en_US/sdk.js';
                s.onerror = function () { reject(new Error('FB SDK load failed')); };
                document.head.appendChild(s);
            });
        }

        function ensureWhatsappEmbeddedSignupListener() {
            if (_waEsListenerBound) return;
            _waEsListenerBound = true;
            window.addEventListener('message', function (event) {
                var origin = String(event.origin || '');
                if (origin.indexOf('facebook.com') === -1 && origin.indexOf('instagram.com') === -1 && origin.indexOf('whatsapp.com') === -1) return;
                var raw = event.data;
                var data = raw;
                if (typeof raw === 'string') {
                    try { data = JSON.parse(raw); } catch (_) { return; }
                }
                if (!data || data.type !== 'WA_EMBEDDED_SIGNUP') return;
                var payload = data.data || {};
                if (payload.waba_id) _waEsPending.wabaId = String(payload.waba_id);
                if (payload.phone_number_id) _waEsPending.phoneNumberId = String(payload.phone_number_id);
                if (payload.display_phone_number) _waEsPending.displayPhone = String(payload.display_phone_number);
                if (typeof finishWhatsappEmbeddedSignupIfReady === 'function') finishWhatsappEmbeddedSignupIfReady();
            });
        }

        async function finishWhatsappEmbeddedSignupIfReady() {
            if (!_waEsPending.code || !_waEsPending.wabaId || !_waEsPending.phoneNumberId) return;
            if (_waEsPending._submitting) return;
            _waEsPending._submitting = true;
            var btn = document.getElementById('btnWhatsappEmbeddedSignup');
            var statusEl = document.getElementById('whatsappEmbeddedSignupStatus');
            waBtnLoading(btn, true);
            if (statusEl) statusEl.textContent = t('whatsapp_es_saving');
            try {
                var body = {
                    code: _waEsPending.code,
                    wabaId: _waEsPending.wabaId,
                    phoneNumberId: _waEsPending.phoneNumberId,
                    displayPhoneNumber: _waEsPending.displayPhone || undefined
                };
                var res = await apiFetch('/api/whatsapp/embedded-signup/complete', {
                    method: 'POST',
                    body: JSON.stringify(body)
                });
                if (res.needLogin) return;
                if (res.ok && res.data && res.data.ok) {
                    toast(t('whatsapp_es_success'));
                    if (statusEl) statusEl.textContent = t('whatsapp_es_success');
                    if (res.data.billingHintRequired !== false) {
                        var billingHint = document.getElementById('whatsappEmbeddedSignupBillingHint');
                        if (billingHint) billingHint.hidden = false;
                    }
                    _waEsPending = { code: null, wabaId: null, phoneNumberId: null, displayPhone: null };
                    loadWhatsappConnectionSettings();
                    if (typeof loadWhatsappStatus === 'function') loadWhatsappStatus();
                    if (typeof loadWhatsappOverview === 'function') loadWhatsappOverview();
                } else {
                    var err = (res.data && (res.data.error || res.data.code)) || t('err_generic');
                    if (statusEl) statusEl.textContent = err;
                    toast(err, true);
                }
            } catch (e) {
                var msg = (e && e.message) || t('err_generic');
                if (statusEl) statusEl.textContent = msg;
                toast(msg, true);
            } finally {
                _waEsPending._submitting = false;
                waBtnLoading(btn, false);
            }
        }

        async function launchWhatsappEmbeddedSignup() {
            var statusEl = document.getElementById('whatsappEmbeddedSignupStatus');
            var btn = document.getElementById('btnWhatsappEmbeddedSignup');
            try {
                waBtnLoading(btn, true);
                if (!_waEsConfig || !_waEsConfig.enabled) {
                    var cfgRes = await apiFetch('/api/whatsapp/embedded-signup/config');
                    if (cfgRes.ok && cfgRes.data) _waEsConfig = cfgRes.data;
                }
                if (!_waEsConfig || !_waEsConfig.enabled) {
                    toast(t('whatsapp_es_unavailable'), true);
                    return;
                }
                ensureWhatsappEmbeddedSignupListener();
                _waEsPending = { code: null, wabaId: null, phoneNumberId: null, displayPhone: null };
                if (statusEl) statusEl.textContent = t('whatsapp_es_opening');
                await ensureFbSdk(_waEsConfig.appId, _waEsConfig.graphVersion);
                window.FB.login(function (response) {
                    if (response && response.authResponse && response.authResponse.code) {
                        _waEsPending.code = String(response.authResponse.code);
                        finishWhatsappEmbeddedSignupIfReady();
                    } else if (response && response.status === 'unknown') {
                        if (statusEl) statusEl.textContent = t('whatsapp_es_cancelled');
                        toast(t('whatsapp_es_cancelled'), true);
                    } else {
                        if (statusEl) statusEl.textContent = t('whatsapp_es_failed');
                        toast(t('whatsapp_es_failed'), true);
                    }
                    waBtnLoading(btn, false);
                }, {
                    config_id: _waEsConfig.configId,
                    response_type: 'code',
                    override_default_response_type: true,
                    extras: {
                        setup: {},
                        featureType: '',
                        sessionInfoVersion: '3'
                    }
                });
            } catch (e) {
                var msg = (e && e.message) || t('whatsapp_es_failed');
                if (statusEl) statusEl.textContent = msg;
                toast(msg, true);
                waBtnLoading(btn, false);
            }
        }

        function showWhatsappEmbeddedSignupBillingHelp() {
            var billingHint = document.getElementById('whatsappEmbeddedSignupBillingHint');
            if (billingHint) billingHint.hidden = false;
            toast(t('whatsapp_es_billing_hint'));
            try {
                window.open('https://www.facebook.com/business/help/488291839463771', '_blank', 'noopener,noreferrer');
            } catch (_) {}
        }
        window.launchWhatsappEmbeddedSignup = launchWhatsappEmbeddedSignup;
        window.showWhatsappEmbeddedSignupBillingHelp = showWhatsappEmbeddedSignupBillingHelp;
        window.renderWhatsappEmbeddedSignupUi = renderWhatsappEmbeddedSignupUi;
        function renderWhatsappTrialBanner(trial) {
            var box = document.getElementById('whatsappTrialBanner');
            var textEl = document.getElementById('whatsappTrialText');
            var startBtn = document.getElementById('btnWhatsappTrialStart');
            var convertBtn = document.getElementById('btnWhatsappTrialConvert');
            if (!box) return;
            var tr = trial || { status: 'none', canStart: true, canConvert: false, days: 7 };
            box.hidden = false;
            var msg = t('whatsapp_trial_none');
            if (tr.status === 'active') {
                var days = tr.remainingDays != null ? tr.remainingDays : tr.days;
                msg = t('whatsapp_trial_active').replace('{days}', String(days));
            } else if (tr.status === 'converted') {
                msg = t('whatsapp_trial_converted');
            } else if (tr.status === 'expired') {
                msg = t('whatsapp_trial_expired');
            }
            if (textEl) textEl.textContent = msg;
            if (startBtn) startBtn.style.display = tr.canStart ? '' : 'none';
            if (convertBtn) convertBtn.style.display = tr.canConvert ? '' : 'none';
        }
        async function startWhatsappOwnNumberTrial() {
            if (!confirm(t('whatsapp_trial_start_confirm'))) return;
            var res = await apiFetch('/api/whatsapp/trial/start', { method: 'POST', body: JSON.stringify({}) });
            if (res.needLogin) return;
            if (!res.ok) { toast((res.data && res.data.error) || t('err_generic'), true); return; }
            toast(t('whatsapp_trial_started'));
            renderWhatsappTrialBanner(res.data && res.data.trial);
            if (typeof loadDashboard === 'function') loadDashboard();
        }
        async function convertWhatsappOwnNumberTrial() {
            if (!confirm(t('whatsapp_trial_convert_confirm'))) return;
            var res = await apiFetch('/api/whatsapp/trial/convert', { method: 'POST', body: JSON.stringify({}) });
            if (res.needLogin) return;
            if (!res.ok) { toast((res.data && res.data.error) || t('err_generic'), true); return; }
            toast(t('whatsapp_trial_kept'));
            renderWhatsappTrialBanner(res.data && res.data.trial);
            if (typeof loadDashboard === 'function') loadDashboard();
        }
        async function saveWhatsappConnectionSettings() {
            var saveBtn = document.getElementById('btnSaveWhatsappConnection');
            waBtnLoading(saveBtn, true);
            var cloudToken = document.getElementById('whatsappCloudAccessToken');
            var cloudPhone = document.getElementById('whatsappCloudPhoneNumberId');
            var cloudVerify = document.getElementById('whatsappCloudVerifyToken');
            var cloudTplName = document.getElementById('whatsappCloudBulkTemplateName');
            var cloudTplLang = document.getElementById('whatsappCloudBulkTemplateLanguage');
            var gwUrl = document.getElementById('whatsappGatewayUrl');
            var gwSecret = document.getElementById('whatsappGatewayApiSecret');
            var fo = document.getElementById('whatsappNumberFailoverEnabled');
            var chosenMode = isSelfServeWhatsappCloudOnly() ? 'cloud' : ((document.getElementById('whatsappConnectionMode') || {}).value || 'cloud_first');
            var gwEnabledChecked = isSelfServeWhatsappCloudOnly()
                ? false
                : (chosenMode === 'gateway' ? true : ((document.getElementById('whatsappGatewayEnabled') || {}).checked !== false));
            if (chosenMode === 'gateway') {
                var gwEnBox = document.getElementById('whatsappGatewayEnabled');
                if (gwEnBox) gwEnBox.checked = true;
            }
            var body = {
                connectionMode: chosenMode,
                cloudEnabled: (document.getElementById('whatsappCloudEnabled') || {}).checked !== false,
                cloudPhoneNumberId: (cloudPhone && cloudPhone.value) ? cloudPhone.value.trim() : undefined,
                cloudVerifyToken: (cloudVerify && cloudVerify.value) ? cloudVerify.value.trim() : undefined,
                cloudBulkTemplateName: (cloudTplName && cloudTplName.value) ? cloudTplName.value.trim() : undefined,
                cloudBulkTemplateLanguage: (cloudTplLang && cloudTplLang.value) ? cloudTplLang.value.trim() : undefined,
                gatewayEnabled: gwEnabledChecked,
                gatewayUrl: isSelfServeTenantDesk() ? undefined : ((gwUrl && gwUrl.value) ? gwUrl.value.trim() : undefined),
                numberFailoverEnabled: fo ? !!fo.checked : true
            };
            if (cloudToken && cloudToken.value.trim()) body.cloudAccessToken = cloudToken.value.trim();
            if (!isSelfServeTenantDesk() && gwSecret && gwSecret.value.trim()) body.gatewayApiSecret = gwSecret.value.trim();
            try {
                var res = await apiFetch('/api/whatsapp/connection', { method: 'PUT', body: JSON.stringify(body) });
                if (res.needLogin) return;
                if (res.ok) { toast(t('done_msg')); loadWhatsappConnectionSettings(); loadWhatsappStatus(); loadWhatsappOverview(); }
                else toast((res.data && res.data.error) || t('err_generic'), true);
            } finally { waBtnLoading(saveBtn, false); }
        }

        function hideWhatsappStandbyForm() {
            var form = document.getElementById('whatsappStandbyForm');
            if (form) form.style.display = 'none';
            var idEl = document.getElementById('waStandbyEditId');
            if (idEl) idEl.value = '';
            ['waStandbyLabel', 'waStandbyDisplayPhone', 'waStandbyPhoneNumberId', 'waStandbyAccessToken'].forEach(function(id) {
                var el = document.getElementById(id);
                if (el) el.value = '';
            });
        }

        function showWhatsappStandbyForm(edit) {
            var form = document.getElementById('whatsappStandbyForm');
            if (!form) return;
            form.style.display = 'block';
            var idEl = document.getElementById('waStandbyEditId');
            if (idEl) idEl.value = (edit && edit.id) || '';
            var label = document.getElementById('waStandbyLabel');
            var phone = document.getElementById('waStandbyDisplayPhone');
            var phoneId = document.getElementById('waStandbyPhoneNumberId');
            var token = document.getElementById('waStandbyAccessToken');
            if (label) label.value = (edit && edit.label) || '';
            if (phone) phone.value = (edit && edit.displayPhone) || '';
            if (phoneId) phoneId.value = (edit && edit.cloudPhoneNumberId) || '';
            if (token) { token.value = ''; token.placeholder = (edit && edit.cloudAccessTokenSet) ? (LANG === 'fa' ? 'ذخیره شده ✓' : 'Saved ✓') : (LANG === 'fa' ? 'اختیاری — بعداً' : 'Optional — later'); }
        }

        async function loadWhatsappNumbers() {
            var list = document.getElementById('whatsappNumbersList');
            if (!list) return;
            var res = await apiFetch('/api/whatsapp/numbers');
            if (res.needLogin) return;
            if (!res.ok) {
                list.innerHTML = '<div class="empty">' + escapeHtml((res.data && res.data.error) || t('err_generic')) + '</div>';
                return;
            }
            var d = res.data || {};
            var fo = document.getElementById('whatsappNumberFailoverEnabled');
            if (fo) fo.checked = d.failoverEnabled !== false;
            var numbers = d.numbers || [];
            if (!numbers.length) {
                list.innerHTML = '<div class="empty">' + escapeHtml(t('wa_numbers_need_standby')) + '</div>';
                return;
            }
            var html = '';
            if (d.canFailover) {
                html += '<div class="wa-number-meta" style="margin-bottom:8px;color:var(--accent);">' + escapeHtml(t('wa_numbers_can_failover')) + '</div>';
            } else {
                html += '<div class="wa-number-meta" style="margin-bottom:8px;">' + escapeHtml(t('wa_numbers_need_standby')) + '</div>';
            }
            numbers.forEach(function(n) {
                var roleBadge = n.role === 'primary'
                    ? '<span class="wa-number-badge primary">' + escapeHtml(t('wa_numbers_role_primary')) + '</span>'
                    : '<span class="wa-number-badge standby">' + escapeHtml(t('wa_numbers_role_standby')) + '</span>';
                var statusBadge = n.ready
                    ? '<span class="wa-number-badge ready">' + escapeHtml(t('wa_numbers_ready')) + '</span>'
                    : '<span class="wa-number-badge pending">' + escapeHtml(t('wa_numbers_pending')) + '</span>';
                var metaParts = [];
                if (n.displayPhone) metaParts.push(n.displayPhone);
                if (n.cloudPhoneNumberId) metaParts.push('ID: ' + n.cloudPhoneNumberId);
                metaParts.push(n.slotKey);
                if (n.lastError) metaParts.push(n.lastError);
                html += '<div class="wa-number-row ' + (n.ready ? 'is-ready' : 'is-pending') + '">';
                html += '<div class="wa-number-main"><div class="wa-number-title">' + escapeHtml(n.label || n.slotKey) + roleBadge + statusBadge + '</div>';
                html += '<div class="wa-number-meta">' + escapeHtml(metaParts.join(' · ')) + '</div></div>';
                html += '<div class="wa-number-actions">';
                if (n.role !== 'primary' && currentUser?.permissions?.manage_whatsapp_numbers === true) {
                    html += '<button type="button" class="btn-secondary btn-sm" data-wa-num-edit="' + escapeHtml(n.id) + '">' + escapeHtml(t('wa_numbers_edit')) + '</button>';
                    html += '<button type="button" class="btn-secondary btn-sm" data-wa-num-del="' + escapeHtml(n.id) + '">' + escapeHtml(t('wa_numbers_delete')) + '</button>';
                }
                html += '</div></div>';
            });
            list.innerHTML = html;
            list._numbersCache = numbers;
        }

        async function saveWhatsappStandby() {
            var idEl = document.getElementById('waStandbyEditId');
            var editId = idEl && idEl.value ? idEl.value.trim() : '';
            var body = {
                label: ((document.getElementById('waStandbyLabel') || {}).value || '').trim(),
                displayPhone: ((document.getElementById('waStandbyDisplayPhone') || {}).value || '').trim(),
                cloudPhoneNumberId: ((document.getElementById('waStandbyPhoneNumberId') || {}).value || '').trim(),
                transportPreference: 'cloud'
            };
            var tok = ((document.getElementById('waStandbyAccessToken') || {}).value || '').trim();
            if (tok) body.cloudAccessToken = tok;
            var res;
            if (editId) {
                res = await apiFetch('/api/whatsapp/numbers/' + encodeURIComponent(editId), { method: 'PUT', body: JSON.stringify(body) });
            } else {
                res = await apiFetch('/api/whatsapp/numbers', { method: 'POST', body: JSON.stringify(body) });
            }
            if (res.needLogin) return;
            if (res.ok) {
                toast(res.data && res.data.ready ? t('done_msg') : t('wa_numbers_empty_slot_ok'));
                hideWhatsappStandbyForm();
                loadWhatsappNumbers();
            } else toast((res.data && res.data.error) || t('err_generic'), true);
        }

        async function toggleWhatsappNumberFailover() {
            var fo = document.getElementById('whatsappNumberFailoverEnabled');
            if (!fo) return;
            var res = await apiFetch('/api/whatsapp/numbers/failover', {
                method: 'PUT',
                body: JSON.stringify({ enabled: !!fo.checked })
            });
            if (res.needLogin) return;
            if (res.ok) loadWhatsappNumbers();
            else {
                fo.checked = !fo.checked;
                toast((res.data && res.data.error) || t('err_generic'), true);
            }
        }

        (function bindWhatsappNumbersUi() {
            var addBtn = document.getElementById('btnAddWhatsappStandby');
            if (addBtn && !addBtn._bound) {
                addBtn._bound = true;
                addBtn.addEventListener('click', function() { showWhatsappStandbyForm(null); });
            }
            var refreshBtn = document.getElementById('btnRefreshWhatsappNumbers');
            if (refreshBtn && !refreshBtn._bound) {
                refreshBtn._bound = true;
                refreshBtn.addEventListener('click', function() { loadWhatsappNumbers(); });
            }
            var saveBtn = document.getElementById('btnSaveWhatsappStandby');
            if (saveBtn && !saveBtn._bound) {
                saveBtn._bound = true;
                saveBtn.addEventListener('click', function() { saveWhatsappStandby(); });
            }
            var cancelBtn = document.getElementById('btnCancelWhatsappStandby');
            if (cancelBtn && !cancelBtn._bound) {
                cancelBtn._bound = true;
                cancelBtn.addEventListener('click', hideWhatsappStandbyForm);
            }
            var fo = document.getElementById('whatsappNumberFailoverEnabled');
            if (fo && !fo._bound) {
                fo._bound = true;
                fo.addEventListener('change', function() { toggleWhatsappNumberFailover(); });
            }
            var list = document.getElementById('whatsappNumbersList');
            if (list && !list._bound) {
                list._bound = true;
                list.addEventListener('click', async function(e) {
                    var editBtn = e.target.closest('[data-wa-num-edit]');
                    var delBtn = e.target.closest('[data-wa-num-del]');
                    if (editBtn) {
                        var id = editBtn.getAttribute('data-wa-num-edit');
                        var cached = (list._numbersCache || []).find(function(n) { return n.id === id; });
                        showWhatsappStandbyForm(cached || { id: id });
                        return;
                    }
                    if (delBtn) {
                        var delId = delBtn.getAttribute('data-wa-num-del');
                        if (!delId) return;
                        if (!confirm(LANG === 'fa' ? 'این شماره پشتیبان غیرفعال و بایگانی شود؟ پیام‌ها و سوابق قبلی حفظ می‌شوند.' : 'Disable and archive this standby number? Existing messages and history will be kept.')) return;
                        var res = await apiFetch('/api/whatsapp/numbers/' + encodeURIComponent(delId), { method: 'DELETE' });
                        if (res.ok) { toast(t('done_msg')); loadWhatsappNumbers(); }
                        else toast((res.data && res.data.error) || t('err_generic'), true);
                    }
                });
            }
        })();

        async function verifyWhatsappCloudConnection() {
            var btn = document.getElementById('btnVerifyWhatsappCloud');
            var out = document.getElementById('whatsappCloudVerifyResult');
            waBtnLoading(btn, true);
            if (out) out.textContent = '';
            try {
                var res = await apiFetch('/api/whatsapp/cloud/verify', { method: 'POST' });
                if (res.needLogin) return;
                if (res.ok && res.data && res.data.ok) {
                    var d = res.data;
                    var parts = [];
                    if (d.verifiedName) parts.push(d.verifiedName);
                    if (d.displayPhone) parts.push(d.displayPhone);
                    if (d.qualityRating) parts.push(t('whatsapp_health_quality') + ': ' + d.qualityRating);
                    if (d.nameStatus) parts.push(t('whatsapp_health_name') + ': ' + d.nameStatus);
                    if (d.messagingLimitTier) parts.push(t('whatsapp_health_limit') + ': ' + d.messagingLimitTier);
                    if (d.isOnBizApp) parts.push(t('whatsapp_coex_on_biz_app'));
                    var msg = parts.join(' · ');
                    if (out) out.textContent = msg || t('whatsapp_cloud_verify_ok');
                    window._waCloudVerify = d;
                    paintWhatsappCloudHealth(window._waOverview, d);
                    toast(t('whatsapp_cloud_verify_ok'));
                } else {
                    var err = (res.data && res.data.error) || t('err_generic');
                    if (out) out.textContent = err;
                    toast(err, true);
                }
            } finally { waBtnLoading(btn, false); }
        }
        (function bindWhatsappCloudVerify() {
            var btn = document.getElementById('btnVerifyWhatsappCloud');
            if (btn && !btn._bound) {
                btn._bound = true;
                btn.addEventListener('click', verifyWhatsappCloudConnection);
            }
        })();
        async function sendWhatsappCloudTestMessage() {
            var btn = document.getElementById('btnWhatsappCloudTestSend');
            var out = document.getElementById('whatsappCloudTestSendResult');
            var phoneEl = document.getElementById('whatsappCloudTestPhone');
            var msgEl = document.getElementById('whatsappCloudTestMessage');
            var useTpl = document.getElementById('whatsappCloudTestUseTemplate');
            var to = (phoneEl && phoneEl.value || '').trim();
            if (!to) { toast(LANG === 'fa' ? 'شماره تست را وارد کنید' : 'Enter test phone', true); return; }
            waBtnLoading(btn, true);
            if (out) out.textContent = '';
            try {
                var body = {
                    to: to,
                    message: (msgEl && msgEl.value) ? msgEl.value.trim() : '',
                    useTemplate: !!(useTpl && useTpl.checked)
                };
                var res = await apiFetch('/api/whatsapp/cloud/test-send', { method: 'POST', body: JSON.stringify(body) });
                if (res.needLogin) return;
                if (res.ok && res.data && res.data.ok) {
                    var okMsg = (res.data.viaTemplate ? (LANG === 'fa' ? 'قالب ارسال شد' : 'Template sent') : (LANG === 'fa' ? 'پیام ارسال شد' : 'Message sent')) + (res.data.messageId ? ' · ID: ' + res.data.messageId : '');
                    if (out) out.textContent = okMsg;
                    toast(LANG === 'fa' ? 'پیام تست ارسال شد' : 'Test message sent');
                } else {
                    var err = (res.data && (res.data.error || res.data.hint)) || t('err_generic');
                    if (out) out.textContent = err;
                    toast(err, true);
                }
            } finally { waBtnLoading(btn, false); }
        }
        (function bindWhatsappCloudTestSend() {
            var btn = document.getElementById('btnWhatsappCloudTestSend');
            if (btn && !btn._bound) {
                btn._bound = true;
                btn.addEventListener('click', sendWhatsappCloudTestMessage);
            }
        })();
        function paintWhatsappCloudHealth(overview, verify) {
            var box = document.getElementById('whatsappCloudHealth');
            if (!box) return;
            var d = overview || {};
            var cloud = d.channels && d.channels.cloud ? d.channels.cloud : {};
            var active = d.activeChannel || 'none';
            var channelLabel = active === 'cloud' ? t('whatsapp_active_cloud') : (active === 'gateway' ? t('whatsapp_active_gateway') : t('whatsapp_active_none'));
            var lines = ['<p><strong>' + escapeHtml(t('whatsapp_health_channel')) + ':</strong> ' + escapeHtml(channelLabel) + '</p>'];
            if (cloud.bulkTemplateName) {
                lines.push('<p><strong>' + escapeHtml(t('whatsapp_health_template')) + ':</strong> <span dir="ltr">' + escapeHtml(cloud.bulkTemplateName) + '</span></p>');
            }
            if (verify && verify.qualityRating) {
                lines.push('<p><strong>' + escapeHtml(t('whatsapp_health_quality')) + ':</strong> ' + escapeHtml(String(verify.qualityRating)) + '</p>');
            }
            if (verify && verify.messagingLimitTier) {
                lines.push('<p><strong>' + escapeHtml(t('whatsapp_health_limit')) + ':</strong> <span dir="ltr">' + escapeHtml(String(verify.messagingLimitTier)) + '</span></p>');
            }
            if (verify && verify.isOnBizApp) {
                lines.push('<p>' + escapeHtml(t('whatsapp_coex_on_biz_app')) + '</p>');
            }
            box.innerHTML = lines.join('');
            box.hidden = false;
        }
        async function syncWhatsappCoexistence() {
            var btn = document.getElementById('btnWhatsappCoexistenceSync');
            var out = document.getElementById('whatsappCoexistenceSyncResult');
            waBtnLoading(btn, true);
            if (out) out.textContent = '';
            try {
                var res = await apiFetch('/api/whatsapp/cloud/coexistence/sync', {
                    method: 'POST',
                    body: JSON.stringify({ syncType: 'both' })
                });
                if (res.needLogin) return;
                var data = res.data || {};
                var results = data.results || {};
                var parts = [];
                ['contacts', 'history'].forEach(function (key) {
                    if (!results[key]) return;
                    parts.push(key + ': ' + (results[key].ok ? 'ok' : (results[key].error || 'failed')));
                });
                var text = parts.join(' · ') || data.error || t('err_generic');
                if (!data.ok && data.hint) text += ' — ' + data.hint;
                if (out) out.textContent = text;
                toast(data.ok ? t('whatsapp_coex_sync_ok') : text, !data.ok);
            } finally { waBtnLoading(btn, false); }
        }
        (function bindWhatsappCoexistenceSync() {
            var btn = document.getElementById('btnWhatsappCoexistenceSync');
            if (btn && !btn._bound) {
                btn._bound = true;
                btn.addEventListener('click', syncWhatsappCoexistence);
            }
        })();
        async function loadWhatsappWelcomeConfig() {
            const ta = document.getElementById('whatsappWelcomeMessage');
            const cb = document.getElementById('whatsappWelcomeEnabled');
            const aiCb = document.getElementById('whatsappAIEnabled');
            const alertIn = document.getElementById('whatsappAlertMinutes');
            const escalateIn = document.getElementById('whatsappEscalateMinutes');
            const deptSel = document.getElementById('whatsappEscalationDept');
            const res = await apiFetch('/api/whatsapp/config');
            if (res.needLogin) return;
            if (res.ok && res.data) {
                if (ta) ta.value = res.data.welcomeMessage || '';
                if (cb) cb.checked = res.data.welcomeEnabled !== false;
                if (aiCb) aiCb.checked = res.data.aiAnswerEnabled !== false;
                window._waAiConfig = res.data;
                paintWhatsappAiKeyStatus();
                var aiProviderSel = document.getElementById('whatsappAiProvider');
                if (aiProviderSel && !aiProviderSel._waBound) {
                    aiProviderSel._waBound = true;
                    aiProviderSel.addEventListener('change', paintWhatsappAiKeyStatus);
                }
                if (alertIn) alertIn.value = res.data.alertUnansweredAfterMinutes ?? 5;
                if (escalateIn) escalateIn.value = res.data.escalateUnansweredAfterMinutes ?? 15;
                const deptMsg = document.getElementById('whatsappDeptAssignedMessage');
                const empMsg = document.getElementById('whatsappEmployeeIntroMessage');
                const endMsg = document.getElementById('whatsappConversationEndedMessage');
                const callMsg = document.getElementById('whatsappCallIntroMessage');
                const autoAsgCb = document.getElementById('whatsappAutoAssignmentMessagesEnabled');
                if (deptMsg) deptMsg.value = res.data.deptAssignedMessage || '';
                if (empMsg) empMsg.value = res.data.employeeIntroMessage || '';
                if (endMsg) endMsg.value = res.data.conversationEndedMessage || '';
                if (callMsg) callMsg.value = res.data.callIntroMessage || '';
                if (autoAsgCb) autoAsgCb.checked = res.data.autoAssignmentMessagesEnabled !== false;
                if (deptSel) {
                    const deptRes = await apiFetch('/api/departments');
                    if (deptRes.ok && deptRes.data && deptRes.data.data) {
                        const opts = deptRes.data.data.filter(function(d){ return d.isActive !== false; }).map(function(d){ return '<option value="' + d.id + '">' + escapeHtml(d.name || '') + '</option>'; });
                        deptSel.innerHTML = '<option value="">' + (LANG === 'fa' ? 'پشتیبانی (پیش‌فرض)' : 'Support (default)') + '</option>' + opts.join('');
                        deptSel.value = res.data.escalationDepartmentId || '';
                    }
                }
            }
        }
        async function saveWhatsappUnansweredConfig() {
            const alertIn = document.getElementById('whatsappAlertMinutes');
            const escalateIn = document.getElementById('whatsappEscalateMinutes');
            const deptSel = document.getElementById('whatsappEscalationDept');
            const btn = document.getElementById('btnSaveWhatsappUnanswered');
            if (!alertIn || !escalateIn) return;
            waBtnLoading(btn, true);
            try {
                const res = await apiFetch('/api/whatsapp/config', {
                    method: 'PUT',
                    body: JSON.stringify({
                        alertUnansweredAfterMinutes: parseInt(alertIn.value, 10) || 5,
                        escalateUnansweredAfterMinutes: parseInt(escalateIn.value, 10) || 15,
                        escalationDepartmentId: (deptSel && deptSel.value) || null
                    })
                });
                if (res.needLogin) return;
                if (res.ok) toast(t('done_msg'));
                else toast((res.data && res.data.error) || t('err_generic'), true);
            } finally { waBtnLoading(btn, false); }
        }
        async function saveWhatsappWelcomeConfig() {
            const ta = document.getElementById('whatsappWelcomeMessage');
            const cb = document.getElementById('whatsappWelcomeEnabled');
            const btn = document.getElementById('btnSaveWhatsappWelcome');
            if (!ta || !cb) return;
            waBtnLoading(btn, true);
            try {
                const res = await apiFetch('/api/whatsapp/config', {
                    method: 'PUT',
                    body: JSON.stringify({ welcomeMessage: ta.value.trim(), welcomeEnabled: cb.checked })
                });
                if (res.needLogin) return;
                if (res.ok) toast(t('done_msg'));
                else toast((res.data && res.data.error) || t('err_generic'), true);
            } finally { waBtnLoading(btn, false); }
        }
        function paintWhatsappAiKeyStatus() {
            var data = window._waAiConfig || {};
            var sel = document.getElementById('whatsappAiProvider');
            var list = Array.isArray(data.aiKeyStatus) ? data.aiKeyStatus : [];
            if (sel && data.aiProvider && sel.value !== data.aiProvider && document.activeElement !== sel) sel.value = data.aiProvider;
            var id = sel ? sel.value : (data.aiProvider || 'openai');
            var cur = null;
            for (var i = 0; i < list.length; i++) if (list[i].id === id) cur = list[i];
            var input = document.getElementById('whatsappAiApiKey');
            var status = document.getElementById('whatsappAiKeyStatus');
            var clearLink = document.getElementById('whatsappAiClearKey');
            var saved = document.getElementById('whatsappAiSaved');
            var keySet = !!(cur && cur.keySet);
            if (input) {
                input.value = '';
                input.placeholder = keySet
                    ? (t('whatsapp_ai_key_saved_ph') || (LANG === 'fa' ? 'کلید ذخیره شده — برای تغییر، کلید جدید وارد کنید' : 'Key saved — enter a new key to replace it'))
                    : (t('whatsapp_ai_key_ph') || (LANG === 'fa' ? 'کلید را از پنل همان سرویس وارد کنید' : 'Paste the key from that provider'));
            }
            if (status) {
                var statusText = '';
                if (keySet && cur.keySource === 'env') statusText = t('whatsapp_ai_key_env') || (LANG === 'fa' ? 'کلید از تنظیمات سرور خوانده می‌شود' : 'Key comes from the server environment');
                else if (keySet) statusText = t('whatsapp_ai_key_set') || (LANG === 'fa' ? 'کلید این سرویس ذخیره شده است' : 'Key saved for this provider');
                status.textContent = statusText;
                status.classList.toggle('set', keySet);
            }
            if (clearLink) clearLink.style.display = keySet && cur && cur.keySource === 'panel' ? 'inline' : 'none';
            if (saved) {
                var names = [];
                for (var j = 0; j < list.length; j++) if (list[j].keySet) names.push(list[j].label);
                saved.textContent = names.length
                    ? ((t('whatsapp_ai_connected') || (LANG === 'fa' ? 'وصل:' : 'Connected:')) + ' ' + names.join(' · '))
                    : '';
            }
        }
        async function clearWhatsappAiKey() {
            var sel = document.getElementById('whatsappAiProvider');
            var id = (sel && sel.value) || 'openai';
            var aiKeys = {};
            aiKeys[id] = '';
            var body = { aiKeys: aiKeys };
            if (id === 'openai') body.openaiApiKey = '';
            const res = await apiFetch('/api/whatsapp/config', { method: 'PUT', body: JSON.stringify(body) });
            if (res.needLogin) return;
            if (res.ok) { loadWhatsappWelcomeConfig(); toast(t('done_msg')); } else toast((res.data && res.data.error) || t('err_generic'), true);
        }
        async function saveWhatsappAIConfig() {
            const aiCb = document.getElementById('whatsappAIEnabled');
            const sel = document.getElementById('whatsappAiProvider');
            const keyInput = document.getElementById('whatsappAiApiKey');
            const btn = document.getElementById('btnSaveWhatsappAI');
            if (!aiCb) return;
            waBtnLoading(btn, true);
            try {
                var providerId = (sel && sel.value) || 'openai';
                const body = { aiAnswerEnabled: aiCb.checked, aiProvider: providerId };
                if (keyInput && keyInput.value.trim()) {
                    body.aiKeys = {};
                    body.aiKeys[providerId] = keyInput.value.trim();
                    if (providerId === 'openai') body.openaiApiKey = keyInput.value.trim();
                }
                const res = await apiFetch('/api/whatsapp/config', {
                    method: 'PUT',
                    body: JSON.stringify(body)
                });
                if (res.needLogin) return;
                if (res.ok) {
                    if (res.data) window._waAiConfig = res.data;
                    paintWhatsappAiKeyStatus();
                    toast(t('done_msg'));
                } else toast((res.data && res.data.error) || t('err_generic'), true);
            } finally { waBtnLoading(btn, false); }
        }
        async function saveWhatsappAutoMessagesConfig() {
            const deptMsg = document.getElementById('whatsappDeptAssignedMessage');
            const empMsg = document.getElementById('whatsappEmployeeIntroMessage');
            const endMsg = document.getElementById('whatsappConversationEndedMessage');
            const callMsg = document.getElementById('whatsappCallIntroMessage');
            const autoAsgCb = document.getElementById('whatsappAutoAssignmentMessagesEnabled');
            const btn = document.getElementById('btnSaveWhatsappAutoMessages');
            if (!deptMsg || !empMsg) return;
            waBtnLoading(btn, true);
            try {
                const res = await apiFetch('/api/whatsapp/config', {
                    method: 'PUT',
                    body: JSON.stringify({
                        deptAssignedMessage: deptMsg.value.trim(),
                        employeeIntroMessage: empMsg.value.trim(),
                        conversationEndedMessage: endMsg ? endMsg.value.trim() : '',
                        callIntroMessage: callMsg ? callMsg.value.trim() : '',
                        autoAssignmentMessagesEnabled: autoAsgCb ? autoAsgCb.checked : true
                    })
                });
                if (res.needLogin) return;
                if (res.ok) toast(t('done_msg'));
                else toast((res.data && res.data.error) || t('err_generic'), true);
            } finally { waBtnLoading(btn, false); }
        }
        async function loadWhatsappOverview() {
            var box = document.getElementById('whatsappSystemOverview');
            if (!box) return;
            var badge = document.getElementById('whatsappActiveChannelBadge');
            var warnEl = document.getElementById('whatsappOverviewWarnings');
            var cloudChecks = document.getElementById('whatsappCloudChecks');
            var gwChecks = document.getElementById('whatsappGatewayChecks');
            var cloudStatus = document.getElementById('whatsappCloudChannelStatus');
            var gwStatus = document.getElementById('whatsappGatewayChannelStatus');
            var webhookInput = document.getElementById('whatsappWebhookUrl');
            var flowEl = document.getElementById('whatsappFlowSummary');
            var cloudCard = document.getElementById('whatsappCloudChannelCard');
            var gwCard = document.getElementById('whatsappGatewayChannelCard');
            var gwNumber = document.getElementById('whatsappGatewayNumber');
            var checkLabels = {
                token: t('whatsapp_check_token'),
                phoneId: t('whatsapp_check_phone_id'),
                verifyToken: t('whatsapp_check_verify'),
                appSecret: t('whatsapp_check_app_secret'),
                publicUrl: t('whatsapp_check_public_url'),
                bulkTemplate: t('whatsapp_check_bulk_template'),
                embeddedSignup: t('whatsapp_check_embedded_signup'),
                enabled: t('whatsapp_check_gw_enabled'),
                reachable: t('whatsapp_check_gw_reachable'),
                connected: t('whatsapp_check_gw_connected'),
                secret: t('whatsapp_check_gw_secret')
            };
            var warnKeys = {
                cloud_fallback: t('whatsapp_warn_cloud_fallback'),
                using_gateway: t('whatsapp_warn_using_gateway'),
                number_risk: t('whatsapp_warn_number_risk'),
                no_app_secret: t('whatsapp_warn_no_app_secret'),
                dual_connected: t('whatsapp_warn_dual_connected'),
                no_channel: t('whatsapp_warn_no_channel'),
                es_connect_hint: t('whatsapp_warn_es_connect_hint'),
                gateway_disabled_in_gateway_mode: t('whatsapp_warn_gateway_disabled_mode')
            };
            function renderChecks(listEl, checks) {
                if (!listEl || !checks) return;
                listEl.innerHTML = checks.map(function(c) {
                    var optional = c.optional && !c.ok;
                    var cls = c.ok ? 'is-ok' : (optional ? '' : 'is-miss');
                    var ico = c.ok ? '✓' : (optional ? '○' : '✗');
                    var label = checkLabels[c.id] || c.id;
                    if (c.envOnly && !c.ok) label += ' (' + (LANG === 'fa' ? 'فقط .env' : '.env only') + ')';
                    if (optional && !c.ok) label += ' (' + (LANG === 'fa' ? 'اختیاری' : 'optional') + ')';
                    return '<li class="whatsapp-check-item ' + cls + '"><span class="whatsapp-check-ico" aria-hidden="true">' + ico + '</span><span>' + escapeHtml(label) + '</span></li>';
                }).join('');
            }
            function channelStatusLabel(ready, enabled, configured) {
                if (!enabled) return { text: t('whatsapp_channel_disabled'), cls: 'whatsapp-channel-status--off' };
                if (ready) return { text: t('whatsapp_channel_ready'), cls: 'whatsapp-channel-status--ready' };
                if (configured) return { text: t('whatsapp_channel_partial'), cls: 'whatsapp-channel-status--partial' };
                return { text: t('whatsapp_channel_not_setup'), cls: 'whatsapp-channel-status--off' };
            }
            var res = await apiFetch('/api/whatsapp/overview', { timeoutMs: 15000 });
            if (res.needLogin) return;
            if (!res.ok || !res.data) {
                if (flowEl) flowEl.textContent = t('err_generic');
                return;
            }
            var d = res.data;
            var active = d.activeChannel || 'none';
            if (badge) {
                badge.className = 'whatsapp-active-channel-badge whatsapp-active-channel--' + active;
                badge.textContent = active === 'cloud' ? t('whatsapp_active_cloud') : (active === 'gateway' ? t('whatsapp_active_gateway') : t('whatsapp_active_none'));
            }
            if (cloudCard) cloudCard.classList.toggle('is-active', active === 'cloud');
            if (gwCard) gwCard.classList.toggle('is-active', active === 'gateway');
            var cloud = d.channels && d.channels.cloud ? d.channels.cloud : {};
            var gw = d.channels && d.channels.gateway ? d.channels.gateway : {};
            var cs = channelStatusLabel(cloud.ready, cloud.enabled, cloud.configured);
            var gs = channelStatusLabel(gw.ready, gw.enabled, gw.reachable || gw.configured);
            if (cloudStatus) { cloudStatus.textContent = cs.text; cloudStatus.className = 'whatsapp-channel-status ' + cs.cls; }
            if (gwStatus) { gwStatus.textContent = gs.text; gwStatus.className = 'whatsapp-channel-status ' + gs.cls; }
            renderChecks(cloudChecks, cloud.checks);
            renderChecks(gwChecks, gw.checks);
            if (webhookInput) webhookInput.value = cloud.webhookUrl || '';
            var bulkTplInput = document.getElementById('bulkTemplateName');
            var bulkTplLangInput = document.getElementById('bulkTemplateLanguage');
            if (bulkTplInput && cloud.bulkTemplateName && !bulkTplInput.value) bulkTplInput.value = cloud.bulkTemplateName;
            if (bulkTplLangInput && cloud.bulkTemplateLanguage) bulkTplLangInput.value = cloud.bulkTemplateLanguage;
            if (gwNumber) {
                if (gw.number) { gwNumber.style.display = 'block'; gwNumber.textContent = (LANG === 'fa' ? 'شماره متصل: ' : 'Connected: ') + gw.number; }
                else gwNumber.style.display = 'none';
            }
            if (warnEl) {
                var warns = d.warnings || [];
                warnEl.innerHTML = warns.map(function(w) {
                    var level = w.level || 'info';
                    var msg = warnKeys[w.id] || w.id;
                    return '<p class="whatsapp-overview-warn whatsapp-overview-warn--' + level + '">' + escapeHtml(msg) + '</p>';
                }).join('');
            }
            window._waOverview = d;
            paintWhatsappCloudHealth(d, window._waCloudVerify || null);
            if (flowEl) {
                var mode = d.connectionMode || 'cloud_first';
                var modeLabel = mode === 'cloud' ? t('whatsapp_mode_cloud_only') : (mode === 'gateway' ? t('whatsapp_mode_gateway_only') : t('whatsapp_mode_cloud_first'));
                if (active === 'cloud') {
                    flowEl.textContent = t('whatsapp_flow_cloud').replace('{mode}', modeLabel);
                } else if (active === 'gateway') {
                    flowEl.textContent = t('whatsapp_flow_gateway').replace('{mode}', modeLabel);
                } else {
                    flowEl.textContent = t('whatsapp_flow_none').replace('{mode}', modeLabel);
                }
            }
        }
        function copyWhatsappWebhookUrl() {
            var input = document.getElementById('whatsappWebhookUrl');
            if (!input || !input.value) { toast(t('whatsapp_webhook_empty'), true); return; }
            var text = input.value;
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(function() { toast(t('whatsapp_copied')); }).catch(function() {
                    input.select(); document.execCommand('copy'); toast(t('whatsapp_copied'));
                });
            } else {
                input.select(); document.execCommand('copy'); toast(t('whatsapp_copied'));
            }
        }
        async function loadWhatsappStats() {
            const perms = (currentUser && currentUser.permissions) || {};
            if (!hasStaffAuth() || perms.conversations === false) return;
            const openEl = document.getElementById('whatsappStatOpen');
            const unassignedEl = document.getElementById('whatsappStatUnassigned');
            const unansweredEl = document.getElementById('whatsappStatUnanswered');
            if (!openEl && !unassignedEl && !unansweredEl) return;
            [openEl, unassignedEl, unansweredEl].forEach(function (el) {
                if (!el) return;
                el.classList.add('whatsapp-stat-skel', 'loading-skeleton');
                el.textContent = '\u00a0';
            });
            try {
                const resOpen = apiFetch('/api/conversations?status=open&limit=1', { timeoutMs: 12000 });
                const resUnassigned = apiFetch('/api/conversations?unassigned=1&limit=1', { timeoutMs: 12000 });
                const resUnanswered = apiFetch('/api/conversations?unanswered=1&limit=1', { timeoutMs: 12000 });
                const arr = await Promise.all([resOpen, resUnassigned, resUnanswered]);
                if (openEl) {
                    openEl.classList.remove('whatsapp-stat-skel', 'loading-skeleton');
                    openEl.textContent = (arr[0].ok && arr[0].data && arr[0].data.total != null) ? String(arr[0].data.total) : '—';
                }
                if (unassignedEl) {
                    unassignedEl.classList.remove('whatsapp-stat-skel', 'loading-skeleton');
                    unassignedEl.textContent = (arr[1].ok && arr[1].data && arr[1].data.total != null) ? String(arr[1].data.total) : '—';
                }
                if (unansweredEl) {
                    unansweredEl.classList.remove('whatsapp-stat-skel', 'loading-skeleton');
                    unansweredEl.textContent = (arr[2].ok && arr[2].data && arr[2].data.total != null) ? String(arr[2].data.total) : '—';
                }
            } catch (e) {
                [openEl, unassignedEl, unansweredEl].forEach(function (el) {
                    if (el) { el.classList.remove('whatsapp-stat-skel', 'loading-skeleton'); el.textContent = '—'; }
                });
            }
        }
        async function loadWhatsappDeptRouting() {
            const box = document.getElementById('whatsappDeptRouting');
            const list = document.getElementById('whatsappDeptList');
            if (!box || !list) return;
            box.style.display = 'block';
            list.innerHTML = '<div class="loading-skeleton loading-row"></div>';
            const res = await apiFetch('/api/departments');
            if (res.needLogin) return;
            if (!res.ok || !res.data || !res.data.data) { list.innerHTML = '<div class="empty">' + t('err_generic') + '</div>'; return; }
            const depts = res.data.data.filter(function(d){ return d.isActive !== false; });
            if (depts.length === 0) { list.innerHTML = '<div class="empty">' + (LANG === 'fa' ? 'دپارتمانی تعریف نشده' : 'No departments') + '</div>'; return; }
            list.innerHTML = depts.map(function(d) {
                const kw = (d.keywords || '').trim() || '—';
                const def = d.isDefault ? ' <span class="badge" style="font-size:0.7rem;">' + (LANG === 'fa' ? 'پیش‌فرض' : 'Default') + '</span>' : '';
                return '<div class="list-item" style="padding:10px 14px;"><span class="name">' + escapeHtml(d.name || '') + def + '</span><div class="meta" style="font-size:0.85rem; margin-top:4px;">' + (LANG === 'fa' ? 'کلمات کلیدی: ' : 'Keywords: ') + escapeHtml(kw) + '</div></div>';
            }).join('');
        }
        async function loadWhatsappUnassigned() {
            const box = document.getElementById('whatsappUnassignedBox');
            const list = document.getElementById('whatsappUnassignedList');
            if (!box || !list) return;
            if (!list._unassignedBound) {
                list._unassignedBound = true;
                list.addEventListener('click', function (e) {
                    const item = e.target && e.target.closest ? e.target.closest('.wa-unassigned-item') : null;
                    if (!item) return;
                    const id = item.getAttribute('data-convid');
                    const nm = item.getAttribute('data-name') || '';
                    if (id && typeof openChat === 'function') openChat(id, nm, '');
                    if (typeof showPage === 'function') showPage('conversations');
                });
            }
            const res = await apiFetch('/api/conversations?status=open&unassigned=1&limit=15');
            if (res.needLogin) return;
            if (!res.ok || !res.data) return;
            const convs = res.data.data || [];
            if (convs.length === 0) { box.style.display = 'none'; return; }
            const attrEsc = (window.CRM && window.CRM.Utils && typeof window.CRM.Utils.escapeAttr === 'function')
                ? window.CRM.Utils.escapeAttr
                : function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
            box.style.display = 'block';
            list.innerHTML = convs.map(function(c) {
                const name = (c.customer && (typeof customerUiName === 'function' ? customerUiName(c.customer) : c.customer.name)) || (LANG === 'fa' ? 'مشتری' : 'Customer');
                let preview = (typeof convListPreviewText === 'function' ? convListPreviewText(c.lastMessagePreview || '') : (c.lastMessagePreview || '')).slice(0, 50);
                if (preview.length >= 50) preview += '…';
                return '<div class="list-item wa-unassigned-item" data-convid="' + attrEsc(c.id) + '" data-name="' + attrEsc(name) + '" role="button" tabindex="0" style="cursor:pointer;"><span class="name">' + escapeHtml(name) + '</span><div class="meta">' + escapeHtml(preview) + '</div></div>';
            }).join('');
        }

        var chatTemplatesCache = [];
        let _tplActiveCat = 'all';
        function initTplVarPills() {
            var wrap = document.getElementById('tplProVarChips');
            if (!wrap || wrap._tplVarBound) return;
            wrap._tplVarBound = true;
            wrap.addEventListener('click', function (e) {
                var b = e.target.closest('[data-tpl-copy]');
                if (!b) return;
                var v = b.getAttribute('data-tpl-copy') || '';
                if (v && navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(v).then(function () {
                        toast((LANG === 'fa' ? 'کپی شد: ' : 'Copied: ') + v);
                    }).catch(function () { toast(t('err_generic'), true); });
                }
            });
        }
        function initMessageTemplatesTabs() {
            document.querySelectorAll('.tpl-pro-tab').forEach(function (btn) {
                btn.onclick = function () {
                    var tab = btn.getAttribute('data-tab');
                    document.querySelectorAll('.tpl-pro-tab').forEach(function (b) {
                        b.classList.remove('active');
                        b.setAttribute('aria-selected', 'false');
                    });
                    btn.classList.add('active');
                    btn.setAttribute('aria-selected', 'true');
                    var textContent = document.getElementById('textTemplatesContent');
                    var fileContent = document.getElementById('fileTemplatesContent');
                    if (textContent) {
                        textContent.classList.toggle('tpl-pro-panel--active', tab === 'text');
                        textContent.setAttribute('aria-hidden', tab !== 'text');
                    }
                    if (fileContent) {
                        fileContent.classList.toggle('tpl-pro-panel--active', tab === 'file');
                        fileContent.setAttribute('aria-hidden', tab !== 'file');
                    }
                    if (tab === 'file') loadFileTemplates();
                };
            });
            const fileSearch = document.getElementById('fileTemplatesSearch');
            if (fileSearch && !fileSearch._bound) {
                fileSearch._bound = true;
                fileSearch.addEventListener('input', function() {
                    clearTimeout(window._fileTplSearchT);
                    window._fileTplSearchT = setTimeout(function() { loadFileTemplates(); }, 350);
                });
            }
            const textSearch = document.getElementById('textTemplatesSearch');
            if (textSearch && !textSearch._bound) {
                textSearch._bound = true;
                textSearch.addEventListener('input', function() {
                    clearTimeout(window._textTplSearchT);
                    window._textTplSearchT = setTimeout(function() { renderMessageTemplates(); }, 250);
                });
            }
        }
        function renderMessageTemplates() {
            const list = document.getElementById('messageTemplatesList');
            if (!list) return;
            const search = ((document.getElementById('textTemplatesSearch') && document.getElementById('textTemplatesSearch').value) || '').trim().toLowerCase();
            const data = chatTemplatesCache || [];
            const filtered = data.filter(function(tpl) {
                const catMatch = _tplActiveCat === 'all' || (tpl.category || '') === _tplActiveCat;
                const searchMatch = !search || (tpl.name || '').toLowerCase().indexOf(search) !== -1 || (tpl.content || '').toLowerCase().indexOf(search) !== -1 || (tpl.category || '').toLowerCase().indexOf(search) !== -1;
                return catMatch && searchMatch;
            });
            if (filtered.length === 0) {
                list.innerHTML = '<div class="tpl-empty"><div class="tpl-empty-icon"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg></div><h4>' + (LANG === 'fa' ? 'تمپلیتی وجود ندارد' : 'No templates found') + '</h4><p>' + (search || _tplActiveCat !== 'all' ? (LANG === 'fa' ? 'فیلتر را تغییر دهید یا جستجوی دیگری امتحان کنید.' : 'Try a different filter or search.') : (LANG === 'fa' ? 'افزودن تمپلیت را بزنید تا اولین تمپلیت را بسازید.' : 'Click Add template to create your first one.')) + '</p></div>';
                return;
            }
            list.innerHTML = filtered.map(function(tpl) {
                let preview = (tpl.content || '').slice(0, 120);
                if ((tpl.content || '').length > 120) preview += '…';
                const usage = (tpl.usageCount || 0) > 0 ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>' + tpl.usageCount + (LANG === 'fa' ? ' بار' : ' uses') : '';
                const catBadge = tpl.category ? '<span class="tpl-card-cat">' + escapeHtml(tpl.category) + '</span>' : '';
                const inactiveBadge = tpl.isActive === false ? '<span class="tpl-card-inactive">' + (LANG === 'fa' ? 'غیرفعال' : 'Inactive') + '</span>' : '';
                return '<div class="tpl-card" data-id="' + tpl.id + '">' +
                    '<div class="tpl-card-top"><div class="tpl-card-title-row"><span class="tpl-card-name" title="' + escapeHtml(tpl.name || '') + '">' + escapeHtml(tpl.name || '') + '</span>' + catBadge + inactiveBadge + '</div></div>' +
                    '<div class="tpl-card-body">' + escapeHtml(preview) + '</div>' +
                    '<div class="tpl-card-footer"><div class="tpl-card-meta">' + usage + '</div><div class="tpl-card-actions">' +
                    '<button type="button" class="tpl-btn-copy" data-content="' + escapeForDataAttr(tpl.content || '') + '" title="' + (LANG === 'fa' ? 'کپی' : 'Copy') + '"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' + (LANG === 'fa' ? 'کپی' : 'Copy') + '</button>' +
                    '<button type="button" class="btn-secondary btn-sm btn-tpl-edit" data-id="' + tpl.id + '">' + (LANG === 'fa' ? 'ویرایش' : 'Edit') + '</button>' +
                    '<button type="button" class="btn-danger btn-sm btn-tpl-delete" data-id="' + tpl.id + '">' + (LANG === 'fa' ? 'حذف' : 'Delete') + '</button>' +
                    '</div></div></div>';
            }).join('');
            list.querySelectorAll('.tpl-btn-copy').forEach(function(btn) {
                btn.onclick = function() {
                    const content = unescapeFromDataAttr(btn.getAttribute('data-content') || '');
                    if (navigator.clipboard) { navigator.clipboard.writeText(content).then(function() { btn.classList.add('copied'); btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>' + (LANG === 'fa' ? 'کپی شد' : 'Copied'); setTimeout(function() { btn.classList.remove('copied'); btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' + (LANG === 'fa' ? 'کپی' : 'Copy'); }, 1800); }); }
                };
            });
        }
        function renderTextTemplatesCategoryFilter(data) {
            const bar = document.getElementById('textTemplatesCategoryFilter');
            if (!bar) return;
            const cats = [];
            data.forEach(function(tpl) { if (tpl.category && cats.indexOf(tpl.category) === -1) cats.push(tpl.category); });
            if (cats.length === 0) { bar.innerHTML = ''; return; }
            bar.innerHTML = '<button type="button" class="tpl-cat-chip' + (_tplActiveCat === 'all' ? ' active' : '') + '" data-cat="all">' + (LANG === 'fa' ? 'همه' : 'All') + '</button>' +
                cats.map(function(c) { return '<button type="button" class="tpl-cat-chip' + (_tplActiveCat === c ? ' active' : '') + '" data-cat="' + escapeHtml(c) + '">' + escapeHtml(c) + '</button>'; }).join('');
            bar.querySelectorAll('.tpl-cat-chip').forEach(function(chip) {
                chip.onclick = function() {
                    _tplActiveCat = chip.getAttribute('data-cat');
                    bar.querySelectorAll('.tpl-cat-chip').forEach(function(c) { c.classList.remove('active'); });
                    chip.classList.add('active');
                    renderMessageTemplates();
                };
            });
        }
        function tplProSkeletonCells(n) {
            var sk = '';
            for (var i = 0; i < (n || 6); i++) sk += '<div class="tpl-pro-skel-card loading-skeleton"></div>';
            return sk;
        }
        async function loadMessageTemplates() {
            const list = document.getElementById('messageTemplatesList');
            if (!list) return;
            list.innerHTML = tplProSkeletonCells(6);
            const res = await apiFetch('/api/message-templates');
            if (res.needLogin || !res.ok) {
                list.innerHTML = '<div class="empty">' + escapeHtml((res.data && res.data.error) || t('err_generic')) + '</div>';
                return;
            }
            const data = (res.data && res.data.data) || [];
            chatTemplatesCache = data;
            var countEl = document.getElementById('textTemplatesCount');
            if (countEl) countEl.textContent = data.length ? String(data.length) : '';
            var statT = document.getElementById('tplStatTextCount');
            if (statT) statT.textContent = String(data.length);
            apiFetch('/api/file-templates').then(function (fr) {
                if (fr.ok && fr.data && fr.data.data) {
                    var statF = document.getElementById('tplStatFileCount');
                    if (statF) statF.textContent = String(fr.data.data.length);
                }
            }).catch(function () {});
            renderTextTemplatesCategoryFilter(data);
            renderMessageTemplates();
        }
        async function openTemplateModal(id) {
            document.getElementById('templateModalId').value = id || '';
            document.getElementById('templateModalTitle').textContent = id ? (LANG === 'fa' ? 'ویرایش تمپلیت' : 'Edit template') : t('template_add');
            document.getElementById('templateModalName').value = '';
            document.getElementById('templateModalCategory').value = '';
            document.getElementById('templateModalContent').value = '';
            document.getElementById('templateModalActive').checked = true;
            if (id) {
                let tplData = chatTemplatesCache.find(function(x) { return x.id === id; });
                if (!tplData) {
                    const res = await apiFetch('/api/message-templates/' + id);
                    if (res.ok && res.data) tplData = res.data;
                }
                if (tplData) {
                    document.getElementById('templateModalName').value = tplData.name || '';
                    document.getElementById('templateModalCategory').value = tplData.category || '';
                    document.getElementById('templateModalContent').value = tplData.content || '';
                    document.getElementById('templateModalActive').checked = tplData.isActive !== false;
                }
            }
            document.getElementById('templateModal').style.display = 'flex';
        }
        function closeTemplateModal() { document.getElementById('templateModal').style.display = 'none'; }
        function insertVar(v) {
            const ta = document.getElementById('templateModalContent');
            if (!ta) return;
            const start = ta.selectionStart, end = ta.selectionEnd;
            ta.value = ta.value.slice(0, start) + v + ta.value.slice(end);
            ta.selectionStart = ta.selectionEnd = start + v.length;
            ta.focus();
        }
        window.insertVar = insertVar;
        async function saveTemplate() {
            const id = document.getElementById('templateModalId').value.trim();
            const name = (document.getElementById('templateModalName').value || '').trim();
            const category = (document.getElementById('templateModalCategory').value || '').trim();
            const content = (document.getElementById('templateModalContent').value || '').trim();
            const isActive = document.getElementById('templateModalActive').checked;
            if (!name) { toast(LANG === 'fa' ? 'نام الزامی است' : 'Name required', true); return; }
            if (!content) { toast(LANG === 'fa' ? 'محتوا الزامی است' : 'Content required', true); return; }
            const url = id ? '/api/message-templates/' + id : '/api/message-templates';
            const method = id ? 'PUT' : 'POST';
            const res = await apiFetch(url, { method: method, body: JSON.stringify({ name: name, category: category || null, content: content, isActive: isActive }) });
            if (res.needLogin) return;
            if (res.ok) { closeTemplateModal(); loadMessageTemplates(); chatTemplatesCache = (await apiFetch('/api/message-templates')).data?.data || chatTemplatesCache; toast(t('btn_save')); } else { toast((res.data && res.data.error) || t('err_generic'), true); }
        }
        function editTemplate(id) { openTemplateModal(id); }
        async function deleteTemplate(id) {
            if (!confirm(LANG === 'fa' ? 'حذف این تمپلیت؟' : 'Delete this template?')) return;
            const res = await apiFetch('/api/message-templates/' + id, { method: 'DELETE' });
            if (res.ok) { loadMessageTemplates(); chatTemplatesCache = chatTemplatesCache.filter(function(x) { return x.id !== id; }); toast(LANG === 'fa' ? 'حذف شد' : 'Deleted'); } else { toast((res.data && res.data.error) || t('err_generic'), true); }
        }
        let fileTemplatesCache = [];
        function getFileIcon(mimetype) {
            if (!mimetype) return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>';
            if (mimetype.indexOf('image') !== -1) return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
            if (mimetype.indexOf('pdf') !== -1) return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
            if (mimetype.indexOf('spreadsheet') !== -1 || mimetype.indexOf('excel') !== -1 || mimetype.indexOf('csv') !== -1) return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/></svg>';
            if (mimetype.indexOf('video') !== -1) return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>';
            if (mimetype.indexOf('audio') !== -1) return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
            return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>';
        }
        async function loadFileTemplates() {
            const list = document.getElementById('fileTemplatesList');
            if (!list) return;
            list.innerHTML = tplProSkeletonCells(5);
            const search = (document.getElementById('fileTemplatesSearch') && document.getElementById('fileTemplatesSearch').value || '').trim();
            const q = search ? '?search=' + encodeURIComponent(search) : '';
            const res = await apiFetch('/api/file-templates' + q);
            if (res.needLogin || !res.ok) {
                list.innerHTML = '<div class="empty">' + escapeHtml((res.data && res.data.error) || t('err_generic')) + '</div>';
                return;
            }
            const data = (res.data && res.data.data) || [];
            fileTemplatesCache = data;
            const countEl = document.getElementById('fileTemplatesCount');
            if (countEl) countEl.textContent = data.length ? String(data.length) : '';
            var statF = document.getElementById('tplStatFileCount');
            if (statF && !search) statF.textContent = String(data.length);
            if (data.length === 0) {
                list.innerHTML = '<div class="tpl-empty"><div class="tpl-empty-icon"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg></div><h4>' + (LANG === 'fa' ? 'فایلی وجود ندارد' : 'No files yet') + '</h4><p>' + (search ? (LANG === 'fa' ? 'جستجوی دیگری امتحان کنید.' : 'Try a different search.') : (LANG === 'fa' ? 'بارگذاری فایل را بزنید تا اولین فایل را اضافه کنید.' : 'Click Upload file to add your first file.')) + '</p></div>';
                return;
            }
            list.innerHTML = data.map(function(ft) {
                const tags = (ft.tags || []).slice(0, 4).map(function(tg){ return '<span class="ft-card-tag">' + escapeHtml(tg) + '</span>'; }).join('');
                const usage = (ft.usageCount || 0) > 0 ? (LANG === 'fa' ? ft.usageCount + ' بار استفاده' : ft.usageCount + ' uses') : '';
                const size = ft.filesize ? (ft.filesize < 1024 ? ft.filesize + ' B' : (ft.filesize < 1024*1024 ? Math.round(ft.filesize/1024) + ' KB' : (ft.filesize/1024/1024).toFixed(1) + ' MB')) : '';
                const catBadge = ft.category ? '<span class="ft-card-cat">' + escapeHtml(ft.category) + '</span>' : '';
                const inactiveBadge = ft.isActive === false ? '<span class="tpl-card-inactive">' + (LANG === 'fa' ? 'غیرفعال' : 'Inactive') + '</span>' : '';
                const metaParts = [size, usage].filter(Boolean);
                return '<div class="ft-card" data-id="' + ft.id + '">' +
                    '<div class="ft-card-icon">' + getFileIcon(ft.mimetype) + '</div>' +
                    '<div class="ft-card-body">' +
                    '<div class="ft-card-top"><span class="ft-card-name" title="' + escapeHtml(ft.name || ft.filename || '') + '">' + escapeHtml(ft.name || ft.filename || '') + '</span>' +
                    '<div class="ft-card-actions"><button type="button" class="btn-secondary btn-sm btn-ft-edit" data-id="' + ft.id + '">' + (LANG === 'fa' ? 'ویرایش' : 'Edit') + '</button><button type="button" class="btn-danger btn-sm btn-ft-delete" data-id="' + ft.id + '">' + (LANG === 'fa' ? 'حذف' : 'Delete') + '</button></div>' +
                    '</div>' +
                    '<div class="ft-card-badges">' + catBadge + inactiveBadge + tags + '</div>' +
                    (ft.description ? '<div class="ft-card-desc">' + escapeHtml((ft.description || '').slice(0, 100)) + ((ft.description || '').length > 100 ? '…' : '') + '</div>' : '') +
                    (metaParts.length ? '<div class="ft-card-meta">' + metaParts.join('<span class="ft-card-meta-dot">·</span>') + '</div>' : '') +
                    '</div></div>';
            }).join('');
        }
        async function openFileTemplateModal(id) {
            document.getElementById('fileTemplateModalId').value = id || '';
            document.getElementById('fileTemplateModalTitle').textContent = id ? (LANG === 'fa' ? 'ویرایش فایل' : 'Edit file') : (LANG === 'fa' ? 'بارگذاری فایل پرکاربرد' : 'Upload file');
            document.getElementById('fileTemplateModalName').value = '';
            document.getElementById('fileTemplateModalCategory').value = '';
            document.getElementById('fileTemplateModalDescription').value = '';
            document.getElementById('fileTemplateModalTags').value = '';
            document.getElementById('fileTemplateModalActive').checked = true;
            document.getElementById('fileTemplateFile').value = '';
            document.getElementById('fileTemplateFileName').style.display = 'none';
            document.getElementById('fileTemplateUploadArea').style.display = id ? 'none' : 'block';
            document.getElementById('fileTemplateEditArea').style.display = id ? 'block' : 'none';
            if (id) {
                let ft = fileTemplatesCache.find(function(x) { return x.id === id; });
                if (!ft) {
                    const res = await apiFetch('/api/file-templates/' + id);
                    if (res.ok && res.data) ft = res.data;
                }
                if (!ft) return;
                document.getElementById('fileTemplateModalName').value = ft.name || '';
                document.getElementById('fileTemplateModalCategory').value = ft.category || '';
                document.getElementById('fileTemplateModalDescription').value = ft.description || '';
                document.getElementById('fileTemplateModalTags').value = (ft.tags || []).join(', ');
                document.getElementById('fileTemplateModalActive').checked = ft.isActive !== false;
                document.getElementById('fileTemplateCurrentFile').textContent = ft.filename || '';
            }
            document.getElementById('fileTemplateModal').style.display = 'flex';
            const fileInput = document.getElementById('fileTemplateFile');
            if (fileInput && !fileInput._bound) {
                fileInput._bound = true;
                fileInput.addEventListener('change', function() {
                    const fn = document.getElementById('fileTemplateFileName');
                    if (fn) { fn.style.display = this.files && this.files[0] ? 'block' : 'none'; fn.textContent = this.files && this.files[0] ? '📎 ' + this.files[0].name : ''; }
                });
            }
            const uploadBox = document.getElementById('tplUploadBox');
            if (uploadBox && !uploadBox._ddBound) {
                uploadBox._ddBound = true;
                uploadBox.addEventListener('dragover', function(e) { e.preventDefault(); uploadBox.style.borderColor = 'var(--accent)'; uploadBox.style.background = 'var(--accent-soft)'; });
                uploadBox.addEventListener('dragleave', function() { uploadBox.style.borderColor = ''; uploadBox.style.background = ''; });
                uploadBox.addEventListener('drop', function(e) {
                    e.preventDefault(); uploadBox.style.borderColor = ''; uploadBox.style.background = '';
                    const files = e.dataTransfer && e.dataTransfer.files;
                    if (files && files[0] && fileInput) {
                        const dt = new DataTransfer(); dt.items.add(files[0]); fileInput.files = dt.files;
                        const fn = document.getElementById('fileTemplateFileName');
                        if (fn) { fn.style.display = 'block'; fn.textContent = '📎 ' + files[0].name; }
                    }
                });
            }
        }
        function closeFileTemplateModal() { document.getElementById('fileTemplateModal').style.display = 'none'; }
        async function saveFileTemplate() {
            const id = document.getElementById('fileTemplateModalId').value.trim();
            const name = (document.getElementById('fileTemplateModalName').value || '').trim();
            if (!name) { toast(LANG === 'fa' ? 'نام الزامی است' : 'Name required', true); return; }
            if (!id) {
                const fileInput = document.getElementById('fileTemplateFile');
                if (!fileInput || !fileInput.files || !fileInput.files[0]) { toast(LANG === 'fa' ? 'فایل الزامی است' : 'File required', true); return; }
                const formData = new FormData();
                formData.append('file', fileInput.files[0]);
                formData.append('name', name);
                formData.append('category', (document.getElementById('fileTemplateModalCategory').value || '').trim());
                formData.append('description', (document.getElementById('fileTemplateModalDescription').value || '').trim());
                const tagsStr = (document.getElementById('fileTemplateModalTags').value || '').trim();
                if (tagsStr) formData.append('tags', JSON.stringify(tagsStr.split(',').map(function(t){ return t.trim(); }).filter(Boolean)));
                var res = await apiFetch('/api/file-templates', { method: 'POST', body: formData });
                if (res.needLogin) return;
                if (res.ok) { closeFileTemplateModal(); loadFileTemplates(); toast(t('btn_save')); } else { toast((res.data && res.data.error) || t('err_generic'), true); }
            } else {
                const body = { name: name, category: (document.getElementById('fileTemplateModalCategory').value || '').trim(), description: (document.getElementById('fileTemplateModalDescription').value || '').trim(), tags: (document.getElementById('fileTemplateModalTags').value || '').split(',').map(function(t){ return t.trim(); }).filter(Boolean), isActive: document.getElementById('fileTemplateModalActive').checked };
                var res = await apiFetch('/api/file-templates/' + id, { method: 'PUT', body: JSON.stringify(body) });
                if (res.ok) { closeFileTemplateModal(); loadFileTemplates(); toast(t('btn_save')); } else { toast((res.data && res.data.error) || t('err_generic'), true); }
            }
        }
        function editFileTemplate(id) { openFileTemplateModal(id); }
        async function deleteFileTemplate(id) {
            if (!confirm(LANG === 'fa' ? 'حذف این فایل؟' : 'Delete this file?')) return;
            const res = await apiFetch('/api/file-templates/' + id, { method: 'DELETE' });
            if (res.ok) { loadFileTemplates(); fileTemplatesCache = fileTemplatesCache.filter(function(x) { return x.id !== id; }); toast(LANG === 'fa' ? 'حذف شد' : 'Deleted'); } else { toast((res.data && res.data.error) || t('err_generic'), true); }
        }
        window.openTemplateModal = openTemplateModal;
        window.closeTemplateModal = closeTemplateModal;
        window.saveTemplate = saveTemplate;
        window.editTemplate = editTemplate;
        window.deleteTemplate = deleteTemplate;
        window.openFileTemplateModal = openFileTemplateModal;
        window.closeFileTemplateModal = closeFileTemplateModal;
        window.saveFileTemplate = saveFileTemplate;
        window.editFileTemplate = editFileTemplate;
        window.deleteFileTemplate = deleteFileTemplate;
        window.loadMessageTemplates = loadMessageTemplates;
        window.loadFileTemplates = loadFileTemplates;
        // بستن مودال با کلیک روی overlay
        (function() {
            const tm = document.getElementById('templateModal');
            const fm = document.getElementById('fileTemplateModal');
            if (tm) tm.addEventListener('click', function(e) { if (e.target === tm) closeTemplateModal(); });
            if (fm) fm.addEventListener('click', function(e) { if (e.target === fm) closeFileTemplateModal(); });
        })();
        function escapeForDataAttr(str) {
            if (!str) return '';
            return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        }
        function unescapeFromDataAttr(str) {
            if (!str) return '';
            return String(str).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
        }
        function isChatTemplateDropdownOpen(dd) {
            if (!dd) return false;
            if (dd.hidden) return false;
            return dd.style.display !== 'none';
        }
        function setChatTemplateDropdownOpen(open) {
            var dd = document.getElementById('chatTemplateDropdown');
            var btn = document.getElementById('waAttachTemplateBtn') || document.getElementById('msgTemplateBtn');
            var area = document.getElementById('chatArea') || document.querySelector('.chat-area');
            if (dd) {
                if (open) {
                    dd.hidden = false;
                    dd.style.display = 'block';
                } else {
                    dd.hidden = true;
                    dd.style.display = 'none';
                }
            }
            if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
            if (area) area.classList.toggle('wa-template-dd-open', !!open);
        }
        async function toggleTemplateDropdown() {
            const dd = document.getElementById('chatTemplateDropdown');
            const btn = document.getElementById('waAttachTemplateBtn') || document.getElementById('msgTemplateBtn');
            if (!dd) return;
            if (isChatTemplateDropdownOpen(dd)) {
                setChatTemplateDropdownOpen(false);
                return;
            }
            if (typeof closeWaAttachMenu === 'function') closeWaAttachMenu();
            dd.innerHTML = '<div class="chat-template-dropdown-loading">' + escapeHtml(t('loading') || '…') + '</div>';
            setChatTemplateDropdownOpen(true);
            if (chatTemplatesCache.length === 0) {
                const res = await apiFetch('/api/message-templates');
                if (res.ok && res.data && res.data.data) chatTemplatesCache = res.data.data;
            }
            const fileTplRes = await apiFetch('/api/file-templates');
            const activeFileTpl = (fileTplRes.ok && fileTplRes.data && fileTplRes.data.data) ? fileTplRes.data.data.filter(function(f) { return f.isActive !== false; }) : [];
            const activeTpl = chatTemplatesCache.filter(function(t) { return t.isActive !== false; });
            let html = '';
            if (activeTpl.length > 0) {
                html += '<div class="chat-tpl-dd-section-title">' + escapeHtml(t('text_templates') || 'Text templates') + '</div>';
                html += activeTpl.map(function(t) {
                    let preview = (t.content || '').slice(0, 55);
                    if ((t.content || '').length > 55) preview += '…';
                    const contentEsc = escapeForDataAttr(t.content || '');
                    return '<div class="chat-template-dropdown-item" data-id="' + escapeHtml(t.id) + '" data-content="' + contentEsc + '" role="button" tabindex="0"><div class="tpl-name">' + escapeHtml(t.name || (LANG === 'fa' ? 'بدون نام' : 'Untitled')) + '</div><div class="tpl-preview">' + escapeHtml(preview) + '</div></div>';
                }).join('');
            }
            if (activeFileTpl.length > 0) {
                html += '<div class="chat-tpl-dd-section-title">' + escapeHtml(t('file_templates') || 'File templates') + '</div>';
                html += activeFileTpl.map(function(f) {
                    const ext = (f.filename || '').split('.').pop().toLowerCase();
                    const icon = f.mimetype && f.mimetype.indexOf('image') !== -1 ? '🖼' : f.mimetype && f.mimetype.indexOf('pdf') !== -1 ? '📄' : f.mimetype && f.mimetype.indexOf('audio') !== -1 ? '🎵' : f.mimetype && f.mimetype.indexOf('video') !== -1 ? '🎬' : '📎';
                    const size = f.filesize ? (f.filesize < 1024*1024 ? Math.round(f.filesize/1024) + ' KB' : (f.filesize/1024/1024).toFixed(1) + ' MB') : '';
                    var rawUrl = f.url || (f.filepath ? '/uploads/file-templates/' + ((f.filepath.split(/[\\/]/).pop()) || '') : '');
                    var fUrl = '';
                    if (rawUrl) {
                        try {
                            // encode path segments that may contain spaces from legacy uploads
                            var parts = String(rawUrl).split('/');
                            fUrl = parts.map(function(p, i) {
                                if (!p || i === 0) return p;
                                try { return encodeURIComponent(decodeURIComponent(p)); } catch (_) { return encodeURIComponent(p); }
                            }).join('/');
                        } catch (_) { fUrl = rawUrl; }
                    }
                    return '<div class="chat-template-dropdown-item chat-file-tpl-item" data-file-id="' + escapeHtml(f.id) + '" data-file-name="' + escapeHtml(f.name || f.filename || '') + '" data-file-url="' + escapeHtml(fUrl) + '" data-mimetype="' + escapeHtml(f.mimetype || '') + '" data-filename="' + escapeHtml(f.filename || '') + '" role="button" tabindex="0"><div class="tpl-name">' + icon + ' ' + escapeHtml(f.name || f.filename || '') + '</div>' + (size ? '<div class="tpl-preview">' + size + (f.category ? ' · ' + escapeHtml(f.category) : '') + '</div>' : '') + '</div>';
                }).join('');
            }
            if (!html) html = '<div class="chat-template-dropdown-empty">' + escapeHtml(t('chat_tpl_dd_empty') || 'No templates.') + '</div>';
            dd.innerHTML = html;
            document.addEventListener('click', function closeTemplateDd(e) {
                var menuBtn = document.getElementById('waAttachMenuBtn');
                var attachMenu = document.getElementById('waAttachMenu');
                var insideTplAnchor = btn && (e.target === btn || btn.contains(e.target));
                var insideAttachTrigger = menuBtn && (e.target === menuBtn || menuBtn.contains(e.target));
                var insideAttachMenu = attachMenu && !attachMenu.hidden && attachMenu.contains(e.target);
                if (!dd.contains(e.target) && !insideTplAnchor && !insideAttachTrigger && !insideAttachMenu) {
                    setChatTemplateDropdownOpen(false);
                    document.removeEventListener('click', closeTemplateDd);
                }
            });
        }
        function insertTemplateIntoChat(content, templateId) {
            if (!content) return;
            const cust = currentConvDetail && currentConvDetail.customer;
            const custName = (cust && (typeof customerUiName === 'function' ? customerUiName(cust) : cust.name)) || '';
            const custPhone = (cust && (typeof customerUiPhone === 'function' ? customerUiPhone(cust) : '')) || '';
            const custEmail = (cust && cust.email) || '';
            const today = new Date();
            const dateStr = today.getFullYear() + '/' + String(today.getMonth() + 1).padStart(2, '0') + '/' + String(today.getDate()).padStart(2, '0');
            const timeStr = String(today.getHours()).padStart(2, '0') + ':' + String(today.getMinutes()).padStart(2, '0');
            const text = content.replace(/\{name\}/gi, custName).replace(/\{phone\}/gi, custPhone).replace(/\{email\}/gi, custEmail).replace(/\{date\}/g, dateStr).replace(/\{time\}/g, timeStr);
            const input = document.getElementById('msgInput');
            if (input) { input.value = text; input.focus(); }
            if (templateId) apiFetch('/api/message-templates/' + templateId + '/use', { method: 'POST' }).catch(function() {});
        }

        async function loadDepartments() {
            const list = document.getElementById('deptList');
            setLoading('deptList', 4);
            const canEdit = currentUser && (currentUser.role === 'owner' || currentUser.role === 'admin' || currentUser.role === 'manager' || (currentUser.permissions && currentUser.permissions.manage_users));
            const q = canEdit ? '?all=1' : '';
            const res = await apiFetch('/api/departments' + q);
            if (res.needLogin) return;
            if (!res.ok) { list.innerHTML = '<div class="empty">' + t('err_generic') + ': ' + escapeHtml(res.data && res.data.error ? res.data.error : '') + '</div>'; return; }
            const data = res.data;
            if (!data.data || data.data.length === 0) { list.innerHTML = '<div class="empty"><span class="empty-icon">🏢</span><br>' + t('empty_dept') + '</div>'; return; }
            window._deptListData = data.data;
            list.innerHTML = data.data.map(function(d, idx) {
                const branchName = (d.branch && d.branch.name) ? d.branch.name : '';
                const color = (d.color || '#10b981').replace(/^#?/, '#');
                let kw = (d.keywords || '').trim();
                if (kw.length > 120) kw = kw.slice(0, 117) + '…';
                const meta = [d.description, branchName].filter(Boolean).join(' · ');
                const inactive = d.isActive === false;
                const defBadge = d.isDefault ? '<span class="dept-card-badge">' + (LANG === 'fa' ? 'پیش‌فرض' : 'Default') + '</span>' : '';
                const editBtn = canEdit ? '<button type="button" class="btn-secondary dept-edit-btn" data-idx="' + idx + '">' + t('edit') + '</button>' : '';
                const metaHtml = meta ? '<div class="dept-card-meta">' + escapeHtml(meta) + '</div>' : '';
                const kwHtml = kw ? '<div class="dept-card-keywords">' + escapeHtml(kw) + '</div>' : '';
                return '<div class="dept-card' + (inactive ? ' dept-inactive' : '') + '" data-id="' + d.id + '"><div class="dept-card-header"><div class="dept-card-title"><span class="dept-card-color" style="background:' + color + ';"></span><span class="dept-card-name">' + defBadge + escapeHtml(d.name || '') + '</span></div><div class="dept-card-actions">' + editBtn + '</div></div>' + metaHtml + kwHtml + '</div>';
            }).join('');
        }

        async function loadBranchesForSelect(selectIds) {
            const res = await apiFetch('/api/branches');
            if (res.needLogin || !res.ok) return;
            const arr = (res.data && res.data.data) || [];
            const opt = '<option value="">' + t('no_branch') + '</option>' + arr.map(function(b) { return '<option value="' + b.id + '">' + escapeHtml(b.name + (b.city ? ' - ' + b.city : '') + (b.country ? ' (' + b.country + ')' : '')) + '</option>'; }).join('');
            const allBranchOpt = '<option value="">' + t('all_branches') + '</option>' + arr.map(function(b) { return '<option value="' + b.id + '">' + escapeHtml(b.name + (b.city ? ' - ' + b.city : '')) + '</option>'; }).join('');
            (selectIds || ['userBranch', 'deptBranch', 'supBranch', 'supActBranch']).forEach(function(id) {
                const el = document.getElementById(id);
                if (el) { el.innerHTML = (id === 'supBranch' || id === 'supActBranch' || id === 'convFilterBranch') ? allBranchOpt : opt; }
            });
        }

        async function loadBranches() {
            const list = document.getElementById('branchList');
            if (!list) return;
            setLoading('branchList', 4);
            const res = await apiFetch('/api/branches');
            if (res.needLogin) return;
            if (!res.ok) { list.innerHTML = '<div class="empty">' + t('err_generic') + ': ' + escapeHtml(res.data && res.data.error ? res.data.error : '') + '</div>'; return; }
            const data = res.data;
            if (!data.data || data.data.length === 0) { list.innerHTML = '<div class="empty"><span class="empty-icon">🏢</span><br>' + t('empty_branches') + '</div>'; return; }
            const role = (currentUser && currentUser.role) || '';
            const canEdit = (role === 'owner' || role === 'admin');
            list.innerHTML = data.data.map(function(b) {
                const loc = [b.city, b.country].filter(Boolean).join(' — ');
                const name = (b.name || '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
                const city = (b.city || '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
                const country = (b.country || '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
                const editBtn = canEdit ? '<button type="button" class="btn-secondary branch-edit-btn">' + t('edit') + '</button>' : '';
                const iconHtml = '<span class="branch-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18"><use href="#icon-building-2"/></svg></span>';
                return '<div class="branch-card" data-id="' + b.id + '" data-name="' + name + '" data-city="' + city + '" data-country="' + country + '"><div class="branch-card-header"><div class="branch-card-title">' + iconHtml + '<span class="branch-card-name">' + escapeHtml(b.name) + '</span></div><div class="branch-card-actions">' + editBtn + '</div></div>' + (loc ? '<div class="branch-card-meta">' + escapeHtml(loc) + '</div>' : '') + '</div>';
            }).join('');
        }


        async function addBranch() {
            const id = window._editingBranchId;
            const name = document.getElementById('branchName').value.trim();
            if (!name) { toast(t('branch_name_required'), true); return; }
            const city = document.getElementById('branchCity').value.trim();
            const country = document.getElementById('branchCountry').value.trim();
            let res;
            if (id) {
                res = await apiFetch('/api/branches/' + id, { method: 'PUT', body: JSON.stringify({ name: name, city: city || null, country: country || null }) });
                window._editingBranchId = null;
            } else {
                res = await apiFetch('/api/branches', { method: 'POST', body: JSON.stringify({ name: name, city: city || null, country: country || null }) });
            }
            if (res.needLogin) return;
            if (res.ok) {
                document.getElementById('branchName').value = '';
                document.getElementById('branchCity').value = '';
                document.getElementById('branchCountry').value = '';
                const btnSave = document.getElementById('btnBranchSave');
                const btnCancel = document.getElementById('btnBranchCancel');
                if (btnSave) btnSave.textContent = t('add_branch');
                if (btnCancel) btnCancel.style.display = 'none';
                toast(id ? t('toast_branch_updated') : t('toast_branch_added'));
                loadBranches();
            } else { toast((res.data && res.data.error) || t('err_generic'), true); }
        }

        function editBranch(id, name, city, country) {
            document.getElementById('branchName').value = (name || '').replace(/&quot;/g, '"').replace(/&lt;/g, '<');
            document.getElementById('branchCity').value = (city || '').replace(/&quot;/g, '"').replace(/&lt;/g, '<');
            document.getElementById('branchCountry').value = (country || '').replace(/&quot;/g, '"').replace(/&lt;/g, '<');
            window._editingBranchId = id;
            const btnSave = document.getElementById('btnBranchSave');
            const btnCancel = document.getElementById('btnBranchCancel');
            if (btnSave) btnSave.textContent = t('edit');
            if (btnCancel) btnCancel.style.display = 'inline-flex';
            toast(t('edit_branch_hint'), false);
        }

        function cancelBranchEdit() {
            window._editingBranchId = null;
            document.getElementById('branchName').value = '';
            document.getElementById('branchCity').value = '';
            document.getElementById('branchCountry').value = '';
            const btnSave = document.getElementById('btnBranchSave');
            const btnCancel = document.getElementById('btnBranchCancel');
            if (btnSave) btnSave.textContent = t('add_branch');
            if (btnCancel) btnCancel.style.display = 'none';
        }

        async function loadSupervisionFiltersInit() {
            await loadBranchesForSelect(['supBranch', 'supActBranch']);
            const deptRes = await apiFetch('/api/departments?all=1');
            if (deptRes.ok && deptRes.data && deptRes.data.data) {
                const sel = document.getElementById('supDept');
                if (sel) sel.innerHTML = '<option value="">' + t('all_departments') + '</option>' + deptRes.data.data.map(function(d){ return '<option value="' + d.id + '">' + escapeHtml(d.name || '') + '</option>'; }).join('');
            }
            const userRes = await apiFetch('/api/users');
            if (userRes.ok && userRes.data && userRes.data.data) {
                const anyOpt = '<option value="">' + t('any_assignee') + '</option>' + userRes.data.data.map(function(u){ return '<option value="' + u.id + '">' + escapeHtml(u.username || u.name || u.email || '') + '</option>'; }).join('');
                const allOpt = '<option value="">' + t('all_users') + '</option>' + userRes.data.data.map(function(u){ return '<option value="' + u.id + '">' + escapeHtml(u.username || u.name || u.email || '') + '</option>'; }).join('');
                const u1 = document.getElementById('supUser'); if (u1) u1.innerHTML = anyOpt;
                const u2 = document.getElementById('supActUser'); if (u2) u2.innerHTML = allOpt;
                const u3 = document.getElementById('supIntChatUser'); if (u3) u3.innerHTML = allOpt;
            }
        }

        async function loadSupervisionPerformance() {
            const el = document.getElementById('supPerformanceContent');
            if (!el) return;
            el.innerHTML = '<div class="loading-skeleton loading-row"></div><div class="loading-skeleton loading-row"></div>';
            el.className = 'empty';
            const res = await apiFetch('/api/supervision/performance');
            if (res.needLogin) return;
            if (!res.ok) { el.innerHTML = t('err_generic') + ': ' + escapeHtml(res.data && res.data.error ? res.data.error : ''); return; }
            const d = res.data;
            const summary = d.summary || {};
            let html = '<div class="sup-stat-cards stat-cards">';
            html += '<div class="stat-card"><div class="val">' + (summary.conversationCount || 0) + '</div><div class="label">' + t('total_conversations') + '</div></div>';
            html += '<div class="stat-card"><div class="val">' + (summary.messageCount || 0) + '</div><div class="label">' + t('outgoing_messages') + '</div></div>';
            html += '<div class="stat-card stat-card-accent"><div class="val">' + (summary.openCount || 0) + '</div><div class="label">' + (LANG === 'fa' ? 'باز' : 'Open') + '</div></div>';
            html += '<div class="stat-card"><div class="val">' + (summary.pendingCount || 0) + '</div><div class="label">' + (LANG === 'fa' ? 'در انتظار' : 'Pending') + '</div></div>';
            html += '<div class="stat-card"><div class="val">' + (summary.unassignedCount || 0) + '</div><div class="label">' + (LANG === 'fa' ? 'بدون تخصیص' : 'Unassigned') + '</div></div>';
            html += '<div class="stat-card"><div class="val">' + (summary.todayMessageCount || 0) + '</div><div class="label">' + (LANG === 'fa' ? 'پیام امروز' : 'Today') + '</div></div>';
            if (summary.avgResponseTimeMinutes != null) html += '<div class="stat-card"><div class="val">' + summary.avgResponseTimeMinutes + '</div><div class="label">' + (t('avg_response_time') || (LANG === 'fa' ? 'میانگین زمان پاسخ (دقیقه)' : 'Avg response (min)')) + '</div></div>';
            if (summary.avgRating != null) html += '<div class="stat-card"><div class="val">' + summary.avgRating + ' ★</div><div class="label">' + (t('avg_rating') || (LANG === 'fa' ? 'میانگین رضایت' : 'Avg rating')) + '</div></div>';
            if (summary.ratedConversationsCount != null && summary.ratedConversationsCount > 0) html += '<div class="stat-card"><div class="val">' + summary.ratedConversationsCount + '</div><div class="label">' + (t('rated_conversations') || (LANG === 'fa' ? 'مکالمات رتبه‌دار' : 'Rated')) + '</div></div>';
            html += '</div>';
            if (d.branches && d.branches.length) {
                html += '<h3 class="sup-section-title">' + t('sup_by_branch') + '</h3><div class="sup-branch-cards">';
                d.branches.forEach(function(b) {
                    const extra = (b.avgResponseTimeMinutes != null) ? '<div class="sup-branch-extra">' + (LANG === 'fa' ? 'زمان پاسخ: ' : 'Response: ') + b.avgResponseTimeMinutes + ' ' + (LANG === 'fa' ? 'دقیقه' : 'min') + '</div>' : '';
                    html += '<div class="sup-branch-card"><div class="sup-branch-name">' + escapeHtml(b.name) + '</div><div class="sup-branch-meta">' + escapeHtml((b.city || '') + (b.city && b.country ? ' \u00B7 ' : '') + (b.country || '')) + '</div><div class="sup-branch-count">' + (b.conversationCount || 0) + '</div>' + extra + '</div>';
                });
                html += '</div>';
            }
            if (d.users && d.users.length) {
                html += '<h3 class="sup-section-title">' + t('sup_by_user') + '</h3><div class="sup-user-cards">';
                d.users.forEach(function(u) { html += '<div class="sup-user-card" data-user-id="' + escapeHtml(u.id) + '" role="button" tabindex="0" title="' + (LANG === 'fa' ? 'جزئیات فعالیت' : 'Activity detail') + '"><div class="sup-user-name">' + escapeHtml(u.name || u.email || '') + '</div><div class="sup-user-meta">' + (u.branch && u.branch.name ? escapeHtml(u.branch.name) : '\u2014') + '</div><div class="sup-user-count">' + (u.outgoingMessageCount || 0) + '</div>' + (function() { const extras = []; if (u.avgResponseTimeMinutes != null) extras.push((LANG === 'fa' ? 'زمان پاسخ: ' : 'Response: ') + u.avgResponseTimeMinutes + ' ' + (LANG === 'fa' ? 'دقیقه' : 'min')); if (u.avgRating != null) extras.push((LANG === 'fa' ? 'رضایت: ' : 'Rating: ') + u.avgRating + ' ★'); return extras.length ? '<div class="sup-user-extra">' + extras.join(' · ') + '</div>' : ''; })() + '</div>'; });
                html += '</div>';
            }
            el.className = '';
            el.innerHTML = html || '<div class="empty">' + t('no_data') + '</div>';
        }

        async function loadSupervisionConversations() {
            const list = document.getElementById('supConvList');
            if (!list) return;
            list.innerHTML = '<div class="loading-skeleton loading-row"></div>';
            const branchId = document.getElementById('supBranch') && document.getElementById('supBranch').value ? document.getElementById('supBranch').value : '';
            const deptId = document.getElementById('supDept') && document.getElementById('supDept').value ? document.getElementById('supDept').value : '';
            const userId = document.getElementById('supUser') && document.getElementById('supUser').value ? document.getElementById('supUser').value : '';
            const status = document.getElementById('supStatus') && document.getElementById('supStatus').value ? document.getElementById('supStatus').value : '';
            const unassigned = document.getElementById('supUnassigned') && document.getElementById('supUnassigned').checked;
            let q = '?limit=50';
            if (branchId) q += '&branchId=' + encodeURIComponent(branchId);
            if (deptId) q += '&departmentId=' + encodeURIComponent(deptId);
            if (userId) q += '&userId=' + encodeURIComponent(userId);
            if (status) q += '&status=' + encodeURIComponent(status);
            if (unassigned) q += '&unassigned=1';
            const res = await apiFetch('/api/supervision/conversations' + q);
            if (res.needLogin) return;
            if (!res.ok) { list.innerHTML = '<div class="empty">' + t('err_generic') + ': ' + escapeHtml(res.data && res.data.error ? res.data.error : '') + '</div>'; return; }
            const data = res.data.data || [];
            const total = res.data.total || data.length;
            if (data.length === 0) { list.innerHTML = '<div class="empty">' + t('empty_conv') + '</div>'; return; }
            const dash = '\u2014';
            list.innerHTML = '<div class="sup-conv-count">' + total + ' ' + (LANG === 'fa' ? 'مکالمه' : 'conversations') + '</div><table class="sup-table sup-responsive-table sup-conv-table"><thead><tr><th>' + t('th_customer') + '</th><th>' + t('th_branch') + '</th><th>' + t('th_dept') + '</th><th>' + t('th_assignee') + '</th><th>' + t('th_status') + '</th><th>' + (LANG === 'fa' ? 'آخرین پیام' : 'Last') + '</th></tr></thead><tbody>' + data.map(function(c) {
                const cust = c.customer || {};
                const branch = c.branch ? c.branch.name : '\u2014';
                const dept = c.department ? c.department.name : '\u2014';
                const assignee = userDisplay(c.assignee) || '\u2014';
                const cl = [t('th_customer'),t('th_branch'),t('th_dept'),t('th_assignee'),t('th_status'),(LANG === 'fa' ? 'آخرین پیام' : 'Last')]; const lm = c.lastMessageAt ? fmtTZ(c.lastMessageAt, 'datetime') : dash; return '<tr><td data-label="'+cl[0]+'">' + escapeHtml((typeof customerUiName === 'function' ? customerUiName(cust) : (cust.name || '')) || '\u2014') + '</td><td data-label="'+cl[1]+'">' + escapeHtml(branch) + '</td><td data-label="'+cl[2]+'">' + escapeHtml(dept) + '</td><td data-label="'+cl[3]+'">' + escapeHtml(assignee) + '</td><td data-label="'+cl[4]+'">' + (c.status || '\u2014') + '</td><td data-label="'+cl[5]+'">' + lm + '</td></tr>';
            }).join('') + '</tbody></table>';
        }

        let staffActivityOnlineData = [];
        let staffActivityLoginsData = [];
        let staffActivityUserIndex = [];
        let staffActivityStatusFilter = 'all';
        let staffActivityCurrentTab = 'online';
        let staffActivityRosterData = [];
        let staffActivityEventsData = [];
        let staffRosterFilterMode = 'active';

        function switchStaffActivityTab(tab) {
            staffActivityCurrentTab = tab || 'online';
            document.querySelectorAll('.staff-activity-tab').forEach(function(btn) {
                const on = btn.getAttribute('data-staff-tab') === staffActivityCurrentTab;
                btn.classList.toggle('active', on);
                btn.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            document.querySelectorAll('.staff-stat-card-btn').forEach(function(btn) {
                btn.classList.toggle('is-selected', btn.getAttribute('data-staff-tab') === staffActivityCurrentTab);
            });
            document.querySelectorAll('.staff-activity-panel').forEach(function(panel) {
                const on = panel.getAttribute('data-staff-panel') === staffActivityCurrentTab;
                panel.classList.toggle('active', on);
                panel.hidden = !on;
            });
        }
        window.switchStaffActivityTab = switchStaffActivityTab;

        function staffActivityHaystack(obj) {
            if (!obj) return '';
            return [obj.name, obj.username, obj.email, obj.firstName, obj.lastName, userDisplay(obj)].filter(Boolean).join(' ').toLowerCase();
        }

        function staffHasValue(v) {
            return !!(v && String(v).trim() && v !== '\u2014');
        }
        function staffEmptyOrText(v) {
            if (staffHasValue(v)) return escapeHtml(String(v));
            return '<span class="staff-cell-empty">' + escapeHtml(t('staff_not_recorded') || tt('ثبت نشده', 'Not recorded', 'Kayıt yok')) + '</span>';
        }
        function staffAvatarLetter(u) {
            var name = (typeof userDisplay === 'function' ? userDisplay(u) : '') || (u && (u.name || u.email)) || '';
            var ch = String(name).trim().charAt(0);
            return ch || '?';
        }
        function staffEmptyState(message) {
            return '<div class="staff-empty"><span class="staff-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><use href="#icon-sa-presence"/></svg></span><p>' + escapeHtml(message) + '</p></div>';
        }

        function buildStaffOnlineRow(u, opts) {
            opts = opts || {};
            const statusClass = (u.status || 'offline').toLowerCase();
            const statusLabel = { online: t('status_online'), away: t('status_away'), busy: t('status_busy'), offline: t('status_offline') }[statusClass] || u.status;
            const lastLogin = u.lastLoginAt ? fmtTZ(u.lastLoginAt, 'datetime') : '';
            const branchName = (u.branch && u.branch.name) ? u.branch.name : '';
            const deptName = (u.department && u.department.name) ? u.department.name : '';
            const lbl = [t('label_name'), t('th_email'), t('th_branch'), t('th_dept'), t('th_status'), t('th_last_login'), t('th_ip'), t('th_country')];
            var html = '<tr class="staff-row" data-user-id="' + escapeHtml(u.id || '') + '" data-status="' + escapeHtml(statusClass) + '" style="cursor:pointer">' +
                '<td data-label="' + lbl[0] + '"><span class="staff-row-name"><span class="staff-avatar" aria-hidden="true">' + escapeHtml(staffAvatarLetter(u)) + '</span><span class="status-dot ' + statusClass + '"></span>' + escapeHtml(userDisplay(u)) + '</span></td>' +
                '<td data-label="' + lbl[1] + '">' + staffEmptyOrText(u.email) + '</td>' +
                '<td data-label="' + lbl[2] + '">' + staffEmptyOrText(branchName) + '</td>' +
                '<td data-label="' + lbl[3] + '">' + staffEmptyOrText(deptName) + '</td>' +
                '<td data-label="' + lbl[4] + '"><span class="staff-status-badge ' + statusClass + '">' + escapeHtml(statusLabel) + '</span></td>' +
                '<td data-label="' + lbl[5] + '">' + (lastLogin ? escapeHtml(lastLogin) : staffEmptyOrText('')) + '</td>';
            if (opts.showNet) {
                html += '<td data-label="' + lbl[6] + '" dir="ltr">' + staffEmptyOrText(u.lastLoginIp) + '</td>' +
                    '<td data-label="' + lbl[7] + '">' + staffEmptyOrText(u.lastLoginCountry) + '</td>';
            }
            return html + '</tr>';
        }

        function renderOnlineStaffList() {
            const onlineList = document.getElementById('onlineStaffList');
            const countEl = document.getElementById('onlineCount');
            if (!onlineList) return;
            const q = (document.getElementById('staffOnlineFilter') && document.getElementById('staffOnlineFilter').value || '').trim().toLowerCase();
            let users = staffActivityOnlineData.slice();
            if (staffActivityStatusFilter && staffActivityStatusFilter !== 'all') {
                users = users.filter(function(u) { return (u.status || '').toLowerCase() === staffActivityStatusFilter; });
            }
            if (q) {
                users = users.filter(function(u) { return staffActivityHaystack(u).indexOf(q) >= 0; });
            }
            if (countEl) countEl.textContent = staffActivityOnlineData.length;
            if (users.length === 0) {
                onlineList.classList.add('empty');
                onlineList.innerHTML = staffEmptyState(staffActivityOnlineData.length ? (t('staff_no_match') || 'موردی یافت نشد') : t('no_staff_online'));
                return;
            }
            onlineList.classList.remove('empty');
            const showNet = users.some(function(u) { return staffHasValue(u.lastLoginIp) || staffHasValue(u.lastLoginCountry); });
            const hdr = [t('label_name'), t('th_email'), t('th_branch'), t('th_dept'), t('th_status'), t('th_last_login')];
            if (showNet) { hdr.push(t('th_ip'), t('th_country')); }
            onlineList.innerHTML = '<table class="sup-table staff-table"><thead><tr>' + hdr.map(function(h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + users.map(function(u) { return buildStaffOnlineRow(u, { showNet: showNet }); }).join('') + '</tbody></table>';
        }

        function buildStaffLoginRow(r, opts) {
            opts = opts || {};
            const user = r.user || {};
            const branch = r.branch ? r.branch.name : '';
            const time = r.createdAt ? fmtTZ(r.createdAt, 'datetime') : '';
            const uid = r.userId || (user && user.id) || '';
            const rowAttrs = uid ? ' class="staff-row" data-user-id="' + escapeHtml(uid) + '" style="cursor:pointer"' : '';
            const ll = [t('th_user'), t('th_email'), t('th_branch'), t('th_login_time'), t('staff_device'), t('th_ip'), t('th_country'), t('th_summary')];
            var html = '<tr' + rowAttrs + '><td data-label="' + ll[0] + '"><span class="staff-row-name"><span class="staff-avatar" aria-hidden="true">' + escapeHtml(staffAvatarLetter(user)) + '</span>' + escapeHtml(userDisplay(user)) + '</span></td><td data-label="' + ll[1] + '">' + staffEmptyOrText(user.email) + '</td><td data-label="' + ll[2] + '">' + staffEmptyOrText(branch) + '</td><td data-label="' + ll[3] + '">' + (time ? escapeHtml(time) : staffEmptyOrText('')) + '</td><td data-label="' + ll[4] + '">' + staffEmptyOrText(staffDeviceLabel(r.deviceKey, r.deviceLabel)) + '</td>';
            if (opts.showNet) {
                html += '<td data-label="' + ll[4] + '" dir="ltr">' + staffEmptyOrText(r.ip) + '</td><td data-label="' + ll[5] + '">' + staffEmptyOrText(r.country) + '</td>';
            }
            html += '<td data-label="' + ll[6] + '">' + staffEmptyOrText(r.summary) + '</td></tr>';
            return html;
        }

        function renderLoginsList() {
            const loginsList = document.getElementById('loginsList');
            if (!loginsList) return;
            const q = (document.getElementById('staffLoginsFilter') && document.getElementById('staffLoginsFilter').value || '').trim().toLowerCase();
            let rows = staffActivityLoginsData.slice();
            if (q) {
                rows = rows.filter(function(r) {
                    const user = r.user || {};
                    const hay = staffActivityHaystack(user) + ' ' + (r.summary || '') + ' ' + (r.ip || '') + ' ' + (r.country || '');
                    return hay.toLowerCase().indexOf(q) >= 0;
                });
            }
            if (rows.length === 0) {
                loginsList.classList.add('empty');
                loginsList.innerHTML = staffEmptyState(staffActivityLoginsData.length ? (t('staff_no_match') || 'موردی یافت نشد') : t('empty_no_logins'));
                return;
            }
            loginsList.classList.remove('empty');
            const showNet = rows.some(function(r) { return staffHasValue(r.ip) || staffHasValue(r.country); });
            const hdr = [t('th_user'), t('th_email'), t('th_branch'), t('th_login_time'), t('staff_device')];
            if (showNet) { hdr.push(t('th_ip'), t('th_country')); }
            hdr.push(t('th_summary'));
            loginsList.innerHTML = '<table class="sup-table staff-table"><thead><tr>' + hdr.map(function(h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.map(function(r) { return buildStaffLoginRow(r, { showNet: showNet }); }).join('') + '</tbody></table>';
        }

        function renderStaffActivityQuickFind(q) {
            const box = document.getElementById('staffActivitySearchResults');
            const clearBtn = document.getElementById('staffActivitySearchClear');
            if (!box) return;
            const term = (q || '').trim().toLowerCase();
            if (clearBtn) clearBtn.hidden = !term;
            if (!term || term.length < 2) { box.hidden = true; box.innerHTML = ''; return; }
            const matches = staffActivityUserIndex.filter(function(u) {
                return staffActivityHaystack(u).indexOf(term) >= 0;
            }).slice(0, 8);
            if (!matches.length) {
                box.innerHTML = '<div class="staff-search-empty">' + escapeHtml(t('staff_no_match') || 'موردی یافت نشد') + '</div>';
                box.hidden = false;
                return;
            }
            box.innerHTML = matches.map(function(u) {
                const st = (u.status || 'offline').toLowerCase();
                return '<button type="button" class="staff-search-result-item" data-user-id="' + escapeHtml(u.id || '') + '">' +
                    '<span class="status-dot ' + st + '"></span>' +
                    '<span class="staff-search-result-name">' + escapeHtml(userDisplay(u)) + '</span>' +
                    '<span class="staff-search-result-meta">' + escapeHtml(u.email || u.username || '') + '</span></button>';
            }).join('');
            box.hidden = false;
            box.querySelectorAll('.staff-search-result-item').forEach(function(btn) {
                btn.addEventListener('click', function() {
                    const uid = btn.getAttribute('data-user-id');
                    if (uid) openStaffDetailModal(uid);
                    box.hidden = true;
                    const inp = document.getElementById('staffActivityUserSearch');
                    if (inp) inp.value = '';
                    if (clearBtn) clearBtn.hidden = true;
                });
            });
        }

        async function loadStaffActivityUserIndex() {
            const res = await apiFetch('/api/supervision/staff-index');
            if (res.ok && res.data && res.data.data) {
                staffActivityUserIndex = res.data.data.filter(function(u) { return u.isActive !== false; });
                return;
            }
            if (typeof can === 'function' && can('users')) {
                const fallback = await apiFetch('/api/users');
                if (fallback.ok && fallback.data && fallback.data.data) {
                    staffActivityUserIndex = fallback.data.data.filter(function(u) { return u.isActive !== false; });
                }
            }
        }

        function applyAttendanceDatePreset(preset) {
            const fromInp = document.getElementById('attendanceFrom');
            const toInp = document.getElementById('attendanceTo');
            if (!fromInp || !toInp) return;
            const today = new Date();
            const toStr = fmtTZ(today, 'date');
            let fromDate = new Date(today);
            if (preset === 'today') {
                fromDate = today;
            } else if (preset === 'week') {
                const day = today.getDay();
                const diff = day === 0 ? 6 : day - 1;
                fromDate.setDate(today.getDate() - diff);
            } else if (preset === 'month') {
                fromDate = new Date(today.getFullYear(), today.getMonth(), 1);
            }
            fromInp.value = fmtTZ(fromDate, 'date');
            toInp.value = toStr;
            loadAttendanceReport();
        }

        function exportStaffLoginsCsv() {
            if (!staffActivityLoginsData.length) return;
            const header = [t('th_user'), t('th_email'), t('th_branch'), t('th_login_time'), t('th_ip'), t('th_country'), t('th_summary')].join(',');
            const lines = staffActivityLoginsData.map(function(r) {
                const user = r.user || {};
                const cols = [
                    userDisplay(user),
                    user.email || '',
                    (r.branch && r.branch.name) || '',
                    r.createdAt ? fmtTZ(r.createdAt, 'datetime') : '',
                    r.ip || '',
                    r.country || '',
                    r.summary || ''
                ].map(function(c) { return '"' + String(c).replace(/"/g, '""') + '"'; });
                return cols.join(',');
            });
            const blob = new Blob(['\uFEFF' + header + '\n' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'staff-logins.csv';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }
        window.exportStaffLoginsCsv = exportStaffLoginsCsv;

        function staffDeviceLabel(key, fallback) {
            var map = {
                mobile: t('staff_device_mobile'),
                tablet: t('staff_device_tablet'),
                desktop: t('staff_device_desktop'),
                app: t('staff_device_app'),
                other: t('staff_device_other')
            };
            if (key && map[key]) return map[key];
            return fallback || '';
        }
        function staffRoleLabel(role) {
            var key = 'role_' + (role || '');
            var label = t(key);
            return label && label !== key ? label : (role || '');
        }
        function staffFlag(on, yesKey, noKey) {
            return '<span class="staff-flag ' + (on ? 'on' : 'off') + '">' + escapeHtml(on ? t(yesKey) : t(noKey)) + '</span>';
        }
        function renderStaffRoster() {
            var list = document.getElementById('staffRosterList');
            var countEl = document.getElementById('staffAccountCount');
            if (!list) return;
            var activeCount = staffActivityRosterData.filter(function(u) { return u.isActive !== false; }).length;
            if (countEl) countEl.textContent = activeCount;
            var q = (document.getElementById('staffRosterFilter') && document.getElementById('staffRosterFilter').value || '').trim().toLowerCase();
            var rows = staffActivityRosterData.filter(function(u) {
                if (staffRosterFilterMode === 'active' && u.isActive === false) return false;
                if (staffRosterFilterMode === 'no-totp' && u.totpEnabled) return false;
                if (staffRosterFilterMode === 'no-telegram' && u.telegramLinked) return false;
                if (q && staffActivityHaystack(u).indexOf(q) < 0) return false;
                return true;
            });
            if (!rows.length) {
                list.classList.add('empty');
                list.innerHTML = staffEmptyState(staffActivityRosterData.length ? (t('staff_no_match') || 'موردی یافت نشد') : (t('no_data') || 'داده‌ای نیست'));
                return;
            }
            list.classList.remove('empty');
            var hdr = [t('label_name'), t('staff_col_role'), t('th_status'), t('staff_totp'), t('staff_telegram'), t('staff_logged_today'), t('staff_device'), t('th_last_login'),
                staffReminderLabel('اطلاعات ضروری پروفایل', 'Essential profile', 'Temel profil'), staffReminderLabel('یادآوری سیستمی', 'System reminder', 'Sistem hatırlatması')];
            var body = rows.map(function(u) {
                var statusClass = u.live ? (u.status || 'online') : 'offline';
                var statusLabel = { online: t('status_online'), away: t('status_away'), busy: t('status_busy'), offline: t('status_offline') }[statusClass] || statusClass;
                var lastLogin = u.lastLoginAt ? fmtTZ(u.lastLoginAt, 'datetime') : '';
                return '<tr class="staff-row" data-user-id="' + escapeHtml(u.id || '') + '" style="cursor:pointer">' +
                    '<td data-label="' + hdr[0] + '"><span class="staff-row-name"><span class="staff-avatar" aria-hidden="true">' + escapeHtml(staffAvatarLetter(u)) + '</span><span class="status-dot ' + statusClass + '"></span>' + escapeHtml(userDisplay(u)) + '</span></td>' +
                    '<td data-label="' + hdr[1] + '">' + escapeHtml(staffRoleLabel(u.role)) + '</td>' +
                    '<td data-label="' + hdr[2] + '"><span class="staff-status-badge ' + statusClass + '">' + escapeHtml(u.isActive === false ? t('staff_account_inactive') : statusLabel) + '</span></td>' +
                    '<td data-label="' + hdr[3] + '">' + staffFlag(!!u.totpEnabled, 'staff_flag_on', 'staff_flag_off') + '</td>' +
                    '<td data-label="' + hdr[4] + '">' + staffFlag(!!u.telegramLinked, 'staff_flag_linked', 'staff_flag_missing') + '</td>' +
                    '<td data-label="' + hdr[5] + '">' + staffFlag(!!u.loggedInToday, 'staff_flag_yes', 'staff_flag_no') + '</td>' +
                    '<td data-label="' + hdr[6] + '">' + staffEmptyOrText(staffDeviceLabel(u.deviceKey, u.deviceLabel)) + '</td>' +
                    '<td data-label="' + hdr[7] + '">' + (lastLogin ? escapeHtml(lastLogin) : staffEmptyOrText('')) + '</td>' +
                    '<td data-label="' + hdr[8] + '">' + staffFlag(!!u.onboarding?.profileComplete, 'staff_flag_yes', 'staff_flag_missing') + '</td>' +
                    '<td data-label="' + hdr[9] + '">' + (u.canRemindSystem ? '<button type="button" class="btn-secondary btn-sm" data-staff-reminder="' + escapeHtml(u.id) + '">' + escapeHtml(staffReminderLabel('یادآوری / راه‌اندازی', 'Remind / set up', 'Hatırlat / kurulum')) + '</button>' : '—') + '</td></tr>';
            }).join('');
            list.innerHTML = '<table class="sup-table staff-table"><thead><tr>' + hdr.map(function(h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + body + '</tbody></table>';
            list.querySelectorAll('[data-staff-reminder]').forEach(button => { button.onclick = event => {
                event.stopPropagation(); openStaffManualReminder(button.getAttribute('data-staff-reminder'));
            }; });
        }
        function staffReminderLabel(fa, en, tr) { return LANG === 'en' ? en : LANG === 'tr' ? tr : fa; }
        async function openStaffManualReminder(userId) {
            const l = staffReminderLabel;
            const user = staffActivityRosterData.find(u => u.id === userId);
            if (!user?.canRemindSystem) return;
            const d = document.createElement('dialog'); d.className = 'wa-message-dialog staff-reminder-dialog';
            const heading = document.createElement('h3'); heading.textContent = l('یادآوری دستی از طرف سیستم', 'Manual system reminder', 'Manuel sistem hatırlatması');
            d.setAttribute('aria-label', heading.textContent);
            const name = document.createElement('p'); name.textContent = user.name || user.username;
            const label = document.createElement('label'); label.textContent = l('نوع پیام', 'Message type', 'Mesaj türü');
            const select = document.createElement('select'); select.setAttribute('aria-label', label.textContent);
            [['attendance', l('یادآوری ورود در ساعت کاری خود همکار', 'Login reminder during the employee’s working hours', 'Çalışanın mesai saatinde giriş hatırlatması')],
                ['setup', l('تکمیل پروفایل، امنیت و اتصال تلگرام', 'Complete profile, security and Telegram setup', 'Profil, güvenlik ve Telegram kurulumu')]].forEach(([value, text]) => {
                const option = document.createElement('option'); option.value = value; option.textContent = text; select.appendChild(option);
            });
            select.value = user.onboarding?.ready ? 'attendance' : 'setup'; label.appendChild(select);
            const message = document.createElement('p'); message.className = 'staff-reminder-preview';
            const channels = document.createElement('p'); const status = document.createElement('p'); status.setAttribute('role', 'status');
            const actions = document.createElement('div'); actions.className = 'wa-message-dialog-actions';
            const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'btn-secondary wa-message-cancel'; cancel.textContent = l('بستن', 'Close', 'Kapat'); cancel.onclick = () => d.close();
            const send = document.createElement('button'); send.type = 'button'; send.className = 'btn-primary'; send.textContent = l('ارسال سیستمی به این همکار', 'Send system reminder to this colleague', 'Bu çalışana sistem hatırlatması gönder');
            const check = document.createElement('button'); check.type = 'button'; check.className = 'btn-secondary'; check.textContent = l('فقط بررسی نتیجه', 'Check result only', 'Yalnızca sonucu kontrol et'); check.hidden = true;
            actions.append(cancel, check, send); d.append(heading, name, label, message, channels, status, actions); document.body.appendChild(d);
            d.addEventListener('close', () => d.remove(), { once: true }); d.showModal();
            const requestId = crypto.randomUUID(); let resultId = requestId, submitted = false, previewVersion = 0;
            const base = '/api/supervision/attendance-monitor/manual';
            async function api(path, options) {
                const r = await apiFetch(base + path, options);
                if (!r.ok) throw new Error(r.data?.error || t('loading_err'));
                return r.data;
            }
            const states = { queued: l('شروع نشده', 'Not started', 'Başlatılmadı'), started: l('شروع شده؛ نتیجه نامشخص', 'Started; outcome unknown', 'Başlatıldı; sonuç belirsiz'),
                accepted: l('پذیرفته‌شده در سرویس', 'Provider accepted', 'Sağlayıcı kabul etti'), unknown: l('نامشخص؛ ارسال تکرار نمی‌شود', 'Unknown; no resend', 'Belirsiz; tekrar gönderilmez'),
                unavailable: l('کانال آماده نیست', 'Channel unavailable', 'Kanal kullanılamıyor'), failed: l('ناموفق', 'Failed', 'Başarısız'), skipped_online: l('همکار آنلاین شد؛ ارسال نشد', 'Employee online; skipped', 'Çalışan çevrimiçi; atlandı') };
            function renderResult(r) {
                resultId = r.id; check.hidden = false;
                status.textContent = l('نتیجه درخواست ثبت‌شده', 'Recorded request result', 'Kayıtlı istek sonucu') + (r.createdAt ? ' · ' + new Date(r.createdAt).toLocaleString() : '') + '\n'
                    + ['whatsapp', 'telegram'].map(c => (c === 'whatsapp' ? l('واتساپ', 'WhatsApp', 'WhatsApp') : l('تلگرام', 'Telegram', 'Telegram')) + ': ' + (states[r.deliveries?.[c]] || r.deliveries?.[c] || '—')).join('\n');
            }
            async function loadPreview() {
                const version = ++previewVersion; send.disabled = true;
                check.hidden = true; resultId = requestId;
                try {
                    const p = await api('/preview/' + encodeURIComponent(userId) + '?kind=' + select.value);
                    if (version !== previewVersion || !d.isConnected) return;
                    message.textContent = p.message;
                    const ready = l('آماده بررسی ارسال', 'Ready for sending check', 'Gönderim kontrolüne hazır'), missing = l('نیازمند اتصال یا تکمیل اطلاعات', 'Link or profile details missing', 'Bağlantı veya profil eksik');
                    channels.textContent = l('واتساپ', 'WhatsApp', 'WhatsApp') + ': ' + (p.channels.whatsapp ? ready : missing) + '\n' + l('تلگرام', 'Telegram', 'Telegram') + ': ' + (p.channels.telegram ? ready : missing);
                    status.textContent = l('فقط با تأیید شما ارسال می‌شود؛ غیبت ثبت نمی‌شود. روزانه یک بار برای هر نوع پیام؛ تلگرام باید قبلاً توسط خود همکار متصل شده باشد.', 'Only sent with your confirmation; no absence is recorded. Once per UTC day for each message type; the employee must link Telegram first.', 'Yalnızca onayınızla gönderilir; devamsızlık kaydedilmez. Her mesaj türü UTC gününde bir kez gönderilir; çalışan önce Telegram bağlantısını kurmalıdır.');
                    send.disabled = submitted || (!p.channels.whatsapp && !p.channels.telegram) || (p.kind === 'attendance' && p.online);
                    if (p.kind === 'attendance' && p.online) status.textContent = l('این همکار اکنون آنلاین است.', 'This colleague is online now.', 'Bu çalışan şu anda çevrimiçi.');
                    if (p.recent) { renderResult(p.recent); send.disabled = true; }
                } catch (e) { if (version === previewVersion) status.textContent = e.message; }
            }
            select.onchange = loadPreview;
            check.onclick = async () => { check.disabled = true; try { renderResult(await api('/operations/' + resultId)); } catch (e) { status.textContent = e.message; } finally { check.disabled = false; } };
            send.onclick = async () => {
                if (submitted) return; submitted = true; send.disabled = true; select.disabled = true;
                try { renderResult(await api('', { method: 'POST', body: JSON.stringify({ requestId, userId, kind: select.value }) })); }
                catch (e) { status.textContent = e.message + ' ' + l('ارسال را تکرار نکنید؛ فقط نتیجه را بررسی کنید.', 'Do not resend; check the result only.', 'Tekrar göndermeyin; yalnızca sonucu kontrol edin.'); check.hidden = false; }
            };
            await loadPreview();
        }
        function renderStaffEvents() {
            var list = document.getElementById('staffEventsList');
            if (!list) return;
            if (!staffActivityEventsData.length) {
                list.classList.add('empty');
                list.innerHTML = staffEmptyState(t('staff_events_empty') || (LANG === 'fa' ? 'رویدادی ثبت نشده' : 'No events'));
                return;
            }
            list.classList.remove('empty');
            var hdr = [t('th_time'), t('th_user'), t('staff_event'), t('staff_device')];
            var body = staffActivityEventsData.map(function(r) {
                var user = r.user || {};
                var time = r.createdAt ? fmtTZ(r.createdAt, 'datetime') : '';
                var uid = user.id || '';
                return '<tr class="staff-row"' + (uid ? ' data-user-id="' + escapeHtml(uid) + '" style="cursor:pointer"' : '') + '>' +
                    '<td data-label="' + hdr[0] + '">' + (time ? escapeHtml(time) : staffEmptyOrText('')) + '</td>' +
                    '<td data-label="' + hdr[1] + '">' + escapeHtml(userDisplay(user) || (LANG === 'fa' ? 'نامشخص' : 'Unknown')) + '</td>' +
                    '<td data-label="' + hdr[2] + '">' + staffEmptyOrText(r.summary) + '</td>' +
                    '<td data-label="' + hdr[3] + '">' + staffEmptyOrText(staffDeviceLabel(r.deviceKey, r.deviceLabel)) + '</td></tr>';
            }).join('');
            list.innerHTML = '<table class="sup-table staff-table"><thead><tr>' + hdr.map(function(h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + body + '</tbody></table>';
        }

        function setupStaffAttendanceMonitor() {
            const box = document.getElementById('staffAttendanceMonitor');
            if (!box) return;
            box.hidden = !currentUser || !['owner', 'admin'].includes(currentUser.role);
            if (box.hidden) { document.getElementById('staffMonitorContent').replaceChildren(); delete box.dataset.ready; return; }
            if (box.dataset.ready === currentUser.id) return;
            box.dataset.ready = currentUser.id;
            document.getElementById('staffMonitorContent').replaceChildren();
            const l = (fa, en, tr) => LANG === 'en' ? en : LANG === 'tr' ? tr : fa;
            box.querySelector('summary').textContent = l('یادآوری سیستمی و بررسی عدم ورود', 'System reminders and attendance review', 'Sistem hatırlatmaları ve devam incelemesi');
            box.querySelector('p').textContent = l('پیام با نام سیستم سازمان ارسال می‌شود. عدم ورود به‌تنهایی غیبت غیرموجه نیست؛ تصمیم نهایی با مدیر است.', 'Messages use the organization system identity. Missing login alone is not an unexcused absence; a manager reviews the case.', 'Mesajlar kuruluş sistemi adına gönderilir. Giriş olmaması tek başına mazeretsiz devamsızlık değildir; yönetici inceler.');
            const load = document.getElementById('staffMonitorLoad');
            load.textContent = l('بارگذاری تنظیمات و وضعیت', 'Load settings and status', 'Ayarları ve durumu yükle');
            const content = document.getElementById('staffMonitorContent');
            const status = document.getElementById('staffMonitorStatus');
            const path = '/api/supervision/attendance-monitor';
            let version = 0, exceptions = [], staff = [], page = 1;
            const esc = value => escapeHtml(String(value)).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
            async function api(url, opts) {
                const r = await apiFetch(path + url, opts);
                if (!r.ok) throw new Error(r.data?.error || t('loading_err'));
                return r.data;
            }
            function error(e) { status.textContent = e.message || t('loading_err'); }
            function exceptionList() {
                const list = content.querySelector('[data-exceptions]');
                list.innerHTML = '';
                exceptions.forEach((e, i) => {
                    const item = document.createElement('li');
                    item.textContent = (staff.find(s => s.id === e.userId)?.name || l('همه کارکنان', 'All staff', 'Tüm çalışanlar')) + ' · ' + e.from + ' — ' + e.to + ' · ' + e.reason + ' ';
                    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'btn-secondary btn-sm';
                    remove.textContent = l('برداشتن استثنا', 'Remove exception', 'İstisnayı kaldır');
                    remove.onclick = () => { exceptions.splice(i, 1); exceptionList(); };
                    item.appendChild(remove); list.appendChild(item);
                });
            }
            async function showPreview() {
                try {
                    const r = await api('/preview');
                    const rows = r.data || [];
                    content.querySelector('[data-preview]').textContent = rows.map(s => (s.name || s.userId) + ': '
                        + (s.exempt ? l('استثنا', 'Exempt', 'İstisna') : s.present ? l('حضور ثبت‌شده', 'Presence recorded', 'Katılım kaydedildi') : l('حضور ثبت نشده', 'No presence recorded', 'Katılım kaydedilmedi'))
                        + (!s.telegramLinked ? l('؛ تلگرام متصل نیست', '; Telegram not linked', '; Telegram bağlı değil') : '')
                        + (!s.mobileConfigured ? l('؛ شماره موبایل ندارد', '; No mobile number', '; Cep numarası yok') : '')).join('\n') || l('کارمندی انتخاب نشده است.', 'No staff selected.', 'Çalışan seçilmedi.');
                } catch (e) { error(e); }
            }
            async function cases() {
                const r = await api('/cases?page=' + page + '&limit=25');
                const labels = { pending_review: l('نیازمند بررسی', 'Pending review', 'İnceleme bekliyor'), present: l('حضور ثبت‌شده', 'Presence recorded', 'Katılım kaydedildi'),
                    excused: l('موجه / استثنا', 'Excused / exempt', 'Mazeretli / istisna'), unexcused: l('غیرموجه؛ تأیید مدیر', 'Unexcused; manager confirmed', 'Mazeretsiz; yönetici onaylı'),
                    accepted: l('پذیرفته‌شده در سرویس', 'Provider accepted', 'Sağlayıcı kabul etti'), started: l('شروع شده؛ نتیجه نامشخص', 'Started; outcome unknown', 'Başlatıldı; sonuç belirsiz'),
                    unknown: l('نتیجه نامشخص؛ بدون تکرار', 'Unknown; no retry', 'Belirsiz; tekrar yok'), shared_recipient: l('گیرنده مشترک؛ ارسال دوباره جلوگیری شد', 'Shared recipient; duplicate suppressed', 'Ortak alıcı; tekrar engellendi'), unavailable: l('کانال آماده نیست', 'Channel unavailable', 'Kanal kullanılamıyor'), failed: l('ناموفق', 'Failed', 'Başarısız') };
                const target = content.querySelector('[data-cases]');
                target.innerHTML = '';
                (r.data || []).forEach(row => {
                    const item = document.createElement('article'); item.className = 'staff-monitor-case';
                    const title = document.createElement('p');
                    title.textContent = (staff.find(s => s.id === row.userId)?.name || row.userId) + ' · ' + row.date + ' · ' + (labels[row.status] || row.status) + ' · ' + row.consecutiveDays
                        + (row.reviewRequired ? l(' · نیازمند پیگیری مدیر', ' · Manager follow-up required', ' · Yönetici takibi gerekli') : '');
                    item.appendChild(title);
                    const delivery = document.createElement('p');
                    delivery.textContent = row.notices.map(n => n.channel + ': ' + (labels[n.state] || n.state)).join(' / ');
                    item.appendChild(delivery);
                    if (row.status === 'pending_review' && row.userId !== currentUser.id) {
                        ['excused', 'unexcused'].forEach(next => {
                            const b = document.createElement('button'); b.type = 'button'; b.className = 'btn-secondary'; b.textContent = labels[next];
                            b.onclick = async () => {
                                if (!window.confirm(l('مرخصی، تعطیلی، حضور و مشکلات فنی را بررسی کرده‌اید؟ تصمیم نهایی ذخیره شود؟', 'Have you checked leave, holidays, presence and technical issues? Save the final decision?', 'İzin, tatil, katılım ve teknik sorunları kontrol ettiniz mi? Son karar kaydedilsin mi?'))) return;
                                b.disabled = true;
                                try { await api('/cases/' + encodeURIComponent(row.id) + '/review', { method: 'POST', body: JSON.stringify({ status: next, reason: 'manager_review', version: row.version }) }); await cases(); }
                                catch (e) { error(e); b.disabled = false; }
                            };
                            item.appendChild(b);
                        });
                    }
                    target.appendChild(item);
                });
                content.querySelector('[data-prev]').disabled = page <= 1;
                content.querySelector('[data-next]').disabled = page * 25 >= r.total;
                content.querySelector('[data-page]').textContent = String(page);
            }
            load.onclick = async () => {
                load.disabled = true; status.textContent = t('loading');
                try {
                    const r = await api(''); staff = r.staff || []; version = r.policy?.version || 0;
                    const c = r.policy?.config || { enabled: false, deadline: '', effectiveFrom: '', timeZone: 'Europe/Istanbul', workdays: [], staffIds: [], channels: ['telegram', 'whatsapp'], reviewAfterDays: 2, exceptions: [] };
                    exceptions = c.exceptions.map(e => ({ ...e }));
                    const field = (label, input) => '<label>' + label + input + '</label>';
                    const check = (name, value, label, selected) => '<label class="staff-monitor-check"><input type="checkbox" name="' + name + '" value="' + esc(String(value)) + '"' + (selected ? ' checked' : '') + '>' + esc(label) + '</label>';
                    content.innerHTML = '<form class="staff-monitor-form">'
                        + check('enabled', '1', l('فعال‌سازی ارسال خودکار از تاریخ شروع', 'Enable scheduled sending from the start date', 'Başlangıç tarihinden itibaren otomatik gönder'), c.enabled)
                        + '<div class="staff-monitor-grid">'
                        + field(l('منطقه زمانی', 'Time zone', 'Saat dilimi'), '<input name="timeZone" required value="' + esc(c.timeZone) + '" dir="ltr" placeholder="Europe/Istanbul">')
                        + field(l('مهلت ورود', 'Login deadline', 'Giriş süresi'), '<input name="deadline" type="time" required value="' + esc(c.deadline) + '">')
                        + field(l('شروع پایش (فردا یا بعد)', 'Monitoring starts (tomorrow or later)', 'İzleme başlangıcı (yarın veya sonrası)'), '<input name="effectiveFrom" type="date" required value="' + esc(c.effectiveFrom) + '">')
                        + field(l('ارجاع به بررسی پس از چند روز کاری؟', 'Escalate for review after working days', 'Kaç iş gününden sonra inceleme?'), '<input name="reviewAfterDays" type="number" min="1" max="30" required value="' + Number(c.reviewAfterDays) + '">')
                        + '</div><fieldset><legend>' + l('روزهای کاری', 'Working days', 'İş günleri') + '</legend>'
                        + [l('یکشنبه', 'Sunday', 'Pazar'), l('دوشنبه', 'Monday', 'Pazartesi'), l('سه‌شنبه', 'Tuesday', 'Salı'), l('چهارشنبه', 'Wednesday', 'Çarşamba'), l('پنجشنبه', 'Thursday', 'Perşembe'), l('جمعه', 'Friday', 'Cuma'), l('شنبه', 'Saturday', 'Cumartesi')].map((name, i) => check('workdays', i, name, c.workdays.includes(i))).join('')
                        + '</fieldset><fieldset><legend>' + l('کارکنان مشمول؛ حساب‌های فنی را انتخاب نکنید', 'Enrolled staff; exclude technical accounts', 'Kapsamdaki çalışanlar; teknik hesapları seçmeyin') + '</legend>'
                        + staff.map(s => check('staffIds', s.id, s.name || s.id, c.staffIds.includes(s.id))).join('')
                        + '</fieldset><fieldset><legend>' + l('کانال ارسال سیستمی', 'System delivery channels', 'Sistem gönderim kanalları') + '</legend>'
                        + check('channels', 'telegram', 'Telegram', c.channels.includes('telegram')) + check('channels', 'whatsapp', 'WhatsApp', c.channels.includes('whatsapp'))
                        + '</fieldset><fieldset><legend>' + l('مرخصی، تعطیلی و استثناهای فنی', 'Leave, holidays and technical exceptions', 'İzin, tatil ve teknik istisnalar') + '</legend>'
                        + '<div class="staff-monitor-grid">' + field(l('کارمند', 'Staff member', 'Çalışan'), '<select name="exceptionUser"><option value="">' + l('همه کارکنان', 'All staff', 'Tüm çalışanlar') + '</option>' + staff.map(s => '<option value="' + esc(s.id) + '">' + esc(s.name || s.id) + '</option>').join('') + '</select>')
                        + field(l('از تاریخ', 'From', 'Başlangıç'), '<input name="exceptionFrom" type="date">') + field(l('تا تاریخ', 'To', 'Bitiş'), '<input name="exceptionTo" type="date">')
                        + field(l('دلیل', 'Reason', 'Neden'), '<select name="exceptionReason"><option value="leave">' + l('مرخصی', 'Leave', 'İzin') + '</option><option value="holiday">' + l('تعطیلی', 'Holiday', 'Tatil') + '</option><option value="technical">' + l('مشکل فنی', 'Technical issue', 'Teknik sorun') + '</option></select>')
                        + '</div><button type="button" class="btn-secondary" data-add-exception>' + l('افزودن استثنا به تنظیمات', 'Add exception to settings', 'Ayarlara istisna ekle') + '</button><ul data-exceptions></ul></fieldset>'
                        + '<button type="submit" class="btn-primary">' + l('ذخیره تنظیمات و وضعیت فعال‌سازی', 'Save settings and activation state', 'Ayarları ve etkinleştirme durumunu kaydet') + '</button></form>'
                        + '<p>' + l('پیش‌نمایش فقط تنظیمات ذخیره‌شده را بررسی می‌کند و پیامی نمی‌فرستد. نتیجه ارسال به معنی خوانده‌شدن نیست. بررسی نهایی از روز بعد انجام می‌شود.', 'Preview uses saved settings and sends nothing. Provider acceptance does not mean read. Final review is available the next day.', 'Önizleme kayıtlı ayarları kullanır ve mesaj göndermez. Sağlayıcının kabulü okunma anlamına gelmez. Son inceleme ertesi gün yapılır.') + '</p>'
                        + '<button type="button" class="btn-secondary" data-preview-button>' + l('پیش‌نمایش بدون ارسال', 'Preview without sending', 'Göndermeden önizle') + '</button><pre data-preview></pre><div data-cases></div>'
                        + '<div class="staff-monitor-pages"><button type="button" class="btn-secondary" data-prev>' + l('قبلی', 'Previous', 'Önceki') + '</button><span data-page></span><button type="button" class="btn-secondary" data-next>' + l('بعدی', 'Next', 'Sonraki') + '</button></div>';
                    exceptionList();
                    const form = content.querySelector('form');
                    form.querySelector('[data-add-exception]').onclick = () => {
                        const f = new FormData(form);
                        if (!f.get('exceptionFrom') || !f.get('exceptionTo') || f.get('exceptionFrom') > f.get('exceptionTo')) { status.textContent = l('بازه استثنا معتبر نیست.', 'Invalid exception dates.', 'İstisna tarihleri geçersiz.'); return; }
                        exceptions.push({ userId: f.get('exceptionUser') || null, from: f.get('exceptionFrom'), to: f.get('exceptionTo'), reason: f.get('exceptionReason') }); exceptionList();
                    };
                    form.onsubmit = async event => {
                        event.preventDefault(); const button = form.querySelector('[type="submit"]'); button.disabled = true;
                        const f = new FormData(form);
                        const config = { enabled: f.has('enabled'), timeZone: f.get('timeZone'), deadline: f.get('deadline'), effectiveFrom: f.get('effectiveFrom'),
                            workdays: f.getAll('workdays').map(Number), staffIds: f.getAll('staffIds'), channels: f.getAll('channels'), reviewAfterDays: Number(f.get('reviewAfterDays')), exceptions };
                        try { const saved = await api('', { method: 'PUT', body: JSON.stringify({ config, version }) }); version = saved.policy.version; status.textContent = l('ذخیره شد.', 'Saved.', 'Kaydedildi.'); await showPreview(); }
                        catch (e) { error(e); } finally { button.disabled = false; }
                    };
                    content.querySelector('[data-preview-button]').onclick = showPreview;
                    content.querySelector('[data-prev]').onclick = () => { page = Math.max(1, page - 1); cases().catch(error); };
                    content.querySelector('[data-next]').onclick = () => { page++; cases().catch(error); };
                    await cases(); status.textContent = c.enabled ? l('پایش فعال است.', 'Monitoring enabled.', 'İzleme etkin.') : l('پایش غیرفعال است؛ هیچ پیام خودکاری ارسال نمی‌شود.', 'Monitoring disabled; no automatic messages.', 'İzleme kapalı; otomatik mesaj gönderilmez.');
                } catch (e) { error(e); } finally { load.disabled = false; }
            };
        }

        async function loadStaffActivity(opts) {
            setupStaffAttendanceMonitor();
            const reminderShortcut = document.getElementById('staffManualReminderShortcut');
            if (reminderShortcut) {
                reminderShortcut.hidden = !currentUser || !(currentUser.role === 'owner' || currentUser.isMainAdmin || currentUser.isProtectedAdmin);
                reminderShortcut.textContent = staffReminderLabel('راه‌اندازی کارکنان و یادآوری دستی', 'Staff setup and manual reminders', 'Çalışan kurulumu ve manuel hatırlatmalar');
                reminderShortcut.onclick = () => switchStaffActivityTab('accounts');
            }
            const refreshAttendance = !!(opts && opts.refreshAttendance);
            const onlineList = document.getElementById('onlineStaffList');
            const loginsList = document.getElementById('loginsList');
            const loginsTodayEl = document.getElementById('loginsTodayCount');
            const loginsTotalEl = document.getElementById('loginsTotalCount');
            const updatedEl = document.getElementById('staffActivityUpdated');
            const refreshBtn = document.getElementById('staffActivityRefresh');
            if (refreshBtn) { refreshBtn.classList.add('loading'); refreshBtn.disabled = true; }
            try {
            if (onlineList) { onlineList.classList.remove('empty'); onlineList.innerHTML = '<div class="loading-skeleton loading-row"></div>'; }
            if (loginsList) { loginsList.classList.remove('empty'); loginsList.innerHTML = '<div class="loading-skeleton loading-row"></div>'; }
            if (!staffActivityUserIndex.length) loadStaffActivityUserIndex();
            const rosterList = document.getElementById('staffRosterList');
            const eventsList = document.getElementById('staffEventsList');
            if (rosterList) { rosterList.classList.remove('empty'); rosterList.innerHTML = '<div class="loading-skeleton loading-row"></div>'; }
            if (eventsList) { eventsList.classList.remove('empty'); eventsList.innerHTML = '<div class="loading-skeleton loading-row"></div>'; }
            const onlineRes = await apiFetch('/api/supervision/online');
            if (onlineRes.needLogin) return;
            if (onlineRes.ok && onlineRes.data && onlineRes.data.data) {
                staffActivityOnlineData = onlineRes.data.data;
                renderOnlineStaffList();
            } else {
                staffActivityOnlineData = [];
                const onlineErr = (onlineRes.data && onlineRes.data.error) ? String(onlineRes.data.error) : t('loading_err');
                if (onlineList) onlineList.innerHTML = '<div class="empty">' + escapeHtml(onlineErr) + '</div>';
                const countEl = document.getElementById('onlineCount');
                if (countEl) countEl.textContent = '0';
            }
            const loginsRes = await apiFetch('/api/supervision/logins?limit=50');
            if (loginsRes.needLogin) return;
            if (loginsRes.ok && loginsRes.data && loginsRes.data.data) {
                staffActivityLoginsData = loginsRes.data.data;
                const todayStr = fmtTZ(new Date(), 'date');
                function isToday(d) { try { return d && fmtTZ(d, 'date') === todayStr; } catch (e) { return false; } }
                const loginsToday = staffActivityLoginsData.filter(function(r) { return isToday(r.createdAt); }).length;
                if (loginsTodayEl) loginsTodayEl.textContent = loginsToday;
                const totalLogins = (typeof loginsRes.data.total === 'number') ? loginsRes.data.total : staffActivityLoginsData.length;
                if (loginsTotalEl) loginsTotalEl.textContent = totalLogins;
                renderLoginsList();
            } else {
                staffActivityLoginsData = [];
                const loginsErr = (loginsRes.data && loginsRes.data.error) ? String(loginsRes.data.error) : t('login_err_load');
                if (loginsList) loginsList.innerHTML = '<div class="empty">' + escapeHtml(loginsErr) + '</div>';
                if (loginsTodayEl) loginsTodayEl.textContent = '0';
                if (loginsTotalEl) loginsTotalEl.textContent = '0';
            }
            const rosterRes = await apiFetch('/api/supervision/roster');
            if (rosterRes.ok && rosterRes.data && rosterRes.data.data) {
                staffActivityRosterData = rosterRes.data.data;
                renderStaffRoster();
            } else if (rosterList) {
                staffActivityRosterData = [];
                rosterList.innerHTML = '<div class="empty">' + escapeHtml((rosterRes.data && rosterRes.data.error) || t('loading_err')) + '</div>';
            }
            const eventsRes = await apiFetch('/api/supervision/account-events?limit=80');
            if (eventsRes.ok && eventsRes.data && eventsRes.data.data) {
                staffActivityEventsData = eventsRes.data.data;
                renderStaffEvents();
            } else if (eventsList) {
                staffActivityEventsData = [];
                eventsList.innerHTML = '<div class="empty">' + escapeHtml((eventsRes.data && eventsRes.data.error) || t('loading_err')) + '</div>';
            }
            if (updatedEl) {
                updatedEl.style.display = 'block';
                updatedEl.textContent = (LANG === 'fa' ? 'آخرین به\u200Cروزرسانی: ' : 'Last updated: ') + fmtTZ(new Date().toISOString(), 'datetime');
            }
            if (!staffActivityAttendanceInitDone) {
                loadAttendanceReportFilters().then(function() {
                    staffActivityAttendanceInitDone = true;
                    loadAttendanceReport();
                });
            } else if (refreshAttendance) {
                loadAttendanceReport();
            }
            } finally {
                if (refreshBtn) { refreshBtn.classList.remove('loading'); refreshBtn.disabled = false; }
            }
        }

        async function loadAttendanceReportFilters() {
            const branchSel = document.getElementById('attendanceBranch');
            const userSel = document.getElementById('attendanceUser');
            const fromInp = document.getElementById('attendanceFrom');
            const toInp = document.getElementById('attendanceTo');
            if (!branchSel && !userSel) return Promise.resolve();

            const today = new Date();
            const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
            if (fromInp && toInp && !fromInp.value && !toInp.value) {
                fromInp.value = fmtTZ(firstDay, 'date');
                toInp.value = fmtTZ(today, 'date');
            }

            const prevBranch = branchSel ? branchSel.value : '';
            const prevUser = userSel ? userSel.value : '';

            const [branchRes, userRes] = await Promise.all([apiFetch('/api/branches'), apiFetch('/api/users')]);
            if (branchRes.ok && branchRes.data && branchRes.data.data && branchSel) {
                branchSel.innerHTML = '<option value="">' + (t('all_branches') || 'همه شعب') + '</option>' + branchRes.data.data.filter(function(b){ return b.isActive !== false; }).map(function(b){ return '<option value="' + b.id + '">' + escapeHtml(b.name || '') + '</option>'; }).join('');
                if (prevBranch) {
                    branchSel.value = prevBranch;
                    if (branchSel.value !== prevBranch) branchSel.value = '';
                }
            }
            if (userRes.ok && userRes.data && userRes.data.data && userSel) {
                userSel.innerHTML = '<option value="">' + (t('all_users') || 'همه کاربران') + '</option>' + userRes.data.data.filter(function(u){ return u.isActive !== false; }).map(function(u){ return '<option value="' + u.id + '">' + escapeHtml(userDisplay(u)) + '</option>'; }).join('');
                if (prevUser) {
                    userSel.value = prevUser;
                    if (userSel.value !== prevUser) userSel.value = '';
                }
            }
        }

        async function loadAttendanceReport() {
            const el = document.getElementById('attendanceReportContent');
            if (!el) return;
            el.innerHTML = '<div class="loading-skeleton loading-row"></div>';
            const branchId = (document.getElementById('attendanceBranch') && document.getElementById('attendanceBranch').value) || '';
            const userId = (document.getElementById('attendanceUser') && document.getElementById('attendanceUser').value) || '';
            const from = (document.getElementById('attendanceFrom') && document.getElementById('attendanceFrom').value) || '';
            const to = (document.getElementById('attendanceTo') && document.getElementById('attendanceTo').value) || '';
            let q = '?';
            if (branchId) q += 'branchId=' + encodeURIComponent(branchId) + '&';
            if (userId) q += 'userId=' + encodeURIComponent(userId) + '&';
            if (from) q += 'from=' + encodeURIComponent(from) + '&';
            if (to) q += 'to=' + encodeURIComponent(to) + '&';
            const res = await apiFetch('/api/supervision/attendance-report' + q);
            if (res.needLogin) return;
            if (!res.ok) { el.innerHTML = '<div class="empty">' + escapeHtml(res.data && res.data.error ? res.data.error : t('err_generic')) + '</div>'; return; }
            const d = res.data;
            const summary = d.summary || [];
            const sessions = d.sessions || [];
            if (summary.length === 0 && sessions.length === 0) { el.innerHTML = '<div class="empty">' + (t('no_data') || 'داده‌ای یافت نشد') + '</div>'; return; }
            let html = '<div class="attendance-summary-table-wrap"><table class="sup-table attendance-summary-table"><thead><tr><th>' + (t('label_name') || 'نام') + '</th><th>' + (LANG === 'fa' ? 'جمع ساعات' : 'Total hours') + '</th><th>' + (LANG === 'fa' ? 'دقیقه' : 'Minutes') + '</th></tr></thead><tbody>';
            summary.forEach(function(s) { html += '<tr><td>' + escapeHtml(s.userName || '') + '</td><td>' + (s.totalHours || 0) + '</td><td>' + (s.totalMinutes || 0) + '</td></tr>'; });
            html += '</tbody></table></div>';
            if (sessions.length > 0 && sessions.length <= 100) {
                html += '<h4 style="font-size:0.95rem;margin:16px 0 8px;">' + (LANG === 'fa' ? 'جلسات (ورود/خروج)' : 'Sessions') + '</h4><table class="sup-table"><thead><tr><th>' + (t('label_name') || 'نام') + '</th><th>' + (LANG === 'fa' ? 'ورود' : 'Login') + '</th><th>' + (LANG === 'fa' ? 'خروج' : 'Logout') + '</th><th>' + (LANG === 'fa' ? 'دقیقه' : 'Min') + '</th></tr></thead><tbody>';
                const userMap = {};
                summary.forEach(function(s) { userMap[s.userId] = s.userName; });
                sessions.forEach(function(s) { const login = s.loginAt ? fmtTZ(s.loginAt, 'datetime') : '\u2014'; const logout = s.logoutAt ? fmtTZ(s.logoutAt, 'datetime') : (LANG === 'fa' ? 'در حال حاضر' : 'Now'); html += '<tr><td>' + escapeHtml(userMap[s.userId] || s.userId) + '</td><td>' + login + '</td><td>' + logout + '</td><td>' + (s.minutes || 0) + '</td></tr>'; });
                html += '</tbody></table>';
            }
            el.innerHTML = html;
        }

        function openStaffDetailModal(userId) {
            if (!userId) return;
            const modal = document.getElementById('staffDetailModal');
            const loading = document.getElementById('staffDetailLoading');
            const content = document.getElementById('staffDetailContent');
            if (!modal || !loading || !content) return;
            modal.style.display = 'flex';
            loading.style.display = 'block';
            content.style.display = 'none';
            content.innerHTML = '';
            loadStaffDetail(userId);
        }
        function closeStaffDetailModal() {
            const modal = document.getElementById('staffDetailModal');
            if (modal) modal.style.display = 'none';
        }
        async function loadStaffDetail(userId) {
            const loading = document.getElementById('staffDetailLoading');
            const content = document.getElementById('staffDetailContent');
            if (!userId || !loading || !content) return;
            try {
                const res = await apiFetch('/api/supervision/user/' + encodeURIComponent(userId) + '/detail');
                loading.style.display = 'none';
                content.style.display = 'block';
                if (res.needLogin || !res.ok) { content.innerHTML = '<div class="empty">' + escapeHtml(res.data && res.data.error ? res.data.error : t('loading_err')) + '</div>'; return; }
                const d = res.data;
                const u = d.user || {};
                const s = d.stats || {};
                const actLabels = { message_sent: t('action_message_sent'), conversation_assigned: t('action_conv_assigned'), customer_note_added: (LANG === 'fa' ? 'ثبت گزارش/یادداشت' : 'Customer note') };
                let html = '<div class="staff-detail-stats" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;margin-bottom:20px;">';
                html += '<div class="stat-card"><div class="val">' + (s.onlineHoursTotal || '0') + '</div><div class="label">' + (LANG === 'fa' ? 'ساعت آنلاین (کل)' : 'Hours online') + '</div></div>';
                html += '<div class="stat-card"><div class="val">' + (s.sessionsCount || 0) + '</div><div class="label">' + (LANG === 'fa' ? 'تعداد نشست' : 'Sessions') + '</div></div>';
                html += '<div class="stat-card"><div class="val">' + (s.conversationsAssigned || 0) + '</div><div class="label">' + (LANG === 'fa' ? 'مکالمه تخصیص‌یافته' : 'Conversations') + '</div></div>';
                html += '<div class="stat-card"><div class="val">' + (s.messagesSent || 0) + '</div><div class="label">' + (LANG === 'fa' ? 'پیام ارسالی' : 'Messages sent') + '</div></div>';
                html += '<div class="stat-card"><div class="val">' + (s.ticketsCreated || 0) + '</div><div class="label">' + (LANG === 'fa' ? 'تیکت ثبت‌شده' : 'Tickets created') + '</div></div>';
                html += '<div class="stat-card"><div class="val">' + (s.ticketsReplied || 0) + '</div><div class="label">' + (LANG === 'fa' ? 'پاسخ تیکت' : 'Ticket replies') + '</div></div>';
                html += '<div class="stat-card"><div class="val">' + (s.tasksCompleted || 0) + '</div><div class="label">' + (LANG === 'fa' ? 'تسک انجام‌شده' : 'Tasks completed') + '</div></div>';
                html += '</div>';
                if (d.sessions && d.sessions.length > 0) {
                    html += '<h4 style="font-size:0.95rem;margin:16px 0 8px;">' + (LANG === 'fa' ? 'ورود و خروج' : 'Login & Logout') + '</h4>';
                    html += '<table class="sup-table"><thead><tr><th>' + (LANG === 'fa' ? 'ورود' : 'Login') + '</th><th>' + (LANG === 'fa' ? 'خروج' : 'Logout') + '</th><th>' + (LANG === 'fa' ? 'دقایق' : 'Minutes') + '</th></tr></thead><tbody>';
                    d.sessions.forEach(function(s) {
                        const login = s.loginAt ? fmtTZ(s.loginAt, 'datetime') : '\u2014';
                        const logout = s.logoutAt ? fmtTZ(s.logoutAt, 'datetime') : (LANG === 'fa' ? 'در حال حاضر' : 'Now');
                        html += '<tr><td>' + login + '</td><td>' + logout + '</td><td>' + (s.minutes || 0) + '</td></tr>';
                    });
                    html += '</tbody></table>';
                }
                if (d.conversations && d.conversations.length > 0) {
                    html += '<h4 style="font-size:0.95rem;margin:16px 0 8px;">' + (LANG === 'fa' ? 'مکالمات تخصیص‌یافته (با چه کسانی صحبت کرده)' : 'Assigned conversations (who they talked to)') + '</h4>';
                    html += '<div class="staff-conv-list" style="max-height:200px;overflow-y:auto;">';
                    d.conversations.forEach(function(c) {
                        const custName = (c.customer && (typeof customerUiName === 'function' ? customerUiName(c.customer) : c.customer.name)) || (LANG === 'fa' ? 'مشتری' : 'Customer');
                        const lastMsg = c.lastMessageAt ? fmtTZ(c.lastMessageAt, 'datetime') : '';
                        html += '<div class="staff-conv-item" data-convid="' + escapeHtml(c.id) + '" data-custname="' + escapeHtml(custName) + '" role="button" tabindex="0" style="padding:10px 12px;margin-bottom:6px;background:var(--bg-secondary);border-radius:var(--radius-sm);border:1px solid var(--border);cursor:pointer;transition:background 0.2s;"><div style="font-weight:600;">' + escapeHtml(custName) + '</div><div style="font-size:0.8rem;color:var(--text-muted);">' + lastMsg + '</div></div>';
                    });
                    html += '</div>';
                }
                if (d.recentActivities && d.recentActivities.length > 0) {
                    html += '<h4 style="font-size:0.95rem;margin:16px 0 8px;">' + (LANG === 'fa' ? 'آخرین فعالیت‌ها' : 'Recent activities') + '</h4>';
                    html += '<table class="sup-table"><thead><tr><th>' + t('th_time') + '</th><th>' + t('th_action') + '</th><th>' + t('th_summary') + '</th></tr></thead><tbody>';
                    d.recentActivities.forEach(function(a) {
                        html += '<tr><td>' + (a.createdAt ? fmtTZ(a.createdAt, 'datetime') : '') + '</td><td>' + escapeHtml(actLabels[a.action] || a.action || '') + '</td><td>' + escapeHtml(a.summary || '') + '</td></tr>';
                    });
                    html += '</tbody></table>';
                }
                if (!d.sessions || d.sessions.length === 0) { if (!d.recentActivities || d.recentActivities.length === 0) { if (!d.conversations || d.conversations.length === 0) html += '<p class="text-muted" style="font-size:0.9rem;">' + (LANG === 'fa' ? 'ورود/خروج ثبت‌شده‌ای یافت نشد. با خروج صحیح از سیستم، ساعات آنلاین دقیق‌تر محاسبه می‌شود.' : 'No login/logout records yet.') + '</p>'; } }
                content.innerHTML = html;
                const titleEl = document.getElementById('staffDetailTitle');
                if (titleEl) titleEl.textContent = (LANG === 'fa' ? 'جزئیات فعالیت: ' : 'Activity: ') + (userDisplay(u) || u.email || userId);
            } catch (e) { loading.style.display = 'none'; content.style.display = 'block'; content.innerHTML = '<div class="empty">' + (e.message || t('loading_err')) + '</div>'; }
        }

        async function loadSupervisionActivity() {
            const list = document.getElementById('supActList');
            if (!list) return;
            list.innerHTML = '<div class="loading-skeleton loading-row"></div>';
            const branchId = document.getElementById('supActBranch') && document.getElementById('supActBranch').value ? document.getElementById('supActBranch').value : '';
            const userId = document.getElementById('supActUser') && document.getElementById('supActUser').value ? document.getElementById('supActUser').value : '';
            const action = document.getElementById('supActAction') && document.getElementById('supActAction').value ? document.getElementById('supActAction').value : '';
            let q = '?limit=100';
            if (branchId) q += '&branchId=' + encodeURIComponent(branchId);
            if (userId) q += '&userId=' + encodeURIComponent(userId);
            if (action) q += '&action=' + encodeURIComponent(action);
            const res = await apiFetch('/api/supervision/activity' + q);
            if (res.needLogin) return;
            if (!res.ok) { list.innerHTML = '<div class="empty">' + t('err_generic') + ': ' + escapeHtml(res.data && res.data.error ? res.data.error : '') + '</div>'; return; }
            const data = res.data.data || [];
            if (data.length === 0) { list.innerHTML = '<div class="empty">' + t('no_data') + '</div>'; return; }
            list.innerHTML = '<table class="sup-table sup-responsive-table"><thead><tr><th>' + t('th_time') + '</th><th>' + t('th_user') + '</th><th>' + t('th_branch') + '</th><th>' + t('th_action') + '</th><th>' + t('th_summary') + '</th></tr></thead><tbody>' + data.map(function(a) {
                const time = a.createdAt ? fmtTZ(a.createdAt, 'datetime') : '';
                const user = userDisplay(a.user) || '�';
                const branch = a.branch ? a.branch.name : '�';
                const al = [t('th_time'),t('th_user'),t('th_branch'),t('th_action'),t('th_summary')]; return '<tr><td data-label="'+al[0]+'">' + time + '</td><td data-label="'+al[1]+'">' + escapeHtml(user) + '</td><td data-label="'+al[2]+'">' + escapeHtml(branch) + '</td><td data-label="'+al[3]+'">' + escapeHtml(a.action || '') + '</td><td data-label="'+al[4]+'">' + escapeHtml(a.summary || '') + '</td></tr>';
            }).join('') + '</tbody></table>';
        }

        async function loadSupervisionInternalChats() {
            const list = document.getElementById('supIntChatList');
            if (!list) return;
            list.innerHTML = '<div class="loading-skeleton loading-row"></div>';
            const userId = document.getElementById('supIntChatUser') && document.getElementById('supIntChatUser').value ? document.getElementById('supIntChatUser').value : '';
            let q = '?limit=50&page=1';
            if (userId) q += '&userId=' + encodeURIComponent(userId);
            const res = await apiFetch('/api/supervision/internal-chats' + q);
            if (res.needLogin) return;
            if (!res.ok) { list.innerHTML = '<div class="empty">' + escapeHtml(res.data && res.data.error ? res.data.error : t('loading_err')) + '</div>'; return; }
            const data = res.data.data || [];
            if (data.length === 0) { list.innerHTML = '<div class="empty">' + (LANG === 'fa' ? 'چت داخلی‌ای یافت نشد.' : 'No internal chats.') + '</div>'; return; }
            list.innerHTML = '<table class="sup-table sup-responsive-table"><thead><tr><th>' + (LANG === 'fa' ? 'شرکت‌کنندگان' : 'Participants') + '</th><th>' + (LANG === 'fa' ? 'آخرین پیام' : 'Last message') + '</th><th>' + (LANG === 'fa' ? 'عملیات' : 'Action') + '</th></tr></thead><tbody>' + data.map(function(t) {
                const names = (t.participants || []).map(function(p) { return p.name || p.email || ''; }).join(', ');
                const last = t.lastMessage ? (t.lastMessage.content || '').slice(0, 60) + ((t.lastMessage.content || '').length > 60 ? '\u2026' : '') : '\u2014';
                const from = t.lastMessage && t.lastMessage.fromUser ? t.lastMessage.fromUser.name || '' : '';
                return '<tr><td data-label="' + (LANG === 'fa' ? 'شرکت\u200Cکنندگان' : 'Participants') + '">' + escapeHtml(names || '\u2014') + '</td><td data-label="' + (LANG === 'fa' ? 'آخرین پیام' : 'Last') + '">' + escapeHtml(last) + (from ? ' <span class="text-muted">(' + escapeHtml(from) + ')</span>' : '') + '</td><td data-label="' + (LANG === 'fa' ? 'عملیات' : 'Action') + '"><button type="button" class="btn-secondary btn-sm" data-fx="sup-internal" data-id="' + escapeHtml(t.id) + '">' + (LANG === 'fa' ? 'مشاهده' : 'View') + '</button></td></tr>';
            }).join('') + '</tbody></table>';
        }
        function openSupInternalChatDetail(threadId) {
            const modal = document.getElementById('supInternalChatDetailModal');
            const content = document.getElementById('supIntChatModalContent');
            const titleEl = document.getElementById('supIntChatModalTitle');
            if (!modal || !content) return;
            modal.style.display = 'flex';
            content.innerHTML = '<div class="loading-skeleton loading-row"></div>';
            (async function() {
                const res = await apiFetch('/api/supervision/internal-chats/' + encodeURIComponent(threadId) + '/messages');
                if (res.needLogin || !res.ok) { content.innerHTML = '<div class="empty">' + escapeHtml(res.data && res.data.error || t('loading_err')) + '</div>'; return; }
                const messages = res.data.data || [];
                const thread = res.data.thread || {};
                const partNames = (thread.participants || []).map(function(p) { return p.name || p.email; }).join(', ');
                if (titleEl) titleEl.textContent = (LANG === 'fa' ? 'چت: ' : 'Chat: ') + (partNames || threadId);
                if (messages.length === 0) { content.innerHTML = '<div class="empty">' + (LANG === 'fa' ? 'پیامی در این گفتگو نیست.' : 'No messages.') + '</div>'; return; }
                let html = '<div class="sup-int-chat-messages" style="display:flex;flex-direction:column;gap:12px;">';
                messages.forEach(function(m) {
                    const fromName = (m.fromUser && m.fromUser.name) || (m.fromUser && m.fromUser.email) || '';
                    html += '<div style="padding:12px 16px;background:var(--bg-secondary);border-radius:10px;border:1px solid var(--border);"><div style="font-weight:600;margin-bottom:6px;color:var(--accent);">' + escapeHtml(fromName) + '</div>' + internalMessageInnerHtml(m) + '<div style="font-size:0.75rem;color:var(--text-muted);margin-top:6px;">' + (m.createdAt ? fmtTZ(m.createdAt, 'datetime') : '') + '</div></div>';
                });
                html += '</div>';
                content.innerHTML = html;
            })();
        }
        function closeSupInternalChatModal() {
            const modal = document.getElementById('supInternalChatDetailModal');
            if (modal) modal.style.display = 'none';
        }

        var _sysStatusPollTimer = null;
        var _sysStatusLoading = false;

        function formatBytes(n) {
            n = Number(n) || 0;
            if (n < 1024) return n + ' B';
            if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
            if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
            return (n / 1073741824).toFixed(2) + ' GB';
        }

        function formatUptime(sec) {
            sec = Math.max(0, Math.floor(Number(sec) || 0));
            var d = Math.floor(sec / 86400);
            var h = Math.floor((sec % 86400) / 3600);
            var m = Math.floor((sec % 3600) / 60);
            var s = sec % 60;
            if (d > 0) return d + 'd ' + h + 'h ' + m + 'm';
            if (h > 0) return h + 'h ' + m + 'm';
            if (m > 0) return m + 'm ' + s + 's';
            return s + 's';
        }

        function sysCheckLabel(key) {
            var map = {
                database: 'sys_check_database',
                redis: 'sys_check_redis',
                rabbitmq: 'sys_check_rabbitmq',
                gateway: 'sys_check_gateway',
                whatsapp: 'sys_check_whatsapp',
                backups: 'sys_check_backups'
            };
            return t(map[key] || key);
        }

        function sysHelpBubble(helpKey) {
            var text = t(helpKey);
            if (!text || text === helpKey) return '';
            return '<span class="sys-tip-mark" aria-hidden="true">?</span><div class="sys-tip-bubble">' + escapeHtml(text) + '</div>';
        }

        function sysTipHostFromNode(node) {
            if (!node || !node.closest) return null;
            return node.closest('.sys-tip');
        }

        function sysTipText(tipEl) {
            if (!tipEl || !tipEl.querySelectorAll) return '';
            var nodes = tipEl.querySelectorAll('.sys-tip-bubble');
            for (var i = 0; i < nodes.length; i++) {
                if (nodes[i].closest('.sys-tip') === tipEl) return String(nodes[i].textContent || '').trim();
            }
            return '';
        }

        function sysTipAnchor(tipEl) {
            if (!tipEl || !tipEl.querySelectorAll) return tipEl;
            var marks = tipEl.querySelectorAll('.sys-tip-mark');
            for (var i = 0; i < marks.length; i++) {
                if (marks[i].closest('.sys-tip') === tipEl) return marks[i];
            }
            return tipEl;
        }

        function ensureSysTipPopover() {
            var pop = document.getElementById('sysTipPopover');
            if (pop) return pop;
            pop = document.createElement('div');
            pop.id = 'sysTipPopover';
            pop.className = 'sys-tip-popover';
            pop.setAttribute('role', 'tooltip');
            document.body.appendChild(pop);
            return pop;
        }

        function hideSysTipPopover() {
            var pop = document.getElementById('sysTipPopover');
            if (!pop) return;
            pop.classList.remove('is-visible');
            pop.textContent = '';
        }

        function placeSysTipPopover(tipEl) {
            var text = sysTipText(tipEl);
            if (!text) {
                hideSysTipPopover();
                return;
            }
            var pop = ensureSysTipPopover();
            pop.textContent = text;
            pop.classList.add('is-visible');
            var r = sysTipAnchor(tipEl).getBoundingClientRect();
            var pad = 8;
            var w = pop.offsetWidth || 280;
            var h = pop.offsetHeight || 72;
            var top = r.bottom + pad;
            if (top + h > window.innerHeight - pad) top = Math.max(pad, r.top - h - pad);
            var left = document.documentElement.dir === 'ltr' ? r.left : r.right - w;
            if (left + w > window.innerWidth - pad) left = window.innerWidth - w - pad;
            if (left < pad) left = pad;
            pop.style.top = Math.round(top) + 'px';
            pop.style.left = Math.round(left) + 'px';
        }

        function bindSystemStatusTips() {
            var page = document.getElementById('pageSystemStatus');
            if (!page || page._sysTipsBound) return;
            page._sysTipsBound = true;
            ensureSysTipPopover();
            page.addEventListener('mouseover', function(e) {
                var tip = sysTipHostFromNode(e.target);
                if (!tip || !page.contains(tip)) return;
                placeSysTipPopover(tip);
            });
            page.addEventListener('mouseout', function(e) {
                var tip = sysTipHostFromNode(e.target);
                if (!tip || !page.contains(tip)) return;
                if (e.relatedTarget && tip.contains(e.relatedTarget)) return;
                var nextTip = sysTipHostFromNode(e.relatedTarget);
                if (nextTip && page.contains(nextTip)) placeSysTipPopover(nextTip);
                else hideSysTipPopover();
            });
            page.addEventListener('focusin', function(e) {
                var tip = sysTipHostFromNode(e.target);
                if (tip && page.contains(tip)) placeSysTipPopover(tip);
            });
            page.addEventListener('focusout', function(e) {
                var nextTip = sysTipHostFromNode(e.relatedTarget);
                if (nextTip && page.contains(nextTip)) return;
                hideSysTipPopover();
            });
            page.addEventListener('click', function(e) {
                var mark = e.target && e.target.closest ? e.target.closest('.sys-tip-mark') : null;
                if (!mark || !page.contains(mark)) return;
                var tip = sysTipHostFromNode(mark);
                if (!tip) return;
                e.preventDefault();
                placeSysTipPopover(tip);
            });
            window.addEventListener('scroll', hideSysTipPopover, true);
            window.addEventListener('resize', hideSysTipPopover);
        }

        function sysStatusClass(st) {
            st = String(st || '').toLowerCase();
            if (st === 'ok' || st === 'disabled' || st === 'skipped') return 'is-ok';
            if (st === 'error' || st === 'old' || st === 'missing' || st === 'disconnected') return 'is-error';
            return 'is-degraded';
        }

        function sysOverallLabel(st) {
            if (st === 'ok') return t('sys_status_ok');
            if (st === 'error') return t('sys_status_error');
            return t('sys_status_degraded');
        }

        function stopSystemStatusLive() {
            if (_sysStatusPollTimer) {
                clearInterval(_sysStatusPollTimer);
                _sysStatusPollTimer = null;
            }
        }

        function startSystemStatusLive() {
            stopSystemStatusLive();
            var box = document.getElementById('sysStatusAutoRefresh');
            if (box && !box._bound) {
                box._bound = true;
                box.addEventListener('change', function() {
                    if (box.checked) startSystemStatusLive();
                    else stopSystemStatusLive();
                });
            }
            if (box && !box.checked) return;
            _sysStatusPollTimer = setInterval(function() {
                var page = document.getElementById('pageSystemStatus');
                if (!page || !page.classList.contains('show')) {
                    stopSystemStatusLive();
                    return;
                }
                loadSystemStatus(false);
            }, 15000);
        }

        async function loadSystemStatus(showSkeleton) {
            if (_sysStatusLoading) return;
            bindSystemStatusTips();
            hideSysTipPopover();
            var checksEl = document.getElementById('sysStatusChecks');
            var banner = document.getElementById('sysOverallBanner');
            var labelEl = document.getElementById('sysOverallLabel');
            if (!checksEl) return;
            _sysStatusLoading = true;
            try {
                if (showSkeleton) {
                    checksEl.innerHTML = '<div class="loading-skeleton loading-row"></div><div class="loading-skeleton loading-row"></div>';
                    if (labelEl) labelEl.textContent = t('loading');
                }
                var res = await apiFetch('/api/system-status');
                if (res.needLogin) return;
                if (!res.ok) {
                    if (banner) banner.className = 'sys-overall-banner sys-tip is-error';
                    if (labelEl) labelEl.textContent = (res.data && res.data.error) || t('err_generic');
                    checksEl.innerHTML = '<div class="empty">' + escapeHtml((res.data && res.data.error) || t('err_generic')) + '</div>';
                    return;
                }
                var data = res.data || {};
                var overall = data.status || 'degraded';
                if (banner) banner.className = 'sys-overall-banner sys-tip ' + sysStatusClass(overall);
                if (labelEl) labelEl.textContent = sysOverallLabel(overall);

                var updated = document.getElementById('sysStatusUpdatedAt');
                if (updated) {
                    updated.textContent = t('sys_updated') + ': ' + (data.checkedAt || data.timestamp
                        ? (typeof fmtTZ === 'function' ? fmtTZ(data.checkedAt || data.timestamp, 'datetime') : String(data.checkedAt || data.timestamp))
                        : '—');
                }

                var checks = data.checks || {};
                var order = ['database', 'redis', 'rabbitmq', 'gateway', 'whatsapp', 'backups'];
                var html = '';
                order.forEach(function(key) {
                    var c = checks[key];
                    if (!c) return;
                    var st = c.status || '—';
                    var meta = [];
                    if (typeof c.latencyMs === 'number') meta.push(t('sys_latency') + ': ' + c.latencyMs + ' ms');
                    if (c.channel) meta.push(String(c.channel));
                    if (c.detail) meta.push(String(c.detail));
                    if (c.number) meta.push(String(c.number));
                    if (c.pushname) meta.push(String(c.pushname));
                    if (c.mode) meta.push('mode: ' + c.mode);
                    if (c.latest && c.latest.name) meta.push(c.latest.name + (c.ageHours != null ? ' (' + c.ageHours + 'h)' : ''));
                    if (c.count != null && key === 'backups') meta.push('n=' + c.count);
                    if (c.error) meta.push(String(c.error));
                    html += '<article class="sys-check-card sys-tip ' + sysStatusClass(st) + '" tabindex="0">';
                    html += '<div class="sys-check-head"><div class="sys-check-title">' + escapeHtml(sysCheckLabel(key)) + '</div>' + sysHelpBubble('sys_help_' + key) + '</div>';
                    html += '<div class="sys-check-status">' + escapeHtml(String(st)) + '</div>';
                    if (meta.length) html += '<div class="sys-check-meta">' + escapeHtml(meta.join(' · ')) + '</div>';
                    html += '</article>';
                });
                checksEl.innerHTML = html || '<div class="empty">—</div>';

                var counts = data.counts || {};
                var ops = document.getElementById('sysOpsCounts');
                if (ops) {
                    ops.innerHTML =
                        '<div class="sys-stat-card sys-tip" tabindex="0"><div class="val">' + (counts.openConversations || 0) + '</div><div class="label">' + escapeHtml(t('sys_open_conversations')) + '</div>' + sysHelpBubble('sys_help_open_conversations') + '</div>' +
                        '<div class="sys-stat-card sys-tip" tabindex="0"><div class="val">' + (counts.todayMessages || 0) + '</div><div class="label">' + escapeHtml(t('sys_today_messages')) + '</div>' + sysHelpBubble('sys_help_today_messages') + '</div>' +
                        '<div class="sys-stat-card sys-tip" tabindex="0"><div class="val">' + (counts.activeUsers || 0) + '</div><div class="label">' + escapeHtml(t('sys_active_users')) + '</div>' + sysHelpBubble('sys_help_active_users') + '</div>' +
                        '<div class="sys-stat-card sys-tip" tabindex="0"><div class="val">' + (counts.customers || 0) + '</div><div class="label">' + escapeHtml(t('sys_customers')) + '</div>' + sysHelpBubble('sys_help_customers') + '</div>';
                }

                var proc = data.process || {};
                var procEl = document.getElementById('sysProcessInfo');
                if (procEl) {
                    var mem = (proc.memory && proc.memory.rss) || 0;
                    procEl.innerHTML =
                        '<div class="sys-kv-row sys-tip" tabindex="0"><span>' + escapeHtml(t('sys_uptime')) + '</span><span>' + escapeHtml(formatUptime(data.uptime || proc.uptimeSec)) + '</span>' + sysHelpBubble('sys_help_uptime') + '</div>' +
                        '<div class="sys-kv-row sys-tip" tabindex="0"><span>' + escapeHtml(t('sys_memory_rss')) + '</span><span>' + escapeHtml(formatBytes(mem)) + '</span>' + sysHelpBubble('sys_help_memory') + '</div>' +
                        '<div class="sys-kv-row sys-tip" tabindex="0"><span>' + escapeHtml(t('sys_node')) + '</span><span>' + escapeHtml(proc.node || '—') + '</span>' + sysHelpBubble('sys_help_node') + '</div>' +
                        '<div class="sys-kv-row sys-tip" tabindex="0"><span>' + escapeHtml(t('sys_env')) + '</span><span>' + escapeHtml(proc.env || '—') + '</span>' + sysHelpBubble('sys_help_env') + '</div>' +
                        '<div class="sys-kv-row sys-tip" tabindex="0"><span>PID</span><span>' + escapeHtml(String(proc.pid || '—')) + '</span>' + sysHelpBubble('sys_help_pid') + '</div>';
                }

                var ctr = data.counters || {};
                var ctrEl = document.getElementById('sysHttpCounters');
                if (ctrEl) {
                    ctrEl.innerHTML =
                        '<div class="sys-kv-row sys-tip" tabindex="0"><span>' + escapeHtml(t('sys_http_total')) + '</span><span>' + (ctr.httpRequestsTotal || 0) + '</span>' + sysHelpBubble('sys_help_http_total') + '</div>' +
                        '<div class="sys-kv-row sys-tip" tabindex="0"><span>' + escapeHtml(t('sys_http_5xx')) + '</span><span>' + (ctr.http5xxTotal || 0) + '</span>' + sysHelpBubble('sys_help_http_5xx') + '</div>' +
                        '<div class="sys-kv-row sys-tip" tabindex="0"><span>' + escapeHtml(t('sys_gw_checks')) + '</span><span>' + (ctr.gatewayStatusChecks || 0) + '</span>' + sysHelpBubble('sys_help_gw_checks') + '</div>' +
                        '<div class="sys-kv-row sys-tip" tabindex="0"><span>' + escapeHtml(t('sys_gw_failures')) + '</span><span>' + (ctr.gatewayStatusFailures || 0) + '</span>' + sysHelpBubble('sys_help_gw_failures') + '</div>';
                }

                var raw = document.getElementById('sysStatusRaw');
                if (raw) {
                    try { raw.textContent = JSON.stringify(data, null, 2); } catch (_) { raw.textContent = ''; }
                }
            } catch (e) {
                if (banner) banner.className = 'sys-overall-banner sys-tip is-error';
                if (labelEl) labelEl.textContent = t('err_generic');
                checksEl.innerHTML = '<div class="empty">' + escapeHtml(t('err_generic')) + '</div>';
            } finally {
                _sysStatusLoading = false;
            }
        }

        document.querySelectorAll('.sup-tab').forEach(function(btn) {
            btn.addEventListener('click', function() {
                const tab = this.getAttribute('data-tab');
                document.querySelectorAll('.sup-tab').forEach(function(b) { b.classList.remove('active'); if (b.getAttribute('data-tab') === tab) b.classList.add('active'); });
                document.querySelectorAll('.sup-panel').forEach(function(p) { p.classList.remove('show'); if ((p.id === 'supPerformance' && tab === 'performance') || (p.id === 'supConversations' && tab === 'conversations') || (p.id === 'supInternalChats' && tab === 'internal-chats') || (p.id === 'supActivity' && tab === 'activity')) p.classList.add('show'); });
                if (tab === 'performance') loadSupervisionPerformance();
                if (tab === 'conversations') loadSupervisionConversations();
                if (tab === 'internal-chats') loadSupervisionInternalChats();
                if (tab === 'activity') loadSupervisionActivity();
            });
        });

        document.querySelectorAll('.nav-link[data-page]').forEach(function(link) {
            link.addEventListener('click', function(e) {
                e.preventDefault();
                var pg = this.getAttribute('data-page');
                if (pg && typeof showPage === 'function') {
                    try { showPage(pg); } catch (err) { console.error('[nav]', err); }
                }
            });
        });
        (function initNavSectionToggles() {
            document.querySelectorAll('.sidebar .nav-section-collapsible .nav-section-title').forEach(function(btn) {
                btn.addEventListener('click', function() {
                    if (window.innerWidth > 900) return;
                    const section = this.closest('.nav-section-collapsible');
                    if (!section) return;
                    const collapsed = section.classList.toggle('collapsed');
                    this.setAttribute('aria-expanded', !collapsed);
                });
            });
        })();
        window.addEventListener('hashchange', function() {
            try {
                const appEl = document.getElementById('app');
                if (appEl && (appEl.classList.contains('show') || document.documentElement.classList.contains('auth-has-token'))) applyHashRoute();
            } catch (err) { console.error('[hashchange]', err); }
        });
        window.addEventListener('resize', function() {
            const appEl = document.getElementById('app');
            if (appEl && appEl.classList.contains('show')) {
                updateBottomBarVisibility();
                if (typeof initSidebarCollapsedState === 'function') initSidebarCollapsedState();
                const activeNavLink = document.querySelector('.nav-link.active');
                const activePage = activeNavLink ? activeNavLink.getAttribute('data-page') : null;
                if (activePage && typeof updateMobileTabBar === 'function') updateMobileTabBar(activePage);
            }
        });

        (function initMobileTicker() {
            const btn = document.getElementById('tickerToggleMobile');
            const ticker = document.getElementById('priceTicker');
            if (!btn || !ticker) return;
            const isMobile = function() { return window.innerWidth <= 900; };
            if (isMobile()) ticker.classList.add('ticker-collapsed');
            window.addEventListener('resize', function() { if (!isMobile()) ticker.classList.remove('ticker-collapsed'); });
            btn.addEventListener('click', function() { ticker.classList.toggle('ticker-collapsed'); });
        })();
        (function initTickerTouchScroll() {
            const items = document.getElementById('tickerItems');
            if (!items) return;
            let touchEndTid = null;
            function addPause() {
                items.classList.add('ticker-touch-active');
                if (touchEndTid) clearTimeout(touchEndTid);
            }
            function removePauseLater() {
                touchEndTid = setTimeout(function() { items.classList.remove('ticker-touch-active'); touchEndTid = null; }, 400);
            }
            items.addEventListener('touchstart', addPause, { passive: true });
            items.addEventListener('touchend', removePauseLater, { passive: true });
            items.addEventListener('touchcancel', removePauseLater, { passive: true });
        })();
        (function initChatMediaLinks() {
            document.addEventListener('click', function(e) {
                const chatEl = document.getElementById('chatMessages');
                if (!chatEl || !chatEl.contains(e.target)) return;
                const a = e.target.closest && e.target.closest('.msg-media a[href], a.msg-media-link, a.msg-file-link');
                if (!a || !a.href) return;
                if (a.classList.contains('msg-media-image-link')) return;
                if (e.ctrlKey || e.metaKey || e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                window.open(a.href, '_blank', 'noopener,noreferrer');
            });
        })();
        (function initFooterYear() {
            const el = document.getElementById('appFooterYear');
            if (el) el.textContent = new Date().getFullYear();
        })();

        (function initLang() {
            const l = localStorage.getItem('crm_lang') || 'fa';
            setLang(l);
        })();

        (function exposeOnclickHandlers() {
            window.launchWhatsappEmbeddedSignup = launchWhatsappEmbeddedSignup;
            window.showWhatsappEmbeddedSignupBillingHelp = showWhatsappEmbeddedSignupBillingHelp;
            window.logout = logout;
            window.showPage = showPage;
            window.showTenantPaywall = showTenantPaywall;
            window.startTenantCheckout = startTenantCheckout;
            window.saveTenantCustomDomain = saveTenantCustomDomain;
            window.refreshDashboard = refreshDashboard;
            window.savePanelSettings = savePanelSettings;
            window.loadPanelSettings = loadPanelSettings;
            window.sendPanelTestEmail = sendPanelTestEmail;
            window.sendPanelTestTelegram = sendPanelTestTelegram;
            window.sendPanelTestNavasan = sendPanelTestNavasan;
            window.sendPanelTestAlanChand = sendPanelTestAlanChand;
            window.clearPanelNavasanApiKey = clearPanelNavasanApiKey;
            window.clearPanelAlanChandApiKey = clearPanelAlanChandApiKey;
            window.togglePanelNavasanKeyVisibility = togglePanelNavasanKeyVisibility;
            window.togglePanelAlanChandKeyVisibility = togglePanelAlanChandKeyVisibility;
            window.saveRatesApiKeys = saveRatesApiKeys;
            window.testRatesNavasan = testRatesNavasan;
            window.testRatesAlanChand = testRatesAlanChand;
            window.clearRatesNavasanKey = clearRatesNavasanKey;
            window.clearRatesAlanChandKey = clearRatesAlanChandKey;
            window.toggleRatesNavasanKeyVisibility = toggleRatesNavasanKeyVisibility;
            window.toggleRatesAlanChandKeyVisibility = toggleRatesAlanChandKeyVisibility;
            window.syncSmtpPortWithSecure = syncSmtpPortWithSecure;
            window.syncSmtpSecureWithPort = syncSmtpSecureWithPort;
            window.previewPanelLogo = previewPanelLogo;
            window.previewPanelFavicon = previewPanelFavicon;
            window.previewPanelLoginLogo = previewPanelLoginLogo;
            window.panelPickBrandingUpload = panelPickBrandingUpload;
            window.updatePanelLivePreview = updatePanelLivePreview;
            window.userPermsSelectAll = userPermsSelectAll;
            window.userPermsSelectGroup = userPermsSelectGroup;
            window.openUserEdit = openUserEdit;
            window.closeUserEditModal = closeUserEditModal;
            window.toggleUserForm = toggleUserForm;
            window.addUser = addUser;
            window.toggleTicketForm = toggleTicketForm;
            window.addTicket = addTicket;
            window.loadTickets = loadTickets;
            window.loadTicketDetail = loadTicketDetail;
            window.showTicketList = showTicketList;
            window.applyTicketFilters = applyTicketFilters;
            window.updateTicketFromDetail = updateTicketFromDetail;
            window.toggleTicketEditMode = toggleTicketEditMode;
            window.archiveTicket = archiveTicket;
            window.deleteTicketConfirm = deleteTicketConfirm;
            window.deleteTaskConfirm = deleteTaskConfirm;
            window.submitTicketReply = submitTicketReply;
            window.startProcessFromTicket = startProcessFromTicket;
            window.saveUserEdit = saveUserEdit;
            window.showOnboardingTour = showOnboardingTour;
            window.dismissOnboardingTour = dismissOnboardingTour;
            window.openDeleteUserModal = openDeleteUserModal;
            window.closeDeleteUserModal = closeDeleteUserModal;
            window.confirmDeleteUser = confirmDeleteUser;
            window.openStaffDetailModal = openStaffDetailModal;
            window.closeStaffDetailModal = closeStaffDetailModal;
            window.closeSidebarMobile = closeSidebarMobile;
            window.toggleSidebarMobile = toggleSidebarMobile;
            window.toggleSidebarDesktop = toggleSidebarDesktop;
            window.canViewCustomerPhoneUi = canViewCustomerPhoneUi;
            window.customerUiName = customerUiName;
            window.customerUiPhone = customerUiPhone;
            window.applyPhoneSearchPlaceholders = applyPhoneSearchPlaceholders;
            window.doHeaderSearch = doHeaderSearch;
            let headerSearchModalEscHandler = null;
            window.openHeaderSearchPopup = function() {
                const m = document.getElementById('headerSearchModal');
                const inp = document.getElementById('headerSearchModalInput');
                if (m && inp) {
                    const mainInp = document.getElementById('headerSearch');
                    if (mainInp && mainInp.value) inp.value = mainInp.value;
                    m.style.display = 'flex';
                    m.setAttribute('aria-hidden', 'false');
                    setTimeout(function() { inp.focus(); }, 100);
                    if (headerSearchModalEscHandler) document.removeEventListener('keydown', headerSearchModalEscHandler);
                    headerSearchModalEscHandler = function(e) {
                        if (e.key === 'Escape') {
                            closeHeaderSearchPopup();
                        }
                    };
                    document.addEventListener('keydown', headerSearchModalEscHandler);
                }
            };
            window.closeHeaderSearchPopup = function() {
                const m = document.getElementById('headerSearchModal');
                if (m) {
                    m.style.display = 'none';
                    m.setAttribute('aria-hidden', 'true');
                    if (headerSearchModalEscHandler) {
                        document.removeEventListener('keydown', headerSearchModalEscHandler);
                        headerSearchModalEscHandler = null;
                    }
                }
            };
            window.doHeaderSearchFromModal = function() {
                const modalInp = document.getElementById('headerSearchModalInput');
                const mainInp = document.getElementById('headerSearch');
                if (modalInp && mainInp) {
                    mainInp.value = modalInp.value;
                    doHeaderSearch();
                    closeHeaderSearchPopup();
                }
            };
            window.toggleLangDropdown = function() {
                const btn = document.getElementById('langDropdownBtn');
                const wrap = btn ? btn.closest('.lang-dropdown-wrap') : null;
                if (!wrap) return;
                wrap.classList.toggle('open');
                const menu = document.getElementById('langDropdownMenu');
                if (menu && btn) {
                    const open = wrap.classList.contains('open');
                    menu.setAttribute('aria-hidden', !open);
                    btn.setAttribute('aria-expanded', open);
                    if (open) {
                        const closeOnOutside = function(e) {
                            if (!wrap.contains(e.target)) {
                                closeLangDropdown();
                                document.removeEventListener('click', closeOnOutside);
                            }
                        };
                        setTimeout(function() { document.addEventListener('click', closeOnOutside); }, 0);
                    }
                }
            };
            window.closeLangDropdown = function() {
                const wrap = document.querySelector('.lang-dropdown-wrap.open');
                if (wrap) {
                    wrap.classList.remove('open');
                    const menu = document.getElementById('langDropdownMenu');
                    const btn = document.getElementById('langDropdownBtn');
                    if (menu) menu.setAttribute('aria-hidden', 'true');
                    if (btn) btn.setAttribute('aria-expanded', 'false');
                }
            };
            window.toggleUserDropdown = function(e) {
                if (e) e.stopPropagation();
                const header = document.querySelector('header.header');
                const menu = document.getElementById('userDropdownMenu');
                const trigger = document.getElementById('userDropdownTrigger');
                const triggerMobile = document.getElementById('userDropdownTriggerMobile');
                if (!header || !menu) return;
                const open = header.classList.toggle('user-dropdown-open');
                menu.setAttribute('aria-hidden', !open);
                if (trigger) trigger.setAttribute('aria-expanded', open);
                if (triggerMobile) triggerMobile.setAttribute('aria-expanded', open);
                if (open) {
                    closeLangDropdown();
                    const closeOnOutside = function(ev) {
                        if (!header.contains(ev.target)) {
                            closeUserDropdown();
                            document.removeEventListener('click', closeOnOutside);
                        }
                    };
                    setTimeout(function() { document.addEventListener('click', closeOnOutside); }, 0);
                }
            };
            window.closeUserDropdown = function() {
                const header = document.querySelector('header.header');
                const menu = document.getElementById('userDropdownMenu');
                const trigger = document.getElementById('userDropdownTrigger');
                const triggerMobile = document.getElementById('userDropdownTriggerMobile');
                if (header) header.classList.remove('user-dropdown-open');
                if (menu) menu.setAttribute('aria-hidden', 'true');
                if (trigger) trigger.setAttribute('aria-expanded', 'false');
                if (triggerMobile) triggerMobile.setAttribute('aria-expanded', 'false');
            };
            // event delegation برای notify dropdown و دکمه زنگوله - یک بار bind می‌شود
            (function() {
                // handler برای dropdown items
                const dropdown = document.getElementById('headerNotifyDropdown');
                if (dropdown) {
                    dropdown.addEventListener('click', function(e) {
                        const item = e.target.closest('[data-action]');
                        if (!item) return;
                        e.preventDefault();
                        const action = item.getAttribute('data-action');
                        const id = item.getAttribute('data-id');
                        if (action === 'open-ann' && id) {
                            closeNotifyDropdown();
                            if (typeof markAnnouncementReadAndShow === 'function') markAnnouncementReadAndShow(id);
                            showPage('announcements');
                            // کاهش فوری badge
                            if (window.navBadgeCounts.announcements > 0) {
                                window.navBadgeCounts.announcements = Math.max(0, (window.navBadgeCounts.announcements || 1) - 1);
                                if (typeof updateNavBadges === 'function') updateNavBadges();
                            }
                        } else if (action === 'open-ticket' && id) {
                            closeNotifyDropdown();
                            showPage('tickets');
                            setTimeout(function() {
                                if (typeof loadTicketDetail === 'function') loadTicketDetail(id);
                            }, 200);
                        } else if (action === 'see-unread') {
                            closeNotifyDropdown();
                            showPage('conversations');
                            setConvQuickTab('unread');
                        } else if (action === 'open-notify-conv' && id) {
                            const row = notifyInboxRows.get(id);
                            if (!row || notifyInboxUserId !== String(currentUser && currentUser.id)) return;
                            const customer = row.customer || {};
                            closeNotifyDropdown();
                            showPage('conversations');
                            openChat(row.id, customerUiName(customer), customerUiPhone(customer), customer.profilePic, !!(row.isGroup || customer.isGroup || /@g\.us$/i.test(customer.phone || '')), customer.id);
                        } else if (action === 'show-ann-banner') {
                            closeNotifyDropdown();
                            showAnnouncementMarquee();
                        } else if (action === 'close-notify') {
                            closeNotifyDropdown();
                        } else if (action === 'see-all-ann') {
                            closeNotifyDropdown();
                            showPage('announcements');
                        } else if (action === 'see-all-tickets') {
                            closeNotifyDropdown();
                            showPage('tickets');
                        }
                    });
                }
                // handler برای دکمه زنگوله (خارج از dropdown)
                const notifyBtn = document.getElementById('headerNotifyBtn');
                if (notifyBtn) {
                    notifyBtn.addEventListener('click', function(e) {
                        if (typeof toggleNotifyDropdown === 'function') toggleNotifyDropdown(e);
                    });
                }
                const notifyBtnMobile = document.getElementById('headerNotifyBtnMobile');
                if (notifyBtnMobile) {
                    notifyBtnMobile.addEventListener('click', function(e) {
                        if (typeof toggleNotifyDropdown === 'function') toggleNotifyDropdown(e);
                    });
                }
            })();

            let _notifyCloseOnOutside = null;
            window.toggleNotifyDropdown = function(e) {
                if (e) e.stopPropagation();
                const header = document.querySelector('header.header');
                const dropdown = document.getElementById('headerNotifyDropdown');
                const btn = document.getElementById('headerNotifyBtn');
                const btnMobile = document.getElementById('headerNotifyBtnMobile');
                if (!header || !dropdown) return;
                const open = header.classList.toggle('notify-dropdown-open');
                dropdown.setAttribute('aria-hidden', !open);
                if (btn) btn.setAttribute('aria-expanded', open);
                if (btnMobile) btnMobile.setAttribute('aria-expanded', open);
                if (open) {
                    closeUserDropdown();
                    closeLangDropdown();
                    if (dropdown) dropdown.style.display = '';
                    loadNotifyDropdownData();
                    if (_notifyCloseOnOutside) { document.removeEventListener('click', _notifyCloseOnOutside); _notifyCloseOnOutside = null; }
                    _notifyCloseOnOutside = function(ev) {
                        if (!header.contains(ev.target)) {
                            closeNotifyDropdown();
                        }
                    };
                    setTimeout(function() { document.addEventListener('click', _notifyCloseOnOutside); }, 0);
                } else {
                    closeNotifyDropdown();
                }
            };
            window.closeNotifyDropdown = function() {
                const header = document.querySelector('header.header');
                const dropdown = document.getElementById('headerNotifyDropdown');
                const btn = document.getElementById('headerNotifyBtn');
                const btnMobile = document.getElementById('headerNotifyBtnMobile');
                if (header) header.classList.remove('notify-dropdown-open');
                if (dropdown) { dropdown.setAttribute('aria-hidden', 'true'); dropdown.style.display = 'none'; }
                if (btn) btn.setAttribute('aria-expanded', 'false');
                if (btnMobile) btnMobile.setAttribute('aria-expanded', 'false');
                if (_notifyCloseOnOutside) { document.removeEventListener('click', _notifyCloseOnOutside); _notifyCloseOnOutside = null; }
                fetchDashboardStats().then(function(r) { if (r.ok && r.data && typeof updateNavBadges === 'function') updateNavBadges(r.data); }).catch(function(){});
            };
            var notifyInboxRows = new Map();
            var notifyInboxUserId = '';
            var notifyInboxInflight = false;
            window.loadNotifyInbox = async function() {
                const list = document.getElementById('notifyInboxList');
                if (!list || notifyInboxInflight) return;
                if (typeof canAccessSection === 'function' && !canAccessSection('conversations')) {
                    list.textContent = ''; notifyInboxRows.clear(); return;
                }
                const userId = String(currentUser && currentUser.id);
                notifyInboxRows.clear(); notifyInboxUserId = userId;
                notifyInboxInflight = true;
                list.setAttribute('aria-busy', 'true');
                try {
                    const result = await apiFetch('/api/conversations?unread=true&limit=5&page=1');
                    if (String(currentUser && currentUser.id) !== userId) { list.textContent = ''; return; }
                    if (!result.ok || !result.data || !Array.isArray(result.data.data)) throw new Error('Inbox unavailable');
                    const count = inboxCount(result.data.total);
                    const countEl = document.getElementById('notifyInboxCount');
                    const summary = document.getElementById('notifyInboxSummary');
                    if (countEl) countEl.textContent = count > 99 ? '99+' : String(count);
                    if (summary) summary.textContent = count ? inboxCount(result.data.unreadCount) + ' ' + t('inbox_unread_messages') : '';
                    list.innerHTML = result.data.data.slice(0, 5).filter(function(row) { return row && row.id && !row.isHiddenFromStaff; }).map(function(row) {
                        notifyInboxRows.set(String(row.id), row);
                        const customer = row.customer || {};
                        const name = customerUiName(customer);
                        const time = row.lastMessageAt && typeof fmtTZ === 'function' ? fmtTZ(row.lastMessageAt, 'datetime') : '';
                        return '<button type="button" class="notify-item notify-item-unread" data-action="open-notify-conv" data-id="' + escapeHtml(String(row.id)) + '"><span class="notify-unread-dot" aria-hidden="true"></span><span class="notify-item-body"><span class="notify-item-title">' + escapeHtml(name) + '</span><span class="notify-item-meta">' + inboxCount(row.unreadCount) + ' ' + escapeHtml(t('inbox_unread_messages')) + (time ? ' · ' + escapeHtml(time) : '') + '</span></span></button>';
                    }).join('') || '<p class="notify-inbox-empty">' + escapeHtml(t('inbox_empty')) + '</p>';
                } catch (_e) {
                    notifyInboxRows.clear();
                    list.textContent = t('inbox_load_error');
                    const summary = document.getElementById('notifyInboxSummary');
                    if (summary) summary.textContent = '';
                    const count = document.getElementById('notifyInboxCount');
                    if (count) count.textContent = '—';
                } finally {
                    list.setAttribute('aria-busy', 'false'); notifyInboxInflight = false;
                }
            };
            window.loadNotifyDropdownData = async function() {
                window.loadNotifyInbox();
                const bannerButton = document.querySelector('[data-action="show-ann-banner"]');
                if (bannerButton) bannerButton.hidden = !(window._marqueeAnnouncements && window._marqueeAnnouncements.length);
                const perms = (currentUser && currentUser.permissions) || {};
                const canAnn = perms.announcements !== false;
                const canTickets = perms.tickets !== false;
                const arrowSvg = '<span class="notify-item-arrow"><svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg></span>';
                const emptyHtml = function(icon, msg) {
                    return '<div class="notify-empty"><div class="notify-empty-icon">' + icon + '</div><span class="notify-empty-text">' + msg + '</span></div>';
                };
                const annIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';
                const ticketIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="2"/></svg>';

                if (canAnn) {
                    const annList = document.getElementById('notifyAnnList');
                    const pendingBadge = document.getElementById('notifyAnnPending');
                    try {
                        const annRes = await apiFetch('/api/announcements/for-me');
                        if (annRes.ok && annRes.data && annRes.data.data) {
                            const anns = (annRes.data.data || []).slice(0, 5);
                            const unreadCount = anns.filter(function(a) { return !a.read; }).length;
                            if (pendingBadge) {
                                pendingBadge.style.display = unreadCount > 0 ? '' : 'none';
                                pendingBadge.innerHTML = '<span id="notifyAnnCount">' + unreadCount + '</span> <span>' + (LANG === 'fa' ? 'جدید' : 'New') + '</span>';
                            }
                            if (annList) {
                                if (anns.length === 0) {
                                    annList.innerHTML = emptyHtml(annIcon, LANG === 'fa' ? 'اعلانی وجود ندارد.' : 'No announcements.');
                                } else {
                                    annList.innerHTML = anns.map(function(a) {
                                        const title = (a.title || '').substring(0, 48) + ((a.title || '').length > 48 ? '…' : '');
                                        const timeStr = a.createdAt && typeof fmtTZ === 'function' ? fmtTZ(a.createdAt, 'datetime') : '';
                                        const unreadClass = !a.read ? ' notify-item-unread' : '';
                                        const dot = !a.read ? '<span class="notify-unread-dot"></span>' : '';
                                        const iconHtml = '<span class="notify-item-icon">' + annIcon + '</span>';
                                        return '<a href="#" class="notify-item' + unreadClass + '" data-action="open-ann" data-id="' + escapeHtml(a.id || '') + '">' + dot + iconHtml + '<div class="notify-item-body"><div class="notify-item-title">' + escapeHtml(title) + '</div>' + (timeStr ? '<div class="notify-item-meta">' + escapeHtml(timeStr) + '</div>' : '') + '</div>' + arrowSvg + '</a>';
                                    }).join('');
                                }
                            }
                        }
                    } catch (err) {
                        if (annList) annList.innerHTML = emptyHtml(annIcon, LANG === 'fa' ? 'خطا در بارگذاری' : 'Load error');
                    }
                }

                if (canTickets) {
                    const ticketsList = document.getElementById('notifyTicketsList');
                    const tkPendingBadge = document.getElementById('notifyTicketsPending');
                    try {
                        const tkRes = await apiFetch('/api/tickets?limit=5');
                        const tkStatsRes = await apiFetch('/api/tickets/stats');
                        let pendingCount = 0;
                        if (tkStatsRes.ok && tkStatsRes.data) {
                            const s = tkStatsRes.data;
                            pendingCount = (s.open || 0) + (s.in_progress || 0);
                        }
                        if (tkPendingBadge) {
                            tkPendingBadge.style.display = pendingCount > 0 ? '' : 'none';
                            tkPendingBadge.innerHTML = '<span id="notifyTicketsCount">' + pendingCount + '</span> <span>' + (LANG === 'fa' ? 'باز' : 'Open') + '</span>';
                        }
                        if (ticketsList && tkRes.ok && tkRes.data) {
                            const rows = Array.isArray(tkRes.data.data) ? tkRes.data.data : (Array.isArray(tkRes.data.rows) ? tkRes.data.rows : []);
                            if (rows.length === 0) {
                                ticketsList.innerHTML = emptyHtml(ticketIcon, LANG === 'fa' ? 'تیکتی وجود ندارد.' : 'No tickets.');
                            } else {
                                const statusMap = { open: LANG === 'fa' ? 'باز' : 'Open', in_progress: LANG === 'fa' ? 'در حال انجام' : 'In progress', closed: LANG === 'fa' ? 'بسته' : 'Closed', resolved: LANG === 'fa' ? 'حل‌شده' : 'Resolved', archived: LANG === 'fa' ? 'آرشیو' : 'Archived' };
                                ticketsList.innerHTML = rows.map(function(tk) {
                                    const title = (tk.title || '').substring(0, 45) + ((tk.title || '').length > 45 ? '…' : '');
                                    const statusLabel = statusMap[tk.status] || tk.status || '';
                                    const isOpen = tk.status === 'open' || tk.status === 'in_progress';
                                    const iconHtml = '<span class="notify-item-icon' + (isOpen ? ' warn' : '') + '">' + ticketIcon + '</span>';
                                    const statusBadge = '<span class="notify-item-status ' + (tk.status || '') + '">' + escapeHtml(statusLabel) + '</span>';
                                    const timeStr = tk.createdAt && typeof fmtTZ === 'function' ? fmtTZ(tk.createdAt, 'date') : '';
                                    return '<a href="#" class="notify-item" data-action="open-ticket" data-id="' + escapeHtml(tk.id || '') + '">' + iconHtml + '<div class="notify-item-body"><div class="notify-item-title">' + escapeHtml(title) + '</div><div class="notify-item-meta">' + statusBadge + (timeStr ? '<span>' + escapeHtml(timeStr) + '</span>' : '') + '</div></div>' + arrowSvg + '</a>';
                                }).join('');
                            }
                        }
                    } catch (err) {
                        if (ticketsList) ticketsList.innerHTML = emptyHtml(ticketIcon, LANG === 'fa' ? 'خطا در بارگذاری' : 'Load error');
                    }
                }
            };
            window.savePanelSettings = savePanelSettings;
            window.loadPanelSettings = loadPanelSettings;
            window.sendPanelTestEmail = sendPanelTestEmail;
            window.sendPanelTestTelegram = sendPanelTestTelegram;
            window.sendPanelTestNavasan = sendPanelTestNavasan;
            window.sendPanelTestAlanChand = sendPanelTestAlanChand;
            window.clearPanelNavasanApiKey = clearPanelNavasanApiKey;
            window.clearPanelAlanChandApiKey = clearPanelAlanChandApiKey;
            window.togglePanelNavasanKeyVisibility = togglePanelNavasanKeyVisibility;
            window.togglePanelAlanChandKeyVisibility = togglePanelAlanChandKeyVisibility;
            window.saveRatesApiKeys = saveRatesApiKeys;
            window.testRatesNavasan = testRatesNavasan;
            window.testRatesAlanChand = testRatesAlanChand;
            window.clearRatesNavasanKey = clearRatesNavasanKey;
            window.clearRatesAlanChandKey = clearRatesAlanChandKey;
            window.toggleRatesNavasanKeyVisibility = toggleRatesNavasanKeyVisibility;
            window.toggleRatesAlanChandKeyVisibility = toggleRatesAlanChandKeyVisibility;
            window.syncSmtpPortWithSecure = syncSmtpPortWithSecure;
            window.syncSmtpSecureWithPort = syncSmtpSecureWithPort;
            window.previewPanelLogo = previewPanelLogo;
            window.previewPanelFavicon = previewPanelFavicon;
            window.previewPanelLoginLogo = previewPanelLoginLogo;
            window.panelPickBrandingUpload = panelPickBrandingUpload;
            window.updatePanelLivePreview = updatePanelLivePreview;
            window.userPermsSelectAll = userPermsSelectAll;
            window.userPermsSelectGroup = userPermsSelectGroup;
            window.openSupInternalChatDetail = openSupInternalChatDetail;
            window.closeSupInternalChatModal = closeSupInternalChatModal;
            window.filterInternalThreads = filterInternalThreads;
            window.toggleInternalChatFloating = toggleInternalChatFloating;
            window.selectThreadInPopup = selectThreadInPopup;
            window.openStaffAccessGrantModal = typeof openStaffAccessGrantModal === 'function' ? openStaffAccessGrantModal : undefined;
            window.closeStaffAccessGrantModal = typeof closeStaffAccessGrantModal === 'function' ? closeStaffAccessGrantModal : undefined;
            window.submitStaffAccessGrant = typeof submitStaffAccessGrant === 'function' ? submitStaffAccessGrant : undefined;
            window.openConvGrantAccess = typeof openConvGrantAccess === 'function' ? openConvGrantAccess : undefined;
            window.openCustomerGrantAccess = typeof openCustomerGrantAccess === 'function' ? openCustomerGrantAccess : undefined;
            window.openBulkSendModal = typeof openBulkSendModal === 'function' ? openBulkSendModal : undefined;
            window.closeBulkSendModal = typeof closeBulkSendModal === 'function' ? closeBulkSendModal : undefined;
            window.submitBulkSend = typeof submitBulkSend === 'function' ? submitBulkSend : undefined;
            window.bulkSelectFiltered = typeof bulkSelectFiltered === 'function' ? bulkSelectFiltered : undefined;
            window.bulkClearSelection = typeof bulkClearSelection === 'function' ? bulkClearSelection : undefined;
            window.bulkDeleteCustomers = typeof bulkDeleteCustomers === 'function' ? bulkDeleteCustomers : undefined;
            window.openCustomerModal = typeof openCustomerModal === 'function' ? openCustomerModal : undefined;
            window.closeCustomerModal = typeof closeCustomerModal === 'function' ? closeCustomerModal : undefined;
            window.saveCustomerFromModal = typeof saveCustomerFromModal === 'function' ? saveCustomerFromModal : undefined;
            window.loadCustomers = typeof loadCustomers === 'function' ? loadCustomers : undefined;
            window.deleteCustomer = typeof deleteCustomer === 'function' ? deleteCustomer : undefined;
            window.startInternalCall = typeof startInternalCall === 'function' ? startInternalCall : undefined;
            window.acceptInternalCall = typeof acceptInternalCall === 'function' ? acceptInternalCall : undefined;
            window.rejectInternalCall = typeof rejectInternalCall === 'function' ? rejectInternalCall : undefined;
            window.endInternalCall = typeof endInternalCall === 'function' ? endInternalCall : undefined;
            window.acceptInternalCallInvite = typeof acceptInternalCallInvite === 'function' ? acceptInternalCallInvite : undefined;
            window.rejectInternalCallInvite = typeof rejectInternalCallInvite === 'function' ? rejectInternalCallInvite : undefined;
            window.showAddToCallModal = typeof showAddToCallModal === 'function' ? showAddToCallModal : undefined;
            window.closeAddToCallModal = typeof closeAddToCallModal === 'function' ? closeAddToCallModal : undefined;
            window.inviteSelectedToCall = typeof inviteSelectedToCall === 'function' ? inviteSelectedToCall : undefined;
            window.toggleInternalCallMic = typeof toggleInternalCallMic === 'function' ? toggleInternalCallMic : undefined;
            window.toggleInternalCallCamera = typeof toggleInternalCallCamera === 'function' ? toggleInternalCallCamera : undefined;
        })();

        async function loadLegacyLockdownCard() {
            const card = document.getElementById('whatsappLegacyLockdownCard');
            const statsEl = document.getElementById('whatsappLegacyLockdownStats');
            const btn = document.getElementById('btnLegacyCrmLockdown');
            const btnRestore = document.getElementById('btnLegacyCrmRestore');
            if (!card) return;
            const canLock = currentUser && (currentUser.role === 'owner' || currentUser.role === 'admin');
            if (!canLock) {
                card.style.display = 'none';
                return;
            }
            card.style.display = 'block';
            const res = await apiFetch('/api/access-grants/stats');
            if (res.ok && res.data && statsEl) {
                const tpl = t('whatsapp_legacy_lockdown_stats') || '{archived} archived · {hidden} hidden · {restricted}/{total} restricted';
                statsEl.textContent = tpl
                    .replace('{archived}', String(res.data.archivedHidden || 0))
                    .replace('{hidden}', String(res.data.hiddenConversations || 0))
                    .replace('{restricted}', String(res.data.restrictedCustomers || 0))
                    .replace('{total}', String(res.data.totalCustomers || 0));
            }
            if (btnRestore) btnRestore.style.display = 'none';
            if (btnRestore && !btnRestore._restoreBound) {
                btnRestore._restoreBound = true;
                btnRestore.addEventListener('click', async function() {
                    if (!confirm(t('whatsapp_legacy_restore_confirm') || 'Show-all numbers is disabled. Keep only the current number?')) return;
                    btnRestore.disabled = true;
                    const r = await apiFetch('/api/access-grants/restore-legacy', { method: 'POST', body: '{}', timeoutMs: 120000 });
                    btnRestore.disabled = false;
                    if (r.ok) {
                        toast((r.data && r.data.message) || t('whatsapp_legacy_restore_done') || 'Current number only');
                        loadLegacyLockdownCard();
                        if (typeof setConvQuickTab === 'function') setConvQuickTab('all');
                        if (typeof loadConversations === 'function') loadConversations();
                        if (typeof loadCustomers === 'function') loadCustomers();
                    } else {
                        toast((r.data && r.data.error) || t('err_generic'), true);
                    }
                });
            }
            if (btn && !btn._lockdownBound) {
                btn._lockdownBound = true;
                btn.addEventListener('click', async function() {
                    if (!confirm(t('whatsapp_legacy_lockdown_confirm') || 'Lock previous CRM data?')) return;
                    btn.disabled = true;
                    toast(t('whatsapp_legacy_lockdown_working') || (LANG === 'fa' ? 'در حال آرشیو مکالمات و مشتریان قبلی…' : 'Archiving previous chats and customers…'));
                    const r = await apiFetch('/api/access-grants/lockdown-legacy', { method: 'POST', body: '{}', timeoutMs: 120000 });
                    btn.disabled = false;
                    if (r.ok) {
                        const msg = (r.data && r.data.message) || (t('whatsapp_legacy_lockdown_done') || 'Locked');
                        toast(msg);
                        loadLegacyLockdownCard();
                        if (typeof setConvQuickTab === 'function') setConvQuickTab('all');
                        if (typeof loadConversations === 'function') loadConversations();
                        if (typeof loadCustomers === 'function') loadCustomers();
                    } else {
                        toast((r.data && r.data.error) || r.error || t('err_generic'), true);
                    }
                });
            }
        }

        /** مقداردهی بعد از تأیید /api/auth/me — ناو، تنظیمات، رویدادها، سوکت، نرخ، حضور، TOTP. قابل استخراج به ماژول auth. */
        async function runAfterAuthReady() {
            if (window.KayaGroupManagement) window.KayaGroupManagement.refresh(); if (window.KayaChatTransfer) window.KayaChatTransfer.refresh();
            // Run each init step in isolation. Previously these were called in a
            // bare sequence, so if any one threw (e.g. for a specific account or
            // role) every later step was skipped — which left the header/menu
            // buttons unbound and pages blank, with the error swallowed by the
            // async function's rejected promise. Isolating each step guarantees
            // the rest still run and surfaces the real failure by name.
            const safe = function (label, fn) {
                try { fn(); } catch (e) { console.error('[init] ' + label + ' failed:', e); }
            };
            // Wire up event handlers BEFORE rendering the page, so header/menu
            // buttons always work even if page rendering or nav setup throws.
            safe('applyNavByRole', applyNavByRole);
            safe('removeAllInlineHandlers', removeAllInlineHandlers);
            safe('initCspInlineMutationStrip', initCspInlineMutationStrip);
            safe('setupGlobalDelegatedHandlers', setupGlobalDelegatedHandlers);
            safe('setupLoginEventHandlers', setupLoginEventHandlers);
            safe('setupGlobalEventHandlers', setupGlobalEventHandlers);
            // Apply organization visibility before routing, so a reload never
            // exposes the default sidebar or briefly opens the wrong page.
            try { await loadPanelSettingsAndApply(); } catch (e) { console.error('Panel settings:', e); }
            safe('applyHashRoute', applyHashRoute);
            safe('loadGeneralAnnouncementsMarquee', loadGeneralAnnouncementsMarquee);
            safe('checkAnnouncementMarqueeVisibility', checkAnnouncementMarqueeVisibility);
            safe('startRatesInterval', startRatesInterval);
            safe('startPresenceInterval', startPresenceInterval);
            safe('connectSocket', connectSocket);
            safe('startNavBadgeRefresh', startNavBadgeRefresh);
            safe('showTotpPromptIfNeeded', showTotpPromptIfNeeded);
            safe('maybeShowOnboardingTour', maybeShowOnboardingTour);
        }

        function showOnboardingTour(force) {
            const modal = document.getElementById('onboardingTourModal');
            if (!modal) return;
            if (!force) {
                try {
                    if (sessionStorage.getItem('crm_onboarding_snooze') === '1') return;
                } catch (_) {}
            }
            onboardingStepIndex = 0;
            modal.style.display = 'flex';
            bindOnboardingControlsOnce();
            renderOnboardingStep();
            if (typeof applyTranslations === 'function') {
                try { applyTranslations(); } catch (_) {}
            } else if (typeof window.applyTranslations === 'function') {
                try { window.applyTranslations(); } catch (_) {}
            }
            if (force) modal.setAttribute('data-force', '1');
            else modal.removeAttribute('data-force');
        }

        var onboardingStepIndex = 0;
        var onboardingControlsBound = false;

        function getOnboardingSteps() {
            return [
                {
                    page: 'conversations',
                    titleKey: 'onboarding_step_conversations_title',
                    descKey: 'onboarding_step_conversations_desc',
                },
                {
                    page: 'customers',
                    titleKey: 'onboarding_step_customers_title',
                    descKey: 'onboarding_step_customers_desc',
                },
                {
                    page: 'tickets',
                    titleKey: 'onboarding_step_tickets_title',
                    descKey: 'onboarding_step_tickets_desc',
                },
                {
                    page: 'tasks',
                    titleKey: 'onboarding_step_tasks_title',
                    descKey: 'onboarding_step_tasks_desc',
                },
                {
                    page: 'profile',
                    titleKey: 'onboarding_step_telegram_title',
                    descKey: 'onboarding_step_telegram_desc',
                },
                {
                    page: 'whatsapp',
                    titleKey: 'onboarding_step_whatsapp_title',
                    descKey: 'onboarding_step_whatsapp_desc',
                },
            ];
        }

        function renderOnboardingStep() {
            const steps = getOnboardingSteps();
            if (onboardingStepIndex < 0) onboardingStepIndex = 0;
            if (onboardingStepIndex >= steps.length) onboardingStepIndex = steps.length - 1;
            const step = steps[onboardingStepIndex];
            const titleEl = document.getElementById('onboardingStepTitle');
            const descEl = document.getElementById('onboardingStepDesc');
            const countEl = document.getElementById('onboardingStepCount');
            const prog = document.getElementById('onboardingProgress');
            const prevBtn = document.getElementById('btnOnboardingPrev');
            const nextBtn = document.getElementById('btnOnboardingNext');
            const goBtn = document.getElementById('btnOnboardingGo');
            if (titleEl) titleEl.textContent = t(step.titleKey);
            if (descEl) descEl.textContent = t(step.descKey);
            if (countEl) {
                countEl.textContent = (LANG === 'fa'
                    ? ('گام ' + (onboardingStepIndex + 1) + ' از ' + steps.length)
                    : (LANG === 'tr'
                        ? ('Adım ' + (onboardingStepIndex + 1) + ' / ' + steps.length)
                        : ('Step ' + (onboardingStepIndex + 1) + ' of ' + steps.length)));
            }
            if (prog) {
                prog.innerHTML = steps.map(function (_s, i) {
                    var cls = 'onboarding-progress-dot';
                    if (i < onboardingStepIndex) cls += ' is-done';
                    if (i === onboardingStepIndex) cls += ' is-active';
                    return '<span class="' + cls + '"></span>';
                }).join('');
            }
            if (prevBtn) prevBtn.hidden = onboardingStepIndex === 0;
            if (goBtn) goBtn.style.display = step.page ? '' : 'none';
            if (nextBtn) {
                const last = onboardingStepIndex >= steps.length - 1;
                nextBtn.textContent = last ? t('onboarding_done') : t('onboarding_next');
                nextBtn.setAttribute('data-i18n', last ? 'onboarding_done' : 'onboarding_next');
            }
        }

        function bindOnboardingControlsOnce() {
            if (onboardingControlsBound) return;
            onboardingControlsBound = true;
            const later = document.getElementById('btnOnboardingLater');
            const closeBtn = document.getElementById('btnOnboardingClose');
            const prevBtn = document.getElementById('btnOnboardingPrev');
            const nextBtn = document.getElementById('btnOnboardingNext');
            const goBtn = document.getElementById('btnOnboardingGo');
            if (later) later.addEventListener('click', function () { dismissOnboardingTour(false); });
            if (closeBtn) closeBtn.addEventListener('click', function () { dismissOnboardingTour(false); });
            if (prevBtn) prevBtn.addEventListener('click', function () {
                onboardingStepIndex = Math.max(0, onboardingStepIndex - 1);
                renderOnboardingStep();
            });
            if (nextBtn) nextBtn.addEventListener('click', function () {
                const steps = getOnboardingSteps();
                if (onboardingStepIndex >= steps.length - 1) {
                    dismissOnboardingTour(true);
                    return;
                }
                onboardingStepIndex += 1;
                renderOnboardingStep();
            });
            if (goBtn) goBtn.addEventListener('click', function () {
                const step = getOnboardingSteps()[onboardingStepIndex];
                if (step && step.page && typeof showPage === 'function') {
                    try { showPage(step.page); } catch (_) {}
                    if (step.page === 'profile') {
                        try { location.hash = 'profile'; } catch (_) {}
                    }
                }
            });
        }

        function maybeShowOnboardingTour() {
            try {
                if (!currentUser) return;
                const seen = currentUser.settings && currentUser.settings.hasSeenOnboarding;
                if (seen) return;
                try {
                    if (sessionStorage.getItem('crm_onboarding_snooze') === '1') return;
                } catch (_) {}
                setTimeout(function () { showOnboardingTour(false); }, 700);
            } catch (_) {}
        }

        async function dismissOnboardingTour(markDone) {
            const modal = document.getElementById('onboardingTourModal');
            if (modal) modal.style.display = 'none';
            if (!markDone) {
                try { sessionStorage.setItem('crm_onboarding_snooze', '1'); } catch (_) {}
                return;
            }
            try { sessionStorage.removeItem('crm_onboarding_snooze'); } catch (_) {}
            try {
                const res = await apiFetch('/api/users/me', {
                    method: 'PATCH',
                    body: JSON.stringify({ settings: { hasSeenOnboarding: true } }),
                });
                if (res.ok && res.data) {
                    currentUser = Object.assign({}, currentUser || {}, res.data);
                    if (!currentUser.settings) currentUser.settings = {};
                    currentUser.settings.hasSeenOnboarding = true;
                } else if (currentUser) {
                    if (!currentUser.settings) currentUser.settings = {};
                    currentUser.settings.hasSeenOnboarding = true;
                }
            } catch (_) {
                if (currentUser) {
                    if (!currentUser.settings) currentUser.settings = {};
                    currentUser.settings.hasSeenOnboarding = true;
                }
            }
        }

        function showDashboardBootError() {
            const text = document.getElementById('dashboardBootText');
            const retry = document.getElementById('dashboardBootRetry');
            if (text) text.textContent = LANG === 'fa' ? 'ارتباط با سرور برقرار نشد. دوباره تلاش کنید.' : LANG === 'tr' ? 'Sunucuya bağlanılamadı. Tekrar deneyin.' : 'Could not connect to the server. Try again.';
            if (retry) {
                retry.hidden = false;
                retry.textContent = LANG === 'fa' ? 'تلاش دوباره' : LANG === 'tr' ? 'Tekrar dene' : 'Try again';
                retry.onclick = function () { window.location.reload(); };
            }
        }

        /** بازیابی نشست از کوکی httpOnly — همیشه اجرا می‌شود (نه فقط وقتی token در حافظه باشد). */
        async function restoreSessionFromServer(attempt) {
            const tryN = attempt || 0;
            document.documentElement.classList.add('auth-verifying');
            try {
                // softAuth: روی 401، on401 سراسری را صدا نزن (جلوگیری از double-redirect)
                let res = await apiFetch('/api/auth/me', { softAuth: true });
                if (!res.ok && tryN === 0) {
                    // فقط روی 401 واقعی Bearer کهنه را دور بریز — خطای موقت/HTML/۵xx توکن تازهٔ ورود را پاک نکند
                    if (res.status === 401) {
                        persistAuthToken(null);
                    }
                    res = await apiFetch('/api/auth/me', { softAuth: true });
                }
                if (res.status === 401) {
                    persistAuthToken(null);
                    redirectToLoginPage({ reauth: true });
                    return;
                }
                const userOk = !!(res.ok && res.data && (res.data.id || res.data.email));
                if (!userOk) {
                    const transient =
                        res.status === 429 ||
                        !res.status ||
                        res.status >= 500 ||
                        /HTML|JSON|اتصال|Cloudflare|proxy|timeout|timed out|شبکه/i.test(String(res.error || ''));
                    if (transient && tryN < 3) {
                        setTimeout(function () { restoreSessionFromServer(tryN + 1); }, 700 * (tryN + 1));
                        return;
                    }
                    if (transient) {
                        showDashboardBootError();
                        console.warn('restoreSession: transient auth failure', res.status, res.error);
                        if (typeof toast === 'function') {
                            toast(LANG === 'fa'
                                ? 'ارتباط با سرور برقرار نشد. صفحه را رفرش کنید.'
                                : 'Could not verify session. Refresh the page.', true);
                        }
                        document.documentElement.classList.remove('auth-verifying');
                        return;
                    }
                    persistAuthToken(null);
                    redirectToLoginPage({ reauth: true });
                    return;
                }
                const u = res.data;
                if (u.token) persistAuthToken(u.token);
                currentUser = u;
                setUserDisplay(u);
                if (u.tenant && u.tenant.locked && typeof showTenantPaywall === 'function') {
                    showTenantPaywall(u.tenant);
                }
                if (window.LoginBootstrap && typeof window.LoginBootstrap.setAuthenticated === 'function') {
                    window.LoginBootstrap.setAuthenticated();
                } else {
                    document.documentElement.classList.add('auth-has-token');
                }
                try {
                    await runAfterAuthReady();
                } catch (e) { console.error('Post-me init:', e); }
                const appEl = document.getElementById('app');
                if (appEl && currentUser) {
                    appEl.classList.add('show', 'app-ready');
                    appEl.classList.remove('app-loading');
                    appEl.setAttribute('aria-busy', 'false');
                    const boot = document.getElementById('dashboardBoot');
                    if (boot) boot.hidden = true;
                }
            } catch (e) {
                console.error('restoreSession:', e);
                if (tryN < 3) {
                    setTimeout(function () { restoreSessionFromServer(tryN + 1); }, 700 * (tryN + 1));
                    return;
                }
                if (typeof toast === 'function') {
                    toast(LANG === 'fa'
                        ? 'ارتباط با سرور برقرار نشد. صفحه را رفرش کنید.'
                        : 'Could not verify session. Refresh the page.', true);
                }
                showDashboardBootError();
            } finally {
                document.documentElement.classList.remove('auth-verifying');
            }
        }

        restoreSessionFromServer();
