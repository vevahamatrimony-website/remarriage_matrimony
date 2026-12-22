const jwt = require('jsonwebtoken');
const { supabaseAdmin } = require('../lib/supabase');

const JWT_SECRET = process.env.JWT_SECRET || 'vevaha-admin-secret-key-32-chars-long';

/**
 * Parse standard HTTP Cookie header into key-value map
 */
function parseCookies(req) {
    const list = {};
    const cookieHeader = req.headers.cookie;
    if (!cookieHeader) return list;
    cookieHeader.split(';').forEach(cookie => {
        const parts = cookie.split('=');
        const name = parts[0]?.trim();
        if (!name) return;
        const val = parts.slice(1).join('=').trim();
        try {
            list[name] = decodeURIComponent(val);
        } catch (_) {
            list[name] = val;
        }
    });
    return list;
}

/**
 * Extract admin token from request (Cookie 'vm_admin' or Authorization Bearer)
 */
function getAdminToken(req) {
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
        return req.headers.authorization.split(' ')[1];
    }
    const cookies = parseCookies(req);
    if (cookies.vm_admin) {
        return cookies.vm_admin;
    }
    return null;
}

/**
 * Admin Authentication Middleware
 * Validates JWT token and ensures requester has 'owner' or 'staff' or 'admin' privileges
 */
async function requireAdmin(req, res, next) {
    try {
        const token = getAdminToken(req);
        if (!token) {
            return res.status(401).json({ success: false, error: 'Unauthorized: Admin authentication required' });
        }

        let decoded;
        try {
            decoded = jwt.verify(token, JWT_SECRET);
        } catch (jwtErr) {
            // Also attempt to check if it's a Supabase token
            try {
                const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
                if (!error && user) {
                    const adminEmail = (process.env.ADMIN_EMAIL || 'admin@remarriagematrimony.com').toLowerCase();
                    const userEmail = (user.email || '').toLowerCase();
                    const isStaff = user.user_metadata?.staff_account === true;

                    if (userEmail === adminEmail || isStaff) {
                        req.adminUser = {
                            id: user.id,
                            email: user.email,
                            name: user.user_metadata?.name || (isStaff ? 'Staff Worker' : 'Administrator'),
                            role: isStaff ? 'staff' : 'owner'
                        };
                        return next();
                    }
                }
            } catch (_) {}

            return res.status(401).json({ success: false, error: 'Session expired' });
        }

        if (!decoded || !['owner', 'staff', 'admin'].includes(decoded.role)) {
            return res.status(403).json({ success: false, error: 'Forbidden: Admin access required' });
        }

        req.adminUser = {
            id: decoded.id || 'admin-root',
            email: decoded.email || 'vevaha@remarriagematrimony.com',
            username: decoded.username || (decoded.role === 'owner' ? 'vevaha' : 'worker'),
            name: decoded.name || (decoded.role === 'owner' ? 'Owner' : 'Staff Worker'),
            role: decoded.role === 'staff' ? 'staff' : 'owner'
        };
        next();
    } catch (err) {
        console.error('[adminAuth] Error:', err.message);
        res.status(500).json({ success: false, error: 'Admin authorization error' });
    }
}

/**
 * Require Owner Role (restricted modules like packages, series, staff management, revenue reports)
 */
function requireOwner(req, res, next) {
    requireAdmin(req, res, () => {
        if (req.adminUser && req.adminUser.role === 'owner') {
            return next();
        }
        return res.status(403).json({ success: false, error: 'Access restricted to Owner account' });
    });
}

/**
 * Generate an Admin JWT token
 */
function generateAdminToken(adminData, expiresIn = '30d') {
    return jwt.sign(
        {
            id: adminData.id || 'admin-root',
            email: adminData.email,
            username: adminData.username || '',
            name: adminData.name || (adminData.role === 'owner' ? 'Owner' : 'Staff Worker'),
            role: adminData.role || 'owner'
        },
        JWT_SECRET,
        { expiresIn }
    );
}

module.exports = {
    requireAdmin,
    requireOwner,
    generateAdminToken,
    parseCookies,
    getAdminToken,
    JWT_SECRET
};
