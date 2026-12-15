'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const { createGroupManagement, phone } = require('../src/groupManagement');
test('real gateway registration reads the timestamped chat-cache envelope', async () => {
    const source = await fs.readFile(path.join(__dirname, '../src/index.js'), 'utf8');
    const match = source.match(/getContactName:\s*(\(id\)\s*=>[\s\S]*?),\r?\n\}\);/);
    assert.ok(match, 'Exercise the actual registration callback without starting WhatsApp');
    const lookup = (cache) => vm.runInNewContext('(' + match[1] + ')', { lastChatsCache: cache });
    assert.equal(
        lookup({ at: 123, chats: [{ id: '905000000001@c.us', name: 'QA contact' }] })(
            '905000000001@c.us'
        ),
        'QA contact'
    );
    assert.equal(lookup({ at: 123, chats: [] })('missing'), '');
    assert.equal(lookup({ at: 123, chats: null })('missing'), '');
    assert.equal(lookup(null)('missing'), '');
});
const self = '905000000001@c.us',
    lid = '123456789001@lid',
    other = '905000000002@c.us',
    gid = '120363000001@g.us';
async function fixture(t, opts = {}) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kaya-group-qa-'));
    t.after(async () => {
        assert.ok(dir.startsWith(path.join(os.tmpdir(), 'kaya-group-qa-')));
        await fs.rm(dir, { recursive: true, force: true });
    });
    let adds = 0,
        removes = 0,
        creates = 0;
    const chat = {
        id: { _serialized: gid },
        isGroup: true,
        name: 'QA only',
        owner: { _serialized: self },
        participants: [
            { id: { _serialized: lid }, isAdmin: true },
            { id: { _serialized: other }, isAdmin: false },
        ],
        addParticipants: async (ids, options) => {
            adds++;
            assert.equal(options.autoSendInviteV4, false);
            chat.participants.push({ id: { _serialized: ids[0] } });
            return { [ids[0]]: { code: 200 } };
        },
        removeParticipants: async (ids) => {
            removes++;
            chat.participants = chat.participants.filter((p) => !ids.includes(p.id._serialized));
            return { status: 200 };
        },
    };
    const client = {
        info: { wid: { _serialized: self } },
        getChatById: async () => chat,
        getContactLidAndPhone: async (ids) => (ids[0] === self ? [{ lid, pn: self }] : []),
        getNumberId: async (p) => ({ _serialized: p + '@c.us' }),
        createGroup: async (_title, _ids, options) => {
            creates++;
            assert.equal(options.autoSendInviteV4, false);
            return { gid: { _serialized: gid } };
        },
    };
    const options = {
        getClient: () => client,
        isReady: () => true,
        receiptDir: dir,
        now: () => 10000,
        ...opts,
    };
    const manager = createGroupManagement(options);
    const actorId = randomUUID();
    const payload = async (action, extra = {}) => ({
        action,
        actorId,
        operationId: randomUUID(),
        groupId: gid,
        expectedVersion: (await manager.snapshot(gid)).version,
        ...extra,
    });
    return {
        manager,
        client,
        chat,
        payload,
        options,
        actorId,
        calls: () => ({ adds, removes, creates }),
    };
}
test('strict international phones; no LID guessing or injected JIDs', () => {
    assert.equal(phone('+۹۰ (۵۰۰) ۰۰۰-۰۰۰۱'), '905000000001');
    for (const bad of ['123@lid', gid, '+90abc', '05000000001', '+123', '90+5000000001'])
        assert.equal(phone(bad), null);
});
test('verified self LID admin; adds and removes verify membership, protect self/owner', async (t) => {
    const f = await fixture(t);
    assert.equal((await f.manager.snapshot(gid)).connectedAdmin, true);
    const p = await f.payload('add', { phone: '+905000000003' });
    assert.equal((await f.manager.execute('alpha', p)).state, 'confirmed');
    const own = await f.payload('remove', { memberId: lid, actorId: randomUUID() });
    assert.equal((await f.manager.execute('alpha', own)).code, 'PROTECTED_MEMBER');
    const remove = await f.payload('remove', { memberId: other, actorId: randomUUID() });
    assert.equal((await f.manager.execute('alpha', remove)).state, 'confirmed');
    assert.deepEqual(f.calls(), { adds: 1, removes: 1, creates: 0 });
});
test('revoked admin, stale snapshot and unrelated aliases cannot authorize writes', async (t) => {
    const f = await fixture(t);
    const p = await f.payload('remove', { memberId: other });
    f.chat.participants[0].isAdmin = false;
    assert.equal((await f.manager.execute('a', p)).code, 'GROUP_ADMIN_REQUIRED');
    f.chat.participants[0].isAdmin = true;
    f.chat.participants.push({ id: { _serialized: '905000000004@c.us' } });
    assert.equal((await f.manager.execute('b', p)).code, 'GROUP_CHANGED');
    f.client.getContactLidAndPhone = async () => [{ pn: '905999999999@c.us', lid }];
    assert.equal((await f.manager.snapshot(gid)).connectedAdmin, false);
    assert.equal(f.calls().removes, 0);
});
test('durable idempotency handles double clicks, restart, conflicts and actor isolation', async (t) => {
    const f = await fixture(t);
    const p = await f.payload('remove', { memberId: other });
    const results = await Promise.all([f.manager.execute('a', p), f.manager.execute('a', p)]);
    assert.ok(results.every((r) => r.state === 'confirmed'));
    assert.equal(f.calls().removes, 1);
    const restarted = createGroupManagement(f.options);
    assert.equal((await restarted.execute('a', p)).state, 'confirmed');
    assert.equal(f.calls().removes, 1);
    await assert.rejects(
        restarted.execute('a', { ...p, memberId: lid }),
        (e) => e.code === 'IDEMPOTENCY_CONFLICT'
    );
    assert.equal(
        (await restarted.status('a', p.operationId, randomUUID())).code,
        'RECEIPT_NOT_FOUND'
    );
    assert.equal((await restarted.status('b', p.operationId, p.actorId)).code, 'RECEIPT_NOT_FOUND');
});
test('creator protection also follows verified PN/LID mapping', async (t) => {
    const f = await fixture(t);
    const creatorLid = '123456789099@lid';
    f.chat.owner = { _serialized: other };
    f.chat.participants[1].id._serialized = creatorLid;
    f.client.getContactLidAndPhone = async (ids) =>
        ids[0] === self
            ? [{ pn: self, lid }]
            : ids[0] === other
              ? [{ pn: other, lid: creatorLid }]
              : [];
    const p = await f.payload('remove', { memberId: creatorLid });
    assert.equal((await f.manager.execute('a', p)).code, 'PROTECTED_MEMBER');
    assert.equal(f.calls().removes, 0);
});
test('privacy rejection never sends an invite; remove 200 alone is not success', async (t) => {
    const f = await fixture(t);
    f.chat.addParticipants = async (_ids, options) => {
        assert.equal(options.autoSendInviteV4, false);
        return { x: { code: 403 } };
    };
    assert.equal(
        (await f.manager.execute('a', await f.payload('add', { phone: '905000000003' }))).state,
        'rejected'
    );
    f.chat.removeParticipants = async () => ({ status: 200 });
    const p = await f.payload('remove', { memberId: other, actorId: randomUUID() });
    assert.equal((await f.manager.execute('a', p)).state, 'unknown');
    f.chat.participants = f.chat.participants.filter((p) => p.id._serialized !== other);
    assert.equal(
        (await createGroupManagement(f.options).status('a', p.operationId, p.actorId)).state,
        'confirmed'
    );
});
test('unknown create never recreates, partial membership is explicit and inputs are bounded', async (t) => {
    const f = await fixture(t);
    const p = {
        operationId: randomUUID(),
        actorId: f.actorId,
        action: 'create',
        title: 'QA',
        phones: ['905000000003'],
    };
    const r = await f.manager.execute('a', p);
    assert.equal(r.state, 'confirmed');
    assert.equal(r.code, 'PARTIAL_MEMBERSHIP');
    assert.equal(r.participants[0].added, false);
    f.client.createGroup = async () => {
        throw new Error('network');
    };
    const unknown = { ...p, actorId: randomUUID(), operationId: randomUUID() };
    assert.equal((await f.manager.execute('a', unknown)).state, 'unknown');
    assert.equal((await createGroupManagement(f.options).execute('a', unknown)).state, 'unknown');
    for (const invalid of [
        { ...p, phones: Array(11).fill('905000000003') },
        { ...p, phones: ['905000000003', '+905000000003'] },
        { ...p, title: '' },
        { ...p, actorId: 'bad' },
    ])
        await assert.rejects(f.manager.execute('c', invalid));
});
test('bounded HTTP wait allows late receipt completion without resending', async (t) => {
    const f = await fixture(t, { timeoutMs: 5 });
    let release;
    const blocked = new Promise((r) => {
        release = r;
    });
    f.chat.removeParticipants = async () => {
        await blocked;
        f.chat.participants = [f.chat.participants[0]];
    };
    const p = await f.payload('remove', { memberId: other });
    assert.equal((await f.manager.execute('a', p)).state, 'pending');
    release();
    // Allow filesystem receipt persistence on loaded runners. The HTTP wait
    // above remains 5 ms; this deadline only observes its later completion.
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
        const s = await f.manager.status('a', p.operationId, p.actorId);
        if (s.state === 'confirmed') return;
        await new Promise((r) => setTimeout(r, 20));
    }
    assert.fail(
        'late completion not persisted: ' +
            JSON.stringify(await f.manager.status('a', p.operationId, p.actorId))
    );
});

