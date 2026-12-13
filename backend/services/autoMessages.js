/**
 * پیام‌های خودکار: تخصیص دپارتمان و معرفی کارمند
 * متن‌ها از WhatsappConfig خوانده می‌شوند؛ خالی = پیش‌فرض
 */
const { sendWhatsAppMessage, isCloudApiConfigured, gatewayGet } = require('../lib/gatewayClient');
const { getCustomerSendTarget } = require('../lib/phoneUtils');
const { Message, Customer, Conversation, WhatsappConfig, User, Department } = require('../models');
const logger = require('../config/logger');
const { resolveLanguageCustomer, renderAutomaticMessage, automaticMessageVariants } = require('../lib/automaticMessageLanguage');
const { getPanelSettingsKey } = require('../lib/tenantContext');
const { publishOutgoingMessage } = require('../lib/outgoingQueue');


let rabbitChannel = null;

async function languageCustomer(customer, conversation) {
    return resolveLanguageCustomer(customer, conversation, async chatId => {
        const response = await gatewayGet('/api/contacts/verified-phone?chatId=' + encodeURIComponent(chatId), { timeout: 3000 });
        return response.data;
    });
}

async function loadWhatsappConfigRow() {
    const key = getPanelSettingsKey();
    if (!key) return null;
    return WhatsappConfig.findByPk(key);
}

async function isAutoAssignmentMessagesEnabled() {
    try {
        const cfg = await loadWhatsappConfigRow();
        if (cfg) {
            return cfg.autoAssignmentMessagesEnabled !== false;
        }
        return true;
    } catch (err) {
        if (/no such column|SQLITE_ERROR|column.*does not exist/i.test(err.message)) return true;
        throw err;
    }
}

function setRabbitChannel(ch) {
    rabbitChannel = ch;
}

async function sendOutgoingAutoMessage(conversation, text) {
    try {
        const customer = await Customer.findByPk(conversation.customerId);
        if (!customer) {
            logger.warn('sendOutgoingAutoMessage: customer not found', { conversationId: conversation.id });
            return false;
        }
        const toPhone = getCustomerSendTarget(customer, conversation) || customer.phone;
        if (rabbitChannel && !isCloudApiConfigured()) {
            const sent = publishOutgoingMessage(rabbitChannel, {
                to: toPhone, message: text, conversationId: conversation.id
            });
            if (sent === false) {
                logger.warn('autoMessages: RabbitMQ queue full (backpressure), falling back to gateway', { conversationId: conversation.id });
                await sendWhatsAppMessage({ to: toPhone, message: text }, { timeout: 10000 });
            }
        } else {
            await sendWhatsAppMessage({ to: toPhone, message: text }, { timeout: 10000 });
        }
        await Message.create({
            conversationId: conversation.id,
            customerId: customer.id,
            direction: 'outgoing',
            content: text,
            type: 'text',
            isAutoReply: true,
            timestamp: new Date()
        });
        const preview = (text || '').slice(0, 120) + ((text || '').length > 120 ? '…' : '');
        const now = new Date();
        const upd = { lastMessageAt: now, lastOutgoingMessageAt: now, lastMessagePreview: preview, lastOutgoingIsAutoReply: true, unansweredAlertSentAt: null, escalatedAt: null };
        if (!conversation.firstReplyAt) upd.firstReplyAt = now;
        await conversation.update(upd);
        return true;
    } catch (err) {
        logger.error('sendOutgoingAutoMessage error', { error: err.message });
        return false;
    }
}

async function findExistingAutoMessage(conversationId, candidates) {
    for (const content of candidates) {
        const existing = await Message.findOne({ where: { conversationId, direction: 'outgoing', isAutoReply: true, content } });
        if (existing) return existing;
    }
    return null;
}

/** پیام خودکار: شما به دپارتمان X وصل شدید — فقط یک‌بار هنگام تخصیص/تغییر دپارتمان */
async function sendDeptAssignedMessage(conversation, department) {
    try {
        if (!(await isAutoAssignmentMessagesEnabled())) return;
        const conv = await Conversation.findByPk(conversation.id, { attributes: ['id', 'customerId', 'metadata', 'firstReplyAt'] });
        if (!conv) return;
        const meta = conv.metadata || {};
        const lastDeptId = meta.deptAssignedForDeptId;
        const newDeptId = department ? String(department.id) : null;
        if (lastDeptId === newDeptId && meta.deptAssignedMsgSent) return;
        const deptName = department && department.name ? department.name : 'پشتیبانی';
        const customer = await Customer.findByPk(conv.customerId);
        if (!customer) return;
        let template = null;
        try {
            const cfg = await loadWhatsappConfigRow().catch(() => null);
            if (cfg && cfg.deptAssignedMessage && String(cfg.deptAssignedMessage).trim()) {
                template = String(cfg.deptAssignedMessage).trim();
            }
        } catch (_) {}
        const localizedCustomer = await languageCustomer(customer, conv);
        const text = renderAutomaticMessage('department', localizedCustomer, conv, template, { deptName });
        if (!text) return;
        // بررسی وجود پیام مشابه (fallback برای جلوگیری از ارسال تکراری)
        const existing = await findExistingAutoMessage(conversation.id, automaticMessageVariants('department', localizedCustomer, conv, template, { deptName }));
        if (existing) return;
        if (await sendOutgoingAutoMessage(conv, text)) {
            const newMeta = { ...meta, deptAssignedMsgSent: true, deptAssignedForDeptId: newDeptId };
            await conv.update({ metadata: newMeta });
        }
    } catch (err) {
        logger.error('sendDeptAssignedMessage error', { error: err.message });
    }
}

