/**
 * Kaya CRM — تشخیص سازمان از Host
 * @file    backend/middleware/tenantContext.js
 * @layer   backend
 * @owner   Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 * @see     docs/CODEBASE-MAP.md
 */
'use strict';

const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const {
    PLATFORM_SLUG,
    requestHostname,
    parseTenantSlugFromHost,
    panelKeyForSlug,
    normalizeSlug,
    isSelfServeEnabled,
    isSelfServeSignupPath,
    readApexPanelSlug,
} = require('../lib/tenantHost');
const { runWithTenant, setPlatformTenantCache } = require('../lib/tenantContext');
const { COOKIE_NAME } = require('../lib/authCookie');
const { normalizeIndustry, parseSkillsColumn } = require('../lib/tenantSkills');

function platformShape(row) {
    if (row) {
        return {
            id: row.id,
            slug: row.slug || PLATFORM_SLUG,
            name: row.name || 'Platform',
            status: row.status || 'active',
            planTier: row.planTier || 'legacy',
            trialEndsAt: row.trialEndsAt || null,
            panelKey: row.panelKey || 'default',
            customDomain: row.customDomain || null,
            isPlatform: true,
            industry: normalizeIndustry(row.industry),
            enabledSkills: parseSkillsColumn(row.enabledSkills),
        };
    }
    return {
        id: null,
        slug: PLATFORM_SLUG,
        name: 'Platform',
        status: 'active',
        planTier: 'legacy',
        trialEndsAt: null,
        panelKey: 'default',
        customDomain: null,
        isPlatform: true,
    };
}

function tenantShape(row, extra) {
    const base = {
        id: row.id,
        slug: row.slug,
        name: row.name,
        status: row.status,
        planTier: row.planTier,
        trialEndsAt: row.trialEndsAt,
        panelKey: row.panelKey || panelKeyForSlug(row.slug),
        customDomain: row.customDomain || null,
        isPlatform: row.slug === PLATFORM_SLUG,
        stripeCustomerId: row.stripeCustomerId || null,
        stripeSubscriptionId: row.stripeSubscriptionId || null,
        billingProvider: row.billingProvider || null,
        billingPaidUntil: row.billingPaidUntil || null,
        industry: normalizeIndustry(row.industry),
        enabledSkills: parseSkillsColumn(row.enabledSkills),
        gatewayEnabled: row.gatewayEnabled === true,
        gatewayPort: row.gatewayPort || null,
    };
    return extra ? Object.assign(base, extra) : base;
}

async function loadPlatformTenant() {
    try {
        const { Tenant } = require('../models');
        const row = await Tenant.findOne({ where: { slug: PLATFORM_SLUG } });
        const shaped = platformShape(row);
        if (row) setPlatformTenantCache(shaped);
        return shaped;
    } catch (_) {
        return platformShape(null);
    }
}

async function loadTenantBySlug(slug, host) {
    const s = normalizeSlug(slug);
    if (!s) return null;
    try {
        const { Tenant } = require('../models');
        const row = await Tenant.findOne({ where: { slug: s } });
        if (row) return tenantShape(row, { host });
    } catch (_) {}
    return null;
}

async function loadTenantById(id, host) {
    if (!id) return null;
    try {
        const { Tenant } = require('../models');
        const row = await Tenant.findByPk(id);
        if (row && row.slug !== PLATFORM_SLUG) return tenantShape(row, { host });
    } catch (_) {}
    return null;
}

async function tenantFromAuthCookie(req, host) {
    const tok = req.cookies && req.cookies[COOKIE_NAME];
    if (!tok || !process.env.JWT_SECRET) return null;
    try {
        const decoded = jwt.verify(tok, process.env.JWT_SECRET);
        if (!decoded || decoded.totpStep || !decoded.tid) return null;
        return loadTenantById(decoded.tid, host);
    } catch (_) {
        return null;
    }
}

