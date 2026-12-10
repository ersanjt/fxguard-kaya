'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cachedPhoneIdentity, phoneDigits } = require('../src/phoneIdentity');

test('international phone formats and Persian/Arabic digits normalize without changing country codes', () => {
    for (const value of ['+90 (555) 000-11-11', '00905550001111', '۹۰۵۵۵۰۰۰۱۱۱۱', '٩٠٥٥٥٠٠٠١١١١']) {
        assert.equal(phoneDigits(value), '905550001111');
    }
    for (const value of ['Ersan', '111111111111111@lid', '%', '123', '00000', '90<script>501'])
        assert.equal(phoneDigits(value), '');
});

test('lookup uses only a verified cached phone and never a group/name/requested hint', () => {
    const rows = [
        { id: '111111111111111@lid', phone: '905550001111' },
        { id: '222222222222222@lid', phone: '989120000000', name: '905550001111' },
        { id: '300000000000000@lid', requested: '905550001111' },
        { id: '900000000000000@g.us', phone: '905550001111', isGroup: true },
        { id: 'https://example.invalid', phone: '905550001111' },
        { id: '989999999999@c.us', phone: '905550001111' },
    ];
    assert.deepEqual(cachedPhoneIdentity(rows, '+90 555 000 1111'), {
        phone: '905550001111',
        chatIds: ['111111111111111@lid'],
    });
    assert.deepEqual(cachedPhoneIdentity(rows, '15550000000').chatIds, []);
    assert.deepEqual(
        rows[0],
        { id: '111111111111111@lid', phone: '905550001111' },
        'Lookup must not rewrite identities'
    );
});
