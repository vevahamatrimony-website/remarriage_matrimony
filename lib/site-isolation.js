/**
 * Site Isolation & Schema Resilience Helper
 * Ensures strict per-website data separation across profiles, offline_members,
 * payments, storage buckets, and member IDs — even before or after running
 * db/migration_multisite_and_remarriage.sql.
 */
const siteConfig = require('../config/site');

let schemaSupport = {
    checked: false,
    hasSiteKey: false,
    hasDivorceFields: false
};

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

/**
 * Apply strict site filter to a Supabase query builder on profiles/offline_members/payments
 */
function applySiteFilter(query, hasSiteKey, siteKey = siteConfig.siteKey, table = 'profiles') {
    if (hasSiteKey) {
        if (siteKey === 'vevaha') {
            return query.or('site_key.eq.vevaha,site_key.is.null');
        }
        return query.eq('site_key', siteKey);
    }

    // Fallback when site_key column hasn't been added to DB yet
    if (table === 'profiles' || table === 'offline_members') {
        if (siteKey === 'vishvakarma') {
            return query.ilike('member_id', 'VK%');
        }
        if (siteKey === 'remarriage') {
            return query.ilike('member_id', 'RM%');
        }
        // Vevaha fallback: exclude VK% and RM%
        return query.not('member_id', 'ilike', 'VK%').not('member_id', 'ilike', 'RM%');
    }
    return query;
}

/**
 * Check if a profile record belongs to the current site
 */
function profileBelongsToSite(profile, siteKey = siteConfig.siteKey) {
    if (!profile) return false;
    if (profile.site_key) {
        return profile.site_key === siteKey;
    }
    const mid = String(profile.member_id || '').toUpperCase();
    if (siteKey === 'vishvakarma') return mid.startsWith('VK');
    if (siteKey === 'remarriage') return mid.startsWith('RM');
    return !mid.startsWith('VK') && !mid.startsWith('RM');
}

/**
 * Generate a unique site-prefixed Member ID (VM########, VK########, RM########)
 */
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

/**
 * Storage path prefix per website for secure document separation
 */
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

/**
 * Check whether a user has an ongoing divorce case and is restricted from initiating marriage arrangements
 */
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

/**
 * Strip columns not yet present in DB if schema migration hasn't been run,
 * while preserving core columns.
 */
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
    return clean;
}

module.exports = {
    detectSchemaColumns,
    resetSchemaCache,
    applySiteFilter,
    profileBelongsToSite,
    generateSiteMemberId,
    getStoragePath,
    getMemberStoragePrefix,
    isOngoingDivorceRestricted,
    sanitizeProfilePayloadForSchema
};
