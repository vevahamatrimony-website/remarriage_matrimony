/**
 * Site Isolation & Schema Resilience Helper
 * Ensures strict per-website data separation across profiles, offline_members,
 * payments, storage buckets, and member IDs — plus explicit opt-in cross-site visibility.
 */
const siteConfig = require('../config/site');

let schemaSupport = {
    checked: false,
    hasSiteKey: false,
    hasDivorceFields: false
};

const ALL_SITE_KEYS = ['vevaha', 'vishvakarma', 'remarriage'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let crossSiteCache = { fetchedAt: 0, usersById: new Map() };

function invalidateCrossSiteCache() {
    crossSiteCache = { fetchedAt: 0, usersById: new Map() };
}

async function detectSchemaColumns(supabaseAdmin) {
    if (schemaSupport.checked) return schemaSupport;
    try {
        const { error: siteErr } = await supabaseAdmin
            .from('profiles')
            .select('site_key')
            .limit(1);
        schemaSupport.hasSiteKey = !siteErr;

        const { error: divErr } = await supabaseAdmin
            .from('profiles')
            .select('divorce_court_name, divorce_case_status, divorce_decree_number, divorce_date, divorce_ongoing_restricted')
            .limit(1);
        schemaSupport.hasDivorceFields = !divErr;
    } catch (_) {
        schemaSupport.hasSiteKey = false;
        schemaSupport.hasDivorceFields = false;
    }
    schemaSupport.checked = true;
    return schemaSupport;
}

function resetSchemaCache() {
    schemaSupport.checked = false;
}

function isVishwakarmaCommunityCaste(caste) {
    const s = String(caste || '').trim().toLowerCase();
    if (!s) return false;
    return /vishwakarma|vishvakarma|viswakarma|vishwagarma|viswagarma|vishvagarma|kammalar|viswabrahmin|vishwabrahmin|asari|achari|aachari/.test(s);
}

function isEligibleForMarumanam(maritalStatus) {
    const ms = String(maritalStatus || '').trim().toLowerCase();
    if (!ms) return false;
    if (ms.includes('never') || ms === 'single' || ms === 'unmarried' || ms.includes('first')) return false;
    return /divorc|widow|awaiting|ongoing/.test(ms);
}

function toBool(v) {
    return v === true || v === 'true' || v === 'on' || v === '1' || v === 1;
}

function normalizeSharedSites(input, homeSiteKey = 'vevaha', profileContext = {}) {
    const home = ALL_SITE_KEYS.includes(homeSiteKey) ? homeSiteKey : 'vevaha';
    const picked = new Set([home]);

    if (Array.isArray(input)) {
        input.forEach(s => {
            const k = String(s || '').trim().toLowerCase();
            if (ALL_SITE_KEYS.includes(k)) picked.add(k);
        });
    } else if (input && typeof input === 'object') {
        if (Array.isArray(input.shared_sites)) {
            input.shared_sites.forEach(s => {
                const k = String(s || '').trim().toLowerCase();
                if (ALL_SITE_KEYS.includes(k)) picked.add(k);
            });
        }
        if (toBool(input.show_on_vevaha) || toBool(input.showOnVevaha)) picked.add('vevaha');
        if (toBool(input.show_on_vishvakarma) || toBool(input.showOnVishwakarma)) picked.add('vishvakarma');
        if (toBool(input.show_on_remarriage) || toBool(input.showOnMarumanam) || toBool(input.show_on_marumanam)) picked.add('remarriage');
    }

    if (home !== 'vishvakarma' && picked.has('vishvakarma')) {
        if (!isVishwakarmaCommunityCaste(profileContext.caste)) {
            picked.delete('vishvakarma');
        }
    }
    if (home !== 'remarriage' && picked.has('remarriage')) {
        if (!isEligibleForMarumanam(profileContext.marital_status)) {
            picked.delete('remarriage');
        }
    }

    return Array.from(picked);
}

const VISHWAKARMA_COMMUNITY_FILTER =
    'site_key.eq.vishvakarma,and(or(site_key.eq.vevaha,site_key.is.null),or(caste.ilike.%vishwakarma%,caste.ilike.%vishvakarma%,caste.ilike.%viswakarma%,caste.ilike.%vishwagarma%,caste.ilike.%viswagarma%,caste.ilike.%vishvagarma%,caste.ilike.%kammalar%,caste.ilike.%viswabrahmin%))';

async function loadCrossSiteMap(supabaseAdmin) {
    const now = Date.now();
    if (now - crossSiteCache.fetchedAt < 15000 && crossSiteCache.usersById.size > 0) {
        return crossSiteCache.usersById;
    }
    const map = new Map();
    try {
        let page = 1;
        while (page <= 10) {
            const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 500 });
            if (error || !data?.users?.length) break;
            for (const u of data.users) {
                if (u?.id && UUID_RE.test(u.id)) {
                    map.set(u.id, u.user_metadata || {});
                }
            }
            if (data.users.length < 500) break;
            page++;
        }
        crossSiteCache = { fetchedAt: now, usersById: map };
    } catch (_) {}
    return map;
}

