'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../public/js/dashboard/src/chunk-03.js'), 'utf8');
function section(start, end) { return source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start))); }
class Select {
    constructor(value, label) { this.options = [{ value, textContent: label }]; this.value = value; this.disabled = false; }
    replaceChildren() { this.options = []; this.value = ''; }
    appendChild(option) { this.options.push(option); }
}
function fixture() {
    const elements = {
        convFilterAssignee: new Select('staff-a', 'A'),
        convDetailAssignee: new Select('staff-a', 'A'),
        convDetailDept: new Select('dept-a', 'Department A'),
        btnAssignToMe: { style: {}, disabled: false },
    };
    const context = vm.createContext({
        document: { getElementById: id => elements[id] || null, createElement: () => ({}), querySelectorAll: () => Object.values(elements) },
        currentUser: { id: 'staff-me', name: 'My name', avatar: '/uploads/my-profile.png' },
        currentConvId: 'conversation-a', currentConvDetail: null,
        t: key => key, renderConvDetailBadges: () => {}, loadConversations: () => {}, toast: () => {},
    });
    vm.runInContext(section('        let convStaffDirectory =', '        function renderConvDetailBadges') +
        section('        function replaceConvSelectOptions', '        function applyConvFilters') +
        section('        async function assignConvToMe()', '        async function updateConvFromDetail()') +
        section('        let convDetailSaving =', '        async function toggleConvHidden()'), context);
    return { context, elements };
}
(async () => {
    const { context, elements } = fixture();
    // Real regression: slow directory response must preserve a newer selection.
    let resolveUsers;
    context.apiFetch = url => url === '/api/users' ? new Promise(resolve => { resolveUsers = resolve; }) : Promise.resolve({ ok: true, data: { data: [{ id: 'dept-a', name: 'Department A' }] } });
    const loading = context.loadConvAssignees();
    elements.convDetailAssignee.options.push({ value: 'staff-b', textContent: 'B' });
    elements.convDetailAssignee.value = 'staff-b';
    resolveUsers({ ok: true, data: { data: [{ id: 'staff-a', name: 'A' }] } });
    await loading;
    assert.equal(elements.convDetailAssignee.value, 'staff-b');
    assert.equal(elements.convFilterAssignee.value, 'staff-a');
    assert.equal(elements.convDetailDept.value, 'dept-a');
    assert.equal(elements.convDetailAssignee.options.find(o => o.value === 'staff-b').textContent, 'B');
    context.replaceConvSelectOptions(elements.convDetailAssignee, [{ id: 'staff-b', name: '<img src=x onerror=alert(1)>' }], 'None');
    assert.equal(elements.convDetailAssignee.options[1].textContent, '<img src=x onerror=alert(1)>');
    // A missing staff directory permission must not erase department or assignee.
    context.apiFetch = async url => url === '/api/users' ? { ok: false, status: 403 } : { ok: true, data: { data: [] } };
    await context.loadConvAssignees();
    assert.equal(elements.convDetailAssignee.value, 'staff-b');
    assert.equal(elements.convDetailDept.value, 'dept-a');
    // Identity comes from the staff account, never the WhatsApp customer photo.
    assert.equal(context.convStaffIdentity({ id: 'staff-me', avatar: '' }).avatar, '/uploads/my-profile.png');
    assert.equal(context.convStaffIdentity({ id: 'other', name: 'Other' }).avatar, '');
    assert.equal(context.convStaffName({ firstName: 'Full', lastName: 'Name', username: 'login' }), 'Full Name');
    // Assign-to-me must not submit unrelated status/feedback/form edits.
    let request;
    context.apiFetch = async (url, options) => { request = { url, body: JSON.parse(options.body) }; return { ok: true, data: { assignedTo: 'staff-me', assignee: { id: 'staff-me' } } }; };
    await context.assignConvToMe();
    assert.equal(request.url, '/api/conversations/conversation-a');
    assert.deepEqual(request.body, { assignedTo: 'staff-me' });
    // Late save response must not overwrite the newly opened conversation.
    let resolveSave;
    context.apiFetch = () => new Promise(resolve => { resolveSave = resolve; });
    const saving = context.saveConvDetailPatch({ assignedTo: 'staff-a' });
    context.currentConvId = 'conversation-b';
    context.currentConvDetail = { id: 'conversation-b' };
    resolveSave({ ok: true, data: { id: 'conversation-a', assignedTo: 'staff-a' } });
    await saving;
    assert.equal(context.currentConvDetail.id, 'conversation-b');
    assert.ok(Object.values(elements).every(el => !el.disabled));
    // Directory responses from a logged-out account must not populate a new session.
    const switched = fixture();
    let oldDirectory;
    switched.context.apiFetch = url => url === '/api/users' ? new Promise(resolve => { oldDirectory = resolve; }) : Promise.resolve({ ok: true, data: { data: [] } });
    const oldLoad = switched.context.loadConvAssignees();
    switched.context.currentUser = { id: 'different-account' };
    oldDirectory({ ok: true, data: { data: [{ id: 'private-staff', name: 'Private', avatar: '/uploads/private.png' }] } });
    await oldLoad;
    assert.equal(switched.context.convStaffIdentity({ id: 'private-staff' }).avatar, '');
    assert.ok(!switched.elements.convDetailAssignee.options.some(option => option.value === 'private-staff'));
    console.log('conversation management: selection races, safe identity and assignment scope passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
