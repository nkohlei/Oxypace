import 'dotenv/config';
import { createProxyMiddleware } from 'http-proxy-middleware';
import express from 'express'; // v2.7 - Added Visual Channels
import compression from 'compression';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import passport from 'passport';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import connectDB from './config/db.js';
import { configurePassport } from './config/passport.js';
import { initializeSocket } from './sockets/index.js';
import { setupRedisAdapter } from './sockets/redisAdapter.js';
import { setupChangeStreams } from './services/realtimeChangeStream.js';
import cron from 'node-cron';
import axios from 'axios';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import postRoutes from './routes/posts.js';
import messageRoutes from './routes/messages.js';
import likesRoutes from './routes/likes.js';
import commentsRoutes from './routes/comments.js';
import followRoutes from './routes/follow.js';
import notificationRoutes from './routes/notifications.js';
import adminRoutes from './routes/admin.js';
import portalRoutes from './routes/portals.js';
import mediaRoutes from './routes/media.js';
import badgeRoutes from './routes/badges.js';
import voiceRoutes from './routes/voice.js';
import translateRoutes from './routes/translate.js';
import previewRoutes from './routes/preview.js';
import { APP_VERSION_CONFIG } from './config/appVersion.js';
import reportRoutes from './routes/reports.js';
import blogRoutes from './routes/blog.js';
import ogRoutes from './routes/og.js';
import hlsProxyRoutes from './routes/hlsProxy.js';
import { initFirebase } from './utils/firebase.js';
import { seedTanitimPortalOnBoot } from './services/tanitimService.js';
import { broadcastOtaUpdateIfNeeded } from './services/otaNotifyService.js';
import logActivity from './utils/auditLogger.js';

// Initialize Firebase Admin SDK for FCM push notifications
initFirebase();
// Models for Sitemap
import Portal from './models/Portal.js';
import User from './models/User.js';
import Post from './models/Post.js';
import BlogPost from './models/BlogPost.js';

// Security middleware imports
import helmetConfig from './middleware/helmet-config.js';
import { generalLimiter } from './middleware/rate-limit.js';
import mongoSanitize from 'express-mongo-sanitize';
import { banCheckMiddleware } from './middleware/banCheck.js';

// ES Module __dirname equivalent
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables (already handled at top of file via import 'dotenv/config')
console.log('🔍 Checking Environment Variables...');
console.log('Available Env Keys:', Object.keys(process.env).join(', '));
console.log('MONGODB_URI:', process.env.MONGODB_URI ? 'Defined' : 'Not Defined');
console.log('MONGO_URI:', process.env.MONGO_URI ? 'Defined' : 'Not Defined');
console.log('CLIENT_URL:', process.env.CLIENT_URL);
console.log('GOOGLE_CLIENT_ID:', process.env.GOOGLE_CLIENT_ID ? 'Defined' : 'Not Defined');
console.log('GOOGLE_CLIENT_SECRET:', process.env.GOOGLE_CLIENT_SECRET ? 'Defined' : 'Not Defined');
console.log('GOOGLE_CALLBACK_URL:', process.env.GOOGLE_CALLBACK_URL);

const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;

if (!mongoUri) {
    console.error('❌ CRITICAL ERROR: MongoDB URI is missing. Session storage will fail.');
}

// Initialize Express app
const app = express();
// Enable proxy trust for Vercel/Heroku (fixes HTTP/HTTPS redirect loop)
app.set('trust proxy', 1);

const httpServer = createServer(app);

// CORS Configuration
const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:3000',
    'https://oxypace.vercel.app',
    'https://oxypace.netlify.app',
    'https://oxypace.com.tr',
    'https://www.oxypace.com.tr',
    process.env.CLIENT_URL,
].filter(Boolean);

const corsOptions = {
    origin: function (origin, callback) {
        // Allow requests with no origin (like mobile apps or curl requests)
        if (!origin) {
            return callback(null, true);
        }

        if (
            allowedOrigins.includes(origin) ||
            origin.endsWith('.vercel.app') ||
            origin.endsWith('.netlify.app') ||
            origin.includes('localhost') ||
            /^http:\/\/192\.168\.\d+\.\d+:\d+$/.test(origin)
        ) {
            callback(null, true);
        } else {
            console.log('CORS blocked origin:', origin);
            callback(new Error('Not allowed by CORS'));
        }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length'],
};

// Initialize Socket.IO
const io = new Server(httpServer, {
    cors: corsOptions,
    transports: ['polling', 'websocket'],
    pingTimeout: 30000,
    pingInterval: 25000,
    maxHttpBufferSize: 5e6, // 5MB buffer for subtitle files and payloads
});
global.io = io;

// Setup Redis adapter for multi-instance socket clustering
setupRedisAdapter(io);

// Initialize Socket event handlers and presence
initializeSocket(io);

// Setup MongoDB Change Streams (initialized on primary worker after DB connect)

app.set('io', io);

// Connect to MongoDB
// Middleware (Database Connection)
app.use(async (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.includes('sitemap.xml')) {
        try {
            await connectDB();
        } catch (error) {
            console.error('DB Connection Error in Middleware:', error);
            // Don't block sitemap on DB error if possible, but we need DB for sitemap
            if (req.path.includes('sitemap.xml')) {
                console.error('Sitemap DB connection failed');
            } else {
                return res.status(500).json({ message: 'Database Connection Error' });
            }
        }
    }
    next();
});

