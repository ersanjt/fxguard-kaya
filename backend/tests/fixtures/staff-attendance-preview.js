'use strict';
// Manual browser fixture: synthetic data only, no backend, providers, credentials or production database.
// Run: node backend/tests/fixtures/staff-attendance-preview.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const publicRoot = path.join(__dirname, '../../public');
const source = fs.readFileSync(path.join(publicRoot, 'js/dashboard/src/chunk-06.js'), 'utf8');
const start = source.indexOf('        function setupStaffAttendanceMonitor() {');
const end = source.indexOf('        async function loadStaffActivity(opts)', start);
const manualStart = source.indexOf('        function staffReminderLabel(');
const manualEnd = source.indexOf('        function renderStaffEvents()', manualStart);
if (start < 0 || end < 0) throw new Error('Attendance UI source missing');
const markup = fs.readFileSync(path.join(publicRoot, 'partials/dashboard/html-part-03.html'), 'utf8');
const detailsStart = markup.indexOf('<details id="staffAttendanceMonitor"');
const details = markup.slice(detailsStart, markup.indexOf('</details>', detailsStart) + 10);
const bootstrap = `
let LANG = 'fa';
let currentUser = { id: '00000000-0000-4000-8000-000000000001', role: 'owner' };
const staff = [{ id: '00000000-0000-4000-8000-000000000002', name: 'Synthetic <Staff> "One"', role: 'agent' }];
const staffActivityRosterData = staff.map(s => ({ ...s, canRemindSystem: true, onboarding: { ready: false } }));
let policy = null;
let manualResult = null;
const t = key => key === 'loading' ? 'در حال بارگذاری...' : key;
function escapeHtml(value) { const e = document.createElement('span'); e.textContent = value; return e.innerHTML; }
async function apiFetch(url, opts = {}) {
    const root = '/api/supervision/attendance-monitor';
    const suffix = url.slice(root.length);
    if (suffix.startsWith('/manual/preview')) return { ok: true, data: { userId: staff[0].id, name: staff[0].name,
        kind: url.includes('kind=setup') ? 'setup' : 'attendance', online: false,
        message: 'همکار محترم، لطفاً در ساعت کاری خود وارد سامانه شوید و پروفایل، امنیت و تلگرام خود را تکمیل کنید. — سیستم سازمان ساختگی',
        channels: { whatsapp: true, telegram: false } } };
    if (suffix === '/manual' && opts.method === 'POST') {
        manualResult = { id: JSON.parse(opts.body).requestId, state: 'completed', deliveries: { whatsapp: 'accepted', telegram: 'unavailable' } };
        document.getElementById('syntheticSendCount').textContent = 'تعداد ارسال ساختگی: 1';
        return { ok: true, data: manualResult };
    }
    if (suffix.startsWith('/manual/operations/')) return { ok: true, data: manualResult };
    if (opts.method === 'PUT') {
        const body = JSON.parse(opts.body); policy = { config: body.config, version: (policy?.version || 0) + 1 };
        return { ok: true, data: { policy } };
    }
    if (suffix.startsWith('/cases')) return { ok: true, data: { data: [], total: 0 } };
    if (suffix === '/preview') return { ok: true, data: { configured: !!policy, enabled: !!policy?.config.enabled,
        data: policy ? staff.map(s => ({ ...s, present: false, exempt: false, telegramLinked: true, mobileConfigured: true })) : [] } };
    return { ok: true, data: { policy, staff } };
}
`;
const html = '<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/dashboard.css"><title>Attendance synthetic preview</title><body style="background:var(--bg-primary);color:var(--text-primary);padding:16px"><main style="max-width:1100px;margin:auto"><h1>پیش‌نمایش ساختگی — بدون ارسال پیام</h1>'
    + '<button type="button" class="btn-secondary" id="manualFixture">آزمون یادآوری دستی</button><p id="syntheticSendCount">تعداد ارسال ساختگی: 0</p>'
    + details + '</main><script>' + bootstrap + source.slice(manualStart, manualEnd) + source.slice(start, end) + 'setupStaffAttendanceMonitor(); document.getElementById("manualFixture").onclick = () => openStaffManualReminder(staff[0].id);</script></body></html>';
const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.url === '/dashboard.css') { res.setHeader('Content-Type', 'text/css'); res.end(fs.readFileSync(path.join(publicRoot, 'css/dashboard.css'))); return; }
    if (req.url !== '/') { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html);
});
server.listen(38185, '127.0.0.1', () => console.log('Synthetic attendance UI: http://127.0.0.1:38185'));
