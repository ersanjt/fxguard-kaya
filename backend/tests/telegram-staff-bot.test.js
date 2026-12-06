/**
 * Kaya CRM — real SQLite account-link and tenant isolation tests with an offline Telegram transport
 * @file backend/tests/telegram-staff-bot.test.js
 * @layer tests
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
process.env.NODE_ENV = 'test';
process.env.USE_SQLITE = 'true';
process.env.JWT_SECRET = 'telegram-test-only-signing-secret-32chars';
process.env.ENCRYPT_SECRET = 'telegram-test-only-encrypt-secret-32chars';
delete process.env.TELEGRAM_POLLING_DISABLED;
delete process.env.NODE_APP_INSTANCE;
const assert = require('node:assert/strict');
const axios = require('axios');
const models = require('../models');
const { runWithTenant } = require('../lib/tenantContext');
const access = require('../services/telegramStaffAccess');
const bot = require('../services/telegramBotService');
const sent = [];
const originalPost = axios.post;
let transport = async (url, body) => {
    if (url.endsWith('/sendMessage')) sent.push(body);
    return { data: { ok: true, result: { username: 'offline_test_bot', url: '' } } };
};
axios.post = (...args) => transport(...args);
const message = (id, text, type = 'private') => ({ message: { chat: { id, type }, from: { id, first_name: 'Test' }, text } });
const token = (n) => n.repeat(32);
let assertions = 0;
async function test(name, fn) { sent.length = 0; await fn(); assertions++; console.log('  ✓ ' + name); }

async function main() {
    await models.sequelize.sync({ force: true });
    bot.setModels(models);
    bot.setBotConfig({ botToken: 'offline-test-token' });
    const a = await models.Tenant.create({ slug: 'desk-a', name: 'Desk A', status: 'active', panelKey: 'desk-a' });
    const b = await models.Tenant.create({ slug: 'desk-b', name: 'Desk B', status: 'active', panelKey: 'desk-b' });
    async function user(tenant, name, extra = {}) {
        return runWithTenant({ ...tenant.get({ plain: true }), isPlatform: false }, async () => {
            return models.User.create({ name, email: name + '@example.test', password: 'TestOnly123', role: 'agent', tenantId: tenant.id, isActive: true, ...extra });
        });
    }
    const alice = await user(a, 'Alice', { telegramChatId: '101' });
    await user(b, 'Bob', { telegramChatId: '202' });
    await test('group, mismatched sender, inline callback and edited updates cannot reach CRM handlers', async () => {
        const invalid = [message(-1001, '/me', 'supergroup'), message(101, '/me', 'group'),
            { message: { chat: { id: 101, type: 'private' }, from: { id: 202 }, text: '/me' } },
            { edited_message: message(101, '/me').message },
            { callback_query: { id: 'inline', from: { id: 101 }, data: 'me', inline_message_id: 'inline-only' } },
            { callback_query: { id: 'group', from: { id: 101 }, data: 'me', message: { chat: { id: -1001, type: 'supergroup' } } } }];
        for (const update of invalid) { assert.equal(access.privateActor(update), null); await bot.processUpdate(update); }
        assert.equal(sent.length, 0);
    });
    await test('private profile and team resolve only the linked organization', async () => {
        await bot.processUpdate(message(101, '/me'));
        assert.ok(sent.some((x) => x.text.includes('Alice')));
        assert.ok(sent.every((x) => !x.text.includes('Bob')));
        sent.length = 0;
        await bot.processUpdate(message(101, '/team'));
        assert.ok(sent.every((x) => !x.text.includes('Bob')));
    });
    await test('deactivated accounts and expired organizations cannot read private data', async () => {
        await alice.update({ isActive: false }, { skipTenantScope: true });
        await bot.processUpdate(message(101, '/me'));
        assert.ok(sent.every((x) => !x.text.includes('Alice')));
        await alice.update({ isActive: true }, { skipTenantScope: true });
        await a.update({ status: 'trial', trialEndsAt: new Date(Date.now() - 60000) });
        sent.length = 0;
        await bot.processUpdate(message(101, '/team'));
        assert.ok(sent.every((x) => !x.text.includes('Alice')));
        await a.update({ status: 'active', trialEndsAt: null });
    });
    await test('one-time linking is atomic under concurrent use and respects tenant identity', async () => {
        const candidate = await user(b, 'LinkCandidate', { telegramLinkToken: token('a'), telegramLinkTokenExpiry: new Date(Date.now() + 60000) });
        const results = await Promise.all([access.linkAccount(models, 303, token('a')), access.linkAccount(models, 304, token('a'))]);
        assert.equal(results.filter((x) => x.user).length, 1);
        await candidate.reload({ skipTenantScope: true });
        assert.equal(candidate.telegramLinkToken, null);
        assert.equal(results.find((x) => x.user).tenant.id, b.id);
        assert.ok(['303', '304'].includes(candidate.telegramChatId));
    });
    await test('expired and undated tokens cannot create a binding', async () => {
        for (const [digit, expiry] of [['b', null], ['c', new Date(Date.now() - 60000)]]) {
            const row = await user(a, 'Expiry' + digit, { telegramLinkToken: token(digit), telegramLinkTokenExpiry: expiry });
            assert.equal((await access.linkAccount(models, 400, token(digit))).code, 'EXPIRED');
            await row.reload({ skipTenantScope: true });
            assert.equal(row.telegramChatId, null);
        }
    });
    await test('simultaneous different accounts cannot take the same Telegram identity', async () => {
        await user(a, 'FirstClaim', { telegramLinkToken: token('d'), telegramLinkTokenExpiry: new Date(Date.now() + 60000) });
        await user(b, 'SecondClaim', { telegramLinkToken: token('e'), telegramLinkTokenExpiry: new Date(Date.now() + 60000) });
        const results = await Promise.all([access.linkAccount(models, 500, token('d')), access.linkAccount(models, 500, token('e'))]);
        assert.equal(results.filter((x) => x.user).length, 1);
        assert.equal(results.filter((x) => x.code === 'IN_USE').length, 1);
    });
    await test('ambiguous legacy chat bindings fail closed', async () => {
        await user(b, 'DuplicateBinding', { telegramChatId: '101' });
        assert.equal((await access.linkedIdentity(models, 101)).denied, true);
    });
    await test('staff notifications do not target group IDs or inactive users', async () => {
        const group = await user(a, 'GroupBinding', { telegramChatId: '-1009' });
        const inactive = await user(a, 'Inactive', { telegramChatId: '700', isActive: false });
        assert.equal(await bot.sendToUser(group.id, 'private data'), false);
        assert.equal(await bot.sendToUser(inactive.id, 'private data'), false);
        assert.equal(sent.length, 0);
    });
    await test('restart aborts the old long poll and ignores its late response', async () => {
        let resolveOld;
        const requests = [];
        transport = async (url, body, options) => {
            if (url.endsWith('/getUpdates')) {
                requests.push(options);
                return new Promise((resolve) => { if (!resolveOld) resolveOld = resolve; });
            }
            return { data: { ok: true, result: { username: 'offline_test_bot', url: '' } } };
        };
        await bot.startPolling(models);
        assert.equal(requests.length, 1);
        assert.equal(bot.getRuntimeStatus().active, true);
        bot.stopPolling();
        assert.equal(bot.getRuntimeStatus().active, false);
        assert.equal(requests[0].signal.aborted, true);
        await bot.startPolling(models);
        assert.equal(requests.length, 2);
        const find = models.User.findAll;
        let lookups = 0;
        models.User.findAll = function (...args) { lookups++; return find.apply(this, args); };
        try {
            resolveOld({ data: { ok: true, result: [{ update_id: 100, ...message(999, '/help') }] } });
            await new Promise((resolve) => setImmediate(resolve));
            assert.equal(lookups, 0);
        } finally { models.User.findAll = find; bot.stopPolling(); }
    });
    await test('database failure retries the update before acknowledging later updates', async () => {
        const offsets = [];
        const originalFind = models.User.findAll;
        let fail = true;
        models.User.findAll = function (...args) {
            if (fail) { fail = false; return Promise.reject(new Error('Injected database outage')); }
            return originalFind.apply(this, args);
        };
        let third;
        const reached = new Promise((resolve) => { third = resolve; });
        transport = async (url, body) => {
            if (url.endsWith('/getUpdates')) {
                offsets.push(body.offset);
                if (offsets.length === 3) { third(); return new Promise(() => {}); }
                return { data: { ok: true, result: [{ update_id: 200, ...message(999, '/help') }, { update_id: 201, ...message(999, '/help') }] } };
            }
            return { data: { ok: true, result: { username: 'offline_test_bot', url: '' } } };
        };
        let timeout;
        try {
            await bot.startPolling(models);
            await Promise.race([reached, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Polling retry timed out')), 6500); })]);
            assert.deepEqual(offsets, [0, 0, 202]);
            assert.ok(bot.getRuntimeStatus().lastSuccessfulPollAt);
            assert.equal(bot.getRuntimeStatus().lastErrorCode, null);
        } finally { clearTimeout(timeout); models.User.findAll = originalFind; bot.stopPolling(); }
    });
    await test('overlapping startup and stop cannot resurrect a retired poller', async () => {
        let finishOld;
        let getMeCalls = 0;
        let polls = 0;
        transport = async (url) => {
            if (url.endsWith('/getMe')) {
                getMeCalls++;
                if (getMeCalls === 1) return new Promise((resolve) => { finishOld = resolve; });
                return { data: { ok: true, result: { username: 'current_test_bot' } } };
            }
            if (url.endsWith('/getUpdates')) { polls++; return new Promise(() => {}); }
            return { data: { ok: true, result: { url: '' } } };
        };
        const retired = bot.startPolling(models);
        await bot.startPolling(models);
        assert.equal(getMeCalls, 1, 'Concurrent starts must reserve startup before the first network await');
        bot.stopPolling();
        await bot.startPolling(models);
        finishOld({ data: { ok: true, result: { username: 'retired_test_bot' } } });
        await retired;
        assert.equal(polls, 1);
        assert.equal(bot.getCachedBotUsername(), 'current_test_bot');
        bot.stopPolling();
    });
    await test('an existing webhook is preserved instead of being silently removed', async () => {
        const methods = [];
        transport = async (url) => {
            const method = url.split('/').pop(); methods.push(method);
            return { data: { ok: true, result: method === 'getWebhookInfo' ? { url: 'https://example.test/existing-webhook' } : { username: 'offline_test_bot' } } };
        };
        await bot.startPolling(models);
        assert.ok(methods.includes('getWebhookInfo'));
        assert.ok(!methods.includes('deleteWebhook'));
        assert.ok(!methods.includes('getUpdates'));
        bot.stopPolling();
    });
    console.log('Telegram staff bot: ' + assertions + ' behavioral tests passed; no Telegram network requests made');
}
main().then(async () => { bot.stopPolling(); axios.post = originalPost; await models.sequelize.close(); })
    .catch(async (err) => { bot.stopPolling(); axios.post = originalPost; console.error(err); await models.sequelize.close(); process.exitCode = 1; });
