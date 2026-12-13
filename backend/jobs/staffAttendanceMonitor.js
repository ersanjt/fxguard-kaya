'use strict';
const logger = require('../config/logger');
const { runWithTenant } = require('../lib/tenantContext');
let interval = null, startup = null, running = false;

async function runOnce() {
    if (running) return;
    running = true;
    try {
        const { Tenant } = require('../models');
        const { loadPlatformTenant, tenantShape } = require('../middleware/tenantContext');
        const platform = await loadPlatformTenant();
        const rows = await Tenant.findAll({ where: { status: ['active', 'trial'] } });
        const tenants = [platform, ...rows.filter(t => t.id !== platform.id).map(tenantShape)];
        for (const tenant of tenants) {
            try {
                await runWithTenant(tenant, () => require('../services/staffAttendanceMonitor').runForCurrentTenant());
            } catch (_) {
                // Error objects can contain recipient identifiers or credentials. Log only a safe code.
                logger.warn('Staff attendance monitor tenant run failed');
            }
        }
    } finally { running = false; }
}
function startStaffAttendanceMonitorJob() {
    if (process.env.NODE_ENV === 'test' || interval) return;
    const run = () => runOnce().catch(() => logger.warn('Staff attendance monitor run failed'));
    interval = setInterval(run, 5 * 60000);
    interval.unref();
    startup = setTimeout(run, 20000);
    startup.unref();
}
function stopStaffAttendanceMonitorJob() {
    clearInterval(interval); clearTimeout(startup);
    interval = null; startup = null;
}
module.exports = { runOnce, startStaffAttendanceMonitorJob, stopStaffAttendanceMonitorJob };