async function getCrossSiteSharingContext(supabaseAdmin, targetSiteKey = siteConfig.siteKey) {
    const map = await loadCrossSiteMap(supabaseAdmin);
    const includeIds = [];
    const excludeIds = [];

    for (const [uid, meta] of map.entries()) {
        if (!Array.isArray(meta.shared_sites)) continue;
        const allowed = meta.shared_sites.includes(targetSiteKey);
        const home = meta.site_key || null;
        if (allowed) {
            if (!home || home !== targetSiteKey) includeIds.push(uid);
        } else if (targetSiteKey === 'vishvakarma') {
            excludeIds.push(uid);
        }
    }

    return { includeIds, excludeIds };
}

function applySiteFilter(query, hasSiteKey, siteKey = siteConfig.siteKey, table = 'profiles', sharingCtx = null) {
    const includeIds = (table === 'profiles' && sharingCtx?.includeIds?.length)
        ? sharingCtx.includeIds.filter(id => UUID_RE.test(id))
        : [];
    const excludeIds = (table === 'profiles' && sharingCtx?.excludeIds?.length)
        ? sharingCtx.excludeIds.filter(id => UUID_RE.test(id))
        : [];

    if (hasSiteKey) {
        if (siteKey === 'vevaha') {
            const expr = includeIds.length
                ? `site_key.eq.vevaha,site_key.is.null,id.in.(${includeIds.join(',')})`
                : 'site_key.eq.vevaha,site_key.is.null';
            return query.or(expr);
        }
        if (siteKey === 'vishvakarma' && (table === 'profiles' || table === 'offline_members')) {
            const expr = includeIds.length
                ? `${VISHWAKARMA_COMMUNITY_FILTER},and(id.in.(${includeIds.join(',')}),or(caste.ilike.%vishwakarma%,caste.ilike.%vishvakarma%,caste.ilike.%viswakarma%,caste.ilike.%kammalar%,caste.ilike.%viswabrahmin%))`
                : VISHWAKARMA_COMMUNITY_FILTER;
            let q = query.or(expr);
            if (excludeIds.length) {
                q = q.not('id', 'in', `(${excludeIds.join(',')})`);
            }
            return q;
        }
        if (siteKey === 'remarriage') {
            let q = includeIds.length
                ? query.or(`site_key.eq.remarriage,id.in.(${includeIds.join(',')})`)
                : query.eq('site_key', 'remarriage');
            if (table === 'profiles') {
                q = q.not('marital_status', 'ilike', '%never%');
            }
            return q;
        }
        return query.eq('site_key', siteKey);
    }

    if (table === 'profiles' || table === 'offline_members') {
        if (siteKey === 'vishvakarma') {
            const base = 'member_id.ilike.VK%,caste.ilike.%vishwakarma%,caste.ilike.%vishvakarma%,caste.ilike.%viswakarma%,caste.ilike.%vishwagarma%,caste.ilike.%viswagarma%,caste.ilike.%vishvagarma%,caste.ilike.%kammalar%,caste.ilike.%viswabrahmin%';
            let q = query.or(includeIds.length ? `${base},id.in.(${includeIds.join(',')})` : base);
            if (excludeIds.length) {
                q = q.not('id', 'in', `(${excludeIds.join(',')})`);
            }
            return q;
        }
        if (siteKey === 'remarriage') {
            let q = includeIds.length
                ? query.or(`member_id.ilike.RM%,id.in.(${includeIds.join(',')})`)
                : query.ilike('member_id', 'RM%');
            if (table === 'profiles') {
                q = q.not('marital_status', 'ilike', '%never%');
            }
            return q;
        }
        if (includeIds.length) {
            return query.or(`and(member_id.not.ilike.VK%,member_id.not.ilike.RM%),id.in.(${includeIds.join(',')})`);
        }
        return query.not('member_id', 'ilike', 'VK%').not('member_id', 'ilike', 'RM%');
    }
    return query;
}

