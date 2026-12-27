const https = require('https');

function getTelegramStatus() {
    return {
        gateway_server_switch: process.env.PAYMENTS_ENABLED !== 'false',
        telegram_switch: process.env.TELEGRAM_ENABLED !== 'false',
        telegram_token_set: !!String(process.env.TELEGRAM_BOT_TOKEN || '').trim()
    };
}

function escapeHtml(v) {
    return String(v == null ? '' : v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function sendTelegramMessage(chatId, htmlText, opts = {}) {
    return new Promise((resolve, reject) => {
        const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
        if (!token) {
            return reject(new Error('TELEGRAM_BOT_TOKEN is not configured in server .env'));
        }
        if (process.env.TELEGRAM_ENABLED === 'false') {
            return reject(new Error('Telegram alerts are disabled on server (TELEGRAM_ENABLED=false)'));
        }
        const cid = String(chatId || '').trim();
        if (!cid) {
            return reject(new Error('Telegram chat ID is required'));
        }

        const payloadObj = {
            chat_id: cid,
            text: String(htmlText || ''),
            parse_mode: opts.parse_mode || 'HTML',
            disable_web_page_preview: opts.disable_web_page_preview !== false
        };
        const postData = JSON.stringify(payloadObj);

        const req = https.request({
            hostname: 'api.telegram.org',
            path: `/bot${token}/sendMessage`,
            method: 'POST',
            timeout: 10000,
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData)
            }
        }, (res) => {
            let body = '';
            res.on('data', chunk => { body += chunk; });
            res.on('end', () => {
                let parsed = {};
                try { parsed = JSON.parse(body); } catch (_) {}
                if (res.statusCode >= 200 && res.statusCode < 300 && parsed.ok) {
                    return resolve(parsed.result);
                }
                const desc = parsed.description || body || `Telegram HTTP ${res.statusCode}`;
                return reject(new Error(desc));
            });
        });

        req.on('timeout', () => {
            req.destroy();
            reject(new Error('Telegram API request timed out'));
        });
        req.on('error', (err) => reject(new Error(err.message || 'Telegram network error')));
        req.write(postData);
        req.end();
    });
}

async function notifyManualPaymentSubmitted(settings, item, siteName = 'Vevaha Marumanam', adminUrl = 'https://vevahamatrimony.com/admin#manualpay') {
    const status = getTelegramStatus();
    if (!status.telegram_switch || !status.telegram_token_set) return [];
    const recipients = (settings?.telegram_recipients || []).filter(r => r && r.enabled && r.chat_id);
    if (!recipients.length) return [];

    const text =
        `🔔 <b>New Manual Payment Received!</b>\n` +
        `🌐 <b>Website:</b> ${escapeHtml(siteName)}\n\n` +
        `👤 <b>Member:</b> ${escapeHtml(item.full_name || 'Candidate')} (${escapeHtml(item.member_id || 'PENDING')})\n` +
        `📱 <b>Mobile:</b> ${escapeHtml(item.mobile_number || 'N/A')}\n` +
        `💎 <b>Plan:</b> ${escapeHtml(String(item.plan_name || 'silver').toUpperCase())}\n` +
        `💰 <b>Amount:</b> ₹${escapeHtml(item.amount)}\n` +
        `🏷️ <b>UTR / Ref:</b> <code>${escapeHtml(item.utr || 'Not provided')}</code>\n\n` +
        `👉 Review &amp; Approve in Admin Panel:\n${escapeHtml(adminUrl)}`;

    const results = [];
    for (const r of recipients) {
        try {
            await sendTelegramMessage(r.chat_id, text);
            results.push({ chat_id: r.chat_id, ok: true });
        } catch (err) {
            console.warn(`[Telegram Alert Error] chat_id=${r.chat_id}:`, err.message);
            results.push({ chat_id: r.chat_id, ok: false, error: err.message });
        }
    }
    return results;
}

async function notifyPaymentAbandoned(settings, item, siteName = 'Vevaha Marumanam', adminUrl = 'https://vevahamatrimony.com/admin#manualpay') {
    const status = getTelegramStatus();
    if (!status.telegram_switch || !status.telegram_token_set) return [];
    const recipients = (settings?.telegram_recipients || []).filter(r => r && r.enabled && r.chat_id);
    if (!recipients.length) return [];

    const hasPlan = !!(item.plan_name && String(item.plan_name).toLowerCase() !== 'none');
    const planDisplay = hasPlan
        ? `${escapeHtml(String(item.plan_name).toUpperCase())} (₹${escapeHtml(item.amount || 0)})`
        : 'Not selected (left before choosing a plan)';

    const sourceLabel = item.is_new_registration
        ? 'New Registration → Payment Page'
        : 'Membership / Billing Page';

    const text =
        `⚠️ <b>Payment Drop-off (Exited Without Paying)</b>\n` +
        `🌐 <b>Website:</b> ${escapeHtml(siteName)}\n` +
        `📍 <b>Source:</b> ${escapeHtml(sourceLabel)}\n\n` +
        `👤 <b>Member:</b> ${escapeHtml(item.full_name || 'Candidate')} (${escapeHtml(item.member_id || 'PENDING')})\n` +
        `📱 <b>Mobile:</b> ${escapeHtml(item.mobile_number || 'N/A')}\n` +
        `✉️ <b>Email:</b> ${escapeHtml(item.email || 'N/A')}\n` +
        `💎 <b>Plan Selected:</b> ${planDisplay}\n` +
        `🚪 <b>Exit Stage:</b> ${escapeHtml(item.stage || 'Left payment page without completing payment')}\n\n` +
        `👉 View in Admin Panel (Opened, not paid):\n${escapeHtml(adminUrl)}`;

    const results = [];
    for (const r of recipients) {
        try {
            await sendTelegramMessage(r.chat_id, text);
            results.push({ chat_id: r.chat_id, ok: true });
        } catch (err) {
            console.warn(`[Telegram Abandon Alert Error] chat_id=${r.chat_id}:`, err.message);
            results.push({ chat_id: r.chat_id, ok: false, error: err.message });
        }
    }
    return results;
}

module.exports = {
    getTelegramStatus,
    escapeHtml,
    sendTelegramMessage,
    notifyManualPaymentSubmitted,
    notifyPaymentAbandoned
};
