'use strict';

const { getCurrentTenantId, getPanelSettingsKey } = require('./tenantContext');
const { gatewayGet } = require('./gatewayClient');
const cache = new Map();
const MAX_ENTRIES = 128;
const MAX_IN_FLIGHT = 4;
let inFlight = 0;

// A name is cosmetic: never block message loading on WhatsApp contact lookups.
function getCachedGroupParticipantNames(groupId) {
    const key = JSON.stringify([getCurrentTenantId(), getPanelSettingsKey(), groupId]);
    const now = Date.now();
    let entry = cache.get(key);
    if (entry && (entry.pending || entry.expiresAt > now)) return entry.names;
    if (inFlight >= MAX_IN_FLIGHT) return entry ? entry.names : {};
    if (!entry) {
        if (cache.size >= MAX_ENTRIES) {
            const evictable = [...cache].find(([, v]) => !v.pending);
            if (!evictable) return {};
            cache.delete(evictable[0]);
        }
        entry = { names: {}, expiresAt: 0, pending: false };
        cache.set(key, entry);
    }
    entry.pending = true;
    inFlight++;
    Promise.resolve().then(() => gatewayGet('/api/chats/groups/' + encodeURIComponent(groupId) + '/participants', { timeout: 4000 }))
        .then(result => {
            const names = Object.create(null);
            for (const participant of result?.data?.participants || []) {
                if (participant.id && participant.name) names[String(participant.id)] = participant.name;
            }
            entry.names = names;
            entry.expiresAt = Date.now() + 60000;
        })
        .catch(() => { entry.expiresAt = Date.now() + 5000; })
        .finally(() => { entry.pending = false; inFlight--; });
    return entry.names;
}

module.exports = { getCachedGroupParticipantNames };
