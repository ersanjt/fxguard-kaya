/**
 * API Router — aggregates all /api endpoints
 * @owner   Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see     docs/CODEBASE-MAP.md §۴.۱
 */
const express = require('express');
const crypto = require('crypto');
const { authMiddleware, optionalAuthMiddleware, requireSection } = require('../middleware/auth');
const { createWebhookAuth, gatewayTenantIdFromHeaders } = require('../middleware/webhookAuth');
const { processIncomingMessage } = require('../services/incomingMessage');
const { resolveInboundTenant, runInboundWithTenant, pickHeaderSlug } = require('../lib/inboundTenant');
const {
    transformCloudWebhookEntry,
    downloadMedia,
    isConfigured: isCloudApiConfigured,
} = require('../lib/whatsappCloudApi');
const { applyCloudDeliveryStatus } = require('../lib/cloudDeliveryStatus');
const { matchesCloudVerifyToken } = require('../lib/whatsappConnectionLoader');
const models = require('../models');
const { Message } = models;
const { createContactRouter } = require('./contact');
const { createBillingRouter } = require('./billing');
const { createGatewayRouter } = require('./gateway');
const { sendAdminSecurityAlert } = require('../services/adminAlertService');
const { notifySystemEvent } = require('../services/systemEventNotifier');
const { getPanelSettings } = require('../services/panelSettingsLoader');
const { getAndroidUpdateSource } = require('../lib/staffAppInstall');
const { publicSelfServeConfig, requestHostname } = require('../lib/tenantHost');
const { createTenantsRouter } = require('./tenants');

const authRoutes = require('./auth');
const userRoutes = require('./users');
const conversationRoutes = require('./conversations');
const departmentRoutes = require('./departments');
const analyticsRoutes = require('./analytics');
const customerRoutes = require('./customers');
const branchRoutes = require('./branches');
const supervisionRoutes = require('./supervision');
const taskRoutes = require('./tasks');
const processRoutes = require('./processes');
const clinicRoutes = require('./clinic');
const tagsRoutes = require('./tags');
const templatesRoutes = require('./templates');
const fileTemplatesRoutes = require('./fileTemplates');
const bulkRoutes = require('./bulk');
const accessGrantsRoutes = require('./accessGrants');
const customersImportRoutes = require('./customersImport');
const createTicketsRouter = require('./tickets');
const uploadRoutes = require('./upload');
const ratesRoutes = require('./rates');
const servicesRoutes = require('./services');
const exchangeRoutes = require('./exchange');
const whatsappRoutes = require('./whatsapp');
const announcementsRoutes = require('./announcements');
const createInternalRouter = require('./internal');
const devicesRoutes = require('./devices');
const companyEmailsRoutes = require('./companyEmails');
const panelSettingsRoutes = require('./panelSettings');
// موتور عمومی (ماژول‌ساز/فرم‌ساز)، قالب‌های صنعت و نوبت‌دهی
const customObjectsRoutes = require('./customObjects');
const fieldDefinitionsRoutes = require('./fieldDefinitions');
const recordsRoutes = require('./records');
const industryTemplatesRoutes = require('./industryTemplates');
const appointmentsRoutes = require('./appointments');
const bookableServicesRoutes = require('./bookableServices');
const { createSystemStatusRouter } = require('./systemStatus');
const { getProfileImage } = require('./profileImage');

function getCloudWebhookAppSecret() {
    return require('../lib/cloudAppSecret').getCloudAppSecret();
}

function extractMetaSignature(req) {
    const signature = req.get('x-hub-signature-256') || req.get('X-Hub-Signature-256') || '';
    return String(signature).trim();
}

function isValidMetaSignature(req) {
    const appSecret = getCloudWebhookAppSecret();
    if (!appSecret || !req.rawBody || !Buffer.isBuffer(req.rawBody)) return false;

    const received = extractMetaSignature(req);
    if (!received || !received.startsWith('sha256=')) return false;

    const expectedHex = crypto.createHmac('sha256', appSecret).update(req.rawBody).digest('hex');
    const expected = Buffer.from(`sha256=${expectedHex}`, 'utf8');
    const actual = Buffer.from(received, 'utf8');
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
}

