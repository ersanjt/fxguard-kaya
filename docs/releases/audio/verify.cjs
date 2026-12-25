'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const root = process.argv[2];
assert(root, 'Supply the public directory of the production build');
const { id } = JSON.parse(readFileSync(join(root, 'crm-build.json'), 'utf8'));
assert.equal(id, '17fa96c94aee');
const expected = {
    'js/dashboard.js': '5faccd85797442a3f07c7adb6dd23d0f8c5771525a043f0a72a6554cbdad3e09',
    'js/modules/chat-runtime.js': 'f02f3e7ec762d2b6f564eb67dfe9da0d3c81a323c7967bf09334213319b0ec65',
};
for (const [file, digest] of Object.entries(expected)) {
    assert.equal(createHash('sha256').update(readFileSync(join(root, file))).digest('hex'), digest, file);
    console.log(id, file, 'verified');
}
