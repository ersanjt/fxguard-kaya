/**
 * Kaya CRM — publish journaled attachments durably before acknowledging their message
 * @file    gateway/src/durableMedia.js
 * @layer   gateway
 * @owner   Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see     docs/CODEBASE-MAP.md
 */
'use strict';
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { syncDirectory } = require('./durableInbox');

async function prepareInboundMedia(payload, directory) {
    if (!payload?.media?.data) return payload;
    const media = payload.media;
    const bytes = Buffer.from(media.data, 'base64');
    if (!bytes.length) throw new Error('Journaled media contains no bytes');
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    const extension =
        String(media.filename || '')
            .match(/\.[a-z0-9]{1,8}$/i)?.[0]
            .toLowerCase() || '.bin';
    const name = `wa-in-${digest}${extension}`;
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const destination = path.join(directory, name);
    const temporary = path.join(directory, '.' + crypto.randomUUID() + '.tmp');
    let handle;
    try {
        handle = await fs.open(temporary, 'wx', 0o600);
        await handle.writeFile(bytes);
        await handle.sync();
        await handle.close();
        handle = null;
        try {
            await fs.link(temporary, destination);
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            const existing = crypto.createHash('sha256');
            for await (const chunk of createReadStream(destination)) existing.update(chunk);
            // A retry may also repair a damaged copy from the journal's authoritative bytes.
            if (existing.digest('hex') !== digest) await fs.rename(temporary, destination);
        }
        await syncDirectory(directory);
    } finally {
        if (handle) await handle.close();
        await fs.unlink(temporary).catch((error) => {
            if (error.code !== 'ENOENT') throw error;
        });
    }
    return {
        ...payload,
        hasMedia: true,
        media: {
            url: '/uploads/' + name,
            filename: media.filename || 'file' + extension,
            mimetype: media.mimetype || 'application/octet-stream',
            size: bytes.length,
            isSticker: String(payload.type || '').toLowerCase() === 'sticker',
        },
    };
}

module.exports = { prepareInboundMedia };