/** پیام خودکار: معرفی کارشناس — یک‌بار هنگام شروع یا تعویض کارشناس فعال */
async function maybeSendEmployeeIntro(conversation, userId, user, department) {
    try {
        if (!(await isAutoAssignmentMessagesEnabled())) return;
        if (!userId) return;
        const conv = await Conversation.findByPk(conversation.id, {
            attributes: ['id', 'customerId', 'metadata', 'firstReplyAt'],
        });
        if (!conv) return;
        const meta = conv.metadata || {};
        const lastActive =
            meta.lastActiveOutgoingUserId != null ? String(meta.lastActiveOutgoingUserId) : null;
        const currentId = String(userId);
        if (lastActive === currentId) return;

        const name = require('../lib/outboundMessagePrefix').getUserWhatsAppSenderName(user) || 'کارشناس';
        const deptName = department && department.name ? department.name : 'پشتیبانی';
        const customer = await Customer.findByPk(conv.customerId);
        if (!customer) return;
        let template = null;
        try {
            const cfg = await loadWhatsappConfigRow().catch(() => null);
            if (cfg && cfg.employeeIntroMessage && String(cfg.employeeIntroMessage).trim()) {
                template = String(cfg.employeeIntroMessage).trim();
            }
        } catch (_) {}
        const localizedCustomer = await languageCustomer(customer, conv);
        const text = renderAutomaticMessage('employee', localizedCustomer, conv, template, { name, deptName });
        if (!text) return;
        const existing = await findExistingAutoMessage(conv.id, automaticMessageVariants('employee', localizedCustomer, conv, template, { name, deptName }));
        if (existing) {
            await conv.update({ metadata: { ...meta, lastActiveOutgoingUserId: currentId } });
            return;
        }
        if (await sendOutgoingAutoMessage(conv, text)) {
            await conv.update({ metadata: { ...meta, lastActiveOutgoingUserId: currentId } });
        }
    } catch (err) {
        logger.error('maybeSendEmployeeIntro error', { error: err.message });
    }
}

/** پیام خودکار: گفتگوی شما پایان یافت — یک‌بار هنگام بسته/حل‌شدن مکالمه */
async function sendConversationEndedMessage(conversationId) {
    try {
        if (!(await isAutoAssignmentMessagesEnabled())) return;
        const conv = await Conversation.findByPk(conversationId, {
            include: [{ model: Department, as: 'department', required: false }],
        });
        if (!conv || !conv.customerId) return;
        const meta = conv.metadata || {};
        // جلوگیری از ارسال تکراری در همان چرخه‌ی بسته‌شدن
        if (meta.endedNotifiedAt) return;

        let handler = null;
        if (conv.assignedTo) {
            handler = await User.findByPk(conv.assignedTo, {
                include: [{ model: Department, as: 'department', required: false }],
            }).catch(() => null);
        }
        const name = (handler && require('../lib/outboundMessagePrefix').getUserWhatsAppSenderName(handler)) || 'کارشناس';
        const deptName =
            (conv.department && conv.department.name) ||
            (handler && handler.department && handler.department.name) ||
            'پشتیبانی';

        const customer = await Customer.findByPk(conv.customerId);
        if (!customer) return;
        let template = null;
        try {
            const cfg = await loadWhatsappConfigRow().catch(() => null);
            if (cfg && cfg.conversationEndedMessage && String(cfg.conversationEndedMessage).trim()) {
                template = String(cfg.conversationEndedMessage).trim();
            }
        } catch (_) {}
        const localizedCustomer = await languageCustomer(customer, conv);
        const text = renderAutomaticMessage('ended', localizedCustomer, conv, template, { name, deptName });
        if (!text) return;

        if (await sendOutgoingAutoMessage(conv, text)) {
            await conv.update({ metadata: { ...meta, endedNotifiedAt: new Date().toISOString() } });
        }
    } catch (err) {
        logger.error('sendConversationEndedMessage error', { error: err.message });
    }
}

/** هنگام بازشدن مجدد مکالمه، پرچم پایان را پاک کن تا دفعه بعد دوباره ارسال شود */
async function clearConversationEndedFlag(conversationId) {
    try {
        const conv = await Conversation.findByPk(conversationId, { attributes: ['id', 'metadata'] });
        if (!conv) return;
        const meta = conv.metadata || {};
        if (!meta.endedNotifiedAt) return;
        const newMeta = { ...meta };
        delete newMeta.endedNotifiedAt;
        await conv.update({ metadata: newMeta });
    } catch (err) {
        logger.error('clearConversationEndedFlag error', { error: err.message });
    }
}

module.exports = {
    setRabbitChannel,
    sendOutgoingAutoMessage,
    sendDeptAssignedMessage,
    maybeSendEmployeeIntro,
    sendConversationEndedMessage,
    clearConversationEndedFlag
};