// Middleware

// Ensure uploads directory exists
const uploadDir = path.join(__dirname, 'uploads');
// Only create directory if NOT in a serverless/read-only environment
const isServerless = process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME;
if (!isServerless && !fs.existsSync(uploadDir)) {
    try {
        fs.mkdirSync(uploadDir, { recursive: true });
        console.log('Created uploads directory');
    } catch (err) {
        console.warn('Could not create uploads directory (likely read-only fs):', err.message);
    }
}

// Configure Passport
configurePassport();

// Import Bot
import startBotLoop from './bots/newsBot.js';

import cookieParser from 'cookie-parser';

// ... (existing imports)

// Middleware
app.use(compression({
    level: 6,
    threshold: 1024, // Compress all JSON and responses larger than 1KB
    filter: (req, res) => {
        if (req.headers['x-no-compression']) {
            return false;
        }
        const url = req.originalUrl || req.url || '';
        if (url.startsWith('/api/media/') || url.startsWith('/downloads/')) {
            return false;
        }
        return compression.filter(req, res);
    }
}));
app.use(helmetConfig); // Security headers
app.use(cors(corsOptions));
app.use(mongoSanitize()); // Prevent NoSQL injection
// Rate limiting only for standard /api routes, NOT sitemap, voice channels or media/proxy streams
app.use('/api', (req, res, next) => {
    if (req.path.includes('sitemap.xml')) return next();
    const url = req.originalUrl || req.url || '';
    if (
        url.startsWith('/api/proxy') ||
        url.includes('/api/proxy') ||
        url.startsWith('/api/media') ||
        url.includes('/api/media') ||
        url.startsWith('/api/voice') ||
        url.includes('/api/voice') ||
        url.startsWith('/api/resolve-stream') ||
        url.startsWith('/api/resolve')
    ) {
        return next();
    }
    return generalLimiter(req, res, next);
});

app.use(express.json({ limit: '100mb' })); // Increased limit for large metadata
app.use(express.urlencoded({ extended: true, limit: '100mb' }));
app.use(cookieParser()); // Add cookie-parser middleware
app.use('/api', banCheckMiddleware); // Global IP and Account Ban check middleware

if (!process.env.JWT_SECRET) {
    console.error('❌ CRITICAL ERROR: JWT_SECRET environment variable is missing.');
    process.exit(1);
}

// Session middleware (required for Passport OAuth only — skipped on static/media streams)
const isProduction = process.env.NODE_ENV === 'production';
const sessionMiddleware = session({
    secret: process.env.JWT_SECRET,
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({
        mongoUrl: mongoUri,
        collectionName: 'sessions',
        ttl: 24 * 60 * 60, // 1 day
    }),
    proxy: true, // Required for Vercel/proxies
    cookie: {
        secure: isProduction, // Secure only in production (HTTPS)
        sameSite: isProduction ? 'none' : 'lax', // None required for cross-site auth flows
        maxAge: 24 * 60 * 60 * 1000, // 24 hours
    },
});
const passportInitializeMiddleware = passport.initialize();
const passportSessionMiddleware = passport.session();

app.use((req, res, next) => {
    if (req.path.startsWith('/api/media/') || req.path.startsWith('/downloads/') || req.path.startsWith('/uploads/')) {
        return next();
    }
    return sessionMiddleware(req, res, (err) => {
        if (err) return next(err);
        return passportInitializeMiddleware(req, res, (err2) => {
            if (err2) return next(err2);
            return passportSessionMiddleware(req, res, next);
        });
    });
});

// Serve uploaded files with high-performance immutable browser & proxy cache headers
app.use(
    '/uploads',
    express.static(path.join(__dirname, 'uploads'), {
        maxAge: '30d',
        immutable: true,
        etag: true,
        lastModified: true,
    })
);

// ── OG (Open Graph) Bot Middleware ───────────────────────────────────────────
// WhatsApp, Telegram, Facebook ve diğer mesajlaşma uygulamaları bir URL
// paylaşıldığında preview oluşturmak için bot olarak sunucuya GET isteği atar.
// Bu botlar JavaScript çalıştırmaz — sadece HTML'deki OG meta etiketlerini okur.
//
// Bu middleware bot User-Agent'larını tespit eder ve ilgili OG route'una yönlendirir.
// Normal kullanıcılar etkilenmez; SPA'ya gitmelerine izin verilir.

const BOT_USER_AGENTS = [
    'whatsapp', 'facebookexternalhit', 'facebot', 'twitterbot', 'telegrambot',
    'linkedinbot', 'slackbot', 'discordbot', 'pinterest', 'vkshare',
    'skype', 'viber', 'googlebot', 'bingbot', 'applebot', 'duckduckbot',
    'baiduspider', 'yandexbot', 'semrushbot', 'ahrefsbot', 'curl/',
    'python-requests', 'go-http-client', 'ogpreviewfetcher', 'preview',
    'ia_archiver', 'rogerbot',
];

