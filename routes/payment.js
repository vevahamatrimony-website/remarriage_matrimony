const router = require('express').Router();
const fs = require('fs');
const path = require('path');
const https = require('https');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const { supabaseAdmin } = require('../lib/supabase');
const { requireAuth } = require('../middleware/auth');
const { uploadPhoto, handleMulterError } = require('../middleware/multer');
const siteConfig = require('../config/site');
const { notifyManualPaymentSubmitted, notifyPaymentAbandoned } = require('../lib/telegram');

function readJsonSafe(filePath, fallback) {
    try {
        if (!fs.existsSync(filePath)) return fallback;
        const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
        return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
        return fallback;
    }
}
const { detectSchemaColumns } = require('../lib/site-isolation');

// Timeout constants
const TIMEOUT_MS = {
    RAZORPAY: 10000,  // 10 seconds for Razorpay API calls
    QUERY: 15000,     // 15 seconds for database queries
};

// Helper: wrap promise with timeout
function withTimeout(promise, timeoutMs, operation) {
    return Promise.race([
        promise,
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`${operation} timeout (${timeoutMs}ms)`)), timeoutMs)
        )
    ]);
}

// Plan price list fallback (paise = INR x 100) — flat prices when GST is OFF
const PLAN_PRICES = {
    silver:  99900,    // ₹999
    gold:    199900,   // ₹1,999
    diamond: 399900,   // ₹3,999
    vip:     4999900   // ₹49,999
};

// readJsonSafe defined above takes (filePath, fallback)

function getDynamicPackages() {
    try {
        return readJsonSafe(path.join(__dirname, '..', 'data', 'packages.json'));
    } catch (_) {}
    return null;
}

function getPlanPrices() {
    const data = getDynamicPackages();
    if (data && data.packages) {
        const gstEnabled = !!data.gst_enabled;
        const map = {};
        for (const [k, v] of Object.entries(data.packages)) {
            const base = Number(v.base_price || 0);
            const tot = gstEnabled
                ? (v.total_price || Math.round(base * 1.18))
                : (base || Number(v.total_price || 0));
            map[k] = Math.round(tot * 100);
        }
        return map;
    }
    return PLAN_PRICES;
}

const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID || 'rzp_test_placeholder',
    key_secret: process.env.RAZORPAY_KEY_SECRET || 'secret_placeholder'
});

