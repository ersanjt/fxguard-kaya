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
module.exports = { sendOwnerWelcome };
