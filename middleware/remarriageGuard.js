const { supabaseAdmin } = require('../lib/supabase');
const siteConfig = require('../config/site');
const { isOngoingDivorceRestricted } = require('../lib/site-isolation');

const CANONICAL_STATUS_MAP = {
    'divorced': 'Divorced',
    'divorce': 'Divorced',
    'divorce-case-ongoing': 'Divorce Case Ongoing',
    'divorce case ongoing': 'Divorce Case Ongoing',
    'awaiting-divorce': 'Divorce Case Ongoing',
    'awaiting divorce': 'Divorce Case Ongoing',
    'widowed': 'Widowed',
    'widower': 'Widower'
};

function normalizeRemarriageMaritalStatus(raw) {
    if (!raw) return null;
    const key = String(raw).trim().toLowerCase().replace(/_/g, '-');
    if (siteConfig.remarriageRules.forbiddenStatuses.includes(key) ||
        siteConfig.remarriageRules.forbiddenStatuses.includes(key.replace(/-/g, ' '))) {
        return 'FORBIDDEN_FIRST_MARRIAGE';
    }
    return CANONICAL_STATUS_MAP[key] || null;
}

function validateRemarriagePayload(body, isUpdate = false) {
    const rawStatus = body.marital_status || body.maritalStatus;
    if (!rawStatus && isUpdate) {
        return { valid: true };
    }

    const canonical = normalizeRemarriageMaritalStatus(rawStatus);
    if (canonical === 'FORBIDDEN_FIRST_MARRIAGE' || !canonical) {
        return {
            valid: false,
            error: 'Remarriage Matrimony is exclusively for remarriage profiles (Divorced, Divorce Case Ongoing, Widowed, or Widower). First-time marriages are not allowed.'
        };
    }

    if (canonical === 'Divorce Case Ongoing') {
        const caseNo = (body.divorce_case_number || body.divorceCaseNumber || '').trim();
        const courtName = (body.divorce_court_name || body.divorceCourtName || '').trim();
        const caseStatus = (body.divorce_case_status || body.divorceCaseStatus || '').trim();
        if (!caseNo || !courtName || !caseStatus) {
            return {
                valid: false,
                error: 'For ongoing divorce cases, Case Number, Court Name, and Case Status are required.'
            };
        }
    }

    if (canonical === 'Divorced') {
        const decreeNo = (body.divorce_decree_number || body.divorceDecreeNumber || '').trim();
        const courtName = (body.divorce_court_name || body.divorceCourtName || '').trim();
        const divorceDate = (body.divorce_date || body.divorceDate || '').trim();
        if (!decreeNo || !courtName || !divorceDate) {
            return {
                valid: false,
                error: 'For divorced profiles, Divorce Decree/Order Number, Court Name, and Divorce Date are required.'
            };
        }
    }

    return {
        valid: true,
        canonicalStatus: canonical,
        isOngoing: canonical === 'Divorce Case Ongoing'
    };
}

/**
 * Express middleware: Restrict users with ongoing divorce cases from initiating
 * marriage arrangements (interests, accepts, messages, calls, contact unlocks)
 * until their divorce is finalized.
 */
async function requireDivorceFinalized(req, res, next) {
    try {
        // Allow declining incoming requests even if ongoing
        if (req.path === '/send' && req.body && req.body.status === 'declined') {
            return next();
        }

        const { data: profile, error } = await supabaseAdmin
            .from('profiles')
            .select('id, marital_status, divorce_ongoing_restricted, remarriage_verified_finalized')
            .eq('id', req.userId)
            .maybeSingle();

        if (error && error.message && error.message.includes('divorce_ongoing_restricted')) {
            // Fallback query when optional columns aren't added yet
            const { data: fallbackProf } = await supabaseAdmin
                .from('profiles')
                .select('id, marital_status')
                .eq('id', req.userId)
                .maybeSingle();
            if (isOngoingDivorceRestricted(fallbackProf)) {
                return res.status(403).json({
                    error: 'DIVORCE_ONGOING_RESTRICTED',
                    restricted: true,
                    message: 'Users with an ongoing divorce case cannot initiate marriage arrangements until the divorce is finalized and Divorce Decree details are updated.'
                });
            }
            return next();
        }

        if (isOngoingDivorceRestricted(profile)) {
            return res.status(403).json({
                error: 'DIVORCE_ONGOING_RESTRICTED',
                restricted: true,
                message: 'Users with an ongoing divorce case cannot initiate marriage arrangements until the divorce is finalized and Divorce Decree details are updated.'
            });
        }

        next();
    } catch (err) {
        console.error('[remarriageGuard] Error:', err.message);
        res.status(500).json({ error: 'Unable to verify marital eligibility' });
    }
}

module.exports = {
    normalizeRemarriageMaritalStatus,
    validateRemarriagePayload,
    requireDivorceFinalized
};
