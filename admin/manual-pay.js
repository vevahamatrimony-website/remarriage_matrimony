/* Remarriage Admin — Manual Payments (payment mode, QR / UPI / bank details, Telegram, payment attempts) */
(function () {
    'use strict';
    const $ = (s, r = document) => r.querySelector(s);
    const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
    const when = (d) => d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
    const PLAN = { none: 'Not selected', silver: 'Silver', gold: 'Gold', diamond: 'Diamond', vip: 'VIP' };
    const STATUS = {
        opened: ['b-gray', 'Opened, not paid'], submitted: ['b-amber', 'Paid — verify'],
        approved: ['b-green', 'Approved'], rejected: ['b-red', 'Rejected']
    };

    async function api(path, opts = {}) {
        const isForm = opts.body instanceof FormData;
        const r = await fetch('/api/admin' + path, {
            credentials: 'same-origin', method: opts.method || 'GET',
            headers: opts.body && !isForm ? { 'Content-Type': 'application/json' } : {},
            body: opts.body ? (isForm ? opts.body : JSON.stringify(opts.body)) : undefined
        });
        if (r.status === 401) { location.replace('/admin/login.html?expired=1'); throw new Error('Session expired'); }
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'Request failed');
        return data;
    }
    function toast(msg, isError) {
        $('.toast')?.remove();
        const t = document.createElement('div');
        t.className = 'toast' + (isError ? ' error' : '');
        t.textContent = msg;
        document.body.appendChild(t);
        setTimeout(() => t.remove(), 3500);
    }

    let role = 'owner', page = 1, bound = false, searchTimer;

    // ═════════ Settings (owner) ═════════
    const FIELD = (name, label, s, extra = '') =>
        `<div class="field"><label>${label}</label><input name="${name}" value="${esc(s[name] || '')}" ${extra}></div>`;

    function renderSettings(s) {
        const st = s.status || {};
        const manual = s.mode === 'manual';
        const tgOk = st.telegram_switch && st.telegram_token_set;
        $('#mpSettings').innerHTML = `
          <div class="panel" style="margin-bottom:16px">
            <div class="panel-head"><h3><i class="fas fa-toggle-on" style="color:var(--brand)"></i> Payment mode</h3>
              <span class="badge ${manual ? 'b-amber' : 'b-violet'}">Now: ${manual ? 'Manual Payment' : 'Payment Gateway'}</span></div>
            <div class="panel-body" style="font-size:13px;line-height:1.7">
              <label style="display:block;margin-bottom:6px"><input type="radio" name="mpMode" value="gateway" ${manual ? '' : 'checked'}>
                <b>Payment Gateway (Razorpay)</b> — members pay online.
                ${st.gateway_server_switch ? '' : '<br><span style="color:var(--red)"><i class="fas fa-circle-exclamation"></i> Razorpay is switched off on the server (PAYMENTS_ENABLED), so members will see “Online payments temporarily unavailable”.</span>'}</label>
              <label style="display:block"><input type="radio" name="mpMode" value="manual" ${manual ? 'checked' : ''}>
                <b>Manual Payment</b> — members see your QR, UPI and bank details; you get a Telegram alert and approve the payment here.</label>
              <button class="btn btn-primary btn-sm" id="mpSaveMode" style="margin-top:10px"><i class="fas fa-floppy-disk"></i> Save mode</button>
            </div>
          </div>

          <div class="panel" style="margin-bottom:16px">
            <div class="panel-head"><h3><i class="fab fa-telegram" style="color:#229ED9"></i> Telegram alerts</h3>
              <span class="badge ${tgOk ? 'b-green' : 'b-red'}">${tgOk ? 'Bot connected' : (!st.telegram_token_set ? 'Bot token missing on server' : 'Switched off (TELEGRAM_ENABLED)')}</span></div>
            <div class="panel-body">
              <div class="table-wrap"><table>
                <thead><tr><th>Name</th><th>Telegram chat ID</th><th>Alerts</th><th style="text-align:right"></th></tr></thead>
                <tbody>${(s.telegram_recipients || []).map((r, i) => `<tr>
                  <td><b>${esc(r.name)}</b></td>
                  <td style="font-family:monospace">${esc(r.chat_id)}</td>
                  <td><label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer">
                      <input type="checkbox" data-tg-toggle="${i}" ${r.enabled ? 'checked' : ''} style="width:18px;height:18px;accent-color:#16a34a">
                      <span class="badge ${r.enabled ? 'b-green' : 'b-gray'}">${r.enabled ? 'On' : 'Off'}</span></label></td>
                  <td style="text-align:right;white-space:nowrap">
                      <button class="btn btn-sm" data-tg-test="${esc(r.chat_id)}"><i class="fas fa-paper-plane"></i> Test</button>
                      <button class="btn btn-sm" data-tg-del="${i}" title="Remove"><i class="fas fa-trash" style="color:var(--red)"></i></button></td>
                </tr>`).join('') || '<tr><td colspan="4" class="empty">No chat IDs yet — add one below.</td></tr>'}</tbody>
              </table></div>
              <form id="mpTgAdd" style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;margin-top:14px">
                <div class="field" style="margin:0"><label>Name</label><input name="name" required maxlength="60" placeholder="e.g. Owner"></div>
                <div class="field" style="margin:0"><label>Telegram chat ID</label><input name="chat_id" required placeholder="e.g. 6305020833" inputmode="numeric"></div>
                <button class="btn btn-primary btn-sm" type="submit"><i class="fas fa-plus"></i> Add</button>
              </form>
              <div style="font-size:12px;color:var(--muted);margin-top:10px;line-height:1.6">Alerts go to <b>every chat that is On</b>. Each person must open the bot in Telegram and press <b>Start</b> once, otherwise Telegram will not deliver to them.
                They can find their chat ID by sending a message to <b>@userinfobot</b>. Click the link in the Telegram alert to approve or decline payments in this Admin Panel.</div>
            </div>
          </div>

          <div class="panel" style="margin-bottom:16px">
            <div class="panel-head"><h3><i class="fas fa-building-columns" style="color:var(--brand)"></i> QR, UPI &amp; bank details shown to members</h3>
              <span style="font-size:12px;color:var(--muted)">${s.updated_at ? 'Last saved ' + esc(when(s.updated_at)) + (s.updated_by ? ' by ' + esc(s.updated_by) : '') : ''}</span></div>
            <div class="panel-body" style="display:grid;grid-template-columns:minmax(180px,240px) 1fr;gap:20px">
              <div style="text-align:center">
                ${s.qr_url ? `<img src="${esc(s.qr_url)}" alt="Payment QR" style="max-width:100%;border:1px solid var(--line);border-radius:10px">` : '<div class="empty" style="border:1px dashed var(--line);border-radius:10px;padding:40px 10px">No QR uploaded</div>'}
                <label class="btn btn-sm" style="margin-top:10px;cursor:pointer"><i class="fas fa-upload"></i> ${s.qr_url ? 'Replace QR' : 'Upload QR'}
                  <input type="file" id="mpQrFile" accept="image/*" hidden></label>
              </div>
              <form id="mpDetailsForm">
                <div class="form-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px">
                  ${FIELD('payee_name', 'Payee name (shown with UPI)', s)}
                  ${FIELD('upi_id', 'UPI ID', s, 'placeholder="name@okaxis"')}
                  ${FIELD('gpay_number', 'GPay / PhonePe number', s, 'inputmode="tel"')}
                  ${FIELD('account_name', 'Bank account name', s)}
                  ${FIELD('account_number', 'Account number', s, 'inputmode="numeric"')}
                  ${FIELD('ifsc', 'IFSC', s, 'style="text-transform:uppercase"')}
                  ${FIELD('bank_name', 'Bank name', s)}
                  ${FIELD('branch', 'Branch', s)}
                </div>
                <div class="field" style="margin-top:10px"><label>Note to members (optional)</label>
                  <textarea name="instructions" rows="2" maxlength="500" placeholder="e.g. After paying, enter the UTR number below. Activation within 2 hours (9 AM – 8 PM).">${esc(s.instructions || '')}</textarea></div>
                <button class="btn btn-primary" type="submit" style="margin-top:10px"><i class="fas fa-floppy-disk"></i> Save details</button>
              </form>
            </div>
          </div>`;

        $('#mpSaveMode').onclick = async () => {
            const mode = document.querySelector('input[name=mpMode]:checked').value;
            if (mode === 'manual' && !s.qr_url && !s.upi_id && !s.account_number) return toast('Add a QR, UPI ID or bank account first.', true);
            try { renderSettings(await api('/manual-payments/settings', { method: 'PUT', body: { mode } })); toast(mode === 'manual' ? 'Manual Payment is ON for members' : 'Payment Gateway mode saved'); }
            catch (e) { toast(e.message, true); }
        };
        const tgList = () => (s.telegram_recipients || []).map(r => ({ name: r.name, chat_id: r.chat_id, enabled: !!r.enabled }));
        const saveTg = async (list, msg) => {
            try { renderSettings(await api('/manual-payments/settings', { method: 'PUT', body: { telegram_recipients: list } })); toast(msg); }
            catch (err) { toast(err.message, true); renderSettings(s); }
        };
        $('#mpTgAdd').onsubmit = (e) => {
            e.preventDefault();
            const list = tgList();
            list.push({ name: e.target.name.value.trim(), chat_id: e.target.chat_id.value.trim(), enabled: true });
            saveTg(list, 'Chat ID added — tap Test to check it');
        };
        $$('[data-tg-toggle]').forEach(cb => cb.onchange = () => {
            const list = tgList(); const r = list[+cb.dataset.tgToggle];
            r.enabled = cb.checked;
            saveTg(list, `${r.name}: alerts ${r.enabled ? 'ON' : 'OFF'}`);
        });
        $$('[data-tg-del]').forEach(b => b.onclick = () => {
            const list = tgList(); const r = list[+b.dataset.tgDel];
            if (!confirm(`Remove ${r.name} (${r.chat_id}) from Telegram alerts?`)) return;
            const kept = list.filter((_, i) => i !== +b.dataset.tgDel);
            saveTg(kept, `${r.name} removed`);
        });
        $$('[data-tg-test]').forEach(b => b.onclick = async () => {
            b.disabled = true;
            try { await api('/manual-payments/test-telegram', { method: 'POST', body: { chat_id: b.dataset.tgTest } }); toast('Test message sent — check Telegram'); }
            catch (err) { toast('Telegram: ' + err.message, true); }
            b.disabled = false;
        });
        $('#mpDetailsForm').onsubmit = async (e) => {
            e.preventDefault();
            const body = {};
            ['payee_name', 'upi_id', 'gpay_number', 'account_name', 'account_number', 'ifsc', 'bank_name', 'branch', 'instructions']
                .forEach(k => body[k] = e.target.elements[k].value);
            try { renderSettings(await api('/manual-payments/settings', { method: 'PUT', body })); toast('Payment details saved'); }
            catch (err) { toast(err.message, true); }
        };
        $('#mpQrFile').onchange = async (e) => {
            const f = e.target.files[0];
            if (!f) return;
            const fd = new FormData(); fd.append('qr', f);
            try { renderSettings(await api('/manual-payments/qr', { method: 'POST', body: fd })); toast('QR updated'); }
            catch (err) { toast(err.message, true); }
        };
    }

    async function loadSettings() {
        if (role !== 'owner') { $('#mpSettings').innerHTML = ''; return; }
        $('#mpSettings').innerHTML = '<div class="loading">Loading…</div>';
        try { renderSettings(await api('/manual-payments/settings')); }
        catch (e) { $('#mpSettings').innerHTML = `<div class="panel" style="margin-bottom:16px"><div class="panel-body" style="color:var(--red)">${esc(e.message)}</div></div>`; }
    }

    // ═════════ Payment attempts ═════════
    async function loadRows() {
        const tb = $('#mpRows');
        tb.innerHTML = '<tr><td colspan="9" class="loading">Loading…</td></tr>';
        try {
            const qs = new URLSearchParams({ page, status: $('#mpStatus').value, q: $('#mpSearch').value.trim() });
            const d = await api('/manual-payments?' + qs);
            $('#mpCounts').textContent = `${d.counts.submitted} waiting for approval · ${d.counts.opened} opened, not paid`;
            const badge = $('#mpBadge');
            if (badge) { badge.hidden = !d.counts.submitted; badge.textContent = d.counts.submitted; }
            tb.innerHTML = d.rows.length ? d.rows.map(r => {
                const [cls, label] = STATUS[r.status] || ['b-gray', r.status];
                const open = r.status === 'opened' || r.status === 'submitted';
                return `<tr>
                  <td style="white-space:nowrap">${esc(when(r.submitted_at || r.created_at))}</td>
                  <td><b>${esc(r.full_name || '—')}</b><br><small style="color:var(--muted)">${esc(r.member_id || '')}${r.email ? ' · ' + esc(r.email) : ''}</td>
                  <td>${r.mobile_number ? `<a href="tel:${esc(r.mobile_number)}">${esc(r.mobile_number)}</a>` : '—'}</td>
                  <td>${esc(PLAN[r.plan_name] || r.plan_name)}${r.interest_member_id ? `<br><small style="color:var(--muted)" title="Profile they were interested in">💞 ${esc(r.interest_name || '')}${r.interest_age ? ', ' + esc(r.interest_age) : ''} · ${esc(r.interest_member_id)}${r.interest_action ? ` · clicked <b>${esc(r.interest_action)}</b>` : ""}</small>` : ''}</td>
                  <td style="text-align:right">${inr(r.amount)}</td>
                  <td><span class="badge ${cls}">${esc(label)}</span>${r.reviewed_by ? `<br><small style="color:var(--muted)">${esc(r.reviewed_by)}</small>` : ''}${r.admin_note ? `<br><small style="color:var(--muted)">${esc(r.admin_note)}</small>` : ''}</td>
                  <td style="font-family:monospace">${esc(r.utr || '—')}</td>
                  <td>${(r.screenshot_path || r.screenshot_url || r.storage_path) ? `<button class="btn btn-sm" data-mp-shot="${r.id}"><i class="fas fa-image"></i> View</button>` : '—'}</td>
                  <td style="white-space:nowrap">${open ? `<button class="btn btn-sm btn-success" data-mp-approve="${r.id}"><i class="fas fa-check"></i> Approve</button>
                      <button class="btn btn-sm" data-mp-reject="${r.id}">Reject</button>` : ''}</td>
                </tr>`;
            }).join('') : '<tr><td colspan="9" class="empty">No payment attempts here.</td></tr>';
            tb._rows = d.rows;
            const last = Math.max(1, Math.ceil(d.total / d.page_size));
            $('#mpPagerInfo').textContent = `${d.total} total · page ${page} of ${last}`;
            $('#mpPrev').disabled = page <= 1; $('#mpNext').disabled = page >= last;
        } catch (e) {
            tb.innerHTML = `<tr><td colspan="9" class="empty" style="color:var(--red)">${esc(e.message)}</td></tr>`;
        }
    }

    function confirmBox(title, html, okText, withInput) {
        return new Promise(resolve => {
            const root = $('#modalRoot');
            root.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><form class="modal-card"><h3>${esc(title)}</h3>
              <div class="modal-body">${html}${withInput ? `<div class="field"><label>${esc(withInput.label)}</label><input name="v" value="${esc(withInput.value || '')}" ${withInput.required ? 'required' : ''}></div>` : ''}</div>
              <div class="modal-foot"><button type="button" class="btn" data-x>Cancel</button><button type="submit" class="btn ${okText === 'Reject' ? 'btn-danger' : 'btn-success'}">${esc(okText)}</button></div></form></div>`;
            const done = (v) => { root.innerHTML = ''; resolve(v); };
            $('[data-x]', root).onclick = () => done(null);
            $('form', root).onsubmit = (e) => { e.preventDefault(); done(withInput ? e.target.v.value.trim() : true); };
        });
    }

    async function onTableClick(e) {
        const shot = e.target.closest('[data-mp-shot]'), ok = e.target.closest('[data-mp-approve]'), no = e.target.closest('[data-mp-reject]');
        if (shot) {
            try {
                const { url } = await api(`/manual-payments/${shot.dataset.mpShot}/screenshot`);
                const root = $('#modalRoot');
                root.innerHTML = `<div class="viewer"><button class="close" aria-label="Close">×</button><img src="${esc(url)}" alt="Payment screenshot">
                  <a class="btn btn-sm" style="position:absolute;bottom:18px" href="${esc(url)}" target="_blank" rel="noopener">Open in new tab</a></div>`;
                $('.close', root).onclick = () => root.innerHTML = '';
                $('.viewer', root).addEventListener('click', ev => { if (ev.target.classList.contains('viewer')) root.innerHTML = ''; });
            } catch (err) { toast(err.message, true); }
        } else if (ok) {
            const r = ($('#mpRows')._rows || []).find(x => x.id === ok.dataset.mpApprove);
            if (!r) return;
            const ref = await confirmBox('Approve payment & activate package',
                `<p style="font-size:13px;line-height:1.6">Only approve after you see <b>${inr(r.amount)}</b> in your bank / UPI app.</p>
                 <p style="font-size:13px;line-height:1.6"><b>${esc(r.full_name || '')}</b> (${esc(r.member_id || '')}) gets the <b>${esc(PLAN[r.plan_name] || r.plan_name)}</b> package for its normal duration, and the payment is added to Payments.</p>`,
                'Approve', { label: 'UTR / Reference (optional)', value: r.utr || '' });
            if (ref === null) return;
            ok.disabled = true;
            try {
                const d = await api(`/manual-payments/${r.id}/approve`, { method: 'POST', body: { reference: ref } });
                const exp = d.membership && d.membership.after && d.membership.after.expiry;
                toast(`Approved · receipt ${d.receipt_no}${exp ? ' · valid till ' + new Date(exp).toLocaleDateString('en-IN') : ''}`);
                if (d.membership && d.membership.error) toast('Payment recorded, but the package was not activated: ' + d.membership.error, true);
            } catch (err) { toast(err.message, true); }
            loadRows();
        } else if (no) {
            const note = await confirmBox('Reject this request?', '<p style="font-size:13px">The member keeps their current plan. Nothing is charged or refunded by this.</p>', 'Reject', { label: 'Reason (optional)' });
            if (note === null) return;
            try { await api(`/manual-payments/${no.dataset.mpReject}/reject`, { method: 'POST', body: { note } }); toast('Rejected'); }
            catch (err) { toast(err.message, true); }
            loadRows();
        }
    }

    function bind() {
        if (bound) return; bound = true;
        $('#mpStatus').onchange = () => { page = 1; loadRows(); };
        $('#mpSearch').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { page = 1; loadRows(); }, 350); };
        $('#mpReload').onclick = loadRows;
        $('#mpPrev').onclick = () => { if (page > 1) { page--; loadRows(); } };
        $('#mpNext').onclick = () => { page++; loadRows(); };
        $('#mpRows').addEventListener('click', onTableClick);
    }

    window.VMManualPay = {
        load(r) { role = r || 'owner'; bind(); loadSettings(); loadRows(); }
    };
})();
