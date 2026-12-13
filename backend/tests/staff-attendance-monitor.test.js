'use strict';
process.env.NODE_ENV = 'test';
process.env.USE_SQLITE = 'true';
const assert = require('node:assert/strict');
const { randomUUID } = require('crypto');
const express = require('express');
const request = require('supertest');
const models = require('../models');
const { runWithTenant } = require('../lib/tenantContext');
const { validatePolicy, localClock, consecutiveMissing, systemReminder } = require('../lib/staffAttendancePolicy');
const monitor = require('../services/staffAttendanceMonitor');
assert.equal(models.sequelize.options.storage, ':memory:');
require('../services/panelSettingsLoader').getPanelSettings = async () => ({ siteName: 'Synthetic Organization' });
const tenant = { id: randomUUID(), slug: 'fixture', panelKey: 'fixture' };
const otherTenant = { id: randomUUID(), slug: 'other', panelKey: 'other' };
const staffId = randomUUID(), activeId = randomUUID(), leaveId = randomUUID(), disabledId = randomUUID(), techId = randomUUID();
const actorId = randomUUID();
const config = { enabled: true, timeZone: 'Europe/Istanbul', deadline: '10:00', effectiveFrom: '2026-12-14',
    staffIds: [staffId, activeId, leaveId], workdays: [1, 2, 3, 4, 5], channels: ['telegram', 'whatsapp'], reviewAfterDays: 2,
    exceptions: [{ from: '2026-12-14', to: '2026-12-15', userId: leaveId, reason: 'leave' }] };
const now = value => new Date(value);
const within = fn => runWithTenant(tenant, fn);
const calls = [];
const send = async (channel, user, text) => { calls.push({ channel, id: user.id, text }); return { state: 'accepted', id: 'synthetic-provider-id' }; };

