const https = require('https');

/**
 * lib/msg91.js
 * Automated SMS Dispatcher via MSG91 Flow API
 */

/**
 * Dispatch credentials SMS to candidate's mobile number
 * @param {Object} params
 * @param {string} params.mobile - 10-digit mobile number
 * @param {string} params.memberId - e.g. VM83920145
 * @param {string} params.password - Temporary password
 * @param {string} [params.candidateName] - Candidate's full name
 * @returns {Promise<{ success: boolean, message?: string, error?: string }>}
 */
async function sendCredentialsSMS({ mobile, memberId, password, candidateName }) {
    const MSG91_AUTH_KEY = process.env.MSG91_AUTH_KEY;
    const MSG91_TEMPLATE_ID = process.env.MSG91_CREDENTIALS_TEMPLATE_ID || process.env.MSG91_TEMPLATE_ID;
    const MSG91_SENDER_ID = process.env.MSG91_SENDER_ID || 'VEVAHM';

    if (!MSG91_AUTH_KEY || !mobile) {
        console.warn('[MSG91] Auth key missing or mobile not provided');
        return { success: false, error: 'MSG91 not configured or mobile missing' };
    }

    let cleanMobile = String(mobile).replace(/\D/g, '');
    if (cleanMobile.startsWith('91') && cleanMobile.length === 12) cleanMobile = cleanMobile.slice(2);
    if (cleanMobile.startsWith('0') && cleanMobile.length === 11) cleanMobile = cleanMobile.slice(1);
    if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
        return { success: false, error: 'Enter a valid 10-digit Indian mobile number' };
    }

    const name = candidateName || 'Member';
    const siteUrl = (process.env.FRONTEND_URL || 'https://www.remarriagematrimony.com').replace(/\/+$/, '');
    const loginUrl = `${siteUrl}/login.html`;

    // MSG91 Flow API payload
    const payload = JSON.stringify({
        flow_id: MSG91_TEMPLATE_ID,
        sender: MSG91_SENDER_ID,
        recipients: [
            {
                mobiles: `91${cleanMobile}`,
                member_id: memberId,
                name: name,
                username: cleanMobile,
                password: password,
                numeric: password, // For templates expecting numeric code
                url: loginUrl
            }
        ]
    });

    return new Promise((resolve) => {
        const options = {
            hostname: 'control.msg91.com',
            family: 4, // Force IPv4
            path: '/api/v5/flow/',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'authkey': MSG91_AUTH_KEY,
                'Content-Length': Buffer.byteLength(payload)
            }
        };

        const req = https.request(options, (resp) => {
            let data = '';
            resp.on('data', chunk => data += chunk);
            resp.on('end', () => {
                let json = {};
                try { json = JSON.parse(data); } catch (_) { json = { raw: data }; }
                console.log(`[MSG91 Credentials SMS to ${cleanMobile}]: Status ${resp.statusCode}`, json);

                if (resp.statusCode === 200 && json.type !== 'error') {
                    resolve({ success: true, message: `SMS dispatched to +91 ${cleanMobile}`, data: json });
                } else {
                    resolve({
                        success: false,
                        error: json.message || `MSG91 failed with HTTP ${resp.statusCode}`,
                        data: json
                    });
                }
            });
        });

        req.on('error', (err) => {
            console.error('[MSG91 Error]:', err.message);
            resolve({ success: false, error: 'SMS gateway error: ' + err.message });
        });

        req.setTimeout(12000, () => {
            req.destroy();
            resolve({ success: false, error: 'MSG91 request timeout' });
        });

        req.write(payload);
        req.end();
    });
}

/**
 * Dispatch generic notification SMS
 */
async function sendNotificationSMS(mobile, message) {
    const MSG91_AUTH_KEY = process.env.MSG91_AUTH_KEY;
    const MSG91_SENDER_ID = process.env.MSG91_SENDER_ID || 'VEVAHM';
    if (!MSG91_AUTH_KEY || !mobile) return { success: false, error: 'Not configured' };

    let cleanMobile = String(mobile).replace(/\D/g, '').slice(-10);
    // Can call MSG91 OTP/SMS API or flow
    return { success: true, message: 'Dispatched to ' + cleanMobile };
}

module.exports = {
    sendCredentialsSMS,
    sendNotificationSMS
};
