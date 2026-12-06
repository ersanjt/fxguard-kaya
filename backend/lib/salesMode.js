/**
 * FXGuard — quote-only sales without initiating new online payments
 * @file backend/lib/salesMode.js
 * @layer backend
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';

function quoteOnly(env = process.env) {
    return String(env.SALES_MODE || '').trim().toLowerCase() === 'quote';
}

function quoteConfig() {
    return {
        enabled: false,
        mode: 'quote',
        quoteUrl: 'https://fxguard.io/contact?purpose=quote',
        demoUrl: 'https://fxguard.io/contact?purpose=demo',
        checkoutUrl: null,
        crypto: { enabled: false, wallets: [], autoActivate: false },
        gateways: { iyzico: { enabled: false }, paddle: { enabled: false } },
    };
}

module.exports = { quoteOnly, quoteConfig };
