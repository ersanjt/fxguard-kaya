const assert = require('assert');
const { classifyUserAgent, istanbulDayStart } = require('../lib/staffDevice');
const { formatOwnerStaffMessage } = require('../services/ownerStaffTelegram');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        passed++;
        console.log('  ✓', name);
    } catch (err) {
        failed++;
        console.error('  ✗', name, '→', err.message);
    }
}

console.log('owner staff telegram tests\n');

test('classifies phone, tablet, desktop and staff app', () => {
    assert.strictEqual(classifyUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)').key, 'mobile');
    assert.strictEqual(classifyUserAgent('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)').key, 'tablet');
    assert.strictEqual(classifyUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)').key, 'desktop');
    assert.strictEqual(classifyUserAgent('KayaStaff-Android/1.0').key, 'app');
    assert.strictEqual(classifyUserAgent('').key, 'unknown');
});

test('istanbul day start is UTC+3 midnight', () => {
    const start = istanbulDayStart(new Date('2026-11-28T11:00:00.000Z'));
    assert.strictEqual(start.toISOString(), '2026-11-27T21:00:00.000Z');
});

test('login message names the employee and device, not a secret', () => {
    const text = formatOwnerStaffMessage({
        kind: 'login',
        user: { name: 'زهرا نجفی', role: 'agent' },
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
    });
    assert(text.includes('ورود به پنل'));
    assert(text.includes('زهرا نجفی'));
    assert(text.includes('موبایل'));
    assert(!text.includes('secret'));
});

test('password message never includes the new password', () => {
    const text = formatOwnerStaffMessage({
        kind: 'password',
        user: { name: 'سونیا', role: 'agent' },
        actor: { name: 'سونیا' },
        changes: [{ key: 'password', to: 'SuperSecret123!' }],
    });
    assert(text.includes('رمز عبور'));
    assert(text.includes('رمز جدید در این پیام نیست'));
    assert(!text.includes('SuperSecret123'));
});

test('profile message reports name and photo without avatar url', () => {
    const text = formatOwnerStaffMessage({
        kind: 'profile',
        user: { name: 'فاطمه', role: 'agent' },
        actorName: 'مدیر سیستم',
        changes: [
            { key: 'name', label: 'نام', from: 'فاطمه', to: 'فاطمه نجفی' },
            { key: 'avatar', label: 'عکس', to: 'https://cdn.example/secret-photo.jpg' },
        ],
    });
    assert(text.includes('فاطمه ← فاطمه نجفی'));
    assert(text.includes('عکس پروفایل عوض شد'));
    assert(text.includes('توسط: مدیر سیستم'));
    assert(!text.includes('cdn.example'));
});

test('activity event names the action and drops secret-looking words', () => {
    const text = formatOwnerStaffMessage({
        kind: 'activity',
        title: 'پیام ارسال شد',
        user: { name: 'سونیا', role: 'agent' },
        summary: 'سلام token=abc',
    });
    assert(text.includes('پیام ارسال شد'));
    assert(text.includes('سونیا'));
    assert(!text.includes('token'));
});

test('empty profile change does not produce a message', () => {
    assert.strictEqual(formatOwnerStaffMessage({ kind: 'profile', user: { name: 'علی' }, changes: [] }), '');
});

console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
