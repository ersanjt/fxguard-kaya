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
    const salesLinks = ['demo', 'quote'].map((purpose) => ({ purpose, getAttribute() { return this.purpose; }, setAttribute(k, v) { this[k] = v; } }));
    app.document.querySelectorAll = (selector) => selector === '[data-su-sales-purpose]' ? salesLinks : [];
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/signup.js'), 'utf8'), app.context);
    assert.equal(app.document.documentElement.lang, expected);
    assert.equal(app.document.documentElement.dir, expected === 'fa' ? 'rtl' : 'ltr');
    assert.equal(app.values.get('crm_lang'), expected);
    salesLinks.forEach((link) => {
        const url = new URL(link.href);
        assert.equal(url.origin, 'https://fxguard.io');
        assert.equal(url.searchParams.get('purpose'), link.purpose);
        assert.equal(url.searchParams.get('lang'), expected);
    });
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

function contactEnvironment(language, purpose, response) {
    const state = environment('https://fxguard.io', language, '?purpose=' + purpose + '&lang=' + language);
    const fields = {
        '#purpose': { value: '', options: [{ value: purpose }], addEventListener() {} },
        '#name': { value: 'FXGuard QA' }, '#email': { value: 'qa@example.test' },
        '#message': { value: 'متن کامل درخواست دمو' }, '#phone': { value: '' },
        'input[name="_next"]': { value: '' },
        'button[type="submit"]': { disabled: false },
        '.form-error': { style: {}, classList: { toggle() {} }, textContent: '' },
    };
    const listeners = {};
    const form = {
        querySelector(selector) { return fields[selector] || null; },
        getAttribute(key) { return key === 'action' ? 'https://formspree.io/f/YOUR_FORM_ID' : null; },
        addEventListener(event, handler) { listeners[event] = handler; },
    };
    const calls = [], opened = [];
    state.context.CONTACT_API_URL = 'https://app.fxguard.io';
    state.document.getElementById = (id) => id === 'contactForm' ? form : null;
    state.context.window.open = (...args) => opened.push(args);
    state.context.fetch = async (url, options) => { calls.push({ url, payload: JSON.parse(options.body) }); return response(); };
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../fxguard-io-landing/js/gtm-i18n.js'), 'utf8'), state.context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../fxguard-io-landing/js/landing.js'), 'utf8'), state.context);
    return { ...state, fields, calls, opened, submit() { listeners.submit({ preventDefault() {} }); } };
}

async function contactSubmissions() {
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    for (const language of ['fa', 'en', 'tr', 'ar', 'ru']) {
        for (const purpose of ['demo', 'quote']) {
            let release;
            const pending = new Promise((resolve) => { release = resolve; });
            const state = contactEnvironment(language, purpose, () => pending);
            const fullMessage = 'x'.repeat(4980);
            state.fields['#message'].value = fullMessage;
            state.submit(); state.submit();
            assert.equal(state.calls.length, 1, 'Repeated submits must not duplicate an in-flight request');
            assert.equal(state.calls[0].payload.message, fullMessage, 'Accepted text must never be silently truncated');
            assert.equal(state.calls[0].payload.purpose, purpose);
            assert.equal(state.calls[0].payload.lang, language);
            assert.equal(state.context.location.href, undefined, 'Do not acknowledge before persistence');
            release({ ok: true, json: async () => ({ ok: true }) });
            await flush();
            const next = new URL(state.context.location.href);
            assert.equal(next.pathname, '/thanks');
            assert.equal(next.searchParams.get('purpose'), purpose);
            assert.equal(next.searchParams.get('lang'), language);
            assert.equal(state.opened.length, 0);
            const copy = state.context.window.FXG_PAGE_I18N[language];
            assert.match(copy.form_purpose_trial, /14|۱۴/);
            assert.ok(!/checkout|خرید مستقیم/i.test(copy.contact_sub));
        }
    }
    for (const response of [() => Promise.reject(new Error('Network unavailable')), () => ({ ok: false, json: async () => ({ error: 'Unavailable' }) })]) {
        const state = contactEnvironment('fa', 'quote', response);
        const original = state.fields['#message'].value;
        state.submit(); await flush();
        assert.equal(state.context.location.href, undefined);
        assert.equal(state.fields['#message'].value, original);
        assert.equal(state.fields['button[type="submit"]'].disabled, false);
        assert.ok(state.fields['.form-error'].textContent);
        assert.equal(state.opened.length, 0, 'Failure must keep the user and their text on the form');
        state.submit(); await flush(); assert.equal(state.calls.length, 2, 'Retry remains available');
    }
    const tooLong = contactEnvironment('en', 'demo', () => { throw new Error('Must not send'); });
    tooLong.fields['#message'].value = 'x'.repeat(5001);
    tooLong.submit(); await flush();
    assert.equal(tooLong.calls.length, 0);
    assert.equal(tooLong.fields['#message'].value.length, 5001);
    assert.ok(tooLong.fields['.form-error'].textContent);
    console.log('Demo/quote submissions: five languages, full text, duplicate-submit guard, truthful acknowledgement, network/storage failure and retry passed');
}
contactSubmissions().catch((err) => { console.error(err); process.exitCode = 1; });