function createApiRouter(io, getRabbitChannel, redisClient, logger) {
    const apiRouter = express.Router();
    const webhookAuth = createWebhookAuth(logger);
    const { router: gatewayRouter } = createGatewayRouter(logger);

    apiRouter.use((req, res, next) => {
        if (req.method === 'GET' && req.path === '/profile-image') return next();
        if (req.method === 'GET' && /^\/customers\/[0-9a-f-]{36}\/avatar$/i.test(req.path)) return next();
        res.setHeader('Content-Type', 'application/json');
        next();
    });

    apiRouter.get('/ping', (req, res) => {
        res.json({ ok: true, message: 'API در دسترس است' });
    });

    apiRouter.get('/profile-image', authMiddleware, getProfileImage);

    /**
     * پایهٔ https عمومی برای ساخت URL APK وقتی BACKEND_PUBLIC_URL در .env نیست یا http است.
     * (پشت nginx معمولاً X-Forwarded-Proto / Host ست است؛ server.js: trust proxy)
     */
    function httpsPublicBaseFromReq(req) {
        if (!req || typeof req.get !== 'function') return null;
        const host = (req.get('x-forwarded-host') || req.get('host') || '')
            .toString()
            .split(',')[0]
            .trim()
            .replace(/\/$/, '')
            .replace(/^https?:\/\//i, '');
        if (!host) return null;
        const xfProto = (req.get('x-forwarded-proto') || '').toString().split(',')[0].trim().toLowerCase();
        const isHttps = xfProto === 'https' || req.secure === true;
        if (!isHttps) return null;
        return `https://${host}`;
    }

    function resolveAndroidApkUrl(raw, req) {
        const u = String(raw || '').trim();
        if (!u) return null;
        if (/^https:\/\//i.test(u)) return u.slice(0, 2048);
        /* مسیر نسبی روی همین بک‌اند — ترجیح با BACKEND_PUBLIC_URL=https، وگرنا از Host درخواست */
        if (u.startsWith('/uploads/')) {
            let base = String(process.env.BACKEND_PUBLIC_URL || '').trim().replace(/\/$/, '');
            if (!/^https:\/\//i.test(base)) {
                base = httpsPublicBaseFromReq(req) || '';
            }
            if (!/^https:\/\//i.test(base)) return null;
            const path = u.startsWith('/') ? u : '/' + u;
            return (base + path).slice(0, 2048);
        }
        return null;
    }

    function parseAndroidAppUpdate(req) {
        const src = getAndroidUpdateSource();
        const code = src.versionCode;
        const name = src.versionName;
        const apkUrl = resolveAndroidApkUrl(src.rawUrl, req);
        if (!Number.isFinite(code) || code < 1 || !apkUrl || !name) return null;
        const notes = String(process.env.ANDROID_APP_RELEASE_NOTES || '').trim().slice(0, 4000);
        const mandatory = process.env.ANDROID_APP_UPDATE_MANDATORY === 'true' || process.env.ANDROID_APP_UPDATE_MANDATORY === '1';
        return {
            versionCode: code,
            versionName: name,
            apkUrl,
            releaseNotes: notes || null,
            mandatory
        };
    }

    apiRouter.get('/config', optionalAuthMiddleware, (req, res) => {
        const supportUrl = process.env.SUPPORT_URL || null;
        const supportEmail = process.env.SUPPORT_EMAIL || null;
        const supportLink = supportUrl || (supportEmail ? 'mailto:' + supportEmail : null);
        const androidAppUpdate = parseAndroidAppUpdate(req);
        function parseIce() {
            const raw = (process.env.WEBRTC_ICE_SERVERS || '').trim();
            if (!raw) return null;
            try {
                if (raw.startsWith('[')) return JSON.parse(raw);
            } catch (_) {}
            return raw.split(';').map(function (part) {
                const bits = part.split('|').map(function (s) { return s.trim(); }).filter(Boolean);
                if (!bits[0]) return null;
                const entry = { urls: bits[0] };
                if (bits[1]) entry.username = bits[1];
                if (bits[2]) entry.credential = bits[2];
                return entry;
            }).filter(Boolean);
        }
        res.json({
            timezone: process.env.APP_TIMEZONE || 'Europe/Istanbul',
            supportUrl: supportLink,
            androidAppUpdate,
            // TURN credentials only for authenticated staff (internal WebRTC)
            webrtcIceServers: req.user ? parseIce() : null,
            selfServe: publicSelfServeConfig(process.env, requestHostname(req)),
            tenant: req.tenant && !req.tenant.isPlatform
                ? {
                    slug: req.tenant.slug,
                    status: req.tenant.status,
                    trialEndsAt: req.tenant.trialEndsAt,
                    planTier: req.tenant.planTier,
                    missing: !!req.tenant.missing,
                }
                : null
        });
    });

    // گزارش خطاهای فرانت‌اند (landing/dashboard)
    apiRouter.post('/client-errors', optionalAuthMiddleware, async (req, res) => {
        try {
            const body = req.body || {};
            const message = (body.message || '').toString().trim();
            if (!message) return res.status(400).json({ error: 'message is required' });
            const pageUrl = (body.pageUrl || '').toString().slice(0, 500);
            const source = (body.source || '').toString().slice(0, 500);
            const stack = (body.stack || '').toString().slice(0, 3000);
            const eventType = (body.eventType || 'error').toString().slice(0, 80);
            const clientIp = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
            const ua = (req.get && req.get('user-agent')) || null;
            const payload = {
                ip: clientIp,
                userAgent: ua,
                pageUrl,
                path: source || pageUrl,
                errorMessage: `${eventType}: ${message}${stack ? '\n' + stack : ''}`
            };
            if (!req.userId) {
                logger.warn('anonymous client error ignored for admin alert', payload);
                return res.json({ ok: true });
            }
            const panelSettings = await getPanelSettings();
            await sendAdminSecurityAlert('frontend_error', payload, { settings: panelSettings });
            return res.json({ ok: true });
        } catch (_) {
            return res.json({ ok: true });
        }
    });

    apiRouter.use('/', createContactRouter(logger));
    apiRouter.use('/', createBillingRouter(logger));
    apiRouter.use('/', createTenantsRouter(logger));
    apiRouter.use('/', gatewayRouter);

    apiRouter.use('/auth', authRoutes);
    apiRouter.use('/devices', authMiddleware, devicesRoutes);
    apiRouter.use('/users', authMiddleware, userRoutes);
    apiRouter.use('/conversations', authMiddleware, conversationRoutes);
    apiRouter.use('/departments', authMiddleware, departmentRoutes);
    apiRouter.use('/analytics', authMiddleware, analyticsRoutes);
    apiRouter.use('/customers', authMiddleware, customerRoutes);
    apiRouter.use('/tags', authMiddleware, tagsRoutes);
    apiRouter.use('/message-templates', authMiddleware, templatesRoutes);
    apiRouter.use('/file-templates', authMiddleware, fileTemplatesRoutes);
    apiRouter.use('/bulk', authMiddleware, bulkRoutes);
    apiRouter.use('/access-grants', authMiddleware, accessGrantsRoutes);
    apiRouter.use('/customers/import', authMiddleware, customersImportRoutes);
    apiRouter.use('/tickets', authMiddleware, requireSection('tickets'), createTicketsRouter(io));
    apiRouter.use('/branches', authMiddleware, branchRoutes);
    apiRouter.use('/supervision', authMiddleware, supervisionRoutes);
    apiRouter.use('/tasks', authMiddleware, requireSection('tasks'), taskRoutes);
    apiRouter.use('/processes', authMiddleware, processRoutes);
    apiRouter.use('/clinic', authMiddleware, requireSection('clinic'), clinicRoutes);
    apiRouter.use('/upload', authMiddleware, uploadRoutes);
    apiRouter.use('/rates', authMiddleware, ratesRoutes);
    apiRouter.use('/services', authMiddleware, servicesRoutes);
    apiRouter.use('/exchange', authMiddleware, exchangeRoutes);
    apiRouter.use('/fx-accounting', authMiddleware, require('./fxAccounting'));
    apiRouter.use('/whatsapp', authMiddleware, whatsappRoutes);
    apiRouter.use('/announcements', authMiddleware, requireSection('announcements'), announcementsRoutes);
    apiRouter.use('/internal', authMiddleware, requireSection('internal_chat'), createInternalRouter(io));
    apiRouter.use('/panel-settings', panelSettingsRoutes);
    apiRouter.use('/company-emails', authMiddleware, companyEmailsRoutes);
    apiRouter.use('/objects', authMiddleware, customObjectsRoutes);
    apiRouter.use('/fields', authMiddleware, fieldDefinitionsRoutes);
    apiRouter.use('/records', authMiddleware, requireSection('records'), recordsRoutes);
    apiRouter.use('/industry-templates', authMiddleware, industryTemplatesRoutes);
    apiRouter.use('/appointments', authMiddleware, requireSection('appointments'), appointmentsRoutes);
    apiRouter.use('/bookable-services', authMiddleware, bookableServicesRoutes);
    apiRouter.use(
        '/system-status',
        authMiddleware,
        createSystemStatusRouter({ redisClient, getRabbitChannel })
    );

    // بدنه با express.json در server.js (WEBHOOK_BODY_LIMIT، پیش‌فرض 25mb) پارس شده
    apiRouter.post('/webhook/incoming-message', webhookAuth, async (req, res) => {
        const body = req.body;
        if (!body || typeof body !== 'object') {
            return res.status(400).json({ error: 'Invalid payload' });
        }
        if (body.from !== undefined && typeof body.from !== 'string') {
            return res.status(400).json({ error: 'Invalid payload: from must be string' });
        }
        // سازمان مقصد قبل از هر persist — پیام هرگز در سازمان اشتباه ذخیره نشود
        const gatewayTenantId = gatewayTenantIdFromHeaders(req);
        if (gatewayTenantId && (!req.tenant || String(req.tenant.id || '') !== gatewayTenantId)) {
            return res.status(401).json({ error: 'Unauthorized' });
        }
        let inbound;
        try {
            inbound = await resolveInboundTenant({
                headerSlug: pickHeaderSlug(req.headers),
                payloadSlug: body.tenantSlug,
                reqTenant: req.tenant,
                gatewayTenant: gatewayTenantId ? req.tenant : null,
            });
        } catch (err) {
            logger.error('Webhook tenant resolve error:', err);
            return res.status(500).json({ error: 'Internal server error' });
        }
        if (!inbound.ok) {
            logger.warn('Webhook rejected: tenant not resolvable', { reason: inbound.error, slug: inbound.slug });
            return res.status(400).json({ error: 'Unknown tenant' });
        }
        const rabbitChannel = typeof getRabbitChannel === 'function' ? getRabbitChannel() : getRabbitChannel;
        runInboundWithTenant(inbound.tenant, () =>
            processIncomingMessage(body, { io, rabbitChannel, redisClient, logger })
        )
            .then(() => res.json({ ok: true }))
            .catch(err => {
                logger.error('Webhook process error:', err);
                res.status(500).json({ error: 'Internal server error' });
            });
    });

    // WhatsApp Cloud API — verification (Meta)
    apiRouter.get('/webhook/whatsapp-cloud', async (req, res) => {
        const mode = req.query['hub.mode'];
        const token = req.query['hub.verify_token'];
        const challenge = req.query['hub.challenge'];
        if (mode === 'subscribe' && (await matchesCloudVerifyToken(token))) {
            return res.type('text/plain').send(challenge || '');
        }
        res.status(403).send('Verification failed');
    });

    // WhatsApp Cloud API — incoming messages from Meta
    apiRouter.post('/webhook/whatsapp-cloud', express.json({
        limit: '1mb',
        verify: (req, _res, buf) => {
            req.rawBody = Buffer.from(buf);
        }
    }), async (req, res) => {
        try {
            if (!(await isCloudApiConfigured())) return res.status(404).send('Cloud API not configured');
            if (!getCloudWebhookAppSecret()) {
                logger.error('Cloud webhook rejected: WHATSAPP_CLOUD_APP_SECRET is not configured');
                return res.status(503).send('Webhook secret is not configured');
            }
            if (!isValidMetaSignature(req)) {
                logger.warn('Cloud webhook rejected: invalid Meta signature');
                return res.status(401).send('Invalid signature');
            }
            const body = req.body;
            if (!body || body.object !== 'whatsapp_business_account') return res.status(200).send('ok');
            const { Customer } = models;
            const entries = body.entry || [];
            for (const entry of entries) {
                const { messages: internalMessages, contacts: contactSyncs, events: cloudEvents } =
                    transformCloudWebhookEntry(entry);

                for (const evt of cloudEvents) {
                    if (evt.type === 'message_status') {
                        const inbound = await resolveInboundTenant({
                            reqTenant: req.tenant,
                            phoneNumberId: evt.phoneNumberId,
                        });
                        if (!inbound.ok) {
                            logger.warn('Cloud status skipped: phone number is not mapped to a tenant', {
                                slug: inbound.slug,
                            });
                            continue;
                        }
                        await runInboundWithTenant(inbound.tenant, () =>
                            applyCloudDeliveryStatus({
                                Message,
                                io,
                                whatsappId: evt.whatsappId,
                                status: evt.status,
                                errors: evt.errors,
                            })
                        );
                        continue;
                    }
                    if (evt.type === 'history_error') {
                        logger.warn('Cloud coexistence history declined or failed', {
                            phoneNumberId: evt.phoneNumberId,
                            errors: evt.errors,
                        });
                    } else if (evt.type === 'history_progress' && Number(evt.progress) === 100) {
                        logger.info('Cloud coexistence history sync complete', {
                            phoneNumberId: evt.phoneNumberId,
                            phase: evt.phase,
                        });
                    } else if (evt.type === 'account_update') {
                        logger.info('Cloud account_update', {
                            phoneNumberId: evt.phoneNumberId,
                            event: evt.event,
                        });
                    }
                }

                for (const contactEvt of contactSyncs) {
                    const inbound = await resolveInboundTenant({
                        reqTenant: req.tenant,
                        phoneNumberId: contactEvt.phoneNumberId,
                    });
                    if (!inbound.ok) {
                        logger.warn('Cloud contact sync skipped: phone number is not mapped to a tenant', {
                            slug: inbound.slug,
                        });
                        continue;
                    }
                    if (contactEvt.action === 'remove') {
                        logger.info('Cloud coexistence contact remove ignored (CRM keeps history)', {
                            phone: contactEvt.phone,
                        });
                        continue;
                    }
                    const displayName =
                        String(contactEvt.fullName || contactEvt.firstName || contactEvt.username || '').trim() ||
                        null;
                    await runInboundWithTenant(inbound.tenant, async () => {
                        const [customer, created] = await Customer.findOrCreate({
                            where: { phone: contactEvt.phone },
                            defaults: {
                                name: displayName,
                                source: 'whatsapp',
                            },
                        });
                        if (!created && displayName) {
                            const current = String(customer.name || '').trim();
                            if (!current || current === contactEvt.phone) {
                                await customer.update({ name: displayName });
                            }
                        }
                    });
                }

                for (const msgData of internalMessages) {
                    const inbound = await resolveInboundTenant({
                        reqTenant: req.tenant,
                        phoneNumberId: msgData.phoneNumberId,
                    });
                    if (!inbound.ok) {
                        logger.warn('Cloud webhook skipped: phone number is not mapped to a tenant', {
                            slug: inbound.slug,
                        });
                        continue;
                    }
                    if (msgData._cloudMediaId) {
                        try {
                            const downloaded = await downloadMedia(msgData._cloudMediaId);
                            msgData.media = { data: downloaded.data, mimetype: downloaded.mimetype };
                        } catch (dlErr) {
                            logger.warn('Cloud API media download failed', { mediaId: msgData._cloudMediaId, error: dlErr?.message });
                        }
                        delete msgData._cloudMediaId;
                    }
                    const rabbitChannel = typeof getRabbitChannel === 'function' ? getRabbitChannel() : getRabbitChannel;
                    await runInboundWithTenant(inbound.tenant, () =>
                        processIncomingMessage(msgData, { io, rabbitChannel, redisClient, logger })
                    );
                }
            }
            res.status(200).send('ok');
        } catch (err) {
            logger.error('Cloud webhook error:', err);
            if (!res.headersSent) res.status(500).send('processing_error');
        }
    });

    // اطلاع‌رسانی از gateway هنگام قطع/وصل واتساپ → هشدار تلگرام + قفل داده در تعویض شماره
    apiRouter.post('/webhook/gateway-status', webhookAuth, express.json({ limit: '32kb' }), async (req, res) => {
        try {
            const { event, reason, number } = req.body || {};
            const { isSelfServeTenant } = require('../lib/tenantGateway');
            if (isSelfServeTenant(req.tenant)) {
                // هشدار تلگرام و قفل دادهٔ قدیمی مال پنل سکوست؛ برای Gateway سازمان فقط لاگ
                logger.info('Tenant gateway status', { tenant: req.tenant.slug, event, reason: reason || null });
                return res.json({ ok: true });
            }
            if (event === 'disconnected') {
                const msg = reason === 'logged_out'
                    ? '❌ واتساپ Logout شد — سشن منقضی. وارد داشبورد شوید و QR جدید را اسکن کنید.'
                    : `⚠️ واتساپ قطع شد (دلیل: ${reason || 'نامشخص'}). اتصال مجدد خودکار در حال اجرا.`;
                notifySystemEvent('system', '🔌 WhatsApp Gateway Disconnected', {
                    reason: reason || 'unknown',
                    action: reason === 'logged_out' ? 'scan_new_qr' : 'auto_reconnect',
                    message: msg,
                }).catch(() => {});
                logger.warn('Gateway status webhook: disconnected', { reason });
            } else if (event === 'ready') {
                try {
                    const { handleGatewayNumberReady } = require('../services/legacyCrmLockdown');
                    const result = await handleGatewayNumberReady(number, { reason: 'gateway_ready' });
                    if (result.changed && result.lockdown) {
                        notifySystemEvent('system', '🔒 قفل دادهٔ قبلی پس از تعویض شماره واتساپ', {
                            previous: result.previous,
                            number: result.number,
                            conversationsUpdated: result.lockdown.conversationsUpdated,
                            customersUpdated: result.lockdown.customersUpdated,
                            message: 'مکالمات و مشتریان قبلی فقط برای ادمین سطح بالا قابل مشاهده‌اند مگر دسترسی اعطا شود.',
                        }).catch(() => {});
                        logger.warn('Gateway ready: number changed, legacy CRM locked', result);
                    } else {
                        // باز کردن همه را اینجا انجام نده — فقط با همگام‌سازی چت‌های همین شماره
                        logger.info('Gateway status webhook: ready', {
                            number: result.number || number,
                            changed: !!result.changed,
                        });
                    }
                } catch (lockErr) {
                    logger.warn('Gateway ready lockdown check failed', { error: lockErr?.message });
                }
            }
            res.json({ ok: true });
        } catch (e) {
            res.json({ ok: true });
        }
    });

    // بدنهٔ JSON؛ مسیرهای /webhook از json سراسری معافند
    apiRouter.post('/webhook/message-status', webhookAuth, express.json({ limit: '512kb' }), async (req, res, next) => {
        try {
            const { messageId, status } = req.body || {};
            if (!messageId) return res.json({ ok: true });
            const statusMap = { server: 'sent', device: 'delivered', read: 'read', played: 'read', error: 'failed', pending: 'pending' };
            const dbStatus = statusMap[status] || null;
            if (!dbStatus) return res.json({ ok: true });
            const [updated] = await Message.update(
                { status: dbStatus },
                { where: { whatsappId: messageId, direction: 'outgoing' } }
            );
            if (updated > 0) {
                const msg = await Message.findOne({ where: { whatsappId: messageId }, attributes: ['id', 'conversationId', 'status'] });
                if (msg) {
                    io.to(`conversation_${msg.conversationId}`).emit('message_status_updated', { messageId: msg.id, conversationId: msg.conversationId, status: msg.status });
                }
            }
            res.json({ ok: true });
        } catch (err) {
            logger.error('Message status webhook error:', err);
            next(err);
        }
    });

    apiRouter.use((req, res) => {
        res.status(404).json({ error: 'مسیر API یافت نشد', path: req.path });
    });

    return apiRouter;
}

module.exports = { createApiRouter };
