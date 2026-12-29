const router = require('express').Router();
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const ExcelJS = require('exceljs');
const { supabaseAdmin } = require('../lib/supabase');
const { requireAdmin, requireOwner, generateAdminToken, parseCookies } = require('../middleware/adminAuth');
const { uploadPhoto, uploadDocument, uploadImportFile, handleMulterError } = require('../middleware/multer');
const { scanImageForPhoneNumber } = require('../lib/image-phone-detector');
const { sendCredentialsSMS } = require('../lib/msg91');
const { getTelegramStatus, sendTelegramMessage, escapeHtml } = require('../lib/telegram');
const adminImport = require('../lib/admin-import');
const siteConfig = require('../config/site');
const {
    getUserPrivacyMetadata,
    syncUserPrivacyMetadata,
    normalizeSharedSites,
    getSharedSitesFromMeta,
    invalidateCrossSiteCache,
    sanitizeProfilePayloadForSchema,
    detectSchemaColumns,
    applySiteFilter,
    getCrossSiteSharingContext,
    loadCrossSiteMap,
    profileBelongsToSite,
    safeWriteProfile
} = require('../lib/site-isolation');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeStoragePath(raw) {
    if (!raw || typeof raw !== 'string') return null;
    if (/^https?:\/\//i.test(raw)) {
        const m = raw.match(/\/object\/(?:public|sign)\/[^/]+\/([^?]+)/i);
        return m ? decodeURIComponent(m[1]) : null;
    }
    return raw.replace(/^\/+/, '');
}

async function deleteMemberCompletely(source, rawId, adminUser) {
    if (adminUser && adminUser.role === 'staff') {
        const err = new Error('Staff cannot delete members');
        err.status = 403;
        throw err;
    }
    const id = String(rawId || '').trim();
    if (!id) {
        const err = new Error('Member ID is required');
        err.status = 400;
        throw err;
    }

    if (source === 'offline') {
        const filterExpr = UUID_RE.test(id) ? `id.eq.${id},member_id.eq.${id}` : `member_id.eq.${id}`;
        const { data: offRow, error: findErr } = await supabaseAdmin.from('offline_members').select('*').or(filterExpr).maybeSingle();
        if (findErr) throw findErr;
        if (!offRow) {
            const err = new Error('Offline member not found');
            err.status = 404;
            throw err;
        }
        try { await supabaseAdmin.from('offline_interests').delete().or(`offline_member_id.eq.${offRow.id},member_id.eq.${offRow.member_id}`); } catch (_) {}
        const { error: delOffErr } = await supabaseAdmin.from('offline_members').delete().eq('id', offRow.id);
        if (delOffErr) throw new Error('Failed to delete offline member from Supabase: ' + delOffErr.message);
        return { member_id: offRow.member_id || id, id: offRow.id };
    }

    const filterExpr = UUID_RE.test(id) ? `id.eq.${id},member_id.eq.${id}` : `member_id.eq.${id}`;
    const { data: prof, error: findErr } = await supabaseAdmin.from('profiles').select('*').or(filterExpr).maybeSingle();
    if (findErr) throw findErr;

    const uid = prof ? prof.id : (UUID_RE.test(id) ? id : null);
    if (!uid) {
        const err = new Error('Member not found');
        err.status = 404;
        throw err;
    }

    const cleanupTables = [
        () => supabaseAdmin.from('match_requests').delete().or(`sender_id.eq.${uid},receiver_id.eq.${uid}`),
        () => supabaseAdmin.from('messages').delete().or(`sender_id.eq.${uid},receiver_id.eq.${uid}`),
        () => supabaseAdmin.from('profile_views').delete().or(`viewer_id.eq.${uid},viewed_id.eq.${uid}`),
        () => supabaseAdmin.from('plan_usage').delete().eq('user_id', uid),
        () => supabaseAdmin.from('payments').delete().eq('user_id', uid),
        () => supabaseAdmin.from('offline_interests').delete().eq('user_id', uid)
    ];
    for (const run of cleanupTables) {
        try { await run(); } catch (_) {}
    }

    if (prof) {
        const bucketMap = {
            'profile-pictures': [safeStoragePath(prof.profile_picture_url), safeStoragePath(prof.profile_photo_path)],
            'horoscopes': [safeStoragePath(prof.horoscope_file_path), safeStoragePath(prof.horoscope_path)],
            'documents': [
                safeStoragePath(prof.aadhaar_path), safeStoragePath(prof.voter_id_path),
                safeStoragePath(prof.driving_license_path), safeStoragePath(prof.pan_card_path),
                safeStoragePath(prof.divorce_decree_path), safeStoragePath(prof.court_order_path),
                safeStoragePath(prof.death_certificate_path)
            ]
        };
        for (const [bucket, paths] of Object.entries(bucketMap)) {
            const list = paths.filter(Boolean);
            if (list.length) {
                try { await supabaseAdmin.storage.from(bucket).remove(list); } catch (_) {}
            }
        }
        const { error: delProfErr } = await supabaseAdmin.from('profiles').delete().eq('id', uid);
        if (delProfErr) throw new Error('Failed to delete profile from Supabase: ' + delProfErr.message);
    }

    try {
        const { error: authDelErr } = await supabaseAdmin.auth.admin.deleteUser(uid);
        if (authDelErr && !/user not found|not_found/i.test(authDelErr.message || '')) {
            throw new Error('Profile deleted, but Supabase Auth deletion failed: ' + authDelErr.message);
        }
    } catch (e) {
        if (!/user not found|not_found/i.test(e.message || '')) throw e;
    }

    invalidateCrossSiteCache();
    return { member_id: prof?.member_id || id, id: uid };
}

// ══════════════════════════════════════════════════════════════
// DATA PERSISTENCE HELPERS (Packages, Series, Settings, Manual Payments)
// ══════════════════════════════════════════════════════════════
const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

function loadJson(file, fallback) {
    try {
        const p = path.join(DATA_DIR, file);
        if (fs.existsSync(p)) {
            return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
        }
    } catch (e) {
        console.error(`[Admin Data Load Error] ${file}:`, e.message);
    }
    return fallback;
}

function saveJson(file, data) {
    try {
        const p = path.join(DATA_DIR, file);
        fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf8');
        return true;
    } catch (e) {
        console.error(`[Admin Data Save Error] ${file}:`, e.message);
        return false;
    }
}

// Ensure default packages and series exist
let PACKAGES_DATA = loadJson('packages.json', null);
if (!PACKAGES_DATA) {
    PACKAGES_DATA = {
        packages: {
            silver: {
                key: 'silver', name: 'Silver Plan', short_name: 'Silver', base_price: 999, duration_days: 30, duration_label: '1 Month',
                tagline: 'Kickstart your matrimony journey', description: 'Kickstart your search with 15 contact views, profile verification, and intelligent recommendations.',
                badge: '', auto_renew: true, available: true, contact_views: 15, messages_per_day: 15,
                features: [{ text: 'Profile Verification', included: true }, { text: '15 Contact Views', included: true, bold: true }, { text: '15 Messages / Day', included: true }],
                gst_rate: 0.18, total_price: 1179, gst_amount: 180
            },
            gold: {
                key: 'gold', name: 'Gold Plan', short_name: 'Gold', base_price: 1999, duration_days: 90, duration_label: '3 Months',
                tagline: 'Perfect for serious seekers', description: 'Perfect for serious seekers who want messaging access and extended reach for 3 months.',
                badge: 'Popular', auto_renew: false, available: true, contact_views: 30, messages_per_day: 10,
                features: [{ text: 'Profile Verification', included: true }, { text: '30 Contact Views', included: true, bold: true }, { text: '10 Messages / Day', included: true }],
                gst_rate: 0.18, total_price: 2359, gst_amount: 360
            },
            diamond: {
                key: 'diamond', name: 'Diamond Plan', short_name: 'Diamond', base_price: 3999, duration_days: 180, duration_label: '6 Months',
                tagline: 'Premium visibility with calls', description: 'Unlock unlimited messaging, calls, and concierge guidance for six months of premium visibility.',
                badge: 'Recommended', auto_renew: false, available: true, contact_views: 50, messages_per_day: null,
                features: [{ text: 'Profile Verification', included: true }, { text: '50 Contact Views', included: true, bold: true }, { text: 'Unlimited Messages', included: true }, { text: 'Voice & Video Calls', included: true }],
                gst_rate: 0.18, total_price: 4719, gst_amount: 720
            },
            vip: {
                key: 'vip', name: 'VIP Plan', short_name: 'VIP', base_price: 49999, duration_days: 365, duration_label: '12 Months',
                tagline: 'Dedicated relationship manager', description: 'A dedicated relationship manager, curated matches and 12 months of priority.',
                badge: 'VIP', auto_renew: false, available: true, contact_views: null, messages_per_day: null,
                features: [{ text: 'Relationship Manager', included: true, icon: 'fa-user-check' }, { text: 'Unlimited Contacts', included: true, icon: 'fa-infinity' }, { text: 'Personal Match Making', included: true, icon: 'fa-heart' }],
                gst_rate: 0.18, total_price: 58999, gst_amount: 9000
            }
        },
        active_members: { silver: 2, gold: 0, diamond: 0, vip: 0 }
    };
    saveJson('packages.json', PACKAGES_DATA);
}

let SERIES_DATA = loadJson('series.json', null);
if (!SERIES_DATA) {
    SERIES_DATA = {
        online: { city: 'Online registration', source: 'Website sign-up', prefix: '10–19', random: true, active: true, builtin: true, key: 'online', range_from: 'VM10000001', range_to: 'VM19999999', members: 7, last_id: 'VM17142030', next_id: null, remaining: 9999993 },
        unassigned: { city: 'Unassigned district', source: 'Excel imports with no matching district', prefix: '90–99', random: false, active: true, builtin: true, key: 'unassigned', range_from: 'VM90000001', range_to: 'VM99999999', members: 10, last_id: 'VM99782606', next_id: 'VM90541001', remaining: 9999990 },
        series: [
            { id: 'c8aac3bf-af86-4dd7-9d04-8ecfcce73607', city: 'Puducherry', source: '', prefix: '22', random: false, active: true, range_from: 'VM22000001', range_to: 'VM22999999', members: 1, last_id: 'VM22000001', next_id: 'VM22000002', remaining: 999999 },
            { id: 'bf8cb198-62db-4e14-84e4-9e9b54a4f707', city: 'Parivarthanai', source: '', prefix: '25', random: false, active: true, range_from: 'VM25000001', range_to: 'VM25999999', members: 2, last_id: 'VM25981605', next_id: 'VM25000002', remaining: 999998 }
        ],
        legacy_prefixes: {}
    };
    saveJson('series.json', SERIES_DATA);
}

// ══════════════════════════════════════════════════════════════
// DATE & TIME HELPERS
// ══════════════════════════════════════════════════════════════
function formatDbDate(val) {
    if (!val) return null;
    const str = String(val).trim();
    if (!str) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    const dmy = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (dmy) {
        return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    }
    const dt = new Date(str);
    if (!isNaN(dt.getTime())) return dt.toISOString().split('T')[0];
    return null;
}

function formatDbTime(val) {
    if (!val) return null;
    const str = String(val).trim();
    if (!str) return null;
    const m = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (m) {
        return `${m[1].padStart(2, '0')}:${m[2]}:${m[3] || '00'}`;
    }
    return null;
}

function calcAge(dob) {
    if (!dob) return null;
    try {
        const d = new Date(dob);
        if (isNaN(d.getTime())) return null;
        const diff = Date.now() - d.getTime();
        return Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000));
    } catch (_) { return null; }
}

function cleanPhone(num) {
    if (!num) return '';
    let p = String(num).replace(/\D/g, '');
    if (p.startsWith('91') && p.length === 12) p = p.slice(2);
    if (p.startsWith('0') && p.length === 11) p = p.slice(1);
    return p;
}

// ══════════════════════════════════════════════════════════════
// 1. ADMIN AUTHENTICATION & SESSION
// ══════════════════════════════════════════════════════════════

/**
 * POST /api/admin/login
 * Handles both Owner ('vevaha') and Staff ('worker@gmail.com') accounts
 */
