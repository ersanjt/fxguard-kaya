'use strict';

process.env.NODE_ENV = 'test';
process.env.USE_SQLITE = 'true';
process.env.OPENAI_API_KEY = '';
const assert = require('assert');
const { randomUUID } = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const axios = require('axios');
const express = require('express');
require('express-async-errors');
const request = require('supertest');
const models = require('../models');
const { runWithTenant } = require('../lib/tenantContext');
const { defaultSkillsFor, isSkillEnabled } = require('../lib/tenantSkills');
const { canAccess } = require('../lib/permissions');
const { tenantSkillGate } = require('../middleware/tenantSkillGate');
const service = require('../services/fxAccounting');
const reader = require('../services/fxReceiptReader');
const { Decimal, makePosting } = require('../lib/fxAccounting');

async function main() {
    const a = { id: randomUUID(), panelKey: 'fx-test-a', enabledSkills: ['fx_accounting'] };
    const b = { id: randomUUID(), panelKey: 'fx-test-b', enabledSkills: ['fx_accounting'] };
    const owner = { id: randomUUID(), tenantId: a.id, role: 'owner' };
    await models.sequelize.sync({ force: true });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        req.tenant = req.headers['x-panel'] === 'b' ? b : req.headers['x-panel'] === 'disabled' ? { ...a, enabledSkills: [] } : a;
        req.user = req.headers['x-role'] === 'agent' ? { ...owner, role: 'agent' } : owner;
        req.canAccess = (section) => canAccess(req.user, section);
        runWithTenant(req.tenant, next);
    });
    app.use('/api', tenantSkillGate);
    app.use('/api/fx-accounting', require('../routes/fxAccounting'));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
    let checked = 0;
    async function expectStatus(operation, status) {
        const result = await operation;
        assert.strictEqual(result.status, status, JSON.stringify(result.body)); checked++;
        return result.body.data;
    }
    const http = request(app), api = '/api/fx-accounting';
    async function post(payload, code = 201) {
        return expectStatus(http.post(api + '/entries').send({ requestId: randomUUID(), ...payload }), code);
    }
    try {
        assert(!defaultSkillsFor('exchange').includes('fx_accounting'));
        assert(!isSkillEnabled({ isPlatform: true }, 'fx_accounting'));
        assert(isSkillEnabled({ isPlatform: true, enabledSkills: ['fx_accounting'] }, 'fx_accounting'));
        await expectStatus(http.get(api + '/report').set('x-panel', 'disabled'), 403);
        await expectStatus(http.get('/api/FX-ACCOUNTING/report').set('x-panel', 'disabled'), 403);
        await expectStatus(http.get(api + '/report').set('x-role', 'agent'), 403);
        await expectStatus(http.put(api + '/settings').set('x-role', 'agent').send({ baseCurrency: 'USD' }), 403);
        await post({ kind: 'opening', account: 'cash:main', currency: 'USD', amount: '100' }, 409);
        await expectStatus(http.put(api + '/settings').send({ baseCurrency: 'USD' }), 200);
        await expectStatus(http.put(api + '/settings').send({ baseCurrency: 'EUR' }), 409);
        await post({ kind: 'opening', account: 'cash:main', currency: 'USD', amount: '1000' });
        await post({ kind: 'opening', account: 'cash:main', currency: 'AED', amount: '100', baseValue: '20' });
        await post({ kind: 'opening', account: 'cash:main', currency: 'AED', amount: '100', baseValue: '40' });
        const input = { requestId: randomUUID(), kind: 'trade', account: 'cash:main', toAccount: 'bank:main', payCurrency: 'AED', payAmount: '50', receiveCurrency: 'TRY', receiveAmount: '500', baseValue: '25' };
        const trade = await post(input);
        assert.strictEqual(trade.profit, '10.00000000');
        assert.strictEqual(trade.id, (await post(input)).id, 'retry must not post twice');
        await post({ ...input, baseValue: '26' }, 409);
        await post({ kind: 'trade', account: 'cash:main', toAccount: 'bank:main', payCurrency: 'AED', payAmount: '151', receiveCurrency: 'USD', receiveAmount: '100' }, 409);
        await post({ kind: 'opening', account: 'cash:main', currency: 'BAD!', amount: '10' }, 400);
        await post({ kind: 'opening', account: 'cash:main', currency: 'USD', amount: '-10' }, 400);
        await post({ kind: 'opening', account: 'cash:main', currency: 'USD', amount: '0.000000001' }, 400);
        await post({ kind: 'opening', account: 'cash:main', currency: 'USD', amount: 'Infinity' }, 400);
        await post({ kind: 'transfer', account: 'cash:main', toAccount: 'cash:branch', currency: 'AED', amount: '50' });
        const report = await expectStatus(http.get(api + '/report'), 200);
        assert.strictEqual(report.balances.find((p) => p.account === 'cash:main' && p.currency === 'AED').averageCost, '0.30000000');
        assert.strictEqual(report.balances.find((p) => p.account === 'cash:branch' && p.currency === 'AED').value, '15.00000000');
        for (const entry of report.entries) {
            assert(entry.lines.reduce((sum, l) => sum.plus(l.value), new Decimal(0)).isZero(), 'functional currency must balance');
            const currencies = new Set(entry.lines.map((l) => l.currency));
            for (const currency of currencies) assert(entry.lines.filter((l) => l.currency === currency).reduce((sum, l) => sum.plus(l.quantity), new Decimal(0)).isZero());
        }
        await post({ kind: 'reversal', entryId: trade.id, requestId: 'reverse:' + trade.id });
        await post({ kind: 'reversal', entryId: trade.id }, 409);
        await post({ kind: 'receive', account: 'bank:main', counterAccount: 'customer:علی', currency: 'USD', amount: '12.50' });
        await post({ kind: 'expense', account: 'bank:main', currency: 'USD', amount: '2.50' });
        const concurrentInput = { requestId: randomUUID(), kind: 'expense', account: 'bank:main', currency: 'USD', amount: '1' };
        const concurrent = await Promise.all([post(concurrentInput), post(concurrentInput)]);
        assert.strictEqual(concurrent[0].id, concurrent[1].id, 'concurrent retries must share one entry');
        const other = await expectStatus(http.get(api + '/report').set('x-panel', 'b'), 200);
        assert.strictEqual(other.book, null);
        await expectStatus(http.put(api + '/settings').set('x-panel', 'b').send({ baseCurrency: 'EUR' }), 200);
        await expectStatus(http.post(api + '/entries').set('x-panel', 'b').send({ requestId: randomUUID(), kind: 'reversal', entryId: trade.id }), 409);
        const exported = await http.get(api + '/export');
        assert.strictEqual(exported.status, 200); assert(exported.body.entries.length > 5);
        await runWithTenant(a, async () => {
            const customer = await models.Customer.create({ name: 'Receipt customer', phone: '+1234567' });
            const conversation = await models.Conversation.create({ customerId: customer.id });
            const message = await models.Message.create({ conversationId: conversation.id, customerId: customer.id, direction: 'incoming', type: 'image', mediaData: { url: '/uploads/missing.jpg' } });
            const draft = await reader.capture(message);
            assert.strictEqual(draft.id, (await reader.capture(message)).id);
            assert.strictEqual(draft.status, 'pending');
            assert.strictEqual((await reader.extract(draft)).extractionStatus, 'no_key');
            assert.strictEqual(await models.FxAccountingEntry.count({ where: { receiptId: draft.id } }), 0, 'OCR must never post');
            // Exercise the real OCR request and local-file boundary with a stub transport.
            const leaf = 'test-' + randomUUID();
            const dir = path.resolve(__dirname, '../uploads/tenants', a.panelKey, leaf);
            const file = path.join(dir, 'receipt.png');
            await fs.mkdir(dir, { recursive: true });
            await fs.writeFile(file, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
            const originalPost = axios.post;
            try {
                process.env.OPENAI_API_KEY = 'sk-test-fake-key-for-stubbed-transport-only';
                require('../lib/aiProviders').clearAiProviderCache();
                await message.update({ mediaData: { url: '/uploads/tenants/' + a.panelKey + '/' + leaf + '/receipt.png' } });
                axios.post = async (url, body) => {
                    assert.strictEqual(url, 'https://api.openai.com/v1/chat/completions');
                    assert(body.messages[1].content[1].image_url.url.startsWith('data:image/png;base64,'));
                    return { data: { choices: [{ message: { content: JSON.stringify({ sender: 'Read sender', amount: '25', currency: 'USD', trackingNumber: 'REF123', unexpected: 'discard' }) } }] } };
                };
                await reader.extract(draft); await draft.reload();
                assert.strictEqual(draft.extractionStatus, 'read'); assert.strictEqual(draft.fields.sender, 'Read sender');
                assert.strictEqual(draft.fields.unexpected, undefined);
                assert.strictEqual(await models.FxAccountingEntry.count({ where: { receiptId: draft.id } }), 0);
                await assert.rejects(reader.localImage({ mediaData: { url: 'https://example.com/receipt.png' } }));
                await runWithTenant(b, async () => assert.rejects(reader.localImage(message), /مجموعه/));
                axios.post = async () => { throw new Error('stubbed timeout'); };
                await reader.extract(draft); await draft.reload();
                assert.strictEqual(draft.extractionStatus, 'failed'); assert.strictEqual(draft.status, 'pending');
            } finally {
                axios.post = originalPost; process.env.OPENAI_API_KEY = '';
                require('../lib/aiProviders').clearAiProviderCache();
                await fs.unlink(file); await fs.rmdir(dir);
            }
            const payload = { kind: 'receive', account: 'bank:main', counterAccount: 'customer:Receipt', currency: 'USD', amount: '25', receiptFields: { sender: 'Reviewed sender', trackingNumber: 'ABC123' } };
            await expectStatus(http.post(api + '/receipts/' + draft.id + '/approve').set('x-panel', 'b').send(payload), 404);
            const first = await expectStatus(http.post(api + '/receipts/' + draft.id + '/approve').send(payload), 201);
            const second = await expectStatus(http.post(api + '/receipts/' + draft.id + '/approve').send(payload), 201);
            assert.strictEqual(first.id, second.id);
            await draft.reload(); assert.strictEqual(draft.status, 'approved');
            assert.strictEqual(draft.fields.sender, 'Reviewed sender');
            await expectStatus(http.post(api + '/receipts/' + draft.id + '/extract').send({}), 409);
            await expectStatus(http.get(api + '/receipts').set('x-panel', 'b'), 200);
        });
        // Reversal of an opening balance cannot make cash negative.
        const opening = (await serviceReportFor(a)).entries.find((e) => e.kind === 'opening' && e.payload.currency === 'USD');
        await post({ kind: 'expense', account: 'cash:main', currency: 'USD', amount: '1' });
        await post({ kind: 'reversal', entryId: opening.id }, 409);
        assert.throws(() => makePosting({ kind: 'trade', account: 'cash:main', toAccount: 'bank:main', payCurrency: 'AED', receiveCurrency: 'TRY', payAmount: '1', receiveAmount: '10' }, [], 'USD'));
        console.log('FX accounting: weighted cost, cross-currency P&L, balanced journals, idempotency, reversal, permissions, module gate, tenant isolation and receipt approval passed (' + checked + ' HTTP checks).');
    } finally { await models.sequelize.close(); }
}
function serviceReportFor(tenant) { return runWithTenant(tenant, () => service.report()); }
main().catch((err) => { console.error(err); process.exitCode = 1; });
