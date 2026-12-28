/* Vevaha Marumanam — Admin dashboard */
(function () {
    'use strict';

    // ═════════════ Utilities ═════════════
    const $ = (s, r = document) => r.querySelector(s);
    const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u)) ? u : '';
    const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
    const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
    const fmtDateTime = (d) => d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
    const titleCase = (s) => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    const digits = (s) => String(s || '').replace(/\D/g, '');
    const initials = (n) => esc(String(n || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase());

    function avatar(url, name, cls = '') {
        const u = safeUrl(url);
        return u ? `<img src="${esc(u)}" alt="" class="${cls}" loading="lazy" data-fallback="${initials(name)}">`
                 : `<div class="ph ${cls}">${initials(name)}</div>`;
    }

    // Broken photo → initials placeholder (no inline handlers)
    document.addEventListener('error', (e) => {
        const img = e.target;
        if (img.tagName !== 'IMG' || !img.dataset.fallback) return;
        const ph = document.createElement('div');
        ph.className = 'ph ' + img.className;
        ph.textContent = img.dataset.fallback;
        img.replaceWith(ph);
    }, true);

    async function api(path, opts = {}) {
        const r = await fetch('/api/admin' + path, {
            credentials: 'same-origin',
            headers: opts.body ? { 'Content-Type': 'application/json' } : {},
            ...opts,
            body: opts.body ? JSON.stringify(opts.body) : undefined
        });
        if (r.status === 401) { location.replace('/admin/login.html?expired=1'); throw new Error('Session expired'); }
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'Request failed');
        return data;
    }

    let toastTimer;
    function toast(msg, isError) {
        $('.toast')?.remove();
        const t = document.createElement('div');
        t.className = 'toast' + (isError ? ' error' : '');
        t.textContent = msg;
        document.body.appendChild(t);
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => t.remove(), 3500);
    }

    /** Generic modal. fields: [{name,label,type,options,placeholder,required}] → resolves with values or null */
    function modal({ title, message = '', fields = [], confirmText = 'Confirm', danger = false }) {
        return new Promise(resolve => {
            const root = $('#modalRoot');
            root.innerHTML = `
              <div class="modal" role="dialog" aria-modal="true">
                <form class="modal-card">
                  <h3>${esc(title)}</h3>
                  <div class="modal-body">${message}
                    ${fields.map(f => `<div class="field"><label>${esc(f.label)}</label>${
                        f.type === 'select' ? `<select name="${f.name}">${f.options.map(o => `<option value="${esc(o.value)}" ${o.value === f.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
                        : f.type === 'textarea' ? `<textarea name="${f.name}" rows="3" placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''}></textarea>`
                        : `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''} ${f.min ? `min="${f.min}"` : ''} ${f.max ? `max="${f.max}"` : ''}>`
                    }</div>`).join('')}
                  </div>
                  <div class="modal-foot">
                    <button type="button" class="btn" data-cancel>Cancel</button>
                    <button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${esc(confirmText)}</button>
                  </div>
                </form>
              </div>`;
            const form = $('form', root);
            const close = (v) => { root.innerHTML = ''; resolve(v); };
            $('[data-cancel]', root).onclick = () => close(null);
            $('.modal', root).addEventListener('mousedown', e => { if (e.target.classList.contains('modal')) close(null); });
            form.onsubmit = (e) => {
                e.preventDefault();
                const vals = {};
                fields.forEach(f => vals[f.name] = form.elements[f.name].value.trim());
                close(vals);
            };
            (form.querySelector('input,select,textarea') || form.querySelector('[type=submit]')).focus();
        });
    }

    function viewDoc(url, label) {
        const u = safeUrl(url);
        if (!u) return;
        const isPdf = /\.pdf(\?|$)/i.test(u);
        const root = $('#modalRoot');
        root.innerHTML = `<div class="viewer"><button class="close" aria-label="Close">×</button>${
            isPdf ? `<iframe src="${esc(u)}" title="${esc(label)}"></iframe>` : `<img src="${esc(u)}" alt="${esc(label)}">`}
            <a class="btn btn-sm" style="position:absolute;bottom:18px" href="${esc(u)}" target="_blank" rel="noopener">Open in new tab</a></div>`;
        const close = () => root.innerHTML = '';
        $('.close', root).onclick = close;
        $('.viewer', root).addEventListener('click', e => { if (e.target.classList.contains('viewer')) close(); });
    }

    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        if ($('#modalRoot').innerHTML) $('#modalRoot').innerHTML = '';
        else if ($('#drawerRoot').innerHTML) closeDrawer();
    });

    // ═════════════ Badges ═════════════
    function planBadge(m) {
        if (m.source === 'offline') return '<span class="badge b-gray">Offline</span>';
        const p = (m.plan_name || 'free').toLowerCase();
        if (p === 'free') return '<span class="badge b-gray">Free</span>';
        const expired = m.plan_expiry_date && new Date(m.plan_expiry_date) < new Date();
        return `<span class="badge ${expired ? 'b-red' : 'b-violet'}">${esc(titleCase(p))}${expired ? ' (expired)' : ''}</span>`;
    }
    function statusBadges(m) {
        if (m.source === 'offline') {
            if (m.profile_status === 'activated') return '<span class="badge b-blue"><i class="fas fa-user-check"></i> Login created</span>';
            return m.profile_status === 'hidden' ? '<span class="badge b-gray"><i class="fas fa-eye-slash"></i> Hidden</span>' : '<span class="badge b-green">Active</span>';
        }
        const b = [];
        if (m.is_blocked) b.push('<span class="badge b-red"><i class="fas fa-ban"></i> Blocked</span>');
        if (m.is_verified) b.push('<span class="badge b-green"><i class="fas fa-circle-check"></i> Verified</span>');
        else if (m.profile_status === 'kyc_rejected') b.push('<span class="badge b-red">KYC rejected</span>');
        else if (m.profile_status === 'not_submitted') b.push('<span class="badge b-gray">KYC not submitted</span>');
        else b.push('<span class="badge b-amber"><i class="fas fa-clock"></i> KYC pending</span>');
        if (m.visibility === 'hidden') b.push('<span class="badge b-gray"><i class="fas fa-eye-slash"></i> Hidden</span>');
        return `<div class="badges">${b.join('')}</div>`;
    }

    // ═════════════ Navigation ═════════════
    const titles = { dashboard: 'Dashboard', members: 'Members', kyc: 'KYC Verification', payments: 'Payments', series: 'Member ID Series', import: 'Import Members', credentials: 'Login Credentials', packages: 'Membership Packages', usage: 'Usage — paid members', share: 'Share Profiles', staff: 'Manage Staff', manualpay: 'Manual Payments', enquiries: 'Customer Enquiries' };
    let currentView = 'dashboard';

    let ROLE = 'owner';
    const OWNER_VIEWS = ['packages', 'series', 'staff'];
    function show(view) {
        if (ROLE !== 'owner' && OWNER_VIEWS.includes(view)) view = 'dashboard';
        currentView = view;
        $$('.content').forEach(s => s.hidden = s.id !== 'view-' + view);
        $$('.nav-item[data-view]').forEach(n => n.classList.toggle('active', n.dataset.view === view));
        $('#viewTitle').textContent = titles[view];
        $('#sidebar').classList.remove('open');
        if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
        ({ dashboard: loadDashboard, members: loadMembers, kyc: loadKyc, payments: loadPayments, series: loadSeries, import: loadImport, credentials: loadCredentials, packages: loadPackages, usage: loadUsage, share: loadShare, staff: loadStaff, manualpay: () => window.VMManualPay && window.VMManualPay.load(ROLE), enquiries: loadEnquiries })[view]();
    }

    $$('.nav-item[data-view]').forEach(n => n.addEventListener('click', () => show(n.dataset.view)));
    $('#menuToggle').onclick = () => $('#sidebar').classList.toggle('open');
    $('#refreshBtn').onclick = () => { window.__dashFresh = true; show(currentView); };
    document.addEventListener('click', (e) => {
        const g = e.target.closest('[data-goto]');
        if (!g) return;
        if (g.dataset.goto === 'members') {
            state.type = g.dataset.type || 'all';
            state.filter = g.dataset.filter || '';
            state.series = '';
            state.page = 1;
        }
        show(g.dataset.goto);
    });

    $('#logoutBtn').onclick = async () => {
        await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
        location.replace('/admin/login.html?logout=1');
    };
    $('#topLogoutBtn')?.addEventListener('click', () => $('#logoutBtn').click());

    // ═════════════ Manage staff (owner only) ═════════════
    let staffMax = 10, staffRows = [];
    async function loadStaff() {
        $('#stRows').innerHTML = '<tr><td colspan="7" class="loading">Loading…</td></tr>';
        try {
            const d = await api('/staff');
            staffRows = d.rows; staffMax = d.max;
            $('#stCount').innerHTML = `<b>${staffRows.length}</b> of ${staffMax} staff accounts`;
            $('#stAdd').disabled = staffRows.length >= staffMax;
            // Environment-based temporary Staff login: shown read-only (it is not a Supabase account)
            const t = d.temporary || {};
            const tempRow = t.enabled ? `<tr style="background:var(--amber-soft)">
                <td><div class="person"><div class="ph st-av">${esc((t.username || 'S')[0].toUpperCase())}</div><div><b>Temporary staff login</b><small>Staff · Hostinger setting</small></div></div></td>
                <td>Username: <b>${esc(t.username)}</b></td>
                <td>—</td>
                <td><span class="badge b-amber"><i class="fas fa-server"></i> Environment</span></td>
                <td><small style="color:var(--muted)">—</small></td>
                <td>—</td>
                <td><small style="color:var(--muted)">To change or disable it, edit or remove ADMIN_BOOTSTRAP_STAFF_USERNAME and ADMIN_BOOTSTRAP_STAFF_PASSWORD_HASH in Hostinger and redeploy.</small></td></tr>`
                : t.misconfigured ? `<tr><td colspan="7" class="empty"><i class="fas fa-triangle-exclamation" style="color:var(--amber)"></i> The temporary staff login in Hostinger is set up incorrectly and is switched off (check the username and password hash, and that they differ from the Owner's).</td></tr>` : '';
            $('#stRows').innerHTML = tempRow + (staffRows.length ? staffRows.map(s => `<tr>
                <td><div class="person"><div class="ph st-av">${esc((s.name || s.email)[0].toUpperCase())}</div><div><b>${esc(s.name || '—')}</b><small>Staff</small></div></div></td>
                <td>${esc(s.email)}</td>
                <td>${s.mobile ? `<a href="tel:${esc(s.mobile)}">${esc(s.mobile)}</a>` : '—'}</td>
                <td>${s.disabled ? '<span class="badge b-red"><i class="fas fa-ban"></i> Disabled</span>' : '<span class="badge b-green"><i class="fas fa-circle-check"></i> Active</span>'}</td>
                <td>${s.last_sign_in_at ? fmtDateTime(s.last_sign_in_at) : '<small style="color:var(--muted)">Never</small>'}</td>
                <td>${fmtDate(s.created_at)}</td>
                <td><div class="st-actions">
                  <button class="btn btn-sm" data-st="edit" data-id="${esc(s.id)}" title="Edit name / mobile"><i class="fas fa-pen"></i></button>
                  <button class="btn btn-sm" data-st="password" data-id="${esc(s.id)}"><i class="fas fa-key"></i> Password</button>
                  <button class="btn btn-sm" data-st="toggle" data-id="${esc(s.id)}">${s.disabled ? '<i class="fas fa-unlock"></i> Enable' : '<i class="fas fa-ban"></i> Disable'}</button>
                  <button class="btn btn-sm" data-st="remove" data-id="${esc(s.id)}" style="color:var(--red)"><i class="fas fa-trash"></i> Remove</button>
                </div></td></tr>`).join('')
                : '<tr><td colspan="7" class="empty"><i class="fas fa-user-plus" style="font-size:28px;color:var(--brand)"></i><br>No staff accounts yet. Click <b>Create staff account</b> to add one.</td></tr>');
        } catch (err) { $('#stRows').innerHTML = `<tr><td colspan="7" class="empty">${esc(err.message)}</td></tr>`; }
    }
    function staffForm(title, fields, submitText, onSubmit) {
        const { form, close } = openFormModal(`
          <h3>${title}</h3>
          <div class="modal-body">${fields}<p class="reason" id="stErr" hidden></p></div>
          <div class="modal-foot"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn btn-primary"><i class="fas fa-check"></i> ${submitText}</button></div>`, '');
        form.onsubmit = async (e) => {
            e.preventDefault();
            const err = $('#stErr', form), btn = $('[type=submit]', form);
            err.hidden = true; btn.disabled = true;
            try { await onSubmit(form.elements); close(); loadStaff(); }
            catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
        };
        const first = $('input', form); if (first) first.focus();
    }
    const pwField = (label) => `<div class="field"><label>${label}</label><div class="st-pw"><input name="password" type="password" minlength="8" autocomplete="new-password" required><button type="button" class="btn btn-sm" onclick="const i=this.previousElementSibling;i.type=i.type==='password'?'text':'password'"><i class="fas fa-eye"></i></button></div><small style="color:var(--muted)">At least 8 characters with letters and numbers</small></div>`;
    $('#stAdd').onclick = () => staffForm('<i class="fas fa-user-plus" style="color:var(--brand)"></i> Create staff account', `
        <div class="field"><label>Full name *</label><input name="name" maxlength="80" required></div>
        <div class="field"><label>Login email *</label><input name="email" type="email" required placeholder="staff@example.com"></div>
        <div class="field"><label>Mobile number</label><input name="mobile" type="tel" maxlength="14"></div>
        ${pwField('Password *')}
        <small style="color:var(--muted)">Share the email and password with the staff member. They log in at <b>${location.origin}/admin/login.html</b>.</small>`,
        'Create account', async (f) => {
            await api('/staff', { method: 'POST', body: { name: f.name.value, email: f.email.value, mobile: f.mobile.value, password: f.password.value } });
            toast('Staff account created');
        });
    $('#stRows').addEventListener('click', async (e) => {
        const b = e.target.closest('[data-st]'); if (!b) return;
        const s = staffRows.find(x => x.id === b.dataset.id); if (!s) return;
        const who = esc(s.name || s.email);
        if (b.dataset.st === 'edit') return staffForm(`Edit ${who}`, `
            <div class="field"><label>Full name *</label><input name="name" maxlength="80" value="${esc(s.name)}" required></div>
            <div class="field"><label>Mobile number</label><input name="mobile" type="tel" maxlength="14" value="${esc(s.mobile)}"></div>`,
            'Save', async (f) => { await api('/staff/' + s.id, { method: 'PUT', body: { name: f.name.value, mobile: f.mobile.value } }); toast('Saved'); });
        if (b.dataset.st === 'password') return staffForm(`Change password — ${who}`, pwField('New password *') + '<small style="color:var(--muted)">They will be logged out and must sign in with the new password.</small>',
            'Change password', async (f) => { await api('/staff/' + s.id + '/password', { method: 'PUT', body: { password: f.password.value } }); toast('Password changed'); });
        if (b.dataset.st === 'toggle') {
            if (!s.disabled && !(await modal({ title: `Disable ${who}?`, message: 'They will be logged out and cannot log in until you enable the account again.', confirmText: 'Disable', danger: true }))) return;
            try { await api('/staff/' + s.id, { method: 'PUT', body: { disabled: !s.disabled } }); toast(s.disabled ? 'Account enabled' : 'Account disabled'); loadStaff(); } catch (err) { toast(err.message, true); }
        }
        if (b.dataset.st === 'remove') {
            if (!(await modal({ title: `Remove ${who}?`, message: 'The staff login is deleted permanently. Their past actions stay in the admin log.', confirmText: 'Remove', danger: true }))) return;
            try { await api('/staff/' + s.id, { method: 'DELETE' }); toast('Staff account removed'); loadStaff(); } catch (err) { toast(err.message, true); }
        }
    });

    // ═════════════ Share profiles (WhatsApp cards + links) ═════════════
    const sh = { rows: [], loaded: false };
    async function loadShare() {
        if (sh.loaded) return renderShare();
        $('#shGrid').innerHTML = '<div class="loading">Loading…</div>';
        try {
            sh.rows = (await api('/share/profiles')).rows;
            sh.loaded = true;
            const castes = [...new Set(sh.rows.map(r => (r.caste || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
            $('#shCaste').innerHTML = '<option value="all">All communities</option>' + castes.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('') + '<option value="__none">Not given</option>';
            renderShare();
        } catch (err) { $('#shGrid').innerHTML = `<div class="empty">${esc(err.message)}</div>`; }
    }
    const shHasPhoto = (r) => !!r.photo && !r.hide_photo;
    function shFiltered() {
        const q = $('#shSearch').value.trim().toLowerCase(), g = $('#shGender').value, pl = $('#shPlan').value, ph = $('#shPhoto').value, c = $('#shCaste').value;
        const a1 = parseInt($('#shAgeFrom').value, 10), a2 = parseInt($('#shAgeTo').value, 10);
        return sh.rows.filter(r => {
            if (g !== 'all' && String(r.gender || '').toLowerCase() !== g) return false;
            if (pl === 'paid' ? r.plan === 'free' : (pl !== 'all' && r.plan !== pl)) return false;
            if (ph === 'with' && !shHasPhoto(r)) return false;
            if (ph === 'without' && shHasPhoto(r)) return false;
            if (c === '__none' ? !!r.caste : (c !== 'all' && (r.caste || '').trim() !== c)) return false;
            if (!isNaN(a1) && !(r.age >= a1)) return false;
            if (!isNaN(a2) && !(r.age <= a2)) return false;
            if (q && ![r.name, r.member_id, r.place, r.education].join(' ').toLowerCase().includes(q)) return false;
            return true;
        });
    }
    function renderShare() {
        const rows = shFiltered();
        $('#shCount').innerHTML = `Showing <b>${rows.length}</b> of ${sh.rows.length} profiles`;
        $('#shGrid').innerHTML = rows.length ? rows.map(r => `
            <div class="sh-tile">
              <div class="sh-pic">${shHasPhoto(r) ? `<img src="${esc(r.photo)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('i'),{className:'fas fa-user'}))">` : '<i class="fas fa-user"></i>'}
                <span class="sh-plan us-plan-${esc(r.plan)}">${esc(titleCase(r.plan))}</span>
                <div class="sh-ov"><b>${esc(r.name || '—')}</b><small>${[r.age ? r.age + ' yrs' : '', r.education, r.place].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</small></div></div>
              <div class="sh-meta"><span>${esc(r.member_id)}${r.caste ? ' · ' + esc(r.caste) : ''}</span>${r.hide_photo ? '<span class="badge b-amber" title="Member chose to hide their photo">Photo hidden</span>' : ''}</div>
              <button class="btn btn-primary sh-create" data-share="${esc(r.member_id)}"><i class="fas fa-wand-magic-sparkles"></i> Create</button>
            </div>`).join('') : '<div class="empty">No profiles match these filters.</div>';
    }
    ['#shGender', '#shPlan', '#shPhoto', '#shCaste'].forEach(s => $(s).addEventListener('change', renderShare));
    ['#shSearch', '#shAgeFrom', '#shAgeTo'].forEach(s => $(s).addEventListener('input', renderShare));
    $('#shReset').onclick = () => { ['#shGender', '#shPlan', '#shPhoto', '#shCaste'].forEach(s => $(s).value = 'all'); ['#shSearch', '#shAgeFrom', '#shAgeTo'].forEach(s => $(s).value = ''); renderShare(); };

    // ── Card drawing (1080 × 1350, works for WhatsApp status and chats) ──
    const loadImg = (src) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
    function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
    function fitText(ctx, text, maxW, size, weight) {
        let s = size; ctx.font = `${weight} ${s}px Poppins, sans-serif`;
        while (ctx.measureText(text).width > maxW && s > 28) { s -= 2; ctx.font = `${weight} ${s}px Poppins, sans-serif`; }
        return s;
    }
    async function drawShareCard(r, link) {
        const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
        const ctx = c.getContext('2d');
        try { await Promise.all(['800 80px Poppins', '600 40px Poppins', '900 40px "Font Awesome 6 Free"'].map(f => document.fonts.load(f))); } catch (_) {}
        // Background + photo (cover, focused near the face)
        const bg = ctx.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#db2777'); bg.addColorStop(1, '#7c3aed');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        let photo = null;
        if (shHasPhoto(r)) { try { photo = await loadImg('/api/admin/share/photo/' + encodeURIComponent(r.member_id) + '?t=' + Date.now()); } catch (_) {} }
        if (photo) {
            const s = Math.max(W / photo.width, H / photo.height), w = photo.width * s, h = photo.height * s;
            ctx.drawImage(photo, (W - w) / 2, Math.min(0, (H - h) * 0.2), w, h);
        } else {
            ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.font = '900 360px "Font Awesome 6 Free"'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('\uf007', W / 2, H * 0.36);
        }
        // Top: brand + member ID
        const top = ctx.createLinearGradient(0, 0, 0, 220); top.addColorStop(0, 'rgba(0,0,0,.55)'); top.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = top; ctx.fillRect(0, 0, W, 220);
        try { const logo = await loadImg('/images/vevaha-logo.png'); ctx.drawImage(logo, 48, 40, 84, 84); } catch (_) {}
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
        ctx.font = '800 44px Poppins, sans-serif'; ctx.fillText('Vevaha Marumanam', 148, 72);
        ctx.font = '500 26px Poppins, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillText('Find your perfect life partner', 150, 112);
        ctx.font = '700 30px Poppins, sans-serif';
        const idW = ctx.measureText(r.member_id).width + 48;
        ctx.fillStyle = 'rgba(0,0,0,.55)'; roundRect(ctx, W - idW - 48, 50, idW, 60, 30); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(r.member_id, W - idW / 2 - 48, 81);
        // Bottom: dark overlay with the details (the profile link is shared separately, not printed on the card)
        const ov = ctx.createLinearGradient(0, H * 0.55, 0, H); ov.addColorStop(0, 'rgba(0,0,0,0)'); ov.addColorStop(0.4, 'rgba(0,0,0,.72)'); ov.addColorStop(1, 'rgba(0,0,0,.94)');
        ctx.fillStyle = ov; ctx.fillRect(0, H * 0.55, W, H * 0.45);
        // Laid out from the bottom up: Degree | Place, then Age | Caste, then the name on top
        const pairs = [
            [['\uf19d', r.education || ''], ['\uf3c5', r.place || '']],
            [['\uf1fd', r.age ? r.age + ' years' : ''], ['\uf0c0', r.caste || '']]
        ].filter(p => p[0][1] || p[1][1]);
        const colW = (W - 120 - 40) / 2, colX = [60, 60 + colW + 40], ROW = 74;
        let y = H - 80;
        for (const pair of pairs) {
            pair.filter(([, text]) => text).forEach(([icon, text], i) => {
                const x = colX[pair[0][1] ? i : 0];
                ctx.textBaseline = 'middle';
                ctx.fillStyle = '#f9a8d4'; ctx.font = '900 34px "Font Awesome 6 Free"'; ctx.textAlign = 'center'; ctx.fillText(icon, x + 20, y);
                ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; fitText(ctx, text, colW - 60, 40, 600); ctx.fillText(text, x + 58, y);
            });
            y -= ROW;
        }
        const name = r.name || 'Member';
        ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        fitText(ctx, name, W - 120, 84, 800);
        ctx.fillText(name, 60, y + ROW / 2 - 14);
        ctx.textBaseline = 'middle';
        return c;
    }

    document.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-share]');
        if (!b) return;
        const r = sh.rows.find(x => x.member_id === b.dataset.share);
        if (!r) return;
        const link = `${location.origin}/p/${r.member_id}`;
        const root = $('#modalRoot');
        root.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><div class="modal-card wide sh-modal">
            <h3><i class="fas fa-share-nodes" style="color:var(--brand)"></i> Profile card — ${esc(r.name)}</h3>
            <div class="modal-body sh-body">
              <div class="sh-preview" id="shPreview"><div class="loading">Making the card…</div></div>
              <div class="sh-side">
                ${r.hide_photo ? '<div class="no-docs" style="margin:0 0 12px">This member chose to <b>hide their photo</b>, so the card uses a placeholder instead.</div>' : ''}
                ${r.hidden ? '<div class="no-docs" style="margin:0 0 12px">This profile is <b>hidden from search</b>. People can still open it from the link.</div>' : ''}
                <label class="sh-label">Profile link</label>
                <div class="sh-link"><input id="shLink" readonly value="${esc(link)}"><button class="btn" id="shCopy"><i class="fas fa-copy"></i> Copy</button></div>
                <button class="btn btn-wa sh-big" id="shWa"><i class="fab fa-whatsapp"></i> Share link on WhatsApp</button>
                <button class="btn btn-primary sh-big" id="shCreate"><i class="fas fa-download"></i> Download card (JPG)</button>
                <small class="sh-help" id="shSaved"><i class="fas fa-spinner fa-spin"></i> Preparing the link preview…</small>
                <small class="sh-help">Download the card and post it on WhatsApp; share the profile link separately.</small>
              </div>
            </div>
            <div class="modal-foot"><button class="btn" data-cancel>Close</button></div></div></div>`;
        const close = () => { root.innerHTML = ''; };
        $('[data-cancel]', root).onclick = close;
        $('.modal', root).addEventListener('mousedown', ev => { if (ev.target.classList.contains('modal')) close(); });
        let canvas, blob;
        try {
            canvas = await drawShareCard(r, link);
            canvas.className = 'sh-canvas';
            $('#shPreview').innerHTML = ''; $('#shPreview').appendChild(canvas);
        } catch (err) { $('#shPreview').innerHTML = `<div class="empty">${esc(err.message)}</div>`; return; }
        const fileName = `Vevaha-${r.member_id}.jpg`;
        const caption = () => `💍 ${r.name}${r.age ? ', ' + r.age : ''}${r.caste ? ' · ' + r.caste : ''}${r.education ? ' · ' + r.education : ''}${r.place ? ' · ' + r.place : ''}\nView the full profile on Vevaha Marumanam: ${$('#shLink').value}`;
        // Save the card straight away so the shared link shows it as the WhatsApp preview
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        blob = await (await fetch(dataUrl)).blob();
        api('/share/card/' + encodeURIComponent(r.member_id), { method: 'POST', body: { image: dataUrl } })
            .then(res => { if (res.link) $('#shLink').value = res.link; const s = $('#shSaved'); if (s) s.innerHTML = '<i class="fas fa-circle-check" style="color:var(--green)"></i> Link ready — WhatsApp will show this card as the preview'; })
            .catch(err => { const s = $('#shSaved'); if (s) s.innerHTML = '<i class="fas fa-triangle-exclamation" style="color:var(--amber)"></i> Card not saved for the preview: ' + esc(err.message) + ' — the link still works'; });
        $('#shCreate').onclick = () => {
            const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
            toast('Card downloaded');
        };
        $('#shCopy').onclick = async () => { try { await navigator.clipboard.writeText($('#shLink').value); toast('Link copied'); } catch (_) { $('#shLink').select(); document.execCommand('copy'); toast('Link copied'); } };
        $('#shWa').onclick = () => window.open('https://wa.me/?text=' + encodeURIComponent(caption()), '_blank', 'noopener');
    });

    // ═════════════ Usage (paid members) ═════════════
    const us = { rows: [], sort: 'priority', loaded: false };
    // Who to call: 3 = call now, 2 = renew (expired), 1 = follow up, 0 = fine
    function usPriority(r) {
        if (r.status === 'expired') return { level: 2, label: 'Renew', icon: 'fa-rotate', cls: 'b-violet', why: 'Plan has expired' };
        const low = r.contacts_allowed != null && (r.contacts_left <= 3 || r.contacts_pct >= 75);
        if (low) return { level: 3, label: 'Call now', icon: 'fa-phone-volume', cls: 'b-red', why: r.contacts_left === 0 ? 'All contact views used' : 'Only ' + r.contacts_left + ' contact views left' };
        if (r.status === 'expiring') return { level: 3, label: 'Call now', icon: 'fa-phone-volume', cls: 'b-red', why: 'Plan ends in ' + r.days_left + ' day(s)' };
        if (r.contacts_pct != null && r.contacts_pct >= 50) return { level: 1, label: 'Follow up', icon: 'fa-clock', cls: 'b-amber', why: 'Used ' + r.contacts_pct + '% of contact views' };
        return { level: 0, label: 'Fine', icon: 'fa-circle-check', cls: 'b-green', why: 'Enough balance left' };
    }
    async function loadUsage() {
        $('#usRows').innerHTML = '<tr><td colspan="8" class="loading">Loading…</td></tr>';
        try {
            const d = await api('/usage');
            us.rows = d.rows.map(r => ({ ...r, pr: usPriority(r) }));
            us.loaded = true;
            renderUsageCards(); renderUsage();
        } catch (err) { $('#usRows').innerHTML = `<tr><td colspan="8" class="empty">${esc(err.message)}</td></tr>`; $('#usCards').innerHTML = ''; }
    }
    function renderUsageCards() {
        const R = us.rows, active = R.filter(r => r.status !== 'expired');
        const card = (icon, tone, label, val, sub, act) => `<button class="us-card" style="--t:${tone}" data-us-preset="${act}"><i class="fas ${icon}"></i><div><span>${label}</span><b>${val}</b><small>${sub}</small></div></button>`;
        $('#usCards').innerHTML = [
            card('fa-crown', '#7c3aed', 'Paid members', active.length, 'Active paid plans', 'all'),
            card('fa-phone-volume', '#dc2626', 'Call now', R.filter(r => r.pr.level === 3).length, 'Low balance or ending soon', 'call'),
            card('fa-battery-quarter', '#d97706', 'Low balance', R.filter(r => r.status !== 'expired' && r.contacts_allowed != null && r.contacts_pct >= 75).length, '25% or less contact views left', 'low'),
            card('fa-hourglass-end', '#2563eb', 'Expiring in 7 days', R.filter(r => r.status === 'expiring').length, 'Remind them to renew', 'expiring'),
            card('fa-rotate', '#475569', 'Expired recently', R.filter(r => r.status === 'expired').length, 'Last 60 days — win back', 'expired')
        ].join('');
    }
    function usFiltered() {
        const q = $('#usSearch').value.trim().toLowerCase(), plan = $('#usPlan').value, st = $('#usStatus').value, bal = $('#usBalance').value;
        let rows = us.rows.filter(r => {
            if (plan !== 'all' && r.plan !== plan) return false;
            if (st !== 'all' && r.status !== st) return false;
            if (bal === 'low' && !(r.contacts_allowed != null && r.contacts_pct >= 75)) return false;
            if (bal === 'zero' && r.contacts_left !== 0) return false;
            if (bal === 'high' && !(r.contacts_allowed != null && r.contacts_pct < 50)) return false;
            if (bal === 'unlimited' && r.contacts_allowed != null) return false;
            if (bal === 'unused' && (r.contacts_used || r.msgs_total)) return false;
            if (q && ![r.name, r.member_id, r.mobile, r.city].join(' ').toLowerCase().includes(q)) return false;
            return true;
        });
        const big = 1e9, exp = (r) => r.expiry ? new Date(r.expiry).getTime() : big;
        const cmp = {
            priority: (a, b) => b.pr.level - a.pr.level || (a.contacts_left ?? big) - (b.contacts_left ?? big) || exp(a) - exp(b),
            pct: (a, b) => (b.contacts_pct ?? -1) - (a.contacts_pct ?? -1) || b.contacts_used - a.contacts_used,
            left: (a, b) => (a.contacts_left ?? big) - (b.contacts_left ?? big),
            used: (a, b) => b.contacts_used - a.contacts_used,
            msgs: (a, b) => b.msgs_period - a.msgs_period || b.msgs_total - a.msgs_total,
            expiry: (a, b) => exp(a) - exp(b),
            name: (a, b) => String(a.name || '').localeCompare(String(b.name || '')),
            plan: (a, b) => ['silver', 'gold', 'diamond', 'vip'].indexOf(b.plan) - ['silver', 'gold', 'diamond', 'vip'].indexOf(a.plan)
        }[us.sort] || (() => 0);
        return rows.sort(cmp);
    }
    function renderUsage() {
        if (!us.loaded) return;
        const rows = usFiltered();
        $('#usSort').value = [...$('#usSort').options].some(o => o.value === us.sort) ? us.sort : 'priority';
        $$('[data-us-sort]').forEach(th => th.classList.toggle('sorted', th.dataset.usSort === us.sort));
        $('#usCount').innerHTML = `Showing <b>${rows.length}</b> of ${us.rows.length} paid members`;
        $('#usRows').innerHTML = rows.length ? rows.map(r => {
            const tel = digits(r.mobile);
            const wa = waLinkFor(r.mobile, `Hello ${r.name}, this is Vevaha Marumanam. ` + (r.status === 'expired' ? `Your ${r.plan_label} plan has ended. Renew now to continue contacting matches: ${location.origin}/membership.html` : `You have ${r.contacts_left == null ? 'unlimited' : r.contacts_left} contact views left on your ${r.plan_label} plan. Upgrade or renew any time: ${location.origin}/membership.html`));
            const unl = r.contacts_allowed == null;
            const pct = unl ? 0 : r.contacts_pct;
            const barTone = pct >= 75 ? 'var(--red)' : pct >= 50 ? '#d97706' : 'var(--green)';
            const leftTone = unl ? 'var(--violet)' : r.contacts_left <= 3 || pct >= 75 ? 'var(--red)' : pct >= 50 ? '#d97706' : 'var(--green)';
            const daysTxt = r.days_left == null ? '' : r.days_left < 0 ? `Ended ${-r.days_left} day(s) ago` : r.days_left === 0 ? 'Ends today' : `${r.days_left} day(s) left`;
            return `<tr>
              <td>${personCell({ full_name: r.name, member_id: r.member_id, photo: r.photo })}${r.city ? `<small class="us-city"><i class="fas fa-location-dot"></i> ${esc(r.city)}</small>` : ''}</td>
              <td class="us-phone">${r.mobile ? `<a class="us-mobile" href="tel:${esc(tel)}" title="Call"><i class="fas fa-phone"></i> ${esc(r.mobile)}</a>
                  <div class="us-btns"><a class="btn btn-sm us-call" href="tel:${esc(tel)}"><i class="fas fa-phone"></i> Call</a>${wa ? `<a class="btn btn-sm btn-wa" href="${esc(wa)}" target="_blank" rel="noopener"><i class="fab fa-whatsapp"></i></a>` : ''}</div>` : '<small style="color:var(--muted)">No mobile</small>'}</td>
              <td><span class="us-plan us-plan-${esc(r.plan)}"><i class="fas fa-crown"></i> ${esc(r.plan_label)}</span><small class="us-sub">${r.price ? inr(r.price) : ''}${r.duration ? ' · ' + esc(r.duration) : ''}</small></td>
              <td><div class="us-used"><b>${r.contacts_used}</b> <span>of ${unl ? '∞' : r.contacts_allowed}</span></div>
                  ${unl ? '<small class="us-sub">Unlimited plan</small>' : `<div class="us-bar"><i style="width:${pct}%;background:${barTone}"></i></div><small class="us-sub">${pct}% used</small>`}</td>
              <td><div class="us-left" style="color:${leftTone}">${unl ? '∞' : r.contacts_left}</div><small class="us-sub">contact views left</small></td>
              <td><div class="us-msg"><b>${r.msgs_period}</b> <span>this plan</span></div>
                  <small class="us-sub">Today ${r.msgs_today}${r.msgs_per_day != null ? ' / ' + r.msgs_per_day : ''} · Total ${r.msgs_total}</small></td>
              <td><b class="us-date">${fmtDate(r.expiry)}</b><br><span class="badge ${r.status === 'expired' ? 'b-gray' : r.status === 'expiring' ? 'b-red' : 'b-green'}">${daysTxt || '—'}</span></td>
              <td><div class="us-act"><span class="badge us-pr ${r.pr.cls}"><i class="fas ${r.pr.icon}"></i> ${r.pr.label}</span><button class="btn btn-sm icon-btn" data-open="live:${esc(r.id)}" title="View profile"><i class="fas fa-eye"></i></button></div><small class="us-sub">${esc(r.pr.why)}</small></td>
            </tr>`;
        }).join('') : '<tr><td colspan="8" class="empty">No paid members match these filters.</td></tr>';
    }
    ['#usPlan', '#usStatus', '#usBalance'].forEach(s => $(s).addEventListener('change', renderUsage));
    $('#usSearch').addEventListener('input', renderUsage);
    $('#usSort').addEventListener('change', () => { us.sort = $('#usSort').value; renderUsage(); });
    document.addEventListener('click', (e) => {
        const th = e.target.closest('[data-us-sort]');
        if (th) { us.sort = th.dataset.usSort; renderUsage(); return; }
        const c = e.target.closest('[data-us-preset]');
        if (!c) return;
        const p = c.dataset.usPreset;
        $('#usSearch').value = ''; $('#usPlan').value = 'all';
        $('#usStatus').value = p === 'expiring' ? 'expiring' : p === 'expired' ? 'expired' : 'all';
        $('#usBalance').value = p === 'low' ? 'low' : 'all';
        us.sort = p === 'low' ? 'left' : p === 'expiring' ? 'expiry' : 'priority';
        renderUsage();
        if (p === 'call') { $('#usRows').querySelectorAll('tr').forEach(tr => { if (!tr.querySelector('.b-red.us-pr')) tr.remove(); }); $('#usCount').innerHTML = `Showing <b>${$('#usRows').children.length}</b> members to call now`; }
    });
    $('#usExport').onclick = () => {
        const rows = usFiltered();
        const head = ['Name', 'Member ID', 'Mobile', 'City', 'Plan', 'Price', 'Numbers viewed', 'Allowed', 'Balance', 'Messages this plan', 'Messages today', 'Messages total', 'Expiry', 'Status', 'Action'];
        const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
        const csv = [head, ...rows.map(r => [r.name, r.member_id, r.mobile, r.city, r.plan_label, r.price, r.contacts_used, r.contacts_allowed ?? 'Unlimited', r.contacts_left ?? 'Unlimited',
            r.msgs_period, r.msgs_today, r.msgs_total, r.expiry ? ymd(new Date(r.expiry)) : '', r.status, r.pr.label])].map(l => l.map(q).join(',')).join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }));
        a.download = `usage-${ymd(new Date())}.csv`; document.body.appendChild(a); a.click(); a.remove();
    };

    // ═════════════ Dashboard ═════════════
    async function loadDashboard() {
        if (ROLE === 'owner') loadInsights();
        try {
            const s = await api('/stats');
            updateKycBadge(s.pending_kyc);
            updateEnquiryBadge(s.new_enquiries);
            const card = (o) => `
              <button class="stat tone-${o.color}" data-goto="${o.goto}" ${o.type ? `data-type="${o.type}"` : ''} ${o.filter ? `data-filter="${o.filter}"` : ''}>
                <div class="stat-top"><div class="stat-label">${o.label}</div><div class="stat-icon ${o.color}"><i class="fas ${o.icon}"></i></div></div>
                <div class="stat-value">${o.value}</div><div class="stat-sub">${o.sub || '&nbsp;'}</div>
              </button>`;
            $('#stats').innerHTML = [
                { label: 'Total Live Members', value: s.total_live_members, sub: `${s.blocked_members} blocked`, icon: 'fa-users', color: 'c-pink', goto: 'members', type: 'live' },
                { label: 'Offline Members', value: s.offline_members, sub: `${s.offline_active} active · ${s.offline_hidden} hidden`, icon: 'fa-address-book', color: 'c-gray', goto: 'members', type: 'offline' },
                { label: 'Activated Members', value: s.activated_members, sub: 'Verified and not blocked', icon: 'fa-user-check', color: 'c-green', goto: 'members', type: 'live', filter: 'activated' },
                { label: 'Customer Enquiries', value: s.new_enquiries || 0, sub: (s.new_enquiries > 0 ? `${s.new_enquiries} new waiting` : 'No pending queries'), icon: 'fa-envelope-open-text', color: (s.new_enquiries > 0 ? 'c-amber' : 'c-blue'), goto: 'enquiries' },
                { label: 'Paid Subscribers', value: s.paid_subscribers, sub: 'Active paid plan', icon: 'fa-crown', color: 'c-violet', goto: 'members', type: 'live', filter: 'paid' },
                { label: 'Total Revenue', value: inr(s.total_revenue), sub: `${inr(s.revenue_this_month)} this month · ${s.paid_transactions} payments`, icon: 'fa-indian-rupee-sign', color: 'c-green', goto: 'payments' },
                { label: 'Pending KYC Verification', value: s.pending_kyc, sub: 'Waiting for review', icon: 'fa-id-card', color: 'c-amber', goto: 'kyc' },
                { label: "Today's New Registrations", value: s.today_registrations, sub: 'Since midnight (IST)', icon: 'fa-user-plus', color: 'c-blue', goto: 'members', type: 'live', filter: 'today' },
                { label: 'Blocked Members', value: s.blocked_members, sub: 'Cannot log in', icon: 'fa-ban', color: 'c-red', goto: 'members', type: 'live', filter: 'blocked' }
            ].filter(o => !(o.goto === 'payments' && s.total_revenue == null)).map(card).join('');
        } catch (err) {
            $('#stats').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
        }

        api('/members?type=live&filter=today&limit=100').then(d => {
            limitedList('todayList', d.rows, { title: "Today's new registrations", empty: 'No registrations yet today.', wrapStart: '<table><tbody>', wrapEnd: '</tbody></table>',
                search: m => [m.full_name, m.member_id, m.phone, m.email].join(' '), render: miniRow });
        }).catch(e => $('#todayList').innerHTML = `<div class="empty">${esc(e.message)}</div>`);

        api('/members?type=live&filter=pending_kyc&limit=100').then(d => {
            limitedList('kycPreview', d.rows, { title: 'Waiting for KYC review', empty: 'Nothing to review.', wrapStart: '<table><tbody>', wrapEnd: '</tbody></table>',
                search: m => [m.full_name, m.member_id, m.phone, m.email].join(' '), render: miniRow });
        }).catch(e => $('#kycPreview').innerHTML = `<div class="empty">${esc(e.message)}</div>`);
    }

    function miniRow(m) {
        return `<tr><td>${personCell(m)}</td><td>${statusBadges(m)}</td>
          <td style="text-align:right"><button class="btn btn-sm" data-open="${m.source}:${esc(m.id)}">View</button></td></tr>`;
    }

    function miniTable(rows) {
        return `<table><tbody>${rows.map(m => `
          <tr><td>${personCell(m)}</td><td>${statusBadges(m)}</td>
          <td style="text-align:right"><button class="btn btn-sm" data-open="${m.source}:${esc(m.id)}">View</button></td></tr>`).join('')}
        </tbody></table>`;
    }

    function updateKycBadge(n) {
        const b = $('#kycBadge');
        b.hidden = !n;
        b.textContent = n;
    }

    function updateEnquiryBadge(n) {
        const b = $('#enquiryBadge');
        if (!b) return;
        b.hidden = !n;
        b.textContent = n;
    }

    // ═════════════ Members list ═════════════
    const state = { type: 'all', filter: '', gender: '', plan: '', series: '', search: '', page: 1, limit: 20, rows: [] };
    const FILTERS = {
        all: [['', 'All members']],
        live: [['', 'All live members'], ['activated', 'Activated'], ['paid', 'Paid subscribers'], ['free', 'Free plan'], ['expired', 'Plan expired'],
               ['pending_kyc', 'KYC pending'], ['kyc_rejected', 'KYC rejected'], ['today', "Today's registrations"], ['blocked', 'Blocked'], ['hidden', 'Hidden profiles']],
        offline: [['', 'All offline members'], ['active', 'Active'], ['hidden', 'Hidden'], ['activated', 'Login created (moved to live)']]
    };

    function personCell(m) {
        const sub = [m.member_id, m.gender && titleCase(m.gender), m.age && (m.age + ' yrs')].filter(Boolean).map(esc).join(' · ');
        const chip = m.series ? `<span class="series-chip" title="Member ID series">${esc(m.series.label)}</span>` : '';
        return `<div class="person">${avatar(m.photo, m.full_name)}<div><b>${esc(m.full_name)}</b><small>${sub}</small>${chip}</div></div>`;
    }

    function syncToolbar() {
        $$('#typeSeg button').forEach(b => b.classList.toggle('active', b.dataset.type === state.type));
        $('#filterSel').innerHTML = FILTERS[state.type].map(([v, l]) => `<option value="${v}" ${v === state.filter ? 'selected' : ''}>${l}</option>`).join('');
        $('#filterSel').hidden = state.type === 'all';
        $('#genderSel').value = state.gender;
        $('#planSel').hidden = state.type !== 'live';
        $('#planSel').value = state.plan;
        fillSeriesFilter();
        $('#searchBox').value = state.search;
    }

    /** "18 members found" + the filters in use (each removable), shown above the table. */
    function renderResultBar(total) {
        const sel = (id) => { const el = $(id); return el && !el.hidden && el.value ? el.options[el.selectedIndex].text : ''; };
        const chips = [];
        if (state.type !== 'all') chips.push(['type', state.type === 'live' ? 'Live' : 'Offline']);
        if (state.filter) chips.push(['filter', sel('#filterSel') || state.filter]);
        if (state.gender) chips.push(['gender', sel('#genderSel')]);
        if (state.type === 'live' && state.plan) chips.push(['plan', sel('#planSel')]);
        if (state.series) chips.push(['series', sel('#seriesSel') || 'City / source']);
        if (state.search) chips.push(['search', `“${state.search}”`]);
        $('#memberResultBar').innerHTML =
            `<span class="result-count"><b>${Number(total).toLocaleString('en-IN')}</b> ${total === 1 ? 'member' : 'members'} found</span>` +
            chips.map(([k, l]) => `<span class="result-chip">${esc(l)} <button type="button" data-clear="${k}" aria-label="Remove filter">×</button></span>`).join('') +
            (chips.length > 1 ? '<button type="button" class="result-clear" data-clear="all">Clear all</button>' : '');
    }
    $('#memberResultBar').addEventListener('click', (e) => {
        const b = e.target.closest('[data-clear]');
        if (!b) return;
        const k = b.dataset.clear;
        if (k === 'all' || k === 'type') { Object.assign(state, { type: 'all', filter: '', plan: '' }); }
        if (k === 'all') Object.assign(state, { gender: '', series: '', search: '' });
        if (k === 'filter') state.filter = '';
        if (k === 'gender') state.gender = '';
        if (k === 'plan') state.plan = '';
        if (k === 'series') state.series = '';
        if (k === 'search') state.search = '';
        state.page = 1;
        loadMembers();
    });

    async function loadMembers() {
        syncToolbar();
        const tbody = $('#memberRows');
        tbody.innerHTML = '<tr><td colspan="7" class="loading">Loading…</td></tr>';
        try {
            const q = new URLSearchParams({ type: state.type, filter: state.filter, gender: state.gender, plan: state.type === 'live' ? state.plan : '', series: state.series, search: state.search, page: state.page, limit: state.limit });
            const d = await api('/members?' + q);
            state.rows = d.rows;
            tbody.innerHTML = d.rows.length ? d.rows.map(rowHtml).join('') : '<tr><td colspan="7" class="empty">No members match these filters.</td></tr>';
            const start = d.total ? (d.page - 1) * d.limit + 1 : 0;
            $('#pagerInfo').textContent = `Showing ${start}–${Math.min(d.page * d.limit, d.total)} of ${d.total}`;
            renderResultBar(d.total);
            $('#prevPage').disabled = d.page <= 1;
            $('#nextPage').disabled = d.page >= d.pages;
        } catch (err) {
            tbody.innerHTML = `<tr><td colspan="7" class="empty">${esc(err.message)}</td></tr>`;
        }
    }

    function rowHtml(m) {
        const contact = [m.phone && `<div><i class="fas fa-phone" style="color:#9ca3af;width:14px"></i> ${esc(m.phone)}</div>`,
                         m.email && `<div style="color:var(--muted);font-size:12px">${esc(m.email)}</div>`,
                         m.source === 'offline' && m.city && `<div style="color:var(--muted);font-size:12px">${esc(String(m.city).slice(0, 40))}</div>`,
                         m.source === 'live' && m.city && `<div style="color:var(--muted);font-size:12px">${esc(m.city)}</div>`].filter(Boolean).join('');
        return `<tr>
            <td>${personCell(m)}</td>
            <td>${m.source === 'live' ? '<span class="badge b-pink">Live</span>' : '<span class="badge b-gray">Offline</span>'}</td>
            <td>${contact || '—'}</td>
            <td>${planBadge(m)}</td>
            <td>${statusBadges(m)}</td>
            <td style="white-space:nowrap">${fmtDate(m.created_at)}</td>
            <td><div class="actions">
                <button class="btn btn-sm" data-open="${m.source}:${esc(m.id)}">View</button>
                <button class="btn btn-sm icon-btn" data-menu="${m.source}:${esc(m.id)}" aria-label="More actions"><i class="fas fa-ellipsis-vertical"></i></button>
            </div></td></tr>`;
    }

    $('#typeSeg').addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        state.type = b.dataset.type; state.filter = ''; state.page = 1; loadMembers();
    });
    $('#filterSel').onchange = (e) => { state.filter = e.target.value; state.page = 1; loadMembers(); };
    $('#genderSel').onchange = (e) => { state.gender = e.target.value; state.page = 1; loadMembers(); };
    $('#seriesSel').onchange = (e) => { state.series = e.target.value; state.page = 1; loadMembers(); };
    $('#planSel').onchange = (e) => { state.plan = e.target.value; state.page = 1; loadMembers(); };
    $('#addMemberBtn').onclick = async () => {
        let source = state.type === 'offline' ? 'offline' : state.type === 'live' ? 'live' : null;
        if (!source) {
            const v = await modal({
                title: 'Add member', message: 'What kind of member are you adding?',
                fields: [{ name: 'source', label: 'Member type', type: 'select', value: 'live', options: [
                    { value: 'live', label: 'Live member (gets a login for the website)' },
                    { value: 'offline', label: 'Offline member (managed by admin, no login)' }] }],
                confirmText: 'Continue'
            });
            if (!v) return;
            source = v.source;
        }
        openForm(source, null);
    };
    let searchTimer;
    $('#searchBox').addEventListener('input', e => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => { state.search = e.target.value.trim(); state.page = 1; loadMembers(); }, 350);
    });
    $('#prevPage').onclick = () => { state.page--; loadMembers(); };
    $('#nextPage').onclick = () => { state.page++; loadMembers(); };

    // ═════════════ Quick actions ═════════════
    function actionItems(m) {
        const tel = digits(m.phone);
        const wa = tel.length === 10 ? '91' + tel : tel;
        const comms = [
            tel && `<a href="tel:${esc(tel)}"><i class="fas fa-phone"></i> Call</a>`,
            wa && `<a href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener"><i class="fab fa-whatsapp"></i> WhatsApp</a>`,
            m.email && `<a href="mailto:${esc(m.email)}"><i class="fas fa-envelope"></i> Email</a>`
        ].filter(Boolean).join('');

        if (m.source === 'offline') {
            return `
              <button data-act="view"><i class="fas fa-eye"></i> View full profile</button>
              <button data-act="edit"><i class="fas fa-pen"></i> Edit member</button>
              ${m.profile_status !== 'activated' ? '<button data-act="create_login"><i class="fas fa-user-check"></i> Create login account</button>' : ''}
              ${m.profile_status === 'hidden'
                ? '<button data-act="activate"><i class="fas fa-eye"></i> Make active (show on site)</button>'
                : '<button data-act="hide"><i class="fas fa-eye-slash"></i> Hide from site</button>'}
              ${comms ? '<hr>' + comms : ''}
              <hr><button data-act="delete" class="danger"><i class="fas fa-trash"></i> Delete member</button>`;
        }
        return `
          <button data-act="view"><i class="fas fa-eye"></i> View full profile</button>
          <button data-act="edit"><i class="fas fa-pen"></i> Edit member</button>
          <button data-act="set_kyc"><i class="fas fa-id-card"></i> Set KYC status</button>
          ${m.is_verified ? '<button data-act="unverify"><i class="fas fa-circle-xmark"></i> Remove verification</button>'
                          : '<button data-act="verify"><i class="fas fa-circle-check"></i> Mark as verified</button>'}
          <button data-act="set_plan"><i class="fas fa-crown"></i> Upgrade / extend plan</button>
          <button data-act="record_payment"><i class="fas fa-indian-rupee-sign"></i> Record manual payment</button>
          ${m.visibility === 'hidden' ? '<button data-act="show"><i class="fas fa-eye"></i> Show profile in search</button>'
                                      : '<button data-act="hide"><i class="fas fa-eye-slash"></i> Hide profile from search</button>'}
          ${m.is_blocked ? '<button data-act="unblock"><i class="fas fa-unlock"></i> Unblock account</button>'
                         : '<button data-act="block" class="danger"><i class="fas fa-ban"></i> Block account</button>'}
          ${comms ? '<hr>' + comms : ''}
          <hr><button data-act="delete" class="danger"><i class="fas fa-trash"></i> Delete member</button>`;
    }

    function findRow(key) {
        const [source, id] = key.split(':');
        return state.rows.find(r => r.source === source && String(r.id) === id) ||
               (drawerMember && drawerMember.source === source && String(drawerMember.id) === id ? drawerMember : null) ||
               { source, id };
    }

    function closeMenus() { $$('.dropdown').forEach(d => d.remove()); }
    // The menu is fixed on screen, so close it when the page moves underneath it
    window.addEventListener('scroll', (e) => { if (!(e.target.closest && e.target.closest('.dropdown'))) closeMenus(); }, true);
    window.addEventListener('resize', closeMenus);
    document.addEventListener('click', (e) => {
        const menuBtn = e.target.closest('[data-menu]');
        const open = e.target.closest('[data-open]');
        const act = e.target.closest('.dropdown [data-act]');

        if (act) {
            const key = act.closest('.dropdown').dataset.key;
            closeMenus();
            runAction(findRow(key), act.dataset.act);
            return;
        }
        if (menuBtn) {
            const already = $$('.dropdown').some(d => d.dataset.key === menuBtn.dataset.menu);
            closeMenus();
            if (already) return;
            const m = findRow(menuBtn.dataset.menu);
            const dd = document.createElement('div');
            dd.className = 'dropdown';
            dd.dataset.key = menuBtn.dataset.menu;
            dd.innerHTML = actionItems(m);
            // Placed on the page itself so the table and header can't cut it off
            dd.style.cssText = 'position:fixed;right:auto;bottom:auto;z-index:35;overflow-y:auto;visibility:hidden';
            document.body.appendChild(dd);
            const GAP = 6, EDGE = 8;
            const btn = menuBtn.getBoundingClientRect();
            const headerBottom = Math.max(EDGE, ($('.topbar') || { getBoundingClientRect: () => ({ bottom: 0 }) }).getBoundingClientRect().bottom + GAP);
            const below = window.innerHeight - btn.bottom - GAP - EDGE;
            const above = btn.top - GAP - headerBottom;
            const h = dd.scrollHeight + 2, w = dd.offsetWidth;
            // Below if it fits, otherwise above, otherwise the larger side with its own scrollbar
            const openDown = h <= below || (h > above && below >= above);
            const room = Math.max(120, openDown ? below : above);
            const shown = Math.min(h, room);
            dd.style.maxHeight = room + 'px';
            dd.style.top = (openDown ? btn.bottom + GAP : Math.max(headerBottom, btn.top - GAP - shown)) + 'px';
            dd.style.left = Math.max(EDGE, Math.min(btn.right - w, window.innerWidth - w - EDGE)) + 'px';
            dd.style.visibility = '';
            return;
        }
        if (!e.target.closest('.dropdown')) closeMenus();
        if (open) {
            const [source, id] = open.dataset.open.split(':');
            openMember(source, id);
        }
    });

    async function runAction(m, action) {
        if (action === 'view') return openMember(m.source, m.id);
        if (action === 'edit') return openForm(m.source, m.id);
        const pickPreset = () => ({ id: m.id, full_name: m.full_name, member_id: m.member_id, mobile_number: m.phone, plan_name: m.plan_name, plan_expiry_date: m.plan_expiry_date, profile_picture_url: m.photo });
        if (action === 'set_plan') return openMembershipModal(pickPreset());
        if (action === 'record_payment') return openManualPayment(pickPreset());
        if (action === 'create_login') { closeDrawer(); return offlinePreview([m.id]); }
        const name = esc(m.full_name || m.member_id || 'this member');
        let body = { action };

        const confirms = {
            block: ['Block account?', `<b>${name}</b> will be signed out and won't be able to log in until unblocked.`, 'Block', true],
            unblock: ['Unblock account?', `<b>${name}</b> will be able to log in again.`, 'Unblock'],
            verify: ['Mark as verified?', `<b>${name}</b> will show the KYC Verified badge.`, 'Verify'],
            unverify: ['Remove verification?', `<b>${name}</b> will go back to KYC pending.`, 'Remove', true],
            hide: ['Hide profile?', `<b>${name}</b> will no longer appear to other members.`, 'Hide'],
            show: ['Show profile?', `<b>${name}</b> will be visible to other members again.`, 'Show'],
            activate: ['Make active?', `<b>${name}</b> will be shown on the website.`, 'Activate']
        };

        if (confirms[action]) {
            const [t, msg, btn, danger] = confirms[action];
            if (!(await modal({ title: t, message: msg, confirmText: btn, danger }))) return;
        } else if (action === 'set_kyc') {
            const v = await modal({
                title: 'Set KYC status', message: `KYC verification status for <b>${name}</b>.`,
                fields: [
                    { name: 'status', label: 'Status', type: 'select', value: m.is_verified ? 'verified' : (m.profile_status === 'kyc_rejected' ? 'kyc_rejected' : 'pending_verification'),
                      options: [{ value: 'pending_verification', label: 'Pending review' }, { value: 'verified', label: 'Verified' }, { value: 'kyc_rejected', label: 'Rejected' }] },
                    { name: 'reason', label: 'Note / reason (optional, kept in the admin log)', type: 'textarea' }
                ],
                confirmText: 'Save'
            });
            if (!v) return;
            body.status = v.status; body.reason = v.reason;
        } else if (action === 'set_plan') {
            const v = await modal({
                title: 'Change membership plan',
                message: `Set the plan for <b>${name}</b>. This does not create a payment record.`,
                fields: [
                    { name: 'plan', label: 'Plan', type: 'select', value: (m.plan_name || 'free').toLowerCase(), options: ['free', 'silver', 'gold', 'diamond', 'vip'].map(p => ({ value: p, label: titleCase(p) })) },
                    { name: 'months', label: 'Duration (months, from today)', type: 'number', value: '6', min: 1, max: 60 },
                    { name: 'expiry', label: 'Or pick an exact expiry date (overrides months)', type: 'date', value: '' }
                ],
                confirmText: 'Save plan'
            });
            if (!v) return;
            body.plan = v.plan; body.months = v.months; if (v.expiry) body.expiry = v.expiry;
        } else if (action === 'delete') {
            const v = await modal({
                title: 'Delete member permanently?',
                message: `This removes <b>${name}</b> and their messages, interests and views. It cannot be undone.<br><br>Type <b>${esc(m.member_id)}</b> to confirm.`,
                fields: [{ name: 'confirm', label: 'Member ID', placeholder: m.member_id, required: true }],
                confirmText: 'Delete', danger: true
            });
            if (!v) return;
            if (v.confirm !== m.member_id) return toast('Member ID did not match. Nothing was deleted.', true);
            body.confirm = v.confirm;
        }

        try {
            await api(`/members/${m.source}/${encodeURIComponent(m.id)}/action`, { method: 'POST', body });
            toast('Done');
            if (action === 'delete') closeDrawer();
            else if (drawerMember && String(drawerMember.id) === String(m.id)) openMember(m.source, m.id);
            show(currentView);
        } catch (err) {
            toast(err.message, true);
        }
    }

    // ═════════════ Member detail drawer ═════════════
    let drawerMember = null;

    function closeDrawer() { $('#drawerRoot').innerHTML = ''; drawerMember = null; }

    const LIVE_GROUPS = [
        ['Basic details', 'fa-user', ['member_id', 'full_name', 'registering_on_behalf_of', 'gender', 'date_of_birth', 'time_of_birth', 'place_of_birth', 'mobile_number', 'email_address']],
        ['Physical', 'fa-person', ['height', 'height_custom', 'weight', 'body_type', 'skin_colour', 'disability', 'disability_other']],
        ['Marital', 'fa-ring', ['marital_status', 'number_of_children', 'children_living_status', 'children_gender', 'divorce_case_number']],
        ['Lifestyle', 'fa-mug-hot', ['spoken_language', 'mother_tongue', 'eating_habits', 'smoking_habits', 'drinking_habits']],
        ['Education & career', 'fa-briefcase', ['education', 'studied_at', 'employment_status', 'annual_income', 'job_roles', 'job_roles_other', 'works_at']],
        ['Address', 'fa-location-dot', ['house_building', 'locality', 'city', 'state', 'pin_code', 'native_place']],
        ['Family', 'fa-people-roof', ['father_name', 'father_status', 'father_occupation', 'mother_name', 'mother_status', 'mother_occupation', 'number_of_brothers', 'brothers_age_relation', 'brothers_marital_status', 'brothers_occupation_notes', 'number_of_sisters', 'sisters_age_relation', 'sisters_marital_status', 'sisters_occupation_notes', 'family_type', 'family_values', 'family_status', 'family_lifestyle', 'family_income']],
        ['Religion & horoscope', 'fa-om', ['religion', 'caste', 'caste_other', 'subcaste', 'gotra', 'rasi', 'star', 'lagnam', 'dosham']],
        ['Partner preferences', 'fa-heart', ['preferred_age_from', 'preferred_age_to', 'preferred_height_from', 'preferred_height_to', 'preferred_marital_status', 'preferred_location', 'preferred_body_type', 'preferred_skin_colour', 'preferred_diet', 'preferred_smoking', 'preferred_drinking', 'preferred_fitness', 'preferred_qualities', 'preferred_match_horoscope', 'preferred_star_match', 'preferred_education', 'preferred_profession', 'preferred_employment_status', 'preferred_income', 'preferred_mother_tongue', 'preferred_caste', 'preferred_rasi', 'preferred_family_type', 'preferred_family_values', 'preferred_horoscope_matching']],
        ['Account & membership', 'fa-gear', ['plan_name', 'plan_expiry_date', 'membership_status', 'membership_updated_at', 'last_payment_date', 'profile_status', 'is_verified', 'is_blocked', 'profile_visibility', 'hide_photo', 'hide_horoscope', 'is_managed', 'is_manually_online', 'last_seen', 'created_at', 'updated_at']]
    ];
    const OFFLINE_GROUPS = [
        ['Basic details', 'fa-user', ['member_id', 'full_name', 'gender', 'dob', 'birth_time', 'birth_place', 'age', 'height']],
        ['Career', 'fa-briefcase', ['education', 'job', 'monthly_income']],
        ['Family', 'fa-people-roof', ['father', 'mother', 'siblings', 'property_details']],
        ['Religion & horoscope', 'fa-om', ['caste', 'gotra', 'rasi', 'star']],
        ['Contact', 'fa-phone', ['address', 'phone', 'whatsapp']],
        ['Other', 'fa-note-sticky', ['expectations', 'others', 'add_ref', 'status', 'added_on', 'created_at']]
    ];
    const HIDDEN_KEYS = new Set(['id', 'profile_photo_path', 'profile_picture_url', 'documents_paths', 'aadhaar_path', 'voter_id_path', 'driving_license_path', 'pan_card_path', 'divorce_decree_path', 'court_order_path', 'death_certificate_path', 'horoscope_path', 'horoscope_file_path', 'jathagam_url', 'aadhaar_number', 'voter_id_number', 'driving_license_number', 'pan_number', 'passport_number', 'passport_path']);

    function fmtVal(k, v) {
        if (v === true) return 'Yes';
        if (v === false) return 'No';
        if (/(_at|_date|last_seen)$/.test(k) && v) return fmtDateTime(v);
        return String(v);
    }

    function groupsHtml(p, groups) {
        const used = new Set();
        let html = groups.map(([title, icon, keys]) => {
            const items = keys.filter(k => { used.add(k); return p[k] !== null && p[k] !== undefined && p[k] !== ''; });
            if (!items.length) return '';
            return `<div class="section"><h4><i class="fas ${icon}"></i>${esc(title)}</h4><dl class="kv">${
                items.map(k => `<div><dt>${esc(titleCase(k))}</dt><dd>${esc(fmtVal(k, p[k]))}</dd></div>`).join('')}</dl></div>`;
        }).join('');
        const rest = Object.keys(p).filter(k => !used.has(k) && !HIDDEN_KEYS.has(k) && p[k] !== null && p[k] !== '' && typeof p[k] !== 'object');
        if (rest.length) {
            html += `<div class="section"><h4><i class="fas fa-ellipsis"></i>Other fields</h4><dl class="kv">${
                rest.map(k => `<div><dt>${esc(titleCase(k))}</dt><dd>${esc(fmtVal(k, p[k]))}</dd></div>`).join('')}</dl></div>`;
        }
        return html;
    }

    function docsHtml(docs) {
        if (!docs || !docs.length) return '<div class="no-docs"><i class="fas fa-triangle-exclamation"></i> No proofs uploaded.</div>';
        return `<div class="docs">${docs.map(d => {
            const u = safeUrl(d.url);
            const isImg = u && /\.(png|jpe?g|webp|gif|jfif|bmp)(\?|$)/i.test(u);
            const isPdf = u && /\.pdf(\?|$)/i.test(u);
            const thumb = !u ? '<i class="fas fa-hashtag"></i>' : isImg ? `<img src="${esc(u)}" alt="${esc(d.label)}" loading="lazy">` : `<i class="fas ${isPdf ? 'fa-file-pdf' : 'fa-file'}"></i>`;
            return `<div class="doc">
                <div class="doc-thumb" ${u ? `data-doc="${esc(u)}" data-label="${esc(d.label)}"` : 'style="cursor:default"'}>${thumb}</div>
                <div class="doc-info"><b>${esc(d.label)}</b>${d.number ? `<small>No: ${esc(d.number)}</small>` : ''}${!u && d.path ? '<small style="color:var(--red)">File not found</small>' : ''}</div>
            </div>`;
        }).join('')}</div>`;
    }
    document.addEventListener('click', e => {
        const t = e.target.closest('[data-doc]');
        if (t) viewDoc(t.dataset.doc, t.dataset.label);
    });

    async function openMember(source, id) {
        const root = $('#drawerRoot');
        root.innerHTML = `<div class="overlay"></div><aside class="drawer"><div class="loading">Loading profile…</div></aside>`;
        $('.overlay', root).onclick = closeDrawer;
        try {
            const d = await api(`/members/${source}/${encodeURIComponent(id)}`);
            const p = d.profile;
            const m = source === 'live'
                ? { source, id: p.id, member_id: p.member_id, full_name: p.full_name, phone: p.mobile_number, email: p.email_address, plan_name: p.plan_name, plan_expiry_date: p.plan_expiry_date, is_verified: p.is_verified, is_blocked: p.is_blocked, visibility: p.profile_visibility, profile_status: p.profile_status, photo: p.profile_picture_url }
                : { source, id: p.id, member_id: p.member_id, full_name: p.full_name, phone: p.phone || p.whatsapp, plan_name: 'offline', profile_status: p.status, photo: p.profile_picture_url };
            drawerMember = m;

            let meta = source === 'live'
                ? [p.member_id, p.gender && titleCase(p.gender), d.age && d.age + ' yrs', p.city].filter(Boolean).map(esc).join(' · ')
                : [p.member_id, p.gender && titleCase(p.gender), p.age && p.age + ' yrs'].filter(Boolean).map(esc).join(' · ');

            if (d.series) meta += ` · <span class="series-chip">${esc(d.series.prefix)} · ${esc(d.series.label)}</span>`;
            let extra = '';
            if (source === 'live') {
                const a = d.activity;
                extra += `<div class="section"><h4><i class="fas fa-chart-simple"></i>Activity</h4><dl class="kv">
                    <div><dt>Interests sent</dt><dd>${a.interests_sent}</dd></div>
                    <div><dt>Interests received</dt><dd>${a.interests_received}</dd></div>
                    <div><dt>Profile views</dt><dd>${a.profile_views}</dd></div>
                    <div><dt>Last sign-in</dt><dd>${esc(fmtDateTime(d.account && d.account.last_sign_in_at))}</dd></div>
                    <div><dt>Login email</dt><dd>${esc(d.account ? d.account.email : '—')}</dd></div>
                    <div><dt>Email confirmed</dt><dd>${d.account ? (d.account.email_confirmed ? 'Yes' : 'No') : '—'}</dd></div>
                </dl></div>`;
                const kr = d.kyc_review || {};
                const kycLine = `<div class="panel-body" style="border-bottom:1px solid var(--line);font-size:13px">${kycBadge(p.is_verified ? 'verified' : p.profile_status === 'kyc_rejected' ? 'rejected' : p.profile_status === 'not_submitted' ? 'not_submitted' : 'pending')}` +
                    (p.profile_status === 'kyc_rejected' && kr.reason ? ` <span class="reason">Reason: ${esc(kr.reason)}</span>` : '') +
                    (kr.decided_by ? ` <small style="color:var(--muted)">— ${esc(kr.decided_by)}, ${fmtDateTime(kr.decided_at)}</small>` : '') + `</div>`;
                extra += `<div class="section"><h4><i class="fas fa-id-card"></i>KYC & uploaded proofs</h4>${kycLine}${docsHtml(d.documents)}</div>`;
                if (d.payments.length) {
                    extra += `<div class="section"><h4><i class="fas fa-indian-rupee-sign"></i>Payments</h4><div class="table-wrap"><table>
                        <thead><tr><th>Date</th><th>Plan</th><th>Amount</th><th>Method</th><th>Status</th></tr></thead><tbody>${
                        d.payments.map(x => `<tr><td>${fmtDateTime(x.created_at)}</td><td>${esc(titleCase(x.plan_name))}</td><td>${inr(x.amount)}</td><td>${esc(x.method || '—')}</td><td>${payBadge(x.status)}</td></tr>`).join('')
                    }</tbody></table></div></div>`;
                }
            } else {
                const docs = safeUrl(p.jathagam_url) ? [{ label: 'Jathagam', url: p.jathagam_url }] : [];
                extra += `<div class="section"><h4><i class="fas fa-file-lines"></i>Jathagam</h4>${docs.length ? docsHtml(docs) : '<div class="no-docs">No jathagam uploaded.</div>'}</div>`;
                extra += `<div class="section"><h4><i class="fas fa-chart-simple"></i>Activity</h4><dl class="kv"><div><dt>Interests received</dt><dd>${d.activity.interests_received}</dd></div></dl></div>`;
            }

            const tel = digits(m.phone), wa = tel.length === 10 ? '91' + tel : tel;
            const quick = `<button class="btn btn-sm btn-primary" data-qa="edit"><i class="fas fa-pen"></i> Edit</button>` + (source === 'live' ? '<button class="btn btn-sm" data-qa="set_kyc"><i class="fas fa-id-card"></i> KYC status</button>' : (p.status !== 'activated' ? '<button class="btn btn-sm btn-success" data-qa="create_login"><i class="fas fa-user-check"></i> Create login account</button>' : '')) + (source === 'live' ? `
                ${p.is_verified ? '<button class="btn btn-sm" data-qa="unverify"><i class="fas fa-circle-xmark"></i> Remove verification</button>'
                                : '<button class="btn btn-sm btn-success" data-qa="verify"><i class="fas fa-circle-check"></i> Verify</button>'}
                <button class="btn btn-sm" data-qa="set_plan"><i class="fas fa-crown"></i> Upgrade / extend</button>
                <button class="btn btn-sm" data-qa="record_payment"><i class="fas fa-indian-rupee-sign"></i> Record payment</button>
                ${p.profile_visibility === 'hidden' ? '<button class="btn btn-sm" data-qa="show"><i class="fas fa-eye"></i> Show</button>'
                                                    : '<button class="btn btn-sm" data-qa="hide"><i class="fas fa-eye-slash"></i> Hide</button>'}
                ${p.is_blocked ? '<button class="btn btn-sm" data-qa="unblock"><i class="fas fa-unlock"></i> Unblock</button>'
                               : '<button class="btn btn-sm" data-qa="block" style="color:var(--red)"><i class="fas fa-ban"></i> Block</button>'}`
              : `${p.status === 'hidden' ? '<button class="btn btn-sm btn-success" data-qa="activate"><i class="fas fa-eye"></i> Make active</button>'
                                         : '<button class="btn btn-sm" data-qa="hide"><i class="fas fa-eye-slash"></i> Hide</button>'}`);
            const comms = `${tel ? `<a class="btn btn-sm" href="tel:${esc(tel)}"><i class="fas fa-phone"></i> Call</a>` : ''}
                ${wa ? `<a class="btn btn-sm" href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener"><i class="fab fa-whatsapp"></i> WhatsApp</a>` : ''}
                ${m.email ? `<a class="btn btn-sm" href="mailto:${esc(m.email)}"><i class="fas fa-envelope"></i> Email</a>` : ''}`;

            $('.drawer', root).innerHTML = `
              <div class="drawer-head">
                ${avatar(p.profile_picture_url, p.full_name)}
                <div style="flex:1;min-width:0"><h3>${esc(p.full_name)}</h3><div class="meta">${meta}</div>
                  <div class="badges" style="margin-top:6px">${source === 'live' ? '<span class="badge b-pink">Live</span>' : '<span class="badge b-gray">Offline</span>'} ${planBadge(m)} ${statusBadges(m)}</div></div>
                <button class="btn btn-ghost icon-btn" data-close aria-label="Close"><i class="fas fa-xmark"></i></button>
              </div>
              <div class="quick">${quick}${comms}<span style="flex:1"></span><button class="btn btn-sm" data-qa="delete" style="color:var(--red)"><i class="fas fa-trash"></i> Delete</button></div>
              <div class="drawer-body">${extra}${groupsHtml(p, source === 'live' ? LIVE_GROUPS : OFFLINE_GROUPS)}</div>`;

            $('[data-close]', root).onclick = closeDrawer;
            $$('[data-qa]', root).forEach(b => b.onclick = () => runAction(m, b.dataset.qa));
        } catch (err) {
            $('.drawer', root).innerHTML = `<div class="drawer-head"><h3 style="flex:1">Error</h3><button class="btn btn-ghost icon-btn" data-close><i class="fas fa-xmark"></i></button></div><div class="empty">${esc(err.message)}</div>`;
            $('[data-close]', root).onclick = closeDrawer;
        }
    }

    // ═════════════ Add / Edit member form ═════════════
    const opts = (...v) => v.map(x => Array.isArray(x) ? { value: x[0], label: x[1] } : { value: x, label: x });
    const YESNO = opts(['false', 'No'], ['true', 'Yes']);
    const AO = window.ADMIN_OPTIONS || {};
    /** Dropdown options from admin/form-options.js (same values registration saves). */
    const O = (key) => [{ value: '', label: '' }, ...(AO[key] || []).map(([value, label]) => ({ value, label }))];
    // Shown only when the member is not "Never Married"
    const MARRIED_BEFORE = { field: 'marital_status', notIn: ['', 'never-married', 'Never Married'] };
    // Same fields, labels, order and dropdown values as the website registration form (register.html)
    const HAS_CHILDREN = [MARRIED_BEFORE, { field: 'number_of_children', notIn: ['', '0'] }];
    const LIVE_FORM = [
        ['Login & contact', [
            ['full_name', 'Full Name *', 'text', null, true],
            ['mobile_number', 'Mobile Number * (used to log in)', 'tel', null, true],
            ['email_address', 'Email (optional)', 'email'],
            ['password', 'Password * (min 8 characters)', 'password', null, true, 'create'],
            ['new_password', 'Reset password (leave empty to keep)', 'password', null, false, 'edit'],
            ['registering_on_behalf_of', 'Registering On Behalf Of', 'select', O('registering_on_behalf_of')]]],
        ['Basic details', [
            ['gender', 'Gender', 'select', O('gender')], ['date_of_birth', 'Date of Birth', 'date'],
            ['time_of_birth', 'Time of Birth', 'time'], ['place_of_birth', 'Place of Birth']]],
        ['Physical', [
            ['height', 'Height (Inches / cm)', 'select', O('height')],
            ['height_custom', 'Height (if not in the list)', 'text'],
            ['weight', 'Weight (kg)', 'number'],
            ['body_type', 'Body Type', 'select', O('body_type')], ['skin_colour', 'Skin Colour', 'select', O('skin_colour')],
            ['disability', 'Disability', 'select', O('disability')],
            ['disability_other', 'Please specify the condition', 'text', null, false, null, { field: 'disability', in: ['other', 'physical', 'visual', 'hearing'] }]]],
        ['Marital', [
            ['marital_status', 'Marital Status', 'select', O('marital_status')],
            ['divorce_case_number', 'Court Case Number', 'text', null, false, null, { field: 'marital_status', in: ['awaiting-divorce'] }],
            ['number_of_children', 'Number of Children', 'select', O('number_of_children'), false, null, MARRIED_BEFORE],
            ['children_living_status', 'Children Living Status', 'select', O('children_living_status'), false, null, HAS_CHILDREN],
            ['children_gender', "Children's Gender", 'select', O('children_gender'), false, null, HAS_CHILDREN]]],
        ['Lifestyle', [
            ['spoken_language', 'Spoken Language', 'multi', O('spoken_language')],
            ['eating_habits', 'Eating Habits', 'select', O('eating_habits')], ['smoking_habits', 'Smoking Habits', 'select', O('smoking_habits')],
            ['drinking_habits', 'Drinking Habits', 'select', O('drinking_habits')]]],
        ['Education & career', [
            ['education', 'Education', 'suggest', O('education')], ['studied_at', 'Studied At'],
            ['employment_status', 'Employment Status', 'select', O('employment_status')],
            ['annual_income', 'Annual Income', 'select', O('annual_income'), false, null, { field: 'employment_status', notIn: ['not-working'] }],
            ['job_roles', 'Job Roles', 'select', O('job_roles'), false, null, { field: 'employment_status', notIn: ['not-working'] }],
            ['job_roles_other', 'Job role (if Other)', 'text', null, false, null, [{ field: 'employment_status', notIn: ['not-working'] }, { field: 'job_roles', in: ['Other', 'other'] }]],
            ['works_at', 'Works At', 'suggest', O('works_at'), false, null, { field: 'employment_status', notIn: ['not-working'] }]]],
        ['Address', [['house_building', 'House/Building Number & Street Name'], ['locality', 'Locality or Area'], ['city', 'City'],
            ['state', 'State', 'select', O('state')], ['pin_code', 'PIN Code']]],
        ['Family', [
            ['father_name', "Father's Name"], ['father_status', 'Father Status', 'select', O('father_status')],
            ['father_occupation', "Father's Occupation", 'select', O('father_occupation'), false, null, { field: 'father_status', notIn: ['pass-away'] }],
            ['mother_name', "Mother's Name"], ['mother_status', 'Mother Status', 'select', O('mother_status')],
            ['mother_occupation', "Mother's Occupation", 'select', O('mother_occupation'), false, null, { field: 'mother_status', notIn: ['pass-away'] }],
            ['number_of_brothers', 'Number of Brothers', 'select', O('number_of_brothers')],
            ['brothers_marital_status', "Brothers' Marital Status", 'select', O('brothers_marital_status'), false, null, { field: 'number_of_brothers', notIn: ['', '0'] }],
            ['brothers_occupation_notes', "Brothers' Occupation / Notes", 'textarea', null, false, null, { field: 'number_of_brothers', notIn: ['', '0'] }],
            ['number_of_sisters', 'Number of Sisters', 'select', O('number_of_sisters')],
            ['sisters_marital_status', "Sisters' Marital Status", 'select', O('sisters_marital_status'), false, null, { field: 'number_of_sisters', notIn: ['', '0'] }],
            ['sisters_occupation_notes', "Sisters' Occupation / Notes", 'textarea', null, false, null, { field: 'number_of_sisters', notIn: ['', '0'] }],
            ['family_type', 'Family Type', 'select', O('family_type')], ['family_status', 'Family Status', 'select', O('family_status')],
            ['family_lifestyle', "Family's Lifestyle", 'select', O('family_lifestyle')], ['family_values', 'Family Values', 'select', O('family_values')],
            ['family_income', 'Family Income (Annual)', 'select', O('family_income')],
            ['about_myself', 'About Myself', 'textarea']]],
        ['Religion & horoscope', [
            ['religion', 'Religion', 'select', O('religion')],
            ['rasi', 'Rasi', 'select', O('rasi')], ['star', 'Star', 'select', O('star')], ['lagnam', 'Lagnam', 'select', O('lagnam')],
            ['gotra', 'Gotra', 'select', O('gotra')], ['dosham', 'Dosham', 'suggest', O('dosham')],
            ['native_place', 'Native Place'], ['mother_tongue', 'Mother Tongue', 'select', O('mother_tongue')],
            ['caste', 'Caste', 'select', O('caste')],
            ['caste_other', 'Caste (if Other)', 'text', null, false, null, { field: 'caste', in: ['Other', 'other'] }],
            ['subcaste', 'Subcaste', 'select', [{ value: '', label: '— Select Subcaste —' }]],
            ['subcaste_other', 'Subcaste (if Other)', 'text', null, false, null, { field: 'subcaste', in: ['Other', 'other'] }],
            ['doc_horoscope', 'Horoscope / Jathagam (photo or PDF)', 'doc', 'horoscope_path'],
            ['hide_horoscope', 'Lock horoscope (make private)', 'checkbox'],
            ['preferred_horoscope_matching', 'Horoscope Matching', 'select', [{ value: '', label: 'Any' }, ...O('preferred_horoscope_matching').slice(1)]],
            ['preferred_match_horoscope', 'Match with Horoscope', 'checkbox'],
            ['preferred_star_match', 'Star Match', 'checkbox']]],
        ['Partner preferences', [
            ['preferred_age_from', 'Age from', 'select', O('preferred_age_from')], ['preferred_age_to', 'Age to', 'select', O('preferred_age_to')],
            ['preferred_height_from', 'Height from', 'select', O('preferred_height_from')], ['preferred_height_to', 'Height to', 'select', O('preferred_height_to')],
            ['preferred_body_type', 'Body Type', 'multi', O('preferred_body_type')], ['preferred_skin_colour', 'Skin Colour', 'multi', O('preferred_skin_colour')],
            ['preferred_education', 'Education', 'multi', O('preferred_education')], ['preferred_profession', 'Profession', 'multi', O('preferred_profession')],
            ['preferred_employment_status', 'Employment Status', 'multi', O('preferred_employment_status')], ['preferred_income', 'Annual Income', 'multi', O('preferred_income')],
            ['preferred_caste', 'Caste', 'multi', O('preferred_caste')], ['preferred_mother_tongue', 'Mother Tongue', 'multi', O('preferred_mother_tongue')],
            ['preferred_rasi', 'Rasi', 'multi', O('preferred_rasi')],
            ['preferred_location', 'Location', 'multi', O('preferred_location')], ['preferred_family_type', 'Family Type', 'multi', O('preferred_family_type')],
            ['preferred_family_values', 'Family Values', 'multi', O('preferred_family_values')], ['preferred_marital_status', 'Marital Status', 'multi', O('preferred_marital_status')],
            ['preferred_diet', 'Diet', 'multi', O('preferred_diet')], ['preferred_smoking', 'Smoking', 'multi', O('preferred_smoking')],
            ['preferred_drinking', 'Drinking', 'multi', O('preferred_drinking')],
            ['preferred_fitness', 'Exercise/Fitness', 'select', opts(['', 'Any Fitness Level'], ['fitness-conscious', 'Fitness Conscious'], ['regular-exercise', 'Regular Exercise'], ['sports-enthusiast', 'Sports Enthusiast'], ['moderate', 'Moderate Activity'])],
            ['preferred_qualities', 'Quick Selection Tags — most important qualities (optional)', 'tags', opts(['family-oriented', 'Family Oriented'], ['well-educated', 'Well Educated'], ['good-values', 'Good Values'], ['religious', 'Religious'], ['traditional', 'Traditional'], ['modern', 'Modern'], ['financially-stable', 'Financially Stable'], ['caring', 'Caring Nature'], ['honest', 'Honest'], ['respectful', 'Respectful'], ['sense-of-humor', 'Sense of Humor'], ['ambitious', 'Ambitious'])]]],
        ['ID numbers & proofs', [
            ['aadhaar_number', 'Aadhaar number'], ['doc_aadhaar', 'Aadhaar proof (photo or PDF)', 'doc', 'aadhaar_path'],
            ['voter_id_number', 'Voter ID number'], ['doc_voter_id', 'Voter ID proof (photo or PDF)', 'doc', 'voter_id_path'],
            ['driving_license_number', 'Driving licence number'], ['doc_driving_license', 'Driving licence proof (photo or PDF)', 'doc', 'driving_license_path'],
            ['pan_number', 'PAN number'], ['doc_pan_card', 'PAN card proof (photo or PDF)', 'doc', 'pan_card_path'],
            ['passport_number', 'Passport number'], ['doc_passport', 'Passport proof (photo or PDF)', 'doc', 'passport_path'],
            ['profile_status', 'KYC status', 'select', opts(['not_submitted', 'Not submitted'], ['verified', 'Verified'], ['pending_verification', 'Pending review'], ['kyc_rejected', 'Rejected'])]]],
        ['Membership plan', [
            ['plan_name', 'Plan', 'select', opts(['free', 'Free'], ['silver', 'Silver'], ['gold', 'Gold'], ['diamond', 'Diamond'], ['vip', 'VIP'])],
            ['plan_expiry_date', 'Plan expiry date (set automatically — you can change it)', 'date'],
            ['membership_status', 'Membership status', 'select', opts(['active', 'Active'], ['expired', 'Expired'])]]],
        ['Visibility', [
            ['profile_visibility', 'Profile visibility', 'select', opts(['public', 'Visible in search'], ['hidden', 'Hidden'])],
            ['is_managed', 'Managed by admin', 'select', YESNO], ['is_manually_online', 'Show as online', 'select', YESNO],
            ['show_on_vevaha', 'Also show on Vevaha Matrimony', 'select', YESNO],
            ['show_on_vishvakarma', 'Also show on Vishwakarma Matrimony', 'select', YESNO]]]
    ];
    const OFFLINE_FORM = [
        ['Basic details', [['full_name', 'Full name *', 'text', null, true], ['gender', 'Gender', 'select', opts('', 'Male', 'Female')],
            ['dob', 'Date of birth'], ['birth_time', 'Birth time'], ['birth_place', 'Birth place'], ['age', 'Age'], ['height', 'Height']]],
        ['Career', [['education', 'Education'], ['job', 'Job'], ['monthly_income', 'Monthly income']]],
        ['Family', [['father', 'Father'], ['mother', 'Mother'], ['siblings', 'Siblings'], ['property_details', 'Property details']]],
        ['Religion & horoscope', [['caste', 'Caste'], ['gotra', 'Gotra'], ['rasi', 'Rasi'], ['star', 'Star'], ['jathagam_url', 'Jathagam link (URL)', 'url']]],
        ['Contact', [['phone', 'Phone *', 'tel', null, true], ['whatsapp', 'WhatsApp', 'tel'], ['address', 'Address', 'textarea']]],
        ['Other', [['expectations', 'Expectations', 'textarea'], ['others', 'Other notes', 'textarea'], ['add_ref', 'Reference'],
            ['status', 'Show on website', 'select', opts(['active', 'Yes (active)'], ['hidden', 'No (hidden)'])]]]
    ];

    function fieldValue(p, key, type) {
        const v = p[key];
        if (v === null || v === undefined) return '';
        if (typeof v === 'boolean') return String(v);
        if (type === 'date') return String(v).slice(0, 10);
        if (type === 'time') return String(v).slice(0, 5);
        return String(v);
    }

    function inputHtml([key, label, type = 'text', options, required, mode, cond], p, isEdit) {
        if ((mode === 'create' && isEdit) || (mode === 'edit' && !isEdit)) return '';
        const v = fieldValue(p, key, type);
        const req = required ? 'required' : '';
        let control;
        if (type === 'multi') {
            // Several choices, saved comma-separated in the same column; "Any" clears the others
            const chosen = v ? v.split(',').map(x => x.trim()).filter(Boolean) : [];
            const list = options.filter(o => o.value);
            chosen.forEach(c => { if (!list.some(o => o.value === c)) list.push({ value: c, label: c }); });
            const anyVal = list[0] && /^any/i.test(list[0].label) ? list[0].value : null;
            control = `<div class="multi" data-any="${esc(anyVal || '')}"><input type="hidden" name="${key}" value="${esc(chosen.join(','))}">` +
                `<button type="button" class="multi-btn">${esc(chosen.map(c => (list.find(o => o.value === c) || {}).label || c).join(', ') || '—')}</button>` +
                `<div class="multi-list" hidden>${list.map(o => `<label><input type="checkbox" value="${esc(o.value)}" ${chosen.includes(o.value) ? 'checked' : ''}> ${esc(o.label)}</label>`).join('')}</div></div>`;
        } else if (type === 'doc') {
            const stored = p[options];
            control = `<input type="file" data-doc-type="${key.replace(/^doc_/, '')}" accept="image/*,application/pdf">` +
                (stored ? `<small style="color:var(--green)"><i class="fas fa-circle-check"></i> Uploaded — choose a file to replace it</small>` : '<small style="color:var(--muted)">Not uploaded yet</small>');
        } else if (type === 'select') {
            const list = options.slice();
            const match = list.find(o => o.value.toLowerCase() === v.toLowerCase());
            if (v && !match) list.push({ value: v, label: v });
            const sel = match ? match.value : v;
            control = `<select name="${key}" ${req}>${list.map(o => `<option value="${esc(o.value)}" ${o.value === sel ? 'selected' : ''}>${esc(o.label || '—')}</option>`).join('')}</select>`;
        } else if (type === 'suggest') {
            const listId = 'dl_' + key;
            control = `<input name="${key}" type="text" value="${esc((options.find(o => o.value && o.value.toLowerCase() === v.toLowerCase()) || {}).label || v)}" list="${listId}" autocomplete="off" placeholder="Type or choose…" ${req}>` +
                `<datalist id="${listId}">${options.filter(o => o.value).map(o => `<option value="${esc(o.label)}"></option>`).join('')}</datalist>`;
        } else if (type === 'tags') {
            const chosen = v ? v.split(',').map(x => x.trim()).filter(Boolean) : [];
            return `<div class="field" style="grid-column:1/-1"><label>${esc(label)}</label><input type="hidden" name="${key}" value="${esc(chosen.join(','))}">` +
                `<div data-tags-for="${key}" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px">${options.map(o => `<label style="display:flex;align-items:center;gap:8px;margin:0;padding:9px 10px;border:1px solid var(--line);border-radius:8px;background:#fff;font-size:13px;cursor:pointer"><input type="checkbox" value="${esc(o.value)}" ${chosen.includes(o.value) ? 'checked' : ''} style="width:16px;height:16px;flex:none"> ${esc(o.label)}</label>`).join('')}</div></div>`;
        } else if (type === 'checkbox') {
            const on = v === 'true';
            return `<div class="field" style="grid-column:1/-1"><input type="hidden" name="${key}" value="${on}">` +
                `<label style="display:inline-flex;align-items:center;gap:8px;margin:0;font-size:13px;cursor:pointer"><input type="checkbox" data-bool-for="${key}" ${on ? 'checked' : ''} style="width:16px;height:16px;flex:none"> ${esc(label)}</label></div>`;
        } else if (type === 'textarea') {
            control = `<textarea name="${key}" rows="3">${esc(v)}</textarea>`;
        } else {
            const extra = type === 'number' ? 'min="0" max="200"' : type === 'password' ? 'autocomplete="new-password" minlength="8"' : '';
            control = `<input name="${key}" type="${type}" value="${esc(v)}" ${req} ${extra}>`;
        }
        const condAttr = cond ? ` data-cond="${esc(JSON.stringify(cond))}"` : '';
        return `<div class="field"${condAttr} ${type === 'textarea' ? 'style="grid-column:1/-1"' : ''}><label>${esc(label)}</label>${control}</div>`;
    }

    // ═════════════ Horoscope crop (same Cropper.js version as the registration page; loaded only when needed) ═════════════
    let cropperLib = null;
    function loadCropper() {
        if (window.Cropper) return Promise.resolve();
        if (cropperLib) return cropperLib;
        const base = 'https://cdnjs.cloudflare.com/ajax/libs/cropperjs/1.5.13/cropper.min';
        const css = document.createElement('link');
        css.rel = 'stylesheet'; css.href = base + '.css';
        document.head.appendChild(css);
        cropperLib = new Promise((resolve, reject) => {
            const js = document.createElement('script');
            js.src = base + '.js';
            js.onload = resolve;
            js.onerror = () => { cropperLib = null; js.remove(); reject(new Error('Crop tool could not load')); };
            document.head.appendChild(js);
        });
        return cropperLib;
    }

    /** Resolves to the cropped File, the original File ("Use full image"), or null (Cancel). */
    async function cropHoroscope(file) {
        try { await loadCropper(); }
        catch (_) { toast('Crop tool could not load — the full image will be uploaded', true); return file; }
        return new Promise((resolve) => {
            const url = URL.createObjectURL(file);
            const box = document.createElement('div');
            box.className = 'modal';
            box.style.zIndex = '80';
            box.setAttribute('role', 'dialog');
            box.setAttribute('aria-modal', 'true');
            box.innerHTML = `<div class="modal-card" style="width:min(860px,100%);max-width:860px;max-height:calc(100vh - 32px);display:flex;flex-direction:column">
                <h3>Crop horoscope</h3>
                <div class="modal-body" style="overflow:hidden">
                  <p style="font-size:13px;color:var(--muted);margin:0 0 10px">Drag the corners to keep only the horoscope. Make sure all the text stays inside.</p>
                  <div style="height:min(58vh,520px);background:#111827"><img alt="Horoscope to crop" style="display:block;max-width:100%"></div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
                    <button type="button" class="btn btn-sm" data-c="left"><i class="fas fa-rotate-left"></i> Rotate left</button>
                    <button type="button" class="btn btn-sm" data-c="right"><i class="fas fa-rotate-right"></i> Rotate right</button>
                    <button type="button" class="btn btn-sm" data-c="reset"><i class="fas fa-arrows-rotate"></i> Reset</button>
                  </div>
                </div>
                <div class="modal-foot" style="flex-wrap:wrap">
                  <button type="button" class="btn" data-c="cancel">Cancel</button>
                  <button type="button" class="btn" data-c="full">Use full image</button>
                  <button type="button" class="btn btn-primary" data-c="apply"><i class="fas fa-crop-simple"></i> Crop &amp; use</button>
                </div></div>`;
            document.body.appendChild(box);
            const img = $('img', box);
            let cropper = null, finished = false;
            const onKey = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); finish(null); } };
            function finish(result) {
                if (finished) return;
                finished = true;
                document.removeEventListener('keydown', onKey, true);
                if (cropper) cropper.destroy();
                box.remove();
                URL.revokeObjectURL(url);
                resolve(result);
            }
            document.addEventListener('keydown', onKey, true);
            img.onerror = () => { toast('This image type cannot be cropped in the browser — the full image will be uploaded', true); finish(file); };
            img.onload = () => {
                cropper = new window.Cropper(img, { viewMode: 1, autoCropArea: 1, dragMode: 'crop', responsive: true, background: true, zoomOnWheel: true });
            };
            img.src = url;
            box.addEventListener('click', (e) => {
                const b = e.target.closest('[data-c]');
                if (!b) return;
                const act = b.dataset.c;
                if (act === 'cancel') return finish(null);
                if (act === 'full') return finish(file);
                if (!cropper) return;
                if (act === 'left') return void cropper.rotate(-90);
                if (act === 'right') return void cropper.rotate(90);
                if (act === 'reset') return void cropper.reset();
                b.disabled = true;
                const canvas = cropper.getCroppedCanvas({ maxWidth: 2400, maxHeight: 2400, fillColor: '#fff', imageSmoothingQuality: 'high' });
                if (!canvas) { b.disabled = false; return toast('Could not crop this image', true); }
                canvas.toBlob((blob) => {
                    if (!blob) { b.disabled = false; return toast('Could not crop this image', true); }
                    const name = (file.name || 'horoscope').replace(/\.[^.]+$/, '') + '-cropped.jpg';
                    finish(new File([blob], name, { type: 'image/jpeg' }));
                }, 'image/jpeg', 0.92);
            });
        });
    }

    /** Horoscope file box: images open the crop screen; PDFs are kept as they are. */
    function setupHoroscopeCrop(form) {
        const input = $('input[data-doc-type="horoscope"]', form);
        if (!input) return;
        const bar = document.createElement('div');
        bar.hidden = true;
        bar.style.cssText = 'margin-top:6px;font-size:12px;color:var(--green)';
        bar.innerHTML = '<i class="fas fa-circle-check"></i> <span></span> <button type="button" class="btn btn-sm" style="margin-left:6px"><i class="fas fa-crop-simple"></i> Crop again</button>';
        input.after(bar);
        let original = null;
        const setFile = (f) => { const dt = new DataTransfer(); dt.items.add(f); input.files = dt.files; };
        async function run() {
            if (!original) return;
            const kept = input.files[0];
            const result = await cropHoroscope(original);
            if (!result) {                                    // Cancel: keep the earlier choice, if any
                if (kept && kept !== original && bar.dataset.ready) return setFile(kept);
                input.value = ''; original = null; bar.hidden = true; delete bar.dataset.ready;
                return;
            }
            setFile(result);
            bar.dataset.ready = '1';
            $('span', bar).textContent = result === original ? 'Full image selected' : 'Cropped image ready';
            bar.hidden = false;
        }
        input.addEventListener('change', () => {
            const f = input.files[0];
            bar.hidden = true; delete bar.dataset.ready; original = null;
            if (!f || !/^image\//i.test(f.type)) return;     // PDF or nothing chosen
            original = f;
            run();
        });
        $('button', bar).onclick = run;
    }

    const MARRIAGE_MIN_AGE = { female: 18, male: 21 };
    /** Same rule as lib/marriage-age.js on the server. Returns a message, or null. */
    function marriageAgeProblem(gender, dob) {
        const s = String(dob || '').trim();
        if (!s) return null;
        let x = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s), y, m, d;
        if (x) { y = +x[1]; m = +x[2]; d = +x[3]; }
        else { x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s); if (!x) return 'Enter the date of birth as DD-MM-YYYY'; d = +x[1]; m = +x[2]; y = +x[3]; }
        const c = new Date(Date.UTC(y, m - 1, d));
        if (c.getUTCFullYear() !== y || c.getUTCMonth() !== m - 1 || c.getUTCDate() !== d) return 'Enter a valid date of birth';
        const g = String(gender || '').toLowerCase(), min = MARRIAGE_MIN_AGE[g];
        if (!min) return 'Select the gender to check the minimum marriage age';
        const t = new Date(Date.now() + 330 * 60000);
        const age = t.getUTCFullYear() - y - ((t.getUTCMonth() + 1 < m || (t.getUTCMonth() + 1 === m && t.getUTCDate() < d)) ? 1 : 0);
        if (age < 0) return 'Date of birth cannot be in the future';
        return age < min ? `${g === 'female' ? 'Female' : 'Male'} members must be at least ${min} years old (this date of birth is ${age} years)` : null;
    }

    async function openForm(source, id) {
        const isEdit = !!id;
        const root = $('#drawerRoot');
        root.innerHTML = '<div class="overlay"></div><aside class="drawer"><div class="loading">Loading…</div></aside>';
        let dirty = false;
        async function confirmClose() {
            if (dirty && !(await modal({ title: 'Discard changes?', message: 'Your unsaved changes will be lost.', confirmText: 'Discard', danger: true }))) return;
            closeDrawer();
        }
        $('.overlay', root).onclick = confirmClose;

        let p = source === 'live'
            ? { plan_name: 'free', profile_status: 'not_submitted', profile_visibility: 'public', membership_status: 'active', hide_photo: false, hide_horoscope: false, is_managed: false, is_manually_online: true }
            : { status: 'active' };
        try {
            if (isEdit) p = (await api(`/members/${source}/${encodeURIComponent(id)}`)).profile;
        } catch (err) { toast(err.message, true); return closeDrawer(); }

        let seriesForForm = [];
        if (!isEdit) {
            try { seriesForForm = (await getSeries(true)).series.filter(s => s.active !== false); } catch (_) {}
            if (!seriesForForm.length) { toast('Create a city series first (Member ID Series page)', true); closeDrawer(); return show('series'); }
        }
        const groups = source === 'live' ? LIVE_FORM : OFFLINE_FORM;
        const heading = isEdit ? 'Edit ' + esc(p.full_name) : (source === 'live' ? 'Add live member' : 'Add offline member');
        const meta = (isEdit ? esc(p.member_id) + ' · ' : '') + (source === 'live' ? 'Live member' : 'Offline member') + (isEdit ? '' : ' · Member ID is generated automatically');
        $('.drawer', root).innerHTML = `
          <form id="memberForm" style="display:flex;flex-direction:column;height:100%" novalidate>
            <div class="drawer-head">
              ${isEdit ? avatar(p.profile_picture_url, p.full_name) : '<div class="ph"><i class="fas fa-user-plus"></i></div>'}
              <div style="flex:1"><h3>${heading}</h3><div class="meta">${meta}</div></div>
              <button type="button" class="btn btn-ghost icon-btn" data-close aria-label="Close"><i class="fas fa-xmark"></i></button>
            </div>
            <div class="drawer-body">
              <div class="notice error" id="formError" hidden></div>
              ${isEdit ? '' : `<div class="section"><h4><i class="fas fa-hashtag"></i>Member ID series</h4><div class="form-grid"><div class="field" style="grid-column:1/-1"><label>City / source *</label><select name="series_id" required>${seriesOptionsHtml(seriesForForm, '', '— Choose the city / source —')}</select><small style="color:var(--muted)">The member ID is generated from this series. Manage series in <b>Member ID Series</b>.</small></div></div></div>`}
              <div class="section"><h4><i class="fas fa-camera"></i>Profile photo</h4>
                <div class="form-grid"><div class="field"><label>Photo</label><input type="file" name="photo" accept="image/*">
                <small style="color:var(--muted)">Any photo up to 5 MB — saved as WebP automatically for faster loading${isEdit ? ' — leave empty to keep the current photo' : ''}</small></div>
                ${source === 'live' ? inputHtml(['hide_photo', 'Hide photo', 'select', YESNO], p, isEdit) : ''}</div></div>
              ${groups.map(([title, fields]) => `<div class="section"><h4><i class="fas fa-pen-to-square"></i>${esc(title)}</h4>
                <div class="form-grid">${fields.map(f => inputHtml(f, p, isEdit)).join('')}</div></div>`).join('')}
            </div>
            <div class="quick" style="border-top:1px solid var(--line);border-bottom:0;justify-content:flex-end">
              <button type="button" class="btn" data-close>Cancel</button>
              <button type="submit" class="btn btn-primary" id="saveBtn"><i class="fas fa-check"></i> ${isEdit ? 'Save changes' : 'Create member'}</button>
            </div>
          </form>`;

        const form = $('#memberForm');
        const initial = {};
        $$('[name]', form).forEach(el => { if (el.type !== 'file') initial[el.name] = el.value; });
        // Show/hide fields that depend on another answer (e.g. children only when previously married)
        const applyConds = () => $$('[data-cond]', form).forEach(w => {
            // a condition, or a list of conditions that must all hold
            const conds = [].concat(JSON.parse(w.dataset.cond));
            w.hidden = !conds.every(c => {
                const el = form.elements[c.field], v = el ? el.value : '';
                return c.in ? c.in.includes(v) : c.notIn ? !c.notIn.includes(v) : true;
            });
        });
        form.addEventListener('change', applyConds); applyConds();
        if (source === 'live' && form.elements.subcaste && typeof window.populateSubcasteSelect === 'function') {
            const casteEl = form.elements.caste, subEl = form.elements.subcaste;
            const syncSubcaste = (preserveVal) => {
                const cv = (casteEl && casteEl.value) || (form.elements.caste_other && form.elements.caste_other.value) || '';
                window.populateSubcasteSelect(subEl, cv, preserveVal !== undefined ? preserveVal : subEl.value, {
                    isVishwakarmaSite: false,
                    preserveUnknown: isEdit,
                    placeholder: '—'
                });
                applyConds();
            };
            syncSubcaste(p.subcaste || '');
            initial.subcaste = subEl.value;
            if (casteEl) casteEl.addEventListener('change', () => syncSubcaste(''));
        }
        if (source === 'live') {
            const casteEl = form.elements.caste, shVk = form.elements.show_on_vishvakarma;
            const syncCrossRm = () => {
                if (shVk && shVk.closest('.field')) {
                    const cVal = (casteEl && casteEl.value) || p.caste || '';
                    const isVish = /vishwakarma|viswakarma|vishwagarma|viswagarma|kammalar/i.test(cVal);
                    shVk.closest('.field').hidden = !isVish;
                    if (!isVish) shVk.value = 'false';
                }
            };
            syncCrossRm();
            if (shVk) initial.show_on_vishvakarma = shVk.value;
            if (casteEl) casteEl.addEventListener('change', syncCrossRm);
        }
        // Choosing a plan fills in the expiry date from that package's validity period
        if (source === 'live' && form.elements.plan_name && form.elements.plan_expiry_date) {
            const planEl = form.elements.plan_name, expEl = form.elements.plan_expiry_date, statusEl = form.elements.membership_status;
            const hint = document.createElement('small');
            hint.className = 'plan-hint';
            expEl.closest('.field').appendChild(hint);
            const startPlan = planEl.value;
            // Payment received for the plan — saved to the payments table (same as "Manual payment")
            const payBox = document.createElement('div');
            payBox.className = 'plan-pay';
            payBox.style.gridColumn = '1 / -1';
            payBox.innerHTML = `
              <label class="plan-pay-head"><input type="checkbox" id="ppOn"> <i class="fas fa-indian-rupee-sign"></i> Payment received for this plan</label>
              <div class="plan-pay-body" id="ppBody">
                <div class="form-2">
                  <div class="field"><label>Amount paid (₹, incl. GST) *</label><input id="ppAmount" type="number" min="1" step="0.01"></div>
                  <div class="field"><label>Mode of payment *</label><select id="ppMethod">${['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other'].map(m => `<option value="${m}">${methodLabel(m)}</option>`).join('')}</select></div>
                  <div class="field"><label>Payment date *</label><input id="ppDate" type="date" value="${ymd(new Date())}" max="${ymd(new Date())}"></div>
                  <div class="field"><label>Reference (UPI / cheque / txn no.)</label><input id="ppRef" maxlength="120"></div>
                  <div class="field"><label>Received by</label><input id="ppBy" maxlength="80" placeholder="Staff name"></div>
                </div>
                <small id="ppGst" class="plan-pay-gst"></small>
              </div>`;
            planEl.closest('.form-grid').appendChild(payBox);
            const ppOn = $('#ppOn', payBox), ppBody = $('#ppBody', payBox), ppAmount = $('#ppAmount', payBox);
            const ppGst = () => { const t = Number(ppAmount.value) || 0, base = t / 1.18; $('#ppGst', payBox).textContent = t ? `Taxable value ₹${base.toFixed(2)} + GST 18% ₹${(t - base).toFixed(2)} · an invoice is created when you save` : ''; };
            ppAmount.addEventListener('input', ppGst);
            const syncPay = (planChanged) => {
                const paid = planEl.value !== 'free';
                payBox.hidden = !paid;
                // New member on a paid plan, or the plan was changed → assume a payment was received
                if (planChanged) { ppOn.checked = paid && (!isEdit || planEl.value !== startPlan); ppAmount.value = PLAN_PRICE[planEl.value] || ''; }
                ppBody.hidden = !ppOn.checked;
                ppGst();
            };
            ppOn.addEventListener('change', () => { if (ppOn.checked && !ppAmount.value) ppAmount.value = PLAN_PRICE[planEl.value] || ''; syncPay(false); });
            planEl.addEventListener('change', () => syncPay(true));
            if (!isEdit) ppAmount.value = PLAN_PRICE[planEl.value] || '';
            ppOn.checked = !isEdit && planEl.value !== 'free';
            syncPay(false);
            form._planPayment = () => {
                if (payBox.hidden || !ppOn.checked) return null;
                return { amount: ppAmount.value, method: $('#ppMethod', payBox).value, paid_on: $('#ppDate', payBox).value,
                         reference: $('#ppRef', payBox).value.trim(), received_by: $('#ppBy', payBox).value.trim() };
            };
            const setHint = () => {
                const p = planEl.value;
                if (p === 'free') { hint.innerHTML = '<i class="fas fa-circle-info"></i> Free plan — no expiry date'; return; }
                const d = expEl.value ? new Date(expEl.value + 'T00:00:00') : null;
                const left = d ? Math.ceil((d - new Date(ymd(new Date()) + 'T00:00:00')) / 86400000) : null;
                hint.innerHTML = d ? `<i class="fas fa-calendar-check"></i> ${titleCase(p)} plan · ends <b>${fmtDate(d)}</b>${left != null ? ` (${left} days)` : ''}` : '';
            };
            planEl.addEventListener('change', () => {
                const p = planEl.value;
                if (p === 'free') { expEl.value = ''; }
                else if (PLAN_DAYS[p]) {
                    const end = new Date(); end.setDate(end.getDate() + Number(PLAN_DAYS[p]));
                    expEl.value = ymd(end);
                    if (statusEl) statusEl.value = 'active';
                    toast(`${titleCase(p)}: expiry set to ${fmtDate(end)} (${PLAN_DAYS[p]} days from today)`);
                }
                setHint();
            });
            expEl.addEventListener('change', setHint);
            // A new member created on a paid plan with no date yet gets one straight away
            if (!isEdit && startPlan !== 'free' && !expEl.value) planEl.dispatchEvent(new Event('change'));
            setHint();
        }
        $$('.multi', form).forEach(box => {
            const hidden = $('input[type=hidden]', box), btn = $('.multi-btn', box), list = $('.multi-list', box), anyVal = box.dataset.any;
            btn.onclick = () => { const open = list.hidden; $$('.multi-list', form).forEach(l => l.hidden = true); list.hidden = !open; };
            list.addEventListener('change', (e) => {
                const cb = e.target;
                if (anyVal && cb.checked) {
                    // "Any" means no restriction: it cannot be combined with specific choices
                    $$('input', list).forEach(x => { if (cb.value === anyVal ? x !== cb : x.value === anyVal) x.checked = false; });
                }
                const picked = $$('input:checked', list);
                hidden.value = picked.map(x => x.value).join(',');
                btn.textContent = picked.map(x => x.parentNode.textContent.trim()).join(', ') || '—';
                dirty = true;
            });
        });
        form.addEventListener('click', (e) => { if (!e.target.closest('.multi')) $$('.multi-list', form).forEach(l => l.hidden = true); });
        form.addEventListener('input', () => { dirty = true; });
        form.addEventListener('change', () => { dirty = true; });
        $$('[data-close]', root).forEach(b => { b.onclick = confirmClose; });

        setupHoroscopeCrop(form);

        // KYC status follows the ID section: nothing entered = Not submitted; first number or proof = Verified
        const kycEl = form.elements.profile_status;
        if (kycEl) {
            const ID_NUMBERS = ['aadhaar_number', 'voter_id_number', 'driving_license_number', 'pan_number', 'passport_number'];
            const STORED = ['aadhaar_path', 'voter_id_path', 'driving_license_path', 'pan_card_path', 'passport_path'];
            const idFiles = $$('input[data-doc-type]', form).filter(i => i.dataset.docType !== 'horoscope');
            const hasProof = () => STORED.some(k => p[k]) || ID_NUMBERS.some(k => form.elements[k] && form.elements[k].value.trim()) || idFiles.some(i => i.files.length);
            const startStatus = kycEl.value;
            let hadProof = hasProof();
            const syncKyc = () => {
                const now = hasProof();
                if (now && !hadProof && kycEl.value === 'not_submitted') kycEl.value = 'verified';
                if (!now && hadProof) kycEl.value = isEdit ? startStatus : 'not_submitted';
                hadProof = now;
            };
            ID_NUMBERS.forEach(k => form.elements[k] && form.elements[k].addEventListener('input', syncKyc));
            idFiles.forEach(i => i.addEventListener('change', syncKyc));
            kycEl.addEventListener('change', () => {
                if (!isEdit && !hasProof() && kycEl.value !== 'not_submitted') {
                    kycEl.value = 'not_submitted';
                    toast('Enter an ID number or attach a proof first');
                }
            });
        }
        $$('[data-tags-for]', form).forEach(box => box.addEventListener('change', () => {
            form.elements[box.dataset.tagsFor].value = $$('input:checked', box).map(x => x.value).join(',');
        }));
        $$('[data-bool-for]', form).forEach(cb => cb.addEventListener('change', () => { form.elements[cb.dataset.boolFor].value = String(cb.checked); }));

        // Duplicate mobile: checked when the admin leaves the box (the server checks again on save)
        const mobileEl = form.elements[source === 'live' ? 'mobile_number' : 'phone'];
        const mobileMsg = document.createElement('small');
        mobileMsg.style.cssText = 'display:block;margin-top:4px;color:var(--red);font-weight:600';
        mobileMsg.hidden = true;
        mobileEl.after(mobileMsg);
        let mobileProblem = null, mobileSeq = 0;
        const setMobileProblem = (m) => { mobileProblem = m; mobileMsg.textContent = m || ''; mobileMsg.hidden = !m; mobileEl.style.borderColor = m ? 'var(--red)' : ''; };
        mobileEl.addEventListener('input', () => { mobileSeq++; setMobileProblem(null); });
        mobileEl.addEventListener('blur', async () => {
            const v = mobileEl.value.trim(), seq = ++mobileSeq;
            if (!v || (isEdit && v === initial[mobileEl.name])) return setMobileProblem(null);
            try {
                const q = new URLSearchParams({ mobile: v, source, id: isEdit ? id : '' });
                const r = await api('/members/check-mobile?' + q);
                if (seq === mobileSeq) setMobileProblem(r.taken ? r.message : null);
            } catch (_) { /* the server still checks on save */ }
        });

        // Minimum marriage age (women 18, men 21): checked as soon as gender or date of birth changes
        const genderEl = form.elements.gender, dobEl = form.elements[source === 'live' ? 'date_of_birth' : 'dob'];
        const ageMsg = document.createElement('small');
        ageMsg.style.cssText = 'display:block;margin-top:4px;color:var(--red);font-weight:600';
        ageMsg.hidden = true;
        dobEl.after(ageMsg);
        const ageProblem = () => {
            if (isEdit && genderEl.value === initial.gender && dobEl.value === initial[dobEl.name]) return null; // unchanged
            return marriageAgeProblem(genderEl.value, dobEl.value);
        };
        const showAge = () => {
            const problem = ageProblem();
            ageMsg.textContent = problem || '';
            ageMsg.hidden = !problem;
            dobEl.style.borderColor = problem ? 'var(--red)' : '';
            return problem;
        };
        // Changing "max" while the date box is being typed in makes the browser reset the year, so set it only from Gender
        const setDobMax = () => {
            if (dobEl.type !== 'date') return;
            const min = MARRIAGE_MIN_AGE[genderEl.value.toLowerCase()];
            if (min) { const t = new Date(); t.setFullYear(t.getFullYear() - min); dobEl.max = ymd(t); } else dobEl.removeAttribute('max');
        };
        genderEl.addEventListener('change', () => { setDobMax(); showAge(); });
        // Check only after the admin leaves the date box; while typing, just clear any old message
        dobEl.addEventListener('input', () => { ageMsg.hidden = true; dobEl.style.borderColor = ''; });
        dobEl.addEventListener('blur', showAge);
        setDobMax();
        showAge();

        form.onsubmit = async (e) => {
            e.preventDefault();
            const errBox = $('#formError');
            errBox.hidden = true;
            const missing = $$('[required]', form).filter(el => !el.value.trim() && !(el.closest('[data-cond]') && el.closest('[data-cond]').hidden));
            if (missing.length) {
                errBox.textContent = 'Please fill in: ' + missing.map(el => el.closest('.field').querySelector('label').textContent.replace(/\s*\*.*$/, '')).join(', ');
                errBox.hidden = false; missing[0].focus(); return;
            }
            if (mobileProblem) { errBox.textContent = mobileProblem; errBox.hidden = false; mobileEl.focus(); return; }
            const agePb = showAge();
            if (agePb) { errBox.textContent = agePb; errBox.hidden = false; dobEl.focus(); return; }
            const body = {};
            $$('[name]', form).forEach(el => {
                if (el.type === 'file') return;
                const hiddenField = el.closest('[data-cond]') && el.closest('[data-cond]').hidden;
                if (hiddenField) {
                    if (isEdit && initial[el.name]) body[el.name] = '';   // e.g. Never Married → clear children details
                    return;
                }
                if (isEdit && el.value === initial[el.name]) return;   // only send what changed
                if (!isEdit && el.value === '') return;
                body[el.name] = el.value.trim();
            });
            if (body.subcaste === 'Other' && body.subcaste_other) body.subcaste = body.subcaste_other;
            delete body.subcaste_other;
            ['hide_photo', 'hide_horoscope', 'is_managed', 'is_manually_online', 'preferred_match_horoscope', 'preferred_star_match', 'show_on_vevaha', 'show_on_vishvakarma'].forEach(k => { if (k in body) body[k] = body[k] === 'true'; });
            if (!isEdit) ['preferred_match_horoscope', 'preferred_star_match'].forEach(k => { if (body[k] === false) delete body[k]; }); // unticked = nothing to save
            const file = form.elements.photo.files[0];
            if (file && file.size > 5 * 1024 * 1024) {
                errBox.textContent = 'Profile photo is larger than 5 MB. Please choose a smaller photo.';
                errBox.hidden = false; $('.drawer-body', root).scrollTop = 0; return;
            }
            const docsChosen = $$('input[data-doc-type]', form).some(i => i.files[0]);
            const planPay = form._planPayment ? form._planPayment() : null;
            if (planPay && !(Number(planPay.amount) > 0)) {
                errBox.textContent = 'Enter the amount paid, or untick "Payment received for this plan".';
                errBox.hidden = false; $('.drawer-body', root).scrollTop = 0; return;
            }
            if (isEdit && !Object.keys(body).length && !file && !docsChosen && !planPay) { toast('Nothing changed'); return; }

            const btn = $('#saveBtn');
            btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving…';
            try {
                let targetId = id, newMemberId = p.member_id;
                if (isEdit) {
                    if (Object.keys(body).length) await api(`/members/${source}/${encodeURIComponent(id)}`, { method: 'PUT', body });
                } else {
                    const created = await api(`/members/${source}`, { method: 'POST', body });
                    targetId = created.id; newMemberId = created.member_id;
                }
                let invoiceToShow = null;
                if (planPay && source === 'live') {
                    const plan = form.elements.plan_name.value;
                    try {
                        // The plan and expiry are already saved by the form, so the payment does not change them again
                        const r = await api('/ledger/manual', { method: 'POST', body: { user_id: targetId, plan, ...planPay, apply_membership: false } });
                        const expiry = form.elements.plan_expiry_date.value;
                        invoiceToShow = { receipt_no: r.receipt_no, plan, amount: Number(planPay.amount), method: planPay.method, paid_on: planPay.paid_on,
                            reference: planPay.reference, received_by: planPay.received_by, membership: expiry ? { expiry } : null,
                            member: { full_name: form.elements.full_name.value.trim(), member_id: newMemberId, mobile_number: form.elements.mobile_number.value.trim(), city: form.elements.city ? form.elements.city.value.trim() : '' } };
                    } catch (payErr) { toast('Member saved, but the payment was not recorded: ' + payErr.message, true); }
                }
                if (file) {
                    const fd = new FormData(); fd.append('photo', file);
                    const r = await fetch(`/api/admin/members/${source}/${encodeURIComponent(targetId)}/photo`, { method: 'POST', body: fd, credentials: 'same-origin' });
                    if (!r.ok) toast('Saved, but the photo upload failed: ' + ((await r.json().catch(() => ({}))).error || r.status), true);
                }
                // ID proofs chosen in the form
                for (const input of $$('input[data-doc-type]', form)) {
                    if (!input.files[0] || source !== 'live') continue;
                    const fd = new FormData(); fd.append('doc_type', input.dataset.docType); fd.append('document', input.files[0]);
                    const r = await fetch(`/api/admin/members/live/${encodeURIComponent(targetId)}/document`, { method: 'POST', body: fd, credentials: 'same-origin' });
                    if (!r.ok) toast(`Saved, but the ${input.dataset.docType === 'horoscope' ? 'horoscope' : 'proof'} upload failed: ` +((await r.json().catch(() => ({}))).error || r.status), true);
                }
                if (!file) toast(isEdit ? 'Changes saved' : 'Member created');
                dirty = false;
                closeDrawer();
                if (currentView === 'members') loadMembers(); else show(currentView);
                openMember(source, targetId);
                if (invoiceToShow) openInvoice(invoiceToShow);
            } catch (err) {
                errBox.textContent = err.message; errBox.hidden = false;
                $('.drawer-body', root).scrollTop = 0;
                btn.disabled = false; btn.innerHTML = `<i class="fas fa-check"></i> ${isEdit ? 'Save changes' : 'Create member'}`;
            }
        };
    }

    // ═════════════ Membership packages ═════════════
    let pkgData = null;

    /** Keep the manual-payment form prices/durations in step with the packages. */
    function syncPlanConstants(pk) {
        Object.keys(pk).forEach(k => { PLAN_PRICE[k] = pk[k].total_price; PLAN_DAYS[k] = pk[k].duration_days; });
    }

    async function loadPackages() {
        const grid = $('#pkgGrid');
        grid.innerHTML = '<div class="loading">Loading…</div>';
        try {
            pkgData = await api('/packages');
            syncPlanConstants(pkgData.packages);
            grid.innerHTML = ['silver', 'gold', 'diamond', 'vip'].map(k => {
                const p = pkgData.packages[k];
                const lim = (v) => v == null ? 'Unlimited' : v;
                return `<div class="pkg-card ${k}">
                    <h3>${esc(p.name)} ${p.badge ? `<span class="badge b-pink">${esc(p.badge)}</span>` : ''}</h3>
                    <small style="color:var(--muted)">${esc(p.tagline || '')}</small>
                    <div class="pkg-price">${inr(p.base_price)} <small>+ GST</small></div>
                    <small style="color:var(--muted)">Total ${inr(p.total_price)} incl. GST · ${esc(p.duration_label)} (${p.duration_days} days)</small>
                    <ul>${p.features.map(f => `<li class="${f.included ? '' : 'no'}"><i class="fas ${f.included ? 'fa-check' : 'fa-xmark'}" style="width:14px;color:${f.included ? 'var(--green)' : '#d1d5db'}"></i> ${esc(f.text)}</li>`).join('')}</ul>
                    <div class="pkg-meta">
                        Contact views: <b>${lim(p.contact_views)}</b> · Messages/day: <b>${lim(p.messages_per_day)}</b><br>
                        ${k === 'silver' ? `Auto-renewal: <b>${p.auto_renew ? 'On' : 'Off'}</b><br>` : ''}
                        Active members on this plan: <b>${pkgData.active_members[k] ?? '—'}</b><br>
                        ${p.available ? '<span class="badge b-green">Available for purchase</span>' : '<span class="badge b-red">Not available</span>'}
                    </div>
                    <button class="btn btn-primary" data-pkg-edit="${k}"><i class="fas fa-pen"></i> Edit package</button>
                </div>`;
            }).join('');
        } catch (err) { grid.innerHTML = `<div class="empty">${esc(err.message)}</div>`; }

        try {
            const { history } = await api('/packages/history');
            const name = (k) => pkgData && pkgData.packages[k] ? pkgData.packages[k].name : titleCase(k);
            $('#pkgHistory').innerHTML = history.length ? history.map(h => `<tr><td style="white-space:nowrap">${fmtDateTime(h.at)}</td><td>${esc(name(h.plan))}</td>
                <td>${h.price_from !== undefined ? `Price ${inr(h.price_from)} → <b>${inr(h.price_to)}</b>${h.changed.length > 1 ? ', ' : ''}` : ''}${esc(h.changed.filter(c => c !== 'base_price').map(c => titleCase(c)).join(', '))}</td>
                <td>${esc(h.by)}</td></tr>`).join('') : '<tr><td colspan="4" class="empty">No changes yet — all packages use their original settings.</td></tr>';
        } catch (_) { $('#pkgHistory').innerHTML = ''; }
    }

    document.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pkg-edit]');
        if (b) openPackageForm(b.dataset.pkgEdit);
    });

    function openPackageForm(k) {
        const p = pkgData.packages[k];
        const root = $('#drawerRoot');
        const featRow = (f) => `<div class="feat-row">
            <i class="fas fa-grip-vertical" style="color:#d1d5db"></i>
            <input type="text" data-f="text" value="${esc(f.text)}" maxlength="80" placeholder="Feature text">
            <label><input type="checkbox" data-f="included" ${f.included !== false ? 'checked' : ''}> Included</label>
            <label><input type="checkbox" data-f="bold" ${f.bold ? 'checked' : ''}> Bold</label>
            <span style="display:flex;gap:2px">
              <button type="button" class="btn btn-sm icon-btn" data-feat="up" title="Move up"><i class="fas fa-arrow-up"></i></button>
              <button type="button" class="btn btn-sm icon-btn" data-feat="down" title="Move down"><i class="fas fa-arrow-down"></i></button>
              <button type="button" class="btn btn-sm icon-btn" data-feat="del" title="Remove"><i class="fas fa-trash" style="color:var(--red)"></i></button>
            </span>
            ${f.icon ? `<input type="hidden" data-f="icon" value="${esc(f.icon)}">` : ''}
          </div>`;
        const lim = (v) => v == null ? '' : v;
        root.innerHTML = `<div class="overlay"></div><aside class="drawer"><form id="pkgForm" style="display:flex;flex-direction:column;height:100%" novalidate>
          <div class="drawer-head"><div class="ph"><i class="fas fa-box-open"></i></div>
            <div style="flex:1"><h3>Edit ${esc(p.name)}</h3><div class="meta">${pkgData.active_members[k] ?? 0} active member(s) on this plan — their current subscription is not changed</div></div>
            <button type="button" class="btn btn-ghost icon-btn" data-close><i class="fas fa-xmark"></i></button></div>
          <div class="drawer-body">
            <div class="notice error" id="pkgError" hidden></div>
            <div class="section"><h4><i class="fas fa-indian-rupee-sign"></i>Price & duration</h4><div class="form-grid">
              <div class="field"><label>Price without GST (₹) *</label><input name="base_price" type="number" min="1" step="1" value="${p.base_price}"></div>
              <div class="field"><label>Duration (days) *</label><input name="duration_days" type="number" min="1" max="3650" value="${p.duration_days}"></div>
              <div class="field" style="grid-column:1/-1"><div class="price-preview" id="pkgPricePreview"></div></div>
              <div class="field"><label>Duration shown to members *</label><input name="duration_label" maxlength="30" value="${esc(p.duration_label)}" placeholder="e.g. 3 Months"></div>
              <div class="field"><label>Available for purchase</label><select name="available"><option value="true" ${p.available ? 'selected' : ''}>Yes</option><option value="false" ${!p.available ? 'selected' : ''}>No — hide the buy button</option></select></div>
              ${k === 'silver' ? `<div class="field" style="grid-column:1/-1"><label>Auto-renewal (Razorpay subscription)</label><select name="auto_renew"><option value="true" ${p.auto_renew ? 'selected' : ''}>On</option><option value="false" ${!p.auto_renew ? 'selected' : ''}>Off — one-time payment</option></select>
                <small style="color:var(--muted)">${pkgData.razorpay_subscription ? `Auto-renewal uses the Razorpay subscription plan priced at ${inr(pkgData.razorpay_subscription.amount)}. If you change the Silver price, members are charged a one-time payment until you create a new Razorpay plan at the new price and update RAZORPAY_SILVER_PLAN_ID / RAZORPAY_SILVER_PLAN_AMOUNT.` : 'No Razorpay subscription plan is configured, so Silver is charged as a one-time payment.'}</small></div>` : ''}
            </div></div>
            <div class="section"><h4><i class="fas fa-tag"></i>Name & description</h4><div class="form-grid">
              <div class="field"><label>Package name *</label><input name="name" maxlength="40" value="${esc(p.name)}"></div>
              <div class="field"><label>Short name</label><input name="short_name" maxlength="20" value="${esc(p.short_name || '')}"></div>
              <div class="field"><label>Tagline</label><input name="tagline" maxlength="80" value="${esc(p.tagline || '')}"></div>
              <div class="field"><label>Badge (e.g. Popular — blank for none)</label><input name="badge" maxlength="20" value="${esc(p.badge || '')}"></div>
              <div class="field" style="grid-column:1/-1"><label>Description (shown when a member chooses this plan)</label><textarea name="description" rows="2" maxlength="300">${esc(p.description || '')}</textarea></div>
            </div></div>
            <div class="section"><h4><i class="fas fa-list-check"></i>Features shown on the plan card</h4>
              <div class="panel-body"><div id="featList">${p.features.map(featRow).join('')}</div>
                <button type="button" class="btn btn-sm" id="featAdd"><i class="fas fa-plus"></i> Add feature</button></div></div>
            <div class="section"><h4><i class="fas fa-sliders"></i>Usage limits</h4><div class="form-grid">
              <div class="field"><label>Contact views (blank = unlimited)</label><input name="contact_views" type="number" min="0" value="${lim(p.contact_views)}"></div>
              <div class="field"><label>Messages per day (blank = unlimited)</label><input name="messages_per_day" type="number" min="0" value="${lim(p.messages_per_day)}"></div>
              <div class="field" style="grid-column:1/-1"><small class="warn"><i class="fas fa-triangle-exclamation"></i> Limits are checked live, so a change applies straight away to everyone on this plan, including current members. Update the feature text above to match.</small></div>
            </div></div>
          </div>
          <div class="quick" style="border-top:1px solid var(--line);border-bottom:0">
            <button type="button" class="btn btn-sm" id="pkgReset" style="color:var(--red)"><i class="fas fa-rotate-left"></i> Reset to original</button>
            <span style="flex:1"></span>
            <button type="button" class="btn" data-close>Cancel</button>
            <button type="submit" class="btn btn-primary"><i class="fas fa-check"></i> Save package</button>
          </div></form></aside>`;
        const form = $('#pkgForm');
        const close = () => { root.innerHTML = ''; };
        $('.overlay', root).onclick = close;
        $$('[data-close]', root).forEach(b => b.onclick = close);

        const preview = () => {
            const base = Math.round(Number(form.elements.base_price.value) || 0);
            const total = Math.round(base * 1.18);
            const changed = base !== p.base_price;
            $('#pkgPricePreview').innerHTML = `Members pay <b>${inr(total)}</b> (${inr(base)} + GST ${inr(total - base)})` +
                (changed ? `<br><span class="warn">Was ${inr(p.total_price)}. New price applies to new purchases only.</span>` : '');
        };
        form.elements.base_price.oninput = preview; preview();

        $('#featAdd').onclick = () => { $('#featList').insertAdjacentHTML('beforeend', featRow({ text: '', included: true })); $('#featList .feat-row:last-child input[type=text]').focus(); };
        $('#featList').addEventListener('click', (e) => {
            const b = e.target.closest('[data-feat]'); if (!b) return;
            const row = b.closest('.feat-row');
            if (b.dataset.feat === 'del') row.remove();
            if (b.dataset.feat === 'up' && row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling);
            if (b.dataset.feat === 'down' && row.nextElementSibling) row.parentNode.insertBefore(row.nextElementSibling, row);
        });

        $('#pkgReset').onclick = async () => {
            if (!(await modal({ title: `Reset ${p.name}?`, message: 'Price, duration, text, features and limits go back to the original values.', confirmText: 'Reset', danger: true }))) return;
            try { await api(`/packages/${k}/reset`, { method: 'POST', body: {} }); toast('Package reset'); close(); loadPackages(); }
            catch (err) { toast(err.message, true); }
        };

        form.onsubmit = async (e) => {
            e.preventDefault();
            const f = form.elements, err = $('#pkgError');
            err.hidden = true;
            const features = $$('#featList .feat-row').map(r => ({
                text: $('[data-f=text]', r).value.trim(), included: $('[data-f=included]', r).checked, bold: $('[data-f=bold]', r).checked,
                ...($('[data-f=icon]', r) ? { icon: $('[data-f=icon]', r).value } : {})
            })).filter(x => x.text);
            const body = {
                name: f.name.value, short_name: f.short_name.value, tagline: f.tagline.value, badge: f.badge.value, description: f.description.value,
                base_price: Number(f.base_price.value), duration_days: Number(f.duration_days.value), duration_label: f.duration_label.value,
                available: f.available.value === 'true', contact_views: f.contact_views.value === '' ? null : Number(f.contact_views.value),
                messages_per_day: f.messages_per_day.value === '' ? null : Number(f.messages_per_day.value), features
            };
            if (f.auto_renew) body.auto_renew = f.auto_renew.value === 'true';
            if (body.base_price !== p.base_price &&
                !(await modal({ title: 'Change the price?', message: `${esc(p.name)}: ${inr(p.total_price)} → <b>${inr(Math.round(body.base_price * 1.18))}</b> (incl. GST).<br><br>New purchases are charged the new price. Existing members are not affected.`, confirmText: 'Change price' }))) return;
            try {
                await api(`/packages/${k}`, { method: 'PUT', body });
                toast(`${body.name} saved`);
                close(); loadPackages();
            } catch (ex) { err.textContent = ex.message; err.hidden = false; $('.drawer-body', root).scrollTop = 0; }
        };
    }

    // ═════════════ Member ID series ═════════════
    let seriesCache = null;
    async function getSeries(force) {
        if (!seriesCache || force) seriesCache = await api('/series');
        return seriesCache;
    }

    function seriesOptionsHtml(list, selected, placeholder) {
        return `<option value="">${esc(placeholder)}</option>` + list.map(s =>
            `<option value="${esc(s.key)}" ${s.key === selected ? 'selected' : ''}>VM${esc(s.prefix)} — ${esc(s.city)}${s.source ? ' (' + esc(s.source) + ')' : ''}</option>`).join('');
    }

    async function fillSeriesFilter() {
        try {
            const d = await getSeries();
            $('#seriesSel').innerHTML = seriesOptionsHtml([d.online, ...d.series], state.series, 'Any city / source');
        } catch (_) { /* filter stays empty */ }
    }

    function sw(checked, attrs) {
        return `<label class="switch"><input type="checkbox" ${checked ? 'checked' : ''} ${attrs}><span></span></label>`;
    }

    async function loadSeries() {
        const tbody = $('#seriesRows');
        tbody.innerHTML = '<tr><td colspan="8" class="loading">Loading…</td></tr>';
        try {
            const d = await getSeries(true);
            const row = (s) => `<tr>
                <td><span class="prefix-tag">VM${esc(s.prefix)}</span><br><small style="color:var(--muted)">${esc(s.range_from)} – ${esc(s.range_to)}</small></td>
                <td><b>${esc(s.city)}</b>${s.builtin ? ' <span class="badge b-blue">Built-in</span>' : ''}<br><small style="color:var(--muted)">${esc(s.source || '—')}</small></td>
                <td><b>${s.members}</b><br><small style="color:var(--muted)">${Number(s.remaining).toLocaleString('en-IN')} left</small></td>
                <td>${s.last_id ? `<code>${esc(s.last_id)}</code>` : '—'}</td>
                <td>${s.random ? '<span class="badge b-violet">Random</span>'
                    : `<div class="next-id"><code>${esc(s.next_id || '—')}</code>
                       <button class="btn btn-sm" data-series-next="${esc(s.key)}" title="Choose the next ID"><i class="fas fa-pen"></i> Change</button></div>
                       ${s.next_from ? `<small style="color:var(--muted)">Custom start: ${esc(s.next_from)}</small>` : ''}`}</td>
                <td>${sw(s.random, `data-series-random="${esc(s.key)}"`)}<span class="switch-label">${s.random ? 'On' : 'Serial'}</span></td>
                <td>${s.builtin ? '<span class="badge b-green">Always</span>' : sw(s.active !== false, `data-series-active="${esc(s.key)}"`)}</td>
                <td><div class="actions">
                    <button class="btn btn-sm" data-series-view="${esc(s.key)}" title="View members"><i class="fas fa-users"></i></button>
                    ${s.builtin ? '' : `<button class="btn btn-sm" data-series-edit="${esc(s.key)}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="btn btn-sm" data-series-del="${esc(s.key)}" title="Delete" ${s.members ? 'disabled' : ''}><i class="fas fa-trash" style="color:var(--red)"></i></button>`}
                </div></td></tr>`;
            tbody.innerHTML = row(d.online) + (d.unassigned ? row(d.unassigned) : '') + (d.series.length ? d.series.map(row).join('')
                : '<tr><td colspan="8" class="empty">No city series yet. Click <b>Add city series</b> to create one (e.g. Chennai → VM20).</td></tr>');
        } catch (err) {
            tbody.innerHTML = `<tr><td colspan="8" class="empty">${esc(err.message)}</td></tr>`;
        }
    }

    function suggestPrefix(d) {
        const used = new Set(d.series.map(s => s.prefix));
        const legacy = d.legacy_prefixes || {};
        for (let p = 20; p <= 89; p++) if (!used.has(String(p)) && !legacy[p]) return String(p);
        for (let p = 20; p <= 89; p++) if (!used.has(String(p))) return String(p);
        return '';
    }

    $('#addSeriesBtn').onclick = async () => {
        const d = await getSeries(true);
        const v = await modal({
            title: 'Add city series',
            message: 'Profiles created for this city will get IDs starting with <b>VM</b> + the starting number.' + (Object.keys(d.legacy_prefixes || {}).length
                ? '<br><br><small>Already used by older member IDs (avoid if you want a clean series): ' + Object.entries(d.legacy_prefixes).sort().map(([p, n]) => `VM${esc(p)} (${n})`).join(', ') + '</small>' : ''),
            fields: [
                { name: 'city', label: 'City / district name *', required: true, placeholder: 'e.g. Chennai' },
                { name: 'source', label: 'Lead source (optional)', placeholder: 'e.g. Excel leads, Walk-in, Agent Ravi' },
                { name: 'prefix', label: 'Starting number (2 digits, 20–89) *', type: 'number', value: suggestPrefix(d), min: 20, max: 89, required: true },
                { name: 'random', label: 'Remaining 6 digits', type: 'select', value: 'false', options: [
                    { value: 'false', label: 'Serial — continue from the last number' },
                    { value: 'true', label: 'Random — unique random numbers' }] }
            ],
            confirmText: 'Create series'
        });
        if (!v) return;
        try {
            await api('/series', { method: 'POST', body: { city: v.city, source: v.source, prefix: v.prefix, random: v.random === 'true' } });
            toast(`VM${v.prefix} created for ${v.city}`);
            seriesCache = null;
            loadSeries();
        } catch (err) { toast(err.message, true); }
    };

    document.addEventListener('change', async (e) => {
        const rnd = e.target.closest('[data-series-random]');
        const act = e.target.closest('[data-series-active]');
        if (!rnd && !act) return;
        const key = (rnd || act).dataset[rnd ? 'seriesRandom' : 'seriesActive'];
        const body = rnd ? { random: e.target.checked } : { active: e.target.checked };
        e.target.disabled = true;
        try {
            await api('/series/' + encodeURIComponent(key), { method: 'PUT', body });
            toast(rnd ? (body.random ? 'Random numbering on' : 'Serial numbering on') : (body.active ? 'Series enabled' : 'Series disabled'));
        } catch (err) { toast(err.message, true); }
        seriesCache = null;
        loadSeries();
    });

    // ── Choose the next serial ID for a series (live ✓ / ✗ check while typing) ──
    document.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-series-next]');
        if (!b) return;
        const d = await getSeries();
        const s = [d.online, d.unassigned, ...d.series].find(x => x && x.key === b.dataset.seriesNext);
        if (!s) return;
        const { form, close } = openFormModal(`
          <h3>Next member ID — ${esc(s.city)}</h3>
          <div class="modal-body">
            <p style="margin:0 0 6px">Type the ID the next new member in this series should get. After that, numbering continues serially and skips IDs already in use.</p>
            <div class="field"><label>Next ID</label>
              <div class="nextid-input"><input name="next" maxlength="10" autocomplete="off" spellcheck="false" value="${esc(s.next_id || '')}" placeholder="${esc(s.range_from)}">
              <span class="nextid-status" id="nextStatus"></span></div>
              <small id="nextMsg" style="display:block;margin-top:6px;color:var(--muted)">Allowed: ${esc(s.range_from)} – ${esc(s.range_to)}</small></div>
            ${s.next_from ? '<button type="button" class="btn btn-sm" id="nextReset" style="margin-top:10px"><i class="fas fa-rotate-left"></i> Reset to the start of the series</button>' : ''}
          </div>
          <div class="modal-foot"><button type="button" class="btn" data-cancel>Cancel</button>
            <button type="submit" class="btn btn-primary" id="nextSave" disabled><i class="fas fa-check"></i> Save</button></div>`, '');
        const input = form.elements.next, status = $('#nextStatus'), msg = $('#nextMsg'), save = $('#nextSave');
        let timer, lastOk = false;
        const check = async () => {
            const v = input.value.trim().toUpperCase();
            if (input.value !== v) input.value = v;
            if (!v) { status.innerHTML = ''; save.disabled = true; return; }
            status.innerHTML = '<i class="fas fa-spinner fa-spin" style="color:var(--muted)"></i>';
            try {
                const r = await api(`/series/check-next?key=${encodeURIComponent(s.key)}&id=${encodeURIComponent(v)}`);
                if (input.value.trim().toUpperCase() !== v) return; // typed more meanwhile
                lastOk = r.ok;
                status.innerHTML = r.ok ? '<i class="fas fa-circle-check" style="color:var(--green)"></i>' : '<i class="fas fa-circle-xmark" style="color:var(--red)"></i>';
                msg.textContent = r.message;
                msg.style.color = r.ok ? 'var(--green)' : 'var(--red)';
                input.style.borderColor = r.ok ? 'var(--green)' : 'var(--red)';
                save.disabled = !r.ok || v === s.next_id;
            } catch (err) { msg.textContent = err.message; save.disabled = true; }
        };
        input.addEventListener('input', () => { clearTimeout(timer); save.disabled = true; timer = setTimeout(check, 300); });
        input.focus(); input.select();
        const saveNext = async (value) => {
            try {
                await api('/series/' + encodeURIComponent(s.key), { method: 'PUT', body: { next_from: value } });
                close(); toast(value ? `Next ID set to ${value}` : 'Next ID reset to the start of the series');
                seriesCache = null; loadSeries();
            } catch (err) { msg.textContent = err.message; msg.style.color = 'var(--red)'; }
        };
        form.onsubmit = (ev) => { ev.preventDefault(); if (lastOk) saveNext(input.value.trim().toUpperCase()); };
        const reset = $('#nextReset');
        if (reset) reset.onclick = () => saveNext(null);
    });

    document.addEventListener('click', async (e) => {
        const view = e.target.closest('[data-series-view]');
        const edit = e.target.closest('[data-series-edit]');
        const del = e.target.closest('[data-series-del]');
        if (view) {
            Object.assign(state, { type: 'all', filter: '', plan: '', series: view.dataset.seriesView, page: 1 });
            show('members');
        } else if (edit) {
            const s = (await getSeries()).series.find(x => x.key === edit.dataset.seriesEdit);
            if (!s) return;
            const v = await modal({
                title: `Edit VM${s.prefix}`,
                message: 'The starting number cannot be changed once created.',
                fields: [
                    { name: 'city', label: 'City / district name *', value: s.city, required: true },
                    { name: 'source', label: 'Lead source', value: s.source || '' }
                ],
                confirmText: 'Save'
            });
            if (!v) return;
            try {
                await api('/series/' + encodeURIComponent(s.key), { method: 'PUT', body: v });
                toast('Series updated'); seriesCache = null; loadSeries();
            } catch (err) { toast(err.message, true); }
        } else if (del) {
            const s = (await getSeries()).series.find(x => x.key === del.dataset.seriesDel);
            if (!s || !(await modal({ title: `Delete VM${s.prefix} (${s.city})?`, message: 'This series has no members, so it can be removed safely.', confirmText: 'Delete', danger: true }))) return;
            try {
                await api('/series/' + encodeURIComponent(s.key), { method: 'DELETE' });
                toast('Series deleted'); seriesCache = null; loadSeries();
            } catch (err) { toast(err.message, true); }
        }
    });

    // ═════════════ Import members ═════════════
    let importToken = null;
    let importBatches = [];

    function updateCustomPrefixPreview() {
        const el = $('#importFormatPreview');
        if (!el) return;
        const raw = ($('#importCustomPrefix')?.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
        if ($('#importCustomPrefix') && $('#importCustomPrefix').value !== raw) $('#importCustomPrefix').value = raw;
        const pref = raw || 'RM';
        el.innerHTML = `Sample Member ID format: <b>${esc(pref)}12345678</b> (Custom prefix + 8-digit unique number)`;
    }

    async function loadImportSeriesOptions() {
        const sel = $('#importSeriesMode');
        if (!sel) return;
        const prevVal = sel.value || 'auto';
        let opts = '<option value="auto">Auto (match District / Unassigned)</option><option value="custom">Custom prefix (e.g. RM, SM, AM)</option>';
        try {
            const d = await api('/series');
            (d.series || []).filter(s => s.active !== false).forEach(s => {
                opts += `<option value="${esc(s.key || s.id)}">${esc(s.city)} (${esc(s.prefix)})</option>`;
            });
        } catch (_) {}
        sel.innerHTML = opts;
        if (Array.from(sel.options).some(o => o.value === prevVal)) sel.value = prevVal;
    }

    async function loadImportHistory() {
        const body = $('#importHistoryBody');
        const undoTop = $('#undoLastImportBtn');
        if (!body) return;
        body.innerHTML = '<div class="loading">Loading…</div>';
        try {
            const d = await api('/import/history');
            importBatches = d.batches || [];
            if (undoTop) undoTop.hidden = !importBatches.length;
            if (!importBatches.length) {
                body.innerHTML = '<div style="font-size:13px;color:var(--muted);padding:6px 0">No recent Excel/CSV import batches yet.</div>';
                return;
            }
            body.innerHTML = `<div style="display:flex;flex-direction:column;gap:8px">${importBatches.map(b => `
                <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:#f9fafb">
                    <div>
                        <div style="font-size:13px;font-weight:600"><i class="fas fa-file-excel" style="color:var(--green);margin-right:6px"></i>${esc(b.fileName || 'Import')}</div>
                        <small style="color:var(--muted)">${b.membersCount || 0} member(s) created · ${fmtDateTime(b.created_at)}${b.created_by ? ' · by ' + esc(b.created_by) : ''}</small>
                    </div>
                    <div style="display:flex;gap:6px">
                        <button class="btn btn-sm" data-goto="members"><i class="fas fa-users"></i> Members</button>
                        <button class="btn btn-sm btn-danger" data-undo-batch="${esc(b.id)}"><i class="fas fa-rotate-left"></i> Undo / Delete Batch</button>
                    </div>
                </div>`).join('')}</div>`;
        } catch (err) {
            body.innerHTML = `<div style="color:var(--red);font-size:13px">${esc(err.message)}</div>`;
        }
    }

    async function undoImportBatch(batch) {
        if (!batch) return;
        const ok = await modal({
            title: `Undo "${batch.fileName}"?`,
            message: `This will permanently delete all <b>${batch.membersCount || 0}</b> member(s) created in this import batch from both the website and Supabase Auth.`,
            confirmText: 'Undo & Delete Members',
            danger: true
        });
        if (!ok) return;
        try {
            const res = await api(`/import/history/${encodeURIComponent(batch.id)}/undo`, { method: 'POST', body: {} });
            toast(`Import undone — removed ${res.removedCount || 0} member(s)`);
            loadImportHistory();
            loadImport();
            refreshCredBadge();
        } catch (err) { toast(err.message, true); }
    }

    async function loadImport() {
        $('#offlineSummary').textContent = 'Loading…';
        loadImportSeriesOptions();
        loadImportHistory();
        try {
            const s = await api('/import/offline-summary');
            const rem = Number(s.remaining ?? s.total ?? 0);
            const act = Number(s.activated ?? 0);
            $('#offlineSummary').innerHTML = `<b>${rem}</b> offline member(s) without a login · ${act} already activated`;
            $('#activateAllBtn').disabled = !rem;
        } catch (err) { $('#offlineSummary').textContent = err.message; }
    }

    async function handleImportFile(file) {
        if (!file) return;
        $('#importFileName').textContent = `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
        const box = $('#importPreview');
        box.hidden = false;
        box.innerHTML = '<div class="loading"><i class="fas fa-spinner fa-spin"></i> Checking the file…</div>';
        box.scrollIntoView({ behavior: 'smooth' });
        try {
            const fd = new FormData();
            fd.append('file', file);
            const mode = $('#importSeriesMode')?.value || 'auto';
            if (mode === 'custom') {
                const cp = ($('#importCustomPrefix')?.value || '').trim().toUpperCase();
                if (!cp) throw new Error('Please enter a Custom Member ID Prefix (e.g. RM) or switch series mode to Auto.');
                fd.append('custom_prefix', cp);
                fd.append('custom_description', ($('#importCustomDesc')?.value || '').trim());
            } else if (mode !== 'auto') {
                fd.append('series_id', mode);
            }

            const r = await fetch('/api/admin/import/preview', { method: 'POST', body: fd, credentials: 'same-origin' });
            if (r.status === 401) return location.replace('/admin/login.html?expired=1');
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'Could not read the file');
            renderPreview(d);
        } catch (err) {
            box.innerHTML = `<div class="empty" style="color:var(--red)"><i class="fas fa-triangle-exclamation"></i> ${esc(err.message)}</div>`;
        }
    }

    $('#importSeriesMode')?.addEventListener('change', (e) => {
        const customBox = $('#importCustomSeriesBox');
        if (customBox) customBox.hidden = e.target.value !== 'custom';
        updateCustomPrefixPreview();
    });
    $('#importCustomPrefix')?.addEventListener('input', updateCustomPrefixPreview);

    const dropZone = $('#importDropZone');
    if (dropZone) {
        dropZone.addEventListener('click', () => $('#importFile')?.click());
        dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.style.borderColor = 'var(--brand)'; dropZone.style.background = '#fdf2f8'; });
        dropZone.addEventListener('dragleave', () => { dropZone.style.borderColor = '#d1d5db'; dropZone.style.background = '#fafafa'; });
        dropZone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropZone.style.borderColor = '#d1d5db';
            dropZone.style.background = '#fafafa';
            const f = e.dataTransfer?.files?.[0];
            if (f) handleImportFile(f);
        });
    }

    $('#importFile').addEventListener('change', (e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (file) handleImportFile(file);
    });

    $('#undoLastImportBtn')?.addEventListener('click', () => {
        if (importBatches[0]) undoImportBatch(importBatches[0]);
    });
    $('#importHistoryBody')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-undo-batch]');
        if (!btn) return;
        const b = importBatches.find(x => String(x.id) === String(btn.dataset.undoBatch));
        if (b) undoImportBatch(b);
    });

    $('#activateAllBtn').onclick = () => offlinePreview(null);

    async function offlinePreview(ids) {
        if (currentView !== 'import') show('import');
        const box = $('#importPreview');
        box.hidden = false;
        box.innerHTML = '<div class="loading"><i class="fas fa-spinner fa-spin"></i> Checking offline members…</div>';
        box.scrollIntoView({ behavior: 'smooth' });
        try {
            renderPreview(await api('/import/offline-preview', { method: 'POST', body: { ids } }));
        } catch (err) {
            box.innerHTML = `<div class="empty" style="color:var(--red)">${esc(err.message)}</div>`;
        }
    }

    function renderPreview(d) {
        importToken = d.token;
        const box = $('#importPreview');
        const seriesPills = Object.entries(d.by_series).map(([k, n]) => `<span class="badge b-blue">${esc(k)}: ${n}</span>`).join(' ');
        box.innerHTML = `
          <div class="panel-head"><h3>Preview — ${esc(d.file)}</h3>
            <div style="display:flex;gap:8px">
              <button class="btn btn-sm" id="cancelImport">Cancel</button>
              <button class="btn btn-sm btn-primary" id="confirmImport" ${d.ready ? '' : 'disabled'}><i class="fas fa-check"></i> <span id="confirmLabel"></span></button>
            </div></div>
          <div class="panel-body" style="background:var(--blue-soft);color:var(--blue);font-size:13px;border-bottom:1px solid var(--line)">
            <i class="fas fa-circle-info"></i> <b>Preview only — nothing has been created yet.</b>
            ${d.file === 'Offline members'
                ? 'These are offline members added by admins. They have a profile on the site but <b>no website login</b>. Clicking the button gives each one a login (mobile number + password 123456) and keeps their current member ID.'
                : 'Check the rows below, then click the button to create the accounts.'}
          </div>
          <div class="summary-row">
            <span class="pill c-gray">Rows: <b>${d.total}</b></span>
            <span class="pill c-green">Ready: <b>${d.ready}</b></span>
            <span class="pill c-red">Will be skipped: <b>${d.skipped}</b></span>
            <span class="pill c-amber">Ready with notes: <b>${d.with_warnings}</b></span>
          </div>
          ${seriesPills ? `<div class="panel-body" style="border-bottom:1px solid var(--line)"><small style="color:var(--muted)">Member ID series:</small> ${seriesPills}</div>` : ''}
          ${d.unknown_columns && d.unknown_columns.length ? `<div class="panel-body warn" style="border-bottom:1px solid var(--line)">Columns not recognised (ignored): ${d.unknown_columns.map(esc).join(', ')}</div>` : ''}
          <div class="toolbar"><div class="seg" id="pvSeg"><button data-f="all" class="active">All</button><button data-f="ok">Ready</button><button data-f="skip">Skipped</button></div>
            <span class="pv-selected" id="pvSelected"></span></div>
          <div class="table-wrap" style="max-height:480px;overflow:auto"><table>
            <thead><tr><th style="width:44px"><label class="pv-check" title="Select all ready rows"><input type="checkbox" id="pvAll" checked></label></th><th>Row</th><th>Name</th><th>Mobile</th><th>Gender</th><th>Member ID</th><th>Result</th></tr></thead>
            <tbody id="pvRows"></tbody></table></div>
          ${d.total > d.rows.length ? `<div class="panel-body"><small>Showing the first ${d.rows.length} rows.</small></div>` : ''}`;
        // Which ready rows will be created (all ticked to start with)
        const readyRows = d.rows.filter(r => r.ok);
        const selected = new Set(readyRows.map(r => r.row));
        const isLogin = d.file === 'Offline members';
        const word = isLogin ? 'login' : 'account';
        const updateSelection = () => {
            const n = selected.size;
            $('#confirmLabel').textContent = `Create ${n} ${word}${n === 1 ? '' : 's'}`;
            $('#confirmImport').disabled = !n;
            $('#pvSelected').innerHTML = readyRows.length ? `<b>${n}</b> of ${readyRows.length} ready rows selected` : '';
            const all = $('#pvAll');
            all.checked = n === readyRows.length && n > 0;
            all.indeterminate = n > 0 && n < readyRows.length;
            all.disabled = !readyRows.length;
        };
        const draw = (f) => {
            const rows = d.rows.filter(r => f === 'all' || (f === 'ok' ? r.ok : !r.ok));
            $('#pvRows').innerHTML = rows.map(r => `<tr class="${r.ok && !selected.has(r.row) ? 'pv-unticked' : ''}">
                <td>${r.ok ? `<label class="pv-check"><input type="checkbox" data-pvrow="${r.row}" ${selected.has(r.row) ? 'checked' : ''}></label>` : ''}</td>
                <td>${r.row}</td><td>${esc(r.name || '—')}</td><td>${esc(r.mobile || '—')}</td><td>${esc(titleCase(r.gender || '—'))}</td>
                <td>${r.ok ? `<code>${esc(r.series.prefix)}</code> <small style="color:var(--muted)">${esc(r.series.label)}</small>` : '—'}</td>
                <td>${r.ok ? '<span class="badge b-green">Ready</span>' : '<span class="badge b-red">Skip</span>'}
                    ${r.reasons.map(x => `<div class="reason">${esc(x)}</div>`).join('')}${r.warnings.map(x => `<div class="warn">${esc(x)}</div>`).join('')}</td></tr>`).join('')
                || '<tr><td colspan="7" class="empty">No rows</td></tr>';
        };
        let currentFilter = 'all';
        draw('all');
        updateSelection();
        $('#pvRows').addEventListener('change', (e) => {
            const cb = e.target.closest('[data-pvrow]');
            if (!cb) return;
            const n = +cb.dataset.pvrow;
            if (cb.checked) selected.add(n); else selected.delete(n);
            cb.closest('tr').classList.toggle('pv-unticked', !cb.checked);
            updateSelection();
        });
        $('#pvAll').addEventListener('change', (e) => {
            selected.clear();
            if (e.target.checked) readyRows.forEach(r => selected.add(r.row));
            draw(currentFilter);
            updateSelection();
        });
        $('#pvSeg').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; $$('#pvSeg button').forEach(x => x.classList.toggle('active', x === b)); currentFilter = b.dataset.f; draw(currentFilter); };
        $('#cancelImport').onclick = () => { box.hidden = true; importToken = null; };
        $('#confirmImport').onclick = async () => {
            const n = selected.size;
            if (!n) return;
            if (!(await modal({ title: `Create ${n} ${word}${n === 1 ? '' : 's'}?`,
                message: `Only the <b>${n}</b> ticked member${n === 1 ? '' : 's'} will get a login with their mobile number and the temporary password <b>123456</b>.` +
                    (n < readyRows.length ? ` The other ${readyRows.length - n} ready row(s) are left as they are — you can activate them later.` : '') + ' Skipped rows are not created.',
                confirmText: `Create ${n}` }))) return;
            try {
                const { job_id } = await api('/import/commit', { method: 'POST', body: { token: importToken, rows: [...selected] } });
                importToken = null;
                trackJob(job_id);
            } catch (err) { toast(err.message, true); }
        };
    }

    async function trackJob(id) {
        const box = $('#importPreview');
        const tick = async () => {
            let j;
            try { j = await api('/import/jobs/' + id); } catch (err) { box.innerHTML = `<div class="empty">${esc(err.message)}</div>`; return; }
            const pct = Math.round((j.done / j.total) * 100);
            if (j.status === 'running') {
                box.innerHTML = `<div class="panel-body"><b>Creating accounts… ${j.done} / ${j.total}</b><div class="progress"><div style="width:${pct}%"></div></div>
                    <small style="color:var(--muted)">You can keep using the admin panel; this continues in the background.</small></div>`;
                return setTimeout(tick, 1500);
            }
            box.innerHTML = `
              <div class="panel-head"><h3><i class="fas fa-circle-check" style="color:var(--green)"></i> Import finished</h3>
                <button class="btn btn-sm btn-wa" data-goto="credentials"><i class="fab fa-whatsapp"></i> Share login details</button></div>
              <div class="summary-row"><span class="pill c-green">Created: <b>${j.created.length}</b></span><span class="pill c-red">Failed: <b>${j.failed.length}</b></span></div>
              ${j.error ? `<div class="panel-body reason">${esc(j.error)}</div>` : ''}
              <div class="table-wrap" style="max-height:420px;overflow:auto"><table>
                <thead><tr><th>Row</th><th>Name</th><th>Mobile</th><th>Result</th></tr></thead><tbody>
                ${j.failed.map(x => `<tr><td>${x.row}</td><td>${esc(x.name)}</td><td>${esc(x.mobile)}</td><td><span class="badge b-red">Failed</span> <span class="reason">${esc(x.error)}</span></td></tr>`).join('')}
                ${j.created.map(x => `<tr><td>${x.row}</td><td>${esc(x.name)}</td><td>${esc(x.mobile)}</td><td><span class="badge b-green">Created</span> <code>${esc(x.member_id)}</code></td></tr>`).join('')}
              </tbody></table></div>`;
            loadImport();
            refreshCredBadge();
        api('/stats').then(s => { updateKycBadge(s.pending_kyc); updateEnquiryBadge(s.new_enquiries); }).catch(() => {});
        api('/packages').then(d => syncPlanConstants(d.packages)).catch(() => {});
        };
        tick();
    }

    // ═════════════ Login credentials (WhatsApp sharing) ═════════════
    const cred = { status: 'pending', search: '', page: 1, rows: [], meta: {} };

    function waText(r, m) {
        const loginId = r.mobile || r.member_id;
        return `Hello ${r.full_name},\n\nWelcome to Vevaha Marumanam! Your profile has been created.\n\n` +
            `Member ID: ${r.member_id}\nLogin ID: ${loginId}\nTemporary password: ${m.default_password}\n\n` +
            `Log in here: ${m.login_url}?u=${encodeURIComponent(loginId)}\n\n` +
            `On your first login you will be asked to create your own password.`;
    }
    function waLink(r, m) {
        const d = digits(r.mobile);
        const num = d.length === 10 ? '91' + d : d;
        return `https://wa.me/${num}?text=${encodeURIComponent(waText(r, m))}`;
    }

    async function refreshCredBadge() {
        try {
            const d = await api('/credentials?status=pending&limit=1');
            const b = $('#credBadge'); b.hidden = !d.counts.pending; b.textContent = d.counts.pending;
        } catch (_) {}
    }

    async function loadCredentials() {
        $$('#credSeg button').forEach(b => b.classList.toggle('active', b.dataset.status === cred.status));
        $('#credSearch').value = cred.search;
        const tbody = $('#credRows');
        tbody.innerHTML = '<tr><td colspan="5" class="loading">Loading…</td></tr>';
        try {
            const d = await api('/credentials?' + new URLSearchParams({ status: cred.status, search: cred.search, page: cred.page, limit: 25 }));
            cred.rows = d.rows; cred.meta = d;
            $('#credCountPending').textContent = `(${d.counts.pending})`;
            $('#credCountChanged').textContent = `(${d.counts.changed})`;
            $('#credCountAll').textContent = `(${d.counts.all})`;
            const b = $('#credBadge'); b.hidden = !d.counts.pending; b.textContent = d.counts.pending;
            $('#credHint').innerHTML = `Members log in at <a href="${esc(d.login_url)}" target="_blank" rel="noopener">${esc(d.login_url)}</a> with their mobile number (or member ID) and temporary password <b>${esc(d.default_password)}</b>. The WhatsApp button disappears once they set their own password.`;
            tbody.innerHTML = d.rows.length ? d.rows.map(r => `<tr>
                <td>${personCell({ ...r, photo: r.photo, age: null })}</td>
                <td><div><i class="fas fa-mobile-screen" style="color:#9ca3af;width:14px"></i> ${esc(r.mobile || '—')}</div>
                    <small style="color:var(--muted)">${esc(r.member_id)}${r.login_email ? ' · ' + esc(r.login_email) : ''}</small></td>
                <td style="white-space:nowrap">${fmtDate(r.imported_at)}<br><small style="color:var(--muted)">${esc(r.source.startsWith('excel:') ? 'Excel: ' + r.source.slice(6) : r.source === 'offline-activation' ? 'Offline activation' : r.source)}</small></td>
                <td>${r.must_change
                    ? `<span class="badge b-amber"><i class="fas fa-key"></i> Default password</span>${r.whatsapp_sent_at ? `<br><small style="color:var(--green)"><i class="fas fa-check"></i> WhatsApp sent ${fmtDate(r.whatsapp_sent_at)}</small>` : ''}`
                    : `<span class="badge b-green"><i class="fas fa-circle-check"></i> Own password set</span>${r.password_changed_at ? `<br><small style="color:var(--muted)">${fmtDate(r.password_changed_at)}</small>` : ''}`}
                    ${r.is_blocked ? '<br><span class="badge b-red">Blocked</span>' : ''}</td>
                <td><div class="actions">
                    ${r.must_change && digits(r.mobile).length >= 10 ? `<a class="btn btn-sm btn-wa" href="${esc(waLink(r, d))}" target="_blank" rel="noopener" data-wa="${esc(r.id)}"><i class="fab fa-whatsapp"></i> ${r.whatsapp_sent_at ? 'Send again' : 'Send login'}</a>
                    <button class="btn btn-sm icon-btn" data-copy="${esc(r.id)}" title="Copy message"><i class="fas fa-copy"></i></button>` : ''}
                    ${!r.must_change ? `<button class="btn btn-sm" data-credreset="${esc(r.id)}" title="Reset to 123456"><i class="fas fa-rotate-left"></i> Reset</button>` : ''}
                    <button class="btn btn-sm icon-btn" data-open="live:${esc(r.id)}" title="View profile"><i class="fas fa-eye"></i></button>
                </div></td></tr>`).join('')
                : `<tr><td colspan="5" class="empty">${cred.status === 'pending' ? 'No accounts are waiting on the default password.' : 'No accounts found.'}</td></tr>`;
            const start = d.total ? (d.page - 1) * d.limit + 1 : 0;
            $('#credPagerInfo').textContent = `Showing ${start}–${Math.min(d.page * d.limit, d.total)} of ${d.total}`;
            $('#credPrev').disabled = d.page <= 1; $('#credNext').disabled = d.page >= d.pages;
        } catch (err) {
            tbody.innerHTML = `<tr><td colspan="5" class="empty">${esc(err.message)}</td></tr>`;
        }
    }

    $('#credSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; cred.status = b.dataset.status; cred.page = 1; loadCredentials(); });
    let credTimer;
    $('#credSearch').addEventListener('input', e => { clearTimeout(credTimer); credTimer = setTimeout(() => { cred.search = e.target.value.trim(); cred.page = 1; loadCredentials(); }, 350); });
    $('#credPrev').onclick = () => { cred.page--; loadCredentials(); };
    $('#credNext').onclick = () => { cred.page++; loadCredentials(); };

    document.addEventListener('click', async (e) => {
        const wa = e.target.closest('[data-wa]');
        const cp = e.target.closest('[data-copy]');
        const rs = e.target.closest('[data-credreset]');
        if (wa) {
            api(`/credentials/${encodeURIComponent(wa.dataset.wa)}/whatsapp-sent`, { method: 'POST', body: {} })
                .then(() => setTimeout(loadCredentials, 1500)).catch(() => {});
        } else if (cp) {
            const r = cred.rows.find(x => x.id === cp.dataset.copy);
            try { await navigator.clipboard.writeText(waText(r, cred.meta)); toast('Message copied'); } catch (_) { toast('Could not copy', true); }
        } else if (rs) {
            const r = cred.rows.find(x => x.id === rs.dataset.credreset);
            if (!(await modal({ title: 'Reset to temporary password?', message: `<b>${esc(r.full_name)}</b>'s password will be set back to <b>123456</b> and they must create a new one at next login.`, confirmText: 'Reset password', danger: true }))) return;
            try { await api(`/credentials/${encodeURIComponent(r.id)}/reset`, { method: 'POST', body: {} }); toast('Password reset to 123456'); cred.status = 'pending'; loadCredentials(); }
            catch (err) { toast(err.message, true); }
        }
    });

    // ═════════════ KYC queue ═════════════
    const kyc = { status: 'pending', search: '', items: [] };
    const REJECT_REASONS = [
        'Document is blurry or unreadable',
        'Name on the document does not match the profile',
        'Date of birth does not match the profile',
        'Document is expired',
        'Document appears edited or invalid',
        'Wrong document uploaded',
        'Photo on the document does not match the profile photo'
    ];
    const CHECK_LABEL = { voter_id: 'Voter ID', pan: 'PAN', driving_license: 'Driving licence', passport: 'Passport' };

    function kycBadge(s) {
        return s === 'verified' ? '<span class="badge b-green"><i class="fas fa-circle-check"></i> Verified</span>'
             : s === 'rejected' ? '<span class="badge b-red"><i class="fas fa-circle-xmark"></i> Rejected</span>'
             : s === 'not_submitted' ? '<span class="badge b-gray">Not submitted</span>'
             : '<span class="badge b-amber"><i class="fas fa-clock"></i> Pending review</span>';
    }

    function kycDocHtml(k, d) {
        const u = safeUrl(d.url);
        const isImg = u && /\.(png|jpe?g|webp|gif|jfif|bmp)(\?|$)/i.test(u);
        const isPdf = u && /\.pdf(\?|$)/i.test(u);
        const thumb = !u ? '<i class="fas fa-hashtag"></i>' : isImg ? `<img src="${esc(u)}" alt="${esc(d.label)}" loading="lazy">` : `<i class="fas ${isPdf ? 'fa-file-pdf' : 'fa-file'}"></i>`;
        const rv = d.review;
        const chk = d.last_check;
        return `<div class="doc ${rv ? (rv.state === 'valid' ? 'doc-ok' : 'doc-bad') : ''}">
            <div class="doc-thumb" ${u ? `data-doc="${esc(u)}" data-label="${esc(d.label)}"` : 'style="cursor:default"'}>${thumb}</div>
            <div class="doc-info"><b>${esc(d.label)}</b>${d.number ? `<small>No: ${esc(String(d.number).replace(/^PASSPORT:/i, ''))}</small>` : ''}
              ${!u && d.path ? '<small style="color:var(--red)">File not found</small>' : ''}
              ${rv ? `<div style="margin-top:4px">${rv.state === 'valid' ? '<span class="badge b-green">Looks valid</span>' : '<span class="badge b-red">Not valid</span>'}${rv.note ? `<small style="display:block;color:var(--red)">${esc(rv.note)}</small>` : ''}</div>` : ''}
              ${chk ? `<div style="margin-top:4px"><span class="badge ${chk.ok ? 'b-green' : 'b-red'}"><i class="fas fa-building-columns"></i> ${chk.ok ? 'Found in records' : 'Not found'}</span>
                 ${chk.name ? `<small style="display:block">Name on record: <b>${esc(chk.name)}</b>${chk.name_match !== null ? ` (${chk.name_match}% match)` : ''}</small>` : ''}<small style="display:block;color:var(--muted)">${fmtDate(chk.at)}</small></div>` : ''}
            </div>
            <div class="doc-actions">
              <button class="btn btn-sm icon-btn" title="Looks valid" data-docrev="valid" data-kid="${esc(k.id)}" data-key="${esc(d.key)}"><i class="fas fa-check" style="color:var(--green)"></i></button>
              <button class="btn btn-sm icon-btn" title="Not valid" data-docrev="invalid" data-kid="${esc(k.id)}" data-key="${esc(d.key)}"><i class="fas fa-xmark" style="color:var(--red)"></i></button>
              ${rv ? `<button class="btn btn-sm icon-btn" title="Clear review" data-docrev="clear" data-kid="${esc(k.id)}" data-key="${esc(d.key)}"><i class="fas fa-eraser"></i></button>` : ''}
              ${d.check_type && d.check_type !== 'aadhaar' ? `<button class="btn btn-sm" title="Check with government records (SurePass)" data-doccheck="${esc(d.key)}" data-kid="${esc(k.id)}"><i class="fas fa-building-columns"></i> Check</button>` : ''}
            </div>
        </div>`;
    }

    async function loadKyc() {
        const list = $('#kycList');
        $$('#kycSeg button').forEach(b => b.classList.toggle('active', b.dataset.status === kyc.status));
        list.innerHTML = '<div class="loading">Loading…</div>';
        try {
            const d = await api('/kyc?' + new URLSearchParams({ status: kyc.status, search: kyc.search }));
            kyc.items = d.items;
            updateKycBadge(d.counts.pending);
            $('#kycCountPending').textContent = `(${d.counts.pending})`;
            $('#kycCountVerified').textContent = `(${d.counts.verified})`;
            $('#kycCountRejected').textContent = `(${d.counts.rejected})`;
            if (!d.items.length) {
                list.innerHTML = `<div class="panel"><div class="empty">${kyc.status === 'pending' ? '<i class="fas fa-circle-check" style="font-size:28px;color:var(--green)"></i><br><br>No profiles are waiting for KYC review.' : 'No members found.'}</div></div>`;
                return;
            }
            list.innerHTML = d.items.map(k => `
              <div class="kyc-card" data-kyc="${esc(k.id)}">
                <div class="kyc-head">
                  <div class="person">${avatar(k.photo, k.full_name)}<div><b>${esc(k.full_name)}</b><small>${[k.member_id, k.gender && titleCase(k.gender), k.age && k.age + ' yrs'].filter(Boolean).map(esc).join(' · ')}</small></div></div>
                  ${kycBadge(k.kyc_status)}
                  <button class="btn btn-sm" data-open="live:${esc(k.id)}"><i class="fas fa-eye"></i> Full profile</button>
                  ${k.kyc_status !== 'rejected' ? '<button class="btn btn-sm btn-danger" data-kyc-act="reject"><i class="fas fa-xmark"></i> Reject</button>' : ''}
                  ${k.kyc_status !== 'verified' ? '<button class="btn btn-sm btn-success" data-kyc-act="approve"><i class="fas fa-check"></i> Approve</button>' : ''}
                  ${k.kyc_status !== 'pending' ? '<button class="btn btn-sm" data-kyc-act="pending" title="Send back to the review queue"><i class="fas fa-rotate-left"></i> Back to pending</button>' : ''}
                </div>
                ${k.kyc_status === 'rejected' && k.reason ? `<div class="no-docs" style="background:var(--red-soft);color:var(--red)"><b>Rejection reason:</b> ${esc(k.reason)}${k.decided_by ? ` <small>— ${esc(k.decided_by)}, ${fmtDateTime(k.decided_at)}</small>` : ''}</div>` : ''}
                <div class="kyc-meta">
                  <span>Registered: <b>${fmtDateTime(k.created_at)}</b></span>
                  ${k.date_of_birth ? `<span>DOB: <b>${esc(fmtDate(k.date_of_birth))}</b></span>` : ''}
                  ${k.marital_status ? `<span>Marital: <b>${esc(k.marital_status)}</b></span>` : ''}
                  ${k.city ? `<span>City: <b>${esc(k.city)}</b></span>` : ''}
                  ${k.phone ? `<span>Phone: <b>${esc(k.phone)}</b></span>` : ''}
                  ${k.email ? `<span>Email: <b>${esc(k.email)}</b></span>` : ''}
                </div>
                ${k.documents.length ? `<div class="docs">${k.documents.map(dd => kycDocHtml(k, dd)).join('')}</div>` : '<div class="no-docs"><i class="fas fa-triangle-exclamation"></i> No proofs uploaded.</div>'}
                ${k.history.length ? `<details class="kyc-history"><summary>Status history (${k.history.length})</summary><ul>${k.history.map(h => `<li>${fmtDateTime(h.at)} — ${kycBadge(h.status === 'verified' ? 'verified' : h.status === 'kyc_rejected' ? 'rejected' : 'pending')} by ${esc(h.by)}${h.reason ? `: <i>${esc(h.reason)}</i>` : ''}</li>`).join('')}</ul></details>` : ''}
              </div>`).join('');
        } catch (err) {
            list.innerHTML = `<div class="panel"><div class="empty">${esc(err.message)}</div></div>`;
        }
    }

    $('#kycSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; kyc.status = b.dataset.status; loadKyc(); });
    let kycTimer;
    $('#kycSearch').addEventListener('input', e => { clearTimeout(kycTimer); kycTimer = setTimeout(() => { kyc.search = e.target.value.trim(); loadKyc(); }, 350); });

    document.addEventListener('click', async (e) => {
        const rev = e.target.closest('[data-docrev]');
        const chk = e.target.closest('[data-doccheck]');
        const act = e.target.closest('[data-kyc-act]');

        if (rev) {
            let body = { key: rev.dataset.key, state: rev.dataset.docrev === 'clear' ? null : rev.dataset.docrev };
            if (body.state === 'invalid') {
                const v = await modal({ title: 'Mark document as not valid', message: 'The member will see this note when asked to upload again.',
                    fields: [{ name: 'note', label: 'What is wrong?', type: 'select', value: REJECT_REASONS[0], options: REJECT_REASONS.map(r => ({ value: r, label: r })) },
                             { name: 'extra', label: 'More detail (optional)' }], confirmText: 'Save', danger: true });
                if (!v) return;
                const card = kyc.items.find(x => x.id === rev.dataset.kid), doc = card && card.documents.find(x => x.key === rev.dataset.key);
                body.note = `${doc ? doc.label + ': ' : ''}${v.note}${v.extra ? ' — ' + v.extra : ''}`;
            }
            try { await api(`/kyc-review/${encodeURIComponent(rev.dataset.kid)}/document`, { method: 'POST', body }); loadKyc(); }
            catch (err) { toast(err.message, true); }
            return;
        }

        if (chk) {
            chk.disabled = true; chk.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
            try {
                const r = await api(`/kyc-review/${encodeURIComponent(chk.dataset.kid)}/check`, { method: 'POST', body: { key: chk.dataset.doccheck } });
                if (!r.configured || !r.supported) { await modal({ title: 'Online check not available', message: esc(r.message), confirmText: 'OK' }); }
                else toast(r.ok ? `Found in records${r.name ? ': ' + r.name + (r.name_match !== null ? ` (${r.name_match}% name match)` : '') : ''}` : r.message, !r.ok);
                loadKyc();
            } catch (err) { toast(err.message, true); chk.disabled = false; chk.innerHTML = '<i class="fas fa-building-columns"></i> Check'; }
            return;
        }

        if (!act) return;
        const card = act.closest('[data-kyc]');
        const id = card.dataset.kyc;
        const k = kyc.items.find(x => x.id === id);
        const name = k ? k.full_name : '';
        try {
            if (act.dataset.kycAct === 'approve') {
                const bad = k ? k.documents.filter(d => d.review && d.review.state === 'invalid').length : 0;
                const msg = `Confirm you have checked the proofs for <b>${esc(name)}</b>. They will get the KYC Verified badge.` +
                    (bad ? `<br><br><span class="reason"><i class="fas fa-triangle-exclamation"></i> ${bad} document(s) are marked as not valid.</span>` : '');
                if (!(await modal({ title: 'Approve KYC?', message: msg, confirmText: 'Approve' }))) return;
                await api(`/kyc/${encodeURIComponent(id)}/approve`, { method: 'POST', body: {} });
                toast('KYC approved');
            } else if (act.dataset.kycAct === 'reject') {
                const notes = k ? k.documents.filter(d => d.review && d.review.state === 'invalid' && d.review.note).map(d => d.review.note) : [];
                const v = await modal({
                    title: 'Reject KYC', message: `Rejecting <b>${esc(name)}</b>. The member will see this reason on their account page.`,
                    fields: [
                        { name: 'preset', label: 'Common reason', type: 'select', value: notes.length ? '__docs' : REJECT_REASONS[0],
                          options: [...(notes.length ? [{ value: '__docs', label: 'Use the document notes below' }] : []), ...REJECT_REASONS.map(r => ({ value: r, label: r })), { value: '', label: 'Other (type below)' }] },
                        { name: 'reason', label: 'Reason shown to the member', type: 'textarea', placeholder: notes.join('; ') || 'Explain what the member needs to fix' }
                    ],
                    confirmText: 'Reject', danger: true
                });
                if (!v) return;
                const reason = v.reason || (v.preset === '__docs' ? notes.join('; ') : v.preset);
                if (!reason) return toast('Please give a reason', true);
                await api(`/kyc/${encodeURIComponent(id)}/reject`, { method: 'POST', body: { reason } });
                toast('KYC rejected');
            } else if (act.dataset.kycAct === 'pending') {
                if (!(await modal({ title: 'Send back to pending?', message: `<b>${esc(name)}</b> will return to the review queue.`, confirmText: 'Move to pending' }))) return;
                await api(`/members/live/${encodeURIComponent(id)}/action`, { method: 'POST', body: { action: 'set_kyc', status: 'pending_verification', reason: 'Moved back to review' } });
                toast('Moved to pending');
            }
            loadKyc();
        } catch (err) { toast(err.message, true); }
    });

    // ═════════════ Payments ledger ═════════════
    const PLAN_PRICE = { silver: 1179, gold: 2359, diamond: 4719, vip: 58999 };
    const PLAN_DAYS = { silver: 30, gold: 90, diamond: 180, vip: 365 };
    const METHOD_LABEL = { cash: 'Cash', upi: 'UPI', card: 'Card', bank_transfer: 'Bank transfer', cheque: 'Cheque', other: 'Other', netbanking: 'Net banking', wallet: 'Wallet', emi: 'EMI' };
    const methodLabel = (m) => METHOD_LABEL[m] || titleCase(m || '—');
    const inr2 = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const pad2 = (n) => String(n).padStart(2, '0');
    const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

    function payBadge(s) {
        const cls = { paid: 'b-green', created: 'b-amber', failed: 'b-red', refunded: 'b-violet' }[s] || 'b-gray';
        const label = { created: 'Not completed' }[s] || titleCase(s || 'unknown');
        return `<span class="badge ${cls}">${esc(label)}</span>`;
    }

    const pay = { tab: 'ledger', page: 1, rows: [] };

    function rangeDates(v) {
        const now = new Date(), y = now.getFullYear(), m = now.getMonth();
        const fyStart = m >= 3 ? y : y - 1;
        switch (v) {
            case 'today': return [ymd(now), ymd(now)];
            case 'this_month': return [ymd(new Date(y, m, 1)), ymd(now)];
            case 'last_month': return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))];
            case 'this_fy': return [`${fyStart}-04-01`, ymd(now)];
            case 'last_fy': return [`${fyStart - 1}-04-01`, `${fyStart}-03-31`];
            case 'custom': return [$('#payFrom').value, $('#payTo').value];
            default: return ['', ''];
        }
    }

    function payParams(extra = {}) {
        const [from, to] = rangeDates($('#payRange').value);
        return new URLSearchParams({ from, to, plan: $('#payPlan').value, status: $('#payStatusF').value, source: $('#paySource').value,
                                     method: $('#payMethod').value, search: $('#paySearch').value.trim(), ...extra });
    }

    async function loadPayments() {
        loadPayStats();
        showPayTab(pay.tab);
    }

    async function loadPayStats() {
        try {
            const r = await api('/ledger/report');
            const card = (label, v, sub, icon, color) => `<div class="stat" style="cursor:default"><div class="stat-top"><div class="stat-label">${label}</div><div class="stat-icon ${color}"><i class="fas ${icon}"></i></div></div><div class="stat-value">${v}</div><div class="stat-sub">${sub}</div></div>`;
            $('#payStats').innerHTML = [
                card('Total revenue (all time)', inr(r.all_time.amount), `${r.all_time.count} paid · GST ${inr(r.all_time.gst)}`, 'fa-indian-rupee-sign', 'c-green'),
                card('This month', inr(r.this_month.amount), `Taxable ${inr(r.this_month.base)} · GST ${inr(r.this_month.gst)}`, 'fa-calendar-day', 'c-blue'),
                card(esc(r.financial_year.label), inr(r.financial_year.amount), `GST ${inr(r.financial_year.gst)}`, 'fa-landmark', 'c-violet'),
                card(`Calendar ${r.year}`, inr(r.year_total.amount), `GST ${inr(r.year_total.gst)}`, 'fa-chart-line', 'c-pink')
            ].join('');
        } catch (err) { $('#payStats').innerHTML = `<div class="empty">${esc(err.message)}</div>`; }
    }

    function showPayTab(tab) {
        pay.tab = tab;
        $$('#payTabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
        ['ledger', 'reports', 'razorpay'].forEach(t => { $('#payTab-' + t).hidden = t !== tab; });
        if (tab === 'ledger') loadLedger();
        if (tab === 'reports') loadReport();
        if (tab === 'razorpay' && !$('#rpFrom').value) { const n = new Date(); $('#rpTo').value = ymd(n); $('#rpFrom').value = ymd(new Date(n.getTime() - 30 * 86400000)); }
    }
    $('#payTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) showPayTab(b.dataset.tab); });

    async function loadLedger() {
        const tbody = $('#payRows');
        tbody.innerHTML = '<tr><td colspan="10" class="loading">Loading…</td></tr>';
        try {
            const d = await api('/ledger?' + payParams({ page: pay.page, limit: 25 }));
            pay.rows = d.rows;
            const cur = $('#payMethod').value;
            $('#payMethod').innerHTML = '<option value="all">All methods</option>' + [...new Set([...Object.keys(METHOD_LABEL), ...d.methods])].map(m => `<option value="${esc(m)}" ${m === cur ? 'selected' : ''}>${esc(methodLabel(m))}</option>`).join('');
            const t = d.totals;
            $('#payTotals').innerHTML = `
                <span class="pill c-gray">Transactions: <b>${t.count}</b> (${t.paid_count} paid)</span>
                <span class="pill c-green">Collected: <b>${inr2(t.amount)}</b></span>
                <span class="pill c-blue">Taxable value: <b>${inr2(t.base)}</b></span>
                <span class="pill c-amber">GST 18%: <b>${inr2(t.gst)}</b> <small>(CGST ${inr2(t.cgst)} + SGST ${inr2(t.sgst)})</small></span>`;
            tbody.innerHTML = d.rows.length ? d.rows.map(r => `<tr>
                <td style="white-space:nowrap">${fmtDateTime(r.created_at)}</td>
                <td>${r.name ? `<b>${esc(r.name)}</b><br><small style="color:var(--muted)">${esc(r.member_id || '')}${r.mobile ? ' · ' + esc(r.mobile) : ''}</small>` : '<small style="color:var(--muted)">Member deleted</small>'}</td>
                <td>${esc(titleCase(r.plan))}</td>
                <td class="num"><b>${inr2(r.amount)}</b></td>
                <td class="num"><small>${inr2(r.base)}<br>+ ${inr2(r.gst)}</small></td>
                <td>${esc(methodLabel(r.method))}<br>${r.source === 'manual' ? '<span class="badge b-amber">Manual</span>' : '<span class="badge b-blue">Razorpay</span>'}</td>
                <td>${payBadge(r.status)}</td>
                <td><small><code>${esc(r.receipt_no || r.payment_id || '—')}</code>${r.source !== 'manual' && r.order_id ? `<br><code>${esc(r.order_id)}</code>` : ''}${r.reference ? `<br>Ref: ${esc(r.reference)}` : ''}</small></td>
                <td style="text-align:center">${r.status === 'paid' ? `<button class="btn btn-sm inv-print-btn" data-invoice="${esc(r.id)}" title="Print / share invoice"><i class="fas fa-print"></i> Print</button>` : '<small style="color:var(--muted)">—</small>'}</td>
                <td><button class="btn btn-sm icon-btn" data-pay="${esc(r.id)}" title="Details"><i class="fas fa-ellipsis"></i></button></td>
              </tr>`).join('') : '<tr><td colspan="10" class="empty">No transactions for these filters.</td></tr>';
            const start = d.total ? (d.page - 1) * d.limit + 1 : 0;
            $('#payPagerInfo').textContent = `Showing ${start}–${Math.min(d.page * d.limit, d.total)} of ${d.total}`;
            $('#payPrev').disabled = d.page <= 1; $('#payNext').disabled = d.page >= d.pages;
        } catch (err) { tbody.innerHTML = `<tr><td colspan="10" class="empty">${esc(err.message)}</td></tr>`; }
    }

    $('#payRange').onchange = () => {
        const custom = $('#payRange').value === 'custom';
        $('#payFrom').hidden = !custom; $('#payTo').hidden = !custom;
        if (!custom || ($('#payFrom').value && $('#payTo').value)) { pay.page = 1; loadLedger(); }
    };
    ['#payFrom', '#payTo', '#payPlan', '#payStatusF', '#paySource', '#payMethod'].forEach(s => $(s).addEventListener('change', () => { pay.page = 1; loadLedger(); }));
    let paySearchTimer;
    $('#paySearch').addEventListener('input', () => { clearTimeout(paySearchTimer); paySearchTimer = setTimeout(() => { pay.page = 1; loadLedger(); }, 350); });
    $('#payPrev').onclick = () => { pay.page--; loadLedger(); };
    $('#payNext').onclick = () => { pay.page++; loadLedger(); };
    $('#payExport').onclick = () => { window.location.href = '/api/admin/ledger/export?' + payParams(); };

    // Invoice for any paid row in the ledger
    document.addEventListener('click', (e) => {
        const b = e.target.closest('[data-invoice]');
        if (!b) return;
        const r = pay.rows.find(x => x.id === b.dataset.invoice);
        if (!r) return;
        openInvoice({ receipt_no: r.receipt_no || r.payment_id || r.id, member: { full_name: r.name, member_id: r.member_id, mobile: r.mobile, city: r.city },
                      plan: r.plan, amount: Number(r.amount), method: r.method, paid_on: r.paid_at || r.created_at, reference: r.reference,
                      received_by: r.received_by, membership: r.membership_applied && r.membership_applied.expiry ? { expiry: r.membership_applied.expiry } : null }, { saved: false });
    });

    // Payment details + status change
    document.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-pay]');
        if (!b) return;
        const r = pay.rows.find(x => x.id === b.dataset.pay);
        if (!r) return;
        const kv = (k, v) => v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '';
        const v = await modal({
            title: 'Payment details',
            message: `<dl class="kv" style="margin:0 -16px">
                ${kv('Member', esc((r.name || '—') + (r.member_id ? ' · ' + r.member_id : '')))}${kv('Date', fmtDateTime(r.created_at))}
                ${kv('Plan', esc(titleCase(r.plan)))}${kv('Amount', inr2(r.amount))}
                ${kv('Taxable value', inr2(r.base))}${kv('GST 18%', `${inr2(r.gst)} (CGST ${inr2(r.cgst)} + SGST ${inr2(r.sgst)})`)}
                ${kv('Method', esc(methodLabel(r.method)))}${kv('Source', r.source === 'manual' ? 'Manual entry' : 'Razorpay')}
                ${kv(r.source === 'manual' ? 'Receipt no.' : 'Payment ID', `<code>${esc(r.receipt_no || r.payment_id || '—')}</code>`)}
                ${r.source !== 'manual' ? kv('Order ID', `<code>${esc(r.order_id || '—')}</code>`) : ''}
                ${kv('Reference', esc(r.reference))}${kv('Received by', esc(r.received_by))}${kv('Entered by', esc(r.entered_by))}${kv('Notes', esc(r.notes))}
                ${r.membership_applied ? kv('Membership set', `${esc(titleCase(r.membership_applied.plan))} until ${fmtDate(r.membership_applied.expiry)}`) : ''}
              </dl>`,
            fields: [
                { name: 'status', label: 'Payment status', type: 'select', value: r.status, options: [
                    { value: 'paid', label: 'Paid' }, { value: 'created', label: 'Not completed' }, { value: 'failed', label: 'Failed' }, { value: 'refunded', label: 'Refunded' }] },
                { name: 'note', label: 'Reason for changing status (kept in the log)', type: 'textarea' }
            ],
            confirmText: 'Save status'
        });
        if (!v || v.status === r.status) return;
        try { await api(`/ledger/${encodeURIComponent(r.id)}/status`, { method: 'POST', body: v }); toast('Status updated'); loadLedger(); loadPayStats(); }
        catch (err) { toast(err.message, true); }
    });

    // Revenue reports
    async function loadReport(year) {
        const body = $('#repBody');
        body.innerHTML = '<div class="loading">Loading…</div>';
        try {
            const r = await api('/ledger/report' + (year ? '?year=' + year : ''));
            $('#repYear').innerHTML = r.years.map(y => `<option ${y === r.year ? 'selected' : ''}>${y}</option>`).join('');
            const max = Math.max(1, ...r.months.map(m => m.amount));
            const mName = (i) => new Date(2000, i, 1).toLocaleDateString('en-IN', { month: 'short' });
            const planRows = Object.entries(r.by_plan).sort((a, b) => b[1].amount - a[1].amount);
            const methodRows = Object.entries(r.by_method).sort((a, b) => b[1].amount - a[1].amount);
            body.innerHTML = `
              <b>Monthly revenue — ${r.year}</b> <span style="color:var(--muted);font-size:12px">(${inr(r.year_total.amount)} total)</span>
              <div class="legend"><span><i style="background:var(--brand)"></i>Razorpay</span><span><i style="background:#f59e0b"></i>Manual</span></div>
              <div class="bars">${r.months.map(m => `<div class="bar-col" title="${mName(m.month - 1)}: ${inr(m.amount)}">
                  <div class="bar" style="height:${(m.razorpay / max) * 100}%"></div><div class="bar manual" style="height:${(m.manual / max) * 100}%;border-radius:${m.razorpay ? '0' : '4px 4px 0 0'}"></div></div>`).join('')}</div>
              <div class="bar-labels">${r.months.map(m => `<span>${mName(m.month - 1)}</span>`).join('')}</div>
              <div class="table-wrap" style="margin-top:18px"><table>
                <thead><tr><th>Month</th><th class="num">Payments</th><th class="num">Razorpay</th><th class="num">Manual</th><th class="num">Taxable value</th><th class="num">GST 18%</th><th class="num">Total</th></tr></thead>
                <tbody>${r.months.map(m => `<tr><td>${mName(m.month - 1)} ${r.year}</td><td class="num">${m.count}</td><td class="num">${inr(m.razorpay)}</td><td class="num">${inr(m.manual)}</td><td class="num">${inr2(m.base)}</td><td class="num">${inr2(m.gst)}</td><td class="num"><b>${inr2(m.amount)}</b></td></tr>`).join('')}
                <tr style="background:var(--brand-soft)"><td><b>Total</b></td><td class="num"><b>${r.months.reduce((a, m) => a + m.count, 0)}</b></td><td></td><td></td><td class="num"><b>${inr2(r.year_total.base)}</b></td><td class="num"><b>${inr2(r.year_total.gst)}</b></td><td class="num"><b>${inr2(r.year_total.amount)}</b></td></tr></tbody>
              </table></div>
              <div class="grid-2">
                <div class="panel"><div class="panel-head"><h3>By plan (${r.year})</h3></div><table><tbody>${planRows.length ? planRows.map(([p, v]) => `<tr><td>${esc(titleCase(p))}</td><td class="num">${v.count}</td><td class="num"><b>${inr(v.amount)}</b></td></tr>`).join('') : '<tr><td class="empty">No payments</td></tr>'}</tbody></table></div>
                <div class="panel"><div class="panel-head"><h3>By payment method (${r.year})</h3></div><table><tbody>${methodRows.length ? methodRows.map(([m, v]) => `<tr><td>${esc(methodLabel(m))}</td><td class="num">${v.count}</td><td class="num"><b>${inr(v.amount)}</b></td></tr>`).join('') : '<tr><td class="empty">No payments</td></tr>'}</tbody></table></div>
              </div>`;
        } catch (err) { body.innerHTML = `<div class="empty">${esc(err.message)}</div>`; }
    }
    $('#repYear').onchange = (e) => loadReport(e.target.value);

    // Razorpay check
    $('#rpCheck').onclick = async () => {
        const body = $('#rpBody');
        body.innerHTML = '<div class="loading"><i class="fas fa-spinner fa-spin"></i> Asking Razorpay…</div>';
        try {
            const d = await api(`/ledger/razorpay?from=${$('#rpFrom').value}&to=${$('#rpTo').value}`);
            if (!d.configured) { body.innerHTML = `<div class="no-docs"><i class="fas fa-key"></i> ${esc(d.message)}</div>`; return; }
            body.innerHTML = `<div class="summary-row"><span class="pill c-gray">On Razorpay: <b>${d.summary.total}</b></span><span class="pill c-green">Captured: <b>${d.summary.captured}</b></span>
                <span class="pill ${d.summary.needs_attention ? 'c-red' : 'c-green'}">Captured but not recorded as paid: <b>${d.summary.needs_attention}</b></span></div>
              <div class="table-wrap"><table><thead><tr><th>Date</th><th>Payment / Order</th><th class="num">Amount</th><th>Method</th><th>Razorpay status</th><th>In database</th><th></th></tr></thead><tbody>
              ${d.rows.map(r => `<tr ${r.needs_attention ? 'style="background:var(--red-soft)"' : ''}><td>${fmtDateTime(r.created_at)}</td>
                <td><small><code>${esc(r.payment_id)}</code><br><code>${esc(r.order_id || '—')}</code></small></td><td class="num">${inr2(r.amount)}</td>
                <td>${esc(methodLabel(r.method))}<br><small style="color:var(--muted)">${esc(r.contact || '')}</small></td><td>${esc(r.status)}</td>
                <td>${r.in_db ? payBadge(r.db_status) + (r.member_id ? `<br><small>${esc(r.member_id)}</small>` : '') : '<span class="badge b-red">Missing</span>'}</td>
                <td>${r.needs_attention ? `<button class="btn btn-sm btn-primary" data-rprecord="${esc(r.payment_id)}">Record</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">No Razorpay payments in this period.</td></tr>'}
              </tbody></table></div>`;
        } catch (err) { body.innerHTML = `<div class="empty" style="color:var(--red)">${esc(err.message)}</div>`; }
    };
    document.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-rprecord]');
        if (!b) return;
        if (!(await modal({ title: 'Record this Razorpay payment?', message: 'It will be saved as paid and the member\'s plan will be activated from today.', confirmText: 'Record payment' }))) return;
        try { await api(`/ledger/razorpay/${encodeURIComponent(b.dataset.rprecord)}/record`, { method: 'POST', body: {} }); toast('Payment recorded'); $('#rpCheck').click(); loadPayStats(); }
        catch (err) { toast(err.message, true); }
    });

    // ── Member picker used by manual payment / membership forms ──
    function memberPicker(root, preset) {
        let chosen = preset || null;
        const box = $('.mp-box', root), list = $('.member-pick', root), input = $('.mp-search', root);
        const showChosen = () => {
            box.innerHTML = chosen ? `<div class="person" style="padding:8px;border:1px solid var(--line);border-radius:8px">${avatar(chosen.profile_picture_url || chosen.photo, chosen.full_name)}
                <div style="flex:1"><b>${esc(chosen.full_name)}</b><small>${esc(chosen.member_id)} · ${esc(chosen.mobile_number || chosen.phone || '')} · current: ${esc(titleCase(chosen.plan_name || 'free'))}${chosen.plan_expiry_date ? ' until ' + fmtDate(chosen.plan_expiry_date) : ''}</small></div>
                ${preset ? '' : '<button type="button" class="btn btn-sm" data-mp-clear>Change</button>'}</div>` : '';
            input.hidden = !!chosen; list.hidden = true;
            const c = $('[data-mp-clear]', box); if (c) c.onclick = () => { chosen = null; showChosen(); input.focus(); };
            root.dispatchEvent(new CustomEvent('member-change', { detail: chosen }));
        };
        let t;
        input.addEventListener('input', () => {
            clearTimeout(t);
            t = setTimeout(async () => {
                const q = input.value.trim();
                if (q.length < 2) { list.hidden = true; return; }
                const { rows } = await api('/ledger/member-search?q=' + encodeURIComponent(q));
                list.hidden = false;
                list.innerHTML = rows.length ? rows.map((m, i) => `<button type="button" data-i="${i}">${avatar(m.profile_picture_url, m.full_name)}<span><b>${esc(m.full_name)}</b><br><small style="color:var(--muted)">${esc(m.member_id)} · ${esc(m.mobile_number || '')} · ${esc(titleCase(m.plan_name || 'free'))}</small></span></button>`).join('')
                    : '<div class="empty" style="padding:14px">No live member found</div>';
                $$('button', list).forEach(b => b.onclick = () => { chosen = rows[+b.dataset.i]; showChosen(); });
            }, 300);
        });
        showChosen();
        return () => chosen;
    }

    const memberPickerHtml = `<div class="field"><label>Member *</label><div class="mp-box"></div>
        <input class="mp-search" type="search" placeholder="Type member ID, mobile number or name…"><div class="member-pick" hidden></div></div>`;
    const durationHtml = (prefix) => `
        <div class="form-2">
          <div class="field"><label>Membership period</label><select name="${prefix}duration">
            <option value="plan">Plan's standard period</option><option value="months">Number of months</option><option value="days">Number of days</option><option value="date">Until a specific date</option></select></div>
          <div class="field" data-dur-value hidden><label data-dur-label>Months</label><input name="${prefix}value" type="number" min="1" value="1"></div>
        </div>
        <div class="field"><label>Period starts</label><select name="${prefix}start">
          <option value="current">After the current plan ends (extend — no days lost)</option><option value="today">From today</option></select></div>`;
    function wireDuration(form, prefix, planSel) {
        const dur = form.elements[prefix + 'duration'], wrap = $('[data-dur-value]', form), lbl = $('[data-dur-label]', form), val = form.elements[prefix + 'value'];
        const sync = () => {
            const d = dur.value;
            wrap.hidden = d === 'plan';
            lbl.textContent = d === 'months' ? 'Months' : d === 'days' ? 'Days' : 'Expiry date';
            val.type = d === 'date' ? 'date' : 'number';
            if (d === 'date' && !/^\d{4}-/.test(val.value)) val.value = '';
            if (d !== 'date' && !/^\d+$/.test(val.value)) val.value = '1';
            const p = planSel && planSel.value;
            dur.options[0].textContent = p && PLAN_DAYS[p] ? `Plan's standard period (${PLAN_DAYS[p]} days)` : "Plan's standard period";
        };
        dur.onchange = sync; if (planSel) planSel.addEventListener('change', sync); sync();
    }

    function openFormModal(html, cls = 'wide') {
        const root = $('#modalRoot');
        root.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><form class="modal-card ${cls}" novalidate>${html}</form></div>`;
        const close = () => { root.innerHTML = ''; };
        $('[data-cancel]', root).onclick = close;
        $('.modal', root).addEventListener('mousedown', e => { if (e.target.classList.contains('modal')) close(); });
        return { form: $('form', root), close };
    }

    // ── Manual payment ──
    function openManualPayment(preset) {
        const today = ymd(new Date());
        const { form, close } = openFormModal(`
          <h3>Manual payment entry</h3>
          <div class="modal-body" style="max-height:70vh;overflow-y:auto">
            <p style="margin:0 0 4px">Record a payment received at the office (cash, UPI, bank transfer…).</p>
            ${memberPickerHtml}
            <div class="form-2">
              <div class="field"><label>Plan *</label><select name="plan">${Object.keys(PLAN_PRICE).map(p => `<option value="${p}">${titleCase(p)} — ₹${PLAN_PRICE[p].toLocaleString('en-IN')}</option>`).join('')}</select></div>
              <div class="field"><label>Amount received (₹, incl. GST) *</label><input name="amount" type="number" min="1" step="0.01" value="${PLAN_PRICE.silver}"></div>
              <div class="field"><label>Payment method *</label><select name="method">${['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other'].map(m => `<option value="${m}">${methodLabel(m)}</option>`).join('')}</select></div>
              <div class="field"><label>Payment date *</label><input name="paid_on" type="date" value="${today}" max="${today}"></div>
              <div class="field"><label>Reference (UPI / cheque / txn no.)</label><input name="reference" maxlength="120"></div>
              <div class="field"><label>Received by</label><input name="received_by" maxlength="80" placeholder="Staff name"></div>
            </div>
            <div class="field"><label>Notes</label><textarea name="notes" rows="2" maxlength="500"></textarea></div>
            <small id="mpGst" style="color:var(--muted)"></small>
            <div class="section" style="margin:14px 0 0;box-shadow:none;border:1px solid var(--line)">
              <h4><label style="display:flex;gap:8px;align-items:center;cursor:pointer"><input type="checkbox" name="apply" checked> Activate / extend the member's plan now</label></h4>
              <div class="panel-body" data-apply-box>${durationHtml('m_')}</div>
            </div>
            <p class="reason" id="mpError" hidden></p>
          </div>
          <div class="modal-foot"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn btn-primary"><i class="fas fa-file-invoice"></i> Save payment &amp; generate invoice</button></div>`);
        const getMember = memberPicker(form, preset);
        const planSel = form.elements.plan, amt = form.elements.amount;
        const gst = () => { const t = Number(amt.value) || 0, base = t / 1.18; $('#mpGst').textContent = `Taxable value ₹${base.toFixed(2)} + GST 18% ₹${(t - base).toFixed(2)} (CGST ₹${((t - base) / 2).toFixed(2)} + SGST ₹${((t - base) / 2).toFixed(2)})`; };
        planSel.onchange = () => { amt.value = PLAN_PRICE[planSel.value]; gst(); };
        amt.oninput = gst; gst();
        form.elements.apply.onchange = (e) => { $('[data-apply-box]', form).hidden = !e.target.checked; };
        wireDuration(form, 'm_', planSel);
        form.onsubmit = async (e) => {
            e.preventDefault();
            const err = $('#mpError', form); err.hidden = true;
            const m = getMember();
            if (!m) { err.textContent = 'Choose the member who paid.'; err.hidden = false; return; }
            const f = form.elements;
            const body = { user_id: m.id, plan: f.plan.value, amount: f.amount.value, method: f.method.value, paid_on: f.paid_on.value,
                           reference: f.reference.value, received_by: f.received_by.value, notes: f.notes.value, apply_membership: f.apply.checked,
                           membership: { duration: f.m_duration.value, value: f.m_value.value, start: f.m_start.value } };
            const btn = $('[type=submit]', form); btn.disabled = true;
            try {
                const r = await api('/ledger/manual', { method: 'POST', body });
                close();
                openInvoice({ receipt_no: r.receipt_no, member: m, plan: body.plan, amount: Number(body.amount), method: body.method, paid_on: body.paid_on,
                              reference: body.reference, received_by: body.received_by, membership: r.membership && r.membership.after });
                toast(`Payment saved · receipt ${r.receipt_no}` + (r.membership && r.membership.after ? ` · ${titleCase(r.membership.after.plan)} until ${fmtDate(r.membership.after.expiry)}` : ''));
                if (r.membership && r.membership.error) toast('Payment saved, but plan not updated: ' + r.membership.error, true);
                if (currentView === 'payments') loadPayments();
            } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
        };
    }

    // ── Invoice (shown after a manual payment): print, PDF, WhatsApp ──
    const COMPANY = {
        name: 'Vevaha Marumanam',
        address: 'TNUHDB Keezhakuppam, Vallam, Panruti Taluk, Cuddalore District, Tamil Nadu – 607103',
        phone: '+91 9487161672', email: 'vevahamatrimonydb@gmail.com'
    };
    function amountInWords(n) {
        const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
        const t = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
        const two = (x) => x < 20 ? a[x] : t[Math.floor(x / 10)] + (x % 10 ? ' ' + a[x % 10] : '');
        const three = (x) => (x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + two(x % 100);
        const words = (x) => {
            if (!x) return 'Zero';
            const parts = []; const cr = Math.floor(x / 1e7), l = Math.floor(x / 1e5) % 100, th = Math.floor(x / 1e3) % 100, r = x % 1000;
            if (cr) parts.push(words(cr) + ' Crore'); if (l) parts.push(two(l) + ' Lakh'); if (th) parts.push(two(th) + ' Thousand'); if (r) parts.push(three(r));
            return parts.join(' ');
        };
        const rupees = Math.floor(n), paise = Math.round((n - rupees) * 100);
        return 'Rupees ' + words(rupees) + (paise ? ' and ' + two(paise) + ' Paise' : '') + ' Only';
    }
    const money = (v) => '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    function invoiceHtml(inv) {
        const m = inv.member || {}, total = inv.amount, base = total / 1.18, tax = total - base, half = tax / 2;
        const mobile = m.mobile_number || m.mobile || '';
        const period = inv.membership && inv.membership.expiry ? `Valid until ${fmtDate(inv.membership.expiry)}` : '';
        return `<div class="inv" id="invoiceDoc">
          <div class="inv-top">
            <div class="inv-brand"><img src="/images/vevaha-logo.png" alt=""><div><b>${COMPANY.name}</b><span>${COMPANY.address}</span><span>${COMPANY.phone} · ${COMPANY.email}</span></div></div>
            <div class="inv-title"><h2>TAX INVOICE</h2><div>Invoice no. <b>${esc(inv.receipt_no)}</b></div><div>Date <b>${fmtDate(inv.paid_on)}</b></div></div>
          </div>
          <div class="inv-parties">
            <div><small>BILLED TO</small><b>${esc(m.full_name || '')}</b><span>Member ID: ${esc(m.member_id || '')}</span>${mobile ? `<span>Mobile: ${esc(mobile)}</span>` : ''}${m.city ? `<span>${esc(m.city)}</span>` : ''}</div>
            <div><small>PAYMENT</small><span>Method: <b class="inv-inline">${esc(methodLabel(inv.method))}</b></span>${inv.reference ? `<span>Reference: ${esc(inv.reference)}</span>` : ''}${inv.received_by ? `<span>Received by: ${esc(inv.received_by)}</span>` : ''}<span class="inv-paid">PAID</span></div>
          </div>
          <table class="inv-table"><thead><tr><th>#</th><th>Description</th><th>SAC</th><th style="text-align:right">Amount</th></tr></thead>
            <tbody><tr><td>1</td><td><b>${esc(titleCase(inv.plan))} membership plan</b>${period ? `<br><small>${period}</small>` : ''}</td><td>998599</td><td style="text-align:right">${money(base)}</td></tr></tbody></table>
          <div class="inv-sum">
            <div><span>Taxable value</span><b>${money(base)}</b></div>
            <div><span>CGST @ 9%</span><b>${money(half)}</b></div>
            <div><span>SGST @ 9%</span><b>${money(half)}</b></div>
            <div class="inv-total"><span>Total paid</span><b>${money(total)}</b></div>
          </div>
          <p class="inv-words">${amountInWords(Math.round(total * 100) / 100)}</p>
          <p class="inv-foot">Thank you for choosing ${COMPANY.name}. This is a computer-generated invoice and does not need a signature.</p>
        </div>`;
    }
    let html2pdfLoading = null;
    function loadHtml2pdf() {
        if (window.html2pdf) return Promise.resolve();
        return html2pdfLoading || (html2pdfLoading = new Promise((ok, bad) => {
            const s = document.createElement('script');
            s.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
            s.onload = ok; s.onerror = () => { html2pdfLoading = null; bad(new Error('Could not load the PDF tool — check the internet connection')); };
            document.head.appendChild(s);
        }));
    }
    async function invoicePdf(el, fileName) {
        await loadHtml2pdf();
        return window.html2pdf().set({ margin: 8, filename: fileName, image: { type: 'jpeg', quality: 0.95 }, html2canvas: { scale: 2, useCORS: true },
                                       jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' } }).from(el).outputPdf('blob');
    }
    function openInvoice(inv, opts = {}) {
        const fileName = `Invoice-${inv.receipt_no}.pdf`;
        const m = inv.member || {}, mobile = m.mobile_number || m.mobile || '';
        const { form } = openFormModal(`
          <h3>${opts.saved === false ? '<i class="fas fa-file-invoice" style="color:var(--brand)"></i> Invoice' : '<i class="fas fa-circle-check" style="color:var(--green)"></i> Payment saved — invoice ready'}</h3>
          <div class="modal-body inv-scroll">${invoiceHtml(inv)}</div>
          <div class="modal-foot inv-actions">
            <button type="button" class="btn" data-cancel>Close</button>
            <button type="button" class="btn" data-inv="pdf"><i class="fas fa-file-pdf" style="color:#dc2626"></i> Download PDF</button>
            <button type="button" class="btn" data-inv="print"><i class="fas fa-print"></i> Print</button>
            <button type="button" class="btn btn-wa" data-inv="wa"><i class="fab fa-whatsapp"></i> Share on WhatsApp</button>
          </div>`, 'wide inv-modal');
        form.onsubmit = (e) => e.preventDefault();
        const doc = $('#invoiceDoc', form);
        const busy = (b, on, label) => { b.disabled = on; if (on) { b.dataset.html = b.innerHTML; b.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ' + label; } else if (b.dataset.html) b.innerHTML = b.dataset.html; };
        const download = (blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fileName; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
        $('[data-inv="print"]', form).onclick = () => {
            const css = [...document.querySelectorAll('link[rel=stylesheet]')].map(l => `<link rel="stylesheet" href="${l.href}">`).join('');
            const w = window.open('', '_blank', 'width=900,height=1000');
            if (!w) return toast('Allow pop-ups to print the invoice', true);
            w.document.write(`<!doctype html><html><head><title>${fileName}</title>${css}<style>body{background:#fff;margin:0;padding:20px}.inv{box-shadow:none;border:0}</style></head><body>${doc.outerHTML}</body></html>`);
            w.document.close();
            w.onload = () => { w.focus(); w.print(); };
        };
        $('[data-inv="pdf"]', form).onclick = async (e) => {
            const b = e.currentTarget; busy(b, true, 'Making PDF…');
            try { download(await invoicePdf(doc, fileName)); } catch (ex) { toast(ex.message, true); }
            busy(b, false);
        };
        $('[data-inv="wa"]', form).onclick = async (e) => {
            const b = e.currentTarget; busy(b, true, 'Preparing…');
            const text = `Hello ${m.full_name || ''}, thank you for your payment of ${money(inv.amount)} for the ${titleCase(inv.plan)} plan at ${COMPANY.name}. Invoice no. ${inv.receipt_no}.`;
            try {
                const blob = await invoicePdf(doc, fileName);
                const file = new File([blob], fileName, { type: 'application/pdf' });
                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    // One click: the device share sheet opens with the PDF attached — pick WhatsApp
                    try { await navigator.share({ files: [file], title: fileName, text }); } catch (err) { if (err.name !== 'AbortError') throw err; }
                } else {
                    // Browser cannot attach files: download the PDF and open the member's WhatsApp chat
                    download(blob);
                    const wa = waLinkFor(mobile, text + ' Please find the invoice PDF attached.');
                    if (wa) window.open(wa, '_blank', 'noopener');
                    toast('PDF downloaded — attach it in the WhatsApp chat that just opened');
                }
            } catch (ex) { toast(ex.message, true); }
            busy(b, false);
        };
    }

    // ── Membership upgrade / extension (no payment) ──
    function openMembershipModal(preset) {
        const { form, close } = openFormModal(`
          <h3>Upgrade / extend membership</h3>
          <div class="modal-body" style="max-height:70vh;overflow-y:auto">
            <p style="margin:0 0 4px">Change a member's plan or extend their period without recording a payment. Use <b>Manual payment</b> if money was received.</p>
            ${memberPickerHtml}
            <div class="field"><label>New plan *</label><select name="plan">${['silver', 'gold', 'diamond', 'vip', 'free'].map(p => `<option value="${p}">${titleCase(p)}${p === 'free' ? ' (remove paid plan)' : ''}</option>`).join('')}</select></div>
            <div data-dur-box>${durationHtml('')}</div>
            <div class="field"><label>Reason (kept in the admin log)</label><input name="reason" maxlength="200" placeholder="e.g. Complimentary extension, plan upgrade request"></div>
            <div class="no-docs" id="msPreview" style="margin:12px 0 0;background:var(--blue-soft);color:var(--blue)"></div>
            <p class="reason" id="msError" hidden></p>
          </div>
          <div class="modal-foot"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn btn-primary"><i class="fas fa-check"></i> Apply</button></div>`);
        const getMember = memberPicker(form, preset);
        const f = form.elements;
        wireDuration(form, '', f.plan);
        const preview = () => {
            const m = getMember(), p = f.plan.value, box = $('#msPreview', form);
            $('[data-dur-box]', form).hidden = p === 'free';
            if (!m) { box.textContent = 'Choose a member to see the result.'; return; }
            if (p === 'free') { box.innerHTML = `${esc(m.full_name)} will move to the <b>Free</b> plan immediately.`; return; }
            const now = new Date(), cur = m.plan_expiry_date ? new Date(m.plan_expiry_date) : null;
            let base = f.start.value === 'current' && cur && cur > now ? new Date(cur) : new Date(now), exp;
            const v = parseInt(f.value.value, 10);
            if (f.duration.value === 'date') exp = f.value.value ? new Date(f.value.value + 'T23:59:59') : null;
            else if (f.duration.value === 'months') { exp = new Date(base); exp.setMonth(exp.getMonth() + (v || 0)); }
            else if (f.duration.value === 'days') { exp = new Date(base); exp.setDate(exp.getDate() + (v || 0)); }
            else { exp = new Date(base); exp.setDate(exp.getDate() + PLAN_DAYS[p]); }
            box.innerHTML = `Now: <b>${esc(titleCase(m.plan_name || 'free'))}</b>${cur ? ' until ' + fmtDate(cur) : ''} → After: <b>${esc(titleCase(p))}</b> until <b>${exp ? fmtDate(exp) : '—'}</b>`;
        };
        form.addEventListener('change', preview); form.addEventListener('input', preview); form.addEventListener('member-change', preview); preview();
        form.onsubmit = async (e) => {
            e.preventDefault();
            const err = $('#msError', form); err.hidden = true;
            const m = getMember();
            if (!m) { err.textContent = 'Choose the member.'; err.hidden = false; return; }
            try {
                const r = await api(`/membership/${encodeURIComponent(m.id)}`, { method: 'POST', body: { plan: f.plan.value, duration: f.duration.value, value: f.value.value, start: f.start.value, reason: f.reason.value } });
                close();
                toast(r.after.plan === 'free' ? 'Moved to Free plan' : `${titleCase(r.after.plan)} until ${fmtDate(r.after.expiry)}`);
                if (drawerMember && String(drawerMember.id) === String(m.id)) openMember('live', m.id);
                show(currentView);
            } catch (ex) { err.textContent = ex.message; err.hidden = false; }
        };
    }

    $('#manualPayBtn').onclick = () => openManualPayment(null);
    $('#membershipBtn').onclick = () => openMembershipModal(null);


    // ═════════════ Dashboard insights ═════════════
    const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)'];
    const shortDay = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    const shortMonth = (m) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short' });
    const compactInr = (n) => n >= 100000 ? '₹' + (n / 100000).toFixed(n % 100000 ? 1 : 0) + 'L' : n >= 1000 ? '₹' + (n / 1000).toFixed(n % 1000 ? 1 : 0) + 'k' : '₹' + n;

    /** A "nice" axis maximum and 3 ticks above zero. */
    function niceTicks(max) {
        if (max <= 0) return [1, 2, 3].map(x => x);
        const raw = max / 3, mag = Math.pow(10, Math.floor(Math.log10(raw)));
        const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || 10 * mag;
        return [1, 2, 3].map(i => +(step * i).toFixed(6));
    }

    /**
     * Vertical bar chart (stacked when several keys). Returns HTML; hover shows a tooltip.
     * rows: [{label, values:[…], tip}], keys: series colours in order
     */
    function barChart(rows, colors, { yFormat = (v) => v, height = 180, labelEvery = 1 } = {}) {
        const W = 720, H = height, L = 42, B = 22, T = 8;
        const totals = rows.map(r => r.values.reduce((a, b) => a + b, 0));
        const ticks = niceTicks(Math.max(...totals, 0));
        const top = ticks[ticks.length - 1];
        const plotW = W - L, plotH = H - B - T;
        const slot = plotW / rows.length, bw = Math.max(4, Math.min(28, slot * 0.62));
        const y = (v) => T + plotH - (v / top) * plotH;
        let svg = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
        svg += `<line class="gridline" x1="${L}" x2="${W}" y1="${y(0)}" y2="${y(0)}" style="stroke:#d1d5db"/>`;
        ticks.forEach(t => { svg += `<line class="gridline" x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${esc(yFormat(t))}</text>`; });
        rows.forEach((r, i) => {
            const cx = L + slot * i + slot / 2, x = cx - bw / 2;
            let acc = 0;
            const segs = r.values.map((v, k) => ({ v, k })).filter(s => s.v > 0);
            segs.forEach((s, j) => {
                const y1 = y(acc + s.v), y0 = y(acc), h = Math.max(0, y0 - y1 - (j > 0 ? 2 : 0));
                const isTop = j === segs.length - 1, rr = Math.min(4, h, bw / 2);
                svg += isTop
                    ? `<path d="M${x},${y1 + h} V${y1 + rr} Q${x},${y1} ${x + rr},${y1} H${x + bw - rr} Q${x + bw},${y1} ${x + bw},${y1 + rr} V${y1 + h} Z" fill="${colors[s.k]}"/>`
                    : `<rect x="${x}" y="${y1}" width="${bw}" height="${h}" fill="${colors[s.k]}"/>`;
                acc += s.v;
            });
            if (i % labelEvery === 0 || i === rows.length - 1) svg += `<text class="axis" x="${cx}" y="${H - 6}" text-anchor="middle">${esc(r.label)}</text>`;
            svg += `<rect x="${L + slot * i}" y="${T}" width="${slot}" height="${plotH}" fill="transparent" data-tip="${esc(r.tip)}" data-tx="${cx / W}" data-ty="${y(totals[i]) / H}"/>`;
        });
        return svg + '</svg>';
    }

    // One tooltip handler for every dashboard chart
    document.addEventListener('mousemove', (e) => {
        const t = e.target.closest && e.target.closest('[data-tip]');
        const wrap = t && t.closest('.chart-wrap');
        $$('.chart-tip').forEach(x => { if (!wrap || x.parentNode !== wrap) x.remove(); });
        if (!t || !wrap) return;
        let tip = $('.chart-tip', wrap);
        if (!tip) { tip = document.createElement('div'); tip.className = 'chart-tip'; wrap.appendChild(tip); }
        tip.innerHTML = t.dataset.tip;
        const svg = wrap.querySelector('svg').getBoundingClientRect(), box = wrap.getBoundingClientRect();
        tip.style.left = (svg.left - box.left + svg.width * +t.dataset.tx) + 'px';
        tip.style.top = (svg.top - box.top + svg.height * +t.dataset.ty) + 'px';
    });

    function waLinkFor(mobile, text) {
        const d = digits(mobile);
        if (d.length < 10) return '';
        return `https://wa.me/${d.length === 10 ? '91' + d : d}?text=${encodeURIComponent(text)}`;
    }

    // ── Short lists with "View more" ──
    const DASH_LIMIT = 5;
    const fullLists = {}; // id -> { title, rows, render, wrapStart, wrapEnd, search }

    /**
     * Render the first DASH_LIMIT rows into #id; if there are more, add a "View more (N)" button
     * that opens all rows in a large panel on the same page.
     * opts: { title, render(row) → html, empty, wrapStart/wrapEnd (e.g. table tags), search(row) → text }
     */
    function limitedList(id, rows, opts) {
        const el = document.getElementById(id);
        if (!el) return;
        fullLists[id] = { ...opts, rows };
        if (!rows.length) { el.innerHTML = (opts.before || '') + `<div class="empty" style="padding:24px">${opts.empty}</div>`; return; }
        const ws = opts.wrapStart || '', we = opts.wrapEnd || '';
        el.innerHTML = (opts.before || '') + ws + rows.slice(0, DASH_LIMIT).map(opts.render).join('') + we +
            (rows.length > DASH_LIMIT ? `<div class="view-more"><button class="btn btn-sm" data-viewmore="${id}">View more (${rows.length}) <i class="fas fa-up-right-and-down-left-from-center"></i></button></div>` : '');
    }

    function openListPanel(id) {
        const L = fullLists[id];
        if (!L) return;
        const root = $('#drawerRoot');
        root.innerHTML = `<div class="overlay"></div><div class="list-panel" role="dialog" aria-modal="true">
            <div class="list-panel-head"><h3>${esc(L.title)} <span class="badge b-gray">${L.rows.length}</span></h3>
              ${L.search ? '<input type="search" id="lpSearch" placeholder="Search…">' : ''}
              <button class="btn btn-ghost icon-btn" data-close aria-label="Close"><i class="fas fa-xmark"></i></button></div>
            <div class="list-panel-body" id="lpBody"></div></div>`;
        const draw = (q) => {
            const rows = q ? L.rows.filter(r => String(L.search(r) || '').toLowerCase().includes(q)) : L.rows;
            $('#lpBody').innerHTML = rows.length ? (L.wrapStart || '') + rows.map(L.render).join('') + (L.wrapEnd || '') : '<div class="empty">No matches.</div>';
        };
        draw('');
        const close = () => { root.innerHTML = ''; };
        $('.overlay', root).onclick = close;
        $('[data-close]', root).onclick = close;
        const sb = $('#lpSearch');
        if (sb) { sb.oninput = () => draw(sb.value.trim().toLowerCase()); sb.focus(); }
    }
    document.addEventListener('click', (e) => {
        const b = e.target.closest('[data-viewmore]');
        if (b) openListPanel(b.dataset.viewmore);
        // (a profile opened from the big panel replaces it in #drawerRoot; going to another page closes it)
        if (e.target.closest('.list-panel [data-goto]')) $('#drawerRoot').innerHTML = '';
    });

    async function loadInsights() {
        let d;
        try { d = await api('/dashboard-insights' + (window.__dashFresh ? '?fresh=1' : '')); window.__dashFresh = false; }
        catch (err) { ['dashExpiring', 'dashCheckouts', 'dashFirstLogin', 'dashRegChart', 'dashRevChart', 'dashPlanMix', 'dashSeries', 'dashActivity', 'dashAudit'].forEach(id => { const el = $('#' + id); if (el) el.innerHTML = `<div class="empty">${esc(err.message)}</div>`; }); return; }
        const empty = (t) => `<div class="empty" style="padding:24px">${t}</div>`;

        // 1. Expiring plans
        $('#dashExpiringBadge').textContent = `${d.expiring.within7} in 7 days · ${d.expiring.within30} in 30 days`;
        limitedList('dashExpiring', d.expiring.rows, { title: 'Plans expiring in the next 30 days', empty: 'No paid plans end in the next 30 days.',
            search: r => [r.full_name, r.member_id, r.mobile, r.plan].join(' '), render: r => {
            const wa = waLinkFor(r.mobile, `Hello ${r.full_name}, your Vevaha Marumanam ${titleCase(r.plan)} plan ends on ${fmtDate(r.expiry)}. Renew now to keep your contacts, messages and visibility: ${location.origin}/membership.html`);
            return `<div class="mini-row">${personCell({ ...r, age: null })}
                <span class="badge b-violet">${esc(titleCase(r.plan))}</span>
                <span class="chip-days ${r.days_left <= 7 ? 'b-red' : 'b-amber'}">${r.days_left === 0 ? 'Today' : r.days_left + ' days'}</span>
                ${wa ? `<a class="btn btn-sm btn-wa icon-btn" href="${esc(wa)}" target="_blank" rel="noopener" title="Send renewal reminder"><i class="fab fa-whatsapp"></i></a>` : ''}
                <button class="btn btn-sm icon-btn" data-open="live:${esc(r.id)}" title="View"><i class="fas fa-eye"></i></button></div>`;
        } });

        // 3. Incomplete checkouts
        $('#dashCheckoutsBadge').textContent = d.checkouts.count ? `${d.checkouts.count} · ${inr(d.checkouts.value)}` : '';
        limitedList('dashCheckouts', d.checkouts.rows, { title: 'Incomplete checkouts (last 30 days)', empty: 'Nobody left a payment unfinished in the last 30 days.',
            search: r => [r.full_name, r.member_id, r.mobile, r.plan].join(' '), render: r => {
            const wa = waLinkFor(r.mobile, `Hello ${r.full_name}, we noticed your ${titleCase(r.plan)} plan payment on Vevaha Marumanam was not completed. Need help? Reply here or complete it at ${location.origin}/membership.html`);
            return `<div class="mini-row">${personCell({ ...r, age: null })}
                <span>${esc(titleCase(r.plan))} · <b>${inr(r.amount)}</b><br><small style="color:var(--muted)">${fmtDateTime(r.at)}</small></span>
                ${r.mobile ? `<a class="btn btn-sm icon-btn" href="tel:${esc(digits(r.mobile))}" title="Call"><i class="fas fa-phone"></i></a>` : ''}
                ${wa ? `<a class="btn btn-sm btn-wa icon-btn" href="${esc(wa)}" target="_blank" rel="noopener" title="WhatsApp"><i class="fab fa-whatsapp"></i></a>` : ''}</div>`;
        } });

        // 2. First login
        limitedList('dashFirstLogin', d.first_login.rows, { title: 'Login details not sent yet', empty: 'Everyone has been sent their login details.',
            search: r => [r.full_name, r.member_id, r.mobile].join(' '),
            render: r => `<div class="mini-row">${personCell({ ...r, age: null })}<button class="btn btn-sm btn-wa" data-goto="credentials"><i class="fab fa-whatsapp"></i> Send</button></div>`,
            before: `<div class="tiles">
              <div class="tile"><b>${d.first_login.waiting}</b><small>Imported accounts still on password 123456</small></div>
              <div class="tile"><b style="color:${d.first_login.not_sent ? 'var(--red)' : 'inherit'}">${d.first_login.not_sent}</b><small>Login details not sent on WhatsApp yet</small></div></div>` });

        // 5. Registrations chart (stacked: online / added by admin or import / offline)
        const regTotal = d.registrations.reduce((a, r) => a + r.online + r.admin + r.offline, 0);
        $('#regTotal').textContent = `${regTotal} in 30 days`;
        $('#dashRegChart').innerHTML = `<div class="chart-legend"><span><i style="background:var(--series-1)"></i>Online sign-up</span><span><i style="background:var(--series-2)"></i>Added by admin / import</span><span><i style="background:var(--series-3)"></i>Offline member</span></div>` +
            barChart(d.registrations.map(r => ({
                label: shortDay(r.day), values: [r.online, r.admin, r.offline],
                tip: `<b>${shortDay(r.day)}</b><br>Online: ${r.online}<br>Admin / import: ${r.admin}<br>Offline: ${r.offline}`
            })), SERIES, { labelEvery: 7 });

        // 5b. Joining summary (from the same 30 days of data)
        {
            const R = d.registrations, sum = (a, k) => a.reduce((t, r) => t + (k ? r[k] : r.online + r.admin + r.offline), 0);
            const today = R.length ? sum(R.slice(-1)) : 0, week = sum(R.slice(-7)), lastWeek = sum(R.slice(-14, -7));
            const best = R.reduce((b, r) => { const t = r.online + r.admin + r.offline; return t > b.t ? { t, day: r.day } : b; }, { t: 0, day: null });
            const diff = week - lastWeek;
            const trend = diff > 0 ? `<span class="js-trend up"><i class="fas fa-arrow-trend-up"></i> ${diff} more than last week</span>`
                : diff < 0 ? `<span class="js-trend down"><i class="fas fa-arrow-trend-down"></i> ${-diff} fewer than last week</span>`
                : '<span class="js-trend same"><i class="fas fa-equals"></i> Same as last week</span>';
            const tile = (icon, tone, label, val) => `<div class="js-tile" style="--t:${tone}"><i class="fas ${icon}"></i><div><b>${val}</b><span>${label}</span></div></div>`;
            $('#dashRegSummary').innerHTML = `<div class="js-grid">
                ${tile('fa-globe', 'var(--series-1)', 'Online sign-ups', sum(R, 'online'))}
                ${tile('fa-user-gear', 'var(--series-2)', 'Added by admin / import', sum(R, 'admin'))}
                ${tile('fa-address-book', 'var(--series-3)', 'Offline members', sum(R, 'offline'))}
                ${tile('fa-calendar-day', '#7c3aed', 'Joined today', today)}
              </div>
              <div class="js-week"><div><b>${week}</b> joined in the last 7 days</div>${trend}</div>
              <div class="js-best"><i class="fas fa-trophy"></i> Busiest day: <b>${best.day ? shortDay(best.day) + ' — ' + best.t + ' member' + (best.t === 1 ? '' : 's') : 'none yet'}</b></div>`;
        }

        // 6. Revenue chart
        const revTotal = d.revenue.reduce((a, r) => a + r.total, 0);
        $('#dashRevChart').innerHTML = `<div class="chart-wrap"><div class="chart-legend"><span style="color:var(--muted)">${inr(revTotal)} in 12 months</span></div>` +
            barChart(d.revenue.map(r => ({
                label: shortMonth(r.month), values: [r.total],
                tip: `<b>${new Date(r.month + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</b><br>${inr(r.total)} · ${r.count} payment(s)` +
                     Object.entries(r.by_plan).map(([p, v]) => `<br>${esc(titleCase(p))}: ${inr(v)}`).join('')
            })), [SERIES[0]], { yFormat: compactInr, height: 200 }) + '</div>';

        // 7. Plan mix
        const mix = [['free', 'Free'], ['silver', 'Silver'], ['gold', 'Gold'], ['diamond', 'Diamond'], ['vip', 'VIP'], ['expired', 'Plan expired']];
        const mixMax = Math.max(1, ...mix.map(([k]) => d.plan_mix[k]));
        $('#dashPlanMix').innerHTML = '<div style="padding:8px 0">' + mix.map(([k, l]) => `<div class="hbar"><span>${l}</span>
            <div class="track"><div class="fill" style="width:${d.plan_mix[k] / mixMax * 100}%;background:${k === 'expired' ? '#9ca3af' : 'var(--series-1)'}"></div></div>
            <span class="num">${d.plan_mix[k]}</span></div>`).join('') + '</div>';

        // 8. Members by city / series (live + offline, stacked)
        const sMax = Math.max(1, ...d.by_series.map(s => s.live + s.offline));
        limitedList('dashSeries', d.by_series, { title: 'Members by city / series', empty: 'No members yet.', search: s => s.prefix + ' ' + s.label,
            wrapStart: `<div style="padding:8px 0"><div class="chart-legend" style="padding:0 18px"><span><i style="background:var(--series-1)"></i>Live</span><span><i style="background:var(--series-2)"></i>Offline</span></div>`, wrapEnd: '</div>',
            render: s => `<div class="hbar" title="${esc(s.label)}: ${s.live} live, ${s.offline} offline"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.prefix ? s.prefix + ' ' : '')}${esc(s.label)}</span>
                <div class="track" style="background:transparent">${s.live ? `<div class="fill" style="width:${s.live / sMax * 100}%;background:var(--series-1);border-radius:${s.offline ? '0' : '0 4px 4px 0'}"></div>` : ''}${s.offline ? `<div class="fill" style="width:${s.offline / sMax * 100}%;background:var(--series-2)"></div>` : ''}</div>
                <span class="num">${s.live + s.offline}</span></div>` });

        // 10 + 11. Activity tiles
        const it = d.interests, rate = it.total ? Math.round(it.accepted / it.total * 100) : 0;
        $('#dashActivity').innerHTML = `<div class="tiles">
            <div class="tile"><b>${d.activity.online_24h}</b><small>Members online in the last 24 hours</small></div>
            <div class="tile"><b>${d.activity.active_7d}</b><small>Active in the last 7 days (of ${d.activity.total})</small></div>
            <div class="tile"><b>${it.total}</b><small>Interest requests sent this week</small></div>
            <div class="tile"><b>${it.accepted} <small>(${rate}%)</small></b><small>Accepted · ${it.pending} pending · ${it.declined} declined</small></div></div>`;

        // 9. Recent admin activity
        const verb = (a) => titleCase(String(a || '').replace(/^member_/, '').replace(/_/g, ' '));
        limitedList('dashAudit', d.audit, { title: 'Recent admin activity', empty: 'No admin actions logged yet.',
            search: a => [a.admin, a.action, a.member_id, a.detail].join(' '),
            wrapStart: '<div class="table-wrap"><table><tbody>', wrapEnd: '</tbody></table></div>', render: a => `<tr>
            <td style="white-space:nowrap;color:var(--muted)">${fmtDateTime(a.at)}</td><td>${esc(a.admin || '—')}</td>
            <td><b>${esc(verb(a.action))}</b>${a.member_id ? ` · <code>${esc(a.member_id)}</code>` : ''}${a.detail ? ` <small style="color:var(--muted)">${esc(String(a.detail).slice(0, 60))}</small>` : ''}</td></tr>` });
    }

    // Quick actions row
    document.addEventListener('click', (e) => {
        const b = e.target.closest('[data-qa-dash]');
        if (!b) return;
        const a = b.dataset.qaDash;
        if (a === 'add') { state.type = 'live'; show('members'); $('#addMemberBtn').click(); }
        if (a === 'payment') openManualPayment(null);
        if (a === 'membership') openMembershipModal(null);
        if (a === 'import') show('import');
        if (a === 'kyc') show('kyc');
    });

    // ═════════════ Customer Enquiries ═════════════
    const enqState = { status: 'all', search: '', page: 1, limit: 20, items: [], total: 0, counts: {} };

    const SUBJECT_NAMES = {
        'profile-help': 'Profile Help & Support',
        'membership': 'Membership & Billing',
        'verification': 'ID Verification Queries',
        'technical': 'Technical Issues',
        'partnership': 'Business Partnership',
        'other': 'Other Inquiries'
    };

    function enqBadge(st) {
        if (st === 'resolved') return '<span class="badge b-green"><i class="fas fa-check-circle"></i> Resolved</span>';
        if (st === 'in_progress') return '<span class="badge b-blue"><i class="fas fa-spinner"></i> In Progress</span>';
        if (st === 'closed') return '<span class="badge b-gray"><i class="fas fa-archive"></i> Closed</span>';
        return '<span class="badge b-amber"><i class="fas fa-clock"></i> New</span>';
    }

    async function loadEnquiries() {
        const tbody = $('#enquiryRows');
        if (!tbody) return;
        tbody.innerHTML = '<tr><td colspan="7" class="loading">Loading enquiries…</td></tr>';

        try {
            const params = new URLSearchParams({
                status: enqState.status,
                q: enqState.search,
                page: enqState.page,
                limit: enqState.limit
            });
            const d = await api('/enquiries?' + params.toString());
            enqState.items = d.items || [];
            enqState.total = d.total || 0;
            enqState.counts = d.counts || {};

            updateEnquiryBadge(d.counts.new);
            if ($('#enquiryCountAll')) $('#enquiryCountAll').textContent = `(${d.counts.all || 0})`;
            if ($('#enquiryCountNew')) $('#enquiryCountNew').textContent = `(${d.counts.new || 0})`;
            if ($('#enquiryCountInProgress')) $('#enquiryCountInProgress').textContent = `(${d.counts.in_progress || 0})`;
            if ($('#enquiryCountResolved')) $('#enquiryCountResolved').textContent = `(${d.counts.resolved || 0})`;
            if ($('#enquiryCountClosed')) $('#enquiryCountClosed').textContent = `(${d.counts.closed || 0})`;
            if ($('#enquiryCountsSummary')) {
                $('#enquiryCountsSummary').textContent = `${d.counts.new || 0} new · ${d.total} matching`;
            }

            if (!d.items.length) {
                tbody.innerHTML = '<tr><td colspan="7" class="empty">No customer enquiries found.</td></tr>';
                if ($('#enquiryPagerInfo')) $('#enquiryPagerInfo').textContent = 'Showing 0 of 0';
                if ($('#enquiryPrev')) $('#enquiryPrev').disabled = true;
                if ($('#enquiryNext')) $('#enquiryNext').disabled = true;
                return;
            }

            tbody.innerHTML = d.items.map(item => {
                const subTitle = SUBJECT_NAMES[item.subject] || item.subject || 'General Inquiry';
                const dateStr = item.created_at ? fmtDateTime(item.created_at) : '—';
                const msgSnippet = esc((item.message || '').slice(0, 75)) + ((item.message || '').length > 75 ? '…' : '');
                const cleanPhone = (item.phone || '').replace(/[^0-9]/g, '');

                return `<tr>
                    <td style="white-space:nowrap;font-size:12px;color:var(--muted)">${dateStr}</td>
                    <td>
                        <b>${esc(item.name || 'Anonymous')}</b>
                        <div style="font-size:12px;color:var(--muted)">ID: <code style="color:var(--brand)">${esc(item.member_id || item.memberId || 'N/A')}</code></div>
                    </td>
                    <td>
                        <a href="mailto:${esc(item.email)}" style="font-size:13px;color:#2563eb;text-decoration:none">${esc(item.email)}</a>
                        ${item.phone ? `<div style="font-size:12px;color:var(--muted);margin-top:2px"><i class="fas fa-phone mr-1"></i> <a href="tel:${esc(cleanPhone)}" style="color:inherit">${esc(item.phone)}</a></div>` : ''}
                    </td>
                    <td><span class="badge b-gray">${esc(subTitle)}</span></td>
                    <td style="max-width:240px;word-break:break-word;font-size:13px">
                        <div>${msgSnippet}</div>
                        ${item.admin_notes ? `<div style="font-size:11px;color:var(--brand);margin-top:3px"><i class="fas fa-note-sticky"></i> ${esc(item.admin_notes)}</div>` : ''}
                    </td>
                    <td>${enqBadge(item.status)}</td>
                    <td style="text-align:right;white-space:nowrap">
                        <button class="btn btn-sm" data-enq-view="${esc(item.id)}" title="View full message"><i class="fas fa-eye"></i> View</button>
                        <button class="btn btn-sm" data-enq-status="${esc(item.id)}" title="Change Status"><i class="fas fa-pen-to-square"></i></button>
                        ${cleanPhone ? `<a href="https://wa.me/${cleanPhone}" target="_blank" rel="noopener" class="btn btn-sm" style="color:#16a34a" title="WhatsApp"><i class="fab fa-whatsapp"></i></a>` : ''}
                        <button class="btn btn-sm btn-danger" data-enq-del="${esc(item.id)}" title="Delete"><i class="fas fa-trash"></i></button>
                    </td>
                </tr>`;
            }).join('');

            // Pagination
            const page = d.page;
            const totalPages = d.totalPages;
            const from = (page - 1) * d.limit + 1;
            const to = Math.min(page * d.limit, d.total);
            if ($('#enquiryPagerInfo')) $('#enquiryPagerInfo').textContent = `Showing ${from}–${to} of ${d.total}`;
            if ($('#enquiryPrev')) $('#enquiryPrev').disabled = page <= 1;
            if ($('#enquiryNext')) $('#enquiryNext').disabled = page >= totalPages;

        } catch (err) {
            tbody.innerHTML = `<tr><td colspan="7" class="empty">${esc(err.message)}</td></tr>`;
        }
    }

    // Enquiry Filter segment & buttons
    document.addEventListener('click', (e) => {
        const segBtn = e.target.closest('#enquirySeg button[data-status]');
        if (segBtn) {
            $('#enquirySeg').querySelectorAll('button').forEach(b => b.classList.remove('active'));
            segBtn.classList.add('active');
            enqState.status = segBtn.dataset.status;
            enqState.page = 1;
            loadEnquiries();
            return;
        }

        if (e.target.closest('#enquiryReload')) {
            loadEnquiries();
            return;
        }

        if (e.target.closest('#enquiryPrev')) {
            if (enqState.page > 1) {
                enqState.page--;
                loadEnquiries();
            }
            return;
        }

        if (e.target.closest('#enquiryNext')) {
            enqState.page++;
            loadEnquiries();
            return;
        }

        // View Enquiry Modal
        const viewBtn = e.target.closest('[data-enq-view]');
        if (viewBtn) {
            const id = viewBtn.dataset.enqView;
            const item = enqState.items.find(x => String(x.id) === id);
            if (!item) return;

            const subTitle = SUBJECT_NAMES[item.subject] || item.subject || 'General Inquiry';
            const cleanPhone = (item.phone || '').replace(/[^0-9]/g, '');

            modal({
                title: `Enquiry from ${item.name}`,
                message: `
                    <div style="font-size:13px;line-height:1.7;color:#374151">
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;padding:12px;background:#f9fafb;border-radius:8px">
                            <div><b>Member ID:</b> <code>${esc(item.member_id || item.memberId || 'N/A')}</code></div>
                            <div><b>Date:</b> ${fmtDateTime(item.created_at)}</div>
                            <div><b>Email:</b> <a href="mailto:${esc(item.email)}?subject=Re: ${encodeURIComponent(item.subject)}" style="color:#2563eb">${esc(item.email)}</a></div>
                            <div><b>Phone:</b> ${item.phone ? `<a href="tel:${esc(cleanPhone)}" style="color:#2563eb">${esc(item.phone)}</a>` : 'Not provided'}</div>
                            <div><b>Subject:</b> ${esc(subTitle)}</div>
                            <div><b>Current Status:</b> ${enqBadge(item.status)}</div>
                        </div>
                        <div style="margin-bottom:12px">
                            <b>Message:</b>
                            <div style="margin-top:6px;padding:14px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;white-space:pre-wrap;font-size:14px">${esc(item.message)}</div>
                        </div>
                        ${item.admin_notes ? `<div style="margin-bottom:8px"><b>Admin Notes:</b><div style="color:var(--brand);padding:8px 12px;background:#fdf2f8;border-radius:6px;margin-top:4px">${esc(item.admin_notes)}</div></div>` : ''}
                    </div>
                `,
                confirmText: 'Done'
            });
            return;
        }

        // Change Status Modal
        const statusBtn = e.target.closest('[data-enq-status]');
        if (statusBtn) {
            const id = statusBtn.dataset.enqStatus;
            const item = enqState.items.find(x => String(x.id) === id);
            if (!item) return;

            modal({
                title: 'Update Enquiry Status',
                message: `Change progress for enquiry from <b>${esc(item.name)}</b>:`,
                fields: [
                    {
                        name: 'status', label: 'Status', type: 'select',
                        options: [
                            { value: 'new', label: 'New (Unread / Needs action)' },
                            { value: 'in_progress', label: 'In Progress (Working on it)' },
                            { value: 'resolved', label: 'Resolved (Completed)' },
                            { value: 'closed', label: 'Closed (Archived)' }
                        ],
                        value: item.status || 'new',
                        required: true
                    },
                    {
                        name: 'admin_notes', label: 'Admin Note (Optional)', type: 'text',
                        placeholder: 'e.g. Called customer, answered query',
                        value: item.admin_notes || ''
                    }
                ],
                confirmText: 'Save status'
            }).then(res => {
                if (!res) return;
                api(`/enquiries/${id}/status`, {
                    method: 'PUT',
                    body: { status: res.status, admin_notes: res.admin_notes }
                }).then((r) => {
                    const m = r.email || {};
                    const notes = {
                        sent: ['Status updated — email sent to ' + m.to],
                        off: ['Status updated — email not sent (email is switched off on this server)', true],
                        no_email: ['Status updated — no valid email address for this customer', true],
                        failed: ['Status updated, but the email could not be sent', true]
                    };
                    const note = notes[m.state] || ['Enquiry status updated'];
                    toast(note[0], note[1]);
                    loadEnquiries();
                }).catch(err => {
                    toast(err.message, true);
                });
            });
            return;
        }

        // Delete Enquiry Modal
        const delBtn = e.target.closest('[data-enq-del]');
        if (delBtn) {
            const id = delBtn.dataset.enqDel;
            const item = enqState.items.find(x => String(x.id) === id);
            if (!item) return;

            modal({
                title: 'Delete Enquiry?',
                message: `Are you sure you want to permanently delete the enquiry from <b>${esc(item.name)}</b>?`,
                confirmText: 'Delete',
                danger: true
            }).then(ok => {
                if (!ok) return;
                api(`/enquiries/${id}`, { method: 'DELETE' }).then(() => {
                    toast('Enquiry deleted');
                    loadEnquiries();
                }).catch(err => {
                    toast(err.message, true);
                });
            });
            return;
        }
    });

    let enqSearchTimer;
    document.addEventListener('input', (e) => {
        if (e.target && e.target.id === 'enquirySearch') {
            clearTimeout(enqSearchTimer);
            enqSearchTimer = setTimeout(() => {
                enqState.search = e.target.value.trim();
                enqState.page = 1;
                loadEnquiries();
            }, 300);
        }
    });

    // ═════════════ Session ═════════════
    async function init() {
        try {
            const me = await api('/me');
            ROLE = me.role === 'staff' ? 'staff' : 'owner';
            document.body.classList.add(ROLE === 'staff' ? 'role-staff' : 'role-owner');
            $('#adminEmail').textContent = me.name ? `${me.name} · ${me.email}` : me.email;
            $('#adminAvatar').textContent = ((me.name || me.email)[0] || 'A').toUpperCase();
            $('#rolePill').hidden = false;
            $('#rolePill').innerHTML = ROLE === 'owner' ? '<i class="fas fa-crown"></i> Owner' : '<i class="fas fa-id-badge"></i> Staff';
            $('#rolePill').className = 'role-pill ' + (ROLE === 'owner' ? 'rp-owner' : 'rp-staff');
            if (ROLE === 'staff') {
                $('.side-brand small').textContent = 'Staff panel';
                $('#staffWelcome').innerHTML = `<i class="fas fa-hand-sparkles"></i><div><b>Welcome${me.name ? ', ' + esc(me.name) : ''}!</b><span>Use the quick buttons below or the menu on the left. Revenue and transaction details are kept with the owner.</span></div>`;
                // Simple staff dashboard: only quick actions, counts and today's lists
                const keep = new Set(['staffWelcome', 'quickActions', 'stats']);
                [...$('#view-dashboard').children].forEach(el => {
                    if (keep.has(el.id) || el.querySelector('#todayList')) return;
                    el.hidden = true; el.classList.add('owner-only');
                });
            }
        } catch (_) { return; }
        refreshCredBadge();
        api('/stats').then(s => { updateKycBadge(s.pending_kyc); updateEnquiryBadge(s.new_enquiries); }).catch(() => {});
        const v = location.hash.slice(1);
        show(titles[v] ? v : 'dashboard');
        // Keep an eye on the session so an expired one sends the admin to the login page
        setInterval(() => api('/me?peek=1').catch(() => {}), 60 * 1000);
    }
    init();
})();
