/** WhatsApp message actions are explicit, revocable grants, including for owners.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see docs/CODEBASE-MAP.md
 */
'use strict';
const KEYS = ['edit_whatsapp_messages', 'revoke_whatsapp_messages'];
function canGrant(user) {
    return !!user && user.isActive !== false &&
        (['owner', 'admin'].includes(user.role) || require('./permissions').isMainAdmin(user));
}
function resolve(user, permissions) {
    const out = { ...permissions };
    for (const key of KEYS) out[key] = !!user && user.permissions?.[key] === true;
    return out;
}
function validateChanges(actor, permissions) {
    for (const key of KEYS) {
        if (!permissions || !Object.prototype.hasOwnProperty.call(permissions, key)) continue;
        if (!canGrant(actor)) return { status: 403, error: 'فقط مدیر سیستم می‌تواند دسترسی اصلاح پیام را تغییر دهد' };
        if (typeof permissions[key] !== 'boolean') return { status: 400, error: 'دسترسی اصلاح پیام باید روشن یا خاموش باشد' };
    }
    return null;
}
function sanitizeOutboundMetadata(metadata) {
    const safe = metadata && typeof metadata === 'object' ? { ...metadata } : {};
    for (const key of ['waMutation', 'waRevokedForEveryone', 'waEditedAt', 'waEditedBy', 'waSerializedId', 'waNumberId', 'customerWaText', 'replyTo', 'deliveryState']) delete safe[key];
    return safe;
}
module.exports = { KEYS, canGrant, resolve, validateChanges, sanitizeOutboundMetadata };
