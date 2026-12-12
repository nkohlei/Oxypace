import { Capacitor, registerPlugin } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';

const ChatNotificationManager = registerPlugin('ChatNotificationManager');

/**
 * Tell native Android whether the user is actively viewing/chatting with a specific partner.
 * When active, native OxypaceMessagingService completely suppresses all device notifications,
 * screen wakeups, vibrations and sounds from this partner.
 * @param {string|null} partnerId - Partner user ID, or null when exiting chat.
 */
export const setActiveChatPartner = async (partnerId = null) => {
    if (!Capacitor.isNativePlatform()) return;
    try {
        const strPartnerId = partnerId ? String(partnerId).trim() : null;
        await ChatNotificationManager.setActiveChatPartner({ partnerId: strPartnerId });
    } catch (err) {
        console.warn('Failed to set active chat partner on native layer:', err);
    }
};

/**
 * Dismiss delivered push and local notifications for a specific sender or message conversation.
 * Cancels native Android notifications directly via NotificationManager, plus Capacitor layers.
 * @param {string|null} senderId - Target sender user ID to clear notifications for. If null, clears all message notifications.
 */
export const dismissDeliveredMessageNotifications = async (senderId = null) => {
    if (!Capacitor.isNativePlatform()) return;

    const strSenderId = senderId ? String(senderId).trim() : null;

    // 1. Native Android direct NotificationManager cancellation
    try {
        if (strSenderId) {
            await ChatNotificationManager.clearNotificationForSender({ senderId: strSenderId });
        } else {
            await ChatNotificationManager.clearAllMessageNotifications();
        }
    } catch (err) {
        console.warn('Failed to dismiss native Android notification:', err);
    }

    // 2. Remove from LocalNotifications
    try {
        const delivered = await LocalNotifications.getDeliveredNotifications();
        if (delivered?.notifications && delivered.notifications.length > 0) {
            const matches = delivered.notifications.filter((n) => {
                const extra = n.extra || {};
                const isMsg = extra.type === 'message' || extra.url?.includes('/inbox/') || extra.route?.includes('/inbox/');
                if (!isMsg) return false;
                if (!strSenderId) return true;

                const notifSender = String(extra.senderId || extra.sender || '').trim();
                const url = String(extra.url || extra.route || '');
                return notifSender === strSenderId || url.includes(`/inbox/${strSenderId}`) || url.includes(`/messages/${strSenderId}`);
            });

            if (matches.length > 0) {
                await LocalNotifications.removeDeliveredNotifications({
                    notifications: matches.map((m) => ({ id: m.id }))
                });
                console.log(`🧹 Dismissed ${matches.length} local notification(s) for sender ${strSenderId || 'all'}`);
            }
        }
    } catch (err) {
        console.warn('Failed to dismiss local delivered notifications:', err);
    }

    // 3. Remove from PushNotifications
    try {
        const deliveredPush = await PushNotifications.getDeliveredNotifications();
        if (deliveredPush?.notifications && deliveredPush.notifications.length > 0) {
            const matchesPush = deliveredPush.notifications.filter((n) => {
                const data = n.data || {};
                const isMsg = data.type === 'message' || data.url?.includes('/inbox/') || data.route?.includes('/inbox/');
                if (!isMsg) return false;
                if (!strSenderId) return true;

                const notifSender = String(data.senderId || data.sender || '').trim();
                const url = String(data.url || data.route || '');
                return notifSender === strSenderId || url.includes(`/inbox/${strSenderId}`) || url.includes(`/messages/${strSenderId}`);
            });

            if (matchesPush.length > 0) {
                await PushNotifications.removeDeliveredNotifications({
                    notifications: matchesPush
                });
                console.log(`🧹 Dismissed ${matchesPush.length} push notification(s) for sender ${strSenderId || 'all'}`);
            }
        }
    } catch (pushErr) {
        console.warn('Failed to dismiss push delivered notifications:', pushErr);
    }
};

/**
 * Tell native Android which portal/channel the user is actively viewing right now.
 * While viewing that portal/channel, device notifications for it are suppressed and unread history is cleared.
 */
export const setActivePortalChannel = async (portalId = null, channelId = null) => {
    if (!Capacitor.isNativePlatform()) return;
    try {
        await ChatNotificationManager.setActivePortalChannel({
            portalId: portalId ? String(portalId).trim() : null,
            channelId: channelId ? String(channelId).trim() : null
        });
    } catch (err) {
        console.warn('Failed to set active portal channel on native layer:', err);
    }
};

/**
 * Clear delivered device notifications and accumulated unread history for a specific portal/channel (or entire portal).
 */
