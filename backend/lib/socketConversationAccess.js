'use strict';

const { User, Department } = require('../models');
const { sameTenant } = require('./tenantContext');
const { canAccess } = require('./permissions');
const { tokenVersionOf } = require('./staffSession');

function acceptsSocketUser(socket, user) {
    if (!user || !user.isActive || !sameTenant(socket.tenantId, user.tenantId)) return false;
    const version = socket.authTokenVersion ?? tokenVersionOf(socket.user);
    if (Number(version) !== tokenVersionOf(user)) return false;
    if (socket.authExpiresAt && Date.now() >= socket.authExpiresAt) return false;
    return canAccess(user, 'conversations');
}

async function loadCurrentSocketUser(socket) {
    if (!socket || !socket.userId) return null;
    const user = await User.findByPk(socket.userId, {
        skipTenantScope: true,
        include: [{ model: Department, as: 'department', required: false }],
    });
    return acceptsSocketUser(socket, user) ? user : null;
}

module.exports = { acceptsSocketUser, loadCurrentSocketUser };
