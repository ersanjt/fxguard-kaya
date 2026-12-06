/**
 * FXGuard — customer-owned transactional mail and separate platform identity.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
const { getCurrentTenant, tenantAls, isPlatformTenant } = require('../lib/tenantContext');
const { tenantLoginUrl, tenantBaseHost, envFlagOn } = require('../lib/tenantHost');

function escape(value) {
    return String(value == null ? '' : value).replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
}
function httpsUrl(value, base) {
    try {
        const u = new URL(value, base);
        return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
    } catch (_) {
        return '';
    }
}
function panelUrl(env = process.env) {
    const tenant = getCurrentTenant();
    if (tenant && !isPlatformTenant(tenant)) return tenantLoginUrl(tenant.slug, env);
    if (envFlagOn(env.SELF_SERVE_SIGNUP) && env.CUSTOMER_PANEL_EMAIL !== 'true')
        return 'https://' + tenantBaseHost(env) + '/login';
    return (
        [env.EMAIL_PANEL_URL, env.BACKEND_PUBLIC_URL, env.PANEL_URL, env.FRONTEND_URL]
            .map((value) => httpsUrl(value || ''))
            .find(Boolean) || 'https://app.fxguard.io/login'
    );
}
function portalUrl(params = {}) {
    const url = new URL(panelUrl());
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.href;
}
function isCustomerScope(env = process.env) {
    const tenant = getCurrentTenant();
    if (tenant && !isPlatformTenant(tenant)) return true;
    // Dedicated installations (including Kaya) have a platform row in their own database.
    return (
        env.CUSTOMER_PANEL_EMAIL === 'true' || new URL(panelUrl(env)).hostname === 'kaya.fxguard.io'
    );
}
function platformBranding() {
    return {
        siteName: 'FXGuard',
        logoUrl: 'https://fxguard.io/images/logo-512.png',
        panelUrl: 'https://app.fxguard.io/login',
        websiteUrl: 'https://fxguard.io/',
        footerText: 'FXGuard · Business software by ERST IT Solutions',
        accentColor: '#059669',
    };
}
function branding(settings = {}) {
    if (!isCustomerScope()) return platformBranding();
    const tenant = getCurrentTenant();
    const url = panelUrl();
    return {
        siteName: settings.siteName || (tenant && tenant.name) || 'Staff Portal',
        logoUrl: httpsUrl(settings.loginLogoUrl || settings.logoUrl || '', url),
        panelUrl: url,
        websiteUrl: new URL(url).origin,
        footerText:
            settings.footerText || settings.siteName || (tenant && tenant.name) || 'Staff Portal',
        accentColor: /^#[\da-f]{6}$/i.test(settings.primaryColor || '')
            ? settings.primaryColor
            : '#059669',
    };
}
async function resolveConfig(config, fallback) {
    if (tenantAls.getStore() && !getCurrentTenant()) return { error: 'MAIL_TENANT_REQUIRED' };
    const loader = require('./panelSettingsLoader');
    const settings = isCustomerScope() ? await loader.getPanelSettings() : {};
    const platformTransport = require('./contactNotificationMail');
    if (
        !isCustomerScope() &&
        (!config || config.panelKey === 'default') &&
        platformTransport.isConfigured()
    ) {
        const smtp = platformTransport.config();
        config = {
            host: smtp.host,
            port: smtp.port,
            secure: smtp.secure,
            user: smtp.auth.user,
            pass: smtp.auth.pass,
            from: smtp.auth.user,
        };
    }
    if (!config) config = loader.getPanelEmailConfig(settings);
    if (!config && !isCustomerScope()) config = fallback;
    if (!config || !config.host || !config.port) return { error: 'CUSTOMER_SMTP_REQUIRED' };
    const key = require('../lib/tenantContext').getPanelSettingsKey();
    if (config.panelKey && config.panelKey !== key) return { error: 'MAIL_TENANT_MISMATCH' };
    const from = String(config.from || config.user || '').trim();
    if (
        isCustomerScope() &&
        (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from) || /@fxguard\.io$/i.test(from))
    )
        return { error: 'CUSTOMER_SENDER_REQUIRED' };
    const brand = branding(settings);
    return {
        config: {
            ...config,
            from,
            fromName: isCustomerScope() ? config.fromName || brand.siteName : 'FXGuard',
            branding: brand,
        },
    };
}
function recipientMatches(user) {
    const tenant = getCurrentTenant();
    if (!user || user.tenantId === undefined) return true;
    return require('../lib/tenantContext').sameTenant(user.tenantId, tenant ? tenant.id : null);
}
function layout(title, body, opts = {}) {
    const name = escape(opts.siteName || 'Staff Portal');
    const url = httpsUrl(opts.websiteUrl || opts.panelUrl || '');
    const login = httpsUrl(opts.panelUrl || '');
    const logo = httpsUrl(opts.logoUrl || '', url);
    const color = /^#[\da-f]{6}$/i.test(opts.accentColor || '') ? opts.accentColor : '#059669';
    const dir = opts.dir === 'rtl' ? 'rtl' : 'ltr';
    const lang = ['fa', 'en', 'tr', 'ar', 'ru'].includes(opts.lang) ? opts.lang : 'en';
    return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>body{margin:0;background:#f1f5f9;font-family:Arial,sans-serif;color:#172033}a{color:${color}}p{line-height:1.7}img{max-width:100%;height:auto}.info-box,.cred-box{padding:16px;background:#f1f5f9;margin:16px 0;overflow-wrap:anywhere}.btn{display:inline-block;background:${color};color:#fff!important;padding:12px 20px;border-radius:8px;text-decoration:none}.muted{color:#64748b}@media(max-width:600px){.mail-pad{padding:20px!important}.mail-frame{width:100%!important}}body,td{overflow-wrap:anywhere}</style></head><body><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 8px"><table role="presentation" class="mail-frame" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:white;border:1px solid #e2e8f0"><tr><td class="mail-pad" style="padding:24px 32px;background:${color};color:white">${logo ? `<img src="${escape(logo)}" width="48" height="48" alt="${name}" style="display:block;margin-bottom:12px">` : ''}<strong style="font-size:22px">${name}</strong></td></tr><tr><td class="mail-pad" style="padding:24px 32px"><h1 style="font-size:23px;line-height:1.4">${escape(title)}</h1><div class="card-body">${body}</div></td></tr><tr><td class="mail-pad" style="padding:20px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:13px;color:#64748b">${escape(opts.footerText || opts.siteName || '')}<p>${url ? `<a href="${escape(url)}">${name}</a>` : ''}${login ? ` · <a href="${escape(login)}">Sign in</a>` : ''}</p></td></tr></table></td></tr></table></body></html>`;
}
function rebrand(html, subject, brand) {
    const source = String(html || '');
    const content = source.match(
        /<div class="card-body">([\s\S]*?)<\/div>\s*(?:<div class="card-footer">|<\/td>)/
    );
    return layout(subject || 'Notification', content ? content[1] : source, brand);
}
module.exports = {
    escape,
    httpsUrl,
    panelUrl,
    portalUrl,
    isCustomerScope,
    platformBranding,
    branding,
    recipientMatches,
    resolveConfig,
    layout,
    rebrand,
};
