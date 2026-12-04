/**
 * Kaya CRM — production SQLite commits must synchronize WAL before HTTP acknowledgement
 * @file    backend/tests/database-durability.test.js
 * @layer   backend
 * @owner   Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see     docs/CODEBASE-MAP.md
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaya-durability-test-'));
const database = path.join(dir, 'production-fixture.sqlite');
try {
    const result = spawnSync(process.execPath, ['-e', `
        process.env.NODE_ENV='production';process.env.USE_SQLITE='true';
        delete process.env.KAYA_PASSIVE_START;
        require('./config/database').production.storage=process.argv[1];
        const assert=require('node:assert/strict');
        const {sequelize}=require('./models');
        const logger={info(){},warn(){},error(){}};
        require('./services/core/database').connectDatabases(logger).then(async()=>{
            const [sync]=await sequelize.query('PRAGMA synchronous');
            const [journal]=await sequelize.query('PRAGMA journal_mode');
            assert.equal(sync[0].synchronous,2,'FULL synchronization is required before durable receipts can discard raw events');
            assert.equal(journal[0].journal_mode,'wal');
            await sequelize.close();
            process.exit(0);
        }).catch(e=>{console.error(e);process.exit(1)});
    `, database], { cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    console.log('Production SQLite: WAL with FULL synchronization verified on a real database file');
} finally {
    for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(database + suffix)) fs.unlinkSync(database + suffix);
    }
    fs.rmdirSync(dir);
}
