/**
 * HTTP client for WhatsApp Gateway — تنظیمات از پنل یا .env
 * اگر WhatsApp Cloud API تنظیم شده باشد، ارسال پیام از طریق Meta انجام می‌شود
 * با چند شماره: زنجیره Failover از services/whatsappNumbers
 */
const axios = require('axios');
const whatsappCloud = require('./whatsappCloudApi');
const { getWhatsappConnectionConfig } = require('./whatsappConnectionLoader');
const {
    buildTemplatePayload,
    isMetaReengagementError,
} = require('./whatsappOutboundPolicy');
const { isLikelyWhatsAppLid, isGroupJid } = require('./phoneUtils');

/** برای سازگاری — مقدار پیش‌فرض env */
function getDefaultGatewayUrl() {
    return (process.env.GATEWAY_URL || 'http://localhost:3001').replace(/\/$/, '');
}

function getGatewayHeadersFromConfig(cfg) {
    const headers = { 'Content-Type': 'application/json' };
    const secret = (cfg?.gatewayApiSecret || '').trim();
    if (secret) headers['X-Gateway-Secret'] = secret;
    try {
        const { getCurrentTenant } = require('./tenantContext');
        const tenant = getCurrentTenant();
        if (tenant && tenant.slug) headers['x-tenant-slug'] = String(tenant.slug);
    } catch (_) {
        /* زمینهٔ سازمان نیست */
    }
    return headers;
}

/** بدون آدرس یعنی این پنل Gateway ندارد؛ نباید به Gateway پیش‌فرض سرور (مال سکو) برود. */
function gatewayBaseUrl(cfg) {
    const url = String((cfg && cfg.gatewayUrl) || '').trim().replace(/\/$/, '');
    if (url) return url;
    const err = new Error('Gateway (QR) برای این پنل فعال نیست');
    err.code = 'GATEWAY_NOT_CONFIGURED';
    throw err;
}

async function gatewayGet(path, options = {}) {
    const cfg = options.cfg || (await getWhatsappConnectionConfig());
    return axios.get(gatewayBaseUrl(cfg) + path, {
        timeout: options.timeout || 5000,
        headers: getGatewayHeadersFromConfig(cfg),
    });
}

async function gatewayPost(path, data, options = {}) {
    const cfg = options.cfg || (await getWhatsappConnectionConfig());
    return axios.post(gatewayBaseUrl(cfg) + path, data, {
        timeout: options.timeout || 10000,
        headers: getGatewayHeadersFromConfig(cfg),
    });
}

async function sendCloudMessage(payload, cfg) {
    try {
        const res = await whatsappCloud.sendMessage(payload, cfg);
        return { data: { messageId: res.messageId, viaTemplate: !!payload.templateName } };
    } catch (err) {
        if (!payload.replyTo && !payload.templateName && !payload.media && isMetaReengagementError(err)) {
            const tplPayload = buildTemplatePayload(payload, payload.message, cfg);
            if (tplPayload) {
                const res = await whatsappCloud.sendMessage(tplPayload, cfg);
                return { data: { messageId: res.messageId, viaTemplate: true, retriedAsTemplate: true } };
            }
        }
        throw err;
    }
}

/** PTT voice notes need Gateway (sendAudioAsVoice); Cloud API only sends plain audio files. */
function isVoiceOutboundPayload(payload) {
    const media = payload?.media;
    if (!media) return false;
    if (media.sendAsVoice) return true;
    const mime = String(media.mimetype || media.type || '').toLowerCase();
    return mime.startsWith('audio/') && (mime.includes('ogg') || mime.includes('opus') || media.type === 'audio');
}

/** Gateway process is up and the WhatsApp Web session for this slot is logged in. */
async function isGatewaySessionReady(cfg) {
    try {
        const r = await gatewayGet('/api/status', { timeout: 4000, cfg });
        const data = r.data || {};
        return data.whatsapp === true || data.status === 'ready';
    } catch (_) {
        return false;
    }
}

/**
 * ارسال با یک کانفیگ مشخص (یک اسلات شماره)
 */
