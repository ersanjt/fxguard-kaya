const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const models = require('../models');
const { sequelize, Customer, Conversation, Message, CustomerNote, CustomerDocument, User, ActivityLog, Department, Transaction, CashBox, BankAccount, Tag } = models;
const { loadCustomerFields, mergeCustomerCustomFields } = require('../lib/customerFields');
const { logActivity } = require('../services/activityLog');
const { Op } = require('sequelize');
const { getAccessibleCustomerIds, canAccessCustomer } = require('../lib/customerAccess');
const { normalizePhone, isGroupJid } = require('../lib/phoneUtils');
const { isValidUUID, parsePagination, safeString } = require('../lib/validation');
const { persistRemoteAvatarIfNeeded } = require('../lib/customerAvatar');
const { getCustomerAvatar } = require('./customerAvatar');
const { redactCustomerPhone } = require('../lib/customerPhoneVisibility');
const { ensureTenantUploadDir, tenantUploadUrl } = require('../lib/tenantUploads');
const { buildCustomerSearchWhere } = require('../lib/customerSearch');
const { canViewCustomerPhone } = require('../lib/permissions');

// آپلود اسناد مشتری — داخل پوشهٔ همان سازمان
const docStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        try {
            const id = req.params.id || 'tmp';
            cb(null, ensureTenantUploadDir(path.join('customers', id)));
        } catch (e) {
            cb(e);
        }
    },
    filename: (req, file, cb) => {
        const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
        cb(null, Date.now() + '_' + safe);
    }
});
const BLOCKED_EXTS = ['.php', '.asp', '.exe', '.bat', '.sh', '.js', '.html', '.htaccess'];
const docUpload = multer({
    storage: docStorage,
    limits: { fileSize: 30 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (BLOCKED_EXTS.includes(ext)) return cb(new Error('نوع فایل مجاز نیست'));
        cb(null, true);
    }
});

