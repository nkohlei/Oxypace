/**
 * Centralized Notification Category Registry & Preference Resolver
 *
 * Maps every in-app & push notification type in Oxypace to:
 *  - Its user preference key under `user.settings.notifications`
 *  - Its Android NotificationChannel ID
 *  - Whether it is mandatory (Admin bulk system announcements can NEVER be disabled)
 */

export const ANDROID_NOTIFICATION_CHANNELS = {
    MESSAGES: 'oxypace_messages_v3',
    VOICE_INVITES: 'oxypace_voice_invite_v2',
    PORTAL_POSTS: 'oxypace_portal_posts_v1',
    PORTAL_EVENTS: 'oxypace_portal_events_v1',
    FRIENDS: 'oxypace_friends_v1',
    INTERACTIONS: 'oxypace_interactions_v1',
    LIKES: 'oxypace_likes_v1',
    SECURITY: 'oxypace_security_v1',
    ACCOUNT: 'oxypace_account_v1',
    UPDATES: 'oxypace_updates_v1',
    // Special routing sentinel handled by OxypaceMessagingService so Admin bulk broadcasts
    // NEVER register a disableable channel in Android Device Settings and always deliver.
    ADMIN_MANDATORY: 'oxypace_admin_mandatory',
};

export const NOTIFICATION_TYPE_TO_PREF_KEY = {
    message: 'messages',
    portal_post: 'portalPosts',
    voice_invite: 'voiceInvites',
    portal_invite: 'portalEvents',
    portal_join_request: 'portalEvents',
    follow: 'friendRequests',
    follow_request: 'friendRequests',
    friend_request: 'friendRequests',
    friend_connected: 'friendRequests',
    comment: 'comments',
    reply: 'comments',
    quote: 'comments',
    like: 'likes',
    security: 'security',
    account_update: 'accountUpdates',
    app_update: 'appUpdates',
    // Legacy non-broadcast `system` notifications map to accountUpdates;
    // Admin bulk broadcasts use `admin_broadcast` which is strictly mandatory.
    system: 'accountUpdates',
    admin_broadcast: null,
};

export const NOTIFICATION_TYPE_TO_CHANNEL_ID = {
    message: ANDROID_NOTIFICATION_CHANNELS.MESSAGES,
    portal_post: ANDROID_NOTIFICATION_CHANNELS.PORTAL_POSTS,
    voice_invite: ANDROID_NOTIFICATION_CHANNELS.VOICE_INVITES,
    portal_invite: ANDROID_NOTIFICATION_CHANNELS.PORTAL_EVENTS,
    portal_join_request: ANDROID_NOTIFICATION_CHANNELS.PORTAL_EVENTS,
    follow: ANDROID_NOTIFICATION_CHANNELS.FRIENDS,
    follow_request: ANDROID_NOTIFICATION_CHANNELS.FRIENDS,
    friend_request: ANDROID_NOTIFICATION_CHANNELS.FRIENDS,
    friend_connected: ANDROID_NOTIFICATION_CHANNELS.FRIENDS,
    comment: ANDROID_NOTIFICATION_CHANNELS.INTERACTIONS,
    reply: ANDROID_NOTIFICATION_CHANNELS.INTERACTIONS,
    quote: ANDROID_NOTIFICATION_CHANNELS.INTERACTIONS,
    like: ANDROID_NOTIFICATION_CHANNELS.LIKES,
    security: ANDROID_NOTIFICATION_CHANNELS.SECURITY,
    account_update: ANDROID_NOTIFICATION_CHANNELS.ACCOUNT,
    app_update: ANDROID_NOTIFICATION_CHANNELS.UPDATES,
    system: ANDROID_NOTIFICATION_CHANNELS.ACCOUNT,
    admin_broadcast: ANDROID_NOTIFICATION_CHANNELS.ADMIN_MANDATORY,
};

export const ALLOWED_NOTIFICATION_PREF_KEYS = new Set([
    'email',
    'push',
    'messages',
    'portalPosts',
    'voiceInvites',
    'portalEvents',
    'friendRequests',
    'comments',
    'mentions',
    'likes',
    'security',
    'accountUpdates',
    'appUpdates',
]);

export function isMandatoryNotificationType(type) {
    return type === 'admin_broadcast';
}

export function getPrefKeyForNotificationType(type) {
    if (!type) return null;
    if (Object.prototype.hasOwnProperty.call(NOTIFICATION_TYPE_TO_PREF_KEY, type)) {
        return NOTIFICATION_TYPE_TO_PREF_KEY[type];
    }
    return 'accountUpdates';
}

export function getChannelIdForNotificationType(type) {
    if (!type) return ANDROID_NOTIFICATION_CHANNELS.ACCOUNT;
    return NOTIFICATION_TYPE_TO_CHANNEL_ID[type] || ANDROID_NOTIFICATION_CHANNELS.ACCOUNT;
}

/**
 * Checks whether an in-app notification record should be created for this user & type.
 * Admin bulk system notifications (`admin_broadcast`) are strictly mandatory and always return true.
 */
export function isInAppNotificationEnabledForUser(user, type) {
    if (isMandatoryNotificationType(type)) return true;
    if (type === 'security_silent') return true;
    const prefs = user?.settings?.notifications;
    if (!prefs) return true;

    const prefKey = getPrefKeyForNotificationType(type);
    if (!prefKey) return true;

    // Backward-compat fallback for legacy accounts where `accountUpdates` was not explicitly set
    if (prefKey === 'accountUpdates' && prefs.accountUpdates === undefined && prefs.system === false) {
        return false;
    }

    return prefs[prefKey] !== false;
}

/**
 * Checks whether an FCM push notification should be sent to this user for the given type.
 * Admin bulk system notifications (`admin_broadcast`) bypass ALL user toggles and always return true.
 */
export function isPushEnabledForUser(user, type) {
    if (isMandatoryNotificationType(type)) return true;
    if (type === 'security_silent') return false;
    const prefs = user?.settings?.notifications;
    if (!prefs) return true;

    if (prefs.push === false) return false;

    const prefKey = getPrefKeyForNotificationType(type);
    if (!prefKey) return true;

    if (prefKey === 'accountUpdates' && prefs.accountUpdates === undefined && prefs.system === false) {
        return false;
    }

    return prefs[prefKey] !== false;
}

/**
 * Collects unique trimmed FCM tokens from a User document (both `fcmTokens[]` and legacy `fcmToken`).
 */
export function collectUserFcmTokens(user) {
    const out = [];
    if (!user) return out;
    if (Array.isArray(user.fcmTokens)) {
        for (const t of user.fcmTokens) {
            if (typeof t === 'string' && t.trim() && !out.includes(t.trim())) {
                out.push(t.trim());
            }
        }
    }
    if (typeof user.fcmToken === 'string' && user.fcmToken.trim() && !out.includes(user.fcmToken.trim())) {
        out.push(user.fcmToken.trim());
    }
    return out;
}

export default {
    ANDROID_NOTIFICATION_CHANNELS,
    NOTIFICATION_TYPE_TO_PREF_KEY,
    NOTIFICATION_TYPE_TO_CHANNEL_ID,
    ALLOWED_NOTIFICATION_PREF_KEYS,
    isMandatoryNotificationType,
    getPrefKeyForNotificationType,
    getChannelIdForNotificationType,
    isInAppNotificationEnabledForUser,
    isPushEnabledForUser,
    collectUserFcmTokens,
};