async function main() {
    await models.sequelize.sync({ force: true });
    await models.Tenant.bulkCreate([tenant, otherTenant]);
    await within(async () => {
        await models.User.bulkCreate([staffId, activeId, leaveId, disabledId, techId, actorId].map((id, i) => ({ id,
            tenantId: tenant.id, name: 'Synthetic Staff ' + i, email: 'fixture-' + i + '@example.invalid', password: 'synthetic-only',
            role: id === actorId ? 'owner' : 'agent', isActive: id !== disabledId,
            lastSeenAt: id === activeId ? now('2026-12-14T06:55:00Z') : null })), { hooks: false });
        assert.throws(() => validatePolicy({ ...config, timeZone: 'invalid' }));
        assert.throws(() => validatePolicy({ ...config, deadline: '25:00' }));
        assert.throws(() => validatePolicy({ ...config, effectiveFrom: '2026-02-30' }));
        assert.throws(() => validatePolicy({ ...config, channels: ['sms'] }));
        assert.throws(() => validatePolicy({ ...config, exceptions: [{ userId: techId, from: '2026-12-14', to: '2026-12-15', reason: 'leave' }] }));
        assert.equal(localClock(now('2026-12-13T21:05:00Z'), 'Europe/Istanbul').date, '2026-12-14');
        assert.equal(localClock(now('2026-03-08T07:01:00Z'), 'America/New_York').minute, 181);
        assert.equal((await monitor.runForCurrentTenant({ now: now('2026-12-14T07:00:00Z'), send })).enabled, false);
        await assert.rejects(monitor.savePolicy(config, 0, actorId, now('2026-12-14T06:00:00Z')), e => e.status === 400);
        await assert.rejects(monitor.savePolicy({ ...config, staffIds: [disabledId] }, 0, actorId, now('2026-12-13T06:00:00Z')), e => e.status === 400);
        const policy = await monitor.savePolicy(config, 0, actorId, now('2026-12-13T06:00:00Z'));
        await assert.rejects(monitor.savePolicy(config, 0, actorId, now('2026-12-13T06:00:00Z')), e => e.status === 409);
        const before = await monitor.preview(now('2026-12-14T07:00:00Z'));
        assert.equal(before.data.find(r => r.userId === activeId).present, true, 'Existing session heartbeat counts without a new login');
        assert.equal(before.data.find(r => r.userId === leaveId).exempt, true);
        assert.equal(await models.StaffAttendanceCase.count(), 0, 'Preview never writes');
        await monitor.runForCurrentTenant({ now: now('2026-12-14T06:55:00Z'), send });
        await Promise.all(Array.from({ length: 15 }, () => monitor.runForCurrentTenant({ now: now('2026-12-14T07:00:00Z'), send })));
        assert.equal(calls.length, 2, 'Concurrent workers send at most once per staff/day/channel');
        assert(calls.every(c => c.id === staffId && c.text.includes('سیستم Synthetic Organization')));
        assert(calls.every(c => !c.text.includes('ersan')));
        const notices = await models.StaffAttendanceNotice.findAll();
        assert(notices.every(n => n.senderType === 'system' && n.state === 'accepted'));
        assert.equal(await models.StaffAttendanceCase.count(), 1, 'No rows for leave, active, disabled or unenrolled technical accounts');
        const row = await models.StaffAttendanceCase.findOne();
        assert.equal(row.status, 'pending_review', 'Login absence never automatically decides unexcused absence');
        await assert.rejects(monitor.reviewCase(row.id, { status: 'unexcused', reason: 'manager_review', version: 1 }, actorId, now('2026-12-14T08:00:00Z')), e => e.status === 400);
        await monitor.runForCurrentTenant({ now: now('2026-12-14T07:05:00Z'), send });
        assert.equal(calls.length, 2, 'Repeated job does not resend accepted notices');
        await models.User.update({ lastSeenAt: now('2026-12-14T07:06:00Z') }, { where: { id: staffId } });
        await monitor.runForCurrentTenant({ now: now('2026-12-14T07:10:00Z'), send });
        assert.equal((await row.reload()).status, 'present', 'Late activity clears a pending case');
        assert.equal(calls.length, 2);
        // Next day: failure/timeout is durable and not retried, including after a worker restart.
        await monitor.runForCurrentTenant({ now: now('2026-12-15T06:55:00Z'), send });
        const timeoutSend = async () => { calls.push({ timeout: true }); throw new Error('Synthetic timeout'); };
        await monitor.runForCurrentTenant({ now: now('2026-12-15T07:00:00Z'), send: timeoutSend });
        const afterTimeout = calls.length;
        assert.equal(afterTimeout, 6); // Two missing staff x two channels; leave exempt.
        await monitor.runForCurrentTenant({ now: now('2026-12-15T07:05:00Z'), send });
        assert.equal(calls.length, afterTimeout);
        assert.equal(await models.StaffAttendanceNotice.count({ where: { state: 'unknown' } }), 4);
        const pending = await models.StaffAttendanceCase.findOne({ where: { userId: staffId, date: '2026-12-15' } });
        const reviewed = await monitor.reviewCase(pending.id, { status: 'excused', reason: 'technical', version: pending.version }, actorId, now('2026-12-16T08:00:00Z'));
        assert.equal(reviewed.reviewedBy, actorId);
        await assert.rejects(monitor.reviewCase(pending.id, { status: 'unexcused', reason: 'manager_review', version: pending.version }, actorId, now('2026-12-16T08:00:00Z')), e => e.status === 409);
        // An outage does not trigger catch-up notifications.
        await monitor.runForCurrentTenant({ now: now('2026-12-16T07:20:00Z'), send });
        assert.equal(calls.length, afterTimeout);
        await monitor.runForCurrentTenant({ now: now('2026-12-19T06:55:00Z'), send });
        await monitor.runForCurrentTenant({ now: now('2026-12-19T07:00:00Z'), send });
        assert.equal(calls.length, afterTimeout, 'Weekend skipped');
        await policy.reload();
        await models.User.update({ isActive: false }, { where: { id: staffId } });
        await monitor.savePolicy({ ...config, enabled: false }, policy.version, actorId, now('2026-12-20T08:00:00Z'));
        assert.equal((await monitor.runForCurrentTenant({ send })).enabled, false);
        await models.User.update({ isActive: true }, { where: { id: staffId } });
    });
    await runWithTenant(otherTenant, async () => {
        assert.equal(await monitor.getPolicy(), null);
        assert.equal(await models.StaffAttendanceCase.count(), 0);
        await assert.rejects(monitor.savePolicy(config, 0, actorId, now('2026-12-13T06:00:00Z')), e => e.status === 400);
    });
    await assert.rejects(monitor.getPolicy(), e => e.status === 400);
    assert.equal(consecutiveMissing(config, '2026-12-16', staffId, [{ date: '2026-12-15', userId: staffId, status: 'pending_review' }, { date: '2026-12-14', userId: staffId, status: 'pending_review' }]), 3);
    assert.equal(consecutiveMissing(config, '2026-12-16', staffId, []), 1, 'Gaps break streaks');
    assert(systemReminder('Organization', 2).includes('2 روز کاری'));
    // Transport fixtures never use a real token, phone, or network request.
    const settings = require('../services/panelSettingsLoader');
    const axios = require('axios');
    let providerCalls = 0;
    const originalPost = axios.post;
    axios.post = async (_url, payload) => {
        providerCalls++;
        assert.deepEqual(Object.keys(payload).sort(), ['chat_id', 'disable_web_page_preview', 'text']);
        return { data: { ok: true, result: { message_id: 42 } } };
    };
    await within(async () => {
        assert.equal((await monitor.defaultSend('telegram', { telegramChatId: '123' }, 'Synthetic system notice')).state, 'unavailable', 'No global bot fallback');
        assert.equal(providerCalls, 0);
        settings.getPanelSettings = async () => ({ telegramBotToken: 'synthetic-token' });
        assert.equal((await monitor.defaultSend('telegram', { telegramChatId: '-123' }, 'Synthetic')).state, 'unavailable', 'Never send staff reminders to a group');
        assert.equal((await monitor.defaultSend('telegram', { telegramChatId: '123' }, 'Synthetic')).state, 'accepted');
        axios.post = async () => { throw new Error('Synthetic provider uncertainty'); };
        assert.equal((await monitor.defaultSend('telegram', { telegramChatId: '123' }, 'Synthetic')).state, 'unknown');
        const loader = require('../lib/whatsappConnectionLoader');
        loader.getWhatsappConnectionConfig = async () => ({ connectionMode: 'gateway', gatewayEnabled: true, gatewayUrl: 'http://synthetic.invalid' });
        const gateway = require('../lib/gatewayClient');
        gateway.gatewayPost = async (_path, payload) => {
            assert.deepEqual(Object.keys(payload).sort(), ['message', 'to'], 'No employee sender ID or impersonation');
            return { data: { messageId: 'synthetic-wa-id' } };
        };
        assert.equal((await monitor.defaultSend('whatsapp', { phone: '+1 (555) 000-0001' }, 'Synthetic')).state, 'accepted');
        assert.equal((await monitor.defaultSend('whatsapp', { phone: '123@lid' }, 'Synthetic')).state, 'unavailable');
        // Re-enable a future schedule to verify shared destinations are deduplicated across logins.
        const p = await monitor.getPolicy();
        await monitor.savePolicy({ ...config, effectiveFrom: '2026-12-21' }, p.version, actorId, now('2026-12-20T07:00:00Z'));
        await models.User.update({ phone: '15550000001', telegramChatId: '1234' }, { where: { id: [staffId, activeId] } });
        settings.getPanelSettings = async () => ({ siteName: 'Synthetic Organization' });
        const sharedCalls = [];
        const sharedSend = async (channel, user) => { sharedCalls.push(channel + ':' + (user.phone || user.id)); return { state: 'accepted', id: 'synthetic' }; };
        await monitor.runForCurrentTenant({ now: now('2026-12-21T06:55:00Z'), send: sharedSend });
        await monitor.runForCurrentTenant({ now: now('2026-12-21T07:00:00Z'), send: sharedSend });
        assert.equal(sharedCalls.length, 4, 'Two shared channels delivered once, plus two for the third staff member');
        assert.equal(await models.StaffAttendanceNotice.count({ where: { state: 'shared_recipient' } }), 2);
        const day21 = await models.StaffAttendanceCase.findOne({ where: { userId: staffId, date: '2026-12-21' } });
        await assert.rejects(monitor.reviewCase(day21.id, { status: 'unexcused', reason: 'manager_review', version: day21.version }, staffId, now('2026-12-22T08:00:00Z')), e => e.status === 400);
        const decision = await monitor.reviewCase(day21.id, { status: 'unexcused', reason: 'manager_review', version: day21.version }, actorId, now('2026-12-22T08:00:00Z'));
        assert.equal(decision.status, 'unexcused');
        assert.equal(decision.reviewedBy, actorId, 'A final decision always records its human reviewer');
        await monitor.runForCurrentTenant({ now: now('2026-12-22T06:55:00Z'), send: sharedSend });
        const update = models.StaffAttendanceNotice.prototype.update;
        models.StaffAttendanceNotice.prototype.update = async () => { throw new Error('Synthetic receipt storage failure after provider accepted'); };
        await assert.rejects(monitor.runForCurrentTenant({ now: now('2026-12-22T07:00:00Z'), send: sharedSend }));
        models.StaffAttendanceNotice.prototype.update = update;
        assert.equal(await models.StaffAttendanceNotice.count({ where: { state: 'started' } }), 1);
        await monitor.runForCurrentTenant({ now: now('2026-12-22T07:05:00Z'), send: sharedSend });
        const afterRecovery = sharedCalls.length;
        await monitor.runForCurrentTenant({ now: now('2026-12-22T07:10:00Z'), send: sharedSend });
        assert.equal(sharedCalls.length, afterRecovery, 'Receipt storage failure never triggers a duplicate after recovery');
    });
    axios.post = originalPost;
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: actorId, role: req.headers['x-role'] || 'agent' }; req.canAccess = () => !req.headers['x-deny-section']; runWithTenant(req.headers['x-other-tenant'] ? otherTenant : tenant, next); });
    app.use('/monitor', require('../routes/staffAttendanceMonitor'));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
    assert.equal((await request(app).get('/monitor')).status, 403);
    assert.equal((await request(app).get('/monitor').set('x-role', 'owner')).status, 200);
    assert.equal((await request(app).get('/monitor').set('x-role', 'owner').set('x-deny-section', '1')).status, 403);
    const casePage = await request(app).get('/monitor/cases?limit=2').set('x-role', 'owner');
    assert.equal(casePage.status, 200);
    assert.equal(casePage.body.data.length, 2);
    assert(casePage.body.total > 2);
    const foreignPage = await request(app).get('/monitor/cases').set('x-role', 'owner').set('x-other-tenant', '1');
    assert.equal(foreignPage.body.total, 0);
    const foreignReview = await request(app).post('/monitor/cases/' + casePage.body.data[0].id + '/review')
        .set('x-role', 'owner').set('x-other-tenant', '1').send({ status: 'unexcused', reason: 'manager_review', version: 1 });
    assert.equal(foreignReview.status, 404);
    console.log('Staff attendance monitor: isolated schedule, presence, scope, review and idempotence tests passed');
    await models.sequelize.close();
}
main().catch(async e => { console.error(e); await models.sequelize.close(); process.exitCode = 1; });