router.get('/', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        try {
            const { ensureLegacyCutover } = require('../services/legacyCrmLockdown');
            await ensureLegacyCutover(null, { reason: 'customers_list' });
        } catch (_) {}
        try {
            const { ensureDuplicateIdentityRepair } = require('../lib/whatsappCustomerIdentity');
            await ensureDuplicateIdentityRepair();
        } catch (_) {}
        const { page = 1, limit = 100, search, status } = req.query;
        const { page: p, limit: l, offset } = parsePagination(page, limit, 200);
        const customerIds = await getAccessibleCustomerIds(req, {
            includeRestricted:
                req.query.includeRestricted === '1' ||
                req.query.includeRestricted === 'true' ||
                req.query.restrictedOnly === '1' ||
                req.query.restrictedOnly === 'true',
        });
        const where = {};
        if (req.query.restrictedOnly === '1' || req.query.restrictedOnly === 'true') {
            if (!(req.canViewHiddenConversations && req.canViewHiddenConversations())) {
                return res.status(403).json({ error: 'دسترسی ندارید' });
            }
            where.isRestrictedFromStaff = true;
        } else if (customerIds && customerIds.length === 0) {
            return res.json({ data: [], total: 0, page: p, stats: { total: 0, active: 0, inactive: 0, blocked: 0 } });
        }
        if (customerIds && !(req.query.restrictedOnly === '1' || req.query.restrictedOnly === 'true')) {
            where.id = { [Op.in]: customerIds };
        }
        if (status && ['active', 'inactive', 'blocked'].includes(status)) where.status = status;
        const searchWhere = await buildCustomerSearchWhere(search, { includeEmail: true, lookupPhone: canViewCustomerPhone(req.user) });
        if (searchWhere) where[Op.and] = (where[Op.and] || []).concat([searchWhere]);
        const restrictedOnly =
            req.query.restrictedOnly === '1' || req.query.restrictedOnly === 'true';
        const groupsOnly = req.query.isGroup === '1' || req.query.isGroup === 'true';
        const groupClause = groupsOnly
            ? { phone: { [Op.like]: '%@g.us' } }
            : {
                  [Op.or]: [
                      { phone: { [Op.notLike]: '%@g.us' } },
                      { phone: null },
                      { phone: '' },
                  ],
              };
        where[Op.and] = (where[Op.and] || []).concat([groupClause]);
        const statsWhere = restrictedOnly
            ? { isRestrictedFromStaff: true }
            : customerIds
              ? { id: { [Op.in]: customerIds } }
              : { isRestrictedFromStaff: false };
        statsWhere[Op.and] = (statsWhere[Op.and] || []).concat([groupClause]);
        const [stats, { rows, count }] = await Promise.all([
            !search ? Customer.findAll({
                where: statsWhere,
                attributes: ['status', [sequelize.fn('COUNT', sequelize.col('status')), 'cnt']],
                group: ['status'],
                raw: true
            }).then(rows => {
                const map = {};
                let total = 0;
                for (const r of rows) { map[r.status] = parseInt(r.cnt, 10); total += parseInt(r.cnt, 10); }
                return { total, active: map.active || 0, inactive: map.inactive || 0, blocked: map.blocked || 0 };
            }) : Promise.resolve(null),
            Customer.findAndCountAll({
                where,
                order: [['lastContactAt', 'DESC']],
                limit: l,
                offset
            })
        ]);
        const custIds = rows.map(r => r.id);
        const latestConvs = custIds.length > 0 ? await Conversation.findAll({
            where: { customerId: { [Op.in]: custIds }, status: { [Op.ne]: 'closed' } },
            include: [
                { model: User, as: 'assignee', attributes: ['id', 'name'] },
                { model: Department, as: 'department', attributes: ['id', 'name'], required: false }
            ],
            order: [['lastMessageAt', 'DESC']],
            raw: false
        }).then(convs => {
            const byCust = {};
            convs.forEach(c => { if (!byCust[c.customerId]) byCust[c.customerId] = c; });
            return byCust;
        }) : {};
        const convCountMap = {};
        if (custIds.length) {
            const countRows = await Conversation.findAll({
                where: { customerId: { [Op.in]: custIds } },
                attributes: ['customerId', [sequelize.fn('COUNT', sequelize.col('id')), 'cnt']],
                group: ['customerId'],
                raw: true,
            });
            countRows.forEach((r) => {
                convCountMap[r.customerId] = parseInt(r.cnt, 10) || 0;
            });
        }
        const enriched = rows.map(c => {
            const plain = c.get ? c.get({ plain: true }) : c;
            const cid = plain.id;
            const lc = latestConvs[cid];
            const row = {
                ...plain,
                isGroup: isGroupJid(plain.phone),
                totalConversations: convCountMap[cid] || 0,
                lastOpenConv: lc ? { id: lc.id, assignee: lc.assignee ? lc.assignee.get ? lc.assignee.get({ plain: true }) : lc.assignee : null, department: lc.department ? (lc.department.get ? lc.department.get({ plain: true }) : lc.department) : null, status: lc.status } : null
            };
            return redactCustomerPhone(row, req.user);
        });
        res.json({ data: enriched, total: count, page: p, stats: stats || null });
    } catch (err) {
        next(err);
    }
});

router.get('/:id/avatar', getCustomerAvatar);

router.get('/:id', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const customer = await Customer.findByPk(req.params.id, {
            include: [{ model: Tag, as: 'tags', attributes: ['id', 'name', 'color'], through: { attributes: [] } }]
        });
        if (!customer) return res.status(404).json({ error: 'مشتری یافت نشد' });
        if (customer.customFields && customer.customFields.softDeletedAt) {
            return res.status(404).json({ error: 'مشتری یافت نشد' });
        }
        const allowed = await canAccessCustomer(req, customer.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        res.json(redactCustomerPhone(customer, req.user));
    } catch (err) {
        next(err);
    }
});

