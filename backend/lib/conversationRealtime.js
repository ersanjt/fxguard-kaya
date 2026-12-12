'use strict';

/**
 * ارسال رویداد سوکت مکالمه فقط به کاربرانی که به آن مکالمه دسترسی دارند.
 */
async function emitNewMessageToAuthorized(io, conversation, payload, eventName = 'new_message', recipientUserId = null) {
    if (!io || !payload || !conversation) return;
    let sockets;
    try {
        sockets = await io.fetchSockets();
        if (recipientUserId) sockets = sockets.filter(s => String(s.userId) === String(recipientUserId));
    } catch (_) {
        return;
    }
    const { canAccessConversationAsync } = require('./conversationAccess');
    const { User } = require('../models');
    const { Op } = require('sequelize');
    const { acceptsSocketUser } = require('./socketConversationAccess');
    const { sameTenant } = require('./tenantContext');
    const { redactMessagePhones } = require('./customerPhoneVisibility');
    // One fresh query per broadcast, not one query per connected staff member.
    let users;
    try {
        users = await User.findAll({
            where: { id: { [Op.in]: [...new Set(sockets.map(s => s.userId).filter(Boolean))] } },
            skipTenantScope: true,
        });
    } catch (_) {
        return; // Fail closed if current permissions cannot be read.
    }
    const current = new Map(users.map(u => [String(u.id), u]));
    await Promise.all(
        sockets.map(async (s) => {
            const user = current.get(String(s.userId));
            if (!acceptsSocketUser(s, user)) return;
            // سوکت سازمان دیگر هرگز رویداد این مکالمه را نگیرد
            if (!sameTenant(s.tenantId, conversation.tenantId)) return;
            try {
                if (await canAccessConversationAsync(user, s.userId, conversation)) {
                    const safePayload = payload.message
                        ? { ...payload, message: redactMessagePhones(payload.message, user) }
                        : redactMessagePhones(payload, user);
                    s.emit(eventName, safePayload);
                }
            } catch (_) {
                /* ignore per-socket access errors */
            }
        })
    );
}

module.exports = { emitNewMessageToAuthorized };
