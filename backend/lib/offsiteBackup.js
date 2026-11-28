'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

function offsiteConfig(env) {
    const source = env || process.env;
    const dir = String(source.BACKUP_OFFSITE_DIR || '').trim();
    const scp = String(source.BACKUP_OFFSITE_SCP || '').trim();
    return { dir, scp, enabled: !!(dir || scp) };
}

function publishOffsite(files, env) {
    const cfg = offsiteConfig(env);
    if (!cfg.enabled) return { ok: false, skipped: true, reason: 'not_configured' };
    const list = (files || []).filter((file) => file && fs.existsSync(file) && fs.statSync(file).isFile());
    if (!list.length) return { ok: false, skipped: true, reason: 'no_files' };

    if (cfg.dir) {
        fs.mkdirSync(cfg.dir, { recursive: true });
        const copied = [];
        for (const file of list) {
            const dest = path.join(cfg.dir, path.basename(file));
            if (path.resolve(dest) === path.resolve(file)) {
                return { ok: false, error: 'offsite directory is the same as the source file' };
            }
            fs.copyFileSync(file, dest);
            copied.push(dest);
        }
        return { ok: true, destination: cfg.dir, copied };
    }

    const remote = cfg.scp.endsWith('/') ? cfg.scp : cfg.scp + '/';
    const copied = [];
    for (const file of list) {
        const result = spawnSync(
            'scp',
            ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', file, remote],
            { encoding: 'utf8' }
        );
        if (result.status !== 0) {
            const detail = String(result.stderr || result.stdout || result.error || 'scp failed').slice(0, 400);
            return { ok: false, error: detail, destination: cfg.scp, copied };
        }
        copied.push(path.basename(file));
    }
    return { ok: true, destination: cfg.scp, copied };
}

module.exports = {
    offsiteConfig,
    publishOffsite,
};