router.get('/:id/conversations', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const allowed = await canAccessCustomer(req, req.params.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        const conversations = await Conversation.findAll({
            where: { customerId: req.params.id },
            include: [{ model: User, as: 'assignee', attributes: ['id', 'name', 'email'] }],
            order: [['lastMessageAt', 'DESC']]
        });
        const convIds = conversations.map(c => c.id);
        const countMap = {};
        const lastOutgoingMap = {};
        if (convIds.length > 0) {
            const [countRows, lastOutgoings] = await Promise.all([
                Message.findAll({
                    where: { conversationId: { [Op.in]: convIds } },
                    attributes: ['conversationId', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
                    group: ['conversationId'],
                    raw: true
                }),
                Message.findAll({
                    where: { conversationId: { [Op.in]: convIds }, direction: 'outgoing' },
                    include: [{ model: User, as: 'user', attributes: ['id', 'name'] }],
                    order: [['timestamp', 'DESC']],
                    limit: Math.min(convIds.length * 5, 200),
                    raw: false
                })
            ]);
            countRows.forEach(r => { countMap[r.conversationId] = parseInt(r.count) || 0; });
            lastOutgoings.forEach(m => {
                if (!lastOutgoingMap[m.conversationId]) lastOutgoingMap[m.conversationId] = m.user ? m.user.name : null;
            });
        }
        const withCount = conversations.map((c) => {
            const lastOutgoing = lastOutgoingMap[c.id];
            return {
                id: c.id, status: c.status, priority: c.priority, lastMessageAt: c.lastMessageAt, messageCount: countMap[c.id] || 0, createdAt: c.createdAt,
                assignedTo: c.assignedTo, assignee: c.assignee, lastOutgoingBy: lastOutgoing,
                metadata: c.metadata || {}
            };
        });
        res.json({ data: withCount });
    } catch (err) {
        next(err);
    }
});

router.get('/:id/timeline', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const allowed = await canAccessCustomer(req, req.params.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        const customerId = req.params.id;
        let transactions = [];
        const [conversationsRaw, notes, activities, txList] = await Promise.all([
            Conversation.findAll({
                where: { customerId },
                include: [{ model: User, as: 'assignee', attributes: ['id', 'name'] }],
                order: [['lastMessageAt', 'DESC']]
            }),
            CustomerNote.findAll({
                where: { customerId },
                include: [{ model: User, as: 'user', attributes: ['id', 'name'] }],
                order: [['createdAt', 'DESC']]
            }),
            ActivityLog.findAll({
                where: { customerId },
                include: [{ model: User, as: 'user', attributes: ['id', 'name'] }],
                order: [['createdAt', 'DESC']],
                limit: 100
            }),
            Transaction.findAll({
                where: { customerId },
                order: [['transactionDate', 'DESC'], ['createdAt', 'DESC']],
                limit: 50
            }).catch(() => [])
        ]);
        transactions = Array.isArray(txList) ? txList : [];
        const convIds = conversationsRaw.map(c => c.id);
        const convCountMap = {};
        if (convIds.length > 0) {
            const countRows = await Message.findAll({
                where: { conversationId: { [Op.in]: convIds } },
                attributes: ['conversationId', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
                group: ['conversationId'],
                raw: true
            });
            countRows.forEach(r => { convCountMap[r.conversationId] = parseInt(r.count) || 0; });
        }
        const convWithCount = conversationsRaw.map((c) => {
            const plain = c.get ? c.get({ plain: true }) : c;
            return { ...plain, messageCount: convCountMap[c.id] || 0 };
        });
        const items = [];
        convWithCount.forEach(c => {
            items.push({ type: 'conversation', date: c.lastMessageAt || c.createdAt, data: c, assignee: c.assignee });
        });
        notes.forEach(n => {
            items.push({ type: 'note', date: n.createdAt, data: n, user: n.user });
        });
        activities.forEach(a => {
            items.push({ type: 'activity', date: a.createdAt, data: a, user: a.user });
        });
        transactions.forEach(t => {
            items.push({ type: 'transaction', date: t.transactionDate || t.createdAt, data: t });
        });
        items.sort((a, b) => new Date(b.date) - new Date(a.date));
        res.json({ data: items });
    } catch (err) {
        next(err);
    }
});

