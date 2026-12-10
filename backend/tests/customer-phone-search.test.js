'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Sequelize, DataTypes, Op } = require('sequelize');

async function main() {
    let panelKey = 'tenant-a';
    let enabled = true;
    let offline = false;
    const calls = [];
    const context = { module: { exports: {} }, require(name) {
        if (name === 'sequelize') return require(name);
        if (name === './tenantContext') return { getPanelSettingsKey: () => panelKey };
        if (name === './gatewayClient') return {
            getWhatsappConnectionConfig: async () => ({ gatewayEnabled: enabled, gatewayUrl: 'http://fixture-' + panelKey + '.invalid' }),
            gatewayGet: async (url, options) => {
                calls.push({ url, options });
                if (offline) throw new Error('offline fixture');
                return { data: { phone: '905550001111', chatIds: ['111111111111111@lid', 'unrelated@g.us', '12345678@c.us'] } };
            },
        };
        throw new Error('Unexpected dependency ' + name);
    } };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../lib/customerSearch.js'), 'utf8'), context);
    const { buildCustomerSearchWhere, numericSearch } = context.module.exports;
    assert.equal(numericSearch('۰۰۹۰۵۵۵۰۰۰۱۱۱۱'), '905550001111');
    assert.equal(numericSearch('phone:905550001111'), '');
    const db = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    try {
        const Customer = db.define('customer', { name: DataTypes.STRING, phone: DataTypes.STRING, email: DataTypes.STRING, tenantId: DataTypes.STRING, restricted: DataTypes.BOOLEAN });
        await db.sync();
        await Customer.bulkCreate([
            { name: 'LID-only contact', phone: '111111111111111@lid', tenantId: 'tenant-a', restricted: false },
            { name: 'Other tenant contact', phone: '111111111111111@lid', tenantId: 'tenant-b', restricted: false },
            { name: 'Hidden contact', phone: '111111111111111@lid', tenantId: 'tenant-a', restricted: true },
            { name: 'Stored formatted phone', phone: '+90 (555) 000-11-11', tenantId: 'tenant-a', restricted: false },
            { name: 'Another person', phone: '989120000000', tenantId: 'tenant-a', restricted: false },
        ]);
        const before = JSON.stringify(await Customer.findAll({ raw: true, order: ['id'] }));
        for (const input of ['905550001111', '+90 (555) 000-11-11', '00905550001111', '۹۰۵۵۵۰۰۰۱۱۱۱']) {
            const search = await buildCustomerSearchWhere(input, { alias: 'customer', lookupPhone: true });
            const result = await Customer.findAndCountAll({ where: { tenantId: 'tenant-a', restricted: false, [Op.and]: [search] } });
            assert.equal(result.count, 2, input);
            assert.deepEqual(result.rows.map(r => r.name).sort(), ['LID-only contact', 'Stored formatted phone']);
        }
        assert(calls.every(call => call.options.cfg.gatewayUrl === 'http://fixture-tenant-a.invalid' && call.options.timeout <= 1500));
        const lookupCount = calls.length;
        for (const input of ['Ersan', '501', '%_\\', 'name@example.invalid']) await buildCustomerSearchWhere(input, { lookupPhone: true });
        await buildCustomerSearchWhere('905550001111', { lookupPhone: false });
        assert.equal(calls.length, lookupCount, 'Names, partial searches and hidden-phone users must not look up aliases');
        panelKey = null;
        await buildCustomerSearchWhere('905550001111', { lookupPhone: true });
        panelKey = 'tenant-b'; enabled = false;
        await buildCustomerSearchWhere('905550001111', { lookupPhone: true });
        assert.equal(calls.length, lookupCount, 'No platform fallback or disabled gateway lookup');
        enabled = true; offline = true;
        const offlineSearch = await buildCustomerSearchWhere('905550001111', { alias: 'customer', lookupPhone: true });
        const offlineRows = await Customer.findAll({ where: { tenantId: 'tenant-a', restricted: false, [Op.and]: [offlineSearch] } });
        assert.deepEqual(offlineRows.map(r => r.name), ['Stored formatted phone']);
        assert.equal(calls.at(-1).options.cfg.gatewayUrl, 'http://fixture-tenant-b.invalid');
        assert.equal(JSON.stringify(await Customer.findAll({ raw: true, order: ['id'] })), before, 'Search must not merge or modify existing records');
    } finally { await db.close(); }
    console.log('Customer phone search: real SQLite matching, cache-only aliases, formats, permissions, tenant/access scope and no mutations passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
