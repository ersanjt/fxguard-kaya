/**
 * Kaya CRM — ساخت سازمان خودخدمت + مالک + تنظیمات پنل
 * @file    backend/services/tenantProvision.js
 * @layer   backend
 * @owner   Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see     docs/CODEBASE-MAP.md
 */
'use strict';

const { Op } = require('sequelize');
const models = require('../models');
const { runWithTenant } = require('../lib/tenantContext');
const {
    normalizeSlug,
    slugError,
    panelKeyForSlug,
    tenantLoginUrl,
    tenantDashboardUrl,
    trialDays,
} = require('../lib/tenantHost');
const { trialEndsAtFromNow } = require('../lib/tenantTrial');
const { DEFAULT_DEPARTMENTS } = require('./config/defaultDepartments');
const { invalidatePlanCache } = require('../lib/planLimits');
const {
    normalizeIndustry,
    normalizeSkills,
    defaultSkillsFor,
    parseSkillsColumn,
    DEFAULT_INDUSTRY,
    LEGACY_SKILLS,
} = require('../lib/tenantSkills');

let signupQueue = Promise.resolve();

function provisionSelfServeTenant(input, env) {
    const create = () => createSelfServeTenant(input, env);
    if (models.sequelize.getDialect() !== 'sqlite') return create();
    // SQLite has one writer; also prevents overlapping transactions on :memory:.
    const result = signupQueue.then(create);
    signupQueue = result.catch(() => {});
    return result;
}

async function createSelfServeTenant(input, env) {
    const src = env || process.env;
    const slug = normalizeSlug(input && input.slug);
    const err = slugError(slug);
    if (err) {
        const e = new Error(err);
        e.code = 'SLUG_INVALID';
        e.status = 400;
        throw e;
    }

    const email = String((input && input.email) || '')
        .trim()
        .toLowerCase();
    if (!email || email.indexOf('@') < 1) {
        const e = new Error('ایمیل معتبر وارد کنید');
        e.code = 'EMAIL_INVALID';
        e.status = 400;
        throw e;
    }

    const password = String((input && input.password) || '');
    const { validatePassword } = require('../lib/passwordValidation');
    const pw = validatePassword(password);
    if (!pw.valid) {
        const e = new Error(pw.message);
        e.code = 'PASSWORD_INVALID';
        e.status = 400;
        throw e;
    }

    const companyName = String((input && (input.companyName || input.name)) || slug)
        .trim()
        .slice(0, 120) || slug;
    const ownerName = String((input && input.ownerName) || email.split('@')[0])
        .trim()
        .slice(0, 120) || email.split('@')[0];

    const { Tenant, User, PanelSetting, WhatsappConnection, WhatsappConfig, Branch, Department } = models;

    const taken = await Tenant.findOne({ where: { slug } });
    if (taken) {
        const e = new Error('این شناسه قبلاً گرفته شده است');
        e.code = 'SLUG_TAKEN';
        e.status = 409;
        throw e;
    }

    const industry = normalizeIndustry(input && input.industry) || DEFAULT_INDUSTRY;
    const enabledSkills = defaultSkillsFor(industry);

    const panelKey = panelKeyForSlug(slug);
    const days = trialDays(src);
    const trialEndsAt = trialEndsAtFromNow(days);
    const language = ['fa', 'en', 'tr'].includes(input && input.language) ? input.language : 'fa';

    const options = models.sequelize.getDialect() === 'sqlite' ? { type: 'IMMEDIATE' } : {};
    const { tenant, ownerUser } = await models.sequelize.transaction(options, async (transaction) => {
        const tenant = await Tenant.create({
            slug,
            name: companyName,
            status: 'trial',
            planTier: 'start',
            trialEndsAt,
            panelKey,
            customDomain: null,
            industry,
            enabledSkills: JSON.stringify(enabledSkills),
        }, { transaction });

        const shaped = {
            id: tenant.id,
            slug: tenant.slug,
            name: tenant.name,
            status: tenant.status,
            planTier: tenant.planTier,
            trialEndsAt: tenant.trialEndsAt,
            panelKey: tenant.panelKey,
            customDomain: null,
            isPlatform: false,
            industry,
            enabledSkills,
        };

        let ownerUser = null;
        await runWithTenant(shaped, async () => {
            await PanelSetting.create({
                id: panelKey,
                siteName: companyName,
                loginTitle: companyName,
                pageTitle: companyName,
                footerText: companyName,
                showFooter: true,
                planTier: 'start',
                languageMode: 'trilingual',
                defaultLanguage: language,
            }, { transaction });

            await WhatsappConnection.create({
                id: panelKey,
                connectionMode: 'cloud',
                cloudEnabled: true,
                gatewayEnabled: false,
            }, { transaction });

            await WhatsappConfig.create({ id: panelKey }, { transaction });

            const branch = await Branch.create({
                name: companyName,
                city: '',
                country: '',
                isActive: true,
            }, { transaction });

            let defaultDeptId = null;
            for (const dept of DEFAULT_DEPARTMENTS) {
                const row = await Department.create({
                    name: dept.name,
                    description: dept.description,
                    keywords: dept.keywords,
                    color: dept.color,
                    isDefault: !!dept.isDefault,
                    isActive: true,
                    branchId: branch.id,
                }, { transaction });
                if (dept.isDefault) defaultDeptId = row.id;
            }

            const owner = await User.create({
                name: ownerName,
                username: null,
                email,
                password,
                role: 'owner',
                branchId: branch.id,
                departmentId: defaultDeptId,
                isActive: true,
                tenantId: tenant.id,
            }, { transaction });
            ownerUser = owner;
        });
        return { tenant, ownerUser };
    });

    invalidatePlanCache();

    const proto = String(src.SELF_SERVE_PUBLIC_PROTO || 'https').toLowerCase() === 'http' ? 'http' : 'https';
    const loginUrl = tenantLoginUrl(slug, src, proto);
    const dashboardUrl = tenantDashboardUrl(slug, src, proto);
    return {
        tenantId: tenant.id,
        slug,
        name: companyName,
        status: 'trial',
        trialEndsAt,
        trialDays: days,
        industry,
        enabledSkills,
        loginUrl,
        dashboardUrl,
        panelKey,
        owner: ownerUser
            ? { id: ownerUser.id, email: ownerUser.email, name: ownerUser.name, role: ownerUser.role }
            : { email, name: ownerName, role: 'owner' },
    };
}