router.post('/', async (req, res, next) => {
    try {
        if (!require('../lib/permissions').canCreateCustomer(req.user)) return res.status(403).json({ error: 'دسترسی افزودن مخاطب ندارید' });
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        const { name, phone, email, notes, status, customFields, source, profilePic, tagIds,
            birthDate, nationalId, nationality, gender, occupation, companyName,
            address, city, country, postalCode, instagram, telegram, website } = req.body;
        if (!name && !phone) return res.status(400).json({ error: 'نام یا شماره تلفن الزامی است' });
        const allowedStatuses = ['active', 'inactive', 'blocked'];
        const normalizedPhone = phone ? (normalizePhone(phone) || String(phone).trim()) : null;
        if (normalizedPhone) {
            const existing = await Customer.findOne({ where: { phone: normalizedPhone } });
            if (existing) {
                return res.status(409).json({
                    error: existing.isRestrictedFromStaff
                        ? 'این شماره قبلاً در آرشیو مشتریان ثبت شده است'
                        : 'این شماره قبلاً ثبت شده است',
                    id: existing.id,
                });
            }
        }
        let safeBirthDate = null;
        if (birthDate) {
            const raw = String(birthDate).trim();
            if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) safeBirthDate = raw;
            else {
                const m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
                if (m) safeBirthDate = m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
            }
        }
        const cfFields = await loadCustomerFields(models);
        const cfMerged = mergeCustomerCustomFields(cfFields, null, customFields, { partial: false });
        if (!cfMerged.ok) return res.status(400).json({ error: cfMerged.errors[0], errors: cfMerged.errors });
        const customerData = {
            name: name ? String(name).trim() : null,
            phone: normalizedPhone,
            email: email ? String(email).trim().toLowerCase() : null,
            notes: notes ? String(notes).trim() : null,
            status: status && allowedStatuses.includes(status) ? status : 'active',
            customFields: cfMerged.value,
            source: source || 'manual',
            profilePic: profilePic ? String(profilePic).trim() : null,
            isRestrictedFromStaff: false,
            birthDate: safeBirthDate,
            nationalId: nationalId || null,
            nationality: nationality || null,
            gender: ['male','female','other'].includes(gender) ? gender : null,
            occupation: occupation || null,
            companyName: companyName || null,
            address: address || null,
            city: city || null,
            country: country || null,
            postalCode: postalCode || null,
            instagram: instagram || null,
            telegram: telegram || null,
            website: website || null,
        };
        const customer = await sequelize.transaction(async transaction => {
            const row = await Customer.create(customerData, { transaction });
            await ActivityLog.create({ userId: req.userId, action: 'customer_created', entityType: 'customer', entityId: row.id, summary: 'افزودن مخاطب' }, { transaction });
            return row;
        });
        if (customerData.profilePic && String(customerData.profilePic).trim()) {
            try {
                const persisted = await persistRemoteAvatarIfNeeded(customer.id, String(customerData.profilePic).trim());
                if (persisted && persisted !== customer.profilePic) await customer.update({ profilePic: persisted });
            } catch (_) {}
        }
        if (tagIds && Array.isArray(tagIds) && tagIds.length) {
            await customer.setTags(tagIds);
        }
        const created = await Customer.findByPk(customer.id, {
            include: [{ model: Tag, as: 'tags', attributes: ['id', 'name', 'color'], through: { attributes: [] } }]
        });
        res.status(201).json(redactCustomerPhone(created || customer, req.user));
    } catch (err) {
        next(err);
    }
});

router.put('/:id', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const customer = await Customer.findByPk(req.params.id);
        if (!customer) return res.status(404).json({ error: 'مشتری یافت نشد' });
        const allowed = await canAccessCustomer(req, customer.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        const { name, phone, email, status, notes, customFields } = req.body;
        const updateData = {};
        if (name !== undefined) updateData.name = name;
        if (phone !== undefined) {
            if (!req.canViewCustomerPhone || !req.canViewCustomerPhone()) {
                // بدون دسترسی مشاهده شماره، اجازهٔ تغییر تلفن نیست
            } else {
                updateData.phone = normalizePhone(phone) || phone;
            }
        }
        if (email !== undefined) updateData.email = email;
        if (notes !== undefined) updateData.notes = notes;
        if (customFields !== undefined) {
            const cfFields = await loadCustomerFields(models);
            const cfMerged = mergeCustomerCustomFields(cfFields, customer.customFields, customFields, { partial: true });
            if (!cfMerged.ok) return res.status(400).json({ error: cfMerged.errors[0], errors: cfMerged.errors });
            updateData.customFields = cfMerged.value;
        }
        if (req.body.profilePic !== undefined) updateData.profilePic = req.body.profilePic;
        if (updateData.profilePic !== undefined && updateData.profilePic) {
            try {
                const persisted = await persistRemoteAvatarIfNeeded(customer.id, String(updateData.profilePic).trim());
                if (persisted) updateData.profilePic = persisted;
            } catch (_) {}
        }
        // فیلدهای شخصی
        const personalFields = ['birthDate', 'nationalId', 'nationality', 'gender', 'occupation', 'companyName', 'address', 'city', 'country', 'postalCode', 'instagram', 'telegram', 'website'];
        personalFields.forEach(f => { if (req.body[f] !== undefined) updateData[f] = req.body[f] || null; });
        const role = req.user.role;
        const canEditStatus = ['owner', 'admin', 'manager'].indexOf(role) !== -1 || (req.user.permissions && req.user.permissions.manage_users);
        if (status !== undefined && canEditStatus) updateData.status = status;
        await customer.update(updateData);
        res.json(redactCustomerPhone(customer, req.user));
    } catch (err) {
        next(err);
    }
});

