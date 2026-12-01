import 'dotenv/config';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import APP_VERSION_CONFIG from '../config/appVersion.js';
import { sendPushNotification } from '../services/pushService.js';

async function main() {
    const targetOtaVersion = String(APP_VERSION_CONFIG.otaVersion || '').trim();
    if (!targetOtaVersion) {
        console.error('❌ No otaVersion configured in config/appVersion.js');
        process.exit(1);
    }

    const mongoUri = process.env.MONGODB_URI;
    if (!mongoUri) {
        console.error('❌ MONGODB_URI is not set');
        process.exit(1);
    }

    await mongoose.connect(mongoUri);

    const notifLink = '/settings?section=version';
    const notifContent = `Yeni Oxypace güncellemesi (${targetOtaVersion}) yayınlandı. İndirmek için dokunun.`;

    const activeUsers = await User.find({ isDeleted: { $ne: true } })
        .select('_id fcmTokens fcmToken')
        .lean();

    const existing = await Notification.find({
        type: 'system',
        link: notifLink,
        content: notifContent,
    }).select('recipient').lean();
    const alreadyNotified = new Set(existing.map((n) => String(n.recipient)));

    const docs = [];
    const tokenSet = new Set();

    for (const u of activeUsers) {
        if (!alreadyNotified.has(String(u._id))) {
            docs.push({
                recipient: u._id,
                type: 'system',
                content: notifContent,
                link: notifLink,
                read: false,
            });
            if (Array.isArray(u.fcmTokens)) {
                for (const t of u.fcmTokens) {
                    if (t && typeof t === 'string' && t.trim()) tokenSet.add(t.trim());
                }
            }
            if (u.fcmToken && typeof u.fcmToken === 'string' && u.fcmToken.trim()) {
                tokenSet.add(u.fcmToken.trim());
            }
        }
    }

    if (docs.length > 0) {
        await Notification.insertMany(docs, { ordered: false }).catch(() => {});
    }

    const tokens = Array.from(tokenSet);
    let pushOk = 0;
    let pushFail = 0;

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

    console.log(
        `✅ [OTA Notify] version=${targetOtaVersion} | inApp=${docs.length} | pushTokens=${tokens.length} (ok=${pushOk}, fail=${pushFail})`
    );
    await mongoose.disconnect();
}

main().catch((err) => {
    console.error('❌ [OTA Notify] Failed:', err);
    process.exit(1);
});
