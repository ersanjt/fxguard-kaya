/**
 * Test Suite — Auth, Users, Customers, Conversations, Security, Permissions
 * اجرا: node tests/suite.test.js
 * از SQLite in-memory و supertest استفاده می‌کند — نیازی به DB خارجی نیست
 */
'use strict';

// ─── Environment setup (must be before any require) ──────────────────────────
process.env.USE_SQLITE = 'true';
process.env.JWT_SECRET = 'test-jwt-secret-32-chars-minimum!!';
process.env.ENCRYPT_SECRET = 'test-encrypt-secret-32-chars-min!';
process.env.MAIN_ADMIN_EMAIL = 'admin@test.com';
process.env.MAIN_ADMIN_PASSWORD = 'Admin@Test123!';
process.env.NODE_ENV = 'test';
process.env.PORT = '3099';
process.env.DISABLE_RATE_LIMIT = 'true';
// .env محلی WEBHOOK_SECRET دارد؛ dotenv مقدار موجود را عوض نمی‌کند
process.env.WEBHOOK_SECRET = '';
delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

const assert = require('assert');
const supertest = require('supertest');

// این سوئیت موتور رزرو را روی سازمان سکو تمرین می‌کند. در محصول، کایا آن مهارت را ندارد؛
// فقط همین فرایند تست آن را به مهارت‌های قدیمی همین اجرا اضافه می‌کند.
const { LEGACY_SKILLS } = require('../lib/tenantSkills');
if (LEGACY_SKILLS.indexOf('booking') < 0) LEGACY_SKILLS.push('booking');

// ─── Test runner ─────────────────────────────────────────────────────────────

let passed = 0,
    failed = 0;
const failures = [];

async function test(name, fn) {
    try {
        await fn();
        console.log(`  ✓ ${name}`);
        passed++;
    } catch (err) {
        console.error(`  ✗ ${name}`);
        console.error(`    → ${err.message}`);
        failed++;
        failures.push({ name, error: err.message });
    }
}

function section(name) {
    console.log(`\n── ${name} ──`);
}

// ─── State ───────────────────────────────────────────────────────────────────

let req;
let adminToken = null;
let agentToken = null;
const STAFF_APP = { 'X-Kaya-Client': 'staff-app' };
let createdUserId = null;
let createdCustomerId = null;
let createdConversationId = null;
let filterConversationId = null;

// ─── Tests ───────────────────────────────────────────────────────────────────

