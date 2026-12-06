/**
 * FXGuard — isolated, TLS-verified SMTP for sales notifications.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';

function isConfigured(env = process.env) {
    return ['CONTACT_SMTP_HOST', 'CONTACT_SMTP_USER', 'CONTACT_SMTP_PASS'].some((key) => !!env[key]);
}

function config(env = process.env) {
    const host = String(env.CONTACT_SMTP_HOST || '').trim();
    const user = String(env.CONTACT_SMTP_USER || '').trim();
    const pass = env.CONTACT_SMTP_PASS;
    const port = Number(env.CONTACT_SMTP_PORT || 465);
    if (!host || !user || !pass || ![465, 587].includes(port)) throw new Error('Contact SMTP configuration is incomplete or insecure');
    return { host, port, secure: port === 465, requireTLS: true, auth: { user, pass },
        connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
        tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true } };
}

async function send(mail, env = process.env) {
    const options = config(env);
    const transport = require('nodemailer').createTransport(options);
    try {
        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                const result = await transport.sendMail({ ...mail, from: { name: 'FXGuard Sales', address: options.auth.user } });
                if (!result.accepted || !result.accepted.length || (result.rejected && result.rejected.length)) return { ok: false, error: 'SMTP recipient not accepted' };
                return { ok: true };
            } catch (err) {
                const transient = ['ETIMEDOUT', 'ECONNECTION', 'ECONNRESET'].includes(err.code) || (err.responseCode >= 400 && err.responseCode < 500);
                if (!transient || attempt === 3) return { ok: false, error: err.code || 'SMTP_DELIVERY_FAILED' };
                await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
            }
        }
    } finally {
        transport.close();
    }
}

module.exports = { isConfigured, config, send };
