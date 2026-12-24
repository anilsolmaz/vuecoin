const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_USER = process.env.ADMIN_USER;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const failedByIp = new Map();

function getIp(req) {
    return (
        req.headers['cf-connecting-ip'] ||
        (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
        req.ip ||
        'unknown'
    );
}
function isLimited(ip) {
    const now = Date.now();
    const list = (failedByIp.get(ip) || []).filter((t) => now - t < WINDOW_MS);
    failedByIp.set(ip, list);
    return list.length >= MAX_ATTEMPTS;
}
function recordFail(ip) {
    const now = Date.now();
    const list = (failedByIp.get(ip) || []).filter((t) => now - t < WINDOW_MS);
    list.push(now);
    failedByIp.set(ip, list);
}
function safeEqual(a, b) {
    const ba = Buffer.from(String(a || ''));
    const bb = Buffer.from(String(b || ''));
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
}

// POST /api/auth/login (strict HttpOnly cookie, zero raw token leak)
router.post('/login', (req, res) => {
    const ip = getIp(req);
    if (isLimited(ip)) {
        return res.status(429).json({ error: 'Too many failed login attempts. Try again in 15 minutes.' });
    }
    if (!JWT_SECRET || !ADMIN_USER || !ADMIN_PASSWORD) {
        return res.status(503).json({ error: 'Auth configuration missing on server.' });
    }

    const { username, password } = req.body || {};
    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password required' });
    }

    if (safeEqual(username, ADMIN_USER) && safeEqual(password, ADMIN_PASSWORD)) {
        failedByIp.delete(ip);
        const token = jwt.sign(
            { username: ADMIN_USER, role: 'admin' },
            JWT_SECRET,
            { expiresIn: '30d' }
        );

        const host = req.headers.host || '';
        const isProdDomain = host.includes('anilsolmaz.com');

        const cookieOptions = {
            httpOnly: true,
            secure: isProdDomain,
            maxAge: 30 * 24 * 60 * 60 * 1000,
            sameSite: 'lax',
            path: '/'
        };
        if (isProdDomain) {
            cookieOptions.domain = '.anilsolmaz.com';
        }

        res.cookie('as_auth_token', token, cookieOptions);
        return res.status(200).json({
            success: true,
            user: { username: ADMIN_USER, role: 'admin' }
        });
    }

    recordFail(ip);
    return res.status(401).json({ error: 'Invalid credentials' });
});

// GET /api/auth/status
router.get('/status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!JWT_SECRET) {
        return res.status(200).json({ authenticated: false, role: 'guest' });
    }
    const token = req.cookies?.as_auth_token ||
        (req.headers.authorization && req.headers.authorization.split(' ')[1]);

    if (!token) {
        return res.status(200).json({ authenticated: false, role: 'guest' });
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded && decoded.role === 'admin') {
            return res.status(200).json({
                authenticated: true,
                user: { username: decoded.username, role: decoded.role }
            });
        }
    } catch (err) {}
    return res.status(200).json({ authenticated: false, role: 'guest' });
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
    const host = req.headers.host || '';
    const isProdDomain = host.includes('anilsolmaz.com');

    const cookieOptions = {
        path: '/',
        httpOnly: true,
        secure: isProdDomain,
        sameSite: 'lax'
    };
    if (isProdDomain) {
        cookieOptions.domain = '.anilsolmaz.com';
    }

    res.clearCookie('as_auth_token', cookieOptions);
    res.clearCookie('as_auth_token', { path: '/' });
    return res.status(200).json({ success: true, message: 'Logged out successfully' });
});

module.exports = router;