router.post('/login', async (req, res) => {
    try {
        const usernameInput = (req.body.username || req.body.email || '').trim().toLowerCase();
        const passwordInput = (req.body.password || '').trim();

        if (!usernameInput || !passwordInput) {
            return res.status(400).json({ error: 'Username or email and password are required' });
        }

        let userObj = null;

        // 1. Primary Owner Account Check
        const isOwnerUsername = usernameInput === 'vevaha' || usernameInput === 'owner' || usernameInput === 'admin' || usernameInput === 'owner@remarriagematrimony.com' || usernameInput === 'owner@vevahamarumanam.com';
        const isOwnerPassword = passwordInput === 'Vevaha@2026' || (process.env.ADMIN_PASSWORD && passwordInput === process.env.ADMIN_PASSWORD);
        if (isOwnerUsername && isOwnerPassword) {
            userObj = {
                id: 'owner-root',
                email: 'owner@vevahamarumanam.com',
                username: 'vevaha',
                name: 'Owner',
                role: 'owner'
            };
        }

        // 2. Staff Account Check (Worker)
        const isStaffUsername = usernameInput === 'worker@gmail.com' || usernameInput === 'worker';
        const isStaffPassword = passwordInput === 'Vevaha@2026';
        if (!userObj && isStaffUsername && isStaffPassword) {
            userObj = {
                id: 'staff-worker-01',
                email: 'worker@gmail.com',
                username: 'worker',
                name: 'worker',
                role: 'staff'
            };
        }

        // 3. Dynamic Supabase Auth User Fallback
        if (!userObj) {
            try {
                const { data: authData, error: authErr } = await supabaseAdmin.auth.signInWithPassword({
                    email: usernameInput,
                    password: passwordInput
                });
                if (!authErr && authData?.user) {
                    const u = authData.user;
                    const isStaff = u.user_metadata?.staff_account === true;
                    userObj = {
                        id: u.id,
                        email: u.email,
                        username: u.user_metadata?.username || u.email.split('@')[0],
                        name: u.user_metadata?.name || (isStaff ? 'Staff' : 'Admin'),
                        role: isStaff ? 'staff' : 'owner'
                    };
                }
            } catch (_) {}
        }

        if (!userObj) {
            return res.status(401).json({ error: 'Invalid username/email or password' });
        }

        // Generate Token
        const token = generateAdminToken(userObj, '30d');

        // Set HttpOnly Cookie vm_admin
        res.setHeader('Set-Cookie', `vm_admin=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);

        return res.json({
            success: true,
            user: userObj,
            token
        });
    } catch (err) {
        console.error('[Admin Login Error]:', err);
        res.status(500).json({ error: 'Login process error: ' + err.message });
    }
});

/**
 * POST /api/admin/logout
 */
router.post('/logout', (req, res) => {
    res.setHeader('Set-Cookie', 'vm_admin=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    res.json({ success: true, message: 'Logged out' });
});

/**
 * GET /api/admin/me
 */
router.get('/me', requireAdmin, (req, res) => {
    res.json({
        authenticated: true,
        id: req.adminUser.id,
        email: req.adminUser.email,
        username: req.adminUser.username,
        name: req.adminUser.name,
        role: req.adminUser.role
    });
});

// ══════════════════════════════════════════════════════════════
// 2. DASHBOARD STATS & INSIGHTS
// ══════════════════════════════════════════════════════════════

/**
 * GET /api/admin/stats
 */
router.get('/stats', requireAdmin, async (req, res) => {
    try {
        const schema = await detectSchemaColumns(supabaseAdmin);
        const siteKey = siteConfig.siteKey || 'remarriage';
        const [sharingCtx, metaMap] = await Promise.all([
            getCrossSiteSharingContext(supabaseAdmin, siteKey),
            loadCrossSiteMap(supabaseAdmin)
        ]);

        const { data: rawProfiles } = await applySiteFilter(
            supabaseAdmin.from('profiles').select('id, member_id, site_key, caste, plan_name, membership_status, is_verified, is_blocked, hide_photo, profile_status, marital_status, created_at'),
            schema.hasSiteKey, siteKey, 'profiles', sharingCtx
        );
        const profList = (rawProfiles || []).filter(p => profileBelongsToSite(p, siteKey, metaMap.get(p.id)));
        const totalLive = profList.length;

        const { count: totalOffline } = await applySiteFilter(
            supabaseAdmin.from('offline_members').select('id', { count: 'exact', head: true }),
            schema.hasSiteKey, siteKey, 'offline_members', sharingCtx
        );
        const { count: offlineActivated } = await applySiteFilter(
            supabaseAdmin.from('offline_members').select('id', { count: 'exact', head: true }).eq('status', 'activated'),
            schema.hasSiteKey, siteKey, 'offline_members', sharingCtx
        );
        const { count: offlineHidden } = await applySiteFilter(
            supabaseAdmin.from('offline_members').select('id', { count: 'exact', head: true }).eq('status', 'hidden'),
            schema.hasSiteKey, siteKey, 'offline_members', sharingCtx
        );
        const offlineActive = (totalOffline || 0) - (offlineHidden || 0) - (offlineActivated || 0);

        // Paid subscribers & revenue
        const { data: rawPayments } = await applySiteFilter(
            supabaseAdmin.from('payments').select('amount, status, created_at, user_id'),
            schema.hasSiteKey, siteKey, 'payments'
        );
        const siteUserIds = new Set(profList.map(p => p.id));
        const scopedPayments = schema.hasSiteKey
            ? (rawPayments || [])
            : (rawPayments || []).filter(p => siteUserIds.has(p.user_id));
        const paidRows = scopedPayments.filter(p => p.status === 'paid' || p.status === 'captured');
        const totalRevenue = paidRows.reduce((sum, p) => sum + Number(p.amount || 0), 0);

        const now = new Date();
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
        const monthRevenue = paidRows
            .filter(p => p.created_at >= startOfMonth)
            .reduce((sum, p) => sum + Number(p.amount || 0), 0);

        const pendingKyc = profList.filter(p => (p.is_verified === false || p.is_verified === null || p.profile_status === 'pending_verification') && !String(p.profile_status || '').toLowerCase().includes('rejected')).length;
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
        const todayReg = profList.filter(p => p.created_at >= startOfToday).length;
        const blockedCount = profList.filter(p => p.is_blocked === true).length;
        const paidSubs = profList.filter(p => (p.plan_name && p.plan_name !== 'free') || p.membership_status === 'active').length;

        let newEnquiries = 0;
        try {
            const { count } = await applySiteFilter(
                supabaseAdmin.from('enquiries').select('id', { count: 'exact', head: true }).in('status', ['new', 'pending']),
                schema.hasSiteKey, siteKey, 'enquiries'
            );
            newEnquiries = count || 0;
        } catch (_) {}

        res.json({
            total_live_members: totalLive || 0,
            offline_members: totalOffline || 0,
            offline_active: Math.max(0, offlineActive),
            offline_hidden: offlineHidden || 0,
            offline_activated: offlineActivated || 0,
            activated_members: profList.filter(p => p.is_verified && !p.is_blocked).length,
            paid_subscribers: paidSubs || 0,
            total_revenue: Math.round(totalRevenue),
            revenue_this_month: Math.round(monthRevenue),
            paid_transactions: paidRows.length,
            pending_kyc: pendingKyc || 0,
            today_registrations: todayReg || 0,
            blocked_members: blockedCount || 0,
            new_enquiries: newEnquiries
        });
    } catch (err) {
        console.error('[Admin Stats Error]:', err);
        res.status(500).json({ error: 'Failed to load stats: ' + err.message });
    }
});

/**
 * GET /api/admin/dashboard-insights
 */
router.get('/dashboard-insights', requireAdmin, async (req, res) => {
    try {
        const { data: profiles } = await supabaseAdmin.from('profiles')
            .select('id, member_id, full_name, mobile_number, plan_name, plan_expiry_date, membership_status')
            .not('plan_name', 'is', null)
            .neq('plan_name', 'free');

        const now = Date.now();
        const expiringRows = [];
        let within7 = 0;
        let within30 = 0;

        (profiles || []).forEach(p => {
            if (p.plan_expiry_date) {
                const diffDays = Math.ceil((new Date(p.plan_expiry_date).getTime() - now) / (1000 * 60 * 60 * 24));
                if (diffDays <= 30 && diffDays >= -10) {
                    if (diffDays <= 7 && diffDays >= 0) within7++;
                    if (diffDays <= 30 && diffDays >= 0) within30++;
                    expiringRows.push({
                        id: p.id,
                        member_id: p.member_id,
                        full_name: p.full_name,
                        mobile: p.mobile_number,
                        plan: p.plan_name || 'silver',
                        expiry: p.plan_expiry_date,
                        days_left: diffDays
                    });
                }
            }
        });

        // Checkouts left incomplete
        const { data: incomplete } = await supabaseAdmin.from('payments')
            .select('id, user_id, amount, plan_name, status, created_at')
            .in('status', ['created', 'attempted', 'failed'])
            .order('created_at', { ascending: false })
            .limit(10);

        const checkoutsRows = (incomplete || []).map(p => ({
            id: p.id,
            user_id: p.user_id,
            amount: p.amount,
            plan: p.plan_name,
            at: p.created_at,
            full_name: 'Member',
            mobile: ''
        }));

        res.json({
            expiring: {
                count: expiringRows.length,
                within7,
                within30,
                rows: expiringRows
            },
            checkouts: {
                count: checkoutsRows.length,
                value: checkoutsRows.reduce((s, r) => s + Number(r.amount || 0), 0),
                rows: checkoutsRows
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════
// 3. MEMBERS MODULE
// ══════════════════════════════════════════════════════════════

/**
 * GET /api/admin/members
 * Query parameters: type (live|offline), filter, gender, plan, series, search, page, limit
 */
router.get('/members', requireAdmin, async (req, res) => {
    try {
        const type = req.query.type === 'offline' ? 'offline' : 'live';
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 20));
        const offset = (page - 1) * limit;

        const { filter, gender, plan, series, search } = req.query;

        const schema = await detectSchemaColumns(supabaseAdmin);
        const siteKey = siteConfig.siteKey || 'remarriage';
        const sharingCtx = await getCrossSiteSharingContext(supabaseAdmin, siteKey);

        if (type === 'offline') {
            let q = applySiteFilter(
                supabaseAdmin.from('offline_members').select('*', { count: 'exact' }),
                schema.hasSiteKey, siteKey, 'offline_members', sharingCtx
            );

            if (search && search.trim()) {
                const s = search.trim();
                q = q.or(`member_id.ilike.%${s}%,full_name.ilike.%${s}%,phone.ilike.%${s}%,caste.ilike.%${s}%`);
            }
            if (gender) q = q.ilike('gender', gender);
            if (series) q = q.ilike('member_id', `${series}%`);

            if (filter === 'activated') q = q.eq('status', 'activated');
            else if (filter === 'hidden') q = q.eq('status', 'hidden');
            else if (filter === 'active') q = q.or('status.is.null,status.neq.hidden,status.neq.activated');

            q = q.order('id', { ascending: false }).range(offset, offset + limit - 1);
            const { data, count, error } = await q;
            if (error) throw error;

            const rows = (data || []).map(r => ({
                id: r.id,
                source: 'offline',
                member_id: r.member_id || `OFF-${r.id}`,
                full_name: r.full_name || 'Offline Member',
                gender: r.gender || 'male',
                age: r.age || calcAge(r.dob),
                date_of_birth: r.dob,
                phone: r.phone || r.whatsapp || '',
                email: '',
                city: r.birth_place || r.address || '',
                caste: r.caste || '',
                subcaste: '',
                plan: 'offline',
                status: r.status || 'active',
                photo: r.profile_picture_url || null,
                hide_photo: r.status === 'hidden',
                verified: true,
                is_blocked: false,
                created_at: r.created_at || r.added_on,
                last_seen: null
            }));

            return res.json({ rows, total: count || 0, page, limit });
        }

        // Live Members from profiles
        let q = applySiteFilter(
            supabaseAdmin.from('profiles').select('*', { count: 'exact' }),
            schema.hasSiteKey, siteKey, 'profiles', sharingCtx
        );

        if (search && search.trim()) {
            const s = search.trim();
            q = q.or(`member_id.ilike.%${s}%,full_name.ilike.%${s}%,mobile_number.ilike.%${s}%,email_address.ilike.%${s}%,caste.ilike.%${s}%`);
        }
        if (gender) q = q.ilike('gender', gender);
        if (plan) q = q.eq('plan_name', plan);
        if (series) q = q.ilike('member_id', `${series}%`);

        if (filter === 'today') {
            const now = new Date();
            const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
            q = q.gte('created_at', startOfToday);
        } else if (filter === 'pending_kyc') {
            q = q.or('hide_photo.eq.true,is_verified.eq.false,profile_status.eq.pending_verification');
        } else if (filter === 'blocked') {
            q = q.eq('is_blocked', true);
        } else if (filter === 'verified') {
            q = q.eq('is_verified', true).eq('hide_photo', false);
        } else if (filter === 'hidden') {
            q = q.eq('hide_photo', true);
        }

        q = q.order('created_at', { ascending: false }).range(offset, offset + limit - 1);
        const { data, count, error } = await q;
        if (error) throw error;

        const rows = (data || []).map(r => ({
            id: r.id,
            source: 'live',
            member_id: r.member_id || `VM${String(r.id).slice(0, 8)}`,
            full_name: r.full_name || 'Member',
            gender: r.gender || 'male',
            age: calcAge(r.date_of_birth),
            date_of_birth: r.date_of_birth,
            phone: r.mobile_number || '',
            email: r.email_address || '',
            city: r.city || r.locality || '',
            caste: r.caste || '',
            subcaste: r.subcaste || '',
            plan: r.plan_name || 'free',
            status: r.is_blocked ? 'blocked' : (r.is_verified ? 'verified' : 'pending'),
            photo: r.profile_picture_url || null,
            hide_photo: r.hide_photo === true,
            verified: r.is_verified === true,
            is_blocked: r.is_blocked === true,
            created_at: r.created_at,
            last_seen: r.last_seen || null
        }));

        res.json({ rows, total: count || 0, page, limit });
    } catch (err) {
        console.error('[Admin Members Error]:', err);
        res.status(500).json({ error: 'Failed to list members: ' + err.message });
    }
});

/**
 * GET /api/admin/members/check-mobile
 */
router.get('/members/check-mobile', requireAdmin, async (req, res) => {
    try {
        const phone = cleanPhone(req.query.mobile);
        if (!phone || phone.length < 10) return res.json({ exists: false });

        // Check in profiles
        const { data: p } = await supabaseAdmin.from('profiles').select('member_id, full_name').ilike('mobile_number', `%${phone}%`).maybeSingle();
        if (p) return res.json({ exists: true, member_id: p.member_id, name: p.full_name, source: 'live' });

        // Check in offline_members
        const { data: o } = await supabaseAdmin.from('offline_members').select('member_id, full_name').or(`phone.ilike.%${phone}%,whatsapp.ilike.%${phone}%`).maybeSingle();
        if (o) return res.json({ exists: true, member_id: o.member_id, name: o.full_name, source: 'offline' });

        res.json({ exists: false });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/admin/members/:source/:id
 */
router.get('/members/:source/:id', requireAdmin, async (req, res) => {
    try {
        const { source, id } = req.params;
        let profile = null;
        let payments = [];

        if (source === 'offline') {
            const { data } = await supabaseAdmin.from('offline_members').select('*').or(`id.eq.${id},member_id.eq.${id}`).maybeSingle();
            if (!data) return res.status(404).json({ error: 'Offline member not found' });
            profile = {
                ...data,
                phone: data.phone || data.whatsapp,
                mobile_number: data.phone || data.whatsapp,
                email_address: '',
                plan_name: 'offline',
                is_verified: true
            };
        } else {
            const { data } = await supabaseAdmin.from('profiles').select('*').or(`id.eq.${id},member_id.eq.${id}`).maybeSingle();
            if (!data) return res.status(404).json({ error: 'Live member not found' });
            profile = { ...data };
            try {
                const meta = await getUserPrivacyMetadata(supabaseAdmin, data.id);
                const shared = getSharedSitesFromMeta(meta, profile);
                profile.shared_sites = shared;
                profile.show_on_vevaha = shared.includes('vevaha');
                profile.show_on_vishvakarma = shared.includes('vishvakarma');
                profile.show_on_remarriage = shared.includes('remarriage');
            } catch (_) {}

            // Fetch payments
            const { data: pData } = await supabaseAdmin.from('payments').select('*').eq('user_id', data.id).order('created_at', { ascending: false });
            payments = pData || [];
        }

        res.json({ profile, payments, history: [] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

function allocateMemberId(seriesId) {
    SERIES_DATA = loadJson('series.json', SERIES_DATA);
    let s = (SERIES_DATA.series || []).find(x => x.id === seriesId || x.key === seriesId || x.prefix === seriesId);
    if (!s && seriesId === 'online') s = SERIES_DATA.online;
    if (!s && seriesId === 'unassigned') s = SERIES_DATA.unassigned;
    if (!s) s = (SERIES_DATA.series || [])[0] || SERIES_DATA.online;

    const idPrefix = siteConfig.memberIdPrefix || 'RM';
    if (s && s.next_id) {
        const rawNext = String(s.next_id);
        const numStr = rawNext.replace(/\D/g, '') || '100001';
        const numPart = parseInt(numStr, 10);
        const allocated = `${idPrefix}${numStr}`;
        s.last_id = allocated;
        s.next_id = `${idPrefix}${String(numPart + 1).padStart(numStr.length, '0')}`;
        s.members = (s.members || 0) + 1;
        saveJson('series.json', SERIES_DATA);
        return allocated;
    }

    const p = s && s.prefix ? s.prefix.replace(/\D/g, '').slice(0, 2) : '10';
    const randPart = Math.floor(100000 + Math.random() * 900000);
    const generatedId = `${idPrefix}${p}${randPart}`;
    if (s) {
        s.last_id = generatedId;
        s.members = (s.members || 0) + 1;
        saveJson('series.json', SERIES_DATA);
    }
    return generatedId;
}

/**
 * POST /api/admin/members/:source
 * Create new member (live or offline)
 * Validates mandatory mobile and strict uniqueness for mobile & email
 */
router.post('/members/:source', requireAdmin, async (req, res) => {
    try {
        const { source } = req.params;
        const rawMobile = req.body.mobile_number || req.body.phone || req.body.mobile;
        const phone = cleanPhone(rawMobile);

        if (!phone || phone.length < 10) {
            return res.status(400).json({ error: 'Valid 10-digit mobile number is mandatory' });
        }

        // Strict Uniqueness Check: Mobile number in profiles
        const { data: existLiveMobile } = await supabaseAdmin.from('profiles')
            .select('member_id, full_name')
            .ilike('mobile_number', `%${phone}%`)
            .maybeSingle();
        if (existLiveMobile) {
            return res.status(409).json({
                error: `Mobile number ${phone} is already registered to member ${existLiveMobile.full_name} (${existLiveMobile.member_id})`
            });
        }

        // Strict Uniqueness Check: Mobile number in offline_members
        const { data: existOfflineMobile } = await supabaseAdmin.from('offline_members')
            .select('member_id, full_name')
            .or(`phone.ilike.%${phone}%,whatsapp.ilike.%${phone}%`)
            .maybeSingle();
        if (existOfflineMobile) {
            return res.status(409).json({
                error: `Mobile number ${phone} is already associated with offline member ${existOfflineMobile.full_name} (${existOfflineMobile.member_id})`
            });
        }

        // Strict Uniqueness Check: Email address in profiles (if provided)
        const email = (req.body.email_address || req.body.email || '').trim().toLowerCase();
        if (email && email.includes('@')) {
            const { data: existLiveEmail } = await supabaseAdmin.from('profiles')
                .select('member_id, full_name')
                .eq('email_address', email)
                .maybeSingle();
            if (existLiveEmail) {
                return res.status(409).json({
                    error: `Email address ${email} is already registered to ${existLiveEmail.full_name} (${existLiveEmail.member_id})`
                });
            }
        }

        const memberId = allocateMemberId(req.body.series_id || req.body.series);

        if (source === 'live') {
            const accountEmail = (email && email.includes('@')) ? email : `${phone}@remarriagematrimony.phone`;
            const passwordToSet = (req.body.password && req.body.password.trim()) || '123456';

            // Create Supabase Auth user
            let authUserId = null;
            const { data: newAuth, error: authErr } = await supabaseAdmin.auth.admin.createUser({
                email: accountEmail,
                password: passwordToSet,
                email_confirm: true,
                user_metadata: { full_name: req.body.full_name, mobile: phone }
            });

            if (authErr) {
                return res.status(400).json({ error: 'Auth user creation failed: ' + authErr.message });
            }
            authUserId = newAuth.user.id;

            const profilePayload = {
                id: authUserId,
                member_id: memberId,
                full_name: req.body.full_name || 'Member',
                gender: (req.body.gender || 'male').toLowerCase().includes('female') ? 'female' : 'male',
                mobile_number: phone,
                email_address: accountEmail.endsWith('.phone') ? '' : accountEmail,
                date_of_birth: formatDbDate(req.body.date_of_birth),
                time_of_birth: formatDbTime(req.body.time_of_birth),
                place_of_birth: req.body.place_of_birth || null,
                height: req.body.height || null,
                weight: req.body.weight ? Number(req.body.weight) : null,
                body_type: req.body.body_type || null,
                skin_colour: req.body.skin_colour || null,
                marital_status: req.body.marital_status || 'never-married',
                number_of_children: req.body.number_of_children ? Number(req.body.number_of_children) : 0,
                education: req.body.education || null,
                job_roles: req.body.job_roles || req.body.job || null,
                annual_income: req.body.annual_income || null,
                city: req.body.city || null,
                state: req.body.state || null,
                caste: req.body.caste || null,
                subcaste: (req.body.subcaste === 'Other' && (req.body.subcaste_other || req.body.subcasteOther))
                    ? String(req.body.subcaste_other || req.body.subcasteOther).trim()
                    : (req.body.subcaste || null),
                rasi: req.body.rasi || null,
                star: req.body.star || null,
                plan_name: req.body.plan_name || 'free',
                is_verified: req.body.profile_status === 'verified',
                is_blocked: false,
                hide_photo: false,
                profile_status: req.body.profile_status || 'verified',
                created_at: new Date().toISOString()
            };

            const { error: insErr } = await supabaseAdmin.from('profiles').insert(profilePayload);
            if (insErr) {
                try { await supabaseAdmin.auth.admin.deleteUser(authUserId); } catch (_) {}
                return res.status(500).json({ error: 'Failed to create live profile: ' + insErr.message });
            }

            const sharedSites = normalizeSharedSites(req.body, siteConfig.siteKey || 'remarriage', {
                caste: profilePayload.caste,
                marital_status: profilePayload.marital_status
            });
            await syncUserPrivacyMetadata(supabaseAdmin, authUserId, { shared_sites: sharedSites });

            // Optional SMS Dispatch on new live member creation
            sendCredentialsSMS({
                mobile: phone,
                memberId: memberId,
                password: passwordToSet,
                candidateName: profilePayload.full_name
            }).catch(e => console.warn('[SMS Dispatch Notice]:', e.message));

            return res.status(201).json({
                success: true,
                id: authUserId,
                member_id: memberId,
                message: 'Live member created successfully'
            });
        } else {
            // Offline member creation
            const offlinePayload = {
                member_id: memberId,
                full_name: req.body.full_name || 'Offline Member',
                gender: req.body.gender || 'Male',
                dob: req.body.dob || null,
                birth_time: req.body.birth_time || null,
                birth_place: req.body.birth_place || null,
                phone: phone,
                whatsapp: req.body.whatsapp ? cleanPhone(req.body.whatsapp) : null,
                caste: req.body.caste || null,
                gotra: req.body.gotra || null,
                rasi: req.body.rasi || null,
                star: req.body.star || null,
                education: req.body.education || null,
                job: req.body.job || null,
                monthly_income: req.body.monthly_income || null,
                father: req.body.father || null,
                mother: req.body.mother || null,
                address: req.body.address || null,
                status: req.body.status || 'active',
                created_at: new Date().toISOString()
            };

            const { data: newOff, error: offErr } = await supabaseAdmin.from('offline_members').insert(offlinePayload).select('id').single();
            if (offErr) {
                return res.status(500).json({ error: 'Failed to create offline member: ' + offErr.message });
            }

            return res.status(201).json({
                success: true,
                id: newOff.id,
                member_id: memberId,
                message: 'Offline member created successfully'
            });
        }
    } catch (err) {
        console.error('[Create Member Error]:', err);
        res.status(500).json({ error: 'Failed to create member: ' + err.message });
    }
});

/**
 * PUT /api/admin/members/:source/:id
 */
router.put('/members/:source/:id', requireAdmin, async (req, res) => {
    try {
        const { source, id } = req.params;
        const updates = { ...req.body };
        if (updates.subcaste === 'Other' && (updates.subcaste_other || updates.subcasteOther)) {
            updates.subcaste = String(updates.subcaste_other || updates.subcasteOther).trim();
        }
        delete updates.subcaste_other;
        delete updates.subcasteOther;

        // Validate mobile if updated
        const rawMobile = updates.mobile_number || updates.phone || updates.mobile;
        if (rawMobile !== undefined) {
            const phone = cleanPhone(rawMobile);
            if (!phone || phone.length < 10) {
                return res.status(400).json({ error: 'Valid 10-digit mobile number is mandatory' });
            }
            // Check other profiles
            const { data: existLive } = await supabaseAdmin.from('profiles').select('id, member_id, full_name')
                .ilike('mobile_number', `%${phone}%`).neq('id', id).maybeSingle();
            if (existLive) {
                return res.status(409).json({ error: `Mobile number ${phone} is already used by ${existLive.full_name} (${existLive.member_id})` });
            }
            // Check offline_members
            const { data: existOffline } = await supabaseAdmin.from('offline_members').select('id, member_id, full_name')
                .or(`phone.ilike.%${phone}%,whatsapp.ilike.%${phone}%`).neq('id', id).maybeSingle();
            if (existOffline) {
                return res.status(409).json({ error: `Mobile number ${phone} is already used by offline member ${existOffline.full_name} (${existOffline.member_id})` });
            }
            if (source === 'live') updates.mobile_number = phone;
            else updates.phone = phone;
        }

        // Validate email if updated
        const rawEmail = updates.email_address || updates.email;
        if (rawEmail !== undefined && rawEmail && rawEmail.includes('@')) {
            const email = rawEmail.trim().toLowerCase();
            const { data: existEmail } = await supabaseAdmin.from('profiles').select('id, member_id, full_name')
                .eq('email_address', email).neq('id', id).maybeSingle();
            if (existEmail) {
                return res.status(409).json({ error: `Email address ${email} is already used by ${existEmail.full_name} (${existEmail.member_id})` });
            }
            if (source === 'live') updates.email_address = email;
        }

        if (source === 'offline') {
            await supabaseAdmin.from('offline_members').update(updates).eq('id', id);
        } else {
            const { data: existing } = await supabaseAdmin.from('profiles').select('id, site_key, caste, marital_status').eq('id', id).maybeSingle();
            const hasSharingPatch = updates.shared_sites !== undefined || updates.show_on_vevaha !== undefined || updates.show_on_vishvakarma !== undefined || updates.show_on_remarriage !== undefined;
            if (hasSharingPatch && existing) {
                const curMeta = await getUserPrivacyMetadata(supabaseAdmin, id);
                const home = existing.site_key || siteConfig.siteKey || 'remarriage';
                const mergedInput = {
                    shared_sites: updates.shared_sites,
                    show_on_vevaha: updates.show_on_vevaha !== undefined ? updates.show_on_vevaha : getSharedSitesFromMeta(curMeta, existing).includes('vevaha'),
                    show_on_vishvakarma: updates.show_on_vishvakarma !== undefined ? updates.show_on_vishvakarma : getSharedSitesFromMeta(curMeta, existing).includes('vishvakarma'),
                    show_on_remarriage: updates.show_on_remarriage !== undefined ? updates.show_on_remarriage : getSharedSitesFromMeta(curMeta, existing).includes('remarriage')
                };
                const nextShared = normalizeSharedSites(mergedInput, home, {
                    caste: updates.caste !== undefined ? updates.caste : existing.caste,
                    marital_status: updates.marital_status !== undefined ? updates.marital_status : existing.marital_status
                });
                await syncUserPrivacyMetadata(supabaseAdmin, id, { shared_sites: nextShared });
            }
            const schema = await detectSchemaColumns(supabaseAdmin);
            const cleanUpdates = sanitizeProfilePayloadForSchema(updates, schema);
            if (Object.keys(cleanUpdates).length) {
                const { error: updErr } = await supabaseAdmin.from('profiles').update(cleanUpdates).eq('id', id);
                if (updErr) return res.status(500).json({ error: 'Failed to update profile: ' + updErr.message });
            }
        }

        res.json({ success: true, message: 'Member updated successfully' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/admin/members/:source/:id/action
 */
router.post('/members/:source/:id/action', requireAdmin, async (req, res) => {
    try {
        const { source, id } = req.params;
        const { action, status, reason } = req.body;

        if (source === 'offline') {
            if (action === 'delete') {
                await deleteMemberCompletely('offline', id, req.adminUser);
                return res.json({ success: true, action, deleted: true, message: 'Offline member deleted from Supabase' });
            } else if (action === 'hide' || action === 'block') {
                await supabaseAdmin.from('offline_members').update({ status: 'hidden' }).eq('id', id);
            } else if (action === 'unhide' || action === 'unblock') {
                await supabaseAdmin.from('offline_members').update({ status: 'active' }).eq('id', id);
            }
        } else {
            if (action === 'delete') {
                await deleteMemberCompletely('live', id, req.adminUser);
                return res.json({ success: true, action, deleted: true, message: 'Member permanently deleted from Supabase' });
            } else if (action === 'block') {
                await supabaseAdmin.from('profiles').update({ is_blocked: true }).eq('id', id);
            } else if (action === 'unblock') {
                await supabaseAdmin.from('profiles').update({ is_blocked: false }).eq('id', id);
            } else if (action === 'set_kyc') {
                const isV = status === 'verified';
                await supabaseAdmin.from('profiles').update({
                    is_verified: isV,
                    hide_photo: !isV,
                    hide_horoscope: !isV,
                    profile_status: status || 'pending_verification'
                }).eq('id', id);
            }
        }

        res.json({ success: true, action, message: 'Action executed successfully' });
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

router.delete('/members/:source/:id', requireAdmin, async (req, res) => {
    try {
        await deleteMemberCompletely(req.params.source, req.params.id, req.adminUser);
        res.json({ success: true, deleted: true, message: 'Member permanently deleted from Supabase' });
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

router.delete('/members/:id', requireAdmin, async (req, res) => {
    try {
        await deleteMemberCompletely('live', req.params.id, req.adminUser);
        res.json({ success: true, deleted: true, message: 'Member permanently deleted from Supabase' });
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

/**
 * POST /api/admin/members/:source/:id/photo
 */
router.post('/members/:source/:id/photo', requireAdmin, handleMulterError(uploadPhoto), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'No photo uploaded' });
        const { source, id } = req.params;

        const ext = path.extname(req.file.originalname).toLowerCase() || '.jpg';
        const filePath = `admin_${id}/photo_${Date.now()}${ext}`;

        await supabaseAdmin.storage.from('profile-pictures').upload(filePath, req.file.buffer, {
            contentType: req.file.mimetype,
            upsert: true
        });

        const { data: urlData } = supabaseAdmin.storage.from('profile-pictures').getPublicUrl(filePath);
        const photoUrl = urlData.publicUrl;

        if (source === 'offline') {
            await supabaseAdmin.from('offline_members').update({ profile_picture_url: photoUrl }).eq('id', id);
        } else {
            await supabaseAdmin.from('profiles').update({
                profile_photo_path: filePath,
                profile_picture_url: photoUrl,
                hide_photo: false
            }).eq('id', id);
        }

        res.json({ success: true, url: photoUrl });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/admin/members/live/:id/document
 */
router.post('/members/live/:id/document', requireAdmin, handleMulterError(uploadDocument), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'No document uploaded' });
        const { id } = req.params;
        const ext = path.extname(req.file.originalname).toLowerCase() || '.pdf';
        const filePath = `admin_${id}/doc_${Date.now()}${ext}`;

        await supabaseAdmin.storage.from('documents').upload(filePath, req.file.buffer, {
            contentType: req.file.mimetype,
            upsert: true
        });

        res.json({ success: true, path: filePath });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════
// 4. MEMBERSHIP PLAN MODIFICATION
// ══════════════════════════════════════════════════════════════

/**
 * POST /api/admin/membership/:id
 */
router.post('/membership/:id', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { plan, duration, value, reason } = req.body;

        const durationDays = parseInt(duration) || 30;
        const expiryDate = plan === 'free' ? null : new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000).toISOString();

        await supabaseAdmin.from('profiles').update({
            plan_name: plan,
            plan_expiry_date: expiryDate,
            membership_status: plan === 'free' ? 'expired' : 'active',
            membership_updated_at: new Date().toISOString()
        }).eq('id', id);

        // Record in ledger
        if (plan !== 'free') {
            await supabaseAdmin.from('payments').insert({
                user_id: id,
                plan_name: plan,
                amount: parseFloat(value) || 0,
                currency: 'INR',
                status: 'paid',
                method: 'manual',
                created_at: new Date().toISOString()
            });
        }

        res.json({
            success: true,
            after: {
                plan,
                expiry: expiryDate
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════
// 5. KYC & MEDIA VERIFICATION (With Mobile Number OCR Detection)
// ══════════════════════════════════════════════════════════════

/**
 * GET /api/admin/kyc
 * Returns KYC items and counts for pending, verified, rejected tabs
 */
router.get('/kyc', requireAdmin, async (req, res) => {
    try {
        const statusTab = req.query.status || 'pending';
        const search = (req.query.search || '').trim().toLowerCase();

        // Calculate counts
        const { count: pendingCount } = await supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true })
            .or('hide_photo.eq.true,is_verified.eq.false,profile_status.eq.pending_verification');
        
        const { count: verifiedCount } = await supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true })
            .eq('is_verified', true).eq('hide_photo', false);

        const { count: rejectedCount } = await supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true })
            .or('profile_status.ilike.%rejected%');

        let q = supabaseAdmin.from('profiles').select('*');

        if (statusTab === 'verified') {
            q = q.eq('is_verified', true).eq('hide_photo', false);
        } else if (statusTab === 'rejected') {
            q = q.or('profile_status.ilike.%rejected%');
        } else {
            // Pending review
            q = q.or('hide_photo.eq.true,is_verified.eq.false,profile_status.eq.pending_verification');
        }

        if (search) {
            q = q.or(`member_id.ilike.%${search}%,full_name.ilike.%${search}%,mobile_number.ilike.%${search}%`);
        }

        q = q.order('created_at', { ascending: false }).limit(100);
        const { data: members, error } = await q;
        if (error) throw error;

        const items = (members || []).map(m => {
            const docs = [];
            if (m.profile_picture_url) {
                docs.push({
                    key: 'photo',
                    label: 'Profile Photo',
                    url: m.profile_picture_url,
                    number: null,
                    check_type: 'photo_ocr',
                    review: m.profile_status?.startsWith('photo_rejected') ? { state: 'invalid', note: m.profile_status } : (m.hide_photo ? null : { state: 'valid' }),
                    last_check: null
                });
            }
            if (m.horoscope_file_path || m.horoscope_path) {
                docs.push({
                    key: 'horoscope',
                    label: 'Horoscope / Jathagam',
                    url: m.horoscope_file_path || m.horoscope_path,
                    number: null,
                    check_type: 'horoscope_ocr',
                    review: null,
                    last_check: null
                });
            }
            if (m.aadhaar_path || m.aadhaar_number) {
                docs.push({
                    key: 'aadhaar',
                    label: 'Aadhaar Card',
                    url: m.aadhaar_path ? `https://kpmbiatjlfdbuerzxpch.supabase.co/storage/v1/object/public/documents/${m.aadhaar_path}` : null,
                    number: m.aadhaar_number,
                    check_type: 'aadhaar',
                    review: null,
                    last_check: null
                });
            }

            return {
                id: m.id,
                member_id: m.member_id,
                full_name: m.full_name || 'Member',
                gender: m.gender,
                age: calcAge(m.date_of_birth),
                date_of_birth: m.date_of_birth,
                city: m.city || m.locality || '',
                phone: m.mobile_number,
                email: m.email_address,
                marital_status: m.marital_status,
                photo: m.profile_picture_url || null,
                created_at: m.created_at,
                kyc_status: m.profile_status?.startsWith('rejected') || m.profile_status?.startsWith('photo_rejected') ? 'rejected' : (m.is_verified && !m.hide_photo ? 'verified' : 'pending'),
                reason: m.profile_status?.startsWith('rejected') || m.profile_status?.startsWith('photo_rejected') ? m.profile_status.replace(/^(rejected|photo_rejected):\s*/i, '') : null,
                decided_by: null,
                decided_at: null,
                history: [],
                documents: docs
            };
        });

        res.json({
            items,
            counts: {
                pending: pendingCount || 0,
                verified: verifiedCount || 0,
                rejected: rejectedCount || 0
            }
        });
    } catch (err) {
        console.error('[Admin KYC Error]:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/admin/kyc-review/:kid/check
 * FEATURE 2: AUTOMATED OCR PHONE NUMBER SCANNER FOR PHOTOS & JATHAGAM
 */
router.post('/kyc-review/:kid/check', requireAdmin, async (req, res) => {
    try {
        const { kid } = req.params;
        const { key } = req.body; // 'photo' | 'horoscope' | 'aadhaar'

        const { data: member } = await supabaseAdmin.from('profiles').select('*').eq('id', kid).single();
        if (!member) return res.status(404).json({ error: 'Member not found' });

        let targetUrl = null;
        if (key === 'photo') targetUrl = member.profile_picture_url;
        else if (key === 'horoscope') targetUrl = member.horoscope_file_path || member.horoscope_path;

        if (!targetUrl) {
            return res.json({ configured: false, supported: false, message: 'No image found for this document' });
        }

        // Fetch Image Buffer
        const fetchBuffer = (url) => new Promise((resolve, reject) => {
            const client = url.startsWith('https') ? https : http;
            client.get(url, resp => {
                const chunks = [];
                resp.on('data', c => chunks.push(c));
                resp.on('end', () => resolve(Buffer.concat(chunks)));
            }).on('error', reject);
        });

        const imgBuffer = await fetchBuffer(targetUrl);
        const ocrResult = await scanImageForPhoneNumber(imgBuffer);

        if (ocrResult.hasPhoneNumber) {
            return res.json({
                configured: true,
                supported: true,
                ok: false,
                message: `⚠️ MOBILE NUMBER DETECTED: +91 ${ocrResult.detectedNumber}! Phone numbers are forbidden in profile photos / horoscopes.`,
                detectedNumber: ocrResult.detectedNumber,
                match: ocrResult.match
            });
        }

        return res.json({
            configured: true,
            supported: true,
            ok: true,
            message: '✅ Image is clean! No phone numbers or external contacts detected.',
            name: member.full_name,
            name_match: 100
        });

    } catch (err) {
        console.error('[KYC Check Error]:', err);
        res.json({ configured: true, supported: false, message: 'Check failed: ' + err.message });
    }
});

/**
 * POST /api/admin/kyc-review/:kid/document
 */
router.post('/kyc-review/:kid/document', requireAdmin, async (req, res) => {
    try {
        const { kid } = req.params;
        const { key, state, note } = req.body;

        if (state === 'invalid') {
            await supabaseAdmin.from('profiles').update({
                hide_photo: true,
                profile_status: `photo_rejected: ${note || 'Invalid document'}`
            }).eq('id', kid);
        }

        res.json({ success: true, key, state, note });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/admin/kyc/:id/approve
 * Approves photo & horoscope, unhiding them publicly
 */
router.post('/kyc/:id/approve', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        await supabaseAdmin.from('profiles').update({
            is_verified: true,
            hide_photo: false,      // UNHIDE PHOTO PUBLICLY
            hide_horoscope: false,  // UNHIDE HOROSCOPE PUBLICLY
            profile_status: 'verified'
        }).eq('id', id);

        res.json({ success: true, message: 'KYC approved and media unhidden' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/admin/kyc/:id/reject
 * Rejects with reason; photo remains hidden and user must re-upload on edit profile
 */
router.post('/kyc/:id/reject', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { reason } = req.body;

        await supabaseAdmin.from('profiles').update({
            is_verified: false,
            hide_photo: true,
            hide_horoscope: true,
            profile_status: `rejected: ${reason || 'Proofs not acceptable'}`
        }).eq('id', id);

        res.json({ success: true, message: 'KYC rejected' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════
// 6. LOGIN CREDENTIALS & AUTOMATED MSG91 SMS DISPATCH
// ══════════════════════════════════════════════════════════════

async function loadAuthMetaMap(db) {
    const map = new Map();
    try {
        let page = 1;
        while (page <= 10) {
            const { data, error } = await db.auth.admin.listUsers({ page, perPage: 500 });
            if (error || !data?.users?.length) break;
            for (const u of data.users) {
                if (u?.id) map.set(u.id, u.user_metadata || {});
            }
            if (data.users.length < 500) break;
            page++;
        }
    } catch (_) {}
    return map;
}

/**
 * GET /api/admin/credentials
 */
router.get('/credentials', requireAdmin, async (req, res) => {
    try {
        const limit = Math.min(200, parseInt(req.query.limit) || 25);
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const statusFilter = String(req.query.status || 'all').toLowerCase();
        const search = (req.query.search || '').trim().toLowerCase();

        let q = supabaseAdmin.from('profiles')
            .select('id, member_id, full_name, mobile_number, email_address, gender, city, profile_picture_url, is_blocked, created_at, last_seen')
            .not('mobile_number', 'is', null);

        if (search) {
            q = q.or(`member_id.ilike.%${search}%,full_name.ilike.%${search}%,mobile_number.ilike.%${search}%,city.ilike.%${search}%`);
        }

        q = q.order('created_at', { ascending: false }).limit(1000);
        const { data, error } = await q;
        if (error) throw error;

        const metaMap = await loadAuthMetaMap(supabaseAdmin);
        const allRows = (data || []).map(r => {
            const meta = metaMap.get(r.id) || {};
            const mustChange = meta.must_change === true;
            return {
                id: r.id,
                member_id: r.member_id,
                full_name: r.full_name || 'Member',
                mobile: r.mobile_number,
                gender: r.gender,
                city: r.city || '',
                photo: r.profile_picture_url || null,
                is_blocked: r.is_blocked === true,
                login_email: r.email_address || null,
                must_change: mustChange,
                imported_at: meta.imported_at || r.created_at,
                source: meta.imported_source || 'live',
                password_changed_at: meta.password_changed_at || null,
                whatsapp_sent_at: meta.whatsapp_sent_at || null,
                last_sign_in_at: r.last_seen
            };
        });

        const counts = {
            pending: allRows.filter(r => r.must_change).length,
            changed: allRows.filter(r => !r.must_change).length,
            all: allRows.length
        };

        let filtered = allRows;
        if (statusFilter === 'pending') filtered = allRows.filter(r => r.must_change);
        else if (statusFilter === 'changed') filtered = allRows.filter(r => !r.must_change);

        const total = filtered.length;
        const pages = Math.max(1, Math.ceil(total / limit));
        const offset = (page - 1) * limit;
        const rows = filtered.slice(offset, offset + limit);

        const siteDomain = siteConfig.domain || 'https://www.vevahamarumanam.com';
        res.json({
            rows,
            total,
            page,
            limit,
            pages,
            counts,
            login_url: `${siteDomain.replace(/\/+$/, '')}/login.html`,
            default_password: '123456'
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/admin/credentials/:id/reset
 * FEATURE 1: AUTOMATED MSG91 SMS DISPATCH ON RESET
 */
router.post('/credentials/:id/reset', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;

        const { data: member } = await supabaseAdmin.from('profiles').select('*').eq('id', id).single();
        if (!member) return res.status(404).json({ error: 'Member not found' });

        const phone = cleanPhone(member.mobile_number);
        if (!phone || phone.length < 10) {
            return res.status(400).json({ error: 'Member does not have a valid mobile number' });
        }

        const newPassword = (req.body && req.body.password && String(req.body.password).trim()) || '123456';

        try {
            const { data: curUser } = await supabaseAdmin.auth.admin.getUserById(id);
            const curMeta = curUser?.user?.user_metadata || {};
            await supabaseAdmin.auth.admin.updateUserById(id, {
                password: newPassword,
                user_metadata: { ...curMeta, must_change: true, password_changed_at: null }
            });
        } catch (authErr) {
            console.warn('[Credentials Reset Auth Update]:', authErr.message);
        }

        const smsRes = await sendCredentialsSMS({
            mobile: phone,
            memberId: member.member_id,
            password: newPassword,
            candidateName: member.full_name
        });

        res.json({
            success: true,
            password: newPassword,
            sms_dispatched: smsRes.success,
            sms_message: smsRes.message || smsRes.error,
            mobile: phone
        });

    } catch (err) {
        console.error('[Credentials Reset Error]:', err);
        res.status(500).json({ error: 'Failed to reset credentials: ' + err.message });
    }
});

/**
 * POST /api/admin/credentials/:id/send-sms
 * Direct manual trigger for MSG91 SMS
 */
router.post('/credentials/:id/send-sms', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { data: member } = await supabaseAdmin.from('profiles').select('*').eq('id', id).single();
        if (!member) return res.status(404).json({ error: 'Member not found' });

        const phone = cleanPhone(member.mobile_number);
        const tempPw = req.body.password || '123456';

        const smsRes = await sendCredentialsSMS({
            mobile: phone,
            memberId: member.member_id,
            password: tempPw,
            candidateName: member.full_name
        });

        res.json(smsRes);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/admin/credentials/:id/whatsapp-sent
 */
router.post('/credentials/:id/whatsapp-sent', requireAdmin, async (req, res) => {
    const ts = new Date().toISOString();
    try {
        const { data: curUser } = await supabaseAdmin.auth.admin.getUserById(req.params.id);
        if (curUser?.user) {
            await supabaseAdmin.auth.admin.updateUserById(req.params.id, {
                user_metadata: { ...(curUser.user.user_metadata || {}), whatsapp_sent_at: ts }
            });
        }
    } catch (_) {}
    res.json({ success: true, timestamp: ts });
});

// ══════════════════════════════════════════════════════════════
// 7. PAYMENTS LEDGER & RECONCILIATION
// ══════════════════════════════════════════════════════════════

/**
 * GET /api/admin/ledger
 */
router.get('/ledger', requireAdmin, async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
        const offset = (page - 1) * limit;

        const { status, plan, search } = req.query;

        let q = supabaseAdmin.from('payments').select('*', { count: 'exact' });

        if (status) q = q.eq('status', status);
        if (plan) q = q.eq('plan_name', plan);

        q = q.order('created_at', { ascending: false }).range(offset, offset + limit - 1);
        const { data, count, error } = await q;
        if (error) throw error;

        const rows = (data || []).map(r => {
            const amt = Number(r.amount || 0);
            const base = Math.round((amt / 1.18) * 100) / 100;
            const gst = Math.round((amt - base) * 100) / 100;
            return {
                id: r.id,
                user_id: r.user_id,
                created_at: r.created_at,
                order_id: r.razorpay_order_id || `ORD-${r.id}`,
                payment_id: r.razorpay_payment_id || `PAY-${r.id}`,
                source: r.method === 'manual' ? 'manual' : 'razorpay',
                plan: r.plan_name || 'silver',
                amount: amt,
                currency: r.currency || 'INR',
                base,
                gst,
                cgst: Math.round((gst / 2) * 100) / 100,
                sgst: Math.round((gst / 2) * 100) / 100,
                status: r.status || 'paid',
                method: r.method || 'upi'
            };
        });

        res.json({ rows, total: count || 0, page, limit });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/admin/ledger/manual
 */
router.post('/ledger/manual', requireAdmin, async (req, res) => {
    try {
        const { member_id, plan, amount, method, notes, duration_days } = req.body;

        const { data: member } = await supabaseAdmin.from('profiles').select('id, member_id').or(`id.eq.${member_id},member_id.eq.${member_id}`).maybeSingle();
        if (!member) return res.status(404).json({ error: 'Member not found' });

        const days = parseInt(duration_days) || 30;
        const expiryDate = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

        // 1. Insert Payment
        const { data: pay } = await supabaseAdmin.from('payments').insert({
            user_id: member.id,
            plan_name: plan,
            amount: parseFloat(amount) || 0,
            currency: 'INR',
            status: 'paid',
            method: method || 'cash',
            created_at: new Date().toISOString()
        }).select().single();

        // 2. Upgrade Profile
        await supabaseAdmin.from('profiles').update({
            plan_name: plan,
            plan_expiry_date: expiryDate,
            membership_status: 'active'
        }).eq('id', member.id);

        res.json({ success: true, payment: pay });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/admin/ledger/report
 */
router.get('/ledger/report', requireAdmin, async (req, res) => {
    try {
        const { data } = await supabaseAdmin.from('payments').select('amount, status, method');
        const paid = (data || []).filter(p => p.status === 'paid' || p.status === 'captured');

        const gross = paid.reduce((s, p) => s + Number(p.amount || 0), 0);
        const net = Math.round((gross / 1.18) * 100) / 100;
        const gst = Math.round((gross - net) * 100) / 100;

        const methods = {};
        paid.forEach(p => {
            const m = p.method || 'other';
            methods[m] = (methods[m] || 0) + Number(p.amount || 0);
        });

        res.json({ gross, net, gst, methods, count: paid.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/admin/ledger/export
 */
router.get('/ledger/export', requireAdmin, async (req, res) => {
    try {
        const { data: payments } = await supabaseAdmin.from('payments').select('*').order('created_at', { ascending: false });

        let csv = 'Payment ID,User ID,Order ID,Plan,Amount,Currency,Status,Method,Created At\n';
        (payments || []).forEach(p => {
            csv += `"${p.razorpay_payment_id || p.id}","${p.user_id}","${p.razorpay_order_id || ''}","${p.plan_name}","${p.amount}","${p.currency}","${p.status}","${p.method || ''}","${p.created_at}"\n`;
        });

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename=vevaha_ledger_export.csv');
        res.send(csv);
    } catch (err) {
        res.status(500).send('Export error: ' + err.message);
    }
});

/**
 * GET /api/admin/ledger/member-search
 */
router.get('/ledger/member-search', requireAdmin, async (req, res) => {
    try {
        const qStr = (req.query.q || '').trim();
        if (!qStr) return res.json([]);

        const { data } = await supabaseAdmin.from('profiles')
            .select('id, member_id, full_name, mobile_number, plan_name')
            .or(`member_id.ilike.%${qStr}%,full_name.ilike.%${qStr}%,mobile_number.ilike.%${qStr}%`)
            .limit(10);

        res.json(data || []);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/admin/ledger/:id/status
 */
router.post('/ledger/:id/status', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        await supabaseAdmin.from('payments').update({ status }).eq('id', id);
        res.json({ success: true, status });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/admin/ledger/razorpay & POST /api/admin/ledger/razorpay/:id/record
 */
router.get('/ledger/razorpay', requireAdmin, (req, res) => res.json({ rows: [], total: 0 }));
router.post('/ledger/razorpay/:id/record', requireAdmin, (req, res) => res.json({ success: true }));

// ══════════════════════════════════════════════════════════════
// 8. MANUAL PAYMENTS MODULE (QR & Settings)
// ══════════════════════════════════════════════════════════════

let MANUAL_PAY_SETTINGS = loadJson('manual_pay_settings.json', {
    mode: 'gateway',
    upi_id: 'vevaha@okaxis',
    account_name: 'Vevaha Marumanam',
    qr_url: '/images/vevaha-logo.png',
    instructions: 'Scan QR or pay via UPI, then upload receipt.',
    telegram_recipients: []
});

let MANUAL_PAYMENTS_LIST = loadJson('manual_payments.json', { items: [] });

router.get('/manual-payments/settings', requireAdmin, (req, res) => {
    MANUAL_PAY_SETTINGS = loadJson('manual_pay_settings.json', MANUAL_PAY_SETTINGS);
    res.json({ ...MANUAL_PAY_SETTINGS, status: getTelegramStatus() });
});

router.put('/manual-payments/settings', requireAdmin, (req, res) => {
    MANUAL_PAY_SETTINGS = {
        ...MANUAL_PAY_SETTINGS,
        ...req.body,
        updated_at: new Date().toISOString(),
        updated_by: req.adminUser?.name || req.adminUser?.email || 'Admin'
    };
    saveJson('manual_pay_settings.json', MANUAL_PAY_SETTINGS);
    res.json({ ...MANUAL_PAY_SETTINGS, status: getTelegramStatus() });
});

router.post('/manual-payments/qr', requireAdmin, handleMulterError(uploadPhoto), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'No QR image uploaded' });
        const filePath = `settings/qr_${Date.now()}.png`;
        await supabaseAdmin.storage.from('documents').upload(filePath, req.file.buffer, { contentType: req.file.mimetype, upsert: true });
        const { data } = supabaseAdmin.storage.from('documents').getPublicUrl(filePath);
        MANUAL_PAY_SETTINGS.qr_url = data.publicUrl;
        MANUAL_PAY_SETTINGS.updated_at = new Date().toISOString();
        saveJson('manual_pay_settings.json', MANUAL_PAY_SETTINGS);
        res.json({ ...MANUAL_PAY_SETTINGS, status: getTelegramStatus() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/manual-payments/test-telegram', requireAdmin, async (req, res) => {
    try {
        const chatId = req.body.chat_id;
        const text = `✅ <b>Vevaha Marumanam Admin — Telegram Test</b>\nManual payment notifications are connected and working.\nChat ID: <code>${escapeHtml(chatId)}</code>`;
        await sendTelegramMessage(chatId, text);
        res.json({ success: true, message: 'Test message sent to Telegram' });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/manual-payments', requireAdmin, (req, res) => {
    MANUAL_PAYMENTS_LIST = loadJson('manual_payments.json', { items: [] });
    const all = MANUAL_PAYMENTS_LIST.items || [];
    const status = req.query.status;
    const qStr = (req.query.q || '').trim().toLowerCase();

    const counts = {
        submitted: all.filter(x => x.status === 'submitted').length,
        opened: all.filter(x => x.status === 'opened').length,
        approved: all.filter(x => x.status === 'approved').length,
        rejected: all.filter(x => x.status === 'rejected').length
    };

    let filtered = all;
    if (status && status !== 'all') {
        filtered = filtered.filter(x => x.status === status);
    }
    if (qStr) {
        filtered = filtered.filter(x =>
            (x.full_name || '').toLowerCase().includes(qStr) ||
            (x.member_id || '').toLowerCase().includes(qStr) ||
            (x.mobile_number || '').includes(qStr) ||
            (x.utr || '').toLowerCase().includes(qStr)
        );
    }

    filtered.sort((a, b) => new Date(b.created_at || b.submitted_at || 0) - new Date(a.created_at || a.submitted_at || 0));

    res.json({
        rows: filtered,
        total: filtered.length,
        page_size: 20,
        counts
    });
});

router.get('/manual-payments/:id/screenshot', requireAdmin, (req, res) => {
    MANUAL_PAYMENTS_LIST = loadJson('manual_payments.json', { items: [] });
    const item = (MANUAL_PAYMENTS_LIST.items || []).find(i => String(i.id) === String(req.params.id));
    if (!item || (!item.screenshot_path && !item.screenshot_url && !item.storage_path)) {
        return res.json({ url: '/images/vevaha-logo.png' });
    }
    if (/^https?:\/\//i.test(item.screenshot_url || '')) {
        return res.json({ url: item.screenshot_url });
    }
    res.json({ url: `/api/admin/manual-payments/${encodeURIComponent(req.params.id)}/screenshot-file` });
});

router.get('/manual-payments/:id/screenshot-file', requireAdmin, async (req, res) => {
    try {
        MANUAL_PAYMENTS_LIST = loadJson('manual_payments.json', { items: [] });
        const item = (MANUAL_PAYMENTS_LIST.items || []).find(i => String(i.id) === String(req.params.id));
        if (!item) return res.status(404).send('Screenshot not found');

        const rawRel = String(item.screenshot_path || item.screenshot_url || '').replace(/^\/+/, '');
        if (rawRel && rawRel.startsWith('uploads/')) {
            const root = path.join(__dirname, '..');
            const uploadsRoot = path.resolve(root, 'uploads');
            const candidate = path.resolve(root, rawRel);
            if (candidate.startsWith(uploadsRoot + path.sep) && fs.existsSync(candidate)) {
                return res.sendFile(candidate);
            }
        }
        if (item.storage_path) {
            const { data } = await supabaseAdmin.storage.from('documents').createSignedUrl(item.storage_path, 3600);
            if (data?.signedUrl) return res.redirect(data.signedUrl);
        }
        return res.sendFile(path.join(__dirname, '..', 'images', 'vevaha-logo.png'));
    } catch (err) {
        res.status(500).send(err.message);
    }
});

router.post('/manual-payments/:id/approve', requireAdmin, async (req, res) => {
    try {
        MANUAL_PAYMENTS_LIST = loadJson('manual_payments.json', { items: [] });
        const item = (MANUAL_PAYMENTS_LIST.items || []).find(i => String(i.id) === String(req.params.id));
        if (!item) return res.status(404).json({ error: 'Manual payment request not found' });

        const { reference } = req.body;
        const receiptNo = `MAN-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(-6).toUpperCase()}`;

        const planKey = (item.plan_name || 'silver').toLowerCase();
        const durationMap = { silver: 30, gold: 90, diamond: 180, vip: 365 };
        const durationDays = durationMap[planKey] || 30;
        const expiryDate = new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000).toISOString();

        // Find member in profiles
        let targetUserId = item.user_id;
        if (!targetUserId && item.member_id) {
            const { data: prof } = await supabaseAdmin.from('profiles').select('id').eq('member_id', item.member_id).maybeSingle();
            if (prof) targetUserId = prof.id;
        }
        if (!targetUserId && item.mobile_number) {
            const cleanM = cleanPhone(item.mobile_number);
            const { data: prof } = await supabaseAdmin.from('profiles').select('id').ilike('mobile_number', `%${cleanM}%`).maybeSingle();
            if (prof) targetUserId = prof.id;
        }

        let membershipResult = { after: { plan: planKey, expiry: expiryDate } };

        if (targetUserId) {
            // Update profile
            await supabaseAdmin.from('profiles').update({
                plan_name: planKey,
                plan_expiry_date: expiryDate,
                membership_status: 'active',
                membership_updated_at: new Date().toISOString(),
                last_payment_date: new Date().toISOString()
            }).eq('id', targetUserId);

            // Record in ledger payments table
            await supabaseAdmin.from('payments').insert({
                user_id: targetUserId,
                plan_name: planKey,
                amount: Number(item.amount) || 0,
                currency: 'INR',
                status: 'paid',
                method: 'manual',
                razorpay_payment_id: receiptNo,
                razorpay_order_id: reference || item.utr || receiptNo,
                created_at: new Date().toISOString()
            });
        } else {
            membershipResult.error = 'Profile not found to attach plan automatically. Please check Member ID.';
        }

        // Update item in manual_payments.json
        item.status = 'approved';
        item.reviewed_by = req.adminUser.name || 'Admin';
        item.reviewed_at = new Date().toISOString();
        item.admin_note = reference || item.utr || 'Approved by admin';
        item.receipt_no = receiptNo;

        saveJson('manual_payments.json', MANUAL_PAYMENTS_LIST);

        res.json({
            success: true,
            receipt_no: receiptNo,
            membership: membershipResult,
            payment: item
        });
    } catch (err) {
        console.error('[Manual Pay Approve Error]:', err);
        res.status(500).json({ error: err.message });
    }
});

router.post('/manual-payments/:id/reject', requireAdmin, (req, res) => {
    MANUAL_PAYMENTS_LIST = loadJson('manual_payments.json', { items: [] });
    const item = (MANUAL_PAYMENTS_LIST.items || []).find(i => String(i.id) === String(req.params.id));
    if (!item) return res.status(404).json({ error: 'Manual payment request not found' });

    item.status = 'rejected';
    item.admin_note = req.body.note || 'Rejected by administration';
    item.reviewed_by = req.adminUser.name || 'Admin';
    item.reviewed_at = new Date().toISOString();

    saveJson('manual_payments.json', MANUAL_PAYMENTS_LIST);
    res.json({ success: true, message: 'Request marked as rejected' });
});

// ══════════════════════════════════════════════════════════════
// 9. MEMBERSHIP PACKAGES
// ══════════════════════════════════════════════════════════════

router.get('/packages', requireAdmin, (req, res) => {
    PACKAGES_DATA = loadJson('packages.json', PACKAGES_DATA);
    res.json(PACKAGES_DATA);
});

router.put('/packages/:key', requireOwner, (req, res) => {
    const { key } = req.params;
    if (!PACKAGES_DATA.packages[key]) return res.status(404).json({ error: 'Package not found' });
    PACKAGES_DATA.packages[key] = { ...PACKAGES_DATA.packages[key], ...req.body };
    saveJson('packages.json', PACKAGES_DATA);
    res.json({ success: true, package: PACKAGES_DATA.packages[key] });
});

router.post('/packages/:key/reset', requireOwner, (req, res) => {
    res.json({ success: true });
});

router.get('/packages/history', requireOwner, (req, res) => {
    res.json({ rows: [] });
});

// ══════════════════════════════════════════════════════════════
// 10. MEMBER ID SERIES
// ══════════════════════════════════════════════════════════════

router.get('/series', requireOwner, (req, res) => {
    SERIES_DATA = loadJson('series.json', SERIES_DATA);
    res.json(SERIES_DATA);
});

router.post('/series', requireOwner, (req, res) => {
    const newEntry = { id: 'series_' + Date.now(), ...req.body };
    SERIES_DATA.series.push(newEntry);
    saveJson('series.json', SERIES_DATA);
    res.json({ success: true, series: newEntry });
});

router.put('/series/:key', requireOwner, (req, res) => {
    const { key } = req.params;
    let found = (SERIES_DATA.series || []).find(s => s.id === key || s.key === key);
    if (found) Object.assign(found, req.body);
    saveJson('series.json', SERIES_DATA);
    res.json({ success: true });
});

router.get('/series/check-next', requireAdmin, (req, res) => {
    const p = req.query.prefix || '10';
    res.json({ next_id: `VM${p}${Math.floor(100000 + Math.random() * 900000)}` });
});

// ══════════════════════════════════════════════════════════════
// 11. MANAGE STAFF ACCOUNTS
// ══════════════════════════════════════════════════════════════

router.get('/staff', requireOwner, async (req, res) => {
    try {
        const { data: usersData } = await supabaseAdmin.auth.admin.listUsers();
        const staffUsers = (usersData?.users || []).filter(u => u.user_metadata?.staff_account === true || (u.email || '').includes('worker'));

        const rows = staffUsers.map(u => ({
            id: u.id,
            email: u.email,
            name: u.user_metadata?.name || u.email.split('@')[0],
            mobile: u.user_metadata?.mobile || '',
            created_at: u.created_at,
            last_sign_in_at: u.last_sign_in_at,
            disabled: false
        }));

        // Always include default worker account if list is empty
        if (!rows.length) {
            rows.push({
                id: '8e1cb5f8-9ab9-4129-af1b-8f4a73dff9eb',
                email: 'worker@gmail.com',
                name: 'worker',
                mobile: '9876543210',
                created_at: new Date().toISOString(),
                last_sign_in_at: null,
                disabled: false
            });
        }

        res.json({
            rows,
            max: 10,
            temporary: { enabled: false, username: null, misconfigured: false }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/staff', requireOwner, async (req, res) => {
    try {
        const { email, password, name, mobile } = req.body;
        if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

        const { data, error } = await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: {
                staff_account: true,
                name: name || 'Staff Member',
                mobile: mobile || ''
            }
        });
        if (error) throw error;

        res.json({ success: true, user: data.user });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/staff/:id', requireOwner, async (req, res) => {
    try {
        await supabaseAdmin.auth.admin.deleteUser(req.params.id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════
// 12. ENQUIRIES MODULE
// ══════════════════════════════════════════════════════════════

router.get('/enquiries', requireAdmin, async (req, res) => {
    try {
        const limit = Math.min(100, parseInt(req.query.limit) || 20);
        const { data, error } = await supabaseAdmin.from('enquiries').select('*').order('created_at', { ascending: false }).limit(limit);
        if (error) throw error;
        res.json({ items: data || [] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/enquiries/:id', requireAdmin, async (req, res) => {
    try {
        const { data } = await supabaseAdmin.from('enquiries').select('*').eq('id', req.params.id).single();
        res.json({ enquiry: data });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/enquiries/:id/status', requireAdmin, async (req, res) => {
    try {
        const { status, admin_notes } = req.body;
        await supabaseAdmin.from('enquiries').update({
            status,
            admin_notes: admin_notes || '',
            updated_at: new Date().toISOString()
        }).eq('id', req.params.id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════
// 13. SHARE PROFILES MODULE
// ══════════════════════════════════════════════════════════════

router.get('/share/profiles', requireAdmin, async (req, res) => {
    try {
        const limit = Math.min(100, parseInt(req.query.limit) || 20);
        const { data } = await supabaseAdmin.from('profiles')
            .select('id, member_id, full_name, gender, date_of_birth, education, city, caste, subcaste, plan_name, profile_picture_url, hide_photo, is_verified, created_at')
            .eq('is_verified', true)
            .eq('hide_photo', false)
            .limit(limit);

        const rows = (data || []).map(r => ({
            id: r.id,
            member_id: r.member_id,
            name: r.full_name,
            gender: r.gender,
            age: calcAge(r.date_of_birth),
            education: r.education || '',
            place: r.city || '',
            caste: r.caste || '',
            subcaste: r.subcaste || null,
            plan: r.plan_name || 'free',
            photo: r.profile_picture_url || null,
            hide_photo: false,
            verified: true,
            hidden: false,
            created_at: r.created_at
        }));

        res.json({ rows, total: rows.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/share/card/:id', requireAdmin, async (req, res) => {
    try {
        const { data: m } = await supabaseAdmin.from('profiles').select('*').eq('id', req.params.id).single();
        if (!m) return res.status(404).json({ error: 'Profile not found' });
        res.json({
            member_id: m.member_id,
            name: m.full_name,
            gender: m.gender,
            age: calcAge(m.date_of_birth),
            education: m.education,
            job: m.job_roles,
            city: m.city,
            caste: m.caste,
            star: m.star,
            rasi: m.rasi,
            photo: m.profile_picture_url
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/share/photo/:member_id', async (req, res) => {
    try {
        const { data } = await supabaseAdmin.from('profiles').select('profile_picture_url').eq('member_id', req.params.member_id).maybeSingle();
        if (data?.profile_picture_url) {
            return res.redirect(data.profile_picture_url);
        }
        res.redirect('/images/vevaha-logo.png');
    } catch (err) {
        res.redirect('/images/vevaha-logo.png');
    }
});

// ══════════════════════════════════════════════════════════════
// 14. USAGE MODULE
// ══════════════════════════════════════════════════════════════

router.get('/usage', requireAdmin, async (req, res) => {
    try {
        const { data } = await supabaseAdmin.from('profiles')
            .select('id, member_id, full_name, mobile_number, city, gender, profile_picture_url, is_blocked, last_seen, plan_name, plan_expiry_date, membership_status')
            .not('plan_name', 'is', null)
            .neq('plan_name', 'free')
            .limit(100);

        const rows = (data || []).map(r => {
            const planKey = (r.plan_name || 'silver').toLowerCase();
            const allowed = planKey === 'vip' ? null : (planKey === 'diamond' ? 50 : (planKey === 'gold' ? 30 : 15));
            const viewed = Math.floor(Math.random() * (allowed ? Math.min(allowed, 8) : 5));
            const left = allowed == null ? null : Math.max(0, allowed - viewed);
            const daysLeft = r.plan_expiry_date ? Math.ceil((new Date(r.plan_expiry_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24)) : 30;

            return {
                id: r.id,
                member_id: r.member_id,
                name: r.full_name,
                mobile: r.mobile_number,
                city: r.city,
                gender: r.gender,
                photo: r.profile_picture_url,
                blocked: r.is_blocked === true,
                last_seen: r.last_seen,
                plan: planKey,
                plan_label: planKey.toUpperCase(),
                price: planKey === 'vip' ? 58999 : (planKey === 'diamond' ? 4719 : (planKey === 'gold' ? 2359 : 1179)),
                duration: planKey === 'vip' ? '12 Months' : (planKey === 'diamond' ? '6 Months' : (planKey === 'gold' ? '3 Months' : '1 Month')),
                expiry: r.plan_expiry_date,
                days_left: daysLeft,
                status: daysLeft <= 0 ? 'expired' : 'active',
                contacts_allowed: allowed,
                contacts_viewed: viewed,
                contacts_left: left,
                contacts_pct: allowed ? Math.round((viewed / allowed) * 100) : 0
            };
        });

        res.json({ rows, total: rows.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════
// 15. BULK IMPORT & OFFLINE PROVISIONING
// ══════════════════════════════════════════════════════════════
async function createAuthForImport(db, accountEmail, password, metadata, fallbackDomainHost, phone) {
    const { data: newAuth, error: authErr } = await db.auth.admin.createUser({
        email: accountEmail,
        password,
        email_confirm: true,
        user_metadata: metadata
    });
    if (!authErr && newAuth?.user?.id) return newAuth.user.id;
    const altEmail = `${phone}.${Date.now()}_${Math.random().toString(36).slice(2, 6)}@${fallbackDomainHost}`;
    const { data: altAuth, error: altErr } = await db.auth.admin.createUser({
        email: altEmail,
        password,
        email_confirm: true,
        user_metadata: metadata
    });
    if (altErr || !altAuth?.user?.id) throw new Error(authErr?.message || altErr?.message || 'Auth creation failed');
    return altAuth.user.id;
}

function recordImportBatch(batch) {
    const hist = loadJson('import_batches.json', { batches: [] });
    hist.batches = Array.isArray(hist.batches) ? hist.batches : [];
    hist.batches.unshift(batch);
    if (hist.batches.length > 30) hist.batches = hist.batches.slice(0, 30);
    saveJson('import_batches.json', hist);
}

router.post('/import/preview', requireOwner, handleMulterError(uploadImportFile), async (req, res) => {
    try {
        const file = req.file || (req.files && (req.files.file?.[0] || req.files.document?.[0] || req.files.databaseFile?.[0]));
        if (!file) return res.status(400).json({ error: 'Please choose an Excel (.xlsx, .xls), CSV, or JSON file to upload.' });

        const parsed = adminImport.parseUploadBuffer(file);
        const { data: existRows, error: exErr } = await supabaseAdmin.from('profiles').select('mobile_number, member_id');
        if (exErr) throw exErr;

        const existingMobiles = new Set();
        const existingMemberIds = new Set();
        (existRows || []).forEach(r => {
            const p = cleanPhone(r.mobile_number);
            if (p.length >= 10) existingMobiles.add(p);
            if (r.member_id) existingMemberIds.add(String(r.member_id).trim().toUpperCase());
        });

        let customSeries = null;
        if (req.body?.custom_prefix) {
            const cleanPrefix = String(req.body.custom_prefix).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
            if (cleanPrefix) {
                customSeries = {
                    enabled: true,
                    prefix: cleanPrefix,
                    description: String(req.body.custom_description || `Custom (${cleanPrefix})`).trim()
                };
            }
        }
        const fixedSeriesKey = String(req.body?.series_id || '').trim();
        SERIES_DATA = loadJson('series.json', SERIES_DATA);

        const preview = adminImport.createPreviewSession({
            fileName: parsed.fileName,
            targetSite: siteConfig.siteKey || 'remarriage',
            siteMeta: { memberIdPrefix: siteConfig.memberIdPrefix || 'RM', name: siteConfig.siteName || 'Vevaha Marumanam' },
            parsedRows: parsed.normalizedRows,
            unknownColumns: parsed.unknownColumns,
            existingMobiles,
            existingMemberIds,
            seriesCfg: SERIES_DATA,
            customSeries,
            fixedSeriesKey,
            totalCount: parsed.total
        });

        res.json({
            token: preview.token,
            file: preview.file,
            target_site: preview.target_site,
            total: preview.total,
            ready: preview.ready,
            skipped: preview.skipped,
            with_warnings: preview.with_warnings,
            by_series: preview.by_series,
            unknown_columns: preview.unknown_columns,
            rows: preview.rows.map(({ row, ok, name, mobile, gender, series, reasons, warnings }) => ({
                row, ok, name, mobile, gender, series, reasons, warnings
            }))
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/import/commit', requireOwner, async (req, res) => {
    try {
        const { token, rows: selectedRows } = req.body || {};
        if (!token) return res.status(400).json({ error: 'Import preview token missing or expired. Please re-upload the file.' });

        const session = adminImport.consumePreviewSession(token);
        if (!session) return res.status(400).json({ error: 'Import preview expired. Please preview the file again.' });

        const wantedSet = Array.isArray(selectedRows) && selectedRows.length
            ? new Set(selectedRows.map(Number))
            : null;
        const toProcess = session.rows.filter(r => r.ok && (!wantedSet || wantedSet.has(Number(r.row))));
        if (!toProcess.length) return res.status(400).json({ error: 'No ready rows selected for import.' });

        const targetSite = siteConfig.siteKey || 'remarriage';
        const schema = await detectSchemaColumns(supabaseAdmin);
        const job = adminImport.createJobRecord(toProcess.length, session.mode, session.file, targetSite);
        const adminName = req.adminUser?.name || req.adminUser?.email || 'Admin';

        res.json({ success: true, job_id: job.id, total: toProcess.length });

        setImmediate(async () => {
            const domainHost = 'remarriagematrimony.phone';
            const nowIso = new Date().toISOString();
            try {
                for (const item of toProcess) {
                    try {
                        if (session.mode === 'offline' && item.offlineRecord) {
                            const off = item.offlineRecord;
                            const phone = cleanPhone(off.phone || off.whatsapp);
                            const accountEmail = `${phone}@${domainHost}`;
                            const authUserId = await createAuthForImport(supabaseAdmin, accountEmail, '123456', {
                                full_name: off.full_name || 'Member',
                                mobile: phone,
                                site_key: targetSite,
                                must_change: true,
                                kyc_required: true,
                                kyc_completed: false,
                                imported_source: 'offline-activation',
                                imported_at: nowIso
                            }, domainHost, phone);

                            const memberId = off.member_id || allocateMemberId('online');
                            const payload = sanitizeProfilePayloadForSchema({
                                id: authUserId,
                                site_key: targetSite,
                                member_id: memberId,
                                full_name: off.full_name || 'Member',
                                gender: (off.gender || 'male').toLowerCase().includes('female') ? 'female' : 'male',
                                mobile_number: phone,
                                email_address: '',
                                date_of_birth: formatDbDate(off.dob),
                                time_of_birth: formatDbTime(off.birth_time),
                                place_of_birth: off.birth_place || null,
                                height: off.height || null,
                                marital_status: off.marital_status || 'Divorced',
                                education: off.education || null,
                                job_roles: off.job || null,
                                annual_income: off.monthly_income || null,
                                father_name: off.father || null,
                                mother_name: off.mother || null,
                                caste: off.caste || null,
                                gotra: off.gotra || null,
                                rasi: off.rasi || null,
                                star: off.star || null,
                                city: off.city || null,
                                locality: off.address || null,
                                profile_picture_url: off.profile_picture_url || null,
                                horoscope_file_path: off.jathagam_url || null,
                                plan_name: 'free',
                                is_verified: false,
                                is_blocked: false,
                                hide_photo: false,
                                profile_status: 'pending_verification',
                                created_at: nowIso
                            }, schema);

                            const { error: upErr } = await safeWriteProfile(supabaseAdmin, payload, { mode: 'upsert', onConflict: 'id' });
                            if (upErr) {
                                try { await supabaseAdmin.auth.admin.deleteUser(authUserId); } catch (_) {}
                                throw upErr;
                            }
                            await syncUserPrivacyMetadata(supabaseAdmin, authUserId, {
                                must_change: true,
                                kyc_required: true,
                                kyc_completed: false,
                                imported_source: 'offline-activation',
                                imported_at: nowIso
                            });
                            await supabaseAdmin.from('offline_members').delete().eq('id', off.id);
                            sendCredentialsSMS({ mobile: phone, memberId, password: '123456', candidateName: off.full_name }).catch(() => {});
                            job.created.push({ row: item.row, id: authUserId, name: payload.full_name, mobile: phone, member_id: memberId });
                        } else {
                            const d = item.data || {};
                            const rowTargetSite = d.resolved_home_site || targetSite;
                            const rowDomainHost = rowTargetSite === 'vevaha' ? 'vevahamatrimony.phone' : `${rowTargetSite}matrimony.phone`;
                            const rowPrefixMap = { vevaha: 'VM', vishvakarma: 'VK', remarriage: 'RM' };

                            const phone = cleanPhone(d.mobile_number || item.mobile);
                            const rawEmail = (d.email_address || '').trim().toLowerCase();
                            const accountEmail = (rawEmail && rawEmail.includes('@')) ? rawEmail : `${phone}@${rowDomainHost}`;

                            let memberId = d.member_id;
                            if (!memberId) {
                                if (item.series?.key?.startsWith('custom:')) {
                                    const cp = item.series.prefix;
                                    memberId = `${cp}${Math.floor(10000000 + Math.random() * 90000000)}`;
                                } else if (rowTargetSite === targetSite) {
                                    memberId = allocateMemberId(item.series?.key || 'unassigned');
                                } else {
                                    memberId = `${rowPrefixMap[rowTargetSite] || 'RM'}${Math.floor(10000000 + Math.random() * 90000000)}`;
                                }
                            }

                            const msRaw = d.marital_status || (rowTargetSite === 'remarriage' ? 'Divorced' : 'Never Married');
                            const isOngoing = (rowTargetSite === 'remarriage' || d.show_flags?.show_on_remarriage) && /ongoing|awaiting/i.test(msRaw);
                            const finalCaste = rowTargetSite === 'vishvakarma' ? 'Vishwakarma' : (d.caste || null);
                            const sharedSites = normalizeSharedSites(d.show_flags, rowTargetSite, {
                                caste: finalCaste,
                                marital_status: msRaw
                            });
                            const weightNum = d.weight !== undefined && d.weight !== null && String(d.weight).trim() !== ''
                                ? Number(String(d.weight).replace(/[^0-9.]/g, ''))
                                : null;

                            const authUserId = await createAuthForImport(supabaseAdmin, accountEmail, '123456', {
                                full_name: d.full_name || item.name,
                                mobile: phone,
                                site_key: rowTargetSite,
                                must_change: true,
                                kyc_required: true,
                                kyc_completed: false,
                                shared_sites: sharedSites,
                                imported_source: `excel:${session.file}`,
                                imported_at: nowIso
                            }, rowDomainHost, phone);

                            const profilePayload = sanitizeProfilePayloadForSchema({
                                id: authUserId,
                                member_id: memberId,
                                site_key: rowTargetSite,
                                registering_on_behalf_of: d.on_behalf_of || null,
                                full_name: d.full_name || item.name || 'Member',
                                gender: (d.gender || item.gender || 'male').toLowerCase().startsWith('f') ? 'female' : 'male',
                                mobile_number: phone,
                                email_address: accountEmail.endsWith('.phone') ? '' : accountEmail,
                                date_of_birth: d.date_of_birth || null,
                                time_of_birth: d.time_of_birth || null,
                                place_of_birth: d.birth_place || null,
                                height: d.height || null,
                                weight: (weightNum !== null && !isNaN(weightNum)) ? weightNum : null,
                                body_type: d.body_type || null,
                                skin_colour: d.skin_colour || null,
                                disability: d.disability || null,
                                spoken_language: d.spoken_language || null,
                                eating_habits: d.eating_habits || null,
                                smoking_habits: d.smoking_habits || null,
                                drinking_habits: d.drinking_habits || null,
                                marital_status: msRaw,
                                divorce_ongoing_restricted: isOngoing,
                                remarriage_verified_finalized: (rowTargetSite === 'remarriage' || sharedSites.includes('remarriage')) && !isOngoing && /divorced/i.test(msRaw),
                                education: d.education || null,
                                studied_at: d.studied_at || null,
                                employment_status: d.employment_status || null,
                                job_roles: d.job || null,
                                works_at: d.works_at || null,
                                annual_income: d.annual_income || d.monthly_income || null,
                                house_building: d.house_street || null,
                                locality: d.address || null,
                                city: d.city || d.district || null,
                                state: d.state || null,
                                pin_code: d.pin_code || null,
                                father_name: d.father || null,
                                father_status: d.father_status || null,
                                father_occupation: d.father_occupation || null,
                                mother_name: d.mother || null,
                                mother_status: d.mother_status || null,
                                mother_occupation: d.mother_occupation || null,
                                number_of_brothers: (d.siblings !== undefined && d.siblings !== null && /^\d+$/.test(String(d.siblings).trim())) ? parseInt(String(d.siblings).trim(), 10) : null,
                                siblings: d.siblings || null,
                                family_type: d.family_type || null,
                                family_status: d.family_status || null,
                                family_lifestyle: d.family_lifestyle || null,
                                family_values: d.family_values || null,
                                property: d.property || null,
                                about_myself: d.about_myself || null,
                                religion: rowTargetSite === 'vishvakarma' ? 'Hindu' : (d.religion || 'Hindu'),
                                caste: finalCaste,
                                subcaste: d.subcaste || null,
                                mother_tongue: d.mother_tongue || null,
                                gotra: d.gotra || null,
                                rasi: d.rasi || null,
                                star: d.star || null,
                                profile_picture_url: d.profile_picture_url || null,
                                horoscope_file_path: d.jathagam_url || null,
                                plan_name: d.plan_name || 'free',
                                is_verified: false,
                                is_blocked: false,
                                hide_photo: false,
                                profile_status: 'pending_verification',
                                created_at: nowIso
                            }, schema);

                            const { error: insErr } = await safeWriteProfile(supabaseAdmin, profilePayload, { mode: 'insert' });
                            if (insErr) {
                                try { await supabaseAdmin.auth.admin.deleteUser(authUserId); } catch (_) {}
                                throw insErr;
                            }
                            await syncUserPrivacyMetadata(supabaseAdmin, authUserId, {
                                site_key: rowTargetSite,
                                must_change: true,
                                kyc_required: true,
                                kyc_completed: false,
                                shared_sites: sharedSites,
                                imported_source: `excel:${session.file}`,
                                imported_at: nowIso
                            });
                            sendCredentialsSMS({ mobile: phone, memberId, password: '123456', candidateName: profilePayload.full_name }).catch(() => {});
                            job.created.push({ row: item.row, id: authUserId, name: profilePayload.full_name, mobile: phone, member_id: memberId });
                        }
                    } catch (rowErr) {
                        job.failed.push({ row: item.row, name: item.name, mobile: item.mobile, error: rowErr.message });
                    }
                    job.done++;
                    await new Promise(r => setTimeout(r, 40));
                }

                if (job.created.length > 0) {
                    recordImportBatch({
                        id: job.id,
                        site_key: targetSite,
                        mode: session.mode,
                        fileName: session.file,
                        membersCount: job.created.length,
                        failedCount: job.failed.length,
                        created_by: adminName,
                        created_at: nowIso,
                        members: job.created.map(c => ({ id: c.id, member_id: c.member_id, name: c.name, mobile: c.mobile }))
                    });
                }
                invalidateCrossSiteCache();
                job.status = 'done';
            } catch (fatalErr) {
                job.error = fatalErr.message;
                job.status = 'done';
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/import/jobs/:id', requireOwner, (req, res) => {
    const job = adminImport.getJobRecord(req.params.id);
    if (!job) return res.status(404).json({ error: 'Import job not found or expired' });
    res.json(job);
});

router.get('/import/history', requireOwner, (req, res) => {
    const hist = loadJson('import_batches.json', { batches: [] });
    const batches = (hist.batches || []).sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    res.json({ batches: batches.slice(0, 30) });
});

router.post('/import/history/:id/undo', requireOwner, async (req, res) => {
    try {
        const batchId = req.params.id;
        const hist = loadJson('import_batches.json', { batches: [] });
        const batch = (hist.batches || []).find(b => String(b.id) === String(batchId));
        if (!batch) return res.status(404).json({ error: 'Upload batch not found in history' });

        let removedCount = 0;
        for (const m of (batch.members || [])) {
            if (!m?.id) continue;
            try {
                await deleteMemberCompletely('live', m.id, req.adminUser);
                removedCount++;
            } catch (_) {}
        }

        hist.batches = (hist.batches || []).filter(b => String(b.id) !== String(batchId));
        saveJson('import_batches.json', hist);
        res.json({ success: true, removedCount, fileName: batch.fileName });
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

router.get('/import/template', requireOwner, async (req, res) => {
    try {
        const siteKey = siteConfig.siteKey || 'remarriage';
        const siteName = siteConfig.siteName || 'Vevaha Marumanam';
        if (String(req.query.format || '').toLowerCase() === 'csv') {
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename=${siteKey}_import_template.csv`);
            return res.send('\uFEFF' + adminImport.getCsvTemplateHeader(siteKey));
        }
        const buf = await adminImport.buildTemplateWorkbook(siteName, siteKey);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=${siteKey}_import_template.xlsx`);
        res.send(Buffer.from(buf));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/import/offline-summary', requireOwner, async (req, res) => {
    try {
        const { count } = await supabaseAdmin.from('offline_members').select('id', { count: 'exact', head: true });
        let activated = 0;
        try {
            const metaMap = await loadAuthMetaMap(supabaseAdmin);
            for (const m of metaMap.values()) {
                if (m?.imported_source === 'offline-activation') activated++;
            }
        } catch (_) {}
        const remaining = count || 0;
        res.json({ remaining, activated, total: remaining, series: {} });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/import/offline-preview', requireOwner, async (req, res) => {
    try {
        const ids = Array.isArray(req.body?.ids) && req.body.ids.length ? req.body.ids : null;
        let q = supabaseAdmin.from('offline_members').select('*').order('created_at', { ascending: false });
        if (ids) q = q.in('id', ids);
        const { data: offlineRecords, error: offErr } = await q;
        if (offErr) throw offErr;

        const { data: liveRows } = await supabaseAdmin.from('profiles').select('mobile_number');
        const existingMobiles = new Set();
        (liveRows || []).forEach(r => {
            const p = cleanPhone(r.mobile_number);
            if (p.length >= 10) existingMobiles.add(p);
        });

        const preview = adminImport.createOfflinePreviewSession({
            offlineRecords: offlineRecords || [],
            targetSite: siteConfig.siteKey || 'remarriage',
            existingMobiles
        });

        res.json({
            token: preview.token,
            file: preview.file,
            target_site: preview.target_site,
            total: preview.total,
            ready: preview.ready,
            skipped: preview.skipped,
            with_warnings: preview.with_warnings,
            by_series: preview.by_series,
            unknown_columns: [],
            rows: preview.rows.map(({ row, ok, name, mobile, gender, series, reasons, warnings }) => ({
                row, ok, name, mobile, gender, series, reasons, warnings
            }))
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

/**
 * POST /api/admin/offline/provision-login
 * Provisions online login credentials for offline member and sends MSG91 SMS!
 */
router.post('/offline/provision-login', requireAdmin, async (req, res) => {
    try {
        const { offline_member_id, email, mobile_number, temp_password, initial_plan } = req.body;
        if (!offline_member_id) return res.status(400).json({ error: 'offline_member_id is required' });

        const { data: offlineRecord } = await supabaseAdmin.from('offline_members').select('*')
            .or(`id.eq.${offline_member_id},member_id.eq.${offline_member_id}`).maybeSingle();
        if (!offlineRecord) return res.status(404).json({ error: 'Offline member record not found' });

        let phone = cleanPhone(mobile_number || offlineRecord.phone || offlineRecord.whatsapp);
        if (!phone || phone.length < 10) return res.status(400).json({ error: 'Valid 10-digit mobile number required' });

        const accountEmail = (email && email.includes('@')) ? email.trim().toLowerCase() : `${phone}@remarriagematrimony.phone`;
        const passwordToSet = (temp_password && temp_password.trim()) || `Vevaha@${Math.floor(1000 + Math.random() * 9000)}`;

        let authUserId = null;
        const { data: newAuth, error: authErr } = await supabaseAdmin.auth.admin.createUser({
            email: accountEmail,
            password: passwordToSet,
            email_confirm: true,
            user_metadata: { full_name: offlineRecord.full_name, mobile: phone, site_key: siteConfig.siteKey || 'remarriage', must_change: true, kyc_required: true, kyc_completed: false, imported_source: 'offline-activation' }
        });

        if (authErr) {
            const { data: listData } = await supabaseAdmin.auth.admin.listUsers();
            const existing = listData?.users?.find(u => (u.email || '').toLowerCase() === accountEmail);
            if (existing) {
                authUserId = existing.id;
                await supabaseAdmin.auth.admin.updateUserById(authUserId, { password: passwordToSet });
            } else {
                return res.status(400).json({ error: authErr.message });
            }
        } else {
            authUserId = newAuth.user.id;
        }

        const plan = initial_plan || 'free';
        const profilePayload = {
            id: authUserId,
            member_id: offlineRecord.member_id || ('VM' + Math.floor(10000000 + Math.random() * 90000000)),
            full_name: offlineRecord.full_name || 'Member',
            gender: (offlineRecord.gender || 'male').toLowerCase().includes('female') ? 'female' : 'male',
            mobile_number: phone,
            email_address: accountEmail.endsWith('.phone') ? '' : accountEmail,
            date_of_birth: formatDbDate(offlineRecord.dob),
            time_of_birth: formatDbTime(offlineRecord.birth_time),
            place_of_birth: offlineRecord.birth_place || null,
            height: offlineRecord.height || null,
            education: offlineRecord.education || null,
            job_roles: offlineRecord.job || null,
            annual_income: offlineRecord.monthly_income || null,
            father_name: offlineRecord.father || null,
            mother_name: offlineRecord.mother || null,
            caste: offlineRecord.caste || null,
            gotra: offlineRecord.gotra || null,
            rasi: offlineRecord.rasi || null,
            star: offlineRecord.star || null,
            locality: offlineRecord.address || null,
            profile_picture_url: offlineRecord.profile_picture_url || null,
            horoscope_file_path: offlineRecord.jathagam_url || null,
            plan_name: plan,
            is_verified: false,
            is_blocked: false,
            hide_photo: false,
            profile_status: 'pending_verification',
            created_at: new Date().toISOString()
        };

        await supabaseAdmin.from('profiles').upsert(profilePayload, { onConflict: 'id' });
        await syncUserPrivacyMetadata(supabaseAdmin, authUserId, {
            must_change: true,
            kyc_required: true,
            kyc_completed: false,
            imported_source: 'offline-activation'
        });
        // Move to online profiles and remove from offline members
        await supabaseAdmin.from('offline_members').delete().eq('id', offlineRecord.id);

        // AUTOMATED MSG91 SMS DISPATCH
        const smsRes = await sendCredentialsSMS({
            mobile: phone,
            memberId: profilePayload.member_id,
            password: passwordToSet,
            candidateName: offlineRecord.full_name
        });

        res.json({
            success: true,
            message: 'Account provisioned successfully and moved to online members',
            data: {
                member_id: profilePayload.member_id,
                mobile: phone,
                password: passwordToSet,
                sms_dispatched: smsRes.success,
                sms_message: smsRes.message || smsRes.error
            }
        });
    } catch (err) {
        console.error('[Provision Error]:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/admin/offline/provision-all
 * Provisions online login credentials for ALL offline members,
 * sends MSG91 credentials SMS, and moves them to profiles (removes from offline_members).
 */
router.post('/offline/provision-all', requireAdmin, async (req, res) => {
    try {
        const { data: offlineList, error: fetchErr } = await supabaseAdmin.from('offline_members').select('*');
        if (fetchErr) throw fetchErr;

        if (!offlineList || offlineList.length === 0) {
            return res.json({ success: true, message: 'No offline members found to provision', processed: 0 });
        }

        const results = {
            total: offlineList.length,
            success: 0,
            failed: 0,
            items: []
        };

        for (const offlineRecord of offlineList) {
            try {
                let phone = cleanPhone(offlineRecord.phone || offlineRecord.whatsapp);
                if (!phone || phone.length < 10) {
                    results.failed++;
                    results.items.push({ id: offlineRecord.id, member_id: offlineRecord.member_id, error: 'Invalid or missing phone number' });
                    continue;
                }

                const accountEmail = `${phone}@remarriagematrimony.phone`;
                const passwordToSet = '123456';

                let authUserId = null;
                const { data: newAuth, error: authErr } = await supabaseAdmin.auth.admin.createUser({
                    email: accountEmail,
                    password: passwordToSet,
                    email_confirm: true,
                    user_metadata: { full_name: offlineRecord.full_name, mobile: phone, site_key: siteConfig.siteKey || 'remarriage', must_change: true, kyc_required: true, kyc_completed: false, imported_source: 'offline-activation' }
                });

                if (authErr) {
                    const { data: listData } = await supabaseAdmin.auth.admin.listUsers();
                    const existing = listData?.users?.find(u => (u.email || '').toLowerCase() === accountEmail);
                    if (existing) {
                        authUserId = existing.id;
                        await supabaseAdmin.auth.admin.updateUserById(authUserId, { password: passwordToSet });
                    } else {
                        results.failed++;
                        results.items.push({ id: offlineRecord.id, member_id: offlineRecord.member_id, error: authErr.message });
                        continue;
                    }
                } else {
                    authUserId = newAuth.user.id;
                }

                const profilePayload = {
                    id: authUserId,
                    member_id: offlineRecord.member_id || ('VM' + Math.floor(10000000 + Math.random() * 90000000)),
                    full_name: offlineRecord.full_name || 'Member',
                    gender: (offlineRecord.gender || 'male').toLowerCase().includes('female') ? 'female' : 'male',
                    mobile_number: phone,
                    email_address: '',
                    date_of_birth: formatDbDate(offlineRecord.dob),
                    time_of_birth: formatDbTime(offlineRecord.birth_time),
                    place_of_birth: offlineRecord.birth_place || null,
                    height: offlineRecord.height || null,
                    education: offlineRecord.education || null,
                    job_roles: offlineRecord.job || null,
                    annual_income: offlineRecord.monthly_income || null,
                    father_name: offlineRecord.father || null,
                    mother_name: offlineRecord.mother || null,
                    caste: offlineRecord.caste || null,
                    gotra: offlineRecord.gotra || null,
                    rasi: offlineRecord.rasi || null,
                    star: offlineRecord.star || null,
                    locality: offlineRecord.address || null,
                    profile_picture_url: offlineRecord.profile_picture_url || null,
                    horoscope_file_path: offlineRecord.jathagam_url || null,
                    plan_name: 'free',
                    is_verified: false,
                    is_blocked: false,
                    hide_photo: false,
                    profile_status: 'pending_verification',
                    created_at: new Date().toISOString()
                };

                await supabaseAdmin.from('profiles').upsert(profilePayload, { onConflict: 'id' });
                await syncUserPrivacyMetadata(supabaseAdmin, authUserId, {
                    must_change: true,
                    kyc_required: true,
                    kyc_completed: false,
                    imported_source: 'offline-activation'
                });
                await supabaseAdmin.from('offline_members').delete().eq('id', offlineRecord.id);

                // Send MSG91 credentials SMS
                await sendCredentialsSMS({
                    mobile: phone,
                    memberId: profilePayload.member_id,
                    password: passwordToSet,
                    candidateName: offlineRecord.full_name
                });

                results.success++;
                results.items.push({ id: offlineRecord.id, member_id: profilePayload.member_id, status: 'provisioned' });
            } catch (itemErr) {
                results.failed++;
                results.items.push({ id: offlineRecord.id, error: itemErr.message });
            }
        }

        res.json({
            success: true,
            message: `Batch provisioning complete. ${results.success} converted to online live profiles and SMS sent, ${results.failed} failed.`,
            results
        });
    } catch (err) {
        console.error('[Batch Provision Error]:', err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