test('Windows receipt replacement retries file contention without repeating the group action', async (t) => {
    const f = await fixture(t, { timeoutMs: 1000 });
    const source = await fs.readFile(path.join(__dirname, '../src/groupManagement.js'), 'utf8');
    let blockedRenames = 0;
    const fixtureFs = Object.create(fs);
    fixtureFs.rename = async (...args) => {
        if (blockedRenames < 2) {
            blockedRenames++;
            throw Object.assign(new Error('Synthetic reader contention'), { code: 'EPERM' });
        }
        return fs.rename(...args);
    };
    const context = {
        module: { exports: {} },
        process: { platform: 'win32' },
        setTimeout,
        clearTimeout,
        require(name) {
            return name === 'fs/promises' ? fixtureFs : require(name);
        },
    };
    vm.runInNewContext(source, context);
    const manager = context.module.exports.createGroupManagement(f.options);
    const payload = await f.payload('remove', { memberId: other });
    const result = await manager.execute('a', payload);
    assert.equal(result.state, 'confirmed');
    assert.equal(blockedRenames, 2);
    assert.equal(f.calls().removes, 1);
    await manager.execute('a', payload);
    assert.equal(
        f.calls().removes,
        1,
        'Receipt retries and repeated requests cannot resend removal'
    );
});