async function sendWhatsAppMessageWithConfig(payload, cfg, options = {}) {
    const cloudOk = cfg.cloudEnabled && cfg.cloudAccessToken && cfg.cloudPhoneNumberId;
    const mode = cfg.connectionMode || 'cloud_first';
    const wantsTemplate = !!(payload?.templateName);
    const gwOk = cfg.gatewayEnabled !== false && !!cfg.gatewayUrl;
    const isVoice = isVoiceOutboundPayload(payload);
    const toStr = String(payload?.to || '');
    const forceGateway = isGroupJid(toStr) || isLikelyWhatsAppLid(toStr) || /@lid\b/i.test(toStr);
    const gwOpts = isVoice
        ? { ...options, cfg, timeout: Math.max(Number(options.timeout) || 0, 45000) }
        : { ...options, cfg };

    async function postGateway() {
        return gatewayPost('/api/send-message', payload, gwOpts);
    }

    async function gatewayIfReady(cloudErr) {
        if (cloudErr && require('./deliveryOutcome').isAmbiguousDeliveryError(cloudErr)) throw cloudErr;
        if (gwOk && (await isGatewaySessionReady(cfg))) return postGateway();
        if (cloudErr) throw cloudErr;
        return postGateway();
    }

    // A reply belongs to its original provider. Failover must not strip its context.
    if (payload.replyTo) {
        if (payload.templateName) throw new Error('ریپلای را نمی‌توان به پیام قالب تبدیل کرد.');
        if (String(payload.replyTo).startsWith('wamid.')) {
            if (!cloudOk || forceGateway) throw new Error('اتصال اصلی این پیام برای ریپلای در دسترس نیست.');
            return sendCloudMessage(payload, cfg);
        }
        if (!gwOk) throw new Error('اتصال واتساپ اصلی برای ریپلای در دسترس نیست.');
        return postGateway();
    }

    if (wantsTemplate) {
        if (!cloudOk) throw new Error('Cloud API template send requires Meta Cloud configuration');
        return sendCloudMessage(payload, cfg);
    }

    // LID/group still require the QR session. Voice notes use the same channel as text,
    // so a Cloud chat is not blocked by a disconnected Gateway.
    if (forceGateway && gwOk) {
        return postGateway();
    }
    if (forceGateway && !gwOk) {
        throw new Error('این مخاطب شناسهٔ واتساپ (LID/گروه) دارد و فقط از طریق Gateway قابل ارسال است');
    }

    if (mode === 'gateway') {
        if (isVoice && cloudOk && !(await isGatewaySessionReady(cfg))) {
            return sendCloudMessage(payload, cfg);
        }
        return postGateway();
    }
    if (mode === 'cloud_first') {
        if (cloudOk) {
            try {
                return await sendCloudMessage(payload, cfg);
            } catch (cloudErr) {
                return gatewayIfReady(cloudErr);
            }
        }
        return postGateway();
    }
    if (mode === 'cloud') {
        if (cloudOk) {
            try {
                return await sendCloudMessage(payload, cfg);
            } catch (cloudErr) {
                return gatewayIfReady(cloudErr);
            }
        }
        if (gwOk) return postGateway();
        throw new Error('WhatsApp Cloud API not configured');
    }
    return postGateway();
}

/**
 * ارسال پیام واتساپ — بر اساس connectionMode و در صورت وجود، Failover چندشماره
 * @param {object} payload - { to, message, media?, replyTo? }
 * @param {object} [options]
 * @param {string} [options.preferredNumberId] - ترجیح اسلات خاص (sticky)
 * @returns {Promise<{data: {messageId: string, viaNumberId?: string, viaSlotKey?: string}}>}
 */
async function sendWhatsAppMessage(payload, options = {}) {
    let chain;
    let markResult = async () => {};
    try {
        const numbersSvc = require('../services/whatsappNumbers');
        chain = await numbersSvc.resolveOutboundNumberChain({
            preferredNumberId: options.replyNumberId || options.preferredNumberId || payload?.preferredNumberId || null,
        });
        markResult = numbersSvc.markNumberResult;
    } catch (_) {
        const cfg = await getWhatsappConnectionConfig();
        chain = [{ cfg, number: null }];
    }

    let lastErr = null;
    if (payload?.replyTo) {
        // Only the source number may reply. Legacy messages stay on the default
        // number rather than trying other business identities after a failure.
        chain = options.replyNumberId
            ? chain.filter(entry => entry.number && entry.number.id === options.replyNumberId)
            : chain.slice(0, 1);
        if (!chain.length) throw new Error('شماره اصلی پیام برای ریپلای در دسترس نیست.');
    }
    for (let i = 0; i < chain.length; i += 1) {
        const entry = chain[i];
        const numberId = entry.number && entry.number.id;
        try {
            const result = await sendWhatsAppMessageWithConfig(payload, entry.cfg, options);
            await markResult(numberId, { ok: true });
            if (result && result.data) {
                result.data.viaNumberId = numberId || undefined;
                result.data.viaSlotKey = entry.cfg._slotKey || undefined;
                result.data.viaRole = entry.cfg._role || undefined;
                if (i > 0) result.data.failedOver = true;
            }
            return result;
        } catch (err) {
            lastErr = err;
            await markResult(numberId, { ok: false, error: err.message || String(err) });
            if (require('./deliveryOutcome').isAmbiguousDeliveryError(err)) throw err;
        }
    }
    throw lastErr || new Error('WhatsApp send failed');
}

/** async — آیا Cloud API فعال است؟ */
async function isCloudApiConfigured() {
    return whatsappCloud.isConfigured();
}

/** برای سازگاری — GATEWAY_URL پیش‌فرض (sync) */
const GATEWAY_URL = getDefaultGatewayUrl();

module.exports = {
    GATEWAY_URL,
    getGatewayHeaders: (cfg) => getGatewayHeadersFromConfig(cfg || {}),
    gatewayGet,
    gatewayPost,
    sendWhatsAppMessage,
    sendWhatsAppMessageWithConfig,
    isCloudApiConfigured,
    getWhatsappConnectionConfig,
};