const BULK_DELETE_MAX = 50;

async function softRemoveCustomer(customer, userId) {
    const customerId = customer.id;
    const cf = Object.assign({}, customer.customFields || {}, {
        softDeletedAt: new Date().toISOString(),
        softDeletedBy: userId || null,
    });
    const t = await sequelize.transaction();
    try {
        await customer.update(
            {
                status: 'inactive',
                isRestrictedFromStaff: true,
                customFields: cf,
            },
            { transaction: t }
        );
        await Conversation.update(
            {
                status: 'archived',
                isHiddenFromStaff: true,
            },
            { where: { customerId }, transaction: t }
        );
        await t.commit();
    } catch (txErr) {
        await t.rollback();
        throw txErr;
    }
    await logActivity({
        userId: userId || null,
        action: 'customer_deleted',
        entityType: 'customer',
        entityId: customerId,
        customerId,
        summary: 'مشتری از دسترس خارج شد (حذف نرم — پیام‌ها حفظ شدند)',
        metadata: { name: customer.name, phone: customer.phone, softDelete: true },
    });
    return customerId;
}

router.post('/bulk-delete', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        if (!req.canDeleteCustomer()) {
            return res.status(403).json({
                error: 'دسترسی حذف مخاطب برای این حساب فعال نیست',
            });
        }
        const rawIds = Array.isArray(req.body && req.body.customerIds) ? req.body.customerIds : [];
        const ids = [];
        const seen = {};
        rawIds.forEach(function (id) {
            const s = String(id || '').trim();
            if (!s || seen[s] || !isValidUUID(s)) return;
            seen[s] = true;
            ids.push(s);
        });
        if (!ids.length) return res.status(400).json({ error: 'حداقل یک مشتری انتخاب کنید' });
        if (ids.length > BULK_DELETE_MAX) {
            return res.status(400).json({ error: 'حداکثر ' + BULK_DELETE_MAX + ' مشتری در هر حذف' });
        }
        let deleted = 0;
        let skipped = 0;
        for (const id of ids) {
            const customer = await Customer.findByPk(id);
            if (!customer || (customer.customFields && customer.customFields.softDeletedAt)) {
                skipped += 1;
                continue;
            }
            const allowed = await canAccessCustomer(req, customer.id);
            if (!allowed) {
                skipped += 1;
                continue;
            }
            await softRemoveCustomer(customer, req.userId);
            deleted += 1;
        }
        res.json({
            message: deleted
                ? (deleted + ' مشتری از دسترس خارج شد. پیام‌ها و سوابق حذف نشدند.')
                : 'مشتری جدیدی از دسترس خارج نشد.',
            deleted,
            skipped,
            softDeleted: true,
            messagesPreserved: true,
        });
    } catch (err) {
        next(err);
    }
});

// حذف نرم مشتری — فقط مالک/ادمین اصلی؛ پیام‌ها و مکالمات هرگز destroy نمی‌شوند
router.delete('/:id', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        if (!req.canDeleteCustomer()) {
            return res.status(403).json({
                error: 'فقط مالک مجموعه یا ادمین اصلی می‌تواند مشتری را از دسترس خارج کند',
            });
        }
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const customer = await Customer.findByPk(req.params.id);
        if (!customer) return res.status(404).json({ error: 'مشتری یافت نشد' });
        const allowed = await canAccessCustomer(req, customer.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });

        await softRemoveCustomer(customer, req.userId);
        res.json({
            message: 'مشتری از دسترس خارج شد. پیام‌ها و سوابق حذف نشدند.',
            softDeleted: true,
            messagesPreserved: true,
        });
    } catch (err) {
        next(err);
    }
});