function profileBelongsToSite(profile, siteKey = siteConfig.siteKey, userMeta = null) {
    if (!profile) return false;
    const mid = String(profile.member_id || '').toUpperCase();
    const home = profile.site_key || (mid.startsWith('VK') ? 'vishvakarma' : (mid.startsWith('RM') ? 'remarriage' : 'vevaha'));

    if (home === siteKey) return true;

    if (siteKey === 'vishvakarma' && !isVishwakarmaCommunityCaste(profile.caste)) return false;
    if (siteKey === 'remarriage' && !isEligibleForMarumanam(profile.marital_status)) return false;

    if (userMeta && Array.isArray(userMeta.shared_sites)) {
        return userMeta.shared_sites.includes(siteKey);
    }

    if (siteKey === 'vishvakarma' && home === 'vevaha' && isVishwakarmaCommunityCaste(profile.caste)) {
        return true;
    }
    return false;
}

function getSharedSitesFromMeta(meta, profile = {}) {
    const home = profile.site_key || meta?.site_key || siteConfig.siteKey || 'vevaha';
    if (meta && Array.isArray(meta.shared_sites)) {
        return normalizeSharedSites(meta.shared_sites, home, profile);
    }
    if (home === 'vevaha' && isVishwakarmaCommunityCaste(profile.caste)) {
        return ['vevaha', 'vishvakarma'];
    }
    return [home];
}

async function generateSiteMemberId(supabaseAdmin, prefix = siteConfig.memberIdPrefix) {
    const cleanPrefix = (prefix || 'VM').toUpperCase();
    for (let i = 0; i < 15; i++) {
        const num = '10' + String(Math.floor(100000 + Math.random() * 900000));
        const candidate = `${cleanPrefix}${num}`;
        const { data } = await supabaseAdmin
            .from('profiles')
            .select('member_id')
            .eq('member_id', candidate)
            .maybeSingle();
        if (!data) return candidate;
    }
    return `${cleanPrefix}${Date.now().toString().slice(-8)}`;
}

function getStoragePath(memberId, filename, siteKey = siteConfig.siteKey) {
    if (siteKey === 'vevaha') {
        return `${memberId}/${filename}`;
    }
    return `${siteKey}/${memberId}/${filename}`;
}

function getMemberStoragePrefix(memberId, siteKey = siteConfig.siteKey) {
    if (siteKey === 'vevaha') {
        return `${memberId}/`;
    }
    return `${siteKey}/${memberId}/`;
}

function isOngoingDivorceRestricted(profile) {
    if (!profile) return false;
    if (profile.remarriage_verified_finalized === true) return false;
    if (profile.divorce_ongoing_restricted === true) return true;
    const ms = String(profile.marital_status || '').trim().toLowerCase();
    return [
        'divorce-case-ongoing',
        'divorce case ongoing',
        'awaiting-divorce',
        'awaiting divorce',
        'ongoing'
    ].includes(ms);
}