async function activateTenantFromPaid(paid, logger) {
    const { Tenant } = models;
    const tenantId = paid && paid.tenantId ? String(paid.tenantId).trim() : '';
    let row = null;
    if (tenantId) {
        row = await Tenant.findByPk(tenantId);
    }
    if (!row && paid && paid.email) {
        const { User } = models;
        const owner = await User.findOne({
            where: { email: String(paid.email).trim().toLowerCase() },
            skipTenantScope: true,
        });
        if (owner && owner.tenantId) {
            row = await Tenant.findByPk(owner.tenantId);
        }
    }
    if (!row) return { activated: false };
    const updates = { status: 'active' };
    if (paid && paid.sessionId) updates.stripeSubscriptionId = String(paid.sessionId).slice(0, 64);
    if (paid && paid.cryptoTxId) {
        updates.cryptoTxId = String(paid.cryptoTxId).slice(0, 128);
        updates.cryptoNetwork = paid.cryptoNetwork ? String(paid.cryptoNetwork).slice(0, 32) : null;
        updates.cryptoPaymentStatus = 'confirmed';
        updates.cryptoPaidAt = paid.cryptoPaidAt || new Date();
    }
    await row.update(updates);
    if (logger && logger.info) {
        logger.info('Self-serve tenant activated', {
            slug: row.slug,
            tenantId: row.id,
            via: paid && paid.cryptoTxId ? 'crypto' : 'stripe',
        });
    }
    return { activated: true, tenantId: row.id, slug: row.slug };
}

async function setTenantCustomDomain(tenantId, domainRaw) {
    const host = String(domainRaw || '')
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/:\d+$/, '');
    if (!host || host.length < 4 || host.indexOf('.') < 1) {
        const e = new Error('دامنه نامعتبر است');
        e.status = 400;
        throw e;
    }
    if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host)) {
        const e = new Error('دامنه نامعتبر است');
        e.status = 400;
        throw e;
    }
    const { Tenant } = models;
    const clash = await Tenant.findOne({
        where: { customDomain: host, id: { [Op.ne]: tenantId } },
    });
    if (clash) {
        const e = new Error('این دامنه قبلاً ثبت شده است');
        e.status = 409;
        throw e;
    }
    const row = await Tenant.findByPk(tenantId);
    if (!row) {
        const e = new Error('سازمان یافت نشد');
        e.status = 404;
        throw e;
    }
    await row.update({ customDomain: host });
    return { customDomain: host };
}

/**
 * input.industry عوض شود و enabledSkills نیاید → اسکیل‌های پیش‌فرض همان حوزه.
 */
async function updateTenantSkills(tenantId, input) {
    const { Tenant } = models;
    const row = await Tenant.findByPk(tenantId);
    if (!row) {
        const e = new Error('سازمان یافت نشد');
        e.status = 404;
        throw e;
    }
    const body = input || {};
    let industry = normalizeIndustry(row.industry);
    if (body.industry !== undefined) {
        industry = normalizeIndustry(body.industry);
        if (!industry) {
            const e = new Error('حوزهٔ فعالیت نامعتبر است');
            e.status = 400;
            throw e;
        }
    }
    let enabledSkills;
    if (body.enabledSkills !== undefined) {
        if (!Array.isArray(body.enabledSkills)) {
            const e = new Error('فهرست اسکیل‌ها نامعتبر است');
            e.status = 400;
            throw e;
        }
        enabledSkills = normalizeSkills(body.enabledSkills);
    } else if (body.industry !== undefined) {
        enabledSkills = defaultSkillsFor(industry);
    } else {
        enabledSkills = parseSkillsColumn(row.enabledSkills) || LEGACY_SKILLS.slice();
    }
    await row.update({ industry: industry || null, enabledSkills: JSON.stringify(enabledSkills) });
    return { industry: industry || null, enabledSkills };
}

module.exports = {
    provisionSelfServeTenant,
    activateTenantFromPaid,
    setTenantCustomDomain,
    updateTenantSkills,
};
