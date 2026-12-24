require('dotenv').config({ path: __dirname + '/server/.env' });
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const apiRouter = require('./server/routes');
const worker = require('./server/worker');

const JWT_SECRET = (process.env.JWT_SECRET || '').trim();
if (!JWT_SECRET) {
    console.error('FATAL: JWT_SECRET environment variable is required.');
    process.exit(1);
}

const app = express();
const http = require('http');
const server = http.createServer(app);
const { Server } = require("socket.io");
const cors = require('cors');

const ALLOWED_ORIGINS = new Set([
    'https://vuecoin.anilsolmaz.com',
    'https://anilsolmaz.com',
]);
const corsOriginCheck = (origin, callback) => {
    if (!origin || ALLOWED_ORIGINS.has(origin)) {
        return callback(null, true);
    }
    return callback(null, false);
};

const io = new Server(server, {
    cors: {
        origin: corsOriginCheck,
        credentials: true,
        methods: ["GET", "POST"]
    }
});
app.set('io', io);

const CoinDataService = require('./server/services/CoinDataService');
const ListingMonitorService = require('./server/services/ListingMonitorService');
const BinanceWebSocketService = require('./server/services/BinanceWebSocketService');
const ExchangePrecisionService = require('./server/services/ExchangePrecisionService');

const TelegramBotService = require('./server/services/TelegramBotService');
const MuteService = require('./server/services/MuteService');
const PortfolioReportService = require('./server/services/PortfolioReportService');

// Initialize Real-time Services (Binance WebSocket, Listing Monitors & Precision Service)
if (process.env.NODE_ENV !== 'test') {
    BinanceWebSocketService.start();
    ExchangePrecisionService.start(); // Hourly precision updates
    MuteService.init();
    TelegramBotService.start(); // Interactive Telegram bot control center
    PortfolioReportService.start(); // Daily portfolio report scheduler (21:00 Pacific)

    ListingMonitorService.init().then(() => {
        // Run Paribu check every 1 second
        setInterval(() => {
            ListingMonitorService.checkParibuListings();
        }, 1000);
        // Run BTCTurk check every 5 seconds
        setInterval(() => {
            ListingMonitorService.checkBTCTurkListings();
        }, 5000);
    });
}

// Setup Socket.IO and start worker (24/7)
worker.setSocket(io);

io.use((socket, next) => {
    try {
        const cookieHeader = socket.handshake.headers.cookie || '';
        let token = socket.handshake.auth?.token;

        if (!token && cookieHeader) {
            const match = cookieHeader.match(/as_auth_token=([^;]+)/);
            if (match) token = match[1];
        }

        if (token) {
            const decoded = jwt.verify(token, JWT_SECRET);
            if (decoded && decoded.role === 'admin') {
                socket.isAdmin = true;
                socket.user = decoded;
                return next();
            }
        }
    } catch (e) {
        socket.isAdmin = false;
    }
    return next(new Error('Unauthorized'));
});

io.on('connection', (socket) => {
    if (socket.isAdmin) {
        socket.join('admin_subscribers');
        console.log(`🔑 [Socket.IO] Admin socket authenticated: ${socket.id}`);

        // Send full live data immediately to admin
        if (CoinDataService.coinList && Object.keys(CoinDataService.coinList).length > 0) {
            socket.emit('data_update', CoinDataService.coinList);
        }
        if (CoinDataService.settings) {
            socket.emit('settings_update', CoinDataService.settings);
        }
    } else {
        socket.join('guest_subscribers');
        console.log(`👤 [Socket.IO] Guest socket connected: ${socket.id}`);
        // Send empty/mock indication so client switches to interactive demo mode
        socket.emit('demo_mode_required', { demo: true });
    }
});

// Start the worker — runs 24/7 regardless of connected clients
if (process.env.NODE_ENV !== 'test') {
    worker.start();
}

app.disable('x-powered-by');

// Security headers (X-Content-Type-Options, X-Frame-Options, Referrer-Policy) are set by Nginx

app.use(cors({ origin: corsOriginCheck, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: '200kb' }));

const path = require('path');
const staticOptions = {
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
        }
    }
};
app.use('/api', apiRouter);

// Global Error Handler
app.use((err, req, res, next) => {
    console.error('API Error:', err.message);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({ error: 'Internal server error' });
});

// Guard: If accessing on vuecoin subdomain and NOT authenticated as admin, redirect to GitHub Demo
app.use((req, res, next) => {
    const host = req.headers.host || '';
    if (host.includes('vuecoin.anilsolmaz.com')) {
        const token = req.cookies?.as_auth_token || 
                      (req.headers.authorization && req.headers.authorization.split(' ')[1]);

        let isValidAdmin = false;
        if (token) {
            try {
                const decoded = jwt.verify(token, JWT_SECRET);
                if (decoded && decoded.role === 'admin') {
                    isValidAdmin = true;
                }
            } catch (e) {}
        }

        if (!isValidAdmin) {
            // Unauthenticated visitors are immediately redirected to the GitHub Demo
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            return res.status(200).sendFile(path.join(__dirname, 'server/guest_portal.html'));
        }
    }
    next();
});

app.use(express.static(path.join(__dirname, 'client/dist'), staticOptions));
app.use('/vuecoin', express.static(path.join(__dirname, 'client/dist'), staticOptions));

// Forward all other requests to the Vue app (for SPA routing)
app.get('*', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(__dirname, 'client/dist/index.html'));
});

const PORT = process.env.PORT || '3000';
server.listen(PORT, () => {
    console.log(`Server şu portta çalışıyor: ${PORT}`);
    // Send startup notification
    if (process.env.NODE_ENV !== 'test') {
        const TelegramService = require('./server/services/TelegramService');
        if (TelegramService.isPortfolioOnlyMode()) {
            console.log('[TelegramService] 🔕 Portfolio-only mode active: non-portfolio Telegram alerts are suppressed.');
        }
        TelegramService.broadcast('🚀 Server Started and Running!');
    }
});