function sanitizeProfilePayloadForSchema(payload, schema) {
    const clean = { ...payload };
    if (!schema.hasSiteKey) {
        delete clean.site_key;
    }
    if (!schema.hasDivorceFields) {
        delete clean.divorce_court_name;
        delete clean.divorce_case_status;
        delete clean.divorce_decree_number;
        delete clean.divorce_date;
        delete clean.divorce_ongoing_restricted;
        delete clean.remarriage_verified_finalized;
    }
    delete clean.shared_sites;
    delete clean.show_on_vevaha;
    delete clean.show_on_vishvakarma;
    delete clean.show_on_remarriage;
    return clean;
}

async function getUserPrivacyMetadata(supabaseAdmin, userId) {
    try {
        if (!userId || String(userId).startsWith('offline_')) return {};
        const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
        return data?.user?.user_metadata || {};
    } catch (_) {
        return {};
    }
}

async function syncUserPrivacyMetadata(supabaseAdmin, userId, patch = {}) {
    try {
        if (!userId || String(userId).startsWith('offline_')) return {};
        const cur = await getUserPrivacyMetadata(supabaseAdmin, userId);
        const next = { ...cur };
        if (patch.user_hide_photo !== undefined) next.user_hide_photo = !!patch.user_hide_photo;
        if (patch.user_hide_horoscope !== undefined) next.user_hide_horoscope = !!patch.user_hide_horoscope;
        if (patch.photo_verified !== undefined) next.photo_verified = !!patch.photo_verified;
        if (patch.horoscope_verified !== undefined) next.horoscope_verified = !!patch.horoscope_verified;
        if (Array.isArray(patch.shared_sites)) {
            next.shared_sites = [...new Set(patch.shared_sites.filter(s => ALL_SITE_KEYS.includes(s)))];
            invalidateCrossSiteCache();
        }
        await supabaseAdmin.auth.admin.updateUserById(userId, { user_metadata: next });
        return next;
    } catch (_) {
        return {};
    }
}

function applyMediaPrivacyForViewer(profile, viewerId = null) {
    if (!profile || typeof profile !== 'object') return profile;
    if (viewerId && profile.id === viewerId) return profile;

    const status = String(profile.profile_status || '').toLowerCase();
    const isOffline = profile.is_managed === true || profile.is_offline === true || String(profile.id || '').startsWith('offline_');
    const unverifiedMedia = !isOffline && (
        status === 'pending_verification' ||
        status.includes('rejected') ||
        profile.is_verified === false
    );

    const hidePhoto = profile.hide_photo === true || profile.hide_photo === 'true' || unverifiedMedia;
    const hideHoroscope = profile.hide_horoscope === true || profile.hide_horoscope === 'true' || unverifiedMedia;

    const out = { ...profile };
    if (hidePhoto) {
        out.hide_photo = true;
        out.profile_picture_url = null;
        if ('photo' in out) out.photo = null;
    }
    if (hideHoroscope) {
        out.hide_horoscope = true;
        if ('horoscope_file_path' in out) out.horoscope_file_path = null;
        if ('horoscope_path' in out) out.horoscope_path = null;
        if ('jathagam_url' in out) out.jathagam_url = null;
    }
    return out;
}

module.exports = {
    detectSchemaColumns,
    resetSchemaCache,
    isVishwakarmaCommunityCaste,
    isEligibleForMarumanam,
    normalizeSharedSites,
    getSharedSitesFromMeta,
    invalidateCrossSiteCache,
    getCrossSiteSharingContext,
    applySiteFilter,
    profileBelongsToSite,
    generateSiteMemberId,
    getStoragePath,
    getMemberStoragePrefix,
    isOngoingDivorceRestricted,
    sanitizeProfilePayloadForSchema,
    getUserPrivacyMetadata,
    syncUserPrivacyMetadata,
    applyMediaPrivacyForViewer
};
