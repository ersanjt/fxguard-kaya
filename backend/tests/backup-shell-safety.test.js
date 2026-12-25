'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

// Exercise the exported backup runner with local temporary data only. A path
// containing shell metacharacters must remain one literal sqlite3 argument.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'kaya-backup-safety-'));
try {
    const scripts = path.join(temp, 'backend', 'scripts');
    fs.mkdirSync(scripts, { recursive: true });
    const dbPath = path.join(temp, "database '; echo INJECTED.sqlite");
    const backupDir = path.join(temp, "backups '; echo INJECTED");
    fs.writeFileSync(dbPath, Buffer.alloc(4096, 7));
    const calls = [];
    let shellCalled = false;
    const childProcess = {
        execSync() { shellCalled = true; throw new Error('Shell execution forbidden'); },
        execFileSync(command, args) {
            calls.push({ command, args });
            assert.equal(command, 'sqlite3');
            assert.equal(args[0], dbPath);
            const match = /VACUUM INTO '((?:[^']|'')+)';$/.exec(args[1]);
            assert.ok(match, 'Destination must be SQL-quoted');
            const destination = match[1].replace(/''/g, "'");
            assert.equal(path.dirname(destination), backupDir);
            fs.copyFileSync(dbPath, destination);
        },
    };
    const moduleUnderTest = { exports: {} };
    const testRequire = (name) => {
        if (name === 'child_process') return childProcess;
        if (name === 'dotenv') return { config() {} };
        if (name === '../lib/offsiteBackup') return { publishOffsite: () => ({ skipped: true }) };
        return require(name);
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../scripts/backup-all.js'), 'utf8'), {
        __dirname: scripts, module: moduleUnderTest, require: testRequire,
        console: { log() {}, warn() {}, error() {} },
        process: { env: { SQLITE_PATH: dbPath, BACKUP_DIR: backupDir, BACKUP_SKIP_WA_SESSION: '1' } },
    });
    const result = moduleUnderTest.exports.run();
    assert.equal(result.ok, true);
    assert.equal(shellCalled, false);
    assert.equal(calls.length, 1);
    assert.equal(fs.readFileSync(result.files[0]).equals(fs.readFileSync(dbPath)), true);
    console.log('Backup shell-metacharacter regression passed.');
} finally {
    fs.rmSync(temp, { recursive: true, force: true });
}
