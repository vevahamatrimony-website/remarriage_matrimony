/**
 * auth-guard.js
 * Automatically redirects unauthenticated users and restricts free-tier accounts.
 */
(function () {
    const token = localStorage.getItem('vm_token');
    const userRaw = localStorage.getItem('userData') || '{}';
    let user = {};
    try {
        user = JSON.parse(userRaw);
    } catch (e) {
        user = {};
    }

    const path = window.location.pathname.split('/').pop() || 'index.html';
    const plan = (user.plan_name || 'free').toLowerCase();

    // ── 1. AUTH GUARD: Guest Redirect ──────────────────────────
    // List of pages that REQUIRES being logged in
    const DASHBOARD_PAGES = [
        'home.html', 'matches.html', 'messages.html', 'requests.html', 
        'active-members-dash.html', 'browse-members.html', 'connections.html', 
        'interested-profiles.html', 'settings.html', 'billing.html', 
        'profile.html', 'search-results.html', 'account-settings.html',
        'chatbot.html', 'vevaha-ai.html', 'advanced-search.html', 
        'video-call.html', 'voice-call.html', 'incoming-call.html',
        'edit-profile.html', 'verify-documents.html', 'complete-kyc.html',
        'horoscopic-chatbot.html', 'active-members.html'
    ];

    if (!token) {
        // Allow token-less mobile OTP login: check if userData has a valid user id
        const hasValidUser = user && user.id && user.mobile_number;
        if (!hasValidUser && DASHBOARD_PAGES.includes(path)) {
            console.warn('[Guard] Access denied. Redirecting to login.');
            window.location.href = 'login.html';
            return;
        }
    }

    // ── 1B. FIRST-LOGIN KYC GATE ───────────────────────────────
    if (user && user.kyc_required === true && DASHBOARD_PAGES.includes(path) && path !== 'complete-kyc.html') {
        console.warn('[Guard] First-login KYC verification required. Redirecting to complete-kyc.html');
        window.location.href = 'complete-kyc.html';
        return;
    }

    // ── 2. PLAN GUARD: Free Tier Restriction ───────────────────
    if (token) {
        const gender = (user.gender || '').toLowerCase();
        const isNewRegistrationPending = localStorage.getItem('pending_reg_popup') === '1' || !!localStorage.getItem('reg_gender_hint');

        if (plan === 'free') {
            if (gender === 'male') {
                // For male users on free plan, block EVERYTHING except billing and first-login KYC
                const MALE_ALLOWED_PAGES = ['billing.html', 'login.html', 'complete-kyc.html'];
                if (DASHBOARD_PAGES.includes(path) && !MALE_ALLOWED_PAGES.includes(path)) {
                    console.warn('[Guard] Male free account blocked. Redirecting to billing.');
                    if (document.readyState === 'loading') {
                        document.addEventListener('DOMContentLoaded', () => alertMalePaymentCompulsory());
                    } else {
                        alertMalePaymentCompulsory();
                    }
                    return;
                }
            } else {
                // Female profiles on free plan: can access ALL pages and see all male profiles
                // Actions like sending requests, viewing contacts, and accepting requests are gated at the action level
                // No page-level redirect or block is applied
            }
        }
    }

    function alertMalePaymentCompulsory() {
        alert('Membership payment is compulsory for male profiles. Please select a plan to activate your account.');
        window.location.href = 'billing.html?new_registration=1';
    }

    function alertFemaleRegistrationPending() {
        alert('Please select a membership plan or click Skip to complete registration and access the dashboard.');
        window.location.href = 'billing.html?new_registration=1';
    }

    function alertTierRestriction() {
        alert('This feature is for Premium members only. Upgrade your plan to unlock full access.');
        window.location.href = 'billing.html';
    }

    // ── 3. REMARRIAGE GUARD: Ongoing Divorce Case Restriction ──
    function isUserOngoingDivorce(u) {
        if (!u) return false;
        if (u.remarriage_verified_finalized === true) return false;
        if (u.divorce_ongoing_restricted === true) return true;
        const ms = String(u.marital_status || '').trim().toLowerCase();
        return ['divorce-case-ongoing', 'divorce case ongoing', 'awaiting-divorce', 'awaiting divorce'].includes(ms);
    }

    const ongoingRestricted = isUserOngoingDivorce(user);

    // Intercept restricted marriage-arrangement API calls globally so users get a clear modal/redirect
    if (typeof window.fetch === 'function') {
        const origFetch = window.fetch.bind(window);
        window.fetch = async function (input, init) {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const isArrangementEndpoint = /\/api\/(requests\/(send|accept)|messages\/send|calls\/initiate|profile\/unlock-contact)/.test(url);
            if (ongoingRestricted && isArrangementEndpoint) {
                let isDecline = false;
                try {
                    if (url.includes('/requests/send') && init && init.body) {
                        const parsed = JSON.parse(init.body);
                        if (parsed && parsed.status === 'declined') isDecline = true;
                    }
                } catch (_) {}
                if (!isDecline) {
                    const msg = 'Marriage arrangements are restricted while your divorce case is ongoing. Please upload your finalized Divorce Decree and update your marital status to Divorced in Account Settings.';
                    if (window.VM && window.VM.toast) window.VM.toast(msg, 'warn');
                    else alert(msg);
                    return new Response(JSON.stringify({ error: 'DIVORCE_ONGOING_RESTRICTED', restricted: true, message: msg }), {
                        status: 403,
                        headers: { 'Content-Type': 'application/json' }
                    });
                }
            }
            const res = await origFetch(input, init);
            if (res.status === 403 && isArrangementEndpoint) {
                try {
                    const cloned = res.clone();
                    const data = await cloned.json();
                    if (data && data.error === 'DIVORCE_ONGOING_RESTRICTED') {
                        if (window.VM && window.VM.toast) window.VM.toast(data.message, 'warn');
                        else alert(data.message);
                    }
                } catch (_) {}
            }
            return res;
        };
    }

    if (ongoingRestricted && DASHBOARD_PAGES.includes(path)) {
        const renderOngoingBanner = () => {
            if (document.getElementById('ongoingDivorceBanner')) return;
            const banner = document.createElement('div');
            banner.id = 'ongoingDivorceBanner';
            banner.style.cssText = 'position:sticky;top:0;z-index:9999;background:#fff7ed;border-bottom:2px solid #fb923c;color:#9a3412;padding:10px 18px;font-family:Poppins,sans-serif;font-size:13px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;';
            banner.innerHTML = '<span><i class="fas fa-gavel" style="margin-right:6px"></i><b>Divorce Case Ongoing:</b> You can browse profiles, but initiating marriage arrangements (interests, requests, messaging, calls, contact unlocks) is restricted until your divorce is finalized.</span><a href="account-settings.html" style="background:#ea580c;color:#fff;padding:6px 12px;border-radius:8px;font-weight:600;text-decoration:none;white-space:nowrap;">Update Divorce Decree</a>';
            document.body.prepend(banner);
        };
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', renderOngoingBanner);
        } else {
            renderOngoingBanner();
        }
    }
})();
