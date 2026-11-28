import admin from 'firebase-admin';
import { R2_DOMAIN, PROXY_BASE } from '../utils/mediaConfig.js';

/**
 * Constructs the safe image URL for Android push notifications.
 * Uses the backend proxy URL instead of the direct R2 CDN URL,
 * because Cloudflare R2 (pub-xxx.r2.dev) is blocked by Turkish ISPs.
 */
export const constructNotifImageUrl = (key) => {
    if (!key) return null;

    let cleanKey = String(key);

    // Strip any existing proxy path prefixes
    if (cleanKey.includes('/api/media/')) {
        cleanKey = cleanKey.substring(cleanKey.indexOf('/api/media/') + 11);
    } else if (cleanKey.includes('/r2-media/')) {
        cleanKey = cleanKey.substring(cleanKey.indexOf('/r2-media/') + 10);
    }

    // Decode URL-encoded characters (e.g. %2F, %3A)
    try { 
        cleanKey = decodeURIComponent(cleanKey); 
    } catch (e) {}

    // Check again after decoding for proxy prefixes
    if (cleanKey.includes('/api/media/')) {
        cleanKey = cleanKey.substring(cleanKey.indexOf('/api/media/') + 11);
    } else if (cleanKey.includes('/r2-media/')) {
        cleanKey = cleanKey.substring(cleanKey.indexOf('/r2-media/') + 10);
    }

    // Strip direct R2 domain or any r2.dev domain
    if (cleanKey.startsWith(R2_DOMAIN)) {
        cleanKey = cleanKey.slice(R2_DOMAIN.length).replace(/^\//, '');
    } else if (cleanKey.includes('.r2.dev/')) {
        cleanKey = cleanKey.substring(cleanKey.indexOf('.r2.dev/') + 8);
    }

    // If it's an unrelated external URL (e.g. external image host), keep as-is
    if (cleanKey.startsWith('http')) return cleanKey;

    // Normalize leading slashes
    cleanKey = cleanKey.replace(/^\/+/, '');

    // Return safe backend proxy URL accessible across all Turkish ISPs without blocking
    return `${PROXY_BASE}${cleanKey}`;
};

// Initialize Firebase Admin (supports both env var and firebase-service-account.json file)
let isInitialized = false;

import fs from 'fs';
import path from 'path';

try {
    if (admin.apps.length === 0) {
        let serviceAccount = null;
        const keyPath = path.resolve(process.cwd(), 'firebase-service-account.json');
        if (fs.existsSync(keyPath)) {
            serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
        } else if (process.env.FIREBASE_SERVICE_ACCOUNT) {
            serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
        }

        if (serviceAccount) {
            admin.initializeApp({
                credential: admin.credential.cert(serviceAccount)
            });
            isInitialized = true;
            console.log('📱 [PushService] Firebase Admin initialized successfully.');
        } else {
            console.warn('⚠️ [PushService] FIREBASE_SERVICE_ACCOUNT not found in environment or file. Push notifications will be disabled.');
        }
    } else {
        isInitialized = true;
    }
} catch (error) {
    console.error('❌ [PushService] Failed to initialize Firebase Admin:', error);
}

/**
 * Send a push notification to specific FCM tokens
 * @param {Array<String>} tokens - Array of device FCM tokens
 * @param {Object} payload - Notification payload { title, body, data }
 */
export const sendPushNotification = async (tokens, payload) => {
    if (!tokens || tokens.length === 0) {
        console.log('ℹ️ [PushService] No recipient tokens provided, skipping push.');
        return null;
    }

    if (!isInitialized) {
        // Try lazy re-init if Firebase was not ready on load
        if (admin.apps.length > 0) {
            isInitialized = true;
        } else {
            try {
                let serviceAccount = null;
                const keyPath = path.resolve(process.cwd(), 'firebase-service-account.json');
                if (fs.existsSync(keyPath)) {
                    serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
                } else if (process.env.FIREBASE_SERVICE_ACCOUNT) {
                    serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
                }
                if (serviceAccount) {
                    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
                    isInitialized = true;
                }
            } catch (e) {
                console.warn('⚠️ [PushService] Lazy Firebase re-init error:', e.message);
            }
        }
    }

    if (!isInitialized) {
        console.warn('⚠️ [PushService] Push requested but Firebase is not initialized.');
        return null;
    }

    try {
        const absoluteImageUrl = payload.image ? constructNotifImageUrl(payload.image) : undefined;
        const rawData = payload.data || {};
        const sanitizedData = {};

        for (const [key, val] of Object.entries(rawData)) {
            if (val !== undefined && val !== null) {
                if (
                    (key === 'senderAvatar' ||
                        key === 'portalAvatar' ||
                        key === 'authorAvatar' ||
                        key === 'avatar' ||
                        key === 'image' ||
                        key === 'coverImage' ||
                        key === 'postMedia' ||
                        key === 'pdfThumbnailUrl') &&
                    typeof val === 'string' &&
                    val.length > 0
                ) {
                    sanitizedData[key] = constructNotifImageUrl(val) || val;
                } else {
                    sanitizedData[key] = String(val);
                }
            }
        }

        const notificationTitle = String(payload.title || 'Oxypace');
        const notificationBody = String(payload.body || '');

        // Determine appropriate notification channel based on type
        const notifType = sanitizedData.type || 'message';
        let channelId = 'oxypace_messages_v2';
        if (notifType === 'voice_invite') {
            channelId = 'oxypace_voice_invite_v2';
        } else {
            channelId = 'oxypace_messages_v3';
        }

        // Custom-rendered notifications use OxypaceMessagingService.onMessageReceived()
        // so that single-active-session isolation (activeUserId verification) and custom circular avatars
        // are always enforced on the device before any notification is shown.
        const isCustomHandled = true;

        const message = {
            // For custom-rendered notifications (messages and voice invites), omit the top-level
            // notification object so Android OS does not intercept with generic system tray notification.
            // For all other types, include the notification block so Android OS displays it even when app is killed.
            ...(!isCustomHandled && {
                notification: {
                    title: notificationTitle,
                    body: notificationBody,
                    ...(absoluteImageUrl && { imageUrl: absoluteImageUrl }),
                }
            }),
            data: {
                title: notificationTitle,
                body: notificationBody,
                channelId: channelId,
                ...sanitizedData,
                ...(absoluteImageUrl && { 
                    image: absoluteImageUrl, 
                    bigPicture: absoluteImageUrl,
                    picture: absoluteImageUrl,
                    style: 'bigpicture',
                    fcm_options: JSON.stringify({ image: absoluteImageUrl })
                }),
            },
            android: {
                priority: 'high',
                ttl: 24 * 60 * 60 * 1000, // 24 hours TTL
                ...(!isCustomHandled && {
                    notification: {
                        channelId: channelId,
                        priority: 'max',
                        visibility: 'private',
                        sound: 'default',
                        defaultSound: true,
                        defaultVibrateTimings: true,
                        clickAction: 'OPEN_ROUTE',
                        ...(absoluteImageUrl && { imageUrl: absoluteImageUrl }),
                    }
                })
            },
            tokens: tokens, // Multicast message
        };

        console.log(`📡 [PushService] Sending push to ${tokens.length} token(s) | Type: ${notifType} | Title: "${notificationTitle}"`);
        const response = await admin.messaging().sendEachForMulticast(message);
        console.log(`✅ [PushService] Sent results: Success: ${response.successCount}, Failures: ${response.failureCount}`);
        
        if (response.failureCount > 0) {
            const failedTokens = [];
            for (let idx = 0; idx < response.responses.length; idx++) {
                const resp = response.responses[idx];
                if (!resp.success) {
                    const token = tokens[idx];
                    failedTokens.push(token);
                    console.warn(`⚠️ [PushService] Failed token [${idx}]: ${token.substring(0, 15)}... Error:`, resp.error?.code || resp.error?.message);
                    
                    // Automatically clean up expired/invalid/unregistered tokens from MongoDB
                    if (resp.error && (
                        resp.error.code === 'messaging/registration-token-not-registered' ||
                        resp.error.code === 'messaging/invalid-registration-token' ||
                        resp.error.message === 'NotRegistered'
                    )) {
                        try {
                            const User = (await import('../models/User.js')).default;
                            await User.updateMany(
                                { $or: [{ fcmTokens: token }, { fcmToken: token }] },
                                { 
                                    $pull: { fcmTokens: token },
                                    $unset: { fcmToken: "" }
                                }
                            );
                            console.log(`🧹 [PushService] Cleaned unregistered token from DB: ${token.substring(0, 15)}...`);
                        } catch (cleanErr) {
                            console.error('Failed to clean up invalid token from database:', cleanErr);
                        }
                    }
                }
            }
        }
        
        return response;
    } catch (error) {
        console.error('❌ [PushService] Error sending push notification:', error);
        throw error;
    }
};

/**
 * Send a silent, data-only high-priority push to wake killed/background Android
 * clients and enqueue Capgo HeadlessUpdateWorker without showing any notification.
 * @param {Array<String>} tokens
 * @param {String} otaVersion
 */
export const sendSilentOtaPush = async (tokens, otaVersion) => {
    if (!tokens || tokens.length === 0) {
        return { successCount: 0, failureCount: 0 };
    }

    if (!isInitialized) {
        if (admin.apps.length > 0) {
            isInitialized = true;
        } else {
            try {
                let serviceAccount = null;
                const keyPath = path.resolve(process.cwd(), 'firebase-service-account.json');
                if (fs.existsSync(keyPath)) {
                    serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
                } else if (process.env.FIREBASE_SERVICE_ACCOUNT) {
                    serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
                }
                if (serviceAccount) {
                    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
                    isInitialized = true;
                }
            } catch (e) {
                console.warn('⚠️ [PushService] Lazy Firebase re-init error (silent OTA):', e.message);
            }
        }
    }

    if (!isInitialized) {
        console.warn('⚠️ [PushService] Silent OTA requested but Firebase is not initialized.');
        return { successCount: 0, failureCount: tokens.length };
    }

    try {
        const message = {
            data: {
                type: 'ota_update',
                otaVersion: String(otaVersion || ''),
                silent: 'true',
                timestamp: String(Date.now()),
            },
            android: {
                priority: 'high',
                ttl: 24 * 60 * 60 * 1000,
            },
            tokens,
        };

        const response = await admin.messaging().sendEachForMulticast(message);
        console.log(`📡 [PushService] Silent OTA push (${otaVersion}): Success=${response.successCount}, Failed=${response.failureCount}`);

        if (response.failureCount > 0) {
            for (let idx = 0; idx < response.responses.length; idx++) {
                const resp = response.responses[idx];
                if (!resp.success && resp.error && (
                    resp.error.code === 'messaging/registration-token-not-registered' ||
                    resp.error.code === 'messaging/invalid-registration-token' ||
                    resp.error.message === 'NotRegistered'
                )) {
                    const badToken = tokens[idx];
                    try {
                        const User = (await import('../models/User.js')).default;
                        await User.updateMany(
                            { $or: [{ fcmTokens: badToken }, { fcmToken: badToken }] },
                            { $pull: { fcmTokens: badToken }, $unset: { fcmToken: '' } }
                        );
                    } catch (_) {}
                }
            }
        }
        return response;
    } catch (error) {
        console.error('❌ [PushService] Error sending silent OTA push:', error);
        throw error;
    }
};

export default { sendPushNotification, sendSilentOtaPush };

