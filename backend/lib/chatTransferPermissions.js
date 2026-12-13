'use strict';
const KEYS = ['export_chat_history', 'import_chat_history'];
function canGrant(user) {
    return require('./contactGroupPermissions').canGrant(user);
}
function resolve(user, base) {
    const result = { ...base };
    for (const key of KEYS) result[key] = !!user && user.isActive !== false && user.permissions?.[key] === true;
    return result;
}
function validateChanges(actor, permissions) {
    for (const key of KEYS) {
        if (!permissions || !Object.hasOwn(permissions, key)) continue;
        if (!canGrant(actor)) return { status: 403, error: 'فقط مدیر سیستم می‌تواند دسترسی انتقال تاریخچه را تغییر دهد' };
        if (typeof permissions[key] !== 'boolean') return { status: 400, error: 'مقدار دسترسی معتبر نیست' };
    }
    return null;
}
module.exports = { KEYS, canGrant, resolve, validateChanges };
