const fs = require('fs');
const fsPromises = require('fs').promises;
const path = require('path');
const { Message, Conversation, Customer } = require('../models');
const { Op } = require('sequelize');
const { logActivity } = require('../services/activityLog');
const { sendWhatsAppMessage } = require('../lib/gatewayClient');
const { getCustomerSendTarget } = require('../lib/phoneUtils');
const { validateOutboundSender, applyStaffSignatureToOutboundText, buildStaffMediaCaption, buildForwardOutboundText, buildStaffVoiceIntroText } = require('./outboundMessagePrefix');
const { getWhatsappConnectionConfig } = require('./whatsappConnectionLoader');
const {
    shouldSendViaTemplate,
    buildTemplatePayload,
    outsideSessionErrorMessage,
    isWithinCloudSessionWindow,
    getOutboundTemplateName,
} = require('./whatsappOutboundPolicy');
const {
    ensureVoiceFormat,
    isWhatsAppVoiceMime,
    WHATSAPP_VOICE_MIME,
    WHATSAPP_VOICE_FILENAME,
} = require('../lib/audioConverter');
const { inboxPreviewFromOutgoing } = require('./conversationPreview');

/** نه 502: Cloudflare پاسخ 502/504 مبدأ را با صفحهٔ خودش عوض می‌کند و متن خطای ما به کاربر نمی‌رسد. */
const DELIVERY_FAILED_STATUS = 422;

const MIME_FROM_EXT = {
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.txt': 'text/plain',
    '.csv': 'text/csv',
    '.zip': 'application/zip',
    '.rar': 'application/x-rar-compressed',
    '.7z': 'application/x-7z-compressed',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.apk': 'application/vnd.android.package-archive',
    '.ipa': 'application/octet-stream',
};

