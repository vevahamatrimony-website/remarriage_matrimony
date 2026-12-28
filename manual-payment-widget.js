/**
 * manual-payment-widget.js
 * Vevaha Marumanam — Manual Payment Modal & Submission Widget
 * Seamlessly handles Admin Panel's Manual Payment Switch on public website
 */
(function () {
    'use strict';

    let cachedSettings = null;

    async function getPaymentSettings() {
        try {
            const res = await fetch('/api/payment/settings?t=' + Date.now(), { cache: 'no-store' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            cachedSettings = await res.json();
        } catch (e) {
            console.warn('[ManualPay] Failed to load settings:', e);
            if (!cachedSettings) cachedSettings = { mode: 'gateway' };
        }
        return cachedSettings;
    }

    async function getPackages() {
        try {
            const res = await fetch('/api/packages');
            const data = await res.json();
            return { gst_enabled: !!data.gst_enabled, packages: data.packages || null };
        } catch (_) {
            return { gst_enabled: false, packages: null };
        }
    }

    function formatInr(num) {
        return '₹' + Number(num || 0).toLocaleString('en-IN');
    }

    function createModalHtml(settings, planKey, planData, gstEnabled) {
        const planName = planData?.name || (planKey.charAt(0).toUpperCase() + planKey.slice(1) + ' Plan');
        const duration = planData?.duration_label || (planKey === 'vip' ? '12 Months' : planKey === 'diamond' ? '6 Months' : planKey === 'gold' ? '3 Months' : '1 Month');
        const fallbackBase = planKey === 'vip' ? 49999 : planKey === 'diamond' ? 3999 : planKey === 'gold' ? 1999 : 999;
        const basePrice = Number(planData?.base_price || fallbackBase);
        const totalAmount = gstEnabled
            ? Number(planData?.total_price || Math.round(basePrice * 1.18))
            : basePrice;

        const rawU = window.VMAuth?.user ? window.VMAuth.user() : null;
        const u = (rawU && (rawU.id || rawU.member_id || rawU.mobile_number)) ? rawU : null;
        const memberId = u?.member_id || localStorage.getItem('reg_member_id') || '';
        const fullName = u?.full_name || localStorage.getItem('reg_full_name') || '';
        const mobile = u?.mobile_number || localStorage.getItem('reg_mobile') || '';
        const email = u?.email_address || u?.email || '';

        return `
        <div id="vmManualPayModal" class="fixed inset-0 flex justify-center p-3 sm:p-4 overflow-y-auto" style="z-index:9999;background:rgba(0,0,0,0.7);backdrop-filter:blur(6px);align-items:flex-start;-webkit-overflow-scrolling:touch">
            <div class="relative bg-white rounded-3xl shadow-2xl w-full p-5 sm:p-8 flex flex-col animate-in" style="font-family:'Poppins',sans-serif;max-width:42rem;max-height:calc(100vh - 32px);overflow-y:auto;-webkit-overflow-scrolling:touch;margin:auto">
                
                <!-- Header -->
                <div class="flex items-center justify-between pb-4 border-b border-gray-100">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-2xl flex items-center justify-center text-white shadow-md" style="background:linear-gradient(135deg,#ec4899,#a855f7)">
                            <i class="fas fa-qrcode text-lg"></i>
                        </div>
                        <div>
                            <h3 class="text-xl font-black text-gray-900 leading-tight">Manual Payment (UPI & Bank)</h3>
                            <p class="text-xs text-gray-500 font-medium">Scan QR or transfer directly to activate plan</p>
                        </div>
                    </div>
                    <button type="button" onclick="window.closeManualPaymentModal()" class="w-9 h-9 rounded-full bg-gray-100 text-gray-400 hover:text-gray-700 hover:bg-gray-200 flex items-center justify-center transition">
                        <i class="fas fa-times text-lg"></i>
                    </button>
                </div>

                <!-- Plan Summary Card -->
                <div class="mt-5 p-4 rounded-2xl bg-gradient-to-r from-pink-50 to-purple-50 border border-pink-100 flex items-center justify-between">
                    <div>
                        <span class="text-xs font-bold uppercase tracking-wide text-pink-600 bg-pink-100 px-2.5 py-0.5 rounded-full">${planName}</span>
                        <p class="text-xs text-gray-500 mt-1"><i class="fas fa-calendar-alt mr-1"></i>Validity: <b>${duration}</b></p>
                    </div>
                    <div class="text-right">
                        <div class="text-2xl font-black text-gray-900">${formatInr(totalAmount)}</div>
                        ${gstEnabled ? `<span class="text-[10px] text-gray-500 font-medium block">(₹${basePrice.toLocaleString('en-IN')} + 18% GST)</span>` : ''}
                    </div>
                </div>

                <!-- Payment Details Tabs/Box -->
                <div class="mt-5 space-y-4">
                    
                    <!-- QR Code & Quick UPI -->
                    <div class="p-4 rounded-2xl bg-gray-50 border border-gray-100 flex flex-col sm:flex-row items-center gap-5">
                        ${settings.qr_url ? `
                        <div class="text-center flex-shrink-0">
                            <img src="${settings.qr_url}" alt="UPI QR Code" onclick="window.open(this.src,'_blank','noopener')" title="Click to enlarge QR" style="width:220px;max-width:100%;height:auto;max-height:300px;object-fit:contain;cursor:zoom-in" class="bg-white p-2.5 rounded-2xl border border-gray-200 shadow-sm mx-auto">
                            <span class="text-[11px] text-gray-500 font-semibold block mt-1.5"><i class="fas fa-camera mr-1"></i>Scan with any UPI App (click to enlarge)</span>
                        </div>
                        ` : ''}
                        
                        <div class="flex-1 w-full min-w-0 space-y-2.5">
                            ${settings.upi_id ? `
                            <div class="flex items-center justify-between gap-2 bg-white p-3 rounded-xl border border-gray-200 shadow-2xs">
                                <div class="min-w-0">
                                    <span class="text-[10px] uppercase font-bold text-gray-400 block tracking-wider">UPI ID</span>
                                    <span class="text-sm font-black text-gray-800 font-mono break-all" id="vmPayUpiVal">${settings.upi_id}</span>
                                </div>
                                <button type="button" onclick="window.copyPaymentText('${settings.upi_id}', 'UPI ID Copied!')" class="flex-shrink-0 px-3 py-1.5 bg-pink-100 text-pink-700 hover:bg-pink-200 rounded-lg text-xs font-bold transition flex items-center gap-1">
                                    <i class="fas fa-copy"></i> Copy
                                </button>
                            </div>
                            ` : ''}

                            ${settings.gpay_number ? `
                            <div class="flex items-center justify-between bg-white p-3 rounded-xl border border-gray-200 shadow-2xs">
                                <div>
                                    <span class="text-[10px] uppercase font-bold text-gray-400 block tracking-wider">GPay / PhonePe / Paytm</span>
                                    <span class="text-sm font-black text-gray-800 font-mono">${settings.gpay_number}</span>
                                </div>
                                <button type="button" onclick="window.copyPaymentText('${settings.gpay_number}', 'Number Copied!')" class="px-3 py-1.5 bg-pink-100 text-pink-700 hover:bg-pink-200 rounded-lg text-xs font-bold transition flex items-center gap-1">
                                    <i class="fas fa-copy"></i> Copy
                                </button>
                            </div>
                            ` : ''}

                            ${settings.payee_name ? `
                            <div class="text-[11px] text-gray-500 font-medium">
                                <i class="fas fa-user-check text-green-500 mr-1"></i>Payee Name: <b>${settings.payee_name}</b>
                            </div>
                            ` : ''}
                        </div>
                    </div>

                    <!-- Bank Details Accordion -->
                    ${settings.account_number ? `
                    <details class="group bg-gray-50 rounded-2xl border border-gray-100 p-4 transition">
                        <summary class="font-bold text-xs text-gray-700 cursor-pointer flex items-center justify-between">
                            <span><i class="fas fa-university mr-2 text-pink-600"></i>Direct Bank Transfer Details (NEFT / IMPS)</span>
                            <i class="fas fa-chevron-down text-gray-400 group-open:rotate-180 transition-transform"></i>
                        </summary>
                        <div class="mt-3 pt-3 border-t border-gray-200 grid grid-cols-2 gap-3 text-xs">
                            <div><span class="text-gray-400 block font-medium">Account Name:</span><b>${settings.account_name || settings.payee_name || 'Vevaha Marumanam'}</b></div>
                            <div><span class="text-gray-400 block font-medium">Account No:</span><b class="font-mono">${settings.account_number}</b></div>
                            <div><span class="text-gray-400 block font-medium">IFSC Code:</span><b class="font-mono uppercase">${settings.ifsc || '—'}</b></div>
                            <div><span class="text-gray-400 block font-medium">Bank & Branch:</span><b>${settings.bank_name || '—'} ${settings.branch ? '(' + settings.branch + ')' : ''}</b></div>
                        </div>
                    </details>
                    ` : ''}

                    <!-- Admin Instructions / Note -->
                    ${settings.instructions ? `
                    <div class="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
                        <i class="fas fa-info-circle text-amber-500 text-base flex-shrink-0 mt-0.5"></i>
                        <p class="leading-relaxed font-medium">${settings.instructions}</p>
                    </div>
                    ` : ''}

                    <!-- Submission Form -->
                    <form id="vmManualPayForm" class="space-y-4 pt-2">
                        <input type="hidden" name="plan" value="${planKey}">
                        <input type="hidden" name="amount" value="${totalAmount}">
                        
                        ${!u ? `
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label class="block text-xs font-bold text-gray-700 mb-1">Your Full Name *</label>
                                <input type="text" name="full_name" required value="${fullName}" class="w-full px-3.5 py-2.5 text-xs rounded-xl border border-gray-200 focus:ring-2 focus:ring-pink-500 focus:outline-none" placeholder="Enter your name">
                            </div>
                            <div>
                                <label class="block text-xs font-bold text-gray-700 mb-1">10-Digit Mobile Number *</label>
                                <input type="tel" name="mobile_number" required value="${mobile}" class="w-full px-3.5 py-2.5 text-xs rounded-xl border border-gray-200 focus:ring-2 focus:ring-pink-500 focus:outline-none" placeholder="e.g. 9876543210">
                            </div>
                        </div>
                        ` : ''}

                        <div>
                            <label class="block text-xs font-bold text-gray-700 mb-1">
                                UPI Ref / UTR Number / Transaction ID *
                            </label>
                            <input type="text" name="utr" required maxlength="50" class="w-full px-4 py-3 text-sm font-mono rounded-xl border border-gray-200 focus:ring-2 focus:ring-pink-500 focus:outline-none uppercase" placeholder="e.g. 432109876543 (12 digits)">
                            <p class="text-[10px] text-gray-400 mt-1 font-medium"><i class="fas fa-shield-alt mr-1"></i>Found in your GPay / PhonePe / Paytm / Bank payment history</p>
                        </div>

                        <div>
                            <label class="block text-xs font-bold text-gray-700 mb-1">
                                Upload Payment Screenshot / Receipt (Recommended)
                            </label>
                            <div class="relative border-2 border-dashed border-gray-200 hover:border-pink-300 rounded-xl p-3 text-center transition cursor-pointer" onclick="document.getElementById('vmPayScreenshot').click()">
                                <input type="file" id="vmPayScreenshot" name="screenshot" accept="image/*,.pdf" class="hidden" onchange="window.previewManualPayFile(this)">
                                <div id="vmScreenshotPrompt" class="flex items-center justify-center gap-2 text-xs text-gray-500 font-medium">
                                    <i class="fas fa-cloud-arrow-up text-pink-500 text-base"></i>
                                    <span>Click to upload receipt image or PDF (PNG, JPG, PDF · max 10 MB)</span>
                                </div>
                                <div id="vmScreenshotPreview" class="hidden flex-col text-xs text-green-600 font-bold items-center justify-center gap-2">
                                    <img id="vmScreenshotThumb" src="" alt="Preview" class="hidden max-h-32 rounded-lg border border-green-200 shadow-sm object-contain mx-auto">
                                    <div class="flex items-center justify-center gap-1.5">
                                        <i class="fas fa-check-circle"></i>
                                        <span id="vmScreenshotName">Image selected</span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div id="vmManualPayMsg" class="hidden p-3 rounded-xl text-xs font-medium"></div>

                        <button type="submit" id="vmSubmitPayBtn" class="w-full py-4 rounded-2xl font-bold text-white text-sm shadow-lg hover:shadow-xl hover:-translate-y-0.5 transition-all flex items-center justify-center gap-2" style="background:linear-gradient(135deg,#ec4899,#a855f7)">
                            <i class="fas fa-paper-plane"></i> Submit Payment Proof
                        </button>
                    </form>
                </div>
            </div>
        </div>
        `;
    }

    window.copyPaymentText = function (text, toastMsg) {
        if (!text) return;
        navigator.clipboard.writeText(text).then(() => {
            if (window.VM?.toast) window.VM.toast(toastMsg || 'Copied to clipboard!', 'success');
            else alert(toastMsg || 'Copied to clipboard!');
        }).catch(() => {
            const el = document.createElement('textarea');
            el.value = text;
            document.body.appendChild(el);
            el.select();
            document.execCommand('copy');
            document.body.removeChild(el);
            if (window.VM?.toast) window.VM.toast(toastMsg || 'Copied!', 'success');
        });
    };

    window.previewManualPayFile = function (input) {
        const file = input.files && input.files[0];
        const prompt = document.getElementById('vmScreenshotPrompt');
        const preview = document.getElementById('vmScreenshotPreview');
        const nameEl = document.getElementById('vmScreenshotName');
        const thumb = document.getElementById('vmScreenshotThumb');
        if (file) {
            if (file.size > 10 * 1024 * 1024) {
                alert('Screenshot file must be smaller than 10 MB.');
                input.value = '';
                return;
            }
            prompt.classList.add('hidden');
            preview.classList.remove('hidden');
            preview.classList.add('flex');
            nameEl.textContent = file.name + ' (' + Math.max(1, Math.round(file.size / 1024)) + ' KB)';
            if (thumb) {
                if (file.type && file.type.startsWith('image/') && window.URL?.createObjectURL) {
                    thumb.src = window.URL.createObjectURL(file);
                    thumb.classList.remove('hidden');
                } else {
                    thumb.src = '';
                    thumb.classList.add('hidden');
                }
            }
        } else {
            prompt.classList.remove('hidden');
            preview.classList.add('hidden');
            preview.classList.remove('flex');
            if (thumb) {
                thumb.src = '';
                thumb.classList.add('hidden');
            }
        }
    };

    function sendWidgetAbandonment(ctx) {
        try {
            let u = window.VMAuth?.user ? window.VMAuth.user() : null;
            if (!u) {
                try { u = JSON.parse(localStorage.getItem('userData') || 'null'); } catch (_) { u = null; }
            }
            const token = window.VMAuth?.token ? window.VMAuth.token() : localStorage.getItem('vm_token');
            const payload = {
                attempt_session_id: ctx.sessionId,
                token: token || '',
                user_id: u?.id || null,
                member_id: u?.member_id || localStorage.getItem('reg_member_id') || '',
                full_name: u?.full_name || localStorage.getItem('reg_full_name') || '',
                mobile_number: u?.mobile_number || localStorage.getItem('reg_mobile') || '',
                email: u?.email_address || u?.email || '',
                plan: ctx.planKey || 'silver',
                amount: ctx.amount || 0,
                stage: ctx.stage || `Closed Manual Payment (${String(ctx.planKey || 'silver').toUpperCase()}) without submitting`
            };
            if (!payload.token && !payload.user_id && !payload.member_id && !payload.mobile_number && !payload.email) return;
            const bodyStr = JSON.stringify(payload);
            if (navigator.sendBeacon) {
                if (navigator.sendBeacon('/api/payment/abandoned', new Blob([bodyStr], { type: 'application/json' }))) return;
            }
            fetch('/api/payment/abandoned', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: bodyStr,
                keepalive: true
            }).catch(() => {});
        } catch (_) {}
    }

    window.closeManualPaymentModal = function (skipTrack) {
        const m = document.getElementById('vmManualPayModal');
        const ctx = window.__vmManualPayContext;
        if (!skipTrack && m && ctx && !ctx.submitted) {
            const closeStage = `Closed Manual Payment (${String(ctx.planKey).toUpperCase()}) without submitting`;
            if (typeof window.__vmOnPaymentModalClosed === 'function') {
                window.__vmOnPaymentModalClosed(ctx.planKey, ctx.amount, closeStage);
            } else {
                sendWidgetAbandonment({ ...ctx, stage: closeStage });
            }
        }
        if (m) m.remove();
    };

    window.openManualPaymentModal = async function (planKey = 'silver', options = {}) {
        const settings = await getPaymentSettings();
        const pkgRes = await getPackages();
        const pkgs = pkgRes?.packages || null;
        const gstEnabled = !!pkgRes?.gst_enabled;
        const planData = pkgs ? pkgs[planKey] : null;

        const fallbackBase = planKey === 'vip' ? 49999 : planKey === 'diamond' ? 3999 : planKey === 'gold' ? 1999 : 999;
        const basePrice = Number(planData?.base_price || fallbackBase);
        const computedTotal = gstEnabled
            ? Number(planData?.total_price || Math.round(basePrice * 1.18))
            : basePrice;

        window.__vmManualPayContext = {
            sessionId: 'mpw_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
            planKey,
            amount: computedTotal,
            submitted: false,
            stage: `Opened Manual Payment (UPI/QR) for ${String(planKey).toUpperCase()} plan`
        };
        if (typeof window.__vmOnPlanSelected === 'function') {
            window.__vmOnPlanSelected(planKey, computedTotal, window.__vmManualPayContext.stage);
        }

        window.closeManualPaymentModal(true);
        const modalDiv = document.createElement('div');
        modalDiv.innerHTML = createModalHtml(settings, planKey, planData, gstEnabled);
        document.body.appendChild(modalDiv.firstElementChild);

        const form = document.getElementById('vmManualPayForm');
        form.onsubmit = async function (e) {
            e.preventDefault();
            const btn = document.getElementById('vmSubmitPayBtn');
            const msgEl = document.getElementById('vmManualPayMsg');
            const origText = btn.innerHTML;

            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i> Submitting...';
            msgEl.className = 'hidden';

            try {
                const fd = new FormData(form);
                const curU = window.VMAuth?.user ? window.VMAuth.user() : null;
                if (curU?.id && !fd.get('user_id')) fd.append('user_id', curU.id);
                const mid = curU?.member_id || localStorage.getItem('reg_member_id') || '';
                const fn = curU?.full_name || localStorage.getItem('reg_full_name') || '';
                const mob = curU?.mobile_number || localStorage.getItem('reg_mobile') || '';
                const em = curU?.email_address || curU?.email || '';
                if (mid && !fd.get('member_id')) fd.append('member_id', mid);
                if (fn && !fd.get('full_name')) fd.append('full_name', fn);
                if (mob && !fd.get('mobile_number')) fd.append('mobile_number', mob);
                if (em && !fd.get('email')) fd.append('email', em);

                const utrClean = String(fd.get('utr') || '').trim();
                if (!utrClean) {
                    throw new Error('Please enter your UPI Ref / UTR / Transaction ID.');
                }
                fd.set('utr', utrClean);

                const token = window.VMAuth?.token ? window.VMAuth.token() : localStorage.getItem('vm_token');
                const headers = {};
                if (token) headers['Authorization'] = 'Bearer ' + token;

                const res = await fetch('/api/payment/manual-submit', {
                    method: 'POST',
                    headers,
                    body: fd
                });

                const json = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(json.error || 'Failed to submit payment proof');

                if (window.__vmManualPayContext) window.__vmManualPayContext.submitted = true;
                if (typeof window.__vmOnPaymentCompleted === 'function') window.__vmOnPaymentCompleted();

                msgEl.className = 'p-4 rounded-xl bg-green-50 border border-green-200 text-green-800 text-xs font-semibold flex items-start gap-2';
                msgEl.innerHTML = `<i class="fas fa-circle-check text-lg text-green-600 flex-shrink-0 mt-0.5"></i><div><h4 class="font-bold text-sm">Payment Proof Submitted!</h4><p class="mt-1">${json.message || 'Your payment has been received and sent for admin verification. Your plan will be activated within 2 hours.'}</p></div>`;
                btn.classList.add('hidden');

                setTimeout(() => {
                    window.closeManualPaymentModal(true);
                    if (window.location.pathname.includes('billing.html') || window.location.pathname.includes('register.html')) {
                        window.location.href = 'home.html?manual_payment=submitted';
                    } else if (window.location.reload) {
                        window.location.reload();
                    }
                }, 2800);

            } catch (err) {
                console.error('[Manual Pay Submission Failed]:', err);
                msgEl.className = 'p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold';
                msgEl.textContent = err.message || 'Submission failed. Please check your connection.';
                btn.disabled = false;
                btn.innerHTML = origText;
            }
        };
    };

    // Export module
    window.VMManualPayWidget = {
        getSettings: getPaymentSettings,
        getPackages: getPackages,
        open: window.openManualPaymentModal,
        close: window.closeManualPaymentModal
    };
})();
