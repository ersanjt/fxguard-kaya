'use strict';
const KEYS = ['create_customers', 'delete_customers', 'manage_whatsapp_numbers', 'create_whatsapp_groups', 'add_whatsapp_group_members', 'remove_whatsapp_group_members'];
function canGrant(user) {
    return !!user && user.isActive !== false && (['owner', 'admin'].includes(user.role) || require('./permissions').isMainAdmin(user));
}
function resolve(user, base) {
    const out = { ...base };
    for (const key of KEYS) {
        const fallback = key === 'create_customers' ? !!base.customers : key === 'delete_customers' ? !!user && (user.role === 'owner' || require('./permissions').isMainAdmin(user)) : key === 'manage_whatsapp_numbers' ? !!user && ['owner', 'admin'].includes(user.role) : false;
        out[key] = !!user && user.isActive !== false && (typeof user.permissions?.[key] === 'boolean' ? user.permissions[key] : fallback);
    }
    return out;
}
function validateChanges(actor, permissions) {
    for (const key of KEYS) {
        if (!permissions || !Object.hasOwn(permissions, key)) continue;
        if (!canGrant(actor)) return { status: 403, error: 'فقط مدیر سیستم می‌تواند دسترسی مخاطبان و گروه‌ها را تغییر دهد' };
        if (typeof permissions[key] !== 'boolean') return { status: 400, error: 'مقدار دسترسی باید روشن یا خاموش باشد' };
    }
    return null;
}
module.exports = { KEYS, canGrant, resolve, validateChanges };
