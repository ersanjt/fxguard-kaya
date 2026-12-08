/**
 * FXGuard — platform onboarding goes only to a verified customer administrator.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
const identity = require('./mailIdentity');
const transport = require('./contactNotificationMail');
const { tenantLoginUrl } = require('../lib/tenantHost');
async function sendOwnerWelcome(userId, tenantId) {
    if (!transport.isConfigured()) return { ok: false, error: 'PLATFORM_SMTP_REQUIRED' };
    const { User, Tenant } = require('../models');
    const user = await User.findByPk(userId, { skipTenantScope: true });
    const tenant = await Tenant.findByPk(tenantId);
    if (
        !tenant ||
        !user ||
        !user.isActive ||
        !['owner', 'admin'].includes(user.role) ||
        String(user.tenantId) !== String(tenant.id)
    )
        return { ok: false, error: 'PLATFORM_MAIL_ADMIN_ONLY' };
    const url = tenantLoginUrl(tenant.slug);
    const subject = 'Your FXGuard workspace is ready';
    const text = `Hello ${user.name || ''}, your ${tenant.name} workspace is ready. Sign in: ${url}. Your workspace sends staff and customer emails only after its own SMTP is configured. For a demo or written quote: https://fxguard.io/contact?purpose=demo`;
    return transport.send({
        to: user.email,
        subject,
        text,
        html: identity.layout(
            subject,
            `<p>Hello ${identity.escape(user.name || '')},</p><p>Your <strong>${identity.escape(tenant.name)}</strong> workspace is ready.</p><p><a class="btn" href="${identity.escape(url)}">Open your workspace</a></p><p>Configure your business name, logo and dedicated SMTP sender in Panel appearance before sending staff or customer emails.</p><p><a href="https://wa.me/905010676486">Talk to FXGuard sales on WhatsApp</a> · <a href="https://fxguard.io/contact?purpose=quote">Request a written quote</a></p>`,
            identity.platformBranding()
        ),
    });
}
/** Vendor service mail is distinct from customer SMTP and cannot target staff roles. */
async function sendServiceNotice(userId, details = {}) {
    const { User } = require('../models');
    const user = await User.findByPk(userId);
    if (
        !user ||
        !user.isActive ||
        !['owner', 'admin'].includes(user.role) ||
        !identity.recipientMatches(user)
    )
        return { ok: false, error: 'PLATFORM_MAIL_ADMIN_ONLY' };
    const env = {};
    for (const key of ['HOST', 'PORT', 'USER', 'PASS'])
        env['CONTACT_SMTP_' + key] = process.env['PLATFORM_SMTP_' + key] || '';
    if (env.CONTACT_SMTP_USER !== 'notifications@fxguard.io')
        return { ok: false, error: 'PLATFORM_SENDER_REQUIRED' };
    if (!transport.isConfigured(env)) return { ok: false, error: 'PLATFORM_SMTP_REQUIRED' };
    const subject = 'FXGuard service — ' + String(details.title || 'Service notice').slice(0, 160);
    const text = String(details.text || '');
    return transport.send(
        {
            to: user.email,
            subject,
            text,
            html: identity.layout(
                subject,
                '<p>' + identity.escape(text).replace(/\n/g, '<br>') + '</p>',
                identity.platformBranding()
            ),
        },
        env
    );
}
module.exports = { sendOwnerWelcome, sendServiceNotice };