// ══════════════════════════════════════════════════════════════
// PUBLIC PAYMENT SETTINGS & MODE — GET /api/payment/settings
// ══════════════════════════════════════════════════════════════
router.get('/settings', (req, res) => {
    try {
        const sFile = path.join(__dirname, '..', 'data', 'manual_pay_settings.json');
        const settings = readJsonSafe(sFile) || { mode: 'gateway' };
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.json({
            mode: settings.mode || 'gateway',
            qr_url: settings.qr_url || '',
            payee_name: settings.payee_name || 'Vevaha Marumanam',
            upi_id: settings.upi_id || '',
            gpay_number: settings.gpay_number || '',
            account_name: settings.account_name || '',
            account_number: settings.account_number || '',
            ifsc: settings.ifsc || '',
            bank_name: settings.bank_name || '',
            branch: settings.branch || '',
            instructions: settings.instructions || ''
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ══════════════════════════════════════════════════════════════
// PUBLIC PACKAGES LIST — GET /api/payment/packages
// ══════════════════════════════════════════════════════════════
router.get('/packages', (req, res) => {
    const pkgs = getDynamicPackages();
    if (pkgs) return res.json({ ...pkgs, gst_enabled: !!pkgs.gst_enabled });
    res.json({
        gst_enabled: false,
        packages: {
            silver: { key: 'silver', name: 'Silver Plan', base_price: 999, total_price: 999, gst_amount: 0, duration_days: 30, duration_label: '1 Month' },
            gold: { key: 'gold', name: 'Gold Plan', base_price: 1999, total_price: 1999, gst_amount: 0, duration_days: 90, duration_label: '3 Months' },
            diamond: { key: 'diamond', name: 'Diamond Plan', base_price: 3999, total_price: 3999, gst_amount: 0, duration_days: 180, duration_label: '6 Months' },
            vip: { key: 'vip', name: 'VIP Plan', base_price: 49999, total_price: 49999, gst_amount: 0, duration_days: 365, duration_label: '12 Months' }
        }
    });
});

// ══════════════════════════════════════════════════════════════
// SUBMIT MANUAL PAYMENT PROOF — POST /api/payment/manual-submit
// ══════════════════════════════════════════════════════════════
const multer = require('multer');
const paymentProofUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }
}).fields([
    { name: 'screenshot', maxCount: 1 },
    { name: 'receipt', maxCount: 1 },
    { name: 'photo', maxCount: 1 }
]);

router.post('/manual-submit', (req, res, next) => {
    paymentProofUpload(req, res, (err) => {
        if (err) return res.status(400).json({ error: err.message || 'File upload error' });
        next();
    });
}, async (req, res) => {
    try {
        const { plan, amount, utr, interest_member_id } = req.body;
        const cleanUtr = String(utr || req.body.utr_number || '').trim();
        if (!cleanUtr) {
            return res.status(400).json({ error: 'Please enter your UPI Ref / UTR / Transaction ID.' });
        }

        let userId = req.body.user_id || null;
        let memberId = req.body.member_id || '';
        let fullName = req.body.full_name || req.body.candidate_name || '';
        let mobile = req.body.mobile_number || req.body.candidate_mobile || '';
        let email = req.body.email || req.body.candidate_email || '';

        // Check if caller sent auth header
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            const token = authHeader.split(' ')[1];
            try {
                const { data: { user } } = await supabaseAdmin.auth.getUser(token);
                if (user) {
                    userId = user.id;
                    const { data: profile } = await supabaseAdmin.from('profiles').select('*').eq('id', user.id).maybeSingle();
                    if (profile) {
                        memberId = profile.member_id || memberId;
                        fullName = profile.full_name || fullName;
                        mobile = profile.mobile_number || mobile;
                        email = profile.email_address || email;
                    }
                }
            } catch (_) {}
        }

        const uploadedFile = req.file || (req.files && (req.files.screenshot?.[0] || req.files.receipt?.[0] || req.files.photo?.[0]));
        let screenshotUrl = '';
        let screenshotPath = '';
        let storagePath = '';

        if (uploadedFile && uploadedFile.buffer) {
            const ext = path.extname(uploadedFile.originalname || '').toLowerCase() || '.png';
            const uploadsDir = path.join(__dirname, '..', 'uploads', 'receipts');
            if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
            const safePrefix = String(memberId || 'guest').replace(/[^a-zA-Z0-9_-]/g, '');
            const filename = `${safePrefix}_${Date.now()}${ext}`;
            const localPath = path.join(uploadsDir, filename);
            fs.writeFileSync(localPath, uploadedFile.buffer);
            screenshotPath = `/uploads/receipts/${filename}`;
            screenshotUrl = `/uploads/receipts/${filename}`;

            // Upload to Supabase storage (documents bucket) within 4s timeout so admin & remote storage stay synced
            try {
                const sPath = `receipts/${filename}`;
                const { error: upErr } = await withTimeout(
                    supabaseAdmin.storage.from('documents').upload(sPath, uploadedFile.buffer, {
                        contentType: uploadedFile.mimetype || 'image/png',
                        upsert: true
                    }),
                    4000,
                    'receiptStorageUpload'
                );
                if (!upErr) storagePath = sPath;
            } catch (_) {}
        }

        // Load & append to manual_payments.json
        const mpFile = path.join(__dirname, '..', 'data', 'manual_payments.json');
        const mpDir = path.dirname(mpFile);
        if (!fs.existsSync(mpDir)) fs.mkdirSync(mpDir, { recursive: true });
        const mpList = readJsonSafe(mpFile, { items: [] }) || { items: [] };
        const planKey = String(plan || 'silver').toLowerCase();
        const fallbackAmount = Math.round((PLAN_PRICES[planKey] || PLAN_PRICES.silver) / 100);

        const submissionId = `mp_${Date.now()}_${Math.random().toString(36).slice(-4)}`;
        const newItem = {
            id: submissionId,
            site_key: siteConfig.siteKey,
            user_id: userId,
            member_id: memberId || 'PENDING',
            full_name: fullName || 'Candidate',
            mobile_number: mobile || '',
            email: email || '',
            plan_name: plan || 'silver',
            amount: parseFloat(amount) || fallbackAmount,
            status: 'submitted',
            utr: cleanUtr,
            screenshot_path: screenshotPath,
            screenshot_url: screenshotUrl,
            storage_path: storagePath,
            interest_member_id: interest_member_id || null,
            created_at: new Date().toISOString(),
            submitted_at: new Date().toISOString()
        };

        mpList.items = mpList.items || [];
        mpList.items.unshift(newItem);
        fs.writeFileSync(mpFile, JSON.stringify(mpList, null, 2), 'utf8');

        // Send Telegram alert in background if enabled & configured
        setImmediate(async () => {
            try {
                const sFile = path.join(__dirname, '..', 'data', 'manual_pay_settings.json');
                const settings = readJsonSafe(sFile, { telegram_recipients: [] });
                await notifyManualPaymentSubmitted(settings, newItem, siteConfig.siteName || 'Vevaha Marumanam');
            } catch (err) {
                console.warn('[Telegram Alert Background Error]:', err.message);
            }
        });

        res.json({
            success: true,
            message: 'Manual payment submitted successfully. Your membership plan will be activated within 2 hours after admin review.',
            id: submissionId,
            payment_id: submissionId,
            receipt_no: submissionId
        });
    } catch (err) {
        console.error('[Manual Submit Error]:', err);
        res.status(500).json({ error: 'Failed to submit payment proof: ' + err.message });
    }
});

// ══════════════════════════════════════════════════════════════
// PAYMENT DROP-OFF / ABANDONMENT — POST /api/payment/abandoned
// Fires when a user lands on billing or selects a plan and exits without paying
// ══════════════════════════════════════════════════════════════
router.post('/abandoned', async (req, res) => {
    try {
        let body = req.body;
        if (typeof body === 'string') {
            try { body = JSON.parse(body); } catch (_) { body = {}; }
        }
        body = body || {};

        let userId = body.user_id || null;
        let memberId = String(body.member_id || '').trim();
        let fullName = String(body.full_name || '').trim();
        let mobile = String(body.mobile_number || '').trim();
        let email = String(body.email || '').trim();

        const authHeader = req.headers.authorization;
        const rawToken = (authHeader && authHeader.startsWith('Bearer '))
            ? authHeader.split(' ')[1]
            : (body.token || '');

        if (rawToken) {
            try {
                const { data: { user } } = await supabaseAdmin.auth.getUser(rawToken);
                if (user) {
                    userId = user.id;
                    const { data: profile } = await supabaseAdmin
                        .from('profiles')
                        .select('member_id, full_name, mobile_number, email_address, plan_name, membership_status')
                        .eq('id', user.id)
                        .maybeSingle();
                    if (profile) {
                        memberId = profile.member_id || memberId;
                        fullName = profile.full_name || fullName;
                        mobile = profile.mobile_number || mobile;
                        email = profile.email_address || email;
                    }
                }
            } catch (_) {}
        }

        if (!userId && !memberId && !mobile && !email) {
            return res.json({ success: true, skipped: true });
        }

        const rawPlan = String(body.plan || body.plan_name || '').trim().toLowerCase();
        const planName = rawPlan && rawPlan !== 'none' ? rawPlan : 'none';
        const activePrices = getPlanPrices();
        const parsedAmount = Number(body.amount);
        const amount = planName !== 'none'
            ? (parsedAmount > 0 ? parsedAmount : Math.round((activePrices[planName] || 0) / 100))
            : 0;
        const attemptSessionId = String(body.attempt_session_id || '').trim();
        const stage = String(body.stage || (planName !== 'none'
            ? `Selected ${planName.toUpperCase()} plan, exited without paying`
            : 'Visited payment page, left without selecting plan')).slice(0, 180);
        const isNewRegistration = !!body.is_new_registration;

        const mpFile = path.join(__dirname, '..', 'data', 'manual_payments.json');
        const mpList = readJsonSafe(mpFile, { items: [] });
        mpList.items = mpList.items || [];

        const fiveMinAgo = Date.now() - 5 * 60 * 1000;
        const recentlySubmitted = mpList.items.some(x =>
            x &&
            (x.status === 'submitted' || x.status === 'approved') &&
            ((userId && x.user_id === userId) || (memberId && x.member_id === memberId)) &&
            new Date(x.submitted_at || x.created_at || 0).getTime() >= fiveMinAgo
        );
        if (recentlySubmitted) {
            return res.json({ success: true, skipped: 'already_submitted' });
        }

        let existingIdx = attemptSessionId
            ? mpList.items.findIndex(x => x && x.attempt_session_id === attemptSessionId && x.status === 'opened')
            : -1;

        if (existingIdx === -1 && userId) {
            const twoMinAgo = Date.now() - 2 * 60 * 1000;
            existingIdx = mpList.items.findIndex(x =>
                x &&
                x.status === 'opened' &&
                x.user_id === userId &&
                new Date(x.updated_at || x.created_at || 0).getTime() >= twoMinAgo
            );
        }

        const nowIso = new Date().toISOString();
        let entry;
        let shouldAlertTelegram = true;

        if (existingIdx !== -1) {
            const prev = mpList.items[existingIdx];
            if (prev.telegram_notified && prev.plan_name === planName && prev.stage === stage) {
                shouldAlertTelegram = false;
            }
            entry = {
                ...prev,
                site_key: prev.site_key || siteConfig.siteKey,
                user_id: userId || prev.user_id,
                member_id: memberId || prev.member_id || 'PENDING',
                full_name: fullName || prev.full_name || 'Candidate',
                mobile_number: mobile || prev.mobile_number || '',
                email: email || prev.email || '',
                plan_name: planName,
                amount,
                stage,
                is_new_registration: isNewRegistration || !!prev.is_new_registration,
                updated_at: nowIso,
                telegram_notified: prev.telegram_notified || shouldAlertTelegram
            };
            mpList.items[existingIdx] = entry;
        } else {
            entry = {
                id: `op_${Date.now()}_${Math.random().toString(36).slice(-4)}`,
                site_key: siteConfig.siteKey,
                attempt_session_id: attemptSessionId || null,
                user_id: userId,
                member_id: memberId || 'PENDING',
                full_name: fullName || 'Candidate',
                mobile_number: mobile || '',
                email: email || '',
                plan_name: planName,
                amount,
                status: 'opened',
                stage,
                is_new_registration: isNewRegistration,
                utr: '',
                screenshot_path: '',
                screenshot_url: '',
                created_at: nowIso,
                updated_at: nowIso,
                telegram_notified: true
            };
            mpList.items.unshift(entry);
        }

        fs.writeFileSync(mpFile, JSON.stringify(mpList, null, 2), 'utf8');

        if (shouldAlertTelegram) {
            setImmediate(async () => {
                try {
                    const sFile = path.join(__dirname, '..', 'data', 'manual_pay_settings.json');
                    const settings = readJsonSafe(sFile, { telegram_recipients: [] });
                    await notifyPaymentAbandoned(settings, entry, siteConfig.siteName || 'Vevaha Marumanam');
                } catch (err) {
                    console.warn('[Telegram Abandon Background Error]:', err.message);
                }
            });
        }

        res.json({ success: true, id: entry.id, notified: shouldAlertTelegram });
    } catch (err) {
        console.warn('[Payment Abandoned Error]:', err.message);
        res.status(200).json({ success: false });
    }
});

// ══════════════════════════════════════════════════════════════
// CREATE ORDER / SUBSCRIPTION — POST /api/payment/create-order
// ══════════════════════════════════════════════════════════════
router.post('/create-order', requireAuth, async (req, res) => {
    try {
        const { plan } = req.body;
        const activePrices = getPlanPrices();

        if (!plan || !activePrices[plan]) {
            return res.status(400).json({
                error: `Invalid plan. Choose from: ${Object.keys(activePrices).join(', ')}`
            });
        }

        const amount = activePrices[plan];
        const currency = 'INR';

        // Get user info for receipt
        const { data: profile } = await withTimeout(
            supabaseAdmin
                .from('profiles')
                .select('member_id, full_name, email_address')
                .eq('id', req.userId)
                .single(),
            TIMEOUT_MS.QUERY,
            'getProfileInfo'
        );

        const pkgsData = getDynamicPackages();
        const silverSubAmtInr = Number(process.env.RAZORPAY_SILVER_PLAN_AMOUNT || pkgsData?.razorpay_subscription?.amount || 1179);
        const silverAutoRenew = pkgsData?.packages?.silver?.auto_renew !== false;
        const useSilverSub = plan === 'silver' && process.env.RAZORPAY_SILVER_PLAN_ID && silverAutoRenew && Math.round(silverSubAmtInr * 100) === amount;

        if (useSilverSub) {
            // Auto-renewal Subscription Logic
            const subscription = await withTimeout(
                razorpay.subscriptions.create({
                    plan_id: process.env.RAZORPAY_SILVER_PLAN_ID,
                    total_count: 120, // 10 years theoretical max
                    customer_notify: 1,
                    notes: {
                        user_id: req.userId,
                        member_id: profile?.member_id,
                        plan: 'silver',
                        email: profile?.email_address,
                        site_key: siteConfig.siteKey
                    }
                }),
                TIMEOUT_MS.RAZORPAY,
                'razorpay.subscriptions.create'
            );

            // Save pending payment record (using subscription.id in place of order_id)
            const schemaSub = await detectSchemaColumns(supabaseAdmin);
            const subPayRow = {
                user_id: req.userId,
                razorpay_order_id: subscription.id,
                plan_name: plan,
                amount: amount / 100, // store in INR
                currency,
                status: 'created'
            };
            if (schemaSub.hasSiteKey) subPayRow.site_key = siteConfig.siteKey;
            await withTimeout(
                supabaseAdmin
                    .from('payments')
                    .insert(subPayRow),
                TIMEOUT_MS.QUERY,
                'insertPaymentRecord'
            );

            return res.json({
                subscription_id: subscription.id,
                amount: amount,
                currency: currency,
                key_id: process.env.RAZORPAY_KEY_ID,
                plan,
                type: 'subscription'
            });

        } else {
            if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET || process.env.RAZORPAY_KEY_ID === 'rzp_test_placeholder') {
                return res.status(500).json({ error: 'Razorpay API keys (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured on this server.' });
            }
            const cleanReceiptMember = String(profile?.member_id || req.userId || 'usr').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18);
            // Standard One-Time Order Logic
            const order = await withTimeout(
                razorpay.orders.create({
                    amount,
                    currency,
                    receipt: `rcpt_${cleanReceiptMember}_${Date.now()}`,
                    notes: {
                        user_id: req.userId,
                        member_id: profile?.member_id,
                        plan,
                        email: profile?.email_address,
                        site_key: siteConfig.siteKey
                    }
                }),
                TIMEOUT_MS.RAZORPAY,
                'razorpay.orders.create'
            );

            // Save pending payment record
            const schemaOrd = await detectSchemaColumns(supabaseAdmin);
            const ordPayRow = {
                user_id: req.userId,
                razorpay_order_id: order.id,
                plan_name: plan,
                amount: amount / 100, // store in INR
                currency,
                status: 'created'
            };
            if (schemaOrd.hasSiteKey) ordPayRow.site_key = siteConfig.siteKey;
            await withTimeout(
                supabaseAdmin
                    .from('payments')
                    .insert(ordPayRow),
                TIMEOUT_MS.QUERY,
                'insertPaymentRecord'
            );

            return res.json({
                order_id: order.id,
                amount: order.amount,
                currency: order.currency,
                key_id: process.env.RAZORPAY_KEY_ID,
                plan,
                type: 'one-time'
            });
        }

    } catch (err) {
        const errMsg = err?.error?.description || err?.message || 'Failed to create payment order';
        console.error('Create order error:', errMsg, err?.error || '');
        res.status(500).json({ error: errMsg });
    }
});

