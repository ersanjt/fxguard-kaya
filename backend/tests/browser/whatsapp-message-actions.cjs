/** Browser regression: modal propagation must not swallow edit/revoke permission saves.
 * Optional local runner: install Playwright separately, expose it through NODE_PATH.
 * Uses an isolated intercepted origin and simulated API, never a live panel or WhatsApp.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/WHATSAPP-MESSAGE-ACTIONS-FA.md
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const root = path.resolve(__dirname, '../../public');
(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        for (const width of [390, 1280]) {
            const page = await browser.newPage({ viewport: { width, height: 900 } });
            await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<html dir="rtl" lang="fa"><meta charset="utf-8"><body><main id="fixture"></main></body></html>' }));
            await page.goto('https://ui.message-actions.test/');
            await page.addStyleTag({ content: fs.readFileSync(path.join(root, 'css/dashboard.css'), 'utf8') });
            await page.addScriptTag({ content: fs.readFileSync(path.join(root, 'js/modules/whatsapp-message-actions.js'), 'utf8') });
            await page.evaluate(() => {
                window.requests = [];
                // Dashboard modal panels intentionally stop bubbling before document.
                document.getElementById('fixture').addEventListener('click', event => event.stopPropagation());
                window.qaUser = { id: '11111111-1111-4111-8111-111111111111', role: 'agent', permissions: { edit_whatsapp_messages: true, revoke_whatsapp_messages: true } };
                window.qaMessage = { id: '22222222-2222-4222-8222-222222222222', userId: qaUser.id, direction: 'outgoing', status: 'sent', type: 'text', content: 'Original QA only <img src=x onerror=alert(1)>', whatsappId: 'QA_MESSAGE_123456', timestamp: new Date().toISOString(), updatedAt: new Date().toISOString(), metadata: { sendSource: 'crm_panel' } };
                const conversationId = '33333333-3333-4333-8333-333333333333';
                KayaMessageActions.configure({ lang: () => 'fa', conversation: () => conversationId,
                    api: async (url, options) => { requests.push({ url, options }); await new Promise(r => setTimeout(r, 30)); return { ok: true, data: { state: 'confirmed' } }; },
                    toast() {}, reload: async () => {}, refreshUser: async () => {} });
                document.getElementById('fixture').innerHTML = KayaMessageActions.render(qaMessage, { user: qaUser, conversationId, conversationName: 'QA test group' });
            });
            assert.equal(await page.locator('[data-wa-action="edit"]').count(), 1);
            await page.locator('[data-wa-action="revoke"]').click();
            assert.equal(await page.locator('dialog').isVisible(), true);
            assert.equal(await page.locator('dialog pre img').count(), 0, 'Message preview uses textContent');
            assert.equal(await page.evaluate(() => requests.length), 0, 'Opening confirmation never deletes');
            await page.locator('[data-wa-cancel]').click();
            assert.equal(await page.evaluate(() => requests.length), 0, 'Cancel never deletes');
            await page.locator('[data-wa-action="revoke"]').click();
            await page.screenshot({ path: path.join(require('os').tmpdir(), 'kaya-message-delete-confirm-' + width + '.png') });
            await page.locator('dialog form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
            await page.locator('dialog').waitFor({ state: 'detached' });
            const deletion = await page.evaluate(() => requests);
            assert.equal(deletion.length, 1, 'Double submission produces one request');
            assert.equal(JSON.parse(deletion[0].options.body).confirmForEveryone, true);
            await page.locator('[data-wa-action="edit"]').click();
            await page.locator('dialog textarea').fill('Corrected QA only');
            await page.locator('dialog [type="submit"]').click();
            await page.locator('dialog').waitFor({ state: 'detached' });
            assert.equal(await page.evaluate(() => JSON.parse(requests[1].options.body).content), 'Corrected QA only');
            const hidden = await page.evaluate(() => {
                const ctx = { user: { ...qaUser, permissions: {} }, conversationId: 'qa' };
                return { noGrant: KayaMessageActions.render(qaMessage, ctx), incoming: KayaMessageActions.render({ ...qaMessage, direction: 'incoming' }, { ...ctx, user: qaUser }),
                    otherAuthor: KayaMessageActions.render({ ...qaMessage, userId: 'other' }, { ...ctx, user: qaUser }),
                    managerGrants: KayaMessageActions.renderPermissions(qaUser, { role: 'manager' }) };
            });
            assert.ok(Object.values(hidden).every(html => html === ''));
            await page.evaluate(() => {
                document.getElementById('fixture').innerHTML = KayaMessageActions.renderPermissions({ ...qaUser, permissions: {} }, { role: 'owner' });
            });
            assert.equal(await page.locator('[data-wa-permission]:checked').count(), 0, 'Grants default off');
            await page.locator('[data-wa-permission="edit_whatsapp_messages"]').check();
            await page.locator('[data-wa-save-permissions]').click();
            const grant = await page.evaluate(() => requests[2]);
            assert.equal(JSON.parse(grant.options.body).edit_whatsapp_messages, true);
            assert.equal(JSON.parse(grant.options.body).revoke_whatsapp_messages, false);
            console.log(width + ': edit, explicit/cancelled delete confirmation, double-submit guard, escaped preview, hidden controls, administrator-only independent grants passed; no real requests');
            await page.close();
        }
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