// ——— گزارش/یادداشت کارمند درباره مشتری (تاریخچه هر کارمند)
router.get('/:id/transactions', async (req, res, next) => {
    try {
        if (!req.canAccess('customers') && !req.canAccess('services')) return res.status(403).json({ error: 'دسترسی ندارید' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const allowed = await canAccessCustomer(req, req.params.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        let transactions = [];
        try {
            transactions = await Transaction.findAll({
                where: { customerId: req.params.id },
            include: [
                { model: User, as: 'user', attributes: ['id', 'name'] },
                { model: CashBox, as: 'fromCashBox', attributes: ['id', 'name'] },
                { model: CashBox, as: 'toCashBox', attributes: ['id', 'name'] },
                { model: BankAccount, as: 'fromBankAccount', attributes: ['id', 'name', 'bankName'] },
                { model: BankAccount, as: 'toBankAccount', attributes: ['id', 'name', 'bankName'] }
            ],
            order: [['transactionDate', 'DESC'], ['createdAt', 'DESC']],
            limit: 200
        });
        } catch (_) { transactions = []; }
        res.json({ data: transactions });
    } catch (err) {
        next(err);
    }
});

router.get('/:id/notes', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const allowed = await canAccessCustomer(req, req.params.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        const notes = await CustomerNote.findAll({
            where: { customerId: req.params.id },
            include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
            order: [['createdAt', 'DESC']]
        });
        res.json({ data: notes });
    } catch (err) {
        next(err);
    }
});

router.post('/:id/notes', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const customer = await Customer.findByPk(req.params.id);
        if (!customer) return res.status(404).json({ error: 'مشتری یافت نشد' });
        const allowed = await canAccessCustomer(req, customer.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        const content = safeString(req.body.content, 5000);
        if (!content) return res.status(400).json({ error: 'متن گزارش/یادداشت الزامی است' });
        const note = await CustomerNote.create({
            customerId: req.params.id,
            userId: req.userId,
            content
        });
        const withUser = await CustomerNote.findByPk(note.id, {
            include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }]
        });
        const { logActivity } = require('../services/activityLog');
        await logActivity({
            userId: req.userId,
            action: 'customer_note_added',
            entityType: 'customer_note',
            entityId: note.id,
            customerId: req.params.id,
            summary: 'گزارش/یادداشت ثبت شد',
            metadata: { contentLength: content.length }
        });
        res.status(201).json(withUser);
    } catch (err) {
        next(err);
    }
});

// ——— تگ‌های مشتری
router.get('/:id/tags', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const allowed = await canAccessCustomer(req, req.params.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        const customer = await Customer.findByPk(req.params.id, {
            include: [{ model: Tag, as: 'tags', attributes: ['id', 'name', 'color'], through: { attributes: [] } }]
        });
        if (!customer) return res.status(404).json({ error: 'مشتری یافت نشد' });
        res.json({ data: customer.tags || [] });
    } catch (err) {
        next(err);
    }
});

router.put('/:id/tags', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی به بخش مشتریان ندارید' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const customer = await Customer.findByPk(req.params.id);
        if (!customer) return res.status(404).json({ error: 'مشتری یافت نشد' });
        const allowed = await canAccessCustomer(req, customer.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        const tagIds = Array.isArray(req.body.tagIds) ? req.body.tagIds : (req.body.tagIds ? [req.body.tagIds] : []);
        const validIds = tagIds.filter(id => id && String(id).trim()).map(id => String(id).trim());
        await customer.setTags(validIds);
        const updated = await Customer.findByPk(req.params.id, {
            include: [{ model: Tag, as: 'tags', attributes: ['id', 'name', 'color'], through: { attributes: [] } }]
        });
        res.json({ data: updated.tags || [] });
    } catch (err) {
        next(err);
    }
});

// ——— اسناد و مدیا مشتری
router.get('/:id/documents', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی ندارید' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const allowed = await canAccessCustomer(req, req.params.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        if (!CustomerDocument) return res.json({ data: [] });
        const { category, fileType } = req.query;
        const where = { customerId: req.params.id };
        if (category) where.category = category;
        if (fileType) where.fileType = fileType;
        const docs = await CustomerDocument.findAll({
            where,
            include: [{ model: User, as: 'uploader', attributes: ['id', 'name'], required: false }],
            order: [['createdAt', 'DESC']]
        });
        res.json({ data: docs });
    } catch (err) {
        next(err);
    }
});

