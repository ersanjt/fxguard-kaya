'use strict';
const { createHash } = require('node:crypto');
const MAX_BYTES = 1024 * 1024;
const MAX_ROWS = 3000;
function fail(code) { throw Object.assign(new Error(code), { code, status: 400 }); }
function hash(value) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
function normalize(text) {
    return String(text).replace(/\r\n?/g, '\n');
}
function stamp(date, time, order, offset) {
    const [a, b, c] = date.split(/[/.-]/).map(Number);
    let year, month, day;
    if (order === 'YMD') [year, month, day] = [a, b, c];
    else [year, month, day] = [c < 100 ? 2000 + c : c, order === 'DMY' ? b : a, order === 'DMY' ? a : b];
    const parts = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(time);
    if (!parts) fail('INVALID_CHAT_DATE');
    let hour = Number(parts[1]);
    const minute = Number(parts[2]), second = Number(parts[3] || 0);
    if (parts[4]) {
        if (hour < 1 || hour > 12) fail('INVALID_CHAT_DATE');
        hour = hour % 12 + (parts[4].toUpperCase() === 'PM' ? 12 : 0);
    }
    const raw = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (year < 2000 || year > 2100 || raw.getUTCFullYear() !== year || raw.getUTCMonth() !== month - 1 || raw.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) fail('INVALID_CHAT_DATE');
    return new Date(raw.getTime() - offset * 60000).toISOString();
}
function parseFile(input) {
    if (!input || typeof input.text !== 'string' || Buffer.byteLength(input.text, 'utf8') > MAX_BYTES || input.text.includes('\0')) fail('INVALID_CHAT_FILE');
    let rows = [], skipped = 0;
    if (input.format === 'json') {
        let data;
        try { data = JSON.parse(input.text); } catch (_) { fail('INVALID_CHAT_FILE'); }
        if (data?.format !== 'crm-chat-text-v1' || !Array.isArray(data.messages)) fail('INVALID_CHAT_FILE');
        rows = data.messages.map(m => {
            if (!m || typeof m.content !== 'string' || typeof m.timestamp !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(m.timestamp) || !Number.isFinite(Date.parse(m.timestamp)) || new Date(m.timestamp).toISOString().slice(0, 10) !== m.timestamp.slice(0, 10)) fail('INVALID_CHAT_FILE');
            return { content: normalize(m.content), timestamp: new Date(m.timestamp).toISOString(), sender: typeof m.sender === 'string' ? normalize(m.sender).slice(0, 120) : '' };
        });
    } else if (input.format === 'txt') {
        if (!['DMY', 'MDY', 'YMD'].includes(input.dateOrder) || !Number.isInteger(input.utcOffsetMinutes) || input.utcOffsetMinutes < -720 || input.utcOffsetMinutes > 840 || input.utcOffsetMinutes % 15 !== 0) fail('CHAT_DATE_OPTIONS_REQUIRED');
        const text = normalize(input.text).replace(/^\ufeff/, '');
        const digits = s => s.replace(/[۰-۹٠-٩]/g, d => String(d.charCodeAt(0) >= 0x6f0 ? d.charCodeAt(0) - 0x6f0 : d.charCodeAt(0) - 0x660));
        const header = /^[\u200e\u200f]?\[?([0-9۰-۹٠-٩]{1,4}[/.-][0-9۰-۹٠-٩]{1,2}[/.-][0-9۰-۹٠-٩]{1,4}),?\s+([0-9۰-۹٠-٩]{1,2}:[0-9۰-۹٠-٩]{2}(?::[0-9۰-۹٠-٩]{2})?\s*(?:AM|PM)?)\]?\s*(?:-\s*)?(.*)$/i;
        let current = null;
        for (const line of text.split('\n')) {
            const match = header.exec(line);
            if (match) {
                const split = match[3].indexOf(': ');
                current = null;
                if (split < 1) { skipped++; continue; }
                current = { timestamp: stamp(digits(match[1]), digits(match[2]), input.dateOrder, input.utcOffsetMinutes), sender: match[3].slice(0, split).slice(0, 120), content: match[3].slice(split + 2) };
                rows.push(current);
            } else if (current) current.content += '\n' + line;
            else if (line.trim()) fail('UNRECOGNIZED_CHAT_LINE');
        }
    } else fail('INVALID_CHAT_FILE');
    if (!rows.length || rows.length > MAX_ROWS) fail('CHAT_ROW_LIMIT');
    const occurrences = new Map();
    for (const row of rows) {
        if (!row.content.trim() || row.content.length > 20000 || Date.parse(row.timestamp) > Date.now() + 300000) fail('INVALID_CHAT_MESSAGE');
        const key = hash([row.timestamp, row.sender, row.content]);
        const occurrence = (occurrences.get(key) || 0) + 1; occurrences.set(key, occurrence);
        row.key = hash([key, occurrence]);
    }
    return { rows, skipped, digest: hash(rows) };
}
module.exports = { parseFile, hash, MAX_BYTES, MAX_ROWS };