const OG_PATH_PATTERNS = [
    { pattern: /^\/post\/([a-f\d]{24})$/i, route: '/og/post/$1' },
    { pattern: /^\/profile\/([a-zA-Z0-9_.]+)$/i, route: '/og/profile/$1' },
    { pattern: /^\/portal\/([a-f\d]{24})$/i, route: '/og/portal/$1' },
    { pattern: /^\/blog\/([a-zA-Z0-9_-]+)$/i, route: '/og/blog/$1' },
];

app.use((req, res, next) => {
    // Sadece GET isteklerini kontrol et
    if (req.method !== 'GET') return next();

    const ua = (req.headers['user-agent'] || '').toLowerCase();
    const isBot = BOT_USER_AGENTS.some(pattern => ua.includes(pattern));

    if (!isBot) return next();

    // Özel Kontrol: /blog/post?slug=... veya /blog/post/?slug=... (Eski/query param link yapısı)
    if ((req.path === '/blog/post' || req.path === '/blog/post/') && req.query.slug) {
        const slug = req.query.slug;
        console.log(`🤖 Bot detected (${ua.substring(0, 40)}...) → Serving OG query slug: /og/blog/${slug}`);
        req.url = `/og/blog/${slug}`;
        return next();
    }

    // Bot ise path'i OG route'u ile eşleştir
    for (const { pattern, route } of OG_PATH_PATTERNS) {
        const match = req.path.match(pattern);
        if (match) {
            // /blog/post rotasını genel /blog/:slug eşleşmesinden hariç tut
            if (match[1] === 'post' && req.path.startsWith('/blog/post')) {
                continue;
            }
            // Route placeholder'larını gerçek değerlerle değiştir
            const ogPath = route.replace('$1', match[1]);
            console.log(`🤖 Bot detected (${ua.substring(0, 40)}...) → Serving OG: ${ogPath}`);
            req.url = ogPath;
            return next();
        }
    }

    return next();
});

// OG Meta Injection Routes (bot'lar için)
app.use('/og', ogRoutes);
// ─────────────────────────────────────────────────────────────────────────────

// Latency & System Telemetry Middleware (>800ms API calls logged)
app.use('/api', (req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
        const duration = Date.now() - start;
        const fullPath = req.originalUrl || req.url || '';
        if (duration > 800 && 
            !fullPath.includes('/proxy') && 
            !fullPath.includes('/stream') && 
            !fullPath.includes('/upload') && 
            !fullPath.includes('/media') && 
            !fullPath.includes('/r2-media')
        ) {
            logActivity({
                action: 'HIGH_LATENCY',
                category: 'system',
                severity: 'warning',
                req,
                details: {
                    method: req.method,
                    path: fullPath,
                    statusCode: res.statusCode,
                    durationMs: duration
                }
            });
        }
    });
    next();
});

// Enforce strict no-store cache headers on all dynamic JSON API responses
// (skip binary/media proxy streams so R2 images and HLS video segments remain cached)
app.use('/api', (req, res, next) => {
    const p = req.path || '';
    const isMediaStream =
        p.startsWith('/media/') ||
        p.startsWith('/hls/') ||
        p.startsWith('/preview/proxy-image');
    if (!isMediaStream) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private, max-age=0');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    }
    next();
});

