'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../public/js/dashboard/src');
const conversations = fs.readFileSync(path.join(root, 'chunk-03.js'), 'utf8');
const socket = fs.readFileSync(path.join(root, 'chunk-01.js'), 'utf8');
const notifications = fs.readFileSync(path.join(root, 'chunk-06.js'), 'utf8');
function func(source, name) {
    const match = new RegExp('        (?:async )?function ' + name + '\\(').exec(source);
    assert(match, name);
    return source.slice(match.index, source.indexOf('\n        }', match.index) + 10);
}
const storage = new Map();
function filters(user = 'user-a', tenant = 'tenant-a') {
    const fields = Object.fromEntries(['convFilterStatus', 'convFilterPriority', 'convFilterBranch', 'convFilterDept', 'convFilterAssignee'].map(id => [id, { value: '', options: [{ value: '' }, { value: 'fixture-id' }] }]));
    const context = vm.createContext({ currentUser: { id: user, tenantId: tenant }, convQuickTab: 'all', convCurrentPage: 1,
        document: { getElementById: id => fields[id], querySelectorAll: () => [] },
        localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
        canViewHiddenConversations: () => false, updateConvAdvancedFiltersBadge() {} });
    ['applyPendingConvQuickTab', 'convFiltersStorageKey', 'convSelectionStorageKey', 'saveConvFilterSelection', 'restoreConvFilterSelection'].forEach(name => vm.runInContext(func(conversations, name), context));
    return { context, fields };
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function inbox(api, allowed = true) {
    const nodes = Object.fromEntries(['notifyInboxList', 'notifyInboxCount', 'notifyInboxSummary'].map(id => [id, { innerHTML: '', textContent: '', setAttribute() {} }]));
    const context = vm.createContext({ window: {}, currentUser: { id: 'fixture-user' }, notifyInboxRows: new Map(), notifyInboxInflight: false, notifyInboxUserId: '',
        document: { getElementById: id => nodes[id] }, apiFetch: api, canAccessSection: () => allowed,
        customerUiName: c => c.name || 'Customer', t: key => key, escapeHtml });
    vm.runInContext(func(socket, 'inboxCount'), context);
    const start = notifications.indexOf('            window.loadNotifyInbox = async function()');
    const end = notifications.indexOf('            window.loadNotifyDropdownData', start);
    vm.runInContext(notifications.slice(start, end), context);
    return { context, nodes };
}
(async () => {
    const initial = filters(); initial.context.convQuickTab = 'unread'; initial.fields.convFilterAssignee.value = 'fixture-id'; initial.context.saveConvFilterSelection();
    const refreshed = filters(); refreshed.context.restoreConvFilterSelection();
    assert.equal(refreshed.context.convQuickTab, 'unread'); assert.equal(refreshed.fields.convFilterAssignee.value, 'fixture-id');
    for (const f of [filters('user-b'), filters('user-a', 'tenant-b')]) { f.context.restoreConvFilterSelection(); assert.equal(f.context.convQuickTab, 'all'); assert.equal(f.fields.convFilterAssignee.value, ''); }
    const key = refreshed.context.convSelectionStorageKey();
    storage.set(key, JSON.stringify({ tab: 'restricted', fields: { convFilterAssignee: 'deleted-user' } }));
    const restricted = filters(); restricted.context.restoreConvFilterSelection(); assert.equal(restricted.context.convQuickTab, 'all'); assert.equal(restricted.fields.convFilterAssignee.value, '');
    for (const invalid of ['null', '{bad', 'x'.repeat(5000)]) { storage.set(key, invalid); assert.doesNotThrow(() => filters().context.restoreConvFilterSelection()); }
    const notices = vm.createContext({ inboxNoticeSeen: new Map() });
    vm.runInContext(func(socket, 'isNewIncomingInboxNotice'), notices);
    const message = { conversationId: 'chat-a', message: { id: 'msg-a', direction: 'incoming' } };
    assert.equal(notices.isNewIncomingInboxNotice(message), true); assert.equal(notices.isNewIncomingInboxNotice(message), false);
    assert.equal(notices.isNewIncomingInboxNotice({ ...message, conversationId: 'chat-b' }), true);
    assert.equal(notices.isNewIncomingInboxNotice({ ...message, message: { id: 'own', direction: 'outgoing' } }), false);
    assert.equal(notices.isNewIncomingInboxNotice({ ...message, isHiddenFromStaff: true }), false);
    assert.equal(notices.isNewIncomingInboxNotice({ ...message, conversation: { isHiddenFromStaff: true } }), false);
    assert.equal(notices.isNewIncomingInboxNotice({ conversationId: 'a', message: { id: 'unknown-direction' } }), false);
    for (let i = 0; i < 500; i++) notices.isNewIncomingInboxNotice({ conversationId: 'a', message: { id: i + 1, direction: 'incoming' } });
    assert.equal(notices.inboxNoticeSeen.size, 300);
    let calls = 0;
    const list = inbox(async (url, options) => { calls++; assert.equal(url, '/api/conversations?unread=true&limit=5&page=1'); assert.equal(options, undefined); return { ok: true, data: { total: 1, unreadCount: 3, data: [{ id: 'synthetic', unreadCount: 3, customer: { name: '<img onerror=evil>' } }, { id: 'hidden', isHiddenFromStaff: true }] } }; });
    await list.context.window.loadNotifyInbox(); assert.equal(calls, 1);
    assert(list.nodes.notifyInboxList.innerHTML.includes('&lt;img')); assert(!list.nodes.notifyInboxList.innerHTML.includes('<img'));
    assert(!list.nodes.notifyInboxList.innerHTML.includes('data-id="hidden"')); assert.equal(list.nodes.notifyInboxCount.textContent, '1');
    const denied = inbox(async () => { throw new Error('Must not fetch'); }, false); await denied.context.window.loadNotifyInbox(); assert.equal(denied.nodes.notifyInboxList.textContent, '');
    const failed = inbox(async () => ({ ok: false, status: 403 })); await failed.context.window.loadNotifyInbox(); assert.equal(failed.nodes.notifyInboxList.textContent, 'inbox_load_error');
    let finish; const changing = inbox(() => new Promise(resolve => { finish = resolve; })); const request = changing.context.window.loadNotifyInbox(); changing.context.currentUser = { id: 'other-user' }; finish({ ok: true, data: { data: [{ id: 'private' }] } }); await request;
    assert.equal(changing.nodes.notifyInboxList.innerHTML, ''); assert.equal(changing.context.notifyInboxRows.size, 0);
    console.log('Inbox preferences, account isolation, notice deduplication, read-only loading, escaping and stale-session guards passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

function testNotificationAudio() {
    const dashboard = fs.readFileSync(path.join(root, '../../dashboard.js'), 'utf8');
    const player = dashboard.slice(dashboard.indexOf('const notificationTones'), dashboard.indexOf('function playCallRingtone'));
    const notes = [];
    const audio = {
        state: 'suspended',
        currentTime: 12,
        resume: async () => {},
        createOscillator() {
            return { frequency: {}, connect() {}, stop() {}, start(time) { notes.push([this.frequency.value, time]); } };
        },
        createGain() {
            return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} } };
        },
    };
    const context = vm.createContext({
        document: { addEventListener() {} },
        window: { AudioContext: class { constructor() { return audio; } } },
    });
    vm.runInContext(player, context);
    assert.equal(context.playNotificationSound('conversation'), false);
    assert.equal(notes.length, 0);
    audio.state = 'running';
    for (const [kind, expected] of Object.entries({
        conversation: [[880, 12]],
        internal: [[523.25, 12], [659.25, 12.12]],
        alert: [[784, 12], [659.25, 12.15], [523.25, 12.30]],
    })) {
        assert.equal(context.playNotificationSound(kind), true);
        assert.deepEqual(notes.splice(0), expected);
    }
    assert.match(dashboard, /notifyIncoming && !viewingConv && playNotificationSound\('conversation'\)/);
    assert.match(dashboard, /socket.on\('internal_message', function\(data\) \{\s+playNotificationSound\('internal'\)/);
    assert.equal(dashboard.split("playNotificationSound('alert')").length - 1, 5);
    assert.equal(dashboard.split('echoCancellation: true, noiseSuppression: true, autoGainControl: true').length - 1, 4);
}
testNotificationAudio();