// ══════════════════════════════════════════════════════════════
// VERIFY PAYMENT — POST /api/payment/verify
// ══════════════════════════════════════════════════════════════
router.post('/verify', requireAuth, async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature, razorpay_subscription_id, plan } = req.body;

        if (!razorpay_payment_id || !razorpay_signature) {
            return res.status(400).json({ error: 'Missing payment verification data' });
        }

        // The ID the payment is bound to (either order or sub)
        const primaryId = razorpay_subscription_id || razorpay_order_id;
        
        if (!primaryId) {
            return res.status(400).json({ error: 'Missing order_id or subscription_id' });
        }

        // ── Verify Razorpay signature ──────────────────────
        // For orders: HMAC(order_id + "|" + payment_id)
        // For subscriptions: HMAC(payment_id + "|" + subscription_id)
        const signingPayload = razorpay_subscription_id 
            ? `${razorpay_payment_id}|${razorpay_subscription_id}`
            : `${razorpay_order_id}|${razorpay_payment_id}`;

        const expectedSignature = crypto
            .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
            .update(signingPayload)
            .digest('hex');

        if (expectedSignature !== razorpay_signature) {
            // Mark payment as failed
            await withTimeout(
                supabaseAdmin
                    .from('payments')
                    .update({ status: 'failed', razorpay_payment_id, razorpay_signature })
                    .eq('razorpay_order_id', primaryId),
                TIMEOUT_MS.QUERY,
                'updatePaymentFailed'
            );

            return res.status(400).json({ error: 'Payment verification failed. Signature mismatch.' });
        }

        // ── Fetch payment details from Razorpay ───────────
        const paymentInfo = await withTimeout(
            razorpay.payments.fetch(razorpay_payment_id),
            TIMEOUT_MS.RAZORPAY,
            'razorpay.payments.fetch'
        );

        // ── Calculate dynamic plan expiry ─────────────────
        const expiryDate = new Date();
        if (plan === 'silver') expiryDate.setDate(expiryDate.getDate() + 30);
        else if (plan === 'gold') expiryDate.setDate(expiryDate.getDate() + 90);
        else if (plan === 'diamond') expiryDate.setDate(expiryDate.getDate() + 180);
        else if (plan === 'vip') expiryDate.setDate(expiryDate.getDate() + 365); // 12 months
        else expiryDate.setDate(expiryDate.getDate() + 30); // fallback

        // ── Update profile plan ────────────────────────────
        await withTimeout(
            supabaseAdmin
                .from('profiles')
                .update({
                    plan_name: plan,
                    plan_expiry_date: expiryDate.toISOString(),
                    membership_status: 'active',
                    membership_updated_at: new Date().toISOString(),
                    last_payment_date: new Date().toISOString()
                })
                .eq('id', req.userId),
            TIMEOUT_MS.QUERY,
            'updateProfilePlan'
        );

        // ── Mark payment as paid ───────────────────────────
        await withTimeout(
            supabaseAdmin
                .from('payments')
                .update({
                    status: 'paid',
                    razorpay_payment_id,
                    razorpay_signature,
                    method: paymentInfo.method
                })
                .eq('razorpay_order_id', primaryId),
            TIMEOUT_MS.QUERY,
            'updatePaymentPaid'
        );

        res.json({
            message: `🎉 Payment successful! Your ${plan.toUpperCase()} plan is now active.`,
            plan,
            expires: expiryDate.toISOString(),
            payment_id: razorpay_payment_id
        });

    } catch (err) {
        console.error('Verify payment error:', err.message);
        res.status(500).json({ error: 'Payment verification failed' });
    }
});

