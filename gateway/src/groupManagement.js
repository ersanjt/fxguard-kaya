'use strict';
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const uuid = (s) =>
    typeof s === 'string' &&
    /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(s);
const groupId = (s) => typeof s === 'string' && /^\d{5,22}(?:-\d{5,22})?@g\.us$/.test(s);
const memberId = (s) => typeof s === 'string' && /^\d{5,22}@(c\.us|s\.whatsapp\.net|lid)$/.test(s);
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
function phone(value) {
    if (typeof value !== 'string') return null;
    const text = value
        .trim()
        .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0))
        .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660));
    if (!/^[+\d\s().-]+$/.test(text)) return null;
    const digits = text
        .replace(/[\s().-]/g, '')
        .replace(/^\+/, '')
        .replace(/^00/, '');
    return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}
function serial(value) {
    return typeof value === 'string' ? value : value?._serialized || value?.id?._serialized || '';
}
function failure(code) {
    const e = new Error(code);
    e.code = code;
    return e;
}
function createGroupManagement({
    getClient,
    isReady,
    receiptDir,
    getContactName = () => '',
    beginOperation = () => {},
    endOperation = () => {},
    timeoutMs = 12000,
    now = Date.now,
}) {
    const active = new Map(),
        busy = new Set(),
        last = new Map(),
        starting = new Map();
    const location = (scope, id) => path.join(receiptDir, hash(scope).slice(0, 24), id + '.json');
    async function persist(scope, row, exclusive = false) {
        const file = location(scope, row.operationId);
        await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
        const temp = exclusive ? file : file + '.tmp';
        const handle = await fs.open(temp, exclusive ? 'wx' : 'w', 0o600);
        try {
            await handle.writeFile(JSON.stringify(row));
            await handle.sync();
        } finally {
            await handle.close();
        }
        if (!exclusive) {
            for (let attempt = 0; ; attempt++) {
                try {
                    await fs.rename(temp, file);
                    break;
                } catch (error) {
                    // Windows readers can briefly hold the destination open.
                    // Retry only the atomic receipt replacement, never the WhatsApp action.
                    if (process.platform !== 'win32' || error.code !== 'EPERM' || attempt >= 4)
                        throw error;
                    await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
                }
            }
        }
        if (process.platform !== 'win32') {
            const dir = await fs.open(path.dirname(file), 'r');
            try {
                await dir.sync();
            } finally {
                await dir.close();
            }
        }
    }
    async function read(scope, id) {
        try {
            return JSON.parse(await fs.readFile(location(scope, id), 'utf8'));
        } catch (e) {
            if (e.code === 'ENOENT') return null;
            throw e;
        }
    }
    async function aliases(client, id) {
        const result = new Set([id]);
        if (/@s\.whatsapp\.net$/.test(id)) result.add(id.replace(/@s\.whatsapp\.net$/, '@c.us'));
        if (typeof client.getContactLidAndPhone === 'function') {
            const pairs = await client.getContactLidAndPhone([id]);
            for (const pair of pairs || []) {
                if (
                    ![
                        pair.lid,
                        pair.pn,
                        String(pair.pn || '').replace(/@s\.whatsapp\.net$/, '@c.us'),
                    ].some((v) => result.has(v))
                )
                    continue;
                for (const value of [pair.lid, pair.pn])
                    if (memberId(value)) {
                        result.add(value);
                        if (/@s\.whatsapp\.net$/.test(value))
                            result.add(value.replace(/@s\.whatsapp\.net$/, '@c.us'));
                    }
            }
        }
        return result;
    }
    async function snapshot(id) {
        if (!groupId(id)) throw failure('INVALID_GROUP');
        if (!isReady()) throw failure('WHATSAPP_NOT_READY');
        const client = getClient();
        const chat = await client.getChatById(id);
        if (
            !chat?.isGroup ||
            serial(chat.id) !== id ||
            !Array.isArray(chat.participants) ||
            chat.participants.length > 2048
        )
            throw failure('GROUP_NOT_FOUND');
        const self = serial(client.info?.wid);
        if (!memberId(self)) throw failure('IDENTITY_UNAVAILABLE');
        const own = await aliases(client, self);
        const owner = serial(chat.owner);
        const owners = memberId(owner) ? await aliases(client, owner) : new Set();
        const members = chat.participants
            .map((p) => ({
                id: serial(p.id),
                admin: p.isAdmin === true || p.isSuperAdmin === true,
                owner: p.isSuperAdmin === true || owners.has(serial(p.id)),
                self: own.has(serial(p.id)),
                name: String(getContactName(serial(p.id)) || '').slice(0, 100),
            }))
            .filter((p) => memberId(p.id));
        const connectedAdmin = members.some((p) => p.self && p.admin);
        const version = hash(
            JSON.stringify([
                id,
                owner,
                connectedAdmin,
                members
                    .map((p) => [p.id, p.admin, p.owner])
                    .sort((a, b) => a[0].localeCompare(b[0])),
            ])
        );
        return {
            chat,
            own,
            groupId: id,
            groupName: String(chat.name || '').slice(0, 100),
            connectedAdmin,
            version,
            members,
        };
    }
    function publicResult(row) {
        return {
            operationId: row.operationId,
            actorId: row.actorId,
            action: row.action,
            state: row.state,
            code: row.code || null,
            groupId: row.groupId || null,
            groupName: row.groupName || null,
            participants: row.results || [],
        };
    }
    async function resolvePhone(client, digits) {
        const id = serial(await client.getNumberId(digits));
        if (!memberId(id)) throw failure('NUMBER_NOT_REGISTERED');
        return { phone: digits, id, aliases: await aliases(client, id) };
    }
    async function perform(scope, payload, row) {
        const lock = scope + ':' + (payload.groupId || 'create:' + payload.actorId);
        if (busy.has(lock)) {
            row.state = 'rejected';
            row.code = 'GROUP_BUSY';
            await persist(scope, row);
            return;
        }
        busy.add(lock);
        beginOperation();
        let dispatched = false;
        try {
            if (!isReady()) throw failure('WHATSAPP_NOT_READY');
            const client = getClient();
            if (payload.action === 'create') {
                const selfId = serial(client.info?.wid);
                if (!memberId(selfId)) throw failure('IDENTITY_UNAVAILABLE');
                const self = await aliases(client, selfId);
                const targets = [];
                for (const p of payload.phones) {
                    const target = await resolvePhone(client, phone(p));
                    if ([...target.aliases].some((id) => self.has(id)))
                        throw failure('SELF_NOT_ALLOWED');
                    if (targets.some((t) => [...t.aliases].some((id) => target.aliases.has(id))))
                        throw failure('DUPLICATE_MEMBER');
                    targets.push(target);
                }
                row.createTargets = targets.map((t) => ({
                    phone: t.phone,
                    aliases: [...t.aliases],
                }));
                await persist(scope, row);
                dispatched = true;
                const created = await client.createGroup(
                    payload.title.trim(),
                    targets.map((t) => t.id),
                    { autoSendInviteV4: false }
                );
                const id = serial(created?.gid);
                if (!groupId(id)) throw failure('CREATE_NOT_CONFIRMED');
                row.groupId = id;
                row.groupName = payload.title;
                await persist(scope, row);
                const state = await snapshot(id);
                if (!state.connectedAdmin) throw failure('CREATE_NOT_CONFIRMED');
                row.results = targets.map((t) => ({
                    phone: t.phone,
                    added: state.members.some((p) => t.aliases.has(p.id)),
                }));
                row.code = row.results.some((p) => !p.added) ? 'PARTIAL_MEMBERSHIP' : null;
                row.state = 'confirmed';
            } else {
                const state = await snapshot(payload.groupId);
                if (!state.connectedAdmin) throw failure('GROUP_ADMIN_REQUIRED');
                if (state.version !== payload.expectedVersion) throw failure('GROUP_CHANGED');
                if (payload.action === 'add') {
                    const target = await resolvePhone(client, phone(payload.phone));
                    if ([...target.aliases].some((id) => state.own.has(id)))
                        throw failure('SELF_NOT_ALLOWED');
                    if (state.members.some((p) => target.aliases.has(p.id)))
                        throw failure('ALREADY_MEMBER');
                    row.targetAliases = [...target.aliases];
                    await persist(scope, row);
                    dispatched = true;
                    const added = await state.chat.addParticipants([target.id], {
                        autoSendInviteV4: false,
                    });
                    const refreshed = await snapshot(payload.groupId);
                    if (refreshed.members.some((p) => target.aliases.has(p.id)))
                        row.state = 'confirmed';
                    else {
                        const results =
                            added && typeof added === 'object' ? Object.values(added) : [];
                        if (
                            results.length &&
                            results.every((r) =>
                                [403, 404, 408, 409, 417, 419].includes(Number(r.code))
                            )
                        ) {
                            row.state = 'rejected';
                            row.code = 'MEMBER_NOT_ADDED';
                        } else throw failure('ADD_NOT_CONFIRMED');
                    }
                } else {
                    const target = state.members.find((p) => p.id === payload.memberId);
                    if (!target) throw failure('MEMBER_NOT_FOUND');
                    if (target.self || target.owner) throw failure('PROTECTED_MEMBER');
                    row.targetAliases = [target.id];
                    await persist(scope, row);
                    dispatched = true;
                    await state.chat.removeParticipants([target.id]);
                    const refreshed = await snapshot(payload.groupId);
                    if (refreshed.members.some((p) => p.id === target.id))
                        throw failure('REMOVE_NOT_CONFIRMED');
                    row.state = 'confirmed';
                }
                row.groupName = state.groupName;
            }
        } catch (e) {
            row.state = dispatched ? 'unknown' : 'rejected';
            row.code = dispatched ? 'CHECK_RESULT' : e.code || 'ACTION_UNAVAILABLE';
        } finally {
            busy.delete(lock);
            endOperation();
        }
        await persist(scope, row);
    }
    async function status(scope, id, actorId) {
        if (!uuid(id) || !uuid(actorId)) throw failure('INVALID_OPERATION');
        const row = await read(scope, id);
        if (!row || row.actorId !== actorId)
            return { operationId: id, state: 'unknown', code: 'RECEIPT_NOT_FOUND' };
        if (
            ['pending', 'unknown'].includes(row.state) &&
            !active.has(scope + ':' + id) &&
            row.groupId &&
            (row.targetAliases?.length || row.createTargets?.length)
        ) {
            try {
                const latest = await snapshot(row.groupId);
                const present = latest.members.some((p) => row.targetAliases?.includes(p.id));
                if (row.action === 'create' && latest.connectedAdmin) {
                    row.results = row.createTargets.map((t) => ({
                        phone: t.phone,
                        added: latest.members.some((p) => t.aliases.includes(p.id)),
                    }));
                    row.state = 'confirmed';
                    row.code = row.results.some((p) => !p.added) ? 'PARTIAL_MEMBERSHIP' : null;
                    await persist(scope, row);
                }
                if ((row.action === 'add' && present) || (row.action === 'remove' && !present)) {
                    row.state = 'confirmed';
                    row.code = null;
                    await persist(scope, row);
                }
            } catch (_) {
                /* Keep uncertain receipts; status never repeats an action. */
            }
        }
        if (row.state === 'pending' && !active.has(scope + ':' + id))
            return publicResult({ ...row, state: 'unknown', code: 'CHECK_RESULT' });
        return publicResult(row);
    }
    async function executeOnce(scope, payload) {
        const allowed = [
            'operationId',
            'actorId',
            'action',
            'groupId',
            'expectedVersion',
            'title',
            'phones',
            'phone',
            'memberId',
        ];
        if (
            !payload ||
            Object.keys(payload).some((k) => !allowed.includes(k)) ||
            !uuid(payload.operationId) ||
            !uuid(payload.actorId) ||
            !['create', 'add', 'remove'].includes(payload.action)
        )
            throw failure('INVALID_OPERATION');
        if (payload.action === 'create') {
            if (
                typeof payload.title !== 'string' ||
                !payload.title.trim() ||
                payload.title.trim().length > 100 ||
                !Array.isArray(payload.phones) ||
                payload.phones.length < 1 ||
                payload.phones.length > 10 ||
                payload.phones.some((p) => !phone(p)) ||
                new Set(payload.phones.map(phone)).size !== payload.phones.length
            )
                throw failure('INVALID_PAYLOAD');
        } else if (
            !groupId(payload.groupId) ||
            !/^[a-f\d]{64}$/.test(payload.expectedVersion || '') ||
            (payload.action === 'add' ? !phone(payload.phone) : !memberId(payload.memberId))
        )
            throw failure('INVALID_PAYLOAD');
        const fingerprint = hash(JSON.stringify(payload));
        const previous = await read(scope, payload.operationId);
        if (previous) {
            if (previous.fingerprint !== fingerprint || previous.actorId !== payload.actorId)
                throw failure('IDEMPOTENCY_CONFLICT');
            return status(scope, payload.operationId, payload.actorId);
        }
        const key = scope + ':' + payload.operationId;
        const actorKey = scope + ':' + payload.actorId;
        if (last.has(actorKey) && now() - last.get(actorKey) < 2000) throw failure('RATE_LIMITED');
        if (active.size >= 3) throw failure('GROUP_BUSY');
        last.set(actorKey, now());
        if (last.size > 1000) last.delete(last.keys().next().value);
        const row = {
            operationId: payload.operationId,
            actorId: payload.actorId,
            action: payload.action,
            groupId: payload.groupId || null,
            fingerprint,
            state: 'pending',
            createdAt: now(),
        };
        try {
            await persist(scope, row, true);
        } catch (e) {
            if (e.code === 'EEXIST') return executeOnce(scope, payload);
            throw e;
        }
        const job = perform(scope, payload, row)
            .catch(() => {})
            .finally(() => active.delete(key));
        active.set(key, job);
        let timer;
        try {
            await Promise.race([
                job,
                new Promise((resolve) => {
                    timer = setTimeout(resolve, timeoutMs);
                }),
            ]);
        } finally {
            clearTimeout(timer);
        }
        return status(scope, payload.operationId, payload.actorId);
    }
    async function execute(scope, payload) {
        if (!uuid(payload?.operationId)) throw failure('INVALID_OPERATION');
        const key = scope + ':' + payload.operationId;
        const current = (starting.get(key) || Promise.resolve())
            .catch(() => {})
            .then(() => executeOnce(scope, payload));
        starting.set(key, current);
        try {
            return await current;
        } finally {
            if (starting.get(key) === current) starting.delete(key);
        }
    }
    return { execute, status, snapshot };
}
function registerGroupManagement(app, options) {
    const manager = createGroupManagement(options);
    const scope = (req) => require('./tenantBind').claimedFromHeaders(req.headers) || 'platform';
    app.get('/api/group-management/groups/:id', async (req, res) => {
        try {
            const { chat: _chat, own: _own, ...result } = await manager.snapshot(req.params.id);
            res.set('Cache-Control', 'no-store').json(result);
        } catch (e) {
            res.status(409).json({ code: e.code || 'GROUP_UNAVAILABLE' });
        }
    });
    app.post('/api/group-management/operations', async (req, res) => {
        try {
            res.json(await manager.execute(scope(req), req.body));
        } catch (e) {
            res.status(e.code === 'RATE_LIMITED' ? 429 : 409).json({
                code: e.code || 'ACTION_UNAVAILABLE',
            });
        }
    });
    app.get('/api/group-management/operations/:id', async (req, res) => {
        try {
            res.set('Cache-Control', 'no-store').json(
                await manager.status(scope(req), req.params.id, req.query.actorId)
            );
        } catch (e) {
            res.status(400).json({ code: e.code || 'INVALID_OPERATION' });
        }
    });
    return manager;
}
module.exports = { createGroupManagement, registerGroupManagement, phone, groupId, memberId };