export const dismissPortalChannelNotifications = async (portalId, channelId = null) => {
    if (!Capacitor.isNativePlatform() || !portalId) return;
    try {
        await ChatNotificationManager.clearPortalChannelNotification({
            portalId: String(portalId).trim(),
            channelId: channelId ? String(channelId).trim() : null
        });
    } catch (err) {
        console.warn('Failed to clear portal channel notification on native layer:', err);
    }
};

export const ANDROID_CHANNEL_IDS = {
    messages: 'oxypace_messages_v3',
    voiceInvites: 'oxypace_voice_invite_v2',
    portalPosts: 'oxypace_portal_posts_v1',
    portalEvents: 'oxypace_portal_events_v1',
    friendRequests: 'oxypace_friends_v1',
    comments: 'oxypace_interactions_v1',
    likes: 'oxypace_likes_v1',
    security: 'oxypace_security_v1',
    accountUpdates: 'oxypace_account_v1',
    appUpdates: 'oxypace_updates_v1',
};

const OS_CHANNEL_SNAPSHOT_KEY = 'oxypace_android_notif_channels_v1';

/**
 * Syncs user notification preferences into native Android SharedPreferences (`OxypaceNotifPrefs`)
 * so OxypaceMessagingService enforces saved preferences locally even when the app is killed.
 */
export const syncNativeNotificationPreferences = async (prefs) => {
    if (!Capacitor.isNativePlatform() || !prefs || typeof prefs !== 'object') return;
    try {
        const cleanPrefs = {};
        const keys = [
            'push',
            'messages',
            'portalPosts',
            'voiceInvites',
            'portalEvents',
            'friendRequests',
            'comments',
            'likes',
            'security',
            'accountUpdates',
            'appUpdates',
        ];
        for (const k of keys) {
            if (typeof prefs[k] === 'boolean') {
                cleanPrefs[k] = prefs[k];
            }
        }
        await ChatNotificationManager.syncNotificationPreferences({ prefs: cleanPrefs });
    } catch {
        // Older native APK without syncNotificationPreferences method — fail silently
    }
};

/**
 * Reads live Android OS notification permission & per-channel enabled states.
 */
export const getNativeNotificationChannelStates = async () => {
    if (!Capacitor.isNativePlatform()) return null;
    try {
        const res = await ChatNotificationManager.getNotificationChannelStates();
        if (res && typeof res === 'object' && res.channels) {
            return res;
        }
    } catch {
        // Older native APK without getNotificationChannelStates method
    }
    return null;
};

/**
 * Opens Android Device Settings -> Apps -> Oxypace -> Notifications (or a specific channel).
 */
export const openNativeNotificationSettings = async (channelId = null) => {
    if (!Capacitor.isNativePlatform()) return false;
    try {
        await ChatNotificationManager.openDeviceNotificationSettings(
            channelId ? { channelId: String(channelId) } : {}
        );
        return true;
    } catch {
        return false;
    }
};

/**
 * Detects channels toggled inside Android Device Settings since the last check and returns
 * only the changed preference keys (`delta`) so we can persist them to backend without
 * clobbering saved cross-device preferences on initial login.
 */
export const detectNativeNotificationChannelDelta = async () => {
    const state = await getNativeNotificationChannelStates();
    if (!state || !state.channels) return { state: null, delta: null };

    let prevSnapshot = null;
    try {
        const raw = localStorage.getItem(OS_CHANNEL_SNAPSHOT_KEY);
        if (raw) prevSnapshot = JSON.parse(raw);
    } catch {
        prevSnapshot = null;
    }

    const currentSnapshot = {
        notificationsEnabled: Boolean(state.notificationsEnabled),
        channels: { ...state.channels },
    };

    try {
        localStorage.setItem(OS_CHANNEL_SNAPSHOT_KEY, JSON.stringify(currentSnapshot));
    } catch {
        // Ignore storage quota errors
    }

    if (!prevSnapshot || !prevSnapshot.channels) {
        return { state, delta: null };
    }

    const delta = {};
    if (prevSnapshot.notificationsEnabled !== currentSnapshot.notificationsEnabled) {
        delta.push = currentSnapshot.notificationsEnabled;
    }
    for (const [key, enabled] of Object.entries(currentSnapshot.channels)) {
        if (typeof prevSnapshot.channels[key] === 'boolean' && prevSnapshot.channels[key] !== enabled) {
            delta[key] = Boolean(enabled);
        }
    }

    return {
        state,
        delta: Object.keys(delta).length > 0 ? delta : null,
    };
};