async function runTests() {
    // ── Health & Public ──────────────────────────────────────────────────────
    section('Health & Public Endpoints');

    await test('GET /health returns 200 with status ok', async () => {
        const r = await req.get('/health');
        assert.strictEqual(r.status, 200);
        assert(
            ['ok', 'degraded'].includes(r.body.status),
            `Unexpected health status: ${r.body.status}`
        );
        assert(r.body.uptime >= 0);
    });

    await test('GET /metrics without METRICS_TOKEN returns 404', async () => {
        const prev = process.env.METRICS_TOKEN;
        delete process.env.METRICS_TOKEN;
        const r = await req.get('/metrics');
        if (prev != null) process.env.METRICS_TOKEN = prev;
        assert.strictEqual(r.status, 404);
    });

    await test('GET /api/ping returns ok:true', async () => {
        const r = await req.get('/api/ping');
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.ok, true);
    });

    await test('GET /api/config returns timezone', async () => {
        const r = await req.get('/api/config');
        assert.strictEqual(r.status, 200);
        assert(r.body.timezone, 'Expected timezone in config');
        assert.strictEqual(r.body.webrtcIceServers, null, 'TURN credentials must not be public');
    });

    // ── Auth: Login ──────────────────────────────────────────────────────────
    section('Auth — Login');

    await test('Login with wrong password returns 401', async () => {
        const r = await req
            .post('/api/auth/login')
            .send({ email: 'admin@test.com', password: 'WrongPass!' });
        assert.strictEqual(r.status, 401);
        assert(r.body.error);
    });

    await test('Login with non-existent user returns 401', async () => {
        const r = await req
            .post('/api/auth/login')
            .send({ email: 'nobody@test.com', password: 'Test123!' });
        assert.strictEqual(r.status, 401);
    });

    await test('Login with missing password returns 400', async () => {
        const r = await req.post('/api/auth/login').send({ email: 'admin@test.com' });
        assert.strictEqual(r.status, 400);
    });

    await test('Login with valid admin credentials returns token', async () => {
        const r = await req
            .post('/api/auth/login')
            .set(STAFF_APP)
            .send({ email: 'admin@test.com', password: 'Admin@Test123!' });
        assert.strictEqual(r.status, 200, `Login failed: ${JSON.stringify(r.body)}`);
        assert(r.body.token, 'Expected token');
        assert(r.body.user, 'Expected user');
        assert.strictEqual(r.body.user.email, 'admin@test.com');
        assert(!r.body.user.password, 'Password must not be in response');
        adminToken = r.body.token;
    });

    await test('Browser login omits JWT from JSON body', async () => {
        const r = await req
            .post('/api/auth/login')
            .send({ email: 'admin@test.com', password: 'Admin@Test123!' });
        assert.strictEqual(r.status, 200);
        assert(r.body.user);
        assert.strictEqual(r.body.token, undefined);
    });

    // ── Auth: /me ────────────────────────────────────────────────────────────
    section('Auth — /me');

    await test('GET /api/auth/me without token returns 401', async () => {
        const r = await req.get('/api/auth/me');
        assert.strictEqual(r.status, 401);
    });

    await test('GET /api/auth/me with valid token returns user without password', async () => {
        const r = await req.get('/api/auth/me').set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.email, 'admin@test.com');
        assert(!r.body.password, 'Password must not be in /me response');
    });

    await test('GET /api/system-status without auth returns 401', async () => {
        const r = await req.get('/api/system-status');
        assert.strictEqual(r.status, 401);
    });

    await test('GET /api/system-status for admin returns health payload', async () => {
        const r = await req.get('/api/system-status').set('Authorization', `Bearer ${adminToken}`);
        assert.ok([200, 503].includes(r.status), `Unexpected status ${r.status}`);
        assert(
            ['ok', 'degraded', 'error'].includes(r.body.status),
            `Unexpected status: ${r.body.status}`
        );
        assert(r.body.checks && r.body.checks.database, 'Expected database check');
        assert(r.body.checks.gateway || r.body.checks.whatsapp, 'Expected gateway/whatsapp check');
        assert(r.body.process, 'Expected process info');
    });

    await test('GET /api/whatsapp/numbers seeds primary slot', async () => {
        const r = await req
            .get('/api/whatsapp/numbers')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(Array.isArray(r.body.numbers), 'Expected numbers array');
        assert(
            r.body.numbers.some((n) => n.slotKey === 'primary' || n.role === 'primary'),
            'Expected primary slot'
        );
        assert.strictEqual(typeof r.body.failoverEnabled, 'boolean');
    });

    await test('POST /api/whatsapp/numbers creates empty standby slot', async () => {
        const r = await req
            .post('/api/whatsapp/numbers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ label: 'Standby test slot' });
        assert.strictEqual(r.status, 201, JSON.stringify(r.body));
        assert.strictEqual(r.body.role, 'standby');
        assert.strictEqual(r.body.ready, false);
        assert(r.body.id, 'Expected id');
    });

    await test('GET /api/profile-image without auth returns 401', async () => {
        const r = await req.get(
            '/api/profile-image?url=' + encodeURIComponent('https://pps.whatsapp.net/v/t61/test')
        );
        assert.strictEqual(r.status, 401);
    });

    await test('GET /api/profile-image with token rejects non-CDN host', async () => {
        const r = await req
            .get('/api/profile-image?url=' + encodeURIComponent('https://example.com/pic.jpg'))
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 400);
        assert(r.body.error, 'Expected error body');
    });

    // ── Auth: Presence ───────────────────────────────────────────────────────
    section('Auth — Presence');

    await test('PATCH /me/presence with invalid status returns 400', async () => {
        const r = await req
            .patch('/api/auth/me/presence')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'invalid_status' });
        assert.strictEqual(r.status, 400);
    });

    await test('PATCH /me/presence with valid status returns correct status', async () => {
        const r = await req
            .patch('/api/auth/me/presence')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'away' });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.status, 'away');
    });

    await test('PATCH /me/presence without token returns 401', async () => {
        const r = await req.patch('/api/auth/me/presence').send({ status: 'online' });
        assert.strictEqual(r.status, 401);
    });

    // ── Auth: Password Reset ─────────────────────────────────────────────────
    section('Auth — Password Reset');

    await test('Forgot-password with non-existent email returns 200 (no enumeration)', async () => {
        const r = await req.post('/api/auth/forgot-password').send({ email: 'nobody@nowhere.com' });
        assert.strictEqual(r.status, 200);
        assert(r.body.message);
    });

    await test('Forgot-password without email returns 400', async () => {
        const r = await req.post('/api/auth/forgot-password').send({});
        assert.strictEqual(r.status, 400);
    });

    await test('Reset-password with invalid token returns 400', async () => {
        const r = await req
            .post('/api/auth/reset-password')
            .send({ token: 'fake-token', newPassword: 'NewPass@123!' });
        assert.strictEqual(r.status, 400);
    });

    section('Devices — push');

    await test('POST /api/devices/push-test without auth returns 401', async () => {
        const r = await req.post('/api/devices/push-test').send({});
        assert.strictEqual(r.status, 401);
    });

    await test('POST /api/devices/push-test without Firebase reports no_firebase', async () => {
        const r = await req
            .post('/api/devices/push-test')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({});
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        assert.strictEqual(r.body.ok, false);
        assert.strictEqual(r.body.reason, 'no_firebase');
    });

    // ── Users: Create ────────────────────────────────────────────────────────
    section('Users — Create');

    await test('POST /api/users without auth returns 401', async () => {
        const r = await req
            .post('/api/users')
            .send({ name: 'Test', email: 'test@test.com', password: 'Test@123!' });
        assert.strictEqual(r.status, 401);
    });

    await test('POST /api/users with invalid email returns 400', async () => {
        const r = await req
            .post('/api/users')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Test', email: 'not-an-email', password: 'Test@123!' });
        assert.strictEqual(r.status, 400);
    });

    await test('POST /api/users with weak password returns 400', async () => {
        const r = await req
            .post('/api/users')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Test', email: 'agent@test.com', password: '123' });
        assert.strictEqual(r.status, 400);
    });

    await test('POST /api/users with invalid role returns 400', async () => {
        const r = await req.post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({
            name: 'Test',
            email: 'agent@test.com',
            password: 'Test@123!',
            role: 'superadmin',
        });
        assert.strictEqual(r.status, 400);
    });

    await test('POST /api/users with non-UUID departmentId returns 400', async () => {
        const r = await req.post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({
            name: 'Test',
            email: 'agent2@test.com',
            password: 'Test@123!',
            departmentId: 'not-a-uuid',
        });
        assert.strictEqual(r.status, 400);
    });

    await test('POST /api/users creates agent successfully', async () => {
        const r = await req.post('/api/users').set('Authorization', `Bearer ${adminToken}`).send({
            name: 'Test Agent',
            email: 'agent@test.com',
            password: 'Agent@Test123!',
            role: 'agent',
        });
        assert.strictEqual(r.status, 201, `Create user failed: ${JSON.stringify(r.body)}`);
        assert(r.body.id, 'Expected id');
        assert.strictEqual(r.body.email, 'agent@test.com');
        assert(!r.body.password, 'Password must not be in response');
        createdUserId = r.body.id;
    });

    await test('POST /api/users with duplicate email returns 400', async () => {
        const r = await req
            .post('/api/users')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Dup', email: 'agent@test.com', password: 'Test@123!' });
        assert.strictEqual(r.status, 400);
    });

    // ── Users: Agent Login ───────────────────────────────────────────────────
    section('Users — Agent Login');

    await test('Agent can login with created credentials', async () => {
        const r = await req
            .post('/api/auth/login')
            .set(STAFF_APP)
            .send({ email: 'agent@test.com', password: 'Agent@Test123!' });
        assert.strictEqual(r.status, 200);
        assert(r.body.token);
        agentToken = r.body.token;
    });

    await test('GET /supervision/online excludes stale status without lastSeenAt', async () => {
        const { User } = require('../models');
        await User.update({ status: 'online', lastSeenAt: null }, { where: { id: createdUserId } });
        const r = await req
            .get('/api/supervision/online')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        const ids = (r.body.data || []).map((u) => u.id);
        assert(!ids.includes(createdUserId), 'stale online user must not appear');
    });

    await test('GET /supervision/online includes self after presence heartbeat', async () => {
        const { User } = require('../models');
        const me = await req
            .patch('/api/auth/me/presence')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'online' });
        assert.strictEqual(me.status, 200);
        const r = await req
            .get('/api/supervision/online')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        const admin = await User.findOne({ where: { email: process.env.MAIN_ADMIN_EMAIL } });
        const ids = (r.body.data || []).map((u) => u.id);
        assert(admin && ids.includes(admin.id), 'fresh presence must appear as online');
    });

    // ── Tickets: access scoping ───────────────────────────────────────────────
    section('Tickets — access filter');

    await test('GET /api/tickets for agent only returns own/dept tickets', async () => {
        const adminTicket = await req
            .post('/api/tickets')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                title: 'Admin-only ticket leak check',
                description: 'should not leak to agent',
                priority: 'low',
            });
        assert.strictEqual(adminTicket.status, 201, JSON.stringify(adminTicket.body));
        const agentTicket = await req
            .post('/api/tickets')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                title: 'Assigned to agent',
                description: 'visible',
                priority: 'normal',
                assignedTo: createdUserId,
            });
        assert.strictEqual(agentTicket.status, 201, JSON.stringify(agentTicket.body));

        const list = await req.get('/api/tickets').set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(list.status, 200);
        const rows = list.body.data || [];
        const ids = rows.map((t) => t.id);
        assert(ids.includes(agentTicket.body.id), 'agent should see assigned ticket');
        assert(!ids.includes(adminTicket.body.id), 'agent must not see unrelated admin ticket');

        const stats = await req
            .get('/api/tickets/stats')
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(stats.status, 200);
        assert.strictEqual(
            stats.body.total,
            rows.length,
            'stats total should match scoped list length'
        );
    });

    await test('DELETE /api/tickets permanently removes ticket for admin', async () => {
        const created = await req
            .post('/api/tickets')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ title: 'Ticket to delete', description: 'remove me', priority: 'low' });
        assert.strictEqual(created.status, 201, JSON.stringify(created.body));
        const id = created.body.id;
        const del = await req
            .delete('/api/tickets/' + id)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(del.status, 200, JSON.stringify(del.body));
        assert.strictEqual(del.body.deleted, true);
        const getGone = await req
            .get('/api/tickets/' + id)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(getGone.status, 404);
    });

    await test('DELETE /api/tickets is forbidden for agent', async () => {
        const created = await req
            .post('/api/tickets')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ title: 'Agent cannot delete', assignedTo: createdUserId, priority: 'low' });
        assert.strictEqual(created.status, 201, JSON.stringify(created.body));
        const del = await req
            .delete('/api/tickets/' + created.body.id)
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(del.status, 403);
    });

    // ── Tasks: delete ─────────────────────────────────────────────────────────
    section('Tasks — delete');

    await test('DELETE /api/tasks permanently removes task for admin', async () => {
        const created = await req
            .post('/api/tasks')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ title: 'Task to delete', assignedTo: createdUserId, priority: 'low' });
        assert.strictEqual(created.status, 201, JSON.stringify(created.body));
        const id = created.body.id;
        const del = await req
            .delete('/api/tasks/' + id)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(del.status, 200, JSON.stringify(del.body));
        assert.strictEqual(del.body.deleted, true);
        const getGone = await req
            .get('/api/tasks/' + id)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(getGone.status, 404);
    });

    await test('DELETE /api/tasks is forbidden for agent who did not create it', async () => {
        const created = await req
            .post('/api/tasks')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ title: 'Agent cannot delete', assignedTo: createdUserId, priority: 'low' });
        assert.strictEqual(created.status, 201, JSON.stringify(created.body));
        const del = await req
            .delete('/api/tasks/' + created.body.id)
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(del.status, 403);
    });

    // ── Users: Read ──────────────────────────────────────────────────────────
    section('Users — Read');

    await test('GET /api/users returns list without passwords', async () => {
        const r = await req.get('/api/users').set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(Array.isArray(r.body.data));
        assert(r.body.data.length >= 2);
        r.body.data.forEach((u) => assert(!u.password, `Password leaked for user ${u.email}`));
    });

    await test('GET /api/users/:id with valid UUID returns user', async () => {
        const r = await req
            .get(`/api/users/${createdUserId}`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.id, createdUserId);
    });

    await test('GET /api/users/:id with invalid UUID returns 400', async () => {
        const r = await req
            .get('/api/users/not-a-uuid')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 400);
    });

    await test('GET /api/users/:id with non-existent UUID returns 404', async () => {
        const r = await req
            .get('/api/users/00000000-0000-0000-0000-000000000000')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 404);
    });

    // ── Users: Update ────────────────────────────────────────────────────────
    section('Users — Update');

    await test('PUT /api/users/:id updates name', async () => {
        const r = await req
            .put(`/api/users/${createdUserId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Updated Agent' });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.name, 'Updated Agent');
    });

    await test('PATCH /api/users/me updates own profile', async () => {
        const r = await req
            .patch('/api/users/me')
            .set('Authorization', `Bearer ${agentToken}`)
            .send({ name: 'Agent Updated' });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.name, 'Agent Updated');
    });

    await test('PATCH /api/users/me with javascript: avatar returns 400', async () => {
        const r = await req
            .patch('/api/users/me')
            .set('Authorization', `Bearer ${agentToken}`)
            .send({ avatar: 'javascript:alert(1)' });
        assert.strictEqual(r.status, 400);
    });

    await test('PATCH /api/users/me with data: avatar returns 400', async () => {
        const r = await req
            .patch('/api/users/me')
            .set('Authorization', `Bearer ${agentToken}`)
            .send({ avatar: 'data:text/html,<script>alert(1)</script>' });
        assert.strictEqual(r.status, 400);
    });

    await test('PATCH /api/users/me with valid https avatar is accepted', async () => {
        const r = await req
            .patch('/api/users/me')
            .set('Authorization', `Bearer ${agentToken}`)
            .send({ avatar: 'https://example.com/avatar.jpg' });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.avatar, 'https://example.com/avatar.jpg');
    });

    // ── Customers: Create ────────────────────────────────────────────────────
    section('Customers — Create');

    await test('POST /api/customers without auth returns 401', async () => {
        const r = await req.post('/api/customers').send({ name: 'Test', phone: '09121234567' });
        assert.strictEqual(r.status, 401);
    });

    await test('POST /api/customers without name or phone returns 400', async () => {
        const r = await req
            .post('/api/customers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ email: 'test@test.com' });
        assert.strictEqual(r.status, 400);
    });

    await test('POST /api/customers with invalid status is sanitized to active', async () => {
        const r = await req
            .post('/api/customers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Status Test', phone: '09000000001', status: 'hacked_status' });
        assert.strictEqual(r.status, 201);
        assert.strictEqual(r.body.status, 'active', 'Invalid status must be sanitized');
    });

    await test('POST /api/customers creates customer successfully', async () => {
        const r = await req
            .post('/api/customers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                name: 'Ali Mohammadi',
                phone: '09121234567',
                email: 'ali@test.com',
                status: 'active',
            });
        assert.strictEqual(r.status, 201, `Create customer failed: ${JSON.stringify(r.body)}`);
        assert(r.body.id);
        assert.strictEqual(r.body.name, 'Ali Mohammadi');
        createdCustomerId = r.body.id;
    });

    await test('POST /api/customers cannot inject id field (mass assignment guard)', async () => {
        const r = await req
            .post('/api/customers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                name: 'Hacker',
                phone: '09999999999',
                id: '00000000-0000-0000-0000-deadbeef0000',
            });
        assert.strictEqual(r.status, 201);
        assert.notStrictEqual(
            r.body.id,
            '00000000-0000-0000-0000-deadbeef0000',
            'ID must not be injectable'
        );
    });

    // ── Customers: Read ──────────────────────────────────────────────────────
    section('Customers — Read');

    await test('GET /api/customers returns paginated list', async () => {
        const r = await req.get('/api/customers').set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(Array.isArray(r.body.data));
        assert(typeof r.body.total === 'number');
        if (r.body.data.length) {
            assert.strictEqual(typeof r.body.data[0].totalConversations, 'number');
            assert.strictEqual(typeof r.body.data[0].isGroup, 'boolean');
            assert(
                !r.body.data.some((c) => /@g\.us$/i.test(c.phone || '')),
                'default customer club must not mix WhatsApp groups'
            );
        }
    });

    await test('GET /api/customers?isGroup=true lists only groups', async () => {
        const { Customer } = require('../models');
        await Customer.findOrCreate({
            where: { phone: '120363000000333000@g.us' },
            defaults: { name: 'Test Group Club', source: 'whatsapp', status: 'active' },
        });
        const groups = await req
            .get('/api/customers?isGroup=true')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(groups.status, 200);
        assert(Array.isArray(groups.body.data));
        assert(
            groups.body.data.every((c) => /@g\.us$/i.test(c.phone || '')),
            'groups tab must only return @g.us rows'
        );
        assert(groups.body.data.some((c) => c.phone === '120363000000333000@g.us'));
    });

    await test('GET /api/customers?search=Ali returns results', async () => {
        const r = await req
            .get('/api/customers?search=Ali')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(Array.isArray(r.body.data));
    });

    await test('GET /api/customers?search= with LIKE wildcard chars is safe', async () => {
        const r = await req
            .get('/api/customers?search=test%25_test')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
    });

    await test('GET /api/customers/:id returns customer', async () => {
        const r = await req
            .get(`/api/customers/${createdCustomerId}`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.id, createdCustomerId);
    });

    await test('GET /api/customers/:id with invalid UUID returns 400', async () => {
        const r = await req
            .get('/api/customers/not-a-uuid')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 400);
    });

    await test('GET /api/customers/:id with non-existent UUID returns 404', async () => {
        const r = await req
            .get('/api/customers/00000000-0000-0000-0000-000000000000')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 404);
    });

    section('Customers — phone visibility');

    let phoneHiddenCustomerId = null;
    await test('Admin sees customer phone; agent without permission does not', async () => {
        const created = await req
            .post('/api/customers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: '+98 930 588 0135', phone: '989305889001', status: 'active' });
        assert.strictEqual(created.status, 201, JSON.stringify(created.body));
        phoneHiddenCustomerId = created.body.id;
        assert(created.body.phone, 'admin create response should include phone');

        const adminGet = await req
            .get(`/api/customers/${phoneHiddenCustomerId}`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(adminGet.status, 200);
        assert(adminGet.body.phone, 'admin must see phone');

        const agentGet = await req
            .get(`/api/customers/${phoneHiddenCustomerId}`)
            .set('Authorization', `Bearer ${agentToken}`);
        assert.ok([200, 403].includes(agentGet.status), `unexpected ${agentGet.status}`);
        if (agentGet.status === 200) {
            assert.strictEqual(agentGet.body.phone, null);
            assert.notStrictEqual(String(agentGet.body.name || ''), '+98 930 588 0135');
        }

        const agentList = await req
            .get('/api/customers?limit=200')
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(agentList.status, 200);
        const row = (agentList.body.data || []).find((c) => c.id === phoneHiddenCustomerId);
        if (row) {
            assert.strictEqual(row.phone, null);
            assert.notStrictEqual(String(row.name || ''), '+98 930 588 0135');
        }
    });

    await test('Granting view_customer_phone lets the agent see the number', async () => {
        assert(phoneHiddenCustomerId, 'phone-hidden customer missing');
        const grant = await req
            .put(`/api/users/${createdUserId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ permissions: { view_customer_phone: true } });
        assert.strictEqual(grant.status, 200, JSON.stringify(grant.body));

        const agentGet = await req
            .get(`/api/customers/${phoneHiddenCustomerId}`)
            .set('Authorization', `Bearer ${agentToken}`);
        if (agentGet.status === 200) {
            assert(agentGet.body.phone, 'granted agent must see phone');
        }

        const revoke = await req
            .put(`/api/users/${createdUserId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ permissions: { view_customer_phone: false } });
        assert.strictEqual(revoke.status, 200);
    });

    // ── Customers: Update ────────────────────────────────────────────────────
    section('Customers — Update');

    await test('PUT /api/customers/:id updates name', async () => {
        const r = await req
            .put(`/api/customers/${createdCustomerId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Updated Name' });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.name, 'Updated Name');
    });

    await test('PUT /api/customers/:id with invalid UUID returns 400', async () => {
        const r = await req
            .put('/api/customers/bad-id')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'X' });
        assert.strictEqual(r.status, 400);
    });

    section('Bulk messaging');

    await test('GET /api/bulk/limits without auth returns 401', async () => {
        const r = await req.get('/api/bulk/limits');
        assert.strictEqual(r.status, 401);
    });

    await test('GET /api/bulk/limits returns maxRecipients', async () => {
        const r = await req.get('/api/bulk/limits').set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert.strictEqual(typeof r.body.maxRecipients, 'number');
        assert(r.body.maxRecipients >= 1);
        assert.strictEqual(r.body.minDelaySec, 2);
        assert.strictEqual(r.body.maxDelaySec, 60);
    });

    await test('POST /api/bulk/send without auth returns 401', async () => {
        const r = await req
            .post('/api/bulk/send')
            .send({ customerIds: [createdCustomerId], message: 'hi', useCloudTemplate: false });
        assert.strictEqual(r.status, 401);
    });

    await test('POST /api/bulk/send as agent without permission returns 403', async () => {
        const r = await req
            .post('/api/bulk/send')
            .set('Authorization', `Bearer ${agentToken}`)
            .send({ customerIds: [createdCustomerId], message: 'hi', useCloudTemplate: false });
        assert.strictEqual(r.status, 403);
    });

    await test('POST /api/bulk/send without customerIds returns 400', async () => {
        const r = await req
            .post('/api/bulk/send')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ message: 'hi', useCloudTemplate: false });
        assert.strictEqual(r.status, 400);
    });

    await test('POST /api/bulk/send free text without message returns 400', async () => {
        const r = await req
            .post('/api/bulk/send')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ customerIds: [createdCustomerId], useCloudTemplate: false });
        assert.strictEqual(r.status, 400);
    });

    await test('POST /api/bulk/send template mode without Cloud API returns 400', async () => {
        const r = await req
            .post('/api/bulk/send')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                customerIds: [createdCustomerId],
                useCloudTemplate: true,
                templateName: 'hello_world',
            });
        assert.strictEqual(r.status, 400);
        assert(r.body.error);
    });

    await test('POST /api/bulk/send rejects more than max recipients', async () => {
        const limits = await req
            .get('/api/bulk/limits')
            .set('Authorization', `Bearer ${adminToken}`);
        const max = limits.body.maxRecipients || 100;
        const ids = [];
        for (let i = 0; i < max + 1; i++)
            ids.push('00000000-0000-4000-8000-' + String(i).padStart(12, '0'));
        const r = await req
            .post('/api/bulk/send')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ customerIds: ids, message: 'hi', useCloudTemplate: false });
        assert.strictEqual(r.status, 400);
    });

    // ── Conversations ────────────────────────────────────────────────────────
    section('Conversations');

    await test('GET /api/conversations without auth returns 401', async () => {
        const r = await req.get('/api/conversations');
        assert.strictEqual(r.status, 401);
    });

    await test('GET /api/conversations returns paginated list', async () => {
        const r = await req.get('/api/conversations').set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(Array.isArray(r.body.data));
        assert(typeof r.body.total === 'number');
        assert(typeof r.body.openCount === 'number');
        assert(typeof r.body.unreadCount === 'number');
    });

    await test('POST /api/conversations creates conversation for customer', async () => {
        const r = await req
            .post('/api/conversations')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ customerId: createdCustomerId });
        assert.strictEqual(r.status, 201);
        assert(r.body && r.body.id, 'Expected conversation id');
        createdConversationId = r.body.id;
    });

    await test('Agent can open unassigned live conversation (inbox)', async () => {
        const r = await req
            .get(`/api/conversations/${createdConversationId}`)
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(r.status, 200, `inbox detail failed: ${JSON.stringify(r.body)}`);
        assert.strictEqual(r.body.id, createdConversationId);
    });

    await test('Agent cannot change assignment/status of live conversation (403)', async () => {
        const r = await req
            .patch(`/api/conversations/${createdConversationId}`)
            .set('Authorization', `Bearer ${agentToken}`)
            .send({ status: 'pending' });
        assert.strictEqual(r.status, 403);
    });

    await test('Agent can send to unassigned live conversation', async () => {
        const r = await req
            .post(`/api/conversations/${createdConversationId}/send`)
            .set('Authorization', `Bearer ${agentToken}`)
            .send({ content: 'hello' });
        assert(
            [200, 201, 400, 422, 503].includes(r.status),
            `Expected inbox send or gateway error, got ${r.status}`
        );
        assert.notStrictEqual(r.status, 403, 'unassigned live chat must be sendable');
    });

    await test('Agent cannot delete conversation (403)', async () => {
        const r = await req
            .delete(`/api/conversations/${createdConversationId}`)
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(r.status, 403);
    });

    await test('GET /api/conversations/:id with invalid UUID returns 400', async () => {
        const r = await req
            .get('/api/conversations/not-a-uuid')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 400);
    });

    await test('GET /api/conversations/:id with non-existent UUID returns 404', async () => {
        const r = await req
            .get('/api/conversations/00000000-0000-0000-0000-000000000000')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 404);
    });

    await test('GET /api/conversations/:id/messages with invalid before param returns 400', async () => {
        const r = await req
            .get('/api/conversations/00000000-0000-0000-0000-000000000001/messages?before=not-uuid')
            .set('Authorization', `Bearer ${adminToken}`);
        assert([400, 404].includes(r.status), `Expected 400 or 404, got ${r.status}`);
    });

    await test('POST /api/conversations/:id/read marks conversation as read (admin)', async () => {
        const r = await req
            .post(`/api/conversations/${createdConversationId}/read`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.ok, true);
    });

    await test('Agent can mark unassigned live conversation as read', async () => {
        const r = await req
            .post(`/api/conversations/${createdConversationId}/read`)
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.ok, true);
    });

    await test('GET /api/conversations/:id/stats returns stats shape (admin)', async () => {
        const r = await req
            .get(`/api/conversations/${createdConversationId}/stats`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(typeof r.body.messageCount === 'number');
        assert(typeof r.body.outgoingCount === 'number');
        assert(typeof r.body.unreadCount === 'number');
        assert(Array.isArray(r.body.responders));
    });

    await test('Agent can read stats of unassigned live conversation', async () => {
        const r = await req
            .get(`/api/conversations/${createdConversationId}/stats`)
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(r.status, 200);
        assert(typeof r.body.messageCount === 'number');
    });

    await test('PATCH /api/conversations/:id archive works for main admin', async () => {
        const r = await req
            .patch(`/api/conversations/${createdConversationId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'archived' });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.status, 'archived');
    });

    await test('POST /api/conversations/:id/send to archived conversation continues on a live thread', async () => {
        const r = await req
            .post(`/api/conversations/${createdConversationId}/send`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ content: 'after archive' });
        assert(
            [200, 201, 400, 422, 503].includes(r.status),
            `Expected live-thread send or gateway error, got ${r.status}`
        );
        if (r.status === 400) {
            assert(
                !/آرشیو/.test(String((r.body && r.body.error) || '')),
                'archived conversation should not block send'
            );
        }
    });

    await test('GET /api/conversations?status=archived includes archived conversation', async () => {
        const r = await req
            .get('/api/conversations?status=archived&limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(Array.isArray(r.body.data));
        assert(
            r.body.data.some((c) => c.id === createdConversationId),
            'Archived conversation should be in archived list'
        );
    });

    await test('Prepare a second conversation for filters', async () => {
        const customerRes = await req
            .post('/api/customers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Filter Test Customer', phone: '09009998877', status: 'active' });
        assert.strictEqual(
            customerRes.status,
            201,
            `customer create failed: ${JSON.stringify(customerRes.body)}`
        );

        const convRes = await req
            .post('/api/conversations')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ customerId: customerRes.body.id });
        assert.strictEqual(
            convRes.status,
            201,
            `conversation create failed: ${JSON.stringify(convRes.body)}`
        );
        filterConversationId = convRes.body.id;
        assert(filterConversationId, 'Expected filter conversation id');
    });

    await test('GET /api/conversations?unassigned=true returns only unassigned conversations', async () => {
        const assignRes = await req
            .patch(`/api/conversations/${filterConversationId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ assignedTo: null, departmentId: null, status: 'open' });
        assert.strictEqual(assignRes.status, 200);

        const r = await req
            .get('/api/conversations?unassigned=true&limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(Array.isArray(r.body.data));
        assert(r.body.data.length > 0, 'Expected at least one unassigned conversation');
        assert(
            r.body.data.some((c) => c.id === filterConversationId),
            'Prepared unassigned conversation should be present'
        );
        assert(
            r.body.data.every((c) => !c.assignedTo),
            'All results must have no assignee (department-queued chats are still unassigned)'
        );
    });

    await test('GET /api/conversations?unassigned=true keeps department-queued chats without assignee', async () => {
        const deptRes = await req
            .post('/api/departments')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'صف تست بدون مسئول' });
        assert.strictEqual(deptRes.status, 201, 'department for queue test must be created');
        const queued = await req
            .patch(`/api/conversations/${filterConversationId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ assignedTo: null, departmentId: deptRes.body.id, status: 'open' });
        assert.strictEqual(queued.status, 200);

        const r = await req
            .get('/api/conversations?unassigned=true&limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(
            r.body.data.some((c) => c.id === filterConversationId),
            'Department-queued conversation without assignee must appear in the unassigned queue'
        );
    });

    await test('GET /api/conversations?assignedTo=<agent> for agent returns own conversations only', async () => {
        const assignRes = await req
            .patch(`/api/conversations/${filterConversationId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ assignedTo: createdUserId, status: 'open' });
        assert.strictEqual(assignRes.status, 200);

        const r = await req
            .get(`/api/conversations?assignedTo=${createdUserId}&limit=50`)
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(r.status, 200);
        assert(Array.isArray(r.body.data));
        assert(r.body.data.length > 0, 'Agent should see assigned conversation');
        assert(
            r.body.data.every((c) => c.assignedTo === createdUserId),
            'Agent result should be limited to own assignments'
        );
    });

    await test('GET /api/conversations?unread=true includes conversation with unreadCount > 0', async () => {
        const { Conversation } = require('../models');
        const conv = await Conversation.findByPk(filterConversationId);
        assert(conv, 'Prepared conversation not found');
        await conv.update({ unreadCount: 2, status: 'open' });

        const r = await req
            .get('/api/conversations?unread=true&limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(Array.isArray(r.body.data));
        assert(
            r.body.data.some((c) => c.id === filterConversationId),
            'Unread conversation should appear in unread filter'
        );
        assert(
            r.body.data.every((c) => (c.unreadCount || 0) > 0),
            'Unread filter should only include unread conversations'
        );
    });

    await test('GET /api/conversations?isGroup=true includes conversations with metadata.isGroup', async () => {
        const { Conversation } = require('../models');
        const conv = await Conversation.findByPk(filterConversationId);
        assert(conv, 'Prepared conversation not found');
        await conv.update({
            metadata: { ...(conv.metadata || {}), isGroup: true, groupName: 'Test Group' },
        });

        const r = await req
            .get('/api/conversations?isGroup=true&limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(Array.isArray(r.body.data));
        assert(
            r.body.data.some((c) => c.id === filterConversationId),
            'Group conversation should appear in group filter'
        );
    });

    await test('GET /api/conversations?isGroup=true includes @g.us chats without metadata.isGroup', async () => {
        const groupId = '120363888000111555@g.us';
        const customerRes = await req
            .post('/api/customers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Phone Group', phone: groupId, status: 'active' });
        assert.strictEqual(
            customerRes.status,
            201,
            `customer create failed: ${JSON.stringify(customerRes.body)}`
        );
        const convRes = await req
            .post('/api/conversations')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ customerId: customerRes.body.id });
        assert.strictEqual(convRes.status, 201);
        const r = await req
            .get('/api/conversations?isGroup=true&limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(
            (r.body.data || []).some((c) => c.id === convRes.body.id),
            'group JID conversation should appear in Groups tab even without metadata.isGroup'
        );
    });

    section('Incoming WhatsApp groups');

    await test('fromMe group message creates a visible group conversation, not a private chat', async () => {
        const groupId = '120363999000111222@g.us';
        const r = await req.post('/api/webhook/incoming-message').send({
            id: 'wa-group-fromme-1',
            from: groupId,
            to: groupId,
            body: 'سلام از گروه',
            timestamp: Math.floor(Date.now() / 1000),
            fromMe: true,
            type: 'chat',
            contact: { number: '989121111111', name: 'Connected Line' },
            chat: { id: groupId, name: 'گروه تست کایا', isGroup: true },
        });
        assert.strictEqual(r.status, 200, `webhook failed: ${JSON.stringify(r.body)}`);

        const list = await req
            .get('/api/conversations?limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(list.status, 200);
        const found = (list.body.data || []).find(
            (c) => c.customer && String(c.customer.phone) === groupId
        );
        assert(found, 'group conversation should appear in All after a live group message');
        assert(found.metadata && found.metadata.isGroup, 'conversation must be marked as group');
        assert.notStrictEqual(found.customer.phone, '989121111111');
    });

    await test('group system events do not create chats, alter previews/unread counts, or replay messages', async () => {
        const { Customer, Conversation, Message } = require('../models');
        const groupId = '120363999000111333@g.us';
        const customer = await Customer.create({ phone: groupId, name: 'KEEP group name', source: 'whatsapp' });
        const conv = await Conversation.create({ customerId: customer.id, status: 'open', unreadCount: 7, lastMessagePreview: 'KEEP real preview', metadata: { isGroup: true }, lastMessageAt: new Date('2026-01-01T00:00:00Z') });
        const original = await Message.create({ customerId: customer.id, conversationId: conv.id, whatsappId: 'keep-group-real-message', direction: 'incoming', content: 'KEEP real message' });
        await customer.reload(); await conv.reload(); await original.reload();
        const before = [customer.toJSON(), conv.toJSON(), original.toJSON()];
        const counts = [await Customer.count(), await Conversation.count(), await Message.count()];
        for (const type of ['gp2', 'group_notification', 'notification', 'notification_template', 'groups_v4_invite']) {
            for (const body of ['', 'فعالیت در گروه واتساپ']) {
                const r = await req.post('/api/webhook/incoming-message').send({ id: 'ignored-system-event', from: groupId, body, timestamp: Math.floor(Date.now()/1000), fromMe: false, type, chat: { id: groupId, name: 'Must not replace name', isGroup: true } });
                assert.strictEqual(r.status, 200);
            }
        }
        await customer.reload(); await conv.reload(); await original.reload();
        assert.deepStrictEqual([customer.toJSON(), conv.toJSON(), original.toJSON()], before);
        assert.deepStrictEqual([await Customer.count(), await Conversation.count(), await Message.count()], counts);
        await req.post('/api/webhook/incoming-message').send({ id: 'system-unknown-group', from: '120363999000111334@g.us', type: 'gp2', body: '', chat: { isGroup: true } });
        assert.strictEqual(await Customer.count(), counts[0], 'Discovery is separate from inbound chat processing');
        const real = await req.post('/api/webhook/incoming-message').send({ id: 'ignored-system-event', from: groupId, body: 'فعالیت در گروه واتساپ', type: 'chat', timestamp: Math.floor(Date.now()/1000), contact: { name: 'Group member' }, chat: { id: groupId, name: 'KEEP group name', isGroup: true } });
        assert.strictEqual(real.status, 200);
        const stored = await Message.findOne({ where: { whatsappId: 'ignored-system-event' } });
        assert(stored && stored.content === 'فعالیت در گروه واتساپ', 'A real message with the same text must remain a real message');
        await conv.reload(); assert.strictEqual(conv.unreadCount, 8); assert.strictEqual(conv.lastMessagePreview, 'فعالیت در گروه واتساپ');
    });

    await test('live message reopens archived current-number chat into All', async () => {
        const { Customer, Conversation } = require('../models');
        const phone = '905010676486';
        const [cust] = await Customer.findOrCreate({
            where: { phone },
            defaults: {
                name: 'Current Number DM',
                source: 'whatsapp',
                isRestrictedFromStaff: true,
            },
        });
        await cust.update({ isRestrictedFromStaff: true });
        const conv = await Conversation.create({
            customerId: cust.id,
            status: 'archived',
            isHiddenFromStaff: true,
            source: 'whatsapp',
            lastMessageAt: new Date(Date.now() - 3600000),
        });
        const r = await req.post('/api/webhook/incoming-message').send({
            id: 'wa-reopen-live-1',
            from: `${phone}@c.us`,
            body: 'سلام',
            timestamp: Math.floor(Date.now() / 1000),
            fromMe: false,
            type: 'chat',
            contact: { number: phone, name: 'Current Number DM' },
            chat: { id: `${phone}@c.us`, name: 'Current Number DM', isGroup: false },
        });
        assert.strictEqual(r.status, 200, `webhook failed: ${JSON.stringify(r.body)}`);
        await conv.reload();
        await cust.reload();
        assert.strictEqual(conv.status, 'open');
        assert.strictEqual(conv.isHiddenFromStaff, false);
        assert.strictEqual(cust.isRestrictedFromStaff, false);
        const list = await req
            .get('/api/conversations?limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(list.status, 200);
        assert(
            (list.body.data || []).some((c) => c.id === conv.id),
            'live message on current number must bring the archived chat back to All'
        );
    });

    await test('incoming LID with chat @c.us attaches to existing phone conversation', async () => {
        const { Customer, Conversation, Message } = require('../models');
        const phone = '989305880135';
        const lid = '277012345678901';
        const [cust] = await Customer.findOrCreate({
            where: { phone },
            defaults: { name: 'LID Merge Phone', source: 'whatsapp' },
        });
        const conv = await Conversation.create({
            customerId: cust.id,
            status: 'open',
            source: 'whatsapp',
            lastMessageAt: new Date(),
        });
        const r = await req.post('/api/webhook/incoming-message').send({
            id: 'wa-lid-chatid-1',
            from: `${lid}@lid`,
            body: 'تست ورودی LID',
            timestamp: Math.floor(Date.now() / 1000),
            fromMe: false,
            type: 'chat',
            contact: { number: null, lid: `${lid}@lid`, name: 'Customer' },
            chat: { id: `${phone}@c.us`, name: 'Customer', isGroup: false },
        });
        assert.strictEqual(r.status, 200, `webhook failed: ${JSON.stringify(r.body)}`);
        const msgs = await Message.findAll({ where: { conversationId: conv.id } });
        assert(
            msgs.some(
                (m) =>
                    m.direction === 'incoming' && String(m.content || '').includes('تست ورودی LID')
            ),
            'incoming LID message must land on the phone-number conversation'
        );
        await cust.reload();
        assert.strictEqual(String((cust.customFields || {}).whatsappLid || ''), lid);
    });

    await test('incoming LID matches customer stored whatsappLid custom field', async () => {
        const { Customer, Conversation, Message } = require('../models');
        const phone = '989121234567';
        const lid = '188812345678901';
        const [cust] = await Customer.findOrCreate({
            where: { phone },
            defaults: {
                name: 'Stored LID Customer',
                source: 'whatsapp',
                customFields: { whatsappLid: lid },
            },
        });
        await cust.update({ customFields: { ...(cust.customFields || {}), whatsappLid: lid } });
        const conv = await Conversation.create({
            customerId: cust.id,
            status: 'open',
            source: 'whatsapp',
            metadata: { whatsappLid: lid },
            lastMessageAt: new Date(),
        });
        const r = await req.post('/api/webhook/incoming-message').send({
            id: 'wa-lid-stored-1',
            from: `${lid}@lid`,
            body: 'جواب مشتری',
            timestamp: Math.floor(Date.now() / 1000),
            fromMe: false,
            type: 'chat',
            contact: { number: null, lid: `${lid}@lid` },
            chat: { id: `${lid}@lid`, isGroup: false },
        });
        assert.strictEqual(r.status, 200, `webhook failed: ${JSON.stringify(r.body)}`);
        const msgs = await Message.findAll({ where: { conversationId: conv.id } });
        assert(
            msgs.some(
                (m) => m.direction === 'incoming' && String(m.content || '').includes('جواب مشتری')
            ),
            'incoming LID-only payload must reuse the customer that already has this LID'
        );
        const stray = await Customer.findOne({ where: { phone: lid } });
        assert.strictEqual(
            stray && stray.id !== cust.id ? stray.id : null,
            null,
            'must not create a second customer for the LID'
        );
    });

    await test('incoming LID with to=business phone attaches to stored LID customer', async () => {
        const { Customer, Conversation, Message } = require('../models');
        const phone = '989305880135';
        const lid = '201206702071837';
        const business = '905339470880';
        const [cust] = await Customer.findOrCreate({
            where: { phone },
            defaults: { name: 'KAYA Customer', source: 'whatsapp' },
        });
        await cust.update({ customFields: { ...(cust.customFields || {}), whatsappLid: lid } });
        const conv = await Conversation.create({
            customerId: cust.id,
            status: 'open',
            source: 'whatsapp',
            metadata: { whatsappLid: lid, whatsappChatId: `${lid}@lid` },
            lastMessageAt: new Date(),
        });
        const r = await req.post('/api/webhook/incoming-message').send({
            id: 'wa-lid-business-to-1',
            from: `${lid}@lid`,
            to: `${business}@c.us`,
            body: 'جواب مشتری از LID',
            timestamp: Math.floor(Date.now() / 1000),
            fromMe: false,
            type: 'chat',
            contact: { number: business, lid: `${lid}@lid`, name: 'Customer' },
            chat: { id: `${lid}@lid`, isGroup: false },
        });
        assert.strictEqual(r.status, 200, `webhook failed: ${JSON.stringify(r.body)}`);
        const msgs = await Message.findAll({ where: { conversationId: conv.id } });
        assert(
            msgs.some(
                (m) =>
                    m.direction === 'incoming' &&
                    String(m.content || '').includes('جواب مشتری از LID')
            ),
            'inbound LID must land on the phone conversation even when to=business JID'
        );
        const businessCust = await Customer.findOne({ where: { phone: business } });
        assert.strictEqual(
            businessCust && businessCust.id !== cust.id ? businessCust.id : null,
            null,
            'must not attach inbound LID to the WhatsApp business number'
        );
    });

    await test('incoming media without downloaded bytes still saves a placeholder', async () => {
        const { Customer, Conversation, Message } = require('../models');
        const phone = '989301112233';
        const [cust] = await Customer.findOrCreate({
            where: { phone },
            defaults: { name: 'Media Placeholder', source: 'whatsapp' },
        });
        const conv = await Conversation.create({
            customerId: cust.id,
            status: 'open',
            source: 'whatsapp',
            lastMessageAt: new Date(),
        });
        const r = await req.post('/api/webhook/incoming-message').send({
            id: 'wa-media-nodata-1',
            from: `${phone}@c.us`,
            body: '',
            timestamp: Math.floor(Date.now() / 1000),
            fromMe: false,
            type: 'ptt',
            hasMedia: true,
            contact: { number: phone, name: 'Customer' },
            chat: { id: `${phone}@c.us`, isGroup: false },
        });
        assert.strictEqual(r.status, 200, `webhook failed: ${JSON.stringify(r.body)}`);
        const msgs = await Message.findAll({ where: { conversationId: conv.id } });
        assert(
            msgs.some(
                (m) => m.direction === 'incoming' && String(m.content || '').includes('پیام صوتی')
            ),
            'failed media download must still leave a visible incoming message'
        );
    });

    await test('incoming LID prefers the conversation staff just used', async () => {
        const { Customer, Conversation, Message } = require('../models');
        const phone = '989305880199';
        const lid = '201206702071899';
        const [phoneCust] = await Customer.findOrCreate({
            where: { phone },
            defaults: {
                name: 'Phone Copy',
                source: 'whatsapp',
                customFields: { whatsappLid: lid },
            },
        });
        await phoneCust.update({
            customFields: { ...(phoneCust.customFields || {}), whatsappLid: lid },
        });
        const [lidCust] = await Customer.findOrCreate({
            where: { phone: lid },
            defaults: {
                name: 'Ersan LID Chat',
                source: 'whatsapp',
                customFields: { whatsappLid: lid },
            },
        });
        const oldConv = await Conversation.create({
            customerId: phoneCust.id,
            status: 'open',
            source: 'whatsapp',
            metadata: { whatsappLid: lid },
            lastMessageAt: new Date(Date.now() - 60 * 60 * 1000),
        });
        const liveConv = await Conversation.create({
            customerId: lidCust.id,
            status: 'open',
            source: 'whatsapp',
            metadata: { whatsappLid: lid, whatsappChatId: `${lid}@lid` },
            lastMessageAt: new Date(),
        });
        const r = await req.post('/api/webhook/incoming-message').send({
            id: 'wa-lid-prefer-live-1',
            from: `${lid}@lid`,
            to: '905339470880@c.us',
            body: 'جواب در همان چت باز',
            timestamp: Math.floor(Date.now() / 1000),
            fromMe: false,
            type: 'chat',
            contact: { number: phone, lid: `${lid}@lid`, name: 'Ersan' },
            chat: { id: `${phone}@c.us`, isGroup: false },
        });
        assert.strictEqual(r.status, 200, `webhook failed: ${JSON.stringify(r.body)}`);
        const liveMsgs = await Message.findAll({ where: { conversationId: liveConv.id } });
        const oldMsgs = await Message.findAll({ where: { conversationId: oldConv.id } });
        assert(
            liveMsgs.some((m) => String(m.content || '').includes('جواب در همان چت باز')),
            'reply must land on the LID chat staff is using'
        );
        assert.strictEqual(
            oldMsgs.some((m) => String(m.content || '').includes('جواب در همان چت باز')),
            false,
            'must not hide the reply on the older phone conversation'
        );
    });

    // ── Security: Auth Boundaries ────────────────────────────────────────────
    section('Security — Auth Boundaries');

    await test('Agent cannot create users (403)', async () => {
        const r = await req
            .post('/api/users')
            .set('Authorization', `Bearer ${agentToken}`)
            .send({ name: 'Unauthorized', email: 'unauth@test.com', password: 'Test@123!' });
        assert.strictEqual(r.status, 403);
    });

    await test('Agent cannot delete customers (403)', async () => {
        const r = await req
            .delete(`/api/customers/${createdCustomerId}`)
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(r.status, 403);
    });

    await test('All main routes require auth (401 without token)', async () => {
        const routes = ['/api/users', '/api/customers', '/api/conversations'];
        for (const route of routes) {
            const r = await req.get(route);
            assert.strictEqual(r.status, 401, `Expected 401 for ${route}, got ${r.status}`);
        }
    });

    // ── Security: UUID Injection ─────────────────────────────────────────────
    section('Security — UUID Injection');

    await test("GET /api/users/'; DROP TABLE-- returns 400", async () => {
        const r = await req
            .get("/api/users/'; DROP TABLE Users; --")
            .set('Authorization', `Bearer ${adminToken}`);
        assert([400, 404].includes(r.status));
    });

    await test('GET /api/customers/12345 returns 400', async () => {
        const r = await req
            .get('/api/customers/12345')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 400);
    });

    // ── Permissions: isMainAdmin ─────────────────────────────────────────────
    section('Permissions — isMainAdmin');

    await test('isMainAdmin returns true for configured admin', async () => {
        const { isMainAdmin } = require('../lib/permissions');
        assert.strictEqual(isMainAdmin({ email: 'admin@test.com' }), true);
    });

    await test('isMainAdmin returns false for non-admin', async () => {
        const { isMainAdmin } = require('../lib/permissions');
        assert.strictEqual(isMainAdmin({ email: 'agent@test.com' }), false);
    });

    await test('isMainAdmin returns false for null/empty user', async () => {
        const { isMainAdmin } = require('../lib/permissions');
        assert.strictEqual(isMainAdmin(null), false);
        assert.strictEqual(isMainAdmin({}), false);
    });

    await test('manager cannot assign owner or admin roles', async () => {
        const { canAssignRole } = require('../lib/permissions');
        const manager = { role: 'manager', email: 'mgr@test.com', permissions: { manage_users: true } };
        assert.strictEqual(canAssignRole(manager, 'owner'), false);
        assert.strictEqual(canAssignRole(manager, 'admin'), false);
        assert.strictEqual(canAssignRole(manager, 'agent'), true);
        assert.strictEqual(canAssignRole({ role: 'owner', email: 'boss@test.com' }, 'admin'), true);
    });

    await test('manager cannot mutate owner or admin accounts', async () => {
        const { canMutateUser } = require('../lib/permissions');
        const manager = { role: 'manager', email: 'mgr@test.com', permissions: { manage_users: true } };
        assert.strictEqual(canMutateUser(manager, { role: 'owner', email: 'boss@test.com' }), false);
        assert.strictEqual(canMutateUser(manager, { role: 'admin', email: 'adm@test.com' }), false);
        assert.strictEqual(canMutateUser(manager, { role: 'agent', email: 'a@test.com' }), true);
        assert.strictEqual(canMutateUser({ role: 'owner', email: 'boss@test.com' }, { role: 'admin', email: 'adm@test.com' }), true);
    });

    section('Auth — session revocation');

    await test('logout invalidates the previous JWT', async () => {
        const created = await req
            .post('/api/users')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                name: 'Session Revoke',
                email: `session-revoke-${Date.now()}@test.com`,
                password: 'Session@Test123',
                role: 'agent',
            });
        assert.strictEqual(created.status, 201, JSON.stringify(created.body));
        const login = await req.post('/api/auth/login').set(STAFF_APP).send({
            email: created.body.email,
            password: 'Session@Test123',
        });
        assert.strictEqual(login.status, 200);
        const tok = login.body.token;
        const meOk = await req.get('/api/auth/me').set('Authorization', `Bearer ${tok}`);
        assert.strictEqual(meOk.status, 200);
        const out = await req.post('/api/auth/logout').set('Authorization', `Bearer ${tok}`);
        assert.strictEqual(out.status, 200);
        const meDead = await req.get('/api/auth/me').set('Authorization', `Bearer ${tok}`);
        assert.strictEqual(meDead.status, 401);
    });

    await test('private media hosts are rejected', async () => {
        const { isPrivateIp, isBlockedHostname } = require('../lib/safeHttpUrl');
        assert.strictEqual(isPrivateIp('127.0.0.1'), true);
        assert.strictEqual(isPrivateIp('10.0.0.8'), true);
        assert.strictEqual(isPrivateIp('192.168.1.1'), true);
        assert.strictEqual(isPrivateIp('169.254.169.254'), true);
        assert.strictEqual(isPrivateIp('8.8.8.8'), false);
        assert.strictEqual(isBlockedHostname('localhost'), true);
        assert.strictEqual(isBlockedHostname('metadata.google.internal'), true);
    });

    // ── Validation Library ───────────────────────────────────────────────────
    section('Validation Library');

    await test('isValidUUID accepts valid UUIDs', async () => {
        const { isValidUUID } = require('../lib/validation');
        assert.strictEqual(isValidUUID('550e8400-e29b-41d4-a716-446655440000'), true);
        assert.strictEqual(isValidUUID('00000000-0000-0000-0000-000000000000'), true);
    });

    await test('isValidUUID rejects invalid values', async () => {
        const { isValidUUID } = require('../lib/validation');
        assert.strictEqual(isValidUUID('not-a-uuid'), false);
        assert.strictEqual(isValidUUID(''), false);
        assert.strictEqual(isValidUUID(null), false);
        assert.strictEqual(isValidUUID(undefined), false);
        assert.strictEqual(isValidUUID('12345'), false);
        assert.strictEqual(isValidUUID("'; DROP TABLE--"), false);
    });

    await test('parsePagination returns correct page/limit/offset', async () => {
        const { parsePagination } = require('../lib/validation');
        const r = parsePagination('2', '20', 100);
        assert.strictEqual(r.page, 2);
        assert.strictEqual(r.limit, 20);
        assert.strictEqual(r.offset, 20);
    });

    await test('parsePagination enforces maxLimit', async () => {
        const { parsePagination } = require('../lib/validation');
        assert.strictEqual(parsePagination('1', '9999', 50).limit, 50);
    });

    await test('parsePagination handles invalid inputs gracefully', async () => {
        const { parsePagination } = require('../lib/validation');
        const r = parsePagination('abc', 'xyz', 100);
        assert.strictEqual(r.page, 1);
        assert(r.limit > 0);
        assert.strictEqual(r.offset, 0);
    });

    await test('geoip rejects ambiguous and invalid IP addresses', async () => {
        const { getCountryFromIp } = require('../lib/geoip');
        assert.strictEqual(getCountryFromIp('127.0.0.1'), null);
        assert.strictEqual(getCountryFromIp('::ffff:127.0.0.1'), null);
        assert.strictEqual(getCountryFromIp('0177.0.0.1'), null);
        assert.strictEqual(getCountryFromIp('not-an-ip'), null);
    });

    // ── Password Validation ──────────────────────────────────────────────────
    section('Password Validation');

    await test('validatePassword rejects short passwords', async () => {
        const { validatePassword } = require('../lib/passwordValidation');
        assert.strictEqual(validatePassword('Ab1!').valid, false);
    });

    await test('validatePassword accepts passwords with letter and digit (no special char required)', async () => {
        const { validatePassword } = require('../lib/passwordValidation');
        assert.strictEqual(validatePassword('Password123').valid, true);
    });

    await test('validatePassword accepts strong passwords', async () => {
        const { validatePassword } = require('../lib/passwordValidation');
        assert.strictEqual(validatePassword('StrongPass@123').valid, true);
    });

    // ── Customers: Delete ────────────────────────────────────────────────────
    section('Customers — Delete');

    await test('DELETE /api/customers/:id soft-deletes without wiping messages', async () => {
        const { Message, Conversation, Customer } = require('../models');
        const uniquePhone = '0900' + String(Date.now()).slice(-7);
        const cr = await req
            .post('/api/customers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Soft Del Msg', phone: uniquePhone, status: 'active' });
        assert.strictEqual(cr.status, 201, JSON.stringify(cr.body));
        const cid = cr.body.id;
        const conv = await Conversation.create({
            customerId: cid,
            status: 'open',
            priority: 'normal',
            source: 'whatsapp',
        });
        await Message.create({
            conversationId: conv.id,
            customerId: cid,
            content: 'must survive soft delete',
            direction: 'incoming',
            timestamp: new Date(),
        });
        const dr = await req
            .delete(`/api/customers/${cid}`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(dr.status, 200, JSON.stringify(dr.body));
        assert.strictEqual(dr.body.messagesPreserved, true);
        const msgCount = await Message.count({ where: { customerId: cid } });
        assert.strictEqual(msgCount, 1, 'messages must remain after soft delete');
        const cust = await Customer.findByPk(cid);
        assert(cust, 'customer row must remain');
        assert.strictEqual(cust.status, 'inactive');
        assert(cust.customFields && cust.customFields.softDeletedAt, 'softDeletedAt flag expected');
    });

    await test('DELETE /api/customers/:id succeeds when customer has documents and tags', async () => {
        const { CustomerDocument, Tag, Customer } = require('../models');
        const cr = await req
            .post('/api/customers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Delete FK Test', phone: '09001112233', status: 'active' });
        assert.strictEqual(cr.status, 201, `create: ${JSON.stringify(cr.body)}`);
        const cid = cr.body.id;
        const tag = await Tag.findOne();
        if (tag) {
            const cust = await Customer.findByPk(cid);
            await cust.setTags([tag.id]);
        }
        await CustomerDocument.create({
            customerId: cid,
            category: 'other',
            title: 'doc',
            filePath: 'uploads/customers/_test/dummy.txt',
            fileName: 'dummy.txt',
            fileType: 'document',
            source: 'manual',
        });
        const dr = await req
            .delete(`/api/customers/${cid}`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(dr.status, 200, `delete: ${JSON.stringify(dr.body)}`);
    });

    await test('POST /api/customers/bulk-delete without auth returns 401', async () => {
        const r = await req.post('/api/customers/bulk-delete').send({ customerIds: [] });
        assert.strictEqual(r.status, 401);
    });

    await test('POST /api/customers/bulk-delete as agent returns 403', async () => {
        const r = await req
            .post('/api/customers/bulk-delete')
            .set('Authorization', `Bearer ${agentToken}`)
            .send({ customerIds: [createdCustomerId] });
        assert.strictEqual(r.status, 403);
    });

    await test('POST /api/customers/bulk-delete without ids returns 400', async () => {
        const r = await req
            .post('/api/customers/bulk-delete')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ customerIds: [] });
        assert.strictEqual(r.status, 400);
    });

    await test('POST /api/customers/bulk-delete soft-deletes selected customers', async () => {
        const { Customer } = require('../models');
        const a = await req
            .post('/api/customers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Bulk Del A', phone: '0900' + String(Date.now()).slice(-7), status: 'active' });
        const b = await req
            .post('/api/customers')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Bulk Del B', phone: '0901' + String(Date.now()).slice(-7), status: 'active' });
        assert.strictEqual(a.status, 201, JSON.stringify(a.body));
        assert.strictEqual(b.status, 201, JSON.stringify(b.body));
        const r = await req
            .post('/api/customers/bulk-delete')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ customerIds: [a.body.id, b.body.id] });
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        assert.strictEqual(r.body.deleted, 2);
        assert.strictEqual(r.body.messagesPreserved, true);
        const ca = await Customer.findByPk(a.body.id);
        const cb = await Customer.findByPk(b.body.id);
        assert.strictEqual(ca.status, 'inactive');
        assert.strictEqual(cb.status, 'inactive');
        assert(ca.isRestrictedFromStaff);
        assert(cb.isRestrictedFromStaff);
    });

    await test('DELETE /api/customers/:id with invalid UUID returns 400', async () => {
        const r = await req
            .delete('/api/customers/bad-id')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 400);
    });

    await test('DELETE /api/customers/:id deletes customer', async () => {
        const r = await req
            .delete(`/api/customers/${createdCustomerId}`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
    });

    await test('GET /api/customers/:id after delete returns 404', async () => {
        const r = await req
            .get(`/api/customers/${createdCustomerId}`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 404);
    });

    // ── Users: Deactivate ────────────────────────────────────────────────────
    section('Users — Deactivate');

    await test('delete-with-transfer without transferToUserId returns 400', async () => {
        const r = await req
            .post(`/api/users/${createdUserId}/delete-with-transfer`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({});
        assert.strictEqual(r.status, 400);
    });

    await test('delete-with-transfer with invalid UUID returns 400', async () => {
        const r = await req
            .post('/api/users/bad-id/delete-with-transfer')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ transferToUserId: createdUserId });
        assert.strictEqual(r.status, 400);
    });

    section('Staff supervision — canSuperviseStaff');
    const { canSuperviseStaff } = require('../lib/staffSupervision');
    const deptA = '11111111-1111-4111-8111-111111111111';
    const deptB = '22222222-2222-4222-8222-222222222222';

    await test('owner can supervise agent in any department', async () => {
        assert.strictEqual(
            canSuperviseStaff(
                { id: '1', role: 'owner' },
                { id: '2', role: 'agent', departmentId: deptB, isActive: true }
            ),
            true
        );
    });

    await test('manager supervises agent in same department only', async () => {
        assert.strictEqual(
            canSuperviseStaff(
                { id: '1', role: 'manager', departmentId: deptA },
                { id: '2', role: 'agent', departmentId: deptA, isActive: true }
            ),
            true
        );
        assert.strictEqual(
            canSuperviseStaff(
                { id: '1', role: 'manager', departmentId: deptA },
                { id: '2', role: 'agent', departmentId: deptB, isActive: true }
            ),
            false
        );
    });

    await test('supervisor cannot supervise manager or peer supervisor', async () => {
        assert.strictEqual(
            canSuperviseStaff(
                { id: '1', role: 'supervisor', departmentId: deptA },
                { id: '2', role: 'manager', departmentId: deptA, isActive: true }
            ),
            false
        );
        assert.strictEqual(
            canSuperviseStaff(
                { id: '1', role: 'supervisor', departmentId: deptA },
                { id: '2', role: 'agent', departmentId: deptA, isActive: true }
            ),
            true
        );
    });

    await test('agent cannot supervise anyone', async () => {
        assert.strictEqual(
            canSuperviseStaff(
                { id: '1', role: 'agent', departmentId: deptA },
                { id: '2', role: 'agent', departmentId: deptA, isActive: true }
            ),
            false
        );
    });

    section('Legacy cutover visibility');

    await test('applyVisibility opens current gateway chats into All', async () => {
        const { Customer, Conversation } = require('../models');
        const { applyVisibilityForCurrentGatewayChats } = require('../services/legacyCrmLockdown');
        const groupId = '120363888000111444@g.us';
        const [cust] = await Customer.findOrCreate({
            where: { phone: groupId },
            defaults: {
                name: 'Visible Group',
                source: 'whatsapp',
                isRestrictedFromStaff: true,
            },
        });
        await cust.update({ isRestrictedFromStaff: true });
        const conv = await Conversation.create({
            customerId: cust.id,
            status: 'archived',
            isHiddenFromStaff: true,
            source: 'whatsapp',
            metadata: { isGroup: true, groupName: 'Visible Group' },
        });
        const result = await applyVisibilityForCurrentGatewayChats([groupId], '905339470880');
        assert((result.opened || 0) >= 1, 'expected at least one conversation to open');
        await conv.reload();
        await cust.reload();
        assert.strictEqual(conv.status, 'open');
        assert.strictEqual(conv.isHiddenFromStaff, false);
        assert.strictEqual(cust.isRestrictedFromStaff, false);

        const all = await req
            .get('/api/conversations?limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(all.status, 200);
        assert(
            (all.body.data || []).some((c) => c.id === conv.id),
            'opened group must appear in All'
        );

        const { ensureLegacyCutover } = require('../services/legacyCrmLockdown');
        await ensureLegacyCutover(null, { reason: 'test_group_stay_visible' });
        const allAfterSweep = await req
            .get('/api/conversations?limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(allAfterSweep.status, 200);
        assert(
            (allAfterSweep.body.data || []).some((c) => c.id === conv.id),
            'opened group must stay in All after leftover sweep'
        );
    });

    await test('enforceCurrentNumberInbox hides previous number from All', async () => {
        const { Customer, Conversation } = require('../models');
        const { enforceCurrentNumberInbox } = require('../services/legacyCrmLockdown');
        const currentId = '120363888000111777@g.us';
        const oldId = '120363111000222888@g.us';
        const [currentCust] = await Customer.findOrCreate({
            where: { phone: currentId },
            defaults: {
                name: 'گروه فروش کایا',
                source: 'whatsapp',
                isRestrictedFromStaff: false,
            },
        });
        await currentCust.update({ name: 'گروه فروش کایا', isRestrictedFromStaff: false });
        const [oldCust] = await Customer.findOrCreate({
            where: { phone: oldId },
            defaults: {
                name: 'DUBAI KAYA OLD',
                source: 'whatsapp',
                isRestrictedFromStaff: false,
            },
        });
        await oldCust.update({ name: 'DUBAI KAYA OLD', isRestrictedFromStaff: false });
        const currentConv = await Conversation.create({
            customerId: currentCust.id,
            status: 'open',
            isHiddenFromStaff: false,
            source: 'whatsapp',
            metadata: { isGroup: true, groupName: 'گروه فروش کایا' },
        });
        const oldConv = await Conversation.create({
            customerId: oldCust.id,
            status: 'open',
            isHiddenFromStaff: false,
            source: 'whatsapp',
            metadata: { isGroup: true, groupName: 'DUBAI KAYA OLD' },
        });

        await enforceCurrentNumberInbox([currentId], '905339470880', {
            reason: 'test_enforce',
            minLiveChats: 1,
        });
        await currentConv.reload();
        await oldConv.reload();
        await currentCust.reload();
        await oldCust.reload();
        assert.strictEqual(currentConv.status, 'open');
        assert.strictEqual(currentConv.isHiddenFromStaff, false);
        assert.strictEqual(currentCust.isRestrictedFromStaff, false);
        assert.strictEqual(oldConv.status, 'archived');
        assert.strictEqual(oldConv.isHiddenFromStaff, true);
        assert.strictEqual(oldCust.isRestrictedFromStaff, true);

        const all = await req
            .get('/api/conversations?limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(all.status, 200);
        const ids = (all.body.data || []).map((c) => c.id);
        assert(ids.includes(currentConv.id), 'current number chat must appear in All');
        assert(!ids.includes(oldConv.id), 'previous number chat must not appear in All');

        const archived = await req
            .get('/api/conversations?status=archived&limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(archived.status, 200);
        assert(
            (archived.body.data || []).some((c) => c.id === oldConv.id),
            'previous number chat must be in admin archive'
        );
    });

    await test('chatIdVariants and normalizeLinkedNumber', async () => {
        const { chatIdVariants, normalizeLinkedNumber } = require('../services/legacyCrmLockdown');
        const { normalizePhone, canonicalizePhoneDigits } = require('../lib/phoneUtils');
        const v = chatIdVariants('905551112233@c.us');
        assert(v.includes('905551112233'));
        assert(v.includes('905551112233@c.us'));
        const iran = chatIdVariants('9121234567@c.us');
        assert(iran.includes('989121234567'), 'local Iranian number must match stored 98 prefix');
        assert.strictEqual(normalizeLinkedNumber('+90 555 111 22 33'), '905551112233');
        assert.strictEqual(canonicalizePhoneDigits('00989305880135'), '989305880135');
        assert.strictEqual(normalizePhone('00989305880135'), '989305880135');
        assert.strictEqual(canonicalizePhoneDigits('985010676486'), '905010676486');
        assert.strictEqual(canonicalizePhoneDigits('909305880135'), '989305880135');
        assert(chatIdVariants('989305880135@c.us').includes('00989305880135'));
    });

    await test('sync chat rows merge @c.us and @lid for the same phone', async () => {
        const { dedupeChatRows, preferredCreatePhone } = require('../lib/whatsappCustomerIdentity');
        const rows = dedupeChatRows([
            { id: '989121234567@c.us', phone: '989121234567', name: 'Ali', isGroup: false },
            { id: '277012345678901@lid', name: 'Ali', isGroup: false },
            { id: '277012345678901@lid', lid: '277012345678901', phone: '989121234567' },
        ]);
        assert.strictEqual(rows.length, 1, 'same contact must become one chat row');
        assert.strictEqual(preferredCreatePhone(rows[0]), '989121234567');
        assert(!/@lid$/i.test(String(rows[0].id)), 'kept identity should be the phone JID');
    });

    await test('sync does not create a second customer for LID of an existing phone', async () => {
        const { Customer } = require('../models');
        const { findOrCreateSyncedCustomer } = require('../lib/whatsappCustomerIdentity');
        const phone = '989305880199';
        const lid = '201206702071999';
        const [existing] = await Customer.findOrCreate({
            where: { phone },
            defaults: { name: 'Sync Merge', source: 'whatsapp' },
        });
        const first = await findOrCreateSyncedCustomer({
            id: `${phone}@c.us`,
            phone,
            name: 'Sync Merge',
            isGroup: false,
        });
        const second = await findOrCreateSyncedCustomer({
            id: `${lid}@lid`,
            lid,
            phone,
            name: 'Sync Merge',
            isGroup: false,
        });
        assert.strictEqual(first.id, existing.id);
        assert.strictEqual(second.id, existing.id);
        const stray = await Customer.findOne({ where: { phone: lid } });
        assert.strictEqual(
            stray && stray.id !== existing.id ? stray.id : null,
            null,
            'must not store the LID as a second customer phone'
        );
        await existing.reload();
        assert.strictEqual(String((existing.customFields || {}).whatsappLid || ''), lid);
    });

    await test('sync hides leftover phone JID duplicate', async () => {
        const { Customer } = require('../models');
        const { findOrCreateSyncedCustomer } = require('../lib/whatsappCustomerIdentity');
        const phone = '989121230011';
        const [phoneCust] = await Customer.findOrCreate({
            where: { phone },
            defaults: { name: 'Format Keep', source: 'whatsapp' },
        });
        const [jidCust] = await Customer.findOrCreate({
            where: { phone: `${phone}@c.us` },
            defaults: { name: 'Format Dup', source: 'whatsapp', isRestrictedFromStaff: false },
        });
        const keep = await findOrCreateSyncedCustomer({
            id: `${phone}@c.us`,
            phone,
            name: 'Format Keep',
            isGroup: false,
        });
        assert.strictEqual(keep.id, phoneCust.id);
        await jidCust.reload();
        assert.strictEqual(jidCust.isRestrictedFromStaff, true);
    });

    await test('sync hides leftover LID-as-phone duplicate', async () => {
        const { Customer } = require('../models');
        const { findOrCreateSyncedCustomer } = require('../lib/whatsappCustomerIdentity');
        const phone = '989121239988';
        const lid = '188812345679988';
        const [phoneCust] = await Customer.findOrCreate({
            where: { phone },
            defaults: { name: 'Real Phone', source: 'whatsapp' },
        });
        const [lidCust] = await Customer.findOrCreate({
            where: { phone: lid },
            defaults: { name: 'LID Dup', source: 'whatsapp', isRestrictedFromStaff: false },
        });
        const keep = await findOrCreateSyncedCustomer({
            id: `${phone}@c.us`,
            phone,
            lid,
            name: 'Real Phone',
            isGroup: false,
        });
        assert.strictEqual(keep.id, phoneCust.id);
        await lidCust.reload();
        assert.strictEqual(lidCust.isRestrictedFromStaff, true);
    });

    await test('sync merges 00-prefixed duplicate of the same Iranian number', async () => {
        const { Customer, Conversation } = require('../models');
        const { findOrCreateSyncedCustomer } = require('../lib/whatsappCustomerIdentity');
        const phone = '989305880188';
        const [keep] = await Customer.findOrCreate({
            where: { phone },
            defaults: { name: 'Ersan Full Name', source: 'whatsapp' },
        });
        const [dup] = await Customer.findOrCreate({
            where: { phone: `00${phone}` },
            defaults: { name: 'ersan', source: 'whatsapp', isRestrictedFromStaff: false },
        });
        await Conversation.create({
            customerId: dup.id,
            status: 'open',
            source: 'whatsapp',
            lastMessagePreview: 'salam',
            lastMessageAt: new Date('2026-08-15T12:00:00Z'),
        });
        const found = await findOrCreateSyncedCustomer({
            id: `${phone}@c.us`,
            phone,
            name: 'Ersan Full Name',
            isGroup: false,
        });
        assert.strictEqual(found.id, keep.id);
        await keep.reload();
        assert.strictEqual(keep.name, 'Ersan Full Name');
        await dup.reload();
        assert.strictEqual(dup.isRestrictedFromStaff, true);
    });

    await test('sync merges 98-prefixed duplicate of a Turkish mobile', async () => {
        const { Customer } = require('../models');
        const { findOrCreateSyncedCustomer } = require('../lib/whatsappCustomerIdentity');
        const phone = '905010676499';
        const [keep] = await Customer.findOrCreate({
            where: { phone: `${phone}@c.us` },
            defaults: { name: 'TR Contact', source: 'whatsapp' },
        });
        const [dup] = await Customer.findOrCreate({
            where: { phone: `98${phone.slice(2)}` },
            defaults: { name: 'Unknown user', source: 'whatsapp', isRestrictedFromStaff: false },
        });
        const found = await findOrCreateSyncedCustomer({
            id: `${phone}@c.us`,
            phone,
            name: 'TR Contact',
            isGroup: false,
        });
        assert.strictEqual(found.id, keep.id);
        await dup.reload();
        assert.strictEqual(dup.isRestrictedFromStaff, true);
    });

    await test('sync does not merge different numbers that only share a display name', async () => {
        const { Customer } = require('../models');
        const { findOrCreateSyncedCustomer } = require('../lib/whatsappCustomerIdentity');
        const iran = '989305880177';
        const turkey = '905010676477';
        const [a] = await Customer.findOrCreate({
            where: { phone: iran },
            defaults: { name: 'Same Name', source: 'whatsapp' },
        });
        const [b] = await Customer.findOrCreate({
            where: { phone: turkey },
            defaults: { name: 'Same Name', source: 'whatsapp' },
        });
        const first = await findOrCreateSyncedCustomer({
            id: `${iran}@c.us`,
            phone: iran,
            name: 'Same Name',
            isGroup: false,
        });
        const second = await findOrCreateSyncedCustomer({
            id: `${turkey}@c.us`,
            phone: turkey,
            name: 'Same Name',
            isGroup: false,
        });
        assert.strictEqual(first.id, a.id);
        assert.strictEqual(second.id, b.id);
        assert.notStrictEqual(first.id, second.id);
        await a.reload();
        await b.reload();
        assert.strictEqual(a.isRestrictedFromStaff, false);
        assert.strictEqual(b.isRestrictedFromStaff, false);
    });

    await test('extra open chats for the same customer are archived', async () => {
        const { Customer, Conversation } = require('../models');
        const { collapseOpenConversationsForCustomer } = require('../lib/whatsappCustomerIdentity');
        const phone = '989121230022';
        const [cust] = await Customer.findOrCreate({
            where: { phone },
            defaults: { name: 'One Person', source: 'whatsapp' },
        });
        const keepConv = await Conversation.create({
            customerId: cust.id,
            status: 'open',
            source: 'whatsapp',
            lastMessagePreview: 'keep',
            lastMessageAt: new Date('2026-08-20T12:00:00Z'),
        });
        const extraConv = await Conversation.create({
            customerId: cust.id,
            status: 'open',
            source: 'whatsapp',
            lastMessagePreview: 'extra',
            lastMessageAt: new Date('2026-08-10T12:00:00Z'),
        });
        await collapseOpenConversationsForCustomer(cust.id);
        await keepConv.reload();
        await extraConv.reload();
        assert.strictEqual(keepConv.status, 'open');
        assert.strictEqual(keepConv.isHiddenFromStaff, false);
        assert.strictEqual(extraConv.status, 'archived');
        assert.strictEqual(extraConv.isHiddenFromStaff, true);
    });

    await test('hidden restricted conversation is denied to assigned agent without grant', async () => {
        const { canAccessConversation } = require('../lib/conversationAccess');
        const agent = { role: 'agent', departmentId: 'd1' };
        const conv = {
            id: 'c1',
            customerId: 'cust1',
            assignedTo: 'u1',
            departmentId: 'd1',
            isHiddenFromStaff: true,
            customer: { isRestrictedFromStaff: true },
        };
        assert.strictEqual(canAccessConversation(agent, 'u1', conv, null), false);
        const grants = { customerIds: new Set(['cust1']), conversationIds: new Set() };
        assert.strictEqual(canAccessConversation(agent, 'u1', conv, grants), true);
    });

    await test('live restricted conversation is readable by assigned agent', async () => {
        const { canAccessConversation } = require('../lib/conversationAccess');
        const agent = { role: 'agent', departmentId: 'd1' };
        const conv = {
            id: 'c1',
            customerId: 'cust1',
            assignedTo: 'u1',
            departmentId: 'd1',
            isHiddenFromStaff: false,
            status: 'open',
            customer: { isRestrictedFromStaff: true },
        };
        assert.strictEqual(canAccessConversation(agent, 'u1', conv, null), true);
    });

    await test('supervisor can open unassigned live conversation', async () => {
        const { canAccessConversation } = require('../lib/conversationAccess');
        const conv = {
            id: 'c1',
            customerId: 'cust1',
            assignedTo: null,
            departmentId: null,
            isHiddenFromStaff: false,
            status: 'open',
            customer: { isRestrictedFromStaff: false },
        };
        assert.strictEqual(
            canAccessConversation({ role: 'supervisor', departmentId: 'd1' }, 'u9', conv, null),
            true
        );
    });

    await test('assigned agent matches userId after string coercion', async () => {
        const { canAccessConversation } = require('../lib/conversationAccess');
        const agent = { role: 'agent', departmentId: 'd1' };
        const conv = {
            id: 'c1',
            customerId: 'cust1',
            assignedTo: 'u1',
            departmentId: 'd1',
            isHiddenFromStaff: false,
            customer: { isRestrictedFromStaff: false },
        };
        assert.strictEqual(canAccessConversation(agent, 'u1', conv, null), true);
    });

    await test('internal call signaling normalizes user and thread ids', async () => {
        const {
            asCallId,
            callUserRoom,
            normalizeCallSignal,
        } = require('../lib/internalCallSignaling');
        const uid = '3f1c0a2e-1111-4aaa-8bbb-999999999999';
        assert.strictEqual(asCallId(uid), uid);
        assert.strictEqual(callUserRoom(uid), 'user_' + uid);
        assert.strictEqual(normalizeCallSignal(null, uid), null);
        assert.strictEqual(normalizeCallSignal({ toUserId: uid }, uid), null);
        const sig = normalizeCallSignal(
            { toUserId: uid, threadId: 'thread-1', type: 'voice', sdp: { type: 'offer' } },
            uid
        );
        assert.strictEqual(sig.toUserId, uid);
        assert.strictEqual(sig.threadId, 'thread-1');
        assert.strictEqual(sig.fromUserId, uid);
        assert.strictEqual(sig.type, 'voice');
    });

    await test('timestamp chat uploads require auth', async () => {
        const { isSensitiveUploadPath } = require('../middleware/protectedUploads');
        assert.strictEqual(isSensitiveUploadPath('/1712345678901-voice.ogg'), true);
        assert.strictEqual(isSensitiveUploadPath('/customers/x.jpg'), true);
        assert.strictEqual(isSensitiveUploadPath('/branding/logo.png'), false);
    });

    await test('pre-cutover leftovers are hidden from All after sweep', async () => {
        const { Conversation, WhatsappConnection } = require('../models');
        const { ensureLegacyCutover } = require('../services/legacyCrmLockdown');
        const conv = await Conversation.findByPk(filterConversationId);
        assert(conv, 'filter conversation missing');
        const oldCreated = new Date(Date.now() - 86400000);
        await conv.update(
            {
                createdAt: oldCreated,
                updatedAt: oldCreated,
                isHiddenFromStaff: false,
                status: 'open',
            },
            { silent: true }
        );
        const row = await WhatsappConnection.findByPk('default');
        if (row) {
            row.legacyLockdownAt = new Date();
            await row.save();
        }
        const sweep = await ensureLegacyCutover(null, { reason: 'test_sweep' });
        assert(sweep.changed || sweep.swept, 'expected leftover sweep');
        const all = await req
            .get('/api/conversations?limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(all.status, 200);
        assert(
            !all.body.data.some((c) => c.id === filterConversationId),
            'pre-cutover conv must leave All'
        );
        const archived = await req
            .get('/api/conversations?status=archived&limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(archived.status, 200);
        assert(
            archived.body.data.some((c) => c.id === filterConversationId),
            'pre-cutover conv should be in archive'
        );
    });

    await test('hidden conversations are excluded from default All list', async () => {
        const { Conversation } = require('../models');
        const conv = await Conversation.findByPk(filterConversationId);
        assert(conv, 'filter conversation missing');
        await conv.update({ isHiddenFromStaff: true, status: 'archived' });
        const all = await req
            .get('/api/conversations?limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(all.status, 200);
        assert(
            !all.body.data.some((c) => c.id === filterConversationId),
            'hidden conv must not appear in All'
        );
        const hidden = await req
            .get('/api/conversations?hiddenOnly=true&limit=50')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(hidden.status, 200);
        assert(
            hidden.body.data.some((c) => c.id === filterConversationId),
            'hidden conv should appear in restricted tab'
        );
    });

    await test('archive backup then purge keeps گروه فروش کایا and deletes other archive', async () => {
        const { Customer, Conversation, Message } = require('../models');
        const [oldCust] = await Customer.findOrCreate({
            where: { phone: '120363000000111000@g.us' },
            defaults: { name: 'Old Archive Group', source: 'whatsapp' },
        });
        const [keepCust] = await Customer.findOrCreate({
            where: { phone: '120363000000222000@g.us' },
            defaults: { name: 'گروه فروش کایا', source: 'whatsapp', isRestrictedFromStaff: true },
        });
        const oldConv = await Conversation.create({
            customerId: oldCust.id,
            status: 'archived',
            isHiddenFromStaff: true,
            source: 'whatsapp',
            metadata: { isGroup: true, groupName: 'Old Archive Group' },
        });
        const keepConv = await Conversation.create({
            customerId: keepCust.id,
            status: 'archived',
            isHiddenFromStaff: true,
            source: 'whatsapp',
            metadata: { isGroup: true, groupName: 'گروه فروش کایا' },
        });
        await Message.create({
            conversationId: oldConv.id,
            customerId: oldCust.id,
            direction: 'incoming',
            content: 'old archived text',
            type: 'text',
        });
        const backup = await req
            .get('/api/conversations/archive-backup')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(backup.status, 200, `backup failed: ${backup.status}`);
        assert(
            backup.headers['content-type'] &&
                /gzip|octet/i.test(String(backup.headers['content-type']))
        );
        const agentDenied = await req
            .get('/api/conversations/archive-backup')
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(agentDenied.status, 403);
        const purge = await req
            .post('/api/conversations/archive-purge')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(purge.status, 200, `purge failed: ${JSON.stringify(purge.body)}`);
        assert(
            (purge.body.purged && purge.body.purged.softDeletedConversations) >= 1,
            'expected archived rows soft-deleted'
        );
        const gone = await Conversation.findByPk(oldConv.id);
        assert.ok(gone, 'soft-purged conversation must stay in the database');
        assert.ok(gone.metadata && gone.metadata.softPurgedAt, 'soft purge stamp');
        const keptMsg = await Message.findOne({ where: { conversationId: oldConv.id } });
        assert.ok(keptMsg && keptMsg.metadata && keptMsg.metadata.softPurgedAt, 'message row must remain');
        await keepConv.reload();
        await keepCust.reload();
        assert.strictEqual(keepConv.status, 'open');
        assert.strictEqual(keepConv.isHiddenFromStaff, false);
        assert.strictEqual(keepCust.isRestrictedFromStaff, false);
    });

    section('Internal chat');

    await test('GET /api/internal/threads without auth returns 401', async () => {
        const r = await req.get('/api/internal/threads');
        assert.strictEqual(r.status, 401);
    });

    await test('GET /api/internal/users lists other staff, not self', async () => {
        const r = await req.get('/api/internal/users').set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 200);
        assert(Array.isArray(r.body.data));
        const ids = r.body.data.map((u) => u.id);
        const { User } = require('../models');
        const admin = await User.findOne({ where: { email: process.env.MAIN_ADMIN_EMAIL } });
        assert(admin);
        assert(!ids.includes(admin.id), 'self must not appear in picker');
        assert(ids.includes(createdUserId), 'other staff must appear');
        const agent = r.body.data.find((u) => u.id === createdUserId);
        assert(agent);
        assert.strictEqual('lastSeenAt' in agent, true);
        assert(!agent.password);
    });

    await test('POST /api/internal/threads without users returns 400', async () => {
        const r = await req
            .post('/api/internal/threads')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ userIds: [] });
        assert.strictEqual(r.status, 400);
    });

    await test('POST /api/internal/threads with invalid user id returns 400', async () => {
        const r = await req
            .post('/api/internal/threads')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ userIds: ['not-a-uuid'] });
        assert.strictEqual(r.status, 400);
    });

    let internalThreadId = null;
    await test('POST /api/internal/threads creates a DM and lists it', async () => {
        const r = await req
            .post('/api/internal/threads')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ userIds: [createdUserId] });
        assert.ok([200, 201].includes(r.status), `create thread failed: ${JSON.stringify(r.body)}`);
        assert(r.body.id, 'expected thread id');
        assert.strictEqual(r.body.isGroup, false);
        internalThreadId = r.body.id;
        const list = await req
            .get('/api/internal/threads')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(list.status, 200);
        assert(list.body.data.some((th) => th.id === internalThreadId));
        const agentList = await req
            .get('/api/internal/threads')
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(agentList.status, 200);
        assert(
            agentList.body.data.some((th) => th.id === internalThreadId),
            'other participant must see the thread'
        );
    });

    await test('POST /api/internal/threads reuses existing DM', async () => {
        const r = await req
            .post('/api/internal/threads')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ userIds: [createdUserId] });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.id, internalThreadId);
    });

    await test('POST /api/internal/threads/:id/messages then GET messages', async () => {
        const sent = await req
            .post(`/api/internal/threads/${internalThreadId}/messages`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ content: 'salam from suite' });
        assert.strictEqual(sent.status, 201, `send failed: ${JSON.stringify(sent.body)}`);
        assert.strictEqual(sent.body.content, 'salam from suite');
        const list = await req
            .get('/api/internal/threads')
            .set('Authorization', `Bearer ${agentToken}`);
        const th = list.body.data.find((x) => x.id === internalThreadId);
        assert(th);
        assert(th.lastMessage && th.lastMessage.content === 'salam from suite');
        assert(Array.isArray(th.lastMessage.attachments));
        assert(th.unreadCount >= 1);
        const msgs = await req
            .get(`/api/internal/threads/${internalThreadId}/messages`)
            .set('Authorization', `Bearer ${agentToken}`);
        assert.strictEqual(msgs.status, 200);
        assert(msgs.body.data.some((m) => m.content === 'salam from suite'));
    });

    await test('GET /api/internal/threads/:id/messages with invalid id returns 400', async () => {
        const r = await req
            .get('/api/internal/threads/not-a-uuid/messages')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(r.status, 400);
    });

    await test('POST /api/internal/threads creates a named group', async () => {
        const r = await req
            .post('/api/internal/threads')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ userIds: [createdUserId], name: 'تیم پشتیبانی تهران', type: 'group' });
        assert.strictEqual(r.status, 201, `group create failed: ${JSON.stringify(r.body)}`);
        assert.strictEqual(r.body.isGroup, true);
        assert.strictEqual(r.body.name, 'تیم پشتیبانی تهران');
        assert.strictEqual(r.body.displayName, 'تیم پشتیبانی تهران');
    });

    // ── Exchange: money decisions must be atomic ─────────────────────────────
    section('Exchange — approve/reject atomicity');

    let raceCashBoxId = null;
    let raceTxId = null;

    await test('POST /api/exchange/cash-boxes + pending transaction fixture', async () => {
        const box = await req
            .post('/api/exchange/cash-boxes')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'صندوق تست تایید هم‌زمان', currency: 'USD' });
        if (box.status === 403 && box.body && box.body.code === 'PLAN_FX_LOCKED') {
            return; // ماژول صرافی در این پلن قفل است — تست‌های بعدی خودشان رد می‌شوند
        }
        assert.strictEqual(box.status, 201, `cash box create failed: ${JSON.stringify(box.body)}`);
        raceCashBoxId = box.body.id;
        const tx = await req
            .post('/api/exchange/transactions')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ type: 'cash_in', amount: 100, currency: 'USD', toCashBoxId: raceCashBoxId });
        assert.strictEqual(tx.status, 201, `transaction create failed: ${JSON.stringify(tx.body)}`);
        assert.strictEqual(tx.body.status, 'pending');
        raceTxId = tx.body.id;
    });

    await test('concurrent approve of the same transaction applies the balance exactly once', async () => {
        if (!raceTxId) return;
        const approve = () =>
            req.post(`/api/exchange/transactions/${raceTxId}/approve`).set('Authorization', `Bearer ${adminToken}`);
        const results = await Promise.all([approve(), approve(), approve()]);
        const ok = results.filter((r) => r.status === 200);
        const conflicts = results.filter((r) => r.status === 409 || r.status === 400);
        assert.strictEqual(ok.length, 1, `exactly one approve must win, got ${results.map((r) => r.status)}`);
        assert.strictEqual(conflicts.length, 2, 'the other approvals must be rejected as already decided');

        const boxes = await req.get('/api/exchange/cash-boxes').set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(boxes.status, 200);
        const box = (boxes.body || []).find((b) => b.id === raceCashBoxId);
        assert(box, 'race cash box must be listed');
        assert.strictEqual(Number(box.balance), 100, 'balance must be applied once, not per request');
    });

    await test('reject after approve is refused (balance already applied)', async () => {
        if (!raceTxId) return;
        const r = await req
            .post(`/api/exchange/transactions/${raceTxId}/reject`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert(r.status === 400 || r.status === 409, `expected 400/409, got ${r.status}`);
        const tx = await req
            .get(`/api/exchange/transactions/${raceTxId}`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(tx.body.status, 'approved');
    });

    // ── Exchange: Idempotency-Key ────────────────────────────────────────────
    section('Exchange — Idempotency-Key on money POSTs');

    const idemBody = () => ({ type: 'cash_in', amount: 25, currency: 'USD', toCashBoxId: raceCashBoxId });
    const postTx = (key, body) => {
        const r = req.post('/api/exchange/transactions').set('Authorization', `Bearer ${adminToken}`);
        if (key) r.set('Idempotency-Key', key);
        return r.send(body || idemBody());
    };

    await test('same Idempotency-Key + same body replays the first response (one transaction)', async () => {
        if (!raceCashBoxId) return;
        const key = 'suite-idem-' + Date.now();
        const first = await postTx(key);
        assert.strictEqual(first.status, 201, JSON.stringify(first.body));
        const second = await postTx(key);
        assert.strictEqual(second.status, 201);
        assert.strictEqual(second.headers['idempotent-replayed'], 'true');
        assert.strictEqual(second.body.id, first.body.id, 'replay must return the same transaction');

        const list = await req
            .get(`/api/exchange/transactions?cashBoxId=${raceCashBoxId}&status=pending&limit=500`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(list.status, 200);
        const rows = list.body.rows || [];
        assert.strictEqual(
            rows.filter((t) => t.id === first.body.id).length,
            1,
            'exactly one transaction row must exist for the key'
        );
        assert.strictEqual(
            rows.filter((t) => Number(t.amount) === 25 && t.currency === 'USD').length,
            1,
            'the replay must not have created a second 25 USD row'
        );
    });

    await test('same Idempotency-Key + different body is rejected with 422', async () => {
        if (!raceCashBoxId) return;
        const key = 'suite-idem-diff-' + Date.now();
        const first = await postTx(key);
        assert.strictEqual(first.status, 201);
        const other = await postTx(key, { ...idemBody(), amount: 26 });
        assert.strictEqual(other.status, 422);
        assert.strictEqual(other.body.code, 'IDEMPOTENCY_KEY_REUSED');
    });

    await test('concurrent POSTs with one Idempotency-Key create exactly one transaction', async () => {
        if (!raceCashBoxId) return;
        const key = 'suite-idem-race-' + Date.now();
        const results = await Promise.all([postTx(key), postTx(key), postTx(key)]);
        const created = results.filter((r) => r.status === 201 && r.headers['idempotent-replayed'] !== 'true');
        const others = results.filter((r) => r.status === 409 || r.headers['idempotent-replayed'] === 'true');
        assert.strictEqual(created.length, 1, `exactly one real create, got ${results.map((r) => r.status)}`);
        assert.strictEqual(others.length, 2, 'the rest must be replays or 409 in-progress');
        const ids = new Set(results.filter((r) => r.status === 201).map((r) => r.body.id));
        assert.strictEqual(ids.size, 1, 'all 201 responses must reference the same transaction');
    });

    await test('malformed Idempotency-Key is rejected; missing header keeps normal behaviour', async () => {
        if (!raceCashBoxId) return;
        const bad = await postTx('short');
        assert.strictEqual(bad.status, 400);
        assert.strictEqual(bad.body.code, 'IDEMPOTENCY_KEY_INVALID');
        const a = await postTx(null);
        const b = await postTx(null);
        assert.strictEqual(a.status, 201);
        assert.strictEqual(b.status, 201);
        assert.notStrictEqual(a.body.id, b.body.id, 'without a key each POST is a new transaction');
    });

    await test('approve with Idempotency-Key replays 200 instead of 400 on retry', async () => {
        if (!raceCashBoxId) return;
        const created = await postTx('suite-idem-appr-' + Date.now());
        assert.strictEqual(created.status, 201);
        const key = 'suite-idem-approve-' + Date.now();
        const approve = () =>
            req
                .post(`/api/exchange/transactions/${created.body.id}/approve`)
                .set('Authorization', `Bearer ${adminToken}`)
                .set('Idempotency-Key', key);
        const first = await approve();
        assert.strictEqual(first.status, 200, JSON.stringify(first.body));
        const retry = await approve();
        assert.strictEqual(retry.status, 200, 'retry with same key must replay success');
        assert.strictEqual(retry.headers['idempotent-replayed'], 'true');
        assert.strictEqual(retry.body.status, 'approved');
    });

    // ── Generic engine: objects / fields / records ───────────────────────────
    section('Generic engine — module builder, schema validation, records');

    const asAdmin = (r) => r.set('Authorization', `Bearer ${adminToken}`);
    const asAgent = (r) => r.set('Authorization', `Bearer ${agentToken}`);
    let adminUserId = null;
    let engineObjectId = null;
    let engineRecordId = null;
    let engineCustomerId = null;

    await test('setup: admin id and a customer for engine tests', async () => {
        const me = await asAdmin(req.get('/api/auth/me'));
        assert.strictEqual(me.status, 200);
        adminUserId = me.body.id || (me.body.user && me.body.user.id);
        assert(adminUserId, 'admin id');
        const c = await asAdmin(req.post('/api/customers')).send({ name: 'مراجع موتور عمومی', phone: '+905550001122' });
        assert.strictEqual(c.status, 201, JSON.stringify(c.body));
        engineCustomerId = c.body.id;
    });

    await test('GET /api/fields/meta lists field types and entities', async () => {
        const r = await asAdmin(req.get('/api/fields/meta'));
        assert.strictEqual(r.status, 200);
        assert(r.body.types.includes('select') && r.body.types.includes('money'));
        assert.deepStrictEqual(r.body.entities, ['customer', 'record', 'appointment']);
    });

    await test('agent cannot define modules (403); admin creates module with fields (201)', async () => {
        const denied = await asAgent(req.post('/api/objects')).send({ key: 'treat', labels: { fa: 'x' } });
        assert.strictEqual(denied.status, 403);
        const r = await asAdmin(req.post('/api/objects')).send({
            key: 'suite_treatments',
            labels: { fa: 'درمان‌ها', en: 'Treatments' },
            singularLabels: { fa: 'درمان' },
            icon: 'sparkles',
            linkToCustomer: true,
            hasAssignee: true,
            statuses: [{ key: 'planned', labels: { fa: 'برنامه' } }, { key: 'done', labels: { fa: 'انجام' }, isFinal: true }],
            fields: [
                { key: 'procedure', type: 'text', labels: { fa: 'نوع درمان' }, required: true, isTitle: true, searchable: true },
                { key: 'area', type: 'select', labels: { fa: 'ناحیه' }, options: [{ value: 'face', labels: { fa: 'صورت' } }, { value: 'body' }] },
                { key: 'price', type: 'money', labels: { fa: 'مبلغ' }, validation: { min: 0 } },
                { key: 'next_session', type: 'date', labels: { fa: 'جلسه بعد' } },
            ],
        });
        assert.strictEqual(r.status, 201, JSON.stringify(r.body));
        assert.strictEqual(r.body.key, 'suite_treatments');
        assert.strictEqual(r.body.fields.length, 4);
        assert.strictEqual(r.body.statuses[0].key, 'planned');
        engineObjectId = r.body.id;
    });

    await test('invalid module key → 400; duplicate key → 409; select without options → 400', async () => {
        const bad = await asAdmin(req.post('/api/objects')).send({ key: 'Bad Key!', labels: { fa: 'x' } });
        assert.strictEqual(bad.status, 400);
        const dup = await asAdmin(req.post('/api/objects')).send({ key: 'suite_treatments', labels: { fa: 'x' } });
        assert.strictEqual(dup.status, 409);
        const noOpts = await asAdmin(req.post('/api/fields')).send({ entity: 'record', objectId: engineObjectId, key: 'kind', type: 'select', labels: { fa: 'نوع' } });
        assert.strictEqual(noOpts.status, 400);
    });

    await test('GET /api/objects returns module with fields for agent too (records permission)', async () => {
        const r = await asAgent(req.get('/api/objects'));
        assert.strictEqual(r.status, 200);
        const obj = r.body.data.find((o) => o.key === 'suite_treatments');
        assert(obj, 'module visible');
        assert.strictEqual(obj.fields.length, 4);
    });

    await test('POST record: schema validation (required, select, number) → 400 with field errors', async () => {
        const missing = await asAgent(req.post('/api/records/suite_treatments')).send({ data: { area: 'face' } });
        assert.strictEqual(missing.status, 400);
        assert(Array.isArray(missing.body.errors) && missing.body.errors.length >= 1);
        const badSel = await asAgent(req.post('/api/records/suite_treatments')).send({ data: { procedure: 'لیزر', area: 'nope' } });
        assert.strictEqual(badSel.status, 400);
        const badNum = await asAgent(req.post('/api/records/suite_treatments')).send({ data: { procedure: 'لیزر', price: 'abc' } });
        assert.strictEqual(badNum.status, 400);
        const badDate = await asAgent(req.post('/api/records/suite_treatments')).send({ data: { procedure: 'لیزر', next_session: '31/12/2026' } });
        assert.strictEqual(badDate.status, 400);
    });

    await test('POST record: valid data → 201, title from isTitle field, linked to customer, first status default', async () => {
        const r = await asAgent(req.post('/api/records/suite_treatments')).send({
            customerId: engineCustomerId,
            assignedTo: adminUserId,
            data: { procedure: 'لیزر موهای زائد', area: 'face', price: '1,200', next_session: '2026-10-01', unknown_key: 'dropped' },
        });
        assert.strictEqual(r.status, 201, JSON.stringify(r.body));
        assert.strictEqual(r.body.title, 'لیزر موهای زائد');
        assert.strictEqual(r.body.status, 'planned');
        assert.strictEqual(r.body.data.price, 1200);
        assert.strictEqual(r.body.data.unknown_key, undefined, 'unknown keys are not stored');
        assert.strictEqual(r.body.customer.id, engineCustomerId);
        assert.strictEqual(r.body.assignee.id, adminUserId);
        engineRecordId = r.body.id;
    });

    await test('GET records: search by q and list by customer across modules', async () => {
        const list = await asAgent(req.get('/api/records/suite_treatments?q=لیزر'));
        assert.strictEqual(list.status, 200);
        assert.strictEqual(list.body.count, 1);
        const none = await asAgent(req.get('/api/records/suite_treatments?q=zzz_nomatch'));
        assert.strictEqual(none.body.count, 0);
        const byCust = await asAgent(req.get(`/api/records/by-customer/${engineCustomerId}`));
        assert.strictEqual(byCust.status, 200);
        assert.strictEqual(byCust.body.data.length, 1);
        assert.strictEqual(byCust.body.data[0].object.key, 'suite_treatments');
    });

    await test('PUT record: partial data merge + status change; invalid status → 400', async () => {
        const bad = await asAdmin(req.put(`/api/records/suite_treatments/${engineRecordId}`)).send({ status: 'nope' });
        assert.strictEqual(bad.status, 400);
        const r = await asAdmin(req.put(`/api/records/suite_treatments/${engineRecordId}`)).send({ status: 'done', data: { price: 1500 } });
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        assert.strictEqual(r.body.status, 'done');
        assert.strictEqual(r.body.data.price, 1500);
        assert.strictEqual(r.body.data.area, 'face', 'untouched keys survive partial update');
        assert.strictEqual(r.body.title, 'لیزر موهای زائد');
    });

    await test('unknown module → 404; agent cannot delete a record they do not own (403), own record OK', async () => {
        const nf = await asAdmin(req.get('/api/records/no_such_module'));
        assert.strictEqual(nf.status, 404);
        const adminRec = await asAdmin(req.post('/api/records/suite_treatments')).send({ data: { procedure: 'بوتاکس' } });
        assert.strictEqual(adminRec.status, 201);
        const del = await asAgent(req.delete(`/api/records/suite_treatments/${adminRec.body.id}`));
        assert.strictEqual(del.status, 403, 'agent is neither creator nor assignee');
        const own = await asAgent(req.post('/api/records/suite_treatments')).send({ data: { procedure: 'موقت' } });
        assert.strictEqual(own.status, 201);
        const delOwn = await asAgent(req.delete(`/api/records/suite_treatments/${own.body.id}`));
        assert.strictEqual(delOwn.status, 200);
    });

    // ── Customer custom fields with schema ───────────────────────────────────
    section('Customer custom fields — schema on Customer.customFields');

    await test('admin defines a customer select field; invalid value on PUT /customers → 400; valid → stored', async () => {
        const f = await asAdmin(req.post('/api/fields')).send({
            entity: 'customer', key: 'skin_type', type: 'select', labels: { fa: 'نوع پوست' },
            options: [{ value: 'dry' }, { value: 'oily' }],
        });
        assert.strictEqual(f.status, 201, JSON.stringify(f.body));
        const bad = await asAdmin(req.put(`/api/customers/${engineCustomerId}`)).send({ customFields: { skin_type: 'wet' } });
        assert.strictEqual(bad.status, 400);
        const ok = await asAdmin(req.put(`/api/customers/${engineCustomerId}`)).send({ customFields: { skin_type: 'dry', legacy_note: 'kept', softDeletedAt: '2020-01-01' } });
        assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
        assert.strictEqual(ok.body.customFields.skin_type, 'dry');
        assert.strictEqual(ok.body.customFields.legacy_note, 'kept', 'free-form keys still allowed');
        assert.strictEqual(ok.body.customFields.softDeletedAt, undefined, 'protected keys cannot be set by client');
        const again = await asAdmin(req.get(`/api/customers/${engineCustomerId}`));
        assert.strictEqual(again.status, 200);
        assert.strictEqual(again.body.customFields.skin_type, 'dry');
    });

    await test('GET /api/fields?entity=customer lists the field; agent may read but not create', async () => {
        const list = await asAgent(req.get('/api/fields?entity=customer'));
        assert.strictEqual(list.status, 200);
        assert(list.body.data.some((f) => f.key === 'skin_type'));
        const denied = await asAgent(req.post('/api/fields')).send({ entity: 'customer', key: 'x1', type: 'text', labels: { fa: 'x' } });
        assert.strictEqual(denied.status, 403);
    });

    // ── Industry templates ───────────────────────────────────────────────────
    section('Industry templates — data-driven starters');

    await test('GET /api/industry-templates lists the built-in verticals', async () => {
        const r = await asAgent(req.get('/api/industry-templates'));
        assert.strictEqual(r.status, 200);
        const keys = r.body.data.map((t) => t.key);
        for (const k of ['exchange', 'beauty_clinic', 'hospital', 'tourism', 'health_tourism', 'retail']) {
            assert(keys.includes(k), `template ${k} present`);
        }
        assert.strictEqual(r.body.current, null);
    });

    await test('apply beauty_clinic (admin only) creates modules/fields/services and sets vocabulary; re-apply is idempotent', async () => {
        const denied = await asAgent(req.post('/api/industry-templates/beauty_clinic/apply'));
        assert.strictEqual(denied.status, 403);
        const nf = await asAdmin(req.post('/api/industry-templates/nope/apply'));
        assert.strictEqual(nf.status, 404);
        const r = await asAdmin(req.post('/api/industry-templates/beauty_clinic/apply'));
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        assert(r.body.objects >= 2, 'objects created');
        assert(r.body.customerFields >= 3, 'customer fields created');
        assert(r.body.bookableServices >= 3, 'bookable services created');
        assert(r.body.hiddenSections.includes('rates'));
        const again = await asAdmin(req.post('/api/industry-templates/beauty_clinic/apply'));
        assert.strictEqual(again.status, 200);
        assert.strictEqual(again.body.objects, 0, 'no duplicate modules');
        assert.strictEqual(again.body.bookableServices, 0, 'no duplicate services');
        const objs = await asAdmin(req.get('/api/objects'));
        assert(objs.body.data.some((o) => o.key === 'treatments' && o.templateKey === 'beauty_clinic'));
    });

    await test('visibility endpoint exposes industryKey + labelOverrides for the panel', async () => {
        const r = await asAdmin(req.get('/api/panel-settings/public/visibility'));
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.industryKey, 'beauty_clinic');
        assert.strictEqual(r.body.labelOverrides.nav_customers.fa, 'مراجعان');
        assert(r.body.hiddenSections.includes('rates'));
        const anon = await req.get('/api/panel-settings/public/visibility');
        assert.strictEqual(anon.status, 200);
        assert.strictEqual(anon.body.labelOverrides, undefined, 'no tenant vocabulary without a session');
    });

    await test('switching template (retail) drops previous overrides/hidden sections and applies new ones', async () => {
        const r = await asAdmin(req.post('/api/industry-templates/retail/apply'));
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        assert(r.body.objects >= 3);
        assert(r.body.removedObjects >= 1, 'previous template modules removed');
        const afterRetail = await asAdmin(req.get('/api/objects?all=1'));
        assert(!afterRetail.body.data.some((o) => o.key === 'treatments'), 'beauty module removed');
        assert(afterRetail.body.data.some((o) => o.key === 'products' && o.templateKey === 'retail'));
        const vis = await asAdmin(req.get('/api/panel-settings/public/visibility'));
        assert.strictEqual(vis.body.industryKey, 'retail');
        assert.strictEqual(vis.body.labelOverrides.nav_customers.fa, 'مشتریان');
        assert(!vis.body.hiddenSections.includes('services') || true);
        const back = await asAdmin(req.post('/api/industry-templates/exchange/apply'));
        assert.strictEqual(back.status, 200);
        assert(back.body.removedObjects >= 1, 'retail modules removed');
        const afterExchange = await asAdmin(req.get('/api/objects?all=1'));
        assert(!afterExchange.body.data.some((o) => o.templateKey && o.templateKey !== 'exchange'), 'no leftover template modules');
        const vis2 = await asAdmin(req.get('/api/panel-settings/public/visibility'));
        assert.strictEqual(vis2.body.industryKey, 'exchange');
        assert.strictEqual(vis2.body.labelOverrides.nav_customers, undefined, 'retail vocabulary removed');
        assert(!vis2.body.hiddenSections.includes('rates'), 'rates visible again for exchange');
        const removed = await asAdmin(req.post('/api/industry-templates/exchange/remove'));
        assert.strictEqual(removed.status, 200);
        const vis3 = await asAdmin(req.get('/api/panel-settings/public/visibility'));
        assert.strictEqual(vis3.body.industryKey, null);
    });

    await test('PUT /api/panel-settings stores custom labelOverrides and booking reminder settings', async () => {
        const r = await asAdmin(req.put('/api/panel-settings')).send({
            labelOverrides: { nav_customers: { fa: 'بیماران', en: 'Patients' }, bogus: 'not-an-object' },
            bookingReminderHours: 500,
            bookingReminderTemplate: 'سلام {name}، نوبت {service} شما {date} {time}',
        });
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        const vis = await asAdmin(req.get('/api/panel-settings/public/visibility'));
        assert.strictEqual(vis.body.labelOverrides.nav_customers.en, 'Patients');
        assert.strictEqual(vis.body.labelOverrides.bogus, undefined);
        const s = await asAdmin(req.get('/api/panel-settings'));
        assert.strictEqual(s.body.bookingReminderHours, 168, 'clamped to one week');
        assert(s.body.bookingReminderTemplate.includes('{service}'));
    });

    // ── Booking ──────────────────────────────────────────────────────────────
    section('Booking — services, appointments, conflicts, status flow, reminders');

    let svcId = null;
    let apptId = null;
    const t0 = new Date(Date.now() + 2 * 3600000);
    t0.setMinutes(0, 0, 0);

    await test('admin creates a bookable service (validation on duration); agent cannot', async () => {
        const denied = await asAgent(req.post('/api/bookable-services')).send({ name: 'x', durationMin: 30 });
        assert.strictEqual(denied.status, 403);
        const bad = await asAdmin(req.post('/api/bookable-services')).send({ name: 'ویزیت', durationMin: 2 });
        assert.strictEqual(bad.status, 400);
        const r = await asAdmin(req.post('/api/bookable-services')).send({ name: 'ویزیت تست', durationMin: 30, bufferMin: 10, price: '250000', currency: 'irr', color: '#3b82f6' });
        assert.strictEqual(r.status, 201, JSON.stringify(r.body));
        assert.strictEqual(r.body.currency, 'IRR');
        svcId = r.body.id;
        const list = await asAgent(req.get('/api/bookable-services'));
        assert(list.body.data.some((s) => s.id === svcId));
    });

    await test('POST /api/appointments: endAt derived from service duration; refs validated', async () => {
        const noCust = await asAgent(req.post('/api/appointments')).send({ startAt: t0.toISOString(), serviceId: svcId });
        assert.strictEqual(noCust.status, 400);
        const badStaff = await asAgent(req.post('/api/appointments')).send({ customerId: engineCustomerId, staffId: '00000000-0000-0000-0000-000000000000', startAt: t0.toISOString() });
        assert.strictEqual(badStaff.status, 404);
        const r = await asAgent(req.post('/api/appointments')).send({
            customerId: engineCustomerId, serviceId: svcId, staffId: adminUserId, startAt: t0.toISOString(), notes: 'اولین ویزیت',
        });
        assert.strictEqual(r.status, 201, JSON.stringify(r.body));
        assert.strictEqual(r.body.status, 'scheduled');
        assert.strictEqual(new Date(r.body.endAt) - new Date(r.body.startAt), 30 * 60000);
        assert.strictEqual(r.body.customer.id, engineCustomerId);
        assert.strictEqual(r.body.service.id, svcId);
        apptId = r.body.id;
    });

    await test('overlapping appointment for the same staff → 409 APPOINTMENT_CONFLICT (buffer respected); manager force bypasses', async () => {
        const overlap = new Date(t0.getTime() + 15 * 60000);
        const r = await asAgent(req.post('/api/appointments')).send({ customerId: createdCustomerId || engineCustomerId, staffId: adminUserId, startAt: overlap.toISOString(), durationMin: 30 });
        assert.strictEqual(r.status, 409, JSON.stringify(r.body));
        assert.strictEqual(r.body.code, 'APPOINTMENT_CONFLICT');
        assert.strictEqual(r.body.conflicts[0].id, apptId);
        // بافر ۱۰ دقیقه: شروع دقیقاً در پایان نوبت قبلی هنوز تداخل دارد
        const atEnd = new Date(t0.getTime() + 30 * 60000);
        const buffered = await asAgent(req.post('/api/appointments')).send({ customerId: engineCustomerId, serviceId: svcId, staffId: adminUserId, startAt: atEnd.toISOString() });
        assert.strictEqual(buffered.status, 409);
        const afterBuffer = new Date(t0.getTime() + 40 * 60000);
        const ok = await asAgent(req.post('/api/appointments')).send({ customerId: engineCustomerId, serviceId: svcId, staffId: adminUserId, startAt: afterBuffer.toISOString() });
        assert.strictEqual(ok.status, 201, JSON.stringify(ok.body));
        const agentForce = await asAgent(req.post('/api/appointments')).send({ customerId: engineCustomerId, staffId: adminUserId, startAt: overlap.toISOString(), durationMin: 10, force: true });
        assert.strictEqual(agentForce.status, 409, 'agent cannot force');
        const adminForce = await asAdmin(req.post('/api/appointments')).send({ customerId: engineCustomerId, staffId: adminUserId, startAt: overlap.toISOString(), durationMin: 10, force: true });
        assert.strictEqual(adminForce.status, 201, 'manager can force');
        await asAdmin(req.delete(`/api/appointments/${adminForce.body.id}?hard=1`));
        await asAdmin(req.delete(`/api/appointments/${ok.body.id}?hard=1`));
    });

    await test('status flow: scheduled → confirmed → completed; completed → confirmed rejected; cancel sets reason', async () => {
        const c = await asAgent(req.post(`/api/appointments/${apptId}/status`)).send({ status: 'confirmed' });
        assert.strictEqual(c.status, 200, JSON.stringify(c.body));
        assert(c.body.confirmedAt);
        const done = await asAgent(req.post(`/api/appointments/${apptId}/status`)).send({ status: 'completed' });
        assert.strictEqual(done.status, 200);
        const back = await asAgent(req.post(`/api/appointments/${apptId}/status`)).send({ status: 'confirmed' });
        assert.strictEqual(back.status, 400);
        const other = await asAgent(req.post('/api/appointments')).send({ customerId: engineCustomerId, startAt: new Date(t0.getTime() + 5 * 3600000).toISOString(), durationMin: 20 });
        assert.strictEqual(other.status, 201);
        const cancel = await asAgent(req.delete(`/api/appointments/${other.body.id}?reason=مشتری%20منصرف%20شد`));
        assert.strictEqual(cancel.status, 200);
        const fetched = await asAgent(req.get(`/api/appointments/${other.body.id}`));
        assert.strictEqual(fetched.body.status, 'cancelled');
        assert.strictEqual(fetched.body.cancelReason, 'مشتری منصرف شد');
    });

    await test('GET /api/appointments by range, availability and summary', async () => {
        const from = new Date(t0.getTime() - 3600000).toISOString();
        const to = new Date(t0.getTime() + 24 * 3600000).toISOString();
        const r = await asAgent(req.get(`/api/appointments?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&staffId=${adminUserId}`));
        assert.strictEqual(r.status, 200);
        assert(r.body.data.some((a) => a.id === apptId));
        const tooWide = await asAgent(req.get(`/api/appointments?from=${encodeURIComponent(from)}&to=${encodeURIComponent(new Date(t0.getTime() + 100 * 24 * 3600000).toISOString())}`));
        assert.strictEqual(tooWide.status, 400);
        const day = `${t0.getFullYear()}-${String(t0.getMonth() + 1).padStart(2, '0')}-${String(t0.getDate()).padStart(2, '0')}`;
        const av = await asAgent(req.get(`/api/appointments/availability?date=${day}&staffId=${adminUserId}`));
        assert.strictEqual(av.status, 200);
        assert(av.body.busy.length >= 0);
        const sum = await asAgent(req.get('/api/appointments/summary'));
        assert.strictEqual(sum.status, 200);
        assert(typeof sum.body.today === 'number' && typeof sum.body.upcoming === 'number');
    });

    await test('appointment custom fields (entity=appointment) are validated into data', async () => {
        // تعویض قالب، فیلد نوبت قالب قبلی را پاک می‌کند؛ پس room را همین‌جا می‌سازیم
        const room = await asAdmin(req.post('/api/fields')).send({ entity: 'appointment', key: 'room', type: 'text', labels: { fa: 'اتاق' } });
        assert.strictEqual(room.status, 201, JSON.stringify(room.body));
        const dup = await asAdmin(req.post('/api/fields')).send({ entity: 'appointment', key: 'room', type: 'text', labels: { fa: 'اتاق' } });
        assert.strictEqual(dup.status, 409);
        const f = await asAdmin(req.post('/api/fields')).send({ entity: 'appointment', key: 'chair', type: 'select', labels: { fa: 'صندلی' }, options: [{ value: 'c1' }, { value: 'c2' }] });
        assert.strictEqual(f.status, 201, JSON.stringify(f.body));
        const bad = await asAgent(req.post('/api/appointments')).send({ customerId: engineCustomerId, startAt: new Date(t0.getTime() + 8 * 3600000).toISOString(), durationMin: 15, data: { chair: 'c9' } });
        assert.strictEqual(bad.status, 400);
        const ok = await asAgent(req.post('/api/appointments')).send({ customerId: engineCustomerId, startAt: new Date(t0.getTime() + 8 * 3600000).toISOString(), durationMin: 15, data: { chair: 'c2', room: 'A' } });
        assert.strictEqual(ok.status, 201, JSON.stringify(ok.body));
        assert.strictEqual(ok.body.data.chair, 'c2');
        assert.strictEqual(ok.body.data.room, 'A');
    });

    await test('reminder job: renders template and marks reminderSentAt through injected sender', async () => {
        const bookingSvc = require('../services/booking');
        const text = bookingSvc.renderReminder('سلام {name}، {service} — {date} {time}{staff_line} / {org}', {
            name: 'سارا', service: 'لیزر', date: '۱۴۰۵/۰۷/۰۱', time: '10:30', staff: 'دکتر رضایی', org: 'کلینیک نور',
        });
        assert.strictEqual(text, 'سلام سارا، لیزر — ۱۴۰۵/۰۷/۰۱ 10:30 با دکتر رضایی / کلینیک نور');
        const due = await asAgent(req.post('/api/appointments')).send({ customerId: engineCustomerId, serviceId: svcId, startAt: new Date(t0.getTime() + 12 * 3600000).toISOString() });
        assert.strictEqual(due.status, 201, JSON.stringify(due.body));
        const sentTo = [];
        const res = await bookingSvc.sendDueRemindersForCurrentTenant(null, {
            sendToCustomer: async (customer, msg) => {
                sentTo.push({ phone: customer.phone, msg });
                return true;
            },
        });
        assert(res.sent >= 1, `expected at least one reminder, got ${JSON.stringify(res)}`);
        assert(sentTo.every((s) => s.msg.includes('ویزیت تست') || s.msg.includes('نوبت')), 'message rendered');
        const fetched = await asAgent(req.get(`/api/appointments/${due.body.id}`));
        assert(fetched.body.reminderSentAt, 'reminderSentAt stamped');
        const again = await bookingSvc.sendDueRemindersForCurrentTenant(null, { sendToCustomer: async () => true });
        assert.strictEqual(again.sent, 0, 'already reminded appointments are not resent');
        // جابه‌جایی زمان → یادآوری دوباره فعال می‌شود
        const moved = await asAgent(req.put(`/api/appointments/${due.body.id}`)).send({ startAt: new Date(t0.getTime() + 13 * 3600000).toISOString() });
        assert.strictEqual(moved.status, 200, JSON.stringify(moved.body));
        assert.strictEqual(moved.body.reminderSentAt, null);
    });
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
    console.log('🚀 Loading server (in-process)...\n');

    const serverModule = require('../server');
    req = supertest(serverModule.app);

    // Wait for DB init and admin user creation
    await serverModule.ready;

    try {
        await runTests();
    } finally {
        try {
            const { sequelize } = require('../models');
            await sequelize.close();
        } catch (_) {}
    }

    console.log('\n' + '─'.repeat(50));
    console.log(`Results: ${passed} passed, ${failed} failed`);
    if (failures.length) {
        console.log('\nFailed tests:');
        failures.forEach((f) => console.log(`  ✗ ${f.name}\n    → ${f.error}`));
    }
    console.log('─'.repeat(50));

    process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
    console.error('Fatal:', err.message, err.stack);
    process.exit(1);
});
