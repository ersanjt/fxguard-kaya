'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const base = path.join(__dirname, '../public');
const source = fs.readFileSync(path.join(base, 'js/dashboard/src/chunk-06.js'), 'utf8');
function fn(name) {
    const start = source.search(new RegExp('        (?:async )?function ' + name + '\\('));
    assert(start >= 0);
    return source.slice(start, source.indexOf('\n        }', start) + 10);
}
function classes() {
    const values = new Set();
    return { add: (...v) => v.forEach(x => values.add(x)), remove: (...v) => v.forEach(x => values.delete(x)), contains: x => values.has(x) };
}
async function main() {
    let finish;
    const ready = new Promise(resolve => { finish = resolve; });
    const app = { classList: classes(), setAttribute() {} };
    const boot = { hidden: false };
    const nodes = { app, dashboardBoot: boot, dashboardBootText: {}, dashboardBootRetry: { hidden: true } };
    const context = vm.createContext({ document: { documentElement: { classList: classes() }, getElementById: id => nodes[id] },
        window: {}, LANG: 'fa', currentUser: null, apiFetch: async () => ({ ok: true, data: { id: 'fixture-user' } }),
        persistAuthToken() {}, setUserDisplay() {}, runAfterAuthReady: () => ready, console, setTimeout() {}, redirectToLoginPage() { throw Error('Unexpected redirect'); } });
    vm.runInContext(fn('showDashboardBootError') + fn('restoreSessionFromServer'), context);
    const restoring = context.restoreSessionFromServer();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(app.classList.contains('app-ready'), false, 'Do not expose uninitialized menus or false connection state');
    assert.equal(boot.hidden, false);
    finish(); await restoring;
    assert.equal(app.classList.contains('app-ready'), true);
    assert.equal(boot.hidden, true);
    context.apiFetch = async () => ({ ok: false, status: 503 });
    boot.hidden = false;
    await context.restoreSessionFromServer(3);
    assert.equal(nodes.dashboardBootRetry.hidden, false, 'A failed boot must offer recovery');

    const buttons = { btnManageWaGroup: {}, btnCreateWaGroup: {} };
    const groups = vm.createContext({ window: {}, document: { addEventListener() {}, querySelectorAll: () => [], getElementById: id => buttons[id] } });
    vm.runInContext(fs.readFileSync(path.join(base, 'js/modules/whatsapp-group-management.js'), 'utf8'), groups);
    let isGroup = true;
    let allowed = true;
    groups.window.KayaGroupManagement.configure({ lang: () => 'fa', isGroup: () => isGroup, user: () => ({ permissions: { add_whatsapp_group_members: allowed } }) });
    groups.window.KayaGroupManagement.refresh(); assert.equal(buttons.btnManageWaGroup.hidden, false);
    isGroup = false; groups.window.KayaGroupManagement.refresh(); assert.equal(buttons.btnManageWaGroup.hidden, true);
    isGroup = true; allowed = false; groups.window.KayaGroupManagement.refresh(); assert.equal(buttons.btnManageWaGroup.hidden, true);
    const css = fs.readFileSync(path.join(base, 'css/dashboard.css'), 'utf8');
    assert(/#btnManageWaGroup\[hidden\][^{]*\{\s*display:\s*none\s*!important/.test(css), 'Author flex styles must not override hidden controls');
    console.log('Dashboard boot: verified-session gate, initialization ordering, recovery and private/group permission transitions passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