function inferMimeFromFilename(filename, given) {
    const g = String(given || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
    if (g && g !== 'application/octet-stream' && g !== 'binary/octet-stream') return given;
    const ext = path.extname(String(filename || '')).toLowerCase();
    return MIME_FROM_EXT[ext] || given || 'application/octet-stream';
}

function resolveUploadFilePath(uploadsDir, relUnderUploads) {
    let rel = String(relUnderUploads || '').replace(/^\/+/, '');
    if (!rel || rel.includes('..')) return null;
    try {
        rel = decodeURIComponent(rel);
    } catch (_) {
        /* keep raw */
    }
    if (rel.includes('..')) return null;
    const resolvedRoot = path.resolve(uploadsDir) + path.sep;
    const resolvedFile = path.resolve(uploadsDir, rel);
    if (resolvedFile !== path.resolve(uploadsDir) && !resolvedFile.startsWith(resolvedRoot)) return null;
    return resolvedFile;
}

async function ensureLiveConversationForOutbound(conversation) {
    if (!conversation || !conversation.customerId) return null;
    if (conversation.status !== 'archived' && !conversation.isHiddenFromStaff) {
        return conversation;
    }
    const include = [
        { model: Customer, as: 'customer' },
        { model: require('../models').Department, as: 'department', required: false },
    ];
    let live = await Conversation.findOne({
        where: {
            customerId: conversation.customerId,
            status: { [Op.notIn]: ['closed', 'archived'] },
            isHiddenFromStaff: false,
        },
        include,
        order: [['updatedAt', 'DESC']],
    });
    if (!live) {
        const meta = { ...(conversation.metadata || {}), continuedFrom: conversation.id };
        live = await Conversation.create({
            customerId: conversation.customerId,
            status: 'open',
            priority: conversation.priority || 'normal',
            source: conversation.source || 'whatsapp',
            isHiddenFromStaff: false,
            departmentId: conversation.departmentId || null,
            assignedTo: conversation.assignedTo || null,
            branchId: conversation.branchId || null,
            metadata: meta,
        });
        live = await Conversation.findByPk(live.id, { include });
    }
    if (live && live.customer && live.customer.isRestrictedFromStaff) {
        await live.customer.update({ isRestrictedFromStaff: false });
        await live.customer.reload();
    }
    return live;
}

/**
 * ارسال پیام خروجی به مشتری (متن/مدیا) و همگام‌سازی با واتساپ.
 * @returns {{ msg, error?: string, status?: number }}
 */
async function deliverOutboundConversationMessage(req, conversation, { content, media, replyTo, metadata, skipIntro }) {
    let providerReplyTo = replyTo;
    let replyNumberId = null;
    let replyReference = null;
    if (!conversation || !conversation.customer) {
        return { msg: null, error: 'مشتری مکالمه یافت نشد', status: 404 };
    }
    if (replyTo != null) {
        if (typeof replyTo !== 'string' || !replyTo || replyTo.length > 512 || /\s/.test(replyTo)) {
            return { msg: null, error: 'شناسه پیام مورد پاسخ معتبر نیست.', status: 400 };
        }
        const original = await Message.findOne({ where: { conversationId: conversation.id, whatsappId: replyTo } });
        if (!original || original.metadata?.waRevokedForEveryone) {
            return { msg: null, error: 'پیام مورد پاسخ در همین مکالمه پیدا نشد یا حذف شده است؛ پیامی ارسال نشد.', status: 400 };
        }
        providerReplyTo = original.metadata?.waSerializedId || original.whatsappId;
        replyNumberId = original.metadata?.waNumberId || null;
        replyReference = { messageId: original.id, whatsappId: original.whatsappId };
    }
    if (conversation.status === 'archived' || conversation.isHiddenFromStaff) {
        const live = await ensureLiveConversationForOutbound(conversation);
        if (!live) {
            return { msg: null, error: 'امکان ارسال پیام به مکالمه آرشیو شده وجود ندارد.', status: 400 };
        }
        conversation = live;
    }
    const text = content || '';
    if (!text && !media) {
        return { msg: null, error: 'متن پیام یا فایل الزامی است', status: 400 };
    }

    const isForwarded = !!(metadata && metadata.forwardedFrom);
    const { User, Department } = require('../models');
    let senderUser = null;
    let senderDept = null;
    if (req.userId) {
        senderUser = await User.findByPk(req.userId, {
            include: [{ model: Department, as: 'department', required: false }],
        });
        // دپارتمان و نام همان کاربری که الان پیام می‌فرستد (نه لزوماً دپارتمان مکالمه)
        senderDept = (senderUser && senderUser.department) || conversation.department || null;
        const senderCheck = validateOutboundSender(senderUser);
        if (!senderCheck.ok) {
            return { msg: null, error: senderCheck.error, status: 400 };
        }
    }

    // پیام معرفی کارشناس: یک‌بار قبل از اولین پیامِ هر کارشناس به مشتری اطلاع می‌دهد
    // با کدام کارشناس/دپارتمان در حال گفتگوست (و هنگام تغییر کارشناس دوباره ارسال می‌شود).
    if (req.userId && !isForwarded && !skipIntro) {
        try {
            const { maybeSendEmployeeIntro } = require('../services/autoMessages');
            await maybeSendEmployeeIntro(conversation, req.userId, senderUser, senderDept);
        } catch (_) {}
    }

    const proto = req.get('x-forwarded-proto') || req.protocol;
    const host = req.get('host') || '';
    const baseUrl = process.env.BACKEND_PUBLIC_URL || (proto + '://' + host);
    let mediaUrl = null;
    let msgType = media?.type || 'text';
    let hasMedia = false;
    let mediaData = null;
    if (media && (media.url || media.filename)) {
        hasMedia = true;
        const { tenantUploadUrl } = require('./tenantUploads');
        const relPath =
            media.url ||
            tenantUploadUrl(media.filename) ||
            null;
        if (!relPath) {
            return {
                msg: null,
                error: 'سازمان پنل برای پیوست مشخص نیست',
                status: 400,
            };
        }
        if (relPath.startsWith('http')) {
            mediaUrl = relPath;
        } else {
            const root = (process.env.BACKEND_PUBLIC_URL && process.env.BACKEND_PUBLIC_URL.replace(/\/$/, '')) || baseUrl.replace(/\/$/, '');
            mediaUrl = root + (relPath.startsWith('/') ? relPath : '/' + relPath);
        }
        const mime = inferMimeFromFilename(media.filename || media.name, media.mimetype || '');
        if (mime.startsWith('image/')) msgType = 'image';
        else if (mime.startsWith('video/')) msgType = 'video';
        else if (mime.startsWith('audio/')) msgType = 'audio';
        else if (media.type && ['image', 'video', 'audio', 'document'].includes(media.type)) msgType = media.type;
        else msgType = 'document';
        mediaData = { url: relPath, filename: media.filename || media.name, mimetype: mime || media.mimetype };
    }

    const isVoiceNoteEarly =
        (media?.type === 'audio' || media?.sendAsVoice === true)
        || (media?.mimetype || '').startsWith('audio/');

    let waCaption;
    if (isForwarded) {
        waCaption = buildForwardOutboundText(senderUser, text, metadata.forwardedFrom);
    } else if (hasMedia && !text.trim() && !isVoiceNoteEarly) {
        waCaption = buildStaffMediaCaption(senderUser, msgType, text);
    } else {
        waCaption = applyStaffSignatureToOutboundText(senderUser, text);
    }
    const voiceIntroLine =
        hasMedia && isVoiceNoteEarly && senderUser
            ? buildStaffVoiceIntroText(senderUser, isForwarded ? metadata.forwardedFrom : null)
            : null;

    // Correction receipts and provider identities are server-owned, never supplied by a sender.
    const msgMeta = require('./messageActionPermissions').sanitizeOutboundMetadata(metadata);
    msgMeta.sendSource = 'crm_panel';
    if (replyReference) msgMeta.replyTo = replyReference;
    if (waCaption && waCaption !== text) msgMeta.customerWaText = waCaption;
    if (voiceIntroLine) msgMeta.staffVoiceIntro = voiceIntroLine;
    const msg = await Message.create({
        conversationId: conversation.id,
        customerId: conversation.customerId,
        userId: req.userId,
        direction: 'outgoing',
        content: text || (hasMedia ? (media.filename || media.name || '') : ''),
        type: msgType,
        hasMedia,
        mediaData,
        metadata: msgMeta,
        timestamp: new Date(),
    });

    const preview = inboxPreviewFromOutgoing({
        text,
        hasMedia,
        isVoice: isVoiceNoteEarly,
        msgType,
        filename: media && (media.filename || media.name),
    });
    const now = new Date();
    const updateData = {
        lastMessageAt: now,
        lastOutgoingMessageAt: now,
        lastOutgoingIsAutoReply: false,
        lastMessagePreview: preview,
        unreadCount: 0,
        unansweredAlertSentAt: null,
        escalatedAt: null,
    };
    if (!conversation.firstReplyAt) updateData.firstReplyAt = now;
    if (!conversation.branchId && req.user && req.user.branchId) updateData.branchId = req.user.branchId;
    if (req.userId) {
        const meta = conversation.metadata && typeof conversation.metadata === 'object'
            ? { ...conversation.metadata }
            : {};
        meta.lastActiveOutgoingUserId = String(req.userId);
        updateData.metadata = meta;
    }
    // Do not clear unread/response alerts before the provider confirms acceptance.

    if (hasMedia && mediaData && conversation.customerId) {
        try {
            const { CustomerDocument } = require('../models');
            if (CustomerDocument) {
                const mime = mediaData.mimetype || '';
                let fType = 'other';
                if (mime.startsWith('image/')) fType = 'image';
                else if (mime.startsWith('video/')) fType = 'video';
                else if (mime.startsWith('audio/')) fType = 'audio';
                else if (mime.includes('pdf') || mime.includes('word') || mime.includes('excel') || mime.includes('text') || mime.includes('spreadsheet') || mime.includes('presentation')) fType = 'document';
                await CustomerDocument.create({
                    customerId: conversation.customerId,
                    title: mediaData.filename || 'فایل ارسالی',
                    category: 'media',
                    filePath: mediaData.url || '',
                    fileName: mediaData.filename || 'file',
                    mimeType: mime,
                    fileType: fType,
                    source: 'conversation',
                    messageId: msg.id,
                    conversationId: conversation.id,
                    uploadedBy: req.userId,
                });
            }
        } catch (_) {}
    }

    const toPhone = getCustomerSendTarget(conversation.customer, conversation) || conversation.customer.phone;
    if (!toPhone) {
        await msg.update({ status: 'failed' });
        return { msg, error: 'شماره تلفن مشتری معتبر نیست. لطفاً در پروفایل مشتری شماره را با فرمت صحیح وارد کنید.', status: 400 };
    }

    const isVoiceNote =
        msgType === 'audio' || media?.sendAsVoice === true || media?.type === 'audio';
    const payload = { to: toPhone, message: waCaption };
    if (hasMedia && media && (media.url || media.filename)) {
        const relPath = (mediaData && mediaData.url) || media.url || null;
        if (!relPath) {
            await msg.update({ status: 'failed' });
            return { msg, error: 'سازمان پنل برای پیوست مشخص نیست', status: 400 };
        }
        const uploadsDir = path.join(__dirname, '..', 'uploads');
        const relUnderUploads = String(relPath.replace(/^\/uploads\/?/, '') || media.filename || media.name || 'file').replace(/^\/+/, '');
        let readPath = resolveUploadFilePath(uploadsDir, relUnderUploads);
        let sendMimetype = inferMimeFromFilename(
            media.filename || media.name,
            media.mimetype || 'application/octet-stream'
        );
        let sendFilename = media.filename || media.name || path.basename(relUnderUploads) || 'file';
        if (!relPath.startsWith('http') && readPath && fs.existsSync(readPath)) {
            try {
                if (isVoiceNote) {
                    const converted = await ensureVoiceFormat(readPath, sendMimetype, sendFilename);
                    readPath = converted.filePath;
                    sendMimetype = converted.mimetype;
                    sendFilename = converted.filename;
                    if (!isWhatsAppVoiceMime(sendMimetype)) {
                        await msg.update({ status: 'failed' });
                        return {
                            msg,
                            error: 'پیام صوتی به فرمت قابل پخش در واتساپ تبدیل نشد. ffmpeg را روی سرور بررسی کنید.',
                            status: DELIVERY_FAILED_STATUS,
                        };
                    }
                    const { publicUrlFromAbsolutePath } = require('./tenantUploads');
                    const playbackRel =
                        publicUrlFromAbsolutePath(readPath) ||
                        '/uploads/' + path.basename(readPath);
                    const playbackMedia = {
                        url: playbackRel,
                        filename: converted.filename,
                        mimetype: 'audio/ogg',
                    };
                    await msg.update({ mediaData: playbackMedia, type: 'audio', hasMedia: true });
                    mediaData = playbackMedia;
                    const root = (process.env.BACKEND_PUBLIC_URL && process.env.BACKEND_PUBLIC_URL.replace(/\/$/, '')) || baseUrl.replace(/\/$/, '');
                    mediaUrl = root + playbackRel;
                }
                const fileStat = await fsPromises.stat(readPath);
                const mediaPayload = {
                    mimetype: sendMimetype,
                    filename: sendFilename,
                };
                if (fileStat.size > 2 * 1024 * 1024) {
                    mediaPayload.localPath = readPath;
                } else {
                    mediaPayload.data = (await fsPromises.readFile(readPath)).toString('base64');
                }
                payload.media = mediaPayload;
                if (isVoiceNote) {
                    payload.media.sendAsVoice = true;
                    payload.media.mimetype = WHATSAPP_VOICE_MIME;
                    payload.media.filename = WHATSAPP_VOICE_FILENAME;
                } else if (
                    sendMimetype === 'image/webp' &&
                    /sticker/i.test(String(sendFilename || ''))
                ) {
                    payload.media.sendAsSticker = true;
                } else if (msgType === 'document') {
                    payload.media.sendAsDocument = true;
                }
                if (mediaData) {
                    mediaData = { ...mediaData, size: fileStat.size };
                    await msg.update({ mediaData });
                }
            } catch (readErr) {
                if (isVoiceNote) {
                    await msg.update({ status: 'failed' });
                    return {
                        msg,
                        error:
                            'پیام صوتی آماده ارسال نشد: ' +
                            (readErr.message || 'خطا در خواندن یا تبدیل فایل'),
                        status: DELIVERY_FAILED_STATUS,
                    };
                }
                if (mediaUrl) {
                    payload.media = {
                        url: mediaUrl,
                        mimetype: sendMimetype || media.mimetype || '',
                        filename: sendFilename,
                    };
                    if (msgType === 'document') payload.media.sendAsDocument = true;
                }
            }
        } else if (mediaUrl) {
            if (isVoiceNote) {
                await msg.update({ status: 'failed' });
                return {
                    msg,
                    error: 'فایل صوتی روی سرور یافت نشد — ارسال ویس از URL پشتیبانی نمی‌شود.',
                    status: DELIVERY_FAILED_STATUS,
                };
            }
            payload.media = {
                url: mediaUrl,
                mimetype: sendMimetype || media.mimetype || '',
                filename: sendFilename,
            };
            if (msgType === 'document') payload.media.sendAsDocument = true;
            await msg.update({ status: 'failed' });
            return { msg, error: 'فایل برای ارسال یافت نشد.', status: DELIVERY_FAILED_STATUS };
        }
        // PTT must not carry staff prefix as caption (would break download on recipient phones)
        if (isVoiceNote) payload.message = '';
    }
    if (providerReplyTo) payload.replyTo = providerReplyTo;

    const connCfg = await getWhatsappConnectionConfig();
    const cloudActive = connCfg.cloudEnabled !== false
        && connCfg.cloudAccessToken
        && connCfg.cloudPhoneNumberId
        && connCfg.connectionMode !== 'gateway';

    if (cloudActive && !hasMedia && !payload.templateName) {
        if (shouldSendViaTemplate(conversation, connCfg, { hasMedia })) {
            const tplPayload = buildTemplatePayload(payload, waCaption || text, connCfg);
            if (tplPayload) {
                Object.assign(payload, tplPayload);
                const meta = { ...(msg.metadata || {}), sentViaTemplate: true, templateName: tplPayload.templateName };
                await msg.update({ metadata: meta });
            }
        } else if (!isWithinCloudSessionWindow(conversation)) {
            const blockMsg = outsideSessionErrorMessage(connCfg);
            const gatewayCanSend = connCfg.gatewayEnabled !== false && connCfg.connectionMode !== 'cloud';
            if (blockMsg && !gatewayCanSend) {
                await msg.update({ status: 'failed' });
                return { msg, error: blockMsg, status: 400 };
            }
        }
    }

    let providerAccepted = false;
    try {
        // خط «نام: 🎤» را به واتساپ نفرست. اگر خود ویس خطا بدهد فقط همین ایموجی برای مشتری می‌ماند.
        // فقط وقتی مسیر ارسال واقعاً Gateway است، ready را از قبل چک کن
        const toStr = String(toPhone || '');
        const { isLikelyWhatsAppLid, isGroupJid } = require('../lib/phoneUtils');
        const forceGateway =
            isGroupJid(toStr) || isLikelyWhatsAppLid(toStr) || /@lid\b/i.test(toStr);
        const cloudOk =
            connCfg.cloudEnabled !== false &&
            connCfg.cloudAccessToken &&
            connCfg.cloudPhoneNumberId &&
            connCfg.connectionMode !== 'gateway';
        const willUseGateway =
            connCfg.gatewayEnabled !== false &&
            (forceGateway || connCfg.connectionMode === 'gateway' || !cloudOk);

        if (willUseGateway) {
            const { gatewayGet } = require('../lib/gatewayClient');
            try {
                const st = await gatewayGet('/api/status', { timeout: 4000 });
                const ready = !!(st?.data?.whatsapp || st?.data?.status === 'ready');
                if (!ready) {
                    await msg.update({ status: 'failed' });
                    return {
                        msg,
                        error:
                            'واتساپ Gateway آماده نیست (وضعیت: ' +
                            String(st?.data?.status || 'disconnected') +
                            '). از تنظیمات واتساپ اتصال/QR را برقرار کنید.',
                        status: 503,
                    };
                }
            } catch (stErr) {
                await msg.update({ status: 'failed' });
                return {
                    msg,
                    error:
                        'به Gateway واتساپ وصل نشد (' +
                        (stErr?.code || stErr?.message || 'unreachable') +
                        '). سرویس crm-gateway-kaya و GATEWAY_URL را بررسی کنید.',
                    status: 503,
                };
            }
        }
        // باید از timeout ارسال Gateway (~45s) بیشتر باشد تا خطای واقعی برگردد نه abort خالی
        const gwRes = await sendWhatsAppMessage(payload, {
            timeout: payload.media ? 130000 : 55000,
            replyNumberId,
        });
        const waId = gwRes?.data?.messageId;
        if (!waId) {
            const error = new Error('Provider acknowledgement has no message identifier');
            error.code = 'DELIVERY_UNKNOWN';
            throw error;
        }
        providerAccepted = true;
        const updateFields = { status: 'sent' };
        if (waId) updateFields.whatsappId = waId;
        updateFields.metadata = { ...(msg.metadata || {}), deliveryState: 'sent', waSerializedId: gwRes?.data?.serializedId || null,
            waNumberId: gwRes?.data?.viaNumberId || null };
        if (gwRes?.data?.viaTemplate) {
            updateFields.metadata = {
                ...(updateFields.metadata || msg.metadata || {}),
                sentViaTemplate: true,
                templateName: payload.templateName || getOutboundTemplateName(connCfg),
            };
        }
        await msg.update(updateFields);

        const returnedChatId = gwRes?.data?.chatId;
        if (returnedChatId && conversation.customer) {
            try {
                const { isLikelyWhatsAppLid, extractDigits } = require('../lib/phoneUtils');
                if (isLikelyWhatsAppLid(returnedChatId) || /@lid$/i.test(String(returnedChatId))) {
                    const lidDigits = extractDigits(returnedChatId);
                    if (lidDigits) {
                        const cf = { ...(conversation.customer.customFields || {}), whatsappLid: lidDigits };
                        await conversation.customer.update({ customFields: cf });
                        conversation.customer.customFields = cf;
                        const meta = {
                            ...(conversation.metadata || {}),
                            whatsappLid: lidDigits,
                            whatsappChatId: String(returnedChatId),
                        };
                        await conversation.update({ metadata: meta });
                        conversation.metadata = meta;
                    }
                } else {
                    const meta = { ...(conversation.metadata || {}), whatsappChatId: String(returnedChatId) };
                    await conversation.update({ metadata: meta });
                    conversation.metadata = meta;
                }
            } catch (_) {}
        }
    } catch (gwErr) {
        if (providerAccepted || require('./deliveryOutcome').isAmbiguousDeliveryError(gwErr)) {
            try {
                await msg.update({ status: 'pending', metadata: { ...(msg.metadata || {}), deliveryState: 'unknown' } });
            } catch (_) {
                require('../config/logger').warn('Could not persist uncertain delivery outcome', { messageId: msg.id });
            }
            return {
                msg, code: 'DELIVERY_UNKNOWN', status: DELIVERY_FAILED_STATUS,
                error: 'نتیجهٔ ارسال هنوز مشخص نیست. برای جلوگیری از پیام تکراری دوباره ارسال نکنید؛ ابتدا وضعیت پیام را بررسی کنید.',
            };
        }
        let errMsg = gwErr?.response?.data?.error || gwErr?.message || 'خطا در ارسال به واتساپ';
        if (typeof errMsg !== 'string') errMsg = String(errMsg?.message || errMsg || 'خطا در ارسال به واتساپ');
        if (gwErr?.code === 'ECONNREFUSED' || gwErr?.code === 'ENOTFOUND') {
            errMsg = 'Gateway واتساپ روشن نیست یا آدرس GATEWAY_URL اشتباه است';
        } else if (gwErr?.code === 'ECONNABORTED' || /timeout/i.test(errMsg)) {
            errMsg = 'زمان ارسال به Gateway تمام شد. وضعیت واتساپ (ready) را بررسی کنید';
        } else if (/not ready/i.test(errMsg)) {
            errMsg = 'واتساپ Gateway آماده نیست. ابتدا QR را اسکن کنید یا اتصال را برقرار کنید';
        }
        if (errMsg.includes('Invalid or unsafe media URL') || errMsg.includes('media URL')) {
            errMsg += ' — برای پیام صوتی/فایل، در Gateway: MEDIA_ALLOW_LOCALHOST=true یا MEDIA_URL_WHITELIST تنظیم کنید؛ در Backend: BACKEND_PUBLIC_URL را به آدرسی که Gateway به آن دسترسی دارد تنظیم کنید.';
        }
        await msg.update({ status: 'failed', metadata: { ...(msg.metadata || {}), deliveryState: 'failed' } });
        return { msg, error: 'پیام در پنل ذخیره شد اما به واتساپ ارسال نشد: ' + errMsg, status: DELIVERY_FAILED_STATUS };
    }

    try {
        if (updateData.metadata) updateData.metadata = { ...(conversation.metadata || {}), lastActiveOutgoingUserId: String(req.userId) };
        await conversation.update(updateData);
        await logActivity({
            userId: req.userId,
            branchId: req.user.branchId || conversation.branchId,
            departmentId: req.user.departmentId || conversation.departmentId,
            action: 'message_sent',
            entityType: 'message',
            entityId: msg.id,
            customerId: conversation.customerId,
            summary: `پیام به مشتری ${conversation.customer.phone || conversation.customerId}`,
            metadata: {
                conversationId: conversation.id,
                contentLength: (text || '').length,
                hasMedia: !!hasMedia,
                forwarded: !!(metadata && metadata.forwardedFrom),
                forwardedTo: metadata && metadata.forwardedTo ? metadata.forwardedTo : undefined,
                mediaType: hasMedia ? msgType : undefined,
            },
        });
    } catch (_) {
        // A derived inbox/audit update must not turn an accepted send into a retryable failure.
        require('../config/logger').warn('Post-send conversation update failed', { messageId: msg.id });
    }
    return { msg, conversationId: conversation.id };
}

module.exports = { deliverOutboundConversationMessage, ensureLiveConversationForOutbound };