router.post('/:id/documents', docUpload.single('file'), async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی ندارید' });
        if (!isValidUUID(req.params.id)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const customer = await Customer.findByPk(req.params.id);
        if (!customer) return res.status(404).json({ error: 'مشتری یافت نشد' });
        const allowed = await canAccessCustomer(req, customer.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        if (!req.file) return res.status(400).json({ error: 'فایل ارسال نشده' });

        const mime = req.file.mimetype || '';
        let fileType = 'other';
        if (mime.startsWith('image/')) fileType = 'image';
        else if (mime.startsWith('video/')) fileType = 'video';
        else if (mime.startsWith('audio/')) fileType = 'audio';
        else if (mime.includes('pdf') || mime.includes('word') || mime.includes('excel') || mime.includes('text') || mime.includes('spreadsheet') || mime.includes('presentation')) fileType = 'document';

        const filePath = tenantUploadUrl(req.file.filename, path.join('customers', req.params.id));
        if (!filePath) {
            return res.status(400).json({ error: 'سازمان پنل برای آپلود مشخص نیست', code: 'TENANT_UPLOAD_CONTEXT' });
        }
        const doc = await CustomerDocument.create({
            customerId: req.params.id,
            title: req.body.title || req.file.originalname,
            description: req.body.description || null,
            category: req.body.category || 'other',
            filePath,
            fileName: req.file.originalname,
            fileSize: req.file.size,
            mimeType: req.file.mimetype,
            fileType,
            source: 'manual',
            uploadedBy: req.userId,
            expiresAt: req.body.expiresAt || null,
            tags: (() => { try { return req.body.tags ? JSON.parse(req.body.tags) : []; } catch(_) { return []; } })()
        });
        const withUser = await CustomerDocument.findByPk(doc.id, {
            include: [{ model: User, as: 'uploader', attributes: ['id', 'name'], required: false }]
        });
        res.status(201).json(withUser);
    } catch (err) {
        next(err);
    }
});

router.put('/:id/documents/:docId', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی ندارید' });
        if (!isValidUUID(req.params.id) || !isValidUUID(req.params.docId)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const allowed = await canAccessCustomer(req, req.params.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        const doc = await CustomerDocument.findOne({ where: { id: req.params.docId, customerId: req.params.id } });
        if (!doc) return res.status(404).json({ error: 'سند یافت نشد' });
        const { title, description, category, expiresAt, tags } = req.body;
        const upd = {};
        if (title !== undefined) upd.title = title;
        if (description !== undefined) upd.description = description;
        if (category !== undefined) upd.category = category;
        if (expiresAt !== undefined) upd.expiresAt = expiresAt || null;
        if (tags !== undefined) upd.tags = typeof tags === 'string' ? (() => { try { return JSON.parse(tags); } catch(_) { return []; } })() : tags;
        await doc.update(upd);
        res.json(doc);
    } catch (err) {
        next(err);
    }
});

router.delete('/:id/documents/:docId', async (req, res, next) => {
    try {
        if (!req.canAccess('customers')) return res.status(403).json({ error: 'دسترسی ندارید' });
        if (!isValidUUID(req.params.id) || !isValidUUID(req.params.docId)) return res.status(400).json({ error: 'شناسه نامعتبر است' });
        const allowed = await canAccessCustomer(req, req.params.id);
        if (!allowed) return res.status(403).json({ error: 'دسترسی به این مشتری ندارید' });
        const doc = await CustomerDocument.findOne({ where: { id: req.params.docId, customerId: req.params.id } });
        if (!doc) return res.status(404).json({ error: 'سند یافت نشد' });
        // حذف فایل از دیسک
        try {
            const absPath = path.join(__dirname, '..', 'public', doc.filePath) ;
            const absPath2 = path.join(__dirname, '..', doc.filePath.replace(/^\//, ''));
            if (fs.existsSync(absPath2)) fs.unlinkSync(absPath2);
            else if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
        } catch (_) {}
        await doc.destroy();
        res.json({ message: 'سند حذف شد' });
    } catch (err) {
        next(err);
    }
});

module.exports = router;