/** وب‌هوک Gateway اختصاصی سازمان از localhost می‌آید؛ سازمان از هدر امضاشده خوانده می‌شود، نه Host. */
async function tenantFromGatewayWebhook(req, host) {
    if (requestPath(req).indexOf('/api/webhook/') !== 0) return null;
    const { isValidTenantWebhook, gatewayTenantIdFromHeaders } = require('./webhookAuth');
    if (!isValidTenantWebhook(req)) return null;
    return loadTenantById(gatewayTenantIdFromHeaders(req), host);
}

async function resolveTenantFromRequest(req) {
    const host = requestHostname(req);
    const parsed = parseTenantSlugFromHost(host);

    const fromGateway = await tenantFromGatewayWebhook(req, host);
    if (fromGateway) return fromGateway;

    if (process.env.NODE_ENV === 'test') {
        const headerSlug = req.headers && req.headers['x-tenant-slug'];
        const q = req.query && req.query.tenant;
        const override = normalizeSlug(headerSlug || q || '');
        if (override && override !== PLATFORM_SLUG) {
            const row = await loadTenantBySlug(override, host);
            if (row) return row;
        }
    }

    if (parsed.kind === 'subdomain' && parsed.slug) {
        const row = await loadTenantBySlug(parsed.slug, host);
        if (row) return row;
        return tenantShape(
            {
                id: null,
                slug: parsed.slug,
                name: parsed.slug,
                status: 'unknown',
                planTier: 'start',
                trialEndsAt: null,
                panelKey: panelKeyForSlug(parsed.slug),
                customDomain: null,
            },
            { host, missing: true, isPlatform: false }
        );
    }

    if (parsed.kind === 'custom' && parsed.host) {
        try {
            const { Tenant } = require('../models');
            const row = await Tenant.findOne({
                where: { customDomain: { [Op.eq]: parsed.host } },
            });
            if (row) return tenantShape(row, { host: parsed.host });
        } catch (_) {}
    }

    const allowApexPanel =
        isSelfServeEnabled(process.env, host) &&
        parsed.kind === 'platform' &&
        !isSelfServeSignupPath(req);

    if (allowApexPanel) {
        const panelSlug = readApexPanelSlug(req);
        if (panelSlug) {
            const row = await loadTenantBySlug(panelSlug, host);
            if (row) return row;
            return tenantShape(
                {
                    id: null,
                    slug: panelSlug,
                    name: panelSlug,
                    status: 'unknown',
                    planTier: 'start',
                    trialEndsAt: null,
                    panelKey: panelKeyForSlug(panelSlug),
                    customDomain: null,
                },
                { host, missing: true, isPlatform: false }
            );
        }
        const fromJwt = await tenantFromAuthCookie(req, host);
        if (fromJwt) return fromJwt;
    }

    const platform = await loadPlatformTenant();
    platform.host = host;
    return platform;
}

function requestPath(req) {
    return String((req && (req.originalUrl || req.url)) || '').split('?')[0];
}

function missingTenantBlocksApi(req) {
    const path = requestPath(req);
    if (path !== '/api' && path.indexOf('/api/') !== 0) return false;
    if (path === '/api/ping' || path.indexOf('/api/ping/') === 0) return false;
    return true;
}

function tenantContextMiddleware(req, res, next) {
    resolveTenantFromRequest(req)
        .then((tenant) => {
            req.tenant = tenant;
            if (tenant && tenant.missing && missingTenantBlocksApi(req)) {
                return res.status(404).json({ error: 'پنلی با این آدرس ثبت نشده است.' });
            }
            runWithTenant(tenant, () => next());
        })
        .catch(() => {
            const fallback = platformShape(null);
            req.tenant = fallback;
            runWithTenant(fallback, () => next());
        });
}

module.exports = {
    tenantContextMiddleware,
    resolveTenantFromRequest,
    loadPlatformTenant,
    platformShape,
    tenantShape,
};