// ══════════════════════════════════════════════════════════════
// WEBHOOK — POST /api/payment/razorpay-webhook
// Automatically adds 30 days when a recurring auto-payment clears
// ══════════════════════════════════════════════════════════════
router.post('/razorpay-webhook', async (req, res) => {
    try {
        const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
        const requestedSignature = req.headers['x-razorpay-signature'];
        const payload = req.body; // Assuming body-parser applies

        // Verify webhook signature
        const expectedSignature = crypto
            .createHmac('sha256', secret)
            .update(JSON.stringify(payload))
            .digest('hex');

        if (expectedSignature !== requestedSignature) {
            console.warn('[Webhook] Invalid signature');
            return res.status(400).send('Invalid signature');
        }

        const event = payload.event;

        if (event === 'subscription.charged') {
            const subscriptionInfo = payload.payload.subscription.entity;
            const subId = subscriptionInfo.id;
            
            // Extract user id from notes (attached during create)
            const notes = subscriptionInfo.notes || {};
            if (notes.site_key && notes.site_key !== siteConfig.siteKey) {
                return res.status(200).send('ok');
            }
            const userId = notes.user_id;

            if (userId) {
                // Add exactly 30 days natively because this hook fires *on each renewal*!
                const newExpiryDate = new Date();
                newExpiryDate.setDate(newExpiryDate.getDate() + 30);

                await supabaseAdmin
                    .from('profiles')
                    .update({
                        plan_expiry_date: newExpiryDate.toISOString(),
                        membership_status: 'active',
                        membership_updated_at: new Date().toISOString(),
                        last_payment_date: new Date().toISOString()
                    })
                    .eq('id', userId);
                
                // Track this invisible payment
                const schemaWh = await detectSchemaColumns(supabaseAdmin);
                const whPayRow = {
                    user_id: userId,
                    razorpay_order_id: subId,
                    razorpay_payment_id: payload.payload.payment?.entity?.id || 'auto-renewal',
                    plan_name: 'silver',
                    amount: payload.payload.payment?.entity?.amount / 100,
                    currency: 'INR',
                    status: 'paid',
                    method: 'auto-renewal'
                };
                if (schemaWh.hasSiteKey) whPayRow.site_key = notes.site_key || siteConfig.siteKey;
                await supabaseAdmin
                    .from('payments')
                    .insert(whPayRow);
                
                console.log(`[Webhook] Success: Auto-renewed Silver plan for user ${userId}. Valid until ${newExpiryDate.toISOString()}`);
            }
        } else if (event === 'subscription.cancelled' || event === 'subscription.halted') {
            console.log(`[Webhook] Subscription ${event} for notes:`, payload.payload.subscription.entity.notes);
            // Will downgrade automatically via `routes/profile.js` upon expiry. Minimum disruption.
        }

        res.status(200).send('ok');
    } catch (err) {
        console.error('[Webhook] Error:', err.message);
        res.status(500).send('Webhook parsing failed');
    }
});

