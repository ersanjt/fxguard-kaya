/**
 * Kaya CRM — crash-safe inbound WhatsApp journal and ordered retry worker
 * @file    gateway/src/durableInbox.js
 * @layer   gateway
 * @owner   Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see     docs/CODEBASE-MAP.md
 */
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

async function syncDirectory(directory) {
    let handle;
    try {
        handle = await fs.open(directory, 'r');
        await handle.sync();
    } catch (err) {
        if (process.platform !== 'win32') throw err;
    } finally {
        if (handle) await handle.close();
    }
}

class DurableInbox {
    constructor({ directory, deliver, retryMs = 2000, onError = () => {} }) {
        this.directory = path.resolve(directory);
        this.pending = path.join(this.directory, 'pending');
        this.done = path.join(this.directory, 'done');
        this.pauseFile = path.join(this.directory, 'PAUSED');
        this.deliver = deliver;
        this.retryMs = retryMs;
        this.onError = onError;
        this.running = null;
        this.timer = null;
        this.stopped = false;
        this.ready = null;
    }

    init() {
        if (!this.ready) {
            this.ready = (async () => {
                await fs.mkdir(this.pending, { recursive: true, mode: 0o700 });
                await fs.mkdir(this.done, { recursive: true, mode: 0o700 });
                await fs.chmod(this.directory, 0o700);
                await syncDirectory(this.directory);
            })();
        }
        return this.ready;
    }

    async exists(file) {
        try {
            await fs.access(file);
            return true;
        } catch (err) {
            if (err.code === 'ENOENT') return false;
            throw err;
        }
    }

    async enqueue(payload) {
        await this.init();
        const serialized = JSON.stringify(payload);
        const identity = payload.id ? String(payload.id) : serialized;
        const key = crypto.createHash('sha256').update(identity).digest('hex') + '.json';
        const pendingFile = path.join(this.pending, key);
        if (await this.exists(path.join(this.done, key))) return;
        const temp = path.join(this.pending, '.' + crypto.randomUUID() + '.tmp');
        let handle;
        try {
            handle = await fs.open(temp, 'wx', 0o600);
            await handle.writeFile(JSON.stringify({ receivedAt: Date.now(), payload }));
            await handle.sync();
            await handle.close();
            handle = null;
            // link is an atomic no-replace publish; concurrent duplicate events cannot overwrite it.
            try {
                await fs.link(temp, pendingFile);
            } catch (err) {
                if (err.code !== 'EEXIST') throw err;
            }
            await syncDirectory(this.pending);
        } finally {
            if (handle) await handle.close();
            await fs.unlink(temp).catch((err) => {
                if (err.code !== 'ENOENT') throw err;
            });
        }
        this.kick();
    }

    kick() {
        if (!this.stopped) this.flush().catch(this.onError);
    }

    flush() {
        if (this.running) return this.running;
        this.running = this.flushOnce().finally(() => {
            this.running = null;
        });
        return this.running;
    }

    async flushOnce() {
        await this.init();
        if (this.stopped || (await this.exists(this.pauseFile))) return;
        const files = (await fs.readdir(this.pending)).filter((name) =>
            /^[a-f0-9]{64}\.json$/.test(name)
        );
        const entries = [];
        for (const name of files) {
            const entry = JSON.parse(await fs.readFile(path.join(this.pending, name), 'utf8'));
            if (!entry.payload || typeof entry.receivedAt !== 'number')
                throw new Error('Invalid durable inbox entry');
            entries.push({ name, receivedAt: entry.receivedAt });
        }
        entries.sort((a, b) => a.receivedAt - b.receivedAt || a.name.localeCompare(b.name));
        for (const entry of entries) {
            if (this.stopped || (await this.exists(this.pauseFile))) break;
            const source = path.join(this.pending, entry.name);
            const receipt = path.join(this.done, entry.name);
            if (!(await this.exists(receipt))) {
                const record = JSON.parse(await fs.readFile(source, 'utf8'));
                // deliver must reject unless the authoritative database confirmed persistence.
                await this.deliver(record.payload);
                await fs.rename(source, receipt);
                await syncDirectory(this.done);
                await syncDirectory(this.pending);
                // Keep durable dedupe receipts without retaining a second copy of every attachment.
                const temporary = path.join(this.done, '.' + crypto.randomUUID() + '.tmp');
                let handle;
                try {
                    handle = await fs.open(temporary, 'wx', 0o600);
                    await handle.writeFile(
                        JSON.stringify({ receivedAt: entry.receivedAt, acknowledgedAt: Date.now() })
                    );
                    await handle.sync();
                    await handle.close();
                    handle = null;
                    await fs.rename(temporary, receipt);
                    await syncDirectory(this.done);
                } finally {
                    if (handle) await handle.close();
                    await fs.unlink(temporary).catch((error) => {
                        if (error.code !== 'ENOENT') throw error;
                    });
                }
            } else {
                await fs.unlink(source);
                await syncDirectory(this.pending);
            }
        }
    }

    async status() {
        await this.init();
        const [pending, done, paused] = await Promise.all([
            fs.readdir(this.pending),
            fs.readdir(this.done),
            this.exists(this.pauseFile),
        ]);
        return {
            pending: pending.filter((n) => n.endsWith('.json')).length,
            acknowledged: done.filter((n) => n.endsWith('.json')).length,
            paused,
            processing: !!this.running,
        };
    }

    async start() {
        await this.init();
        this.stopped = false;
        if (!this.timer) {
            this.timer = setInterval(() => this.kick(), this.retryMs);
            this.timer.unref();
        }
        this.kick();
    }

    async stop() {
        this.stopped = true;
        clearInterval(this.timer);
        this.timer = null;
        if (this.running) await this.running.catch(() => {});
    }
}

module.exports = { DurableInbox, syncDirectory };
