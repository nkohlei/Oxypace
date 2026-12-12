import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import APP_VERSION_CONFIG from '../config/appVersion.js';
import { sendPushNotification } from './pushService.js';
import { isPushEnabledForUser, isInAppNotificationEnabledForUser, collectUserFcmTokens } from '../utils/notificationPreferences.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BUNDLE_PATH = path.join(__dirname, '..', 'public', 'downloads', 'bundle.zip');
const BROADCAST_COLLECTION = 'ota_release_broadcasts';
const MIN_BUNDLE_BYTES = 100 * 1024; // 100 KB sanity floor

/**
 * Broadcasts an in-app + FCM push notification to all active users for the
 * currently configured APP_VERSION_CONFIG.otaVersion.
 *
 * Uses an atomic MongoDB document claim (`_id: targetOtaVersion`) so across
 * PM2 cluster workers, restarts, and redeploys each OTA version is broadcast
 * strictly once.
 */
export async function broadcastOtaUpdateIfNeeded({
    force = false,
    requireBundleFile = true,
    source = 'auto-boot',
} = {}) {
    const targetOtaVersion = String(APP_VERSION_CONFIG.otaVersion || '').trim();
    if (!targetOtaVersion) {
        return { skipped: true, reason: 'no_ota_version' };
    }

    if (!force && APP_VERSION_CONFIG.silentOta === true) {
        console.log(`🔕 [OTA AutoNotify] Silent OTA flag enabled for ${targetOtaVersion} — skipping update notification.`);
        return { skipped: true, reason: 'silent_ota', version: targetOtaVersion };
    }

    if (requireBundleFile) {
        try {
            const stat = fs.statSync(BUNDLE_PATH);
            if (!stat.isFile() || stat.size < MIN_BUNDLE_BYTES) {
                console.warn(`⚠️ [OTA AutoNotify] Skipping ${targetOtaVersion}: bundle.zip missing or too small (${stat?.size ?? 0} bytes).`);
                return { skipped: true, reason: 'bundle_not_ready', version: targetOtaVersion };
            }
        } catch {
            console.warn(`⚠️ [OTA AutoNotify] Skipping ${targetOtaVersion}: public/downloads/bundle.zip not found.`);
            return { skipped: true, reason: 'bundle_missing', version: targetOtaVersion };
        }
    }

    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
        return { skipped: true, reason: 'db_not_ready', version: targetOtaVersion };
    }

    const col = mongoose.connection.db.collection(BROADCAST_COLLECTION);
    let claimed = false;

    if (!force) {
        try {
            await col.insertOne({
                _id: targetOtaVersion,
                version: targetOtaVersion,
                status: 'sending',
                source,
                claimedAt: new Date(),
                pid: process.pid,
                pmId: process.env.pm_id ?? null,
            });
            claimed = true;
        } catch (err) {
            if (err?.code === 11000) {
                return { skipped: true, reason: 'already_broadcast', version: targetOtaVersion };
            }
            throw err;
        }
    }

    const notifLink = '/settings?section=version';
    const notifContent = `Yeni Oxypace güncellemesi (${targetOtaVersion}) yayınlandı. İndirmek için dokunun.`;

    let inAppSent = 0;
    let pushOk = 0;
    let pushFail = 0;

    try {
        const activeUsers = await User.find({ isDeleted: { $ne: true } })
            .select('_id fcmTokens fcmToken settings')
            .lean();

        const existing = await Notification.find({
            type: { $in: ['system', 'app_update'] },
            link: notifLink,
            content: notifContent,
        })
            .select('recipient')
            .lean();
        const alreadyNotified = new Set(existing.map((n) => String(n.recipient)));

        const docs = [];
        const tokenSet = new Set();

        for (const u of activeUsers) {
            if (!alreadyNotified.has(String(u._id))) {
                if (isInAppNotificationEnabledForUser(u, 'app_update')) {
                    docs.push({
                        recipient: u._id,
                        type: 'system',
                        content: notifContent,
                        link: notifLink,
                        read: false,
                    });
                }
                if (isPushEnabledForUser(u, 'app_update')) {
                    for (const t of collectUserFcmTokens(u)) {
                        tokenSet.add(t);
                    }
                }
            }
        }

        if (docs.length > 0) {
            await Notification.insertMany(docs, { ordered: false }).catch((err) => {
                console.warn('⚠️ [OTA AutoNotify] insertMany partial error:', err?.message);
            });
            inAppSent = docs.length;
        }

        const tokens = Array.from(tokenSet);
        for (let i = 0; i < tokens.length; i += 500) {
            const batch = tokens.slice(i, i + 500);
            const resp = await sendPushNotification(batch, {
                title: 'Yeni Oxypace Güncellemesi',
                body: `Oxypace ${targetOtaVersion} hazır! İndirmek için dokunun.`,
                data: {
                    type: 'app_update',
                    targetUserId: 'all',
                    url: notifLink,
                    route: notifLink,
                    otaVersion: targetOtaVersion,
                },
            });
            pushOk += resp?.successCount || 0;
            pushFail += resp?.failureCount || 0;
        }

        await col.updateOne(
            { _id: targetOtaVersion },
            {
                $set: {
                    version: targetOtaVersion,
                    status: 'sent',
                    source,
                    inAppCount: inAppSent,
                    pushTokenCount: tokens.length,
                    pushOk,
                    pushFail,
                    completedAt: new Date(),
                },
            },
            { upsert: true }
        );

        console.log(
            `✅ [OTA AutoNotify] version=${targetOtaVersion} source=${source} | inApp=${inAppSent} | pushTokens=${tokens.length} (ok=${pushOk}, fail=${pushFail})`
        );

        return {
            skipped: false,
            version: targetOtaVersion,
            inAppCount: inAppSent,
            pushTokenCount: tokens.length,
            pushOk,
            pushFail,
        };
    } catch (err) {
        if (claimed && inAppSent === 0 && pushOk === 0) {
            await col.deleteOne({ _id: targetOtaVersion, status: 'sending' }).catch(() => {});
        }
        throw err;
    }
}

export default broadcastOtaUpdateIfNeeded;