// Routes
app.use('/api', hlsProxyRoutes);
app.use('/api/media', hlsProxyRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/likes', likesRoutes);
app.use('/api/portals', portalRoutes);
app.use('/api/comments', commentsRoutes);
app.use('/api/follow', followRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/badges', badgeRoutes);
app.use('/api/voice', voiceRoutes);
app.use('/api/translate', translateRoutes);
app.use('/api/preview', previewRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/blog', blogRoutes);

import { exec } from 'child_process';
import crypto from 'crypto';

let isDeploying = false;

// GitHub Deploy Webhook
app.post('/api/webhook/deploy', express.json(), (req, res) => {
    const signature = req.headers['x-hub-signature-256'];
    const secret = process.env.WEBHOOK_SECRET || process.env.JWT_SECRET;
    
    if (signature && secret) {
        const hmac = crypto.createHmac('sha256', secret);
        const digest = 'sha256=' + hmac.update(JSON.stringify(req.body)).digest('hex');
        if (signature !== digest) {
            return res.status(403).json({ error: 'Invalid signature' });
        }
    }

    logActivity({
        action: 'WEBHOOK_EXECUTED',
        category: 'bot',
        req,
        details: {
            service: 'github-deploy',
            ref: req.body?.ref,
            headCommit: req.body?.head_commit?.message?.substring(0, 100)
        }
    });

    console.log('🚀 [AutoDeploy] GitHub push event received! Updating backend...');
    res.status(200).json({ message: 'Deploy triggered successfully' });

    if (isDeploying) {
        console.log('⏳ [AutoDeploy] Another deployment is already in progress, skipping duplicate.');
        return;
    }

    isDeploying = true;
    // Arka planda git fetch + reset ve pm2 reload çalıştır
    setTimeout(() => {
        // public/downloads/* is gitignored and uploaded atomically (tmp -> mv); never cp it during webhook deploys
        const deployCmd = 'OLD_HEAD=$(git rev-parse HEAD) && git fetch --depth=1 origin main && git reset --hard origin/main && mkdir -p public/downloads && git gc --prune=now --quiet && if ! git diff --quiet $OLD_HEAD HEAD -- package.json; then NODE_OPTIONS="--max-old-space-size=256" npm install --omit=dev --no-audit --no-fund; fi && (pm2 reload oxypace-backend || pm2 restart all)';
        exec(deployCmd, { cwd: '/home/ubuntu/app', env: process.env }, (err, stdout, stderr) => {
            isDeploying = false;
            if (err) {
                console.error('❌ [AutoDeploy] Execution Error:', err.message);
                console.error('❌ [AutoDeploy] Stderr:', stderr);
                return;
            }
            console.log('✅ [AutoDeploy] Output:', stdout);
        });
    }, 1000);
});

// Loader.io Verification
app.get('/loaderio-246e78c59963b4c65ec8883b750b2d5c', (req, res) => {
    res.send('loaderio-246e78c59963b4c65ec8883b750b2d5c');
});
app.get('/loaderio-246e78c59963b4c65ec8883b750b2d5c.txt', (req, res) => {
    res.send('loaderio-246e78c59963b4c65ec8883b750b2d5c');
});

// Direct APK Download Endpoint - serves latest compiled release APK with no-cache headers
app.get(['/downloads/oxypace.apk', '/download/apk', /^\/downloads\/oxypace-v?[\d.]+\.apk$/], (req, res) => {
    const candidates = [
        path.join(__dirname, 'public', 'downloads', 'oxypace.apk'),
        path.join(__dirname, 'client', 'public', 'downloads', 'oxypace.apk'),
        path.join(__dirname, 'client', 'dist-mobile', 'downloads', 'oxypace.apk')
    ];
    for (const file of candidates) {
        if (fs.existsSync(file)) {
            const stat = fs.statSync(file);
            const apkVersion = (typeof APP_VERSION_CONFIG !== 'undefined' && APP_VERSION_CONFIG?.latestVersion) ? APP_VERSION_CONFIG.latestVersion : '2.6.5';
            res.setHeader('Content-Type', 'application/vnd.android.package-archive');
            res.setHeader('Content-Length', stat.size);
            res.setHeader('Content-Disposition', `attachment; filename="oxypace-${apkVersion}.apk"`);
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
            return res.sendFile(file, { maxAge: 0, acceptRanges: true });
        }
    }
    return res.status(404).json({ error: 'APK file not found' });
});

app.get('/downloads/bundle.zip', (req, res) => {
    const candidates = [
        path.join(__dirname, 'public', 'downloads', 'bundle.zip'),
        path.join(__dirname, 'client', 'public', 'downloads', 'bundle.zip')
    ];
    for (const file of candidates) {
        if (fs.existsSync(file)) {
            const stat = fs.statSync(file);
            res.setHeader('Content-Type', 'application/zip');
            res.setHeader('Content-Length', stat.size);
            res.setHeader('Content-Disposition', 'attachment; filename="bundle.zip"');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
            return res.sendFile(file, { maxAge: 0 });
        }
    }
    return res.status(404).json({ error: 'Bundle file not found' });
});

let cachedBundleChecksum = null;

function getOtaBundleChecksum() {
    const candidates = [
        path.join(__dirname, 'public', 'downloads', 'bundle.zip'),
        path.join(__dirname, 'client', 'public', 'downloads', 'bundle.zip')
    ];
    for (const file of candidates) {
        if (fs.existsSync(file)) {
            const stat = fs.statSync(file);
            if (
                cachedBundleChecksum &&
                cachedBundleChecksum.file === file &&
                cachedBundleChecksum.size === stat.size &&
                cachedBundleChecksum.mtimeMs === stat.mtimeMs
            ) {
                return cachedBundleChecksum.sha256;
            }
            const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
            cachedBundleChecksum = {
                file,
                size: stat.size,
                mtimeMs: stat.mtimeMs,
                sha256,
            };
            return sha256;
        }
    }
    return '';
}

// Android Digital Asset Links verification for App Links (https://oxypace.com.tr/post/..., /portal/...)
app.get('/.well-known/assetlinks.json', (req, res) => {
    const candidates = [
        path.join(__dirname, 'client', 'public', '.well-known', 'assetlinks.json'),
        path.join(__dirname, 'client', 'dist', '.well-known', 'assetlinks.json'),
        path.join(__dirname, 'dist', '.well-known', 'assetlinks.json'),
    ];
    for (const file of candidates) {
        if (fs.existsSync(file)) {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            return res.sendFile(file);
        }
    }
    return res.status(404).json({ error: 'assetlinks.json not found' });
});

// App version check endpoint (public) - used by clients on startup/resume for APK & OTA checks
app.get('/api/app/version', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    const otaChecksum = getOtaBundleChecksum();
    res.json({
        ...APP_VERSION_CONFIG,
        otaChecksum,
    });
});

// Capgo CapacitorUpdater native & HeadlessUpdateWorker check endpoint
app.post('/api/app/ota-check', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    const body = req.body || {};
    const clientVerCode = parseInt(body.version_code, 10) || 0;
    const clientBundleName = String(body.version_name || 'builtin').trim();
    const clientVersionBuild = String(body.version_build || '').trim();
    const latestOta = String(APP_VERSION_CONFIG.otaVersion || '').trim();
    const builtinOta = String(APP_VERSION_CONFIG.builtinOtaVersion || '').trim();
    const minNativeCode = Number(APP_VERSION_CONFIG.otaMinNativeVersionCode || APP_VERSION_CONFIG.versionCode || 0);
    const currentNativeCode = Number(APP_VERSION_CONFIG.versionCode || 0);

    if (!latestOta || !APP_VERSION_CONFIG.otaBundleUrl || (clientVerCode > 0 && clientVerCode < minNativeCode)) {
        return res.json({ kind: 'up_to_date', message: 'Native update required before OTA' });
    }

    if (clientBundleName === latestOta || clientVersionBuild === latestOta) {
        return res.json({ kind: 'up_to_date', message: 'Already on latest OTA bundle' });
    }

    if (
        (clientBundleName === 'builtin' || clientBundleName === '' || clientBundleName === APP_VERSION_CONFIG.latestVersion) &&
        clientVerCode >= currentNativeCode &&
        builtinOta &&
        latestOta === builtinOta
    ) {
        return res.json({ kind: 'up_to_date', message: 'Builtin bundle already matches latest OTA' });
    }

    const checksum = getOtaBundleChecksum();
    if (!checksum) {
        return res.json({ kind: 'up_to_date', message: 'OTA bundle checksum unavailable' });
    }

    return res.json({
        version: latestOta,
        url: APP_VERSION_CONFIG.otaBundleUrl,
        checksum,
    });
});

import contactRoutes from './routes/contact.js';
import feedbackRoutes from './routes/feedback.js';

app.use('/api/contact', contactRoutes);
app.use('/api/feedback', feedbackRoutes);

// DIRECT SITEMAP ROUTE
app.get(['/sitemap.xml', '/api/sitemap.xml'], async (req, res) => {
    res.header('Content-Type', 'application/xml; charset=utf-8');
    res.header('Cache-Control', 'public, max-age=1800');
    try {
        const baseUrl = (process.env.CLIENT_URL || 'https://oxypace.com.tr').replace(/\/+$/, '');
        const today = new Date().toISOString().split('T')[0];
        let xml = '<?xml version="1.0" encoding="UTF-8"?>';
        xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';

        // Core Static & Sitelink Pages
        const staticPages = [
            { url: '/', priority: '1.0', freq: 'daily', lastmod: today },
            { url: '/login', priority: '0.9', freq: 'weekly', lastmod: today },
            { url: '/register', priority: '0.9', freq: 'weekly', lastmod: today },
            { url: '/search', priority: '0.85', freq: 'daily', lastmod: today },
            { url: '/blog', priority: '0.9', freq: 'daily', lastmod: today },
            { url: '/calculations', priority: '0.85', freq: 'weekly', lastmod: today },
            { url: '/calculations/hypoxia', priority: '0.75', freq: 'monthly', lastmod: today },
            { url: '/calculations/time-dilation', priority: '0.75', freq: 'monthly', lastmod: today },
            { url: '/calculations/lorentz-factor', priority: '0.75', freq: 'monthly', lastmod: today },
            { url: '/calculations/wormhole', priority: '0.75', freq: 'monthly', lastmod: today },
            { url: '/contact', priority: '0.6', freq: 'monthly', lastmod: today },
            { url: '/privacy', priority: '0.4', freq: 'monthly', lastmod: today },
            { url: '/terms', priority: '0.4', freq: 'monthly', lastmod: today },
            { url: '/blog/zamanin-yonu-entropi-ve-termodinamigin-ikinci-yasasi', priority: '0.8', freq: 'monthly', lastmod: '2026-07-14' },
            { url: '/blog/8000-metrenin-ustu-ekstrem-dagcilikta-hipoksi', priority: '0.8', freq: 'monthly', lastmod: '2026-07-12' },
            { url: '/blog/kozmik-bosluklar-ve-galaktik-iplikcikler', priority: '0.8', freq: 'monthly', lastmod: '2026-07-10' },
            { url: '/blog/karanlik-madde-haleleri-galaktik-donme-egrisi', priority: '0.8', freq: 'monthly', lastmod: '2026-07-08' },
            { url: '/blog/k2-daginda-oksijensiz-solunum-fizigi', priority: '0.8', freq: 'monthly', lastmod: '2026-07-06' },
            { url: '/blog/kuantum-tunelleme-biyolojik-mutasyon', priority: '0.8', freq: 'monthly', lastmod: '2026-07-04' }
        ];

        const seenBlogSlugs = new Set(staticPages.filter(p => p.url.startsWith('/blog/')).map(p => p.url.replace('/blog/', '')));

        staticPages.forEach(p => {
            xml += `<url><loc>${baseUrl}${p.url}</loc><lastmod>${p.lastmod}</lastmod><changefreq>${p.freq}</changefreq><priority>${p.priority}</priority></url>`;
        });

        // Dynamic EVENT HORIZON Blog Articles from MongoDB
        try {
            const articles = await BlogPost.find({ published: { $ne: false } }, 'slug updatedAt createdAt').limit(300).sort({ createdAt: -1 }).lean();
            if (articles) {
                articles.forEach(a => {
                    if (!a.slug || seenBlogSlugs.has(a.slug)) return;
                    seenBlogSlugs.add(a.slug);
                    const lastmod = (a.updatedAt || a.createdAt) ? new Date(a.updatedAt || a.createdAt).toISOString().split('T')[0] : today;
                    xml += `<url><loc>${baseUrl}/blog/${encodeURIComponent(a.slug)}</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq><priority>0.85</priority></url>`;
                });
            }
        } catch (e) { console.error('Sitemap Blog Error', e); }

        // Portals (including channels)
        let publicPortalIds = [];
        try {
            const portals = await Portal.find({ privacy: 'public' }, '_id channels updatedAt').limit(500).sort({ createdAt: -1 }).lean();
            if (portals) {
                publicPortalIds = portals.map(p => p._id);
                portals.forEach(p => {
                    const lastmod = p.updatedAt ? new Date(p.updatedAt).toISOString().split('T')[0] : today;
                    xml += `<url><loc>${baseUrl}/portal/${p._id}</loc><lastmod>${lastmod}</lastmod><changefreq>daily</changefreq><priority>0.9</priority></url>`;
                    if (p.channels && p.channels.length > 0) {
                        p.channels.forEach(ch => {
                            xml += `<url><loc>${baseUrl}/portal/${p._id}?channel=${ch._id}</loc><changefreq>daily</changefreq><priority>0.8</priority></url>`;
                        });
                    }
                });
            }
        } catch (e) { console.error('Sitemap Portal Error', e); }

        // Posts of Public Portals
        try {
            if (publicPortalIds.length > 0) {
                const posts = await Post.find({ portal: { $in: publicPortalIds }, isArchived: { $ne: true } }, '_id portal channel updatedAt createdAt')
                    .limit(1000)
                    .sort({ createdAt: -1 })
                    .lean();
                if (posts) {
                    posts.forEach(post => {
                        const channelId = post.channel ? (post.channel._id || post.channel) : 'general';
                        const lastmod = (post.updatedAt || post.createdAt) ? new Date(post.updatedAt || post.createdAt).toISOString().split('T')[0] : today;
                        xml += `<url><loc>${baseUrl}/portal/${post.portal}?channel=${channelId}&amp;post=${post._id}</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq><priority>0.65</priority></url>`;
                    });
                }
            }
        } catch (e) { console.error('Sitemap Post Error', e); }

        // Users (exclude bots)
        try {
            const users = await User.find({ isBot: { $ne: true } }, 'username createdAt').limit(500).sort({ createdAt: -1 }).lean();
            if (users) users.forEach(u => {
                if (!u.username) return;
                xml += `<url><loc>${baseUrl}/profile/${encodeURIComponent(u.username)}</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>`;
            });
        } catch (e) { console.error('Sitemap User Error', e); }

        xml += '</urlset>';
        res.send(xml);
    } catch (e) {
        console.error('Sitemap Generation Error:', e);
        res.status(500).send('<error>Sitemap failed</error>');
    }
});


// ──────────────────────────────────────────────────────────────────────────────
// BLOG PROXY — Next.js blog (EVENT HORIZON) → port 3001
// Sadece BLOG_ORIGIN env set edildiğinde aktif (local dev).
// Production'da Netlify bu yönlendirmeyi halleder.
// ──────────────────────────────────────────────────────────────────────────────
if (process.env.BLOG_ORIGIN) {
    const blogProxy = createProxyMiddleware({
        target: process.env.BLOG_ORIGIN,
        changeOrigin: true,
        on: {
            error: (err, req, res) => {
                console.error('Blog proxy error:', err.message);
                if (!res.headersSent) {
                    res.status(502).send(
                        '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Blog başlatılıyor...</title></head>' +
                        '<body style="font-family:system-ui;text-align:center;padding:60px;">' +
                        '<h2>Blog başlatılıyor, lütfen birkaç saniye bekleyin ve sayfayı yenileyin.</h2>' +
                        '<p style="color:#888">Next.js blog süreci hazır değil.</p></body></html>'
                    );
                }
            },
        },
    });

    // Proxy yönlendirme: API/sistem rotaları dışındakileri blog'a ilet
    app.use((req, res, next) => {
        const p = req.path;
        const isReserved = (
            p.startsWith('/api') ||
            p.startsWith('/og') ||
            p.startsWith('/uploads') ||
            p.startsWith('/sitemap') ||
            p.startsWith('/socket.io')
        );
        if (isReserved) return next();
        return blogProxy(req, res, next);
    });

    console.log(`🌐 Blog proxy aktif → ${process.env.BLOG_ORIGIN}`);
}

// Global Error Handler
app.use((err, req, res, next) => {
    console.error('Unhandled Error:', err);
    res.status(500).json({
        message: err.message || 'Global Server Error',
        stack: process.env.NODE_ENV === 'production' ? null : err.stack,
    });
});

// Health check
app.get('/api/health', (req, res) => {
    res.json({
        status: 'ok',
        message: 'GlobalMessage API is running',
        version: '2.6 - Sitemap Integrated',
        timestamp: new Date().toISOString(),
    });
});

// Socket.IO, Redis adapter, and Change Streams are already initialized above at lines 129-136


const repairUserFriendships = async () => {
    try {
        console.log('🔧 Starting user friendship repair & deduplication...');
        const users = await User.find({}).select('username followers following followRequests followerCount followingCount');
        let repairedCount = 0;
        for (const user of users) {
            let modified = false;

            const deduplicateArray = (arr) => {
                if (!Array.isArray(arr)) return [];
                const seen = new Set();
                return arr.filter(item => {
                    if (!item) return false;
                    const strVal = item.toString();
                    if (seen.has(strVal)) return false;
                    seen.add(strVal);
                    return true;
                });
            };

            const cleanFollowers = deduplicateArray(user.followers);
            if (cleanFollowers.length !== (user.followers || []).length) {
                user.followers = cleanFollowers;
                modified = true;
            }

            const cleanFollowing = deduplicateArray(user.following);
            if (cleanFollowing.length !== (user.following || []).length) {
                user.following = cleanFollowing;
                modified = true;
            }

            const cleanRequests = deduplicateArray(user.followRequests);
            if (cleanRequests.length !== (user.followRequests || []).length) {
                user.followRequests = cleanRequests;
                modified = true;
            }

            if (user.followerCount !== user.followers.length) {
                user.followerCount = user.followers.length;
                modified = true;
            }
            if (user.followingCount !== user.following.length) {
                user.followingCount = user.following.length;
                modified = true;
            }

            if (modified) {
                await user.save();
                repairedCount++;
                console.log(`🔧 Repaired friendship arrays & counts for user: @${user.username}`);
            }
        }
        console.log(`✅ User friendship repair complete. Repaired ${repairedCount} users.`);
    } catch (err) {
        console.error('⚠️ Error running user friendship repair:', err);
    }
};

const cleanupExpiredTouristAdmins = async () => {
    try {
        const now = new Date();
        const expiredUsers = await User.find({
            isTouristAdmin: true,
            touristAdminExpiresAt: { $lt: now }
        });

        if (expiredUsers.length > 0) {
            console.log(`🧹 Found ${expiredUsers.length} expired tourist admins. Revoking permissions...`);
            logActivity({
                action: 'CRON_CLEANUP_EXPIRED_ADMINS',
                category: 'system',
                details: { count: expiredUsers.length }
            });
            const Notification = await import('./models/Notification.js').then(m => m.default);
            for (const user of expiredUsers) {
                user.isTouristAdmin = false;
                user.touristAdminExpiresAt = null;
                user.assignedBy = '';
                await user.save();

                try {
                    const { isInAppNotificationEnabledForUser, isPushEnabledForUser, collectUserFcmTokens } = await import('./utils/notificationPreferences.js');
                    if (isInAppNotificationEnabledForUser(user, 'account_update')) {
                        await Notification.create({
                            recipient: user._id,
                            type: 'system',
                            content: 'Turist Admin yetkilerinizin süresi doldu. Standart yetkilere geri döndünüz.',
                            skipPush: true,
                        });
                    }

                    const userTokens = collectUserFcmTokens(user);
                    if (userTokens.length > 0 && isPushEnabledForUser(user, 'account_update')) {
                        const { sendPushNotification } = await import('./services/pushService.js');
                        await sendPushNotification(userTokens, {
                            title: 'Yetki Süresi Doldu',
                            body: 'Turist Admin yetkilerinizin süresi doldu.',
                            data: {
                                type: 'account_update',
                                url: '/',
                                route: '/',
                                targetUserId: user._id.toString(),
                                recipientUserId: user._id.toString()
                            }
                        });
                    }

                    const io = app.get('io');
                    if (io) {
                        io.to(user._id.toString()).emit('tourist_admin_expired', {
                            message: 'Turist Admin yetkilerinizin süresi doldu.'
                        });
                        io.to(user._id.toString()).emit('tourist_admin_revoked', {
                            message: 'Turist Admin yetkilerinizin süresi doldu.'
                        });
                    }
                } catch (notifErr) {
                    console.error(`Error notifying expired tourist admin ${user.username}:`, notifErr);
                }
            }
        }
    } catch (err) {
        console.error('⚠️ Error cleaning up expired tourist admins:', err);
    }
};

const deduplicateDeviceFcmTokens = async () => {
    try {
        const users = await User.find({
            isDeleted: { $ne: true },
            $or: [
                { fcmTokens: { $exists: true, $ne: [] } },
                { fcmToken: { $exists: true, $ne: null } }
            ]
        }).sort({ lastActive: -1, updatedAt: -1 });

        const seenTokens = new Set();
        let cleanedUsersCount = 0;

        for (const user of users) {
            let modified = false;
            const currentTokens = Array.isArray(user.fcmTokens) ? [...user.fcmTokens] : [];
            if (user.fcmToken && !currentTokens.includes(user.fcmToken)) {
                currentTokens.push(user.fcmToken);
            }

            const uniqueTokens = [];
            for (const t of currentTokens) {
                const tokenStr = typeof t === 'string' ? t.trim() : (t?.token ? String(t.token).trim() : '');
                if (!tokenStr) continue;

                if (!seenTokens.has(tokenStr)) {
                    seenTokens.add(tokenStr);
                    uniqueTokens.push(tokenStr);
                } else {
                    modified = true;
                }
            }

            if (user.fcmToken && !uniqueTokens.includes(user.fcmToken)) {
                user.fcmToken = uniqueTokens[0] || null;
                modified = true;
            }

            if (modified || uniqueTokens.length !== (user.fcmTokens?.length || 0)) {
                user.fcmTokens = uniqueTokens;
                await user.save();
                cleanedUsersCount++;
            }
        }
        if (cleanedUsersCount > 0) {
            console.log(`🧹 [FCM Deduplication] Disassociated shared device tokens from ${cleanedUsersCount} inactive accounts.`);
        }
    } catch (e) {
        console.warn('⚠️ [FCM Deduplication] Error:', e.message);
    }
};

// Start server unconditionally
const PORT = process.env.PORT || 5000;
httpServer.listen(PORT, async () => {
        console.log(`🚀 Server running on port ${PORT}`);
        console.log(`📡 Socket.IO ready for real-time connections`);
        console.log('✅ Backend updated: v2.6 - Sitemap Integrated');

        try {
            await connectDB();
        } catch (err) {
            console.error('⚠️ Boot DB connect failed:', err.message);
        }

        // Atomic MongoDB lease-based Cluster Leader Election:
        // PM2 cluster reloads can report identical NODE_APP_INSTANCE across workers, so we elect
        // exactly ONE active leader via MongoDB atomic lease to own News Bots, ChangeStreams, and Cron Jobs.
        const workerId = `${os.hostname()}-${process.pid}-${process.env.pm_id ?? 'single'}`;
        const LEADER_LOCK_ID = 'oxypace_primary_worker';
        const LEASE_DURATION_MS = 60 * 1000;
        const HEARTBEAT_INTERVAL_MS = 20 * 1000;
        let isPrimaryLeader = false;
        let primaryTasksStarted = false;

        const tryAcquireOrRenewLeaderLease = async () => {
            try {
                if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
                    return false;
                }
                const now = new Date();
                const expiresAt = new Date(now.getTime() + LEASE_DURATION_MS);
                const col = mongoose.connection.db.collection('cluster_locks');
                const result = await col.findOneAndUpdate(
                    {
                        _id: LEADER_LOCK_ID,
                        $or: [
                            { owner: workerId },
                            { expiresAt: { $lte: now } }
                        ]
                    },
                    {
                        $set: {
                            owner: workerId,
                            expiresAt,
                            updatedAt: now,
                            pid: process.pid,
                            pmId: process.env.pm_id ?? null
                        },
                        $setOnInsert: {
                            createdAt: now
                        }
                    },
                    { upsert: true, returnDocument: 'after' }
                );
                const doc = result?.value !== undefined ? result.value : result;
                return Boolean(doc && doc.owner === workerId);
            } catch (err) {
                if (err?.code === 11000) {
                    // Simultaneous upsert race lost cleanly to another worker
                    return false;
                }
                console.warn('⚠️ Leader lease check error:', err.message);
                return false;
            }
        };

        const startPrimaryTasksOnce = async () => {
            if (primaryTasksStarted) return;
            primaryTasksStarted = true;
            console.log(`👑 Primary Cluster Leader Elected (workerId=${workerId}, pid=${process.pid}, pm_id=${process.env.pm_id ?? 'N/A'})`);
            setupChangeStreams(io);
            try {
                await repairUserFriendships();
                await cleanupExpiredTouristAdmins();
                await deduplicateDeviceFcmTokens();
            } catch (err) {
                console.error('⚠️ Boot DB repair failed:', err.message);
            }
            try {
                await seedTanitimPortalOnBoot();
            } catch (seedErr) {
                console.error('⚠️ seedTanitimPortalOnBoot error:', seedErr.message);
            }
            if (process.env.NODE_ENV === 'production' || process.env.AUTO_OTA_NOTIFY === 'true') {
                try {
                    await broadcastOtaUpdateIfNeeded({ source: 'auto-boot' });
                } catch (otaErr) {
                    console.error('⚠️ broadcastOtaUpdateIfNeeded error:', otaErr.message);
                }
            }
            startBotLoop(io, () => isPrimaryLeader);

            // Keep-Alive Cron Job
            cron.schedule('*/10 * * * *', async () => {
                if (!isPrimaryLeader) return;
                try {
                    const port = process.env.PORT || 5000;
                    await axios.get(`http://127.0.0.1:${port}/api/health`);
                } catch (error) {
                    console.error('⚠️ Self-ping failed:', error.message);
                }
            });

            // Expired Tourist Admin Cleanup Cron Job (Runs every minute)
            cron.schedule('* * * * *', async () => {
                if (!isPrimaryLeader) return;
                await cleanupExpiredTouristAdmins();
            });
        };

        const evaluateLeadership = async () => {
            const acquired = await tryAcquireOrRenewLeaderLease();
            if (acquired && !isPrimaryLeader) {
                isPrimaryLeader = true;
                await startPrimaryTasksOnce();
            } else if (!acquired && isPrimaryLeader) {
                isPrimaryLeader = false;
                console.warn(`⚠️ Lost primary cluster leadership (${workerId})`);
            }
        };

        await evaluateLeadership();
        setInterval(() => {
            evaluateLeadership().catch(() => {});
        }, HEARTBEAT_INTERVAL_MS);

        const releaseLeaderLeaseOnExit = async () => {
            if (!isPrimaryLeader) return;
            isPrimaryLeader = false;
            try {
                if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
                    await mongoose.connection.db.collection('cluster_locks').deleteOne({
                        _id: LEADER_LOCK_ID,
                        owner: workerId
                    });
                }
            } catch (_) {}
        };

        process.once('SIGINT', () => { releaseLeaderLeaseOnExit().finally(() => process.exit(0)); });
        process.once('SIGTERM', () => { releaseLeaderLeaseOnExit().finally(() => process.exit(0)); });
    });

export default app;
