'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../seed-admin.js'), 'utf8');

async function exercise(password, exists) {
    const state = { connected: false, created: [], exits: [] };
    const existing = { email: 'fixture@example.invalid', save() { throw new Error('Existing account must not be changed'); } };
    const sequelize = {
        async authenticate() { state.connected = true; }, async close() {},
        where() {}, fn() {}, col() {},
    };
    const models = { sequelize, User: {
        async findOne() { return exists ? existing : null; },
        async create(value) { state.created.push(value); },
    } };
    const context = {
        process: { env: password ? { ADMIN_PASSWORD: password } : {}, exit(code) { state.exits.push(code); } },
        console: { log() {}, error() {} },
        require(name) {
            if (name === 'dotenv') return { config() {} };
            if (name === './models') return models;
            if (name === './lib/permissions') return { MAIN_ADMIN_EMAILS: { includes: () => true } };
            if (name === './services/defaultDepartments') return { ensureDefaultDepartments: async () => {} };
            throw new Error('Unexpected dependency: ' + name);
        },
    };
    await vm.runInNewContext(source, context);
    return state;
}

(async () => {
    await assert.rejects(exercise('', false), /ADMIN_PASSWORD/);
    await assert.rejects(exercise('too-short', false), /ADMIN_PASSWORD/);
    const password = 'fixture-only-' + 'x'.repeat(24);
    const preserved = await exercise(password, true);
    assert.equal(preserved.created.length, 0);
    assert.deepEqual(preserved.exits, [0]);
    const created = await exercise(password, false);
    assert.equal(created.created.length, 2);
    assert.equal(created.created.every((account) => account.password === password), true);
    assert.deepEqual(created.exits, [0]);
    console.log('Seed requires an explicit password and preserves existing accounts.');
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
