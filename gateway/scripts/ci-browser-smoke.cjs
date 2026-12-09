/**
 * Kaya CRM — isolated browser dependency compatibility check
 * @file gateway/scripts/ci-browser-smoke.cjs
 * @layer gateway
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const puppeteer = require('puppeteer');
const { Client, LocalAuth } = require('whatsapp-web.js');

async function main() {
    // Constructing the client checks CommonJS/ESM compatibility. Never initialize
    // a WhatsApp connection or use real sessions/accounts in this test.
    const client = new Client({
        authStrategy: new LocalAuth({ dataPath: path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'ci-whatsapp-unused-session') }),
        puppeteer: { headless: true },
    });
    assert.equal(client.options.puppeteer.headless, true);
    assert.equal(typeof puppeteer.connect, 'function');
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    try {
        const page = await browser.newPage();
        await page.evaluateOnNewDocument(() => { window.ciInjected = true; });
        await page.exposeFunction('ciPing', () => 'pong');
        await page.goto('data:text/html,<title>Gateway dependency check</title><h1>Ready</h1>');
        assert.equal(await page.title(), 'Gateway dependency check');
        assert.equal(await page.evaluate(() => document.querySelector('h1').textContent), 'Ready');
        assert.equal(await page.evaluate(() => window.ciInjected), true);
        assert.equal(await page.evaluate(() => window.ciPing()), 'pong');
        console.log('Browser launch, page evaluation, bindings and client construction passed.');
    } finally {
        await browser.close();
    }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
