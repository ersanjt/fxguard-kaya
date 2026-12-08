/**
 * FXGuard — authenticated sales mail isolation and persisted lead delivery.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
process.env.NODE_ENV = 'test';
process.env.USE_SQLITE = 'true';
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const dedicated = require('../services/contactNotificationMail');
const originalTransport = nodemailer.createTransport;
const env = { CONTACT_SMTP_HOST: 'smtp.example.test', CONTACT_SMTP_PORT: '465', CONTACT_SMTP_USER: 'notifications@example.test', CONTACT_SMTP_PASS: 'test-only-credential' };

async function main() {
    assert.equal(dedicated.isConfigured({}), false);
    assert.throws(() => dedicated.config({ CONTACT_SMTP_HOST: env.CONTACT_SMTP_HOST }));
    assert.throws(() => dedicated.config({ ...env, CONTACT_SMTP_PORT: '25' }));
    assert.equal(dedicated.config({ ...env, CONTACT_SMTP_PORT: '587' }).secure, false);
    Object.assign(process.env, env, { CONTACT_EMAIL: 'sales@example.test', SMTP_FALLBACK_HOSTS: 'unrelated.example.test' });
    const transports = [], messages = [];
    let failure = null, closes = 0;
    nodemailer.createTransport = (options) => {
        transports.push(options);
        return { async sendMail(mail) { messages.push(mail); if (failure) throw failure; return { accepted: [mail.to], rejected: [] }; }, close() { closes++; } };
    };
    const email = require('../services/emailService');
    const result = await email.sendContactForm({ purpose: 'quote', name: '<script>buyer</script>', email: 'buyer@example.test', phone: '', message: '<img src=x onerror=alert(1)>', lang: 'en', emailConfig: { host: 'broken-panel.example.test', port: 465 } });
    assert.equal(result.ok, true);
    assert.equal(transports[0].host, env.CONTACT_SMTP_HOST);
    assert.equal(transports[0].secure, true);
    assert.equal(transports[0].requireTLS, true);
    assert.equal(transports[0].tls.rejectUnauthorized, true);
    assert.equal(transports[0].tls.minVersion, 'TLSv1.2');
    assert.equal(messages[0].to, 'sales@example.test');
    assert.equal(messages[0].replyTo, 'buyer@example.test');
    assert.equal(messages[0].from.address, env.CONTACT_SMTP_USER);
    assert.ok(messages[0].html.includes('&lt;script&gt;'));
    assert.ok(!messages[0].html.includes('<img src=x'));
    assert.equal(closes, 1);
    failure = Object.assign(new Error('Authentication failed'), { code: 'EAUTH', responseCode: 535 });
    const before = messages.length;
    assert.equal((await dedicated.send({ to: 'sales@example.test' }, env)).ok, false);
    assert.equal(messages.length, before + 1, 'Do not retry authentication failures or try other SMTP hosts');

    const { ContactLead, sequelize } = require('../models');
    const express = require('express'), request = require('supertest');
    const settings = require('../services/panelSettingsLoader');
    settings.getPanelSettings = async () => ({});
    settings.getPanelEmailConfig = () => null;
    email.isEnabled = () => false;
    const app = express(); app.use(express.json()); app.use('/api', require('../routes/contact').createContactRouter({ warn() {} }));
    try {
        await ContactLead.sync({ force: true });
        const response = await request(app).post('/api/contact').send({ purpose: 'demo', name: 'Test buyer', email: 'buyer@example.test', message: 'Keep this request during SMTP outage' });
        assert.equal(response.status, 202);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(await ContactLead.count(), 1);
        assert.ok(messages.length > before + 1, 'Dedicated SMTP must work even when generic and panel SMTP are disabled');
        failure = null;
        let attempts = 0;
        nodemailer.createTransport = () => ({ async sendMail(mail) { if (++attempts === 1) throw Object.assign(new Error('Busy'), { responseCode: 450 }); return { accepted: [mail.to], rejected: [] }; }, close() {} });
        assert.equal((await dedicated.send({ to: 'sales@example.test' }, env)).ok, true);
        assert.equal(attempts, 2);
    } finally { await sequelize.close(); }
    console.log('Sales SMTP isolation, strict TLS, fixed sender/recipient, reply-to, HTML escaping, outage persistence and transient retry passed; no network requests');
}
main().catch((err) => { console.error(err); process.exitCode = 1; }).finally(() => { nodemailer.createTransport = originalTransport; });
