/**
 * FXGuard — execute public scripts to check language handoff between both hosts
 * @file backend/tests/sales-journey.test.js
 * @layer tests
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function environment(origin, language, search = '') {
    const values = new Map([['landing_lang', language], ['crm_lang', 'fa']]);
    const storage = { getItem: (k) => values.get(k) || null, setItem: (k, v) => values.set(k, v) };
    const root = { lang: 'en', dir: 'ltr', style: {}, getAttribute(k) { return this[k] || null; }, setAttribute(k, v) { this[k] = v; } };
    const links = [];
    const document = {
        documentElement: root, body: { classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } }, getAttribute() { return ''; } },
        getElementById() { return null; }, querySelector() { return null; },
        querySelectorAll(selector) { return selector === 'a[href]' ? links : []; },
        addEventListener() {},
    };
    const location = { origin, host: new URL(origin).host, pathname: '/pricing', search, hash: '', replace() {} };
    const window = { document, location, addEventListener() {}, scrollY: 0, matchMedia() { return { matches: false }; } };
    const context = vm.createContext({ window, document, location, URL, URLSearchParams, localStorage: storage, sessionStorage: storage,
        navigator: { language: 'en', languages: ['en'] }, console, requestAnimationFrame(fn) { fn(); }, setTimeout() {}, clearTimeout() {},
        fetch: async () => ({ json: async () => ({ selfServe: { enabled: true, parentHost: 'app.fxguard.io' } }) }),
    });
    return { context, document, links, values };
}

for (const language of ['fa', 'en', 'tr', 'ar', 'ru']) {
    const state = environment('https://fxguard.io', language, '?lang=' + language);
    const signup = { href: 'https://app.fxguard.io/signup?industry=health', getAttribute(k) { return this[k]; }, setAttribute(k, v) { this[k] = v; }, hasAttribute() { return false; } };
    state.links.push(signup);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../fxguard-io-landing/js/landing.js'), 'utf8'), state.context);
    const next = new URL(signup.href);
    const expected = ['fa', 'en', 'tr'].includes(language) ? language : 'en';
    assert.equal(next.searchParams.get('lang'), expected);
    assert.equal(next.searchParams.get('industry'), 'health');
    const app = environment('https://app.fxguard.io', 'fa', next.search);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/signup.js'), 'utf8'), app.context);
    assert.equal(app.document.documentElement.lang, expected);
    assert.equal(app.document.documentElement.dir, expected === 'fa' ? 'rtl' : 'ltr');
    assert.equal(app.values.get('crm_lang'), expected);
}
console.log('Storefront → signup language handoff passed in all five storefront languages');

for (const purpose of ['demo', 'quote', 'unrecognized']) {
    const state = environment('https://fxguard.io', 'en', '?purpose=' + purpose);
    const select = { value: '', options: [{ value: '' }, { value: 'demo' }, { value: 'quote' }], addEventListener() {} };
    const next = { value: '' };
    const button = { disabled: false };
    const form = {
        querySelector(selector) {
            if (selector === '#purpose') return select;
            if (selector === 'input[name="_next"]') return next;
            if (selector === 'button[type="submit"]') return button;
            if (selector === '.form-error') return {};
            return null;
        },
        addEventListener() {},
    };
    state.document.getElementById = (id) => id === 'contactForm' ? form : null;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../fxguard-io-landing/js/landing.js'), 'utf8'), state.context);
    assert.equal(select.value, purpose === 'unrecognized' ? '' : purpose);
    if (purpose !== 'unrecognized') assert.equal(new URL(next.value).searchParams.get('purpose'), purpose);
}
console.log('Demo/invoice contact intent is preserved; unsupported intents are ignored');
