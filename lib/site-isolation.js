/**
 * Site Isolation & Schema Resilience Helper
 * Ensures strict per-website data separation across profiles, offline_members,
 * payments, storage buckets, and member IDs — plus explicit opt-in cross-site visibility.
 */
const siteConfig = require('../config/site');

let schemaSupport = {
    checked: false,
    hasSiteKey: false,
    hasDivorceFields: false,
    validColumns: null,
    missingColumns: new Set()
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

        const { data: sampleRows } = await supabaseAdmin
            .from('profiles')
            .select('*')
            .limit(1);
        if (Array.isArray(sampleRows) && sampleRows.length > 0 && sampleRows[0]) {
            schemaSupport.validColumns = new Set(Object.keys(sampleRows[0]));
        }
    } catch (_) {
        schemaSupport.hasSiteKey = false;
        schemaSupport.hasDivorceFields = false;
    }
    schemaSupport.checked = true;
    return schemaSupport;
}

function resetSchemaCache() {
    schemaSupport.checked = false;
    schemaSupport.validColumns = null;
    schemaSupport.missingColumns = new Set();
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
    const isExplicit = Boolean(input && typeof input === 'object' && !Array.isArray(input) && input.explicit === true);
    const picked = isExplicit ? new Set() : new Set([home]);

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

    if (picked.has('vishvakarma') && home !== 'vishvakarma') {
        if (!isVishwakarmaCommunityCaste(profileContext.caste)) {
            picked.delete('vishvakarma');
        }
    }
    if (picked.has('remarriage')) {
        if (!isEligibleForMarumanam(profileContext.marital_status)) {
            picked.delete('remarriage');
        }
    }

    if (picked.size === 0) picked.add(home);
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
        } else {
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
            let q = query.or(expr);
            if (excludeIds.length && table === 'profiles') {
                q = q.not('id', 'in', `(${excludeIds.join(',')})`);
            }
            return q;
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
                if (excludeIds.length) {
                    q = q.not('id', 'in', `(${excludeIds.join(',')})`);
                }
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
                if (excludeIds.length) {
                    q = q.not('id', 'in', `(${excludeIds.join(',')})`);
                }
            }
            return q;
        }
        let q = includeIds.length
            ? query.or(`and(member_id.not.ilike.VK%,member_id.not.ilike.RM%),id.in.(${includeIds.join(',')})`)
            : query.not('member_id', 'ilike', 'VK%').not('member_id', 'ilike', 'RM%');
        if (excludeIds.length && table === 'profiles') {
            q = q.not('id', 'in', `(${excludeIds.join(',')})`);
        }
        return q;
    }
    return query;
}

function profileBelongsToSite(profile, siteKey = siteConfig.siteKey, userMeta = null) {
    if (!profile) return false;
    const mid = String(profile.member_id || '').toUpperCase();
    const home = profile.site_key || (mid.startsWith('VK') ? 'vishvakarma' : (mid.startsWith('RM') ? 'remarriage' : 'vevaha'));

    if (siteKey === 'vishvakarma' && !isVishwakarmaCommunityCaste(profile.caste)) return false;
    if (siteKey === 'remarriage' && !isEligibleForMarumanam(profile.marital_status)) return false;

    if (userMeta && Array.isArray(userMeta.shared_sites)) {
        return userMeta.shared_sites.includes(siteKey);
    }

    if (home === siteKey) return true;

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
    if (!schema?.hasSiteKey) {
        delete clean.site_key;
    }
    if (!schema?.hasDivorceFields) {
        delete clean.divorce_court_name;
        delete clean.divorce_case_status;
        delete clean.divorce_decree_number;
        delete clean.divorce_date;
        delete clean.divorce_ongoing_restricted;
        delete clean.remarriage_verified_finalized;
    }
    if (schema?.validColumns instanceof Set && schema.validColumns.size > 0) {
        for (const k of Object.keys(clean)) {
            if (!schema.validColumns.has(k)) {
                delete clean[k];
            }
        }
    }
    if (schemaSupport.missingColumns instanceof Set) {
        for (const k of schemaSupport.missingColumns) {
            delete clean[k];
        }
    }
    delete clean.shared_sites;
    delete clean.show_on_vevaha;
    delete clean.show_on_vishvakarma;
    delete clean.show_on_remarriage;
    return clean;
}

async function safeWriteProfile(supabaseAdmin, payload, { mode = 'insert', onConflict = 'id', returning = false } = {}) {
    let working = { ...payload };
    if (schemaSupport.missingColumns instanceof Set) {
        for (const k of schemaSupport.missingColumns) {
            delete working[k];
        }
    }
    for (let attempt = 0; attempt < 20; attempt++) {
        let q = mode === 'upsert'
            ? supabaseAdmin.from('profiles').upsert(working, { onConflict })
            : supabaseAdmin.from('profiles').insert(working);
        if (returning) {
            q = q.select().single();
        }
        const res = await q;
        const err = res?.error;
        if (!err) return res;
        const msg = String(err.message || '');
        const match = msg.match(/Could not find the '([^']+)' column of 'profiles'/i);
        if (match && match[1] && (match[1] in working)) {
            schemaSupport.missingColumns.add(match[1]);
            delete working[match[1]];
            continue;
        }
        return res;
    }
    return { data: null, error: new Error('Profile write failed after schema column sanitization') };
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
        if (patch.must_change !== undefined) next.must_change = !!patch.must_change;
        if (patch.kyc_required !== undefined) next.kyc_required = !!patch.kyc_required;
        if (patch.kyc_completed !== undefined) next.kyc_completed = !!patch.kyc_completed;
        if (patch.kyc_submitted_at !== undefined) next.kyc_submitted_at = patch.kyc_submitted_at;
        if (patch.password_changed_at !== undefined) next.password_changed_at = patch.password_changed_at;
        if (patch.imported_source !== undefined) next.imported_source = patch.imported_source;
        if (patch.imported_at !== undefined) next.imported_at = patch.imported_at;
        if (patch.site_key !== undefined) next.site_key = patch.site_key;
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

