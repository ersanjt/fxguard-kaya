/**
 * Kaya CRM — migration standby rejects writes and preserves its database byte for byte
 * @file    backend/tests/passive-start.test.js
 * @layer   backend
 * @owner   Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see     docs/CODEBASE-MAP.md
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const sqlite3 = require('sqlite3');

(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaya-passive-test-'));
    const file = path.join(dir, 'standby.sqlite');
    const db = new sqlite3.Database(file);
    await new Promise((resolve, reject) => db.exec('CREATE TABLE sentinel (value TEXT); INSERT INTO sentinel VALUES ("preserved");', err => err ? reject(err) : resolve()));
    await new Promise((resolve, reject) => db.close(err => err ? reject(err) : resolve()));
    const hash = () => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const before = hash();
    const child = spawnSync(process.execPath, ['-e', `
        process.env.NODE_ENV='production'; process.env.USE_SQLITE='true';
        process.env.KAYA_PASSIVE_START='1'; process.env.SKIP_REDIS='1'; process.env.PORT='0';
        process.env.JWT_SECRET='standby-test-jwt-secret-32-chars';
        process.env.ENCRYPT_SECRET='standby-test-encrypt-secret-32-chars';
        process.env.WEBHOOK_SECRET='standby-test-webhook-secret';
        process.env.MAIN_ADMIN_EMAIL='standby@example.test'; process.env.MAIN_ADMIN_PASSWORD='StandbyTest!12345';
        require('./config/database').production.storage=process.argv[1];
        const assert=require('node:assert/strict');
        const srv=require('./server');
        srv.ready.then(async () => {
            const req=require('supertest')(srv.app);
            assert.equal((await req.get('/api/ping')).status,200);
            for(const route of ['/api/auth/login','/api/webhook/incoming-message','/api/transactions']) {
                const response=await req.post(route).send({});
                assert.equal(response.status,503);
                assert.equal(response.headers['retry-after'],'30');
            }
            await assert.rejects(require('./models').sequelize.query('CREATE TABLE forbidden (id INTEGER)'), /readonly/i);
            process.exit(0);
        }).catch(e=>{console.error(e);process.exit(1)});
    `, file], { cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 20000 });
    try {
        assert.equal(child.status, 0, child.stdout + child.stderr);
        assert.equal(hash(), before, 'standby startup must not change the snapshot');
        assert(!fs.existsSync(file + '-wal'), 'standby must not create a WAL');
        console.log('Passive startup: API writes blocked; SQLite is read only; snapshot bytes unchanged');
    } finally {
        fs.rmSync(file);
        fs.rmdirSync(dir);
    }
})().catch(err => { console.error(err); process.exitCode = 1; });
