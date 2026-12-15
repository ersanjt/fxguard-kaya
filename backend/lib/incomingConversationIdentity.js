/** Select an existing private-chat identity without rewriting or merging its history. */
'use strict';
const { Op } = require('sequelize');
const { Customer, Conversation, sequelize } = require('../models');
const { getCurrentTenantId, getCachedPlatformTenant } = require('./tenantContext');

function scoped(where) {
    const platform = getCachedPlatformTenant()?.id || null;
    const tenantId = getCurrentTenantId() || platform;
    const tenant =
        platform && tenantId === platform
            ? { [Op.or]: [{ tenantId }, { tenantId: null }] }
            : { tenantId };
    return { [Op.and]: [where, tenant] };
}

function object(value) {
    if (typeof value === 'string') {
        try {
            return JSON.parse(value);
        } catch (_) {
            return {};
        }
    }
    return value || {};
}

function millis(value) {
    return value ? new Date(value).getTime() || 0 : 0;
}

function bounded(rows) {
    if (rows.length > 64) {
        const error = new Error('Too many linked inbound identities; review required');
        error.code = 'INBOUND_IDENTITY_AMBIGUOUS';
        throw error;
    }
    return rows;
}

async function resolveIncomingCustomer(lidValue, preferredPhone) {
    const lid = String(lidValue || '').replace(/@lid$/i, '');
    if (!/^\d{5,24}$/.test(lid)) return null;
    const jid = lid + '@lid';
    const aliases = [lid, jid];
    const phone = /^[1-9]\d{7,14}$/.test(String(preferredPhone || ''))
        ? String(preferredPhone)
        : '';
    const direct = bounded(
        await Customer.findAll({
            where: scoped({
                [Op.or]: [
                    { phone: { [Op.in]: [...aliases, ...(phone ? [phone] : [])] } },
                    sequelize.where(sequelize.json('customFields.whatsappLid'), {
                        [Op.in]: aliases,
                    }),
                ],
            }),
            limit: 65,
        })
    );
    const linked = await Conversation.findAll({
        where: scoped({
            [Op.or]: [
                sequelize.where(sequelize.json('metadata.whatsappLid'), { [Op.in]: aliases }),
                sequelize.where(sequelize.json('metadata.whatsappChatId'), jid),
            ],
        }),
        attributes: ['customerId', 'metadata'],
    });
    const linkedIds = bounded([
        ...new Set(linked.filter((c) => !object(c.metadata).isGroup).map((c) => c.customerId)),
    ]);
    const recorded = linkedIds.length
        ? await Customer.findAll({ where: scoped({ id: { [Op.in]: linkedIds } }) })
        : [];
    const candidates = bounded([
        ...new Map(
            [...direct, ...recorded]
                .filter((c) => !object(c.customFields).isGroup && !/@g\.us$/i.test(c.phone || ''))
                .map((c) => [c.id, c])
        ).values(),
    ]);
    if (!candidates.length) return null;
    if (candidates.length === 1) return candidates[0];
    const conversations = await Conversation.findAll({
        where: scoped({
            customerId: { [Op.in]: candidates.map((c) => c.id) },
            status: { [Op.notIn]: ['closed', 'archived'] },
            isHiddenFromStaff: false,
        }),
    });
    const active = conversations.filter((c) => !object(c.metadata).isGroup);
    const human = active
        .filter((c) => c.lastOutgoingIsAutoReply === false && millis(c.lastOutgoingMessageAt) > 0)
        .sort(
            (a, b) =>
                millis(b.lastOutgoingMessageAt) - millis(a.lastOutgoingMessageAt) ||
                String(a.id).localeCompare(String(b.id))
        );
    active.sort(
        (a, b) =>
            millis(b.lastMessageAt) - millis(a.lastMessageAt) ||
            millis(b.updatedAt) - millis(a.updatedAt) ||
            String(a.id).localeCompare(String(b.id))
    );
    const selected = human[0] || active[0];
    if (selected) return candidates.find((c) => c.id === selected.customerId);
    return (
        candidates.find((c) => c.phone === phone) ||
        candidates.find((c) => aliases.includes(c.phone)) ||
        candidates.sort((a, b) => String(a.id).localeCompare(String(b.id)))[0]
    );
}

module.exports = { resolveIncomingCustomer };
