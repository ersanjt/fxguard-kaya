'use strict';

// Classify protocol events by type and group identity, never by their text.
// Kept identical in backend/lib and gateway/src for independently built images.
function isGroupSystemEvent(message) {
    const types = [
        'gp2',
        'group_notification',
        'notification',
        'notification_template',
        'groups_v4_invite',
    ];
    if (!types.includes(String(message?.type || '').toLowerCase())) return false;
    const jid = (value) => (typeof value === 'string' ? value : value?._serialized || '');
    return (
        message?.chat?.isGroup === true ||
        [message?.chat?.id, message?.chatId, message?.from, message?.to, message?.id?.remote].some(
            (value) => /@g\.us$/i.test(jid(value))
        )
    );
}

module.exports = { isGroupSystemEvent };