function attachOnboardingFlags(profile, userMeta = {}) {
    if (!profile) return profile;
    const hasDoc = Boolean(
        profile.aadhaar_path ||
        profile.voter_id_path ||
        profile.pan_card_path ||
        profile.driving_license_path
    );
    const mustChange = userMeta?.must_change === true;
    const kycRequired = !profile.is_verified && (
        userMeta?.kyc_required === true ||
        Boolean(userMeta?.imported_source && !hasDoc && userMeta?.kyc_completed !== true)
    );
    return {
        ...profile,
        must_change: mustChange,
        kyc_required: kycRequired
    };
}

async function promoteOfflineMemberOnLogin(supabaseAdmin, mobile, cfg = siteConfig) {
    try {
        const cleanMob = String(mobile || '').replace(/\D/g, '').slice(-10);
        if (cleanMob.length < 10) return null;

        const formats = [`+91${cleanMob}`, `91${cleanMob}`, cleanMob];
        const orClauses = formats.flatMap(f => [`phone.eq.${f}`, `whatsapp.eq.${f}`]).join(',');
        const { data: offRows } = await supabaseAdmin
            .from('offline_members')
            .select('*')
            .or(orClauses)
            .limit(10);

        if (!offRows || !offRows.length) return null;

        const sk = cfg.siteKey || 'remarriage';
        const match = offRows.find(r => {
            if (r.site_key && r.site_key === sk) return true;
            if (sk === 'remarriage') return isEligibleForMarumanam(r.marital_status);
            return !r.site_key || r.site_key === 'vevaha';
        });
        if (!match) return null;

        const { parseFlexDate, parseFlexTime } = require('./admin-import');
        const nowIso = new Date().toISOString();
        const domainHost = 'remarriagematrimony.phone';
        const accountEmail = (match.email && String(match.email).includes('@'))
            ? String(match.email).trim().toLowerCase()
            : `${cleanMob}@${domainHost}`;

        const metaPayload = {
            full_name: match.full_name || 'Member',
            mobile: cleanMob,
            site_key: sk,
            must_change: true,
            kyc_required: true,
            kyc_completed: false,
            imported_source: 'offline-auto-login',
            imported_at: nowIso
        };

        let authUserId = null;
        const { data: newAuth, error: authErr } = await supabaseAdmin.auth.admin.createUser({
            email: accountEmail,
            password: '123456',
            email_confirm: true,
            user_metadata: metaPayload
        });

        if (authErr) {
            const { data: listData } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
            const existing = listData?.users?.find(u =>
                (u.email || '').toLowerCase() === accountEmail ||
                String(u.user_metadata?.mobile || '').slice(-10) === cleanMob
            );
            if (!existing) return null;
            authUserId = existing.id;
            await supabaseAdmin.auth.admin.updateUserById(authUserId, {
                user_metadata: { ...(existing.user_metadata || {}), ...metaPayload }
            });
        } else {
            authUserId = newAuth.user.id;
        }

        const schema = await detectSchemaColumns(supabaseAdmin);
        const memberId = match.member_id || await generateSiteMemberId(supabaseAdmin, cfg.memberIdPrefix || 'RM');
        const profilePayload = sanitizeProfilePayloadForSchema({
            id: authUserId,
            site_key: sk,
            member_id: memberId,
            full_name: match.full_name || 'Member',
            gender: (match.gender || 'male').toLowerCase().includes('female') ? 'female' : 'male',
            mobile_number: cleanMob,
            email_address: accountEmail.endsWith('.phone') ? '' : accountEmail,
            date_of_birth: parseFlexDate(match.dob),
            time_of_birth: parseFlexTime(match.birth_time),
            place_of_birth: match.birth_place || null,
            height: match.height || null,
            marital_status: match.marital_status || 'Divorced',
            education: match.education || null,
            job_roles: match.job || null,
            annual_income: match.monthly_income || null,
            father_name: match.father || null,
            mother_name: match.mother || null,
            caste: match.caste || null,
            gotra: match.gotra || null,
            rasi: match.rasi || null,
            star: match.star || null,
            city: match.city || null,
            locality: match.address || null,
            profile_picture_url: match.profile_picture_url || null,
            horoscope_file_path: match.jathagam_url || null,
            plan_name: 'free',
            is_verified: false,
            is_blocked: false,
            hide_photo: false,
            profile_status: 'pending_verification',
            created_at: nowIso
        }, schema);

        const { data: promoted, error: upErr } = await supabaseAdmin
            .from('profiles')
            .upsert(profilePayload, { onConflict: 'id' })
            .select()
            .single();

        if (upErr || !promoted) return null;

        await supabaseAdmin.from('offline_members').delete().eq('id', match.id);
        return { profile: promoted, authMeta: metaPayload };
    } catch (e) {
        console.warn('[promoteOfflineMemberOnLogin] skipped:', e.message);
        return null;
    }
}

module.exports = {
    detectSchemaColumns,
    resetSchemaCache,
    isVishwakarmaCommunityCaste,
    isEligibleForMarumanam,
    normalizeSharedSites,
    getSharedSitesFromMeta,
    invalidateCrossSiteCache,
    loadCrossSiteMap,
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
    applyMediaPrivacyForViewer,
    attachOnboardingFlags,
    promoteOfflineMemberOnLogin,
    safeWriteProfile
};