// ══════════════════════════════════════════════════════════════
// PAYMENT HISTORY — GET /api/payment/history
// ══════════════════════════════════════════════════════════════
router.get('/history', requireAuth, async (req, res) => {
    try {
        const { data, error } = await withTimeout(
            supabaseAdmin
                .from('payments')
                .select('*')
                .eq('user_id', req.userId)
                .order('created_at', { ascending: false }),
            TIMEOUT_MS.QUERY,
            'getPaymentHistory'
        );

        if (error) throw error;

        const totalSpent = (data || [])
            .filter(p => p.status === 'paid')
            .reduce((sum, p) => sum + (p.amount || 0), 0);

        res.json({ payments: data || [], total_spent: totalSpent });

    } catch (err) {
        console.error('Payment history error:', err.message);
        res.status(500).json({ error: 'Failed to load payment history' });
    }
});

// ══════════════════════════════════════════════════════════════
// REDIRECT CALLBACK — POST /api/payment/callback
// Processes external redirect payment submissions from Razorpay
// ══════════════════════════════════════════════════════════════
router.post('/callback', async (req, res) => {
    try {
        const { razorpay_payment_id, razorpay_order_id, razorpay_signature, razorpay_subscription_id } = req.body;
        const redirectPage = req.query.redirect_to || 'home.html';

        if (!razorpay_payment_id || !razorpay_signature) {
            console.error('Payment callback: missing signature or payment ID');
            return res.redirect(`/failed.html?error=${encodeURIComponent('Missing payment verification data')}&code=BAD_PARAMS`);
        }

        const primaryId = razorpay_subscription_id || razorpay_order_id;
        if (!primaryId) {
            console.error('Payment callback: missing order or subscription ID');
            return res.redirect(`/failed.html?error=${encodeURIComponent('Missing order or subscription ID')}&code=BAD_PARAMS`);
        }

        // Verify Razorpay signature
        const signingPayload = razorpay_subscription_id 
            ? `${razorpay_payment_id}|${razorpay_subscription_id}`
            : `${razorpay_order_id}|${razorpay_payment_id}`;

        const expectedSignature = crypto
            .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
            .update(signingPayload)
            .digest('hex');

        if (expectedSignature !== razorpay_signature) {
            // Mark payment as failed in database
            await withTimeout(
                supabaseAdmin
                    .from('payments')
                    .update({ status: 'failed', razorpay_payment_id, razorpay_signature })
                    .eq('razorpay_order_id', primaryId),
                TIMEOUT_MS.QUERY,
                'updatePaymentFailed'
            );
            console.error('Payment callback: signature mismatch');
            return res.redirect(`/failed.html?error=${encodeURIComponent('Signature verification failed')}&code=BAD_SIGNATURE`);
        }

        // Look up payment details to map user and plan
        const { data: paymentRecord, error: fetchErr } = await withTimeout(
            supabaseAdmin
                .from('payments')
                .select('*')
                .eq('razorpay_order_id', primaryId)
                .single(),
            TIMEOUT_MS.QUERY,
            'fetchPaymentRecord'
        );

        if (fetchErr || !paymentRecord) {
            console.error('Payment callback: payment record not found in database for ID:', primaryId, fetchErr);
            return res.redirect(`/failed.html?error=${encodeURIComponent('Payment record not found')}&code=DB_MISSING`);
        }

        const userId = paymentRecord.user_id;
        const plan = paymentRecord.plan_name;

        // Fetch transaction details from Razorpay
        const paymentInfo = await withTimeout(
            razorpay.payments.fetch(razorpay_payment_id),
            TIMEOUT_MS.RAZORPAY,
            'razorpay.payments.fetch'
        );

        // Expiry date calculation
        const expiryDate = new Date();
        if (plan === 'silver') expiryDate.setDate(expiryDate.getDate() + 30);
        else if (plan === 'gold') expiryDate.setDate(expiryDate.getDate() + 90);
        else if (plan === 'diamond') expiryDate.setDate(expiryDate.getDate() + 180);
        else if (plan === 'vip') expiryDate.setDate(expiryDate.getDate() + 365);
        else expiryDate.setDate(expiryDate.getDate() + 30);

        // Update profile membership
        await withTimeout(
            supabaseAdmin
                .from('profiles')
                .update({
                    plan_name: plan,
                    plan_expiry_date: expiryDate.toISOString(),
                    membership_status: 'active',
                    membership_updated_at: new Date().toISOString(),
                    last_payment_date: new Date().toISOString()
                })
                .eq('id', userId),
            TIMEOUT_MS.QUERY,
            'updateProfilePlan'
        );

        // Mark payment as paid
        await withTimeout(
            supabaseAdmin
                .from('payments')
                .update({
                    status: 'paid',
                    razorpay_payment_id,
                    razorpay_signature,
                    method: paymentInfo.method || 'unknown'
                })
                .eq('razorpay_order_id', primaryId),
            TIMEOUT_MS.QUERY,
            'updatePaymentPaid'
        );

        console.log(`[Payment Callback] Successfully verified payment for user ${userId}, plan ${plan}`);
        return res.redirect(`/${redirectPage}?payment=success&plan=${plan}`);

    } catch (err) {
        console.error('Payment callback handler error:', err.message);
        return res.redirect(`/failed.html?error=${encodeURIComponent(err.message)}&code=SERVER_ERROR`);
    }
});

module.exports = router;
