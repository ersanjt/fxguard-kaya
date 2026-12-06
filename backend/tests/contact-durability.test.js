/**
 * FXGuard — sales requests must survive notification failures and never falsely acknowledge storage errors
 * @file backend/tests/contact-durability.test.js
 * @layer tests
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
process.env.NODE_ENV = 'test';
process.env.USE_SQLITE = 'true';
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const { ContactLead, sequelize } = require('../models');
const email = require('../services/emailService');
const settings = require('../services/panelSettingsLoader');
const { createContactRouter } = require('../routes/contact');

async function main() {
    await ContactLead.sync({ force: true });
    let calls = 0;
    email.isEnabled = () => true;
    email.sendContactForm = async () => { calls++; throw new Error('Injected SMTP failure'); };
    settings.getPanelSettings = async () => ({});
    settings.getPanelEmailConfig = () => null;
    const app = express();
    app.use(express.json());
    app.use('/api', createContactRouter({ warn() {}, error() {} }));
    const input = { purpose: 'quote', name: 'Example buyer', email: 'buyer@example.test', message: 'x'.repeat(2500) };
    try {
        ContactLead.addHook('beforeCreate', 'fail-storage', () => { throw new Error('Injected database failure'); });
        let res = await request(app).post('/api/contact').send(input);
        ContactLead.removeHook('beforeCreate', 'fail-storage');
        assert.equal(res.status, 503);
        assert.notEqual(res.body.ok, true);
        assert.equal(await ContactLead.count(), 0);
        assert.equal(calls, 0);
        res = await request(app).post('/api/contact').send(input);
        assert.equal(res.status, 202);
        assert.equal(res.body.ok, true);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(calls, 1);
        assert.equal(await ContactLead.count(), 1);
        assert.equal((await ContactLead.findOne()).message, input.message, 'Long accepted requests must not be truncated');
        res = await request(app).post('/api/contact').send({ ...input, name: '   ' });
        assert.equal(res.status, 400);
        assert.equal(await ContactLead.count(), 1);
        console.log('Contact storage failure, SMTP failure, full message retention and whitespace validation passed');
    } finally {
        ContactLead.removeHook('beforeCreate', 'fail-storage');
        await sequelize.close();
    }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
