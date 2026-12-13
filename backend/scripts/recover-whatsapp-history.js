'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const models = require('../models');
const { planRecovery, applyRecovery, snapshotModels, recoveryTenant } = require('../services/whatsappHistoryRecovery');

async function main() {
    const input = process.argv[2];
    if (!input) throw new Error('EXPLICIT_BUNDLE_REQUIRED');
    const tenantId = recoveryTenant(process.argv.slice(3));
    const bundle = JSON.parse(fs.readFileSync(input, 'utf8'));
    for (const chat of bundle.chats || []) for (const row of chat.rows || []) {
        if (!row.mediaData) continue;
        const rel = String(row.mediaData.url || '');
        if (!/^\/uploads\/wa-recovery-[a-f0-9]{64}\.[a-z0-9]{1,5}$/.test(rel)) throw new Error('INVALID_RECOVERY_MEDIA_PATH');
        const dir = path.resolve(__dirname, '../uploads');
        const file = path.resolve(dir, path.basename(rel));
        if (fs.lstatSync(file).isSymbolicLink()) throw new Error('INVALID_RECOVERY_MEDIA_FILE');
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > 20 * 1024 * 1024 || stat.size !== row.mediaData.size) throw new Error('RECOVERY_MEDIA_SIZE_MISMATCH');
        const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
        if (hash !== row.mediaData.sha256) throw new Error('RECOVERY_MEDIA_HASH_MISMATCH');
    }
    if (process.argv.includes('--apply')) {
        if (!process.argv.includes('--writers-stopped')) throw new Error('WRITERS_MUST_BE_STOPPED');
        return applyRecovery(models, bundle, { tenantId, writersStopped: true });
    }
    const plan = planRecovery(await snapshotModels(models), bundle, { tenantId });
    return { preview: true, insertable: plan.messages.length, skipped: plan.skipped, blocked: plan.blocked.length,
        incompleteChats: plan.incompleteChats.length, newCustomers: plan.customers.length, newConversations: plan.conversations.length };
}
main().then(result => { console.log(JSON.stringify(result)); }).catch(() => { console.log(JSON.stringify({ ok: false, code: 'RECOVERY_VALIDATION_FAILED' })); process.exitCode = 1; }).finally(() => models.sequelize.close());
