'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { publishOffsite } = require('../lib/offsiteBackup');

const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaya-src-'));
const destDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaya-offsite-'));
const file = path.join(sourceDir, 'db_test.sqlite');
fs.writeFileSync(file, 'kaya-backup-bytes');

const skipped = publishOffsite([file], {});
assert.strictEqual(skipped.skipped, true, 'missing destination must skip');

const published = publishOffsite([file], { BACKUP_OFFSITE_DIR: destDir });
assert.strictEqual(published.ok, true, published.error || 'copy failed');
const copied = path.join(destDir, 'db_test.sqlite');
assert.strictEqual(fs.readFileSync(copied, 'utf8'), 'kaya-backup-bytes');
assert.notStrictEqual(path.resolve(copied), path.resolve(file));

const same = publishOffsite([file], { BACKUP_OFFSITE_DIR: sourceDir });
assert.strictEqual(same.ok, false);

fs.rmSync(sourceDir, { recursive: true, force: true });
fs.rmSync(destDir, { recursive: true, force: true });
console.log('offsite backup tests passed');
