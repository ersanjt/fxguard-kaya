/**
 * FXGuard — real SQLite tenant boundaries with mocked SMTP; no messages sent.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
process.env.NODE_ENV = 'test';
process.env.USE_SQLITE = 'true';
process.env.SMTP_HOST = 'platform.invalid';
process.env.SMTP_PORT = '465';
process.env.SMTP_USER = 'notifications@fxguard.io';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { runWithTenant } = require('../lib/tenantContext');
const { sequelize, PanelSetting, Tenant, User } = require('../models');
const mail = require('../services/emailService');
const identity = require('../services/mailIdentity');
const nodemailer = require('nodemailer');
const original = nodemailer.createTransport;
const messages = [],
    connections = [];
nodemailer.createTransport = (opts) => ({
    async sendMail(message) {
        connections.push(opts);
        messages.push(message);
        return { accepted: String(message.to).split(', '), rejected: [] };
    },
    close() {},
});
async function main() {
    assert.equal(
        identity.panelUrl({
            SELF_SERVE_SIGNUP: 'true',
            BACKEND_PUBLIC_URL: 'https://kaya.fxguard.io',
        }),
        'https://app.fxguard.io/login'
    );
    assert.equal(
        identity.panelUrl({
            BACKEND_PUBLIC_URL: 'http://127.0.0.1:3002',
            PANEL_URL: 'https://kaya.fxguard.io/login',
        }),
        'https://kaya.fxguard.io/login'
    );
    assert.equal(
        identity.panelUrl({
            CUSTOMER_PANEL_EMAIL: 'true',
            EMAIL_PANEL_URL: 'https://kaya.fxguard.io/login',
            BACKEND_PUBLIC_URL: 'https://kaya.fxguard.io',
        }),
        'https://kaya.fxguard.io/login'
    );
    await sequelize.sync({ force: true });
    const alpha = {
        id: randomUUID(),
        slug: 'alpha',
        panelKey: 't_alpha',
        name: 'Alpha & Partners',
        isPlatform: false,
    };
    const beta = {
        id: randomUUID(),
        slug: 'beta',
        panelKey: 't_beta',
        name: 'Beta Clinic',
        isPlatform: false,
    };
    for (const t of [alpha, beta]) {
        await Tenant.create({ id: t.id, slug: t.slug, panelKey: t.panelKey, name: t.name });
        await PanelSetting.create({
            id: t.panelKey,
            siteName: t.name,
            logoUrl: '/uploads/logo.png',
            footerText: t.name + ' team',
            smtpHost: t.slug + '.smtp.test',
            smtpPort: 465,
            smtpUser: 'notify@' + t.slug + '.example',
            smtpPass: 'fixture',
            smtpFrom: 'notify@' + t.slug + '.example',
        });
    }
    await Promise.all(
        [alpha, beta].map((t) =>
            runWithTenant(t, () =>
                mail.sendWelcomeCredentials(
                    { email: 'staff@' + t.slug + '.example', name: 'Staff' },
                    null,
                    t.name
                )
            )
        )
    );
    assert.equal(messages.length, 2);
    for (const t of [alpha, beta]) {
        const m = messages.find((m) => m.to === 'staff@' + t.slug + '.example');
        assert.ok(m.from.includes('notify@' + t.slug + '.example'));
        assert.ok(m.html.includes(identity.escape(t.name)));
        assert.ok(m.html.includes('panel=' + t.slug));
        assert.ok(m.html.includes('https://app.fxguard.io/uploads/logo.png'));
        assert.ok(!m.html.includes(t === alpha ? 'Beta Clinic' : 'Alpha &amp; Partners'));
        assert.ok(!m.html.includes('Kaya') && !m.html.includes('fxguard.io/images/logo'));
        assert.ok(!m.headers['List-Unsubscribe']);
    }
    await runWithTenant(alpha, () =>
        mail.sendPasswordReset({ email: 'staff@alpha.example' }, 'test&token')
    );
    const reset = messages.at(-1);
    assert.match(reset.text, /panel=alpha&reset=1&token=test%26token/);
    await runWithTenant(alpha, () =>
        mail.sendTicketAssigned({ email: 'staff@alpha.example' }, { id: 123 })
    );
    assert.match(messages.at(-1).text, /panel=alpha&page=tickets&id=123/);
    await PanelSetting.update({ siteName: null }, { where: { id: beta.panelKey } });
    await runWithTenant(beta, () =>
        mail.sendMail({ to: 'staff@beta.example', subject: 'Brand fallback', text: 'Fixture' })
    );
    assert.ok(messages.at(-1).html.includes('Beta Clinic'));
    assert.ok(!messages.at(-1).html.includes('کایا'));
    const count = messages.length;
    assert.equal(
        await runWithTenant(alpha, () =>
            mail.sendWelcomeCredentials(
                { email: 'staff@beta.example', tenantId: beta.id },
                null,
                'Beta'
            )
        ),
        false
    );
    assert.equal(
        await runWithTenant(
            { id: randomUUID(), slug: 'unconfigured', panelKey: 't_none', name: 'No SMTP' },
            () => mail.sendMail({ to: 'staff@example.test', subject: 'must not fall back' })
        ),
        false
    );
    assert.equal(
        (await runWithTenant(null, () => mail.sendMailWithRetry({ to: 'staff@example.test' })))
            .error,
        'MAIL_TENANT_REQUIRED'
    );
    assert.equal(
        (
            await runWithTenant(alpha, () =>
                mail.sendMailWithConfigDetailed(
                    {
                        host: 'beta.smtp.test',
                        port: 465,
                        from: 'notify@beta.example',
                        panelKey: beta.panelKey,
                    },
                    { to: 'staff@example.test' }
                )
            )
        ).error,
        'MAIL_TENANT_MISMATCH'
    );
    assert.equal(
        (
            await runWithTenant(alpha, () =>
                mail.sendMailWithConfigDetailed(
                    { host: 'test.invalid', port: 465, from: 'notifications@fxguard.io' },
                    { to: 'staff@example.test' }
                )
            )
        ).error,
        'CUSTOMER_SENDER_REQUIRED'
    );
    assert.equal(
        await runWithTenant(alpha, () =>
            mail.sendWelcomeCredentials(
                { email: 'legacy@example.test', tenantId: null },
                null,
                'Legacy'
            )
        ),
        false
    );
    assert.equal(
        await mail.sendWelcomeCredentials(
            { email: 'staff@beta.example', tenantId: beta.id },
            null,
            'Beta'
        ),
        false
    );
    assert.equal(messages.length, count);
    assert.ok(connections.every((c) => c.tls.rejectUnauthorized === true));
    const bad = identity.layout('<script>', 'safe', {
        siteName: '<img onerror=x>',
        logoUrl: 'javascript:alert(1)',
        footerText: '<svg onload=x>',
        accentColor: 'red;display:none',
    });
    assert.ok(!bad.includes('javascript:') && !bad.includes('<svg') && !bad.includes('<script>'));
    assert.ok(bad.includes('&lt;img'));
    Object.assign(process.env, {
        CONTACT_SMTP_HOST: 'platform.smtp.test',
        CONTACT_SMTP_USER: 'notifications@fxguard.io',
        CONTACT_SMTP_PASS: 'fixture',
        CONTACT_SMTP_PORT: '465',
    });
    const owner = await runWithTenant(alpha, () =>
        User.create({
            email: 'owner@alpha.example',
            name: 'Owner',
            password: 'Fixture123!',
            role: 'owner',
            tenantId: alpha.id,
        })
    );
    const agent = await runWithTenant(alpha, () =>
        User.create({
            email: 'agent@alpha.example',
            password: 'Fixture123!',
            role: 'agent',
            tenantId: alpha.id,
        })
    );
    const platform = require('../services/platformMail');
    assert.equal(
        (await platform.sendOwnerWelcome(agent.id, alpha.id)).error,
        'PLATFORM_MAIL_ADMIN_ONLY'
    );
    assert.equal(
        (await platform.sendOwnerWelcome(owner.id, beta.id)).error,
        'PLATFORM_MAIL_ADMIN_ONLY'
    );
    assert.equal((await platform.sendOwnerWelcome(owner.id, alpha.id)).ok, true);
    assert.equal(messages.at(-1).from.address, 'notifications@fxguard.io');
    assert.ok(messages.at(-1).html.includes('fxguard.io/images/logo-512.png'));
    for (const key of ['HOST', 'PORT', 'USER', 'PASS'])
        process.env['PLATFORM_SMTP_' + key] = process.env['CONTACT_SMTP_' + key];
    assert.equal(
        (
            await runWithTenant(alpha, () =>
                platform.sendServiceNotice(agent.id, { title: 'Fixture' })
            )
        ).error,
        'PLATFORM_MAIL_ADMIN_ONLY'
    );
    assert.equal(
        (
            await runWithTenant(beta, () =>
                platform.sendServiceNotice(owner.id, { title: 'Fixture' })
            )
        ).error,
        'PLATFORM_MAIL_ADMIN_ONLY'
    );
    assert.equal(
        (
            await runWithTenant(alpha, () =>
                platform.sendServiceNotice(owner.id, {
                    title: 'Maintenance',
                    text: '<unsafe> fixture',
                })
            )
        ).ok,
        true
    );
    assert.equal(messages.at(-1).from.address, 'notifications@fxguard.io');
    assert.equal(messages.at(-1).to, 'owner@alpha.example');
    assert.ok(messages.at(-1).html.includes('&lt;unsafe&gt;'));
    assert.ok(messages.at(-1).html.includes('fxguard.io/images/logo-512.png'));
    let verifyCalls = 0;
    nodemailer.createTransport = (opts) => ({
        async verify() {
            verifyCalls++;
            assert.equal(opts.tls.rejectUnauthorized, true);
            assert.equal(opts.port, 465);
            throw Object.assign(new Error('bad certificate'), { code: 'CERT_HAS_EXPIRED' });
        },
        close() {},
    });
    assert.equal(
        (
            await mail.testSmtpConnection({
                host: 'smtp.alpha.example',
                port: 465,
                allowSelfSigned: true,
            })
        ).ok,
        false
    );
    assert.equal(verifyCalls, 1, 'No port guessing or certificate bypass during SMTP diagnostics');
    assert.equal(
        (await mail.testSmtpConnection({ host: 'smtp.alpha.example', port: 25 })).ok,
        false
    );
    assert.equal(verifyCalls, 1);
    console.log(
        'Mail isolation passed: concurrent brands, senders, links, missing SMTP, wrong tenant, platform owner-only onboarding, TLS and HTML safety'
    );
}
main()
    .catch((e) => {
        console.error(e);
        process.exitCode = 1;
    })
    .finally(async () => {
        nodemailer.createTransport = original;
        await sequelize.close();
    });
