package com.oxypace.app;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationChannelGroup;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.PowerManager;
import android.media.RingtoneManager;
import android.media.AudioAttributes;
import android.net.Uri;
import androidx.core.app.NotificationCompat;
import androidx.core.content.FileProvider;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.io.File;
import java.io.FileOutputStream;

/**
 * Handles incoming FCM messages even when the app is completely closed.
 * For voice_invite type messages, shows a WhatsApp-style call notification
 * with "Katıl" (Join) and "Reddet" (Decline) action buttons.
 * v1.1.6: WakeLock screen wake, IMPORTANCE_HIGH channel v2.
 */
public class OxypaceMessagingService extends FirebaseMessagingService {

    // Notification Channel Groups (shown cleanly in Android Device Settings -> Oxypace -> Notifications)
    public static final String GROUP_MESSAGING  = "oxypace_group_messaging";
    public static final String GROUP_PORTALS    = "oxypace_group_portals";
    public static final String GROUP_SOCIAL     = "oxypace_group_social";
    public static final String GROUP_ACCOUNT    = "oxypace_group_account";
    public static final String GROUP_BACKGROUND = "oxypace_group_background";

    // Granular User-Configurable Notification Channels
    // NOTE: Admin bulk system announcements ("admin_broadcast") are intentionally EXCLUDED from
    // this list so they can NEVER be toggled off in Android Device Settings.
    public static final String CHANNEL_MESSAGES       = "oxypace_messages_v3";
    public static final String VOICE_INVITE_CHANNEL_ID = "oxypace_voice_invite_v2";
    public static final String CHANNEL_PORTAL_POSTS   = "oxypace_portal_posts_v1";
    public static final String CHANNEL_PORTAL_EVENTS  = "oxypace_portal_events_v1";
    public static final String CHANNEL_FRIENDS        = "oxypace_friends_v1";
    public static final String CHANNEL_INTERACTIONS   = "oxypace_interactions_v1";
    public static final String CHANNEL_LIKES          = "oxypace_likes_v1";
    public static final String CHANNEL_SECURITY       = "oxypace_security_v1";
    public static final String CHANNEL_ACCOUNT        = "oxypace_account_v1";
    public static final String CHANNEL_UPDATES        = "oxypace_updates_v1";

    public static final String NOTIF_USER_PREFS = "OxypaceNotifPrefs";
    public static final int VOICE_INVITE_NOTIF_ID = 9001;

    private static volatile boolean sChannelsInitialized = false;

    /**
     * Registers all Oxypace notification channel groups and granular channels upfront so every
     * notification category is immediately visible and configurable in Android Device Settings.
     * Admin bulk system broadcasts are intentionally omitted as a mandatory exception.
     */
    public static void ensureAllNotificationChannels(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        try {
            // Remove obsolete / ambiguous legacy channels
            String[] legacyChannels = {
                "oxypace_messages_v2",
                "oxypace_general_notifications",
                "oxypace_general_v2",
                "oxypace_active_call_v4",
                "fcm_fallback_notification_channel"
            };
            for (String oldId : legacyChannels) {
                try { nm.deleteNotificationChannel(oldId); } catch (Exception ignored) {}
            }

            // Register logical groups for clean organization in Android Settings
            nm.createNotificationChannelGroup(new NotificationChannelGroup(GROUP_MESSAGING, "Mesajlar ve Görüşmeler"));
            nm.createNotificationChannelGroup(new NotificationChannelGroup(GROUP_PORTALS, "Portallar"));
            nm.createNotificationChannelGroup(new NotificationChannelGroup(GROUP_SOCIAL, "Sosyal ve Etkileşimler"));
            nm.createNotificationChannelGroup(new NotificationChannelGroup(GROUP_ACCOUNT, "Hesap ve Uygulama"));
            nm.createNotificationChannelGroup(new NotificationChannelGroup(GROUP_BACKGROUND, "Aktif Servisler"));

            Uri defaultSoundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            AudioAttributes defaultAudio = new AudioAttributes.Builder()
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .build();
            AudioAttributes msgAudio = new AudioAttributes.Builder()
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
                .build();
            Uri ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            AudioAttributes ringAudio = new AudioAttributes.Builder()
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .build();

            // 1. Doğrudan Mesajlar
            NotificationChannel msgCh = new NotificationChannel(
                CHANNEL_MESSAGES, "Doğrudan Mesajlar", NotificationManager.IMPORTANCE_HIGH
            );
            msgCh.setGroup(GROUP_MESSAGING);
            msgCh.setDescription("Özel sohbet mesajları ve destek yanıtları");
            msgCh.enableLights(true);
            msgCh.enableVibration(true);
            msgCh.setVibrationPattern(new long[]{0, 250, 200, 250});
            msgCh.setShowBadge(true);
            msgCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            msgCh.setSound(defaultSoundUri, msgAudio);
            nm.createNotificationChannel(msgCh);

            // 2. Canlı Oda Davetleri
            NotificationChannel callCh = new NotificationChannel(
                VOICE_INVITE_CHANNEL_ID, "Canlı Oda Davetleri", NotificationManager.IMPORTANCE_HIGH
            );
            callCh.setGroup(GROUP_MESSAGING);
            callCh.setDescription("Sesli ve görüntülü konuşma odası davetleri");
            callCh.enableLights(true);
            callCh.enableVibration(true);
            callCh.setVibrationPattern(new long[]{0, 1000, 500, 1000});
            callCh.setShowBadge(true);
            callCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            callCh.setBypassDnd(true);
            callCh.setSound(ringtoneUri, ringAudio);
            nm.createNotificationChannel(callCh);

            // 3. Portal Paylaşımları
            NotificationChannel portalPostsCh = new NotificationChannel(
                CHANNEL_PORTAL_POSTS, "Portal Paylaşımları", NotificationManager.IMPORTANCE_HIGH
            );
            portalPostsCh.setGroup(GROUP_PORTALS);
            portalPostsCh.setDescription("Üyesi olduğunuz portallardaki yeni gönderiler");
            portalPostsCh.enableLights(true);
            portalPostsCh.enableVibration(true);
            portalPostsCh.setVibrationPattern(new long[]{0, 200, 150, 200});
            portalPostsCh.setShowBadge(true);
            portalPostsCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            portalPostsCh.setSound(defaultSoundUri, defaultAudio);
            nm.createNotificationChannel(portalPostsCh);

            // 4. Portal İstekleri ve Davetleri
            NotificationChannel portalEventsCh = new NotificationChannel(
                CHANNEL_PORTAL_EVENTS, "Portal İstekleri ve Davetleri", NotificationManager.IMPORTANCE_HIGH
            );
            portalEventsCh.setGroup(GROUP_PORTALS);
            portalEventsCh.setDescription("Portal üyelik istekleri, davetler ve portal yönetim bildirimleri");
            portalEventsCh.enableLights(true);
            portalEventsCh.enableVibration(true);
            portalEventsCh.setShowBadge(true);
            portalEventsCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            portalEventsCh.setSound(defaultSoundUri, defaultAudio);
            nm.createNotificationChannel(portalEventsCh);

            // 5. Arkadaşlık ve Bağlantılar
            NotificationChannel friendsCh = new NotificationChannel(
                CHANNEL_FRIENDS, "Arkadaşlık ve Bağlantılar", NotificationManager.IMPORTANCE_HIGH
            );
            friendsCh.setGroup(GROUP_SOCIAL);
            friendsCh.setDescription("Arkadaşlık istekleri, kabul edilen bağlantılar ve takipçiler");
            friendsCh.enableLights(true);
            friendsCh.enableVibration(true);
            friendsCh.setShowBadge(true);
            friendsCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            friendsCh.setSound(defaultSoundUri, defaultAudio);
            nm.createNotificationChannel(friendsCh);

            // 6. Yorumlar, Yanıtlar ve Alıntılar
            NotificationChannel interactionsCh = new NotificationChannel(
                CHANNEL_INTERACTIONS, "Yorumlar, Yanıtlar ve Alıntılar", NotificationManager.IMPORTANCE_HIGH
            );
            interactionsCh.setGroup(GROUP_SOCIAL);
            interactionsCh.setDescription("Gönderilerinize yapılan yorumlar, yanıtlar ve alıntılar");
            interactionsCh.enableLights(true);
            interactionsCh.enableVibration(true);
            interactionsCh.setShowBadge(true);
            interactionsCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            interactionsCh.setSound(defaultSoundUri, defaultAudio);
            nm.createNotificationChannel(interactionsCh);

            // 7. Beğeniler
            NotificationChannel likesCh = new NotificationChannel(
                CHANNEL_LIKES, "Beğeniler", NotificationManager.IMPORTANCE_DEFAULT
            );
            likesCh.setGroup(GROUP_SOCIAL);
            likesCh.setDescription("Gönderi ve yorum beğenileri");
            likesCh.enableLights(false);
            likesCh.enableVibration(false);
            likesCh.setShowBadge(true);
            likesCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            likesCh.setSound(defaultSoundUri, defaultAudio);
            nm.createNotificationChannel(likesCh);

            // 8. Hesap Güvenliği
            NotificationChannel securityCh = new NotificationChannel(
                CHANNEL_SECURITY, "Hesap Güvenliği", NotificationManager.IMPORTANCE_HIGH
            );
            securityCh.setGroup(GROUP_ACCOUNT);
            securityCh.setDescription("Yeni cihaz veya konumdan giriş güvenlik uyarıları");
            securityCh.enableLights(true);
            securityCh.enableVibration(true);
            securityCh.setShowBadge(true);
            securityCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            securityCh.setSound(defaultSoundUri, defaultAudio);
            nm.createNotificationChannel(securityCh);

            // 9. Hesap ve Rozet Bildirimleri
            NotificationChannel accountCh = new NotificationChannel(
                CHANNEL_ACCOUNT, "Hesap ve Rozet Bildirimleri", NotificationManager.IMPORTANCE_DEFAULT
            );
            accountCh.setGroup(GROUP_ACCOUNT);
            accountCh.setDescription("Doğrulama sonuçları, özel rozetler ve yetki değişiklikleri");
            accountCh.enableLights(true);
            accountCh.enableVibration(false);
            accountCh.setShowBadge(true);
            accountCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            accountCh.setSound(defaultSoundUri, defaultAudio);
            nm.createNotificationChannel(accountCh);

            // 10. Uygulama Güncellemeleri
            NotificationChannel updatesCh = new NotificationChannel(
                CHANNEL_UPDATES, "Uygulama Güncellemeleri", NotificationManager.IMPORTANCE_DEFAULT
            );
            updatesCh.setGroup(GROUP_ACCOUNT);
            updatesCh.setDescription("Yeni Oxypace sürüm ve güncelleme bildirimleri");
            updatesCh.enableLights(false);
            updatesCh.enableVibration(false);
            updatesCh.setShowBadge(true);
            updatesCh.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            updatesCh.setSound(defaultSoundUri, defaultAudio);
            nm.createNotificationChannel(updatesCh);

            // 11. Aktif Canlı Görüşme Çubuğu (Ongoing foreground service)
            NotificationChannel activeCallCh = new NotificationChannel(
                ActiveCallService.CHANNEL_ID, "Aktif Canlı Görüşme Çubuğu", NotificationManager.IMPORTANCE_LOW
            );
            activeCallCh.setGroup(GROUP_BACKGROUND);
            activeCallCh.setDescription("Devam eden canlı görüşme ve oda süresi bildirim panelinde sabit çubuk olarak gösterilir");
            activeCallCh.setSound(null, null);
            activeCallCh.enableVibration(false);
            activeCallCh.setShowBadge(false);
            activeCallCh.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(activeCallCh);

            // 12. Ses Oynatıcı (Ongoing media playback service)
            NotificationChannel mediaCh = new NotificationChannel(
                MediaPlaybackService.CHANNEL_ID, "Ses Oynatıcı", NotificationManager.IMPORTANCE_LOW
            );
            mediaCh.setGroup(GROUP_BACKGROUND);
            mediaCh.setDescription("Arka planda ses dosyası ve müzik oynatma kontrolleri");
            mediaCh.setSound(null, null);
            mediaCh.enableVibration(false);
            mediaCh.setShowBadge(false);
            mediaCh.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(mediaCh);

            sChannelsInitialized = true;
        } catch (Exception e) {
            android.util.Log.w("OxypaceMessaging", "ensureAllNotificationChannels warning: " + e.getMessage());
        }
    }

    public static void saveUserNotificationPreferences(Context context, org.json.JSONObject prefsObj) {
        if (context == null || prefsObj == null) return;
        try {
            android.content.SharedPreferences.Editor ed =
                context.getSharedPreferences(NOTIF_USER_PREFS, Context.MODE_PRIVATE).edit();
            String[] keys = {
                "push", "messages", "portalPosts", "voiceInvites", "portalEvents",
                "friendRequests", "comments", "likes", "security", "accountUpdates", "appUpdates"
            };
            for (String k : keys) {
                if (prefsObj.has(k) && !prefsObj.isNull(k)) {
                    ed.putBoolean(k, prefsObj.optBoolean(k, true));
                }
            }
            ed.apply();
        } catch (Exception ignored) {}
    }

    public static boolean isNotificationTypeAllowedByLocalPrefs(Context context, String type) {
        // Admin bulk system announcements are strictly mandatory and can NEVER be disabled
        if ("admin_broadcast".equals(type)) return true;
        if ("security_silent".equals(type)) return false;
        if (context == null) return true;

        try {
            android.content.SharedPreferences sp =
                context.getSharedPreferences(NOTIF_USER_PREFS, Context.MODE_PRIVATE);
            if (!sp.getBoolean("push", true)) return false;

            if (type == null || type.isEmpty()) return true;
            switch (type) {
                case "message":
                    return sp.getBoolean("messages", true);
                case "portal_post":
                    return sp.getBoolean("portalPosts", true);
                case "voice_invite":
                    return sp.getBoolean("voiceInvites", true);
                case "portal_invite":
                case "portal_join_request":
                    return sp.getBoolean("portalEvents", true);
                case "follow":
                case "follow_request":
                case "friend_request":
                case "friend_connected":
                    return sp.getBoolean("friendRequests", true);
                case "comment":
                case "reply":
                case "quote":
                    return sp.getBoolean("comments", true);
                case "like":
                    return sp.getBoolean("likes", true);
                case "security":
                    return sp.getBoolean("security", true);
                case "app_update":
                    return sp.getBoolean("appUpdates", true);
                case "account_update":
                case "system":
                default:
                    return sp.getBoolean("accountUpdates", true);
            }
        } catch (Exception ignored) {
            return true;
        }
    }

    /**
     * Resolves the exact Android NotificationChannel ID for a given notification type.
     * For mandatory Admin bulk broadcasts ("admin_broadcast"), dynamically picks the first
     * active (non-blocked) channel so broadcasts ALWAYS deliver without exposing a disableable
     * "Toplu Sistem Bildirimleri" toggle in Android Device Settings.
     */
    private static String resolveChannelIdForType(NotificationManager nm, String type) {
        if ("admin_broadcast".equals(type)) {
            if (nm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                String[] preferredOrder = {
                    CHANNEL_MESSAGES,
                    CHANNEL_PORTAL_POSTS,
                    CHANNEL_INTERACTIONS,
                    CHANNEL_FRIENDS,
                    CHANNEL_SECURITY,
                    CHANNEL_PORTAL_EVENTS,
                    CHANNEL_ACCOUNT,
                    CHANNEL_UPDATES,
                    CHANNEL_LIKES,
                    VOICE_INVITE_CHANNEL_ID
                };
                for (String candidate : preferredOrder) {
                    NotificationChannel ch = nm.getNotificationChannel(candidate);
                    if (ch != null && ch.getImportance() != NotificationManager.IMPORTANCE_NONE) {
                        return candidate;
                    }
                }
            }
            return CHANNEL_ACCOUNT;
        }

        if (type == null || type.isEmpty()) return CHANNEL_ACCOUNT;
        switch (type) {
            case "message":
                return CHANNEL_MESSAGES;
            case "portal_post":
                return CHANNEL_PORTAL_POSTS;
            case "voice_invite":
                return VOICE_INVITE_CHANNEL_ID;
            case "portal_invite":
            case "portal_join_request":
                return CHANNEL_PORTAL_EVENTS;
            case "follow":
            case "follow_request":
            case "friend_request":
            case "friend_connected":
                return CHANNEL_FRIENDS;
            case "comment":
            case "reply":
            case "quote":
                return CHANNEL_INTERACTIONS;
            case "like":
                return CHANNEL_LIKES;
            case "security":
                return CHANNEL_SECURITY;
            case "app_update":
                return CHANNEL_UPDATES;
            case "account_update":
            case "system":
            default:
                return CHANNEL_ACCOUNT;
        }
    }

    @Override
    public void onMessageReceived(RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);

        if (remoteMessage.getData().isEmpty()) {
            if (remoteMessage.getNotification() != null) {
                String imgUrl = null;
                if (remoteMessage.getNotification().getImageUrl() != null) {
                    imgUrl = remoteMessage.getNotification().getImageUrl().toString();
                }
                showStandardSystemNotification(
                    remoteMessage.getNotification().getTitle(),
                    remoteMessage.getNotification().getBody(),
                    null,
                    imgUrl
                );
            }
            return;
        }

        // Silent Headless OTA Update trigger: wakes app even when closed or logged out,
        // shows zero notification/sound, and downloads the new bundle via WorkManager.
        String earlyType = remoteMessage.getData().get("type");
        if ("ota_update".equals(earlyType)) {
            android.util.Log.i("OxypaceMessaging", "Silent OTA update push received -> scheduling headless check");
            OtaBackgroundScheduler.triggerImmediateCheck(getApplicationContext());
            return;
        }

        // Strict Single-Session & Multi-Account Notification Isolation:
        // Only 1 user account can be logged in and active on the mobile app at any given time.
        // If no user is logged in (activeUserId is empty), or if the notification is targeted at
        // any account other than the currently active account, suppress it immediately.
        String activeUserId = DirectReplyReceiver.getActiveUserId(this);
        if (activeUserId == null || activeUserId.trim().isEmpty()) {
            android.util.Log.d("OxypaceMessaging", "Suppressed notification because no active user session is logged in.");
            return;
        }
        String cleanActiveUserId = activeUserId.trim();

        String targetUserId = remoteMessage.getData().get("targetUserId");
        if (targetUserId == null) targetUserId = remoteMessage.getData().get("recipientUserId");
        if (targetUserId == null) targetUserId = remoteMessage.getData().get("recipientId");

        if (targetUserId != null && !targetUserId.trim().isEmpty() && !"all".equalsIgnoreCase(targetUserId.trim())) {
            String trimmedTarget = targetUserId.trim();
            if (!cleanActiveUserId.equalsIgnoreCase(trimmedTarget)) {
                android.util.Log.d("OxypaceMessaging", "Suppressed notification for non-active account. Active: " + cleanActiveUserId + ", Target: " + trimmedTarget);
                return;
            }
        }

        if (!sChannelsInitialized) {
            ensureAllNotificationChannels(this);
        }

        String type = remoteMessage.getData().get("type");
        if ("security_silent".equals(type)) {
            return;
        }

        // Enforce locally synced user notification preferences (admin_broadcast ALWAYS bypasses)
        if (!isNotificationTypeAllowedByLocalPrefs(this, type)) {
            android.util.Log.d("OxypaceMessaging", "Suppressed notification due to saved user preference for type=" + type);
            return;
        }

        boolean isLegacyUntypedDm = (type == null || type.trim().isEmpty())
            && (remoteMessage.getData().containsKey("senderId") || remoteMessage.getData().containsKey("senderAvatar"));

        if ("voice_invite".equals(type)) {
            showIncomingCallNotification(remoteMessage.getData());
        } else if ("message".equals(type) || isLegacyUntypedDm) {
            showMessageNotification(remoteMessage.getData(), remoteMessage.getNotification());
        } else if ("portal_post".equals(type)) {
            showPortalPostNotification(remoteMessage.getData(), remoteMessage.getNotification());
        } else {
            String title = remoteMessage.getData().get("title");
            String body  = remoteMessage.getData().get("body");
            String imageUrl = remoteMessage.getData().get("image");
            if (imageUrl == null) imageUrl = remoteMessage.getData().get("picture");
            if (imageUrl == null) imageUrl = remoteMessage.getData().get("bigPicture");
            String avatarUrl = remoteMessage.getData().get("senderAvatar");
            if (avatarUrl == null || avatarUrl.trim().isEmpty()) avatarUrl = remoteMessage.getData().get("portalAvatar");
            if (avatarUrl == null || avatarUrl.trim().isEmpty()) avatarUrl = remoteMessage.getData().get("avatar");

            if (title == null && remoteMessage.getNotification() != null) {
                title = remoteMessage.getNotification().getTitle();
            }
            if (body == null && remoteMessage.getNotification() != null) {
                body = remoteMessage.getNotification().getBody();
            }
            if (imageUrl == null && remoteMessage.getNotification() != null && remoteMessage.getNotification().getImageUrl() != null) {
                imageUrl = remoteMessage.getNotification().getImageUrl().toString();
            }

            if (title != null || body != null) {
                String route = remoteMessage.getData().get("route");
                if (route == null || route.trim().isEmpty()) {
                    route = remoteMessage.getData().get("url");
                }
                showCategorizedNotification(type, title, body, route, imageUrl, avatarUrl);
            }
        }
    }

    // In-memory + persisted message history per sender to stack unread messages & preserve inline reply context
    private static final int MAX_DM_ACCUMULATED = 6;
    public static final String DM_NOTIF_PREFS = "OxypaceDmNotifPrefs";
    private static final java.util.Map<String, java.util.List<MessageItem>> messageHistory = new java.util.concurrent.ConcurrentHashMap<>();
    private static final java.util.concurrent.ConcurrentHashMap<String, android.graphics.Bitmap> circularAvatarCache = new java.util.concurrent.ConcurrentHashMap<>();
    private static final java.util.concurrent.ConcurrentHashMap<String, String> senderAvatarUrlMap = new java.util.concurrent.ConcurrentHashMap<>();

    // Unread portal/channel post history prefs
    public static final String PORTAL_NOTIF_PREFS = "OxypacePortalNotifPrefs";
    public static final int MAX_VISIBLE_PORTAL_POSTS = 5;
    private static final java.util.Map<String, java.util.List<PortalPostItem>> portalChannelHistory = new java.util.concurrent.ConcurrentHashMap<>();

    private static class MessageItem {
        final String text;
        final long timestamp;
        final String dataUri;
        final String mimeType;
        final boolean isSelf;

        MessageItem(String text, long timestamp, String dataUri, String mimeType) {
            this(text, timestamp, dataUri, mimeType, false);
        }

        MessageItem(String text, long timestamp, String dataUri, String mimeType, boolean isSelf) {
            this.text = text;
            this.timestamp = timestamp;
            this.dataUri = dataUri;
            this.mimeType = mimeType;
            this.isSelf = isSelf;
        }

        org.json.JSONObject toJson() {
            org.json.JSONObject obj = new org.json.JSONObject();
            try {
                obj.put("text", text != null ? text : "");
                obj.put("timestamp", timestamp);
                obj.put("dataUri", dataUri != null ? dataUri : "");
                obj.put("mimeType", mimeType != null ? mimeType : "");
                obj.put("isSelf", isSelf);
            } catch (Exception ignored) {}
            return obj;
        }

        static MessageItem fromJson(org.json.JSONObject obj) {
            if (obj == null) return null;
            String dUri = obj.optString("dataUri", "");
            String mType = obj.optString("mimeType", "");
            return new MessageItem(
                obj.optString("text", ""),
                obj.optLong("timestamp", System.currentTimeMillis()),
                dUri.isEmpty() ? null : dUri,
                mType.isEmpty() ? null : mType,
                obj.optBoolean("isSelf", false)
            );
        }
    }

    private static java.util.List<MessageItem> loadDmHistory(Context context, String senderId) {
        if (senderId == null) return new java.util.ArrayList<>();
        java.util.List<MessageItem> memList = messageHistory.get(senderId);
        if (memList != null && !memList.isEmpty()) {
            return memList;
        }
        java.util.List<MessageItem> loaded = new java.util.ArrayList<>();
        if (context != null) {
            try {
                android.content.SharedPreferences prefs = context.getSharedPreferences(DM_NOTIF_PREFS, Context.MODE_PRIVATE);
                String raw = prefs.getString("dm_items_" + senderId, null);
                if (raw != null && !raw.isEmpty()) {
                    org.json.JSONArray arr = new org.json.JSONArray(raw);
                    for (int i = 0; i < arr.length(); i++) {
                        MessageItem item = MessageItem.fromJson(arr.optJSONObject(i));
                        if (item != null) loaded.add(item);
                    }
                }
            } catch (Exception ignored) {}
        }
        messageHistory.put(senderId, loaded);
        return loaded;
    }

    private static void saveDmHistory(Context context, String senderId, java.util.List<MessageItem> items, String displayTitle, String senderAvatar) {
        if (senderId == null) return;
        if (context != null) {
            try {
                org.json.JSONArray arr = new org.json.JSONArray();
                for (MessageItem item : items) {
                    arr.put(item.toJson());
                }
                android.content.SharedPreferences prefs = context.getSharedPreferences(DM_NOTIF_PREFS, Context.MODE_PRIVATE);
                android.content.SharedPreferences.Editor ed = prefs.edit()
                    .putString("dm_items_" + senderId, arr.toString());
                if (displayTitle != null && !displayTitle.trim().isEmpty()) {
                    ed.putString("dm_name_" + senderId, displayTitle.trim());
                }
                if (senderAvatar != null && !senderAvatar.trim().isEmpty()) {
                    ed.putString("dm_avatar_" + senderId, senderAvatar.trim());
                }
                ed.apply();
            } catch (Exception ignored) {}
        }
    }

    private static String loadDmSenderName(Context context, String senderId) {
        if (context == null || senderId == null) return "";
        try {
            return context.getSharedPreferences(DM_NOTIF_PREFS, Context.MODE_PRIVATE).getString("dm_name_" + senderId, "");
        } catch (Exception ignored) {
            return "";
        }
    }

    private static String loadDmSenderAvatar(Context context, String senderId) {
        if (context == null || senderId == null) return "";
        try {
            return context.getSharedPreferences(DM_NOTIF_PREFS, Context.MODE_PRIVATE).getString("dm_avatar_" + senderId, "");
        } catch (Exception ignored) {
            return "";
        }
    }

    private static class PortalPostItem {
        final String postId;
        final String authorName;
        final String authorUsername;
        final String authorAvatar;
        final String text;
        final String mediaType;
        final String postMedia;
        final String pdfName;
        final String pdfSize;
        final String fileName;
        final String fileExt;
        final String fileSize;
        final String folderFileCount;
        final String audioName;
        final String audioDuration;
        final String audioSize;
        final boolean isVoiceRecording;
        final String audioColor;
        final long timestamp;

        PortalPostItem(String postId, String authorName, String authorUsername, String authorAvatar,
                       String text, String mediaType, String postMedia, String pdfName, String pdfSize,
                       String fileName, String fileExt, String fileSize, String folderFileCount,
                       String audioName, String audioDuration, String audioSize, boolean isVoiceRecording,
                       String audioColor, long timestamp) {
            this.postId = postId != null ? postId : "";
            this.authorName = authorName != null ? authorName : "Oxypace Üyesi";
            this.authorUsername = authorUsername != null ? authorUsername : "";
            this.authorAvatar = authorAvatar != null ? authorAvatar : "";
            this.text = text != null ? text : "";
            this.mediaType = mediaType != null ? mediaType : "none";
            this.postMedia = postMedia != null ? postMedia : "";
            this.pdfName = pdfName != null ? pdfName : "";
            this.pdfSize = pdfSize != null ? pdfSize : "";
            this.fileName = fileName != null ? fileName : "";
            this.fileExt = fileExt != null ? fileExt : "";
            this.fileSize = fileSize != null ? fileSize : "";
            this.folderFileCount = folderFileCount != null ? folderFileCount : "";
            this.audioName = audioName != null ? audioName : "";
            this.audioDuration = audioDuration != null ? audioDuration : "";
            this.audioSize = audioSize != null ? audioSize : "";
            this.isVoiceRecording = isVoiceRecording;
            this.audioColor = audioColor != null ? audioColor : "";
            this.timestamp = timestamp > 0 ? timestamp : System.currentTimeMillis();
        }

        org.json.JSONObject toJson() {
            org.json.JSONObject obj = new org.json.JSONObject();
            try {
                obj.put("postId", postId);
                obj.put("authorName", authorName);
                obj.put("authorUsername", authorUsername);
                obj.put("authorAvatar", authorAvatar);
                obj.put("text", text);
                obj.put("mediaType", mediaType);
                obj.put("postMedia", postMedia);
                obj.put("pdfName", pdfName);
                obj.put("pdfSize", pdfSize);
                obj.put("audioName", audioName);
                obj.put("audioDuration", audioDuration);
                obj.put("audioSize", audioSize);
                obj.put("isVoiceRecording", isVoiceRecording);
                obj.put("audioColor", audioColor);
                obj.put("timestamp", timestamp);
            } catch (Exception ignored) {}
            return obj;
        }

        static PortalPostItem fromJson(org.json.JSONObject obj) {
            if (obj == null) return null;
            return new PortalPostItem(
                obj.optString("postId", ""),
                obj.optString("authorName", "Oxypace Üyesi"),
                obj.optString("authorUsername", ""),
                obj.optString("authorAvatar", ""),
                obj.optString("text", ""),
                obj.optString("mediaType", "none"),
                obj.optString("postMedia", ""),
                obj.optString("pdfName", ""),
                obj.optString("pdfSize", ""),
                obj.optString("fileName", ""),
                obj.optString("fileExt", ""),
                obj.optString("fileSize", ""),
                obj.optString("folderFileCount", ""),
                obj.optString("audioName", ""),
                obj.optString("audioDuration", ""),
                obj.optString("audioSize", ""),
                obj.optBoolean("isVoiceRecording", false),
                obj.optString("audioColor", ""),
                obj.optLong("timestamp", System.currentTimeMillis())
            );
        }
    }

    private static java.util.List<PortalPostItem> loadPortalChannelHistory(Context context, String channelKey) {
        java.util.List<PortalPostItem> memList = portalChannelHistory.get(channelKey);
        if (memList != null && !memList.isEmpty()) {
            return new java.util.ArrayList<>(memList);
        }
        java.util.List<PortalPostItem> loaded = new java.util.ArrayList<>();
        if (context != null && channelKey != null) {
            try {
                android.content.SharedPreferences prefs = context.getSharedPreferences(PORTAL_NOTIF_PREFS, Context.MODE_PRIVATE);
                String raw = prefs.getString("items_" + channelKey, null);
                if (raw != null && !raw.isEmpty()) {
                    org.json.JSONArray arr = new org.json.JSONArray(raw);
                    for (int i = 0; i < arr.length(); i++) {
                        PortalPostItem item = PortalPostItem.fromJson(arr.optJSONObject(i));
                        if (item != null) loaded.add(item);
                    }
                }
            } catch (Exception ignored) {}
        }
        return loaded;
    }

    private static void savePortalChannelHistory(Context context, String channelKey, java.util.List<PortalPostItem> items, int totalUnreadCount) {
        if (channelKey == null) return;
        portalChannelHistory.put(channelKey, new java.util.ArrayList<>(items));
        if (context != null) {
            try {
                org.json.JSONArray arr = new org.json.JSONArray();
                for (PortalPostItem item : items) {
                    arr.put(item.toJson());
                }
                android.content.SharedPreferences prefs = context.getSharedPreferences(PORTAL_NOTIF_PREFS, Context.MODE_PRIVATE);
                prefs.edit()
                    .putString("items_" + channelKey, arr.toString())
                    .putInt("count_" + channelKey, totalUnreadCount)
                    .apply();
            } catch (Exception ignored) {}
        }
    }

    private static int loadPortalChannelCount(Context context, String channelKey) {
        if (context == null || channelKey == null) return 0;
        try {
            android.content.SharedPreferences prefs = context.getSharedPreferences(PORTAL_NOTIF_PREFS, Context.MODE_PRIVATE);
            return prefs.getInt("count_" + channelKey, 0);
        } catch (Exception ignored) {}
        return 0;
    }

    private static boolean isNotificationCurrentlyActive(NotificationManager nm, int notifId) {
        if (nm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return false;
        }
        try {
            android.service.notification.StatusBarNotification[] active = nm.getActiveNotifications();
            if (active != null) {
                for (android.service.notification.StatusBarNotification sbn : active) {
                    if (sbn != null && sbn.getId() == notifId) {
                        return true;
                    }
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    private static PendingIntent createDismissPendingIntent(Context context, String notifType, String key, int requestCode) {
        Intent dismissIntent = new Intent(context, NotificationDismissReceiver.class);
        dismissIntent.setAction(NotificationDismissReceiver.ACTION_NOTIF_DISMISSED);
        dismissIntent.putExtra(NotificationDismissReceiver.EXTRA_NOTIF_TYPE, notifType);
        if ("message".equals(notifType)) {
            dismissIntent.putExtra(NotificationDismissReceiver.EXTRA_SENDER_ID, key);
        } else {
            dismissIntent.putExtra(NotificationDismissReceiver.EXTRA_CHANNEL_KEY, key);
        }
        return PendingIntent.getBroadcast(
            context,
            requestCode,
            dismissIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    public static void clearPortalHistoryForChannel(Context context, String channelKey) {
        if (channelKey == null) return;
        portalChannelHistory.remove(channelKey);
        if (context != null) {
            try {
                android.content.SharedPreferences prefs = context.getSharedPreferences(PORTAL_NOTIF_PREFS, Context.MODE_PRIVATE);
                prefs.edit()
                    .remove("items_" + channelKey)
                    .remove("count_" + channelKey)
                    .apply();
            } catch (Exception ignored) {}
        }
    }

    public static void clearPortalHistoryForPortal(Context context, String portalId) {
        if (portalId == null || portalId.isEmpty()) return;
        String prefix = portalId + "_";
        java.util.Iterator<String> it = portalChannelHistory.keySet().iterator();
        while (it.hasNext()) {
            String k = it.next();
            if (k != null && k.startsWith(prefix)) {
                it.remove();
            }
        }
        if (context != null) {
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                android.content.SharedPreferences prefs = context.getSharedPreferences(PORTAL_NOTIF_PREFS, Context.MODE_PRIVATE);
                android.content.SharedPreferences.Editor editor = prefs.edit();
                for (String key : prefs.getAll().keySet()) {
                    if (key.startsWith("items_" + prefix)) {
                        String chKey = key.substring("items_".length());
                        editor.remove(key);
                        editor.remove("count_" + chKey);
                        if (nm != null) {
                            nm.cancel(Math.abs(("portal_channel_" + chKey).hashCode()));
                        }
                    }
                }
                editor.apply();
            } catch (Exception ignored) {}
        }
    }

    public static void clearHistoryForSender(String senderId) {
        if (senderId != null) {
            messageHistory.remove(senderId.trim());
        }
    }

    public static void clearHistoryForSender(Context context, String senderId) {
        if (senderId == null) return;
        String clean = senderId.trim();
        messageHistory.remove(clean);
        if (context != null) {
            try {
                context.getSharedPreferences(DM_NOTIF_PREFS, Context.MODE_PRIVATE).edit()
                    .remove("dm_items_" + clean)
                    .remove("dm_name_" + clean)
                    .remove("dm_avatar_" + clean)
                    .apply();
            } catch (Exception ignored) {}
        }
    }

    public static void clearAllHistory() {
        messageHistory.clear();
        portalChannelHistory.clear();
    }

    public static void clearAllHistory(Context context) {
        messageHistory.clear();
        portalChannelHistory.clear();
        if (context != null) {
            try {
                context.getSharedPreferences(PORTAL_NOTIF_PREFS, Context.MODE_PRIVATE).edit().clear().apply();
                context.getSharedPreferences(DM_NOTIF_PREFS, Context.MODE_PRIVATE).edit().clear().apply();
            } catch (Exception ignored) {}
        }
    }

    private void showMessageNotification(java.util.Map<String, String> data, RemoteMessage.Notification notif) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;

        String senderId = getOrDefault(data, "senderId", "default_sender").trim();
        if ("default_sender".equals(senderId) || senderId.isEmpty()) {
            String route = data.get("route");
            if (route != null && route.contains("/inbox/")) {
                String[] parts = route.split("/inbox/");
                if (parts.length > 1 && !parts[1].isEmpty()) {
                    senderId = parts[1].split("[/?#]")[0].trim();
                }
            }
        }

        // 🔇 CRITICAL SUPPRESSION CHECK:
        // If the user is currently inside the app AND actively viewing/chatting with this exact partner,
        // SUPPRESS the device notification completely! Do NOT wake screen, do NOT vibrate, do NOT play sound!
        if (MainActivity.isAppForeground && MainActivity.activeChatPartnerId != null) {
            String activePartner = MainActivity.activeChatPartnerId.trim();
            if (activePartner.equalsIgnoreCase(senderId)) {
                android.util.Log.d("OxypaceMsgService", "🔇 Suppressing device notification: user is actively chatting with " + senderId);
                try {
                    nm.cancel(Math.abs(senderId.hashCode()));
                } catch (Exception ignored) {}
                clearHistoryForSender(this, senderId);
                return;
            }
        }

        ensureAllNotificationChannels(this);
        String channelId = CHANNEL_MESSAGES;

        String senderName = getOrDefault(data, "senderName", getOrDefault(data, "title", notif != null ? notif.getTitle() : "Oxypace"));
        String senderUsername = getOrDefault(data, "senderUsername", "");
        String messageBody = getOrDefault(data, "body", notif != null ? notif.getBody() : "");
        String senderAvatar = getOrDefault(data, "senderAvatar", "");
        String imageUrl = getOrDefault(data, "image", getOrDefault(data, "picture", getOrDefault(data, "bigPicture", "")));
        String route = getOrDefault(data, "route", "/inbox/" + senderId);

        // WhatsApp-style sender name display: e.g. "Ahmet Yılmaz (@ahmet)" or "ahmet"
        String displaySenderTitle = senderName;
        if (senderUsername != null && !senderUsername.trim().isEmpty() && !senderUsername.equalsIgnoreCase(senderName)) {
            displaySenderTitle = senderName + " (@" + senderUsername.trim() + ")";
        }

        int notifId = Math.abs(senderId.hashCode());
        if (!isNotificationCurrentlyActive(nm, notifId)) {
            clearHistoryForSender(this, senderId);
        }

        if (senderAvatar != null && !senderAvatar.trim().isEmpty()) {
            senderAvatarUrlMap.put(senderId, senderAvatar.trim());
        }

        long now = System.currentTimeMillis();
        java.util.List<MessageItem> list = loadDmHistory(this, senderId);
        boolean hasSelfReply = false;
        synchronized (list) {
            String mime = (imageUrl != null && !imageUrl.isEmpty()) ? "image/png" : null;
            list.add(new MessageItem(messageBody, now, imageUrl, mime, false));
            // Keep bounded unread thread for incoming DM notifications
            while (list.size() > MAX_DM_ACCUMULATED) {
                list.remove(0);
            }
            for (MessageItem it : list) {
                if (it.isSelf) {
                    hasSelfReply = true;
                    break;
                }
            }
            saveDmHistory(this, senderId, list, displaySenderTitle, senderAvatar);
        }

        android.graphics.Bitmap avatarBitmap = loadOrFetchCachedAvatar(senderAvatar, senderName);
        androidx.core.graphics.drawable.IconCompat avatarIconCompat = avatarBitmap != null
            ? androidx.core.graphics.drawable.IconCompat.createWithBitmap(avatarBitmap)
            : null;

        androidx.core.app.Person.Builder personBuilder = new androidx.core.app.Person.Builder()
            .setName(displaySenderTitle)
            .setKey(senderId);

        if (avatarIconCompat != null) {
            personBuilder.setIcon(avatarIconCompat);
        }

        androidx.core.app.Person senderPerson = personBuilder.build();

        // User person (device owner) with own circular avatar
        String ownAvatarUrl = DirectReplyReceiver.getActiveUserAvatar(this);
        String ownName = DirectReplyReceiver.getActiveUserName(this);
        android.graphics.Bitmap ownAvatarBmp = loadOrFetchCachedAvatar(ownAvatarUrl, ownName);
        androidx.core.app.Person.Builder userPersonBuilder = new androidx.core.app.Person.Builder()
            .setName("Ben")
            .setKey("self_user");
        if (ownAvatarBmp != null) {
            userPersonBuilder.setIcon(androidx.core.graphics.drawable.IconCompat.createWithBitmap(ownAvatarBmp));
        }
        androidx.core.app.Person userPerson = userPersonBuilder.build();

        // Dynamic Conversation Shortcut for Android 11+ (MIUI / HyperOS / OneUI Conversation Space)
        String shortcutId = "conversation_" + senderId;
        try {
            Intent shortcutIntent = new Intent(this, MainActivity.class);
            shortcutIntent.setAction("OPEN_ROUTE");
            shortcutIntent.putExtra("route", route);
            shortcutIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

            androidx.core.content.pm.ShortcutInfoCompat.Builder scBuilder = new androidx.core.content.pm.ShortcutInfoCompat.Builder(this, shortcutId)
                .setShortLabel(displaySenderTitle)
                .setLongLabel(displaySenderTitle)
                .setPerson(senderPerson)
                .setIntent(shortcutIntent)
                .setLongLived(true);

            if (avatarIconCompat != null) {
                scBuilder.setIcon(avatarIconCompat);
            }

            androidx.core.content.pm.ShortcutManagerCompat.pushDynamicShortcut(this, scBuilder.build());
        } catch (Exception scErr) {
            // Ignore shortcut errors if not supported
        }

        // WhatsApp MessagingStyle Configuration:
        // Use groupConversation=true AND a conversationTitle distinct from senderPerson's name once replied,
        // otherwise Android/OneUI/HyperOS collapses the incoming message's sender username!
        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(userPerson)
            .setConversationTitle(hasSelfReply ? (displaySenderTitle + " • Oxypace") : displaySenderTitle)
            .setGroupConversation(hasSelfReply);

        synchronized (list) {
            for (MessageItem item : list) {
                androidx.core.app.Person msgAuthor = item.isSelf ? userPerson : senderPerson;
                NotificationCompat.MessagingStyle.Message msg = new NotificationCompat.MessagingStyle.Message(
                    item.text, item.timestamp, msgAuthor
                );
                // Use FileProvider content:// URI for inline image display (HTTP URLs are rejected by MessagingStyle)
                if (item.dataUri != null && !item.dataUri.isEmpty()) {
                    android.net.Uri contentUri = downloadImageToContentUri(this, item.dataUri, senderId);
                    if (contentUri != null) {
                        msg.setData(item.mimeType != null ? item.mimeType : "image/png", contentUri);
                    }
                }
                style.addMessage(msg);
            }
        }

        Intent intent = new Intent(this, MainActivity.class);
        intent.setAction("OPEN_ROUTE");
        intent.putExtra("route", route);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            this, notifId, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        // Direct Reply RemoteInput (Inline Reply like WhatsApp)
        androidx.core.app.RemoteInput remoteInput = new androidx.core.app.RemoteInput.Builder(DirectReplyReceiver.KEY_TEXT_REPLY)
            .setLabel("Yanıtla...")
            .build();

        Intent replyIntent = new Intent(this, DirectReplyReceiver.class);
        replyIntent.setAction("com.oxypace.app.ACTION_DIRECT_REPLY");
        replyIntent.putExtra("recipientId", senderId);
        replyIntent.putExtra("notificationId", notifId);
        replyIntent.putExtra("senderName", displaySenderTitle);
        replyIntent.putExtra("senderAvatar", senderAvatar);

        PendingIntent replyPendingIntent = PendingIntent.getBroadcast(
            this,
            notifId,
            replyIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0)
        );

        int smallIcon = getSafeSmallIcon(this);

        NotificationCompat.Action replyAction = new NotificationCompat.Action.Builder(
            smallIcon,
            "Yanıtla",
            replyPendingIntent
        )
        .addRemoteInput(remoteInput)
        .setAllowGeneratedReplies(true)
        .build();

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, channelId)
            .setSmallIcon(smallIcon)
            .setSubText("Oxypace")
            .setContentTitle(displaySenderTitle)
            .setContentText(messageBody)
            .setStyle(style)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setDeleteIntent(createDismissPendingIntent(this, "message", senderId, notifId + 100000))
            .addAction(replyAction)
            .setShowWhen(true)
            .setWhen(now)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(
                new NotificationCompat.Builder(this, channelId)
                    .setSmallIcon(smallIcon)
                    .setContentTitle("Oxypace")
                    .setContentText("Yeni mesaj")
                    .build()
            )
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setDefaults(NotificationCompat.DEFAULT_ALL);

        if (shortcutId != null && !hasSelfReply) {
            builder.setShortcutId(shortcutId);
        }

        if (avatarBitmap != null) {
            builder.setLargeIcon(avatarBitmap);
        }

        try {
            nm.notify(notifId, builder.build());
            android.util.Log.d("OxypaceMessaging", "Notification successfully posted for sender: " + senderName);
        } catch (Exception notifEx) {
            android.util.Log.e("OxypaceMessaging", "Failed to post message notification: " + notifEx.getMessage(), notifEx);
            // Fallback with minimal standard notification in case custom style fails
            try {
                NotificationCompat.Builder fallback = new NotificationCompat.Builder(this, channelId)
                    .setSmallIcon(smallIcon)
                    .setContentTitle(senderName)
                    .setContentText(messageBody)
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .setPriority(NotificationCompat.PRIORITY_HIGH);
                nm.notify(notifId, fallback.build());
            } catch (Exception ignored) {}
        }
    }

    /**
     * Silently appends the user's own inline reply to the existing DM notification thread,
     * preserving all previous incoming messages, showing the user's own circular avatar,
     * and emitting zero sound/vibration.
     */
    public static void appendReplyAndUpdateNotification(
        Context context,
        String recipientId,
        String senderName,
        String senderAvatar,
        int notificationId,
        String replyText
    ) {
        if (context == null || recipientId == null || recipientId.trim().isEmpty()) return;
        String cleanRecipient = recipientId.trim();
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        int resolvedNotifId = notificationId != 0 ? notificationId : Math.abs(cleanRecipient.hashCode());
        long now = System.currentTimeMillis();

        String persistedName = loadDmSenderName(context, cleanRecipient);
        String displayTitle = (senderName != null && !senderName.trim().isEmpty() && !"Oxypace".equals(senderName.trim()))
            ? senderName.trim()
            : (!persistedName.isEmpty() ? persistedName : "Oxypace");

        String resolvedSenderAvatar = (senderAvatar != null && !senderAvatar.trim().isEmpty())
            ? senderAvatar.trim()
            : senderAvatarUrlMap.getOrDefault(cleanRecipient, "");
        if (resolvedSenderAvatar.isEmpty()) {
            resolvedSenderAvatar = loadDmSenderAvatar(context, cleanRecipient);
        }

        java.util.List<MessageItem> list = loadDmHistory(context, cleanRecipient);
        synchronized (list) {
            list.add(new MessageItem(replyText, now, null, null, true));
            while (list.size() > MAX_DM_ACCUMULATED) {
                list.remove(0);
            }
            saveDmHistory(context, cleanRecipient, list, displayTitle, resolvedSenderAvatar);
        }

        android.graphics.Bitmap partnerBmp = loadOrFetchCachedAvatar(resolvedSenderAvatar, displayTitle);
        androidx.core.graphics.drawable.IconCompat partnerIconCompat = partnerBmp != null
            ? androidx.core.graphics.drawable.IconCompat.createWithBitmap(partnerBmp)
            : null;

        androidx.core.app.Person.Builder partnerBuilder = new androidx.core.app.Person.Builder()
            .setName(displayTitle)
            .setKey(cleanRecipient);
        if (partnerIconCompat != null) {
            partnerBuilder.setIcon(partnerIconCompat);
        }
        androidx.core.app.Person partnerPerson = partnerBuilder.build();

        String ownAvatarUrl = DirectReplyReceiver.getActiveUserAvatar(context);
        String ownName = DirectReplyReceiver.getActiveUserName(context);
        android.graphics.Bitmap ownBmp = loadOrFetchCachedAvatar(ownAvatarUrl, ownName);
        androidx.core.app.Person.Builder selfBuilder = new androidx.core.app.Person.Builder()
            .setName("Ben")
            .setKey("self_user");
        if (ownBmp != null) {
            selfBuilder.setIcon(androidx.core.graphics.drawable.IconCompat.createWithBitmap(ownBmp));
        }
        androidx.core.app.Person selfPerson = selfBuilder.build();

        // Keep groupConversation=true with a conversationTitle distinct from partnerPerson's name
        // and omit setShortcutId so Android/OneUI/HyperOS NEVER hides partnerPerson's sender name.
        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(selfPerson)
            .setConversationTitle(displayTitle + " • Oxypace")
            .setGroupConversation(true);

        synchronized (list) {
            for (MessageItem item : list) {
                androidx.core.app.Person msgAuthor = item.isSelf ? selfPerson : partnerPerson;
                NotificationCompat.MessagingStyle.Message msg = new NotificationCompat.MessagingStyle.Message(
                    item.text, item.timestamp, msgAuthor
                );
                if (item.dataUri != null && !item.dataUri.isEmpty()) {
                    android.net.Uri contentUri = downloadImageToContentUri(context, item.dataUri, cleanRecipient);
                    if (contentUri != null) {
                        msg.setData(item.mimeType != null ? item.mimeType : "image/png", contentUri);
                    }
                }
                style.addMessage(msg);
            }
        }

        String route = "/inbox/" + cleanRecipient;
        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setAction("OPEN_ROUTE");
        openIntent.putExtra("route", route);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(
            context,
            resolvedNotifId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        // Preserve Conversation Shortcut across inline reply updates so OS conversation header/sender stays intact
        String shortcutId = "conversation_" + cleanRecipient;
        try {
            androidx.core.content.pm.ShortcutInfoCompat.Builder scBuilder = new androidx.core.content.pm.ShortcutInfoCompat.Builder(context, shortcutId)
                .setShortLabel(displayTitle)
                .setLongLabel(displayTitle)
                .setPerson(partnerPerson)
                .setIntent(openIntent)
                .setLongLived(true);
            if (partnerIconCompat != null) {
                scBuilder.setIcon(partnerIconCompat);
            }
            androidx.core.content.pm.ShortcutManagerCompat.pushDynamicShortcut(context, scBuilder.build());
        } catch (Exception ignored) {}

        int smallIcon = getSafeSmallIcon(context);

        androidx.core.app.RemoteInput remoteInput = new androidx.core.app.RemoteInput.Builder(DirectReplyReceiver.KEY_TEXT_REPLY)
            .setLabel("Yanıtla...")
            .build();
        Intent replyIntent = new Intent(context, DirectReplyReceiver.class);
        replyIntent.setAction("com.oxypace.app.ACTION_DIRECT_REPLY");
        replyIntent.putExtra("recipientId", cleanRecipient);
        replyIntent.putExtra("notificationId", resolvedNotifId);
        replyIntent.putExtra("senderName", displayTitle);
        replyIntent.putExtra("senderAvatar", resolvedSenderAvatar);
        PendingIntent replyPi = PendingIntent.getBroadcast(
            context,
            resolvedNotifId,
            replyIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0)
        );
        NotificationCompat.Action replyAction = new NotificationCompat.Action.Builder(smallIcon, "Yanıtla", replyPi)
            .addRemoteInput(remoteInput)
            .setAllowGeneratedReplies(true)
            .build();

        String channelId = "oxypace_messages_v3";
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channelId)
            .setSmallIcon(smallIcon)
            .setSubText("Oxypace")
            .setContentTitle(displayTitle)
            .setContentText("Sen: " + replyText)
            .setStyle(style)
            .setAutoCancel(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(contentPi)
            .setDeleteIntent(createDismissPendingIntent(context, "message", cleanRecipient, resolvedNotifId + 100000))
            .addAction(replyAction)
            .setShowWhen(true)
            .setWhen(now)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(
                new NotificationCompat.Builder(context, channelId)
                    .setSmallIcon(smallIcon)
                    .setContentTitle("Oxypace")
                    .setContentText("Yeni mesaj")
                    .build()
            )
            .setCategory(NotificationCompat.CATEGORY_MESSAGE);

        if (partnerBmp != null) {
            builder.setLargeIcon(partnerBmp);
        }

        try {
            nm.notify(resolvedNotifId, builder.build());
        } catch (Exception e) {
            android.util.Log.e("OxypaceMessaging", "Failed to silently update DM reply notification: " + e.getMessage());
        }
    }


    private static byte[] fetchBytesFromUrl(String urlString) {
        if (urlString == null || urlString.trim().isEmpty()) return null;
        String curUrl = urlString.trim();
        for (int redirectCount = 0; redirectCount < 5; redirectCount++) {
            java.net.HttpURLConnection conn = null;
            try {
                java.net.URL url = new java.net.URL(curUrl);
                conn = (java.net.HttpURLConnection) url.openConnection();
                conn.setDoInput(true);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14; Mobile) OxypaceApp");
                conn.setRequestProperty("Accept", "image/*,*/*");
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(12000);
                conn.connect();

                int code = conn.getResponseCode();
                if (code == java.net.HttpURLConnection.HTTP_MOVED_PERM || 
                    code == java.net.HttpURLConnection.HTTP_MOVED_TEMP ||
                    code == java.net.HttpURLConnection.HTTP_SEE_OTHER ||
                    code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc != null && !loc.trim().isEmpty()) {
                        if (!loc.startsWith("http")) {
                            java.net.URL base = new java.net.URL(curUrl);
                            loc = new java.net.URL(base, loc).toString();
                        }
                        curUrl = loc;
                        continue;
                    }
                    return null;
                }

                if (code == java.net.HttpURLConnection.HTTP_OK) {
                    try (java.io.InputStream is = conn.getInputStream();
                         java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream()) {
                        byte[] buffer = new byte[8192];
                        int read;
                        while ((read = is.read(buffer)) != -1) {
                            bos.write(buffer, 0, read);
                        }
                        return bos.toByteArray();
                    }
                }
                return null;
            } catch (Exception e) {
                android.util.Log.w("OxypaceMessaging", "fetchBytes error for " + curUrl + ": " + e.getMessage());
                return null;
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
            }
        }
        return null;
    }

    private static android.graphics.Bitmap fetchBitmapFromUrl(String urlString) {
        byte[] bytes = fetchBytesFromUrl(urlString);
        if (bytes != null && bytes.length > 0) {
            try {
                return android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            } catch (Exception e) {
                android.util.Log.w("OxypaceMessaging", "decodeByteArray error: " + e.getMessage());
            }
        }
        return null;
    }

    private static android.graphics.Bitmap createCircularAvatar(android.graphics.Bitmap src) {
        if (src == null) return null;
        try {
            int size = Math.min(src.getWidth(), src.getHeight());
            if (size <= 0) return null;
            int targetSize = 192;
            android.graphics.Bitmap output = android.graphics.Bitmap.createBitmap(targetSize, targetSize, android.graphics.Bitmap.Config.ARGB_8888);
            android.graphics.Canvas canvas = new android.graphics.Canvas(output);
            final android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG | android.graphics.Paint.FILTER_BITMAP_FLAG);
            final android.graphics.Rect srcRect = new android.graphics.Rect(
                (src.getWidth() - size) / 2,
                (src.getHeight() - size) / 2,
                (src.getWidth() + size) / 2,
                (src.getHeight() + size) / 2
            );
            final android.graphics.Rect destRect = new android.graphics.Rect(0, 0, targetSize, targetSize);
            canvas.drawARGB(0, 0, 0, 0);
            canvas.drawCircle(targetSize / 2f, targetSize / 2f, targetSize / 2f, paint);
            paint.setXfermode(new android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.SRC_IN));
            canvas.drawBitmap(src, srcRect, destRect, paint);
            return output;
        } catch (Exception e) {
            return null;
        }
    }

    private static android.graphics.Bitmap createInitialAvatar(String name) {
        try {
            int targetSize = 192;
            android.graphics.Bitmap output = android.graphics.Bitmap.createBitmap(targetSize, targetSize, android.graphics.Bitmap.Config.ARGB_8888);
            android.graphics.Canvas canvas = new android.graphics.Canvas(output);

            android.graphics.Paint circlePaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            int hash = Math.abs(name != null ? name.hashCode() : 0);
            int[] palette = {0xFF6366F1, 0xFF3B82F6, 0xFF0EA5E9, 0xFF10B981, 0xFF8B5CF6, 0xFFEC4899};
            circlePaint.setColor(palette[hash % palette.length]);
            canvas.drawCircle(targetSize / 2f, targetSize / 2f, targetSize / 2f, circlePaint);

            String initial = (name != null && !name.trim().isEmpty()) ? name.trim().substring(0, 1).toUpperCase() : "O";
            android.graphics.Paint textPaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            textPaint.setColor(0xFFFFFFFF);
            textPaint.setTextSize(targetSize * 0.45f);
            textPaint.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD));
            textPaint.setTextAlign(android.graphics.Paint.Align.CENTER);

            android.graphics.Rect bounds = new android.graphics.Rect();
            textPaint.getTextBounds(initial, 0, initial.length(), bounds);
            float y = targetSize / 2f + bounds.height() / 2f;
            canvas.drawText(initial, targetSize / 2f, y, textPaint);
            return output;
        } catch (Exception e) {
            return null;
        }
    }

    private static android.graphics.Bitmap createInitialAvatarWithBadge(String name) {
        return createInitialAvatar(name);
    }

    private static android.graphics.Bitmap fetchCircularAvatarWithBadge(String imageUrl) {
        if (imageUrl == null || imageUrl.trim().isEmpty()) return null;
        android.graphics.Bitmap raw = fetchBitmapFromUrl(imageUrl);
        if (raw != null) {
            return createCircularAvatar(raw);
        }
        return null;
    }

    private static android.graphics.Bitmap loadOrFetchCachedAvatar(String imageUrl, String fallbackName) {
        String cleanUrl = imageUrl != null ? imageUrl.trim() : "";
        String cleanName = (fallbackName != null && !fallbackName.trim().isEmpty()) ? fallbackName.trim() : "Oxypace";
        String cacheKey = !cleanUrl.isEmpty() ? cleanUrl : ("init:" + cleanName);
        android.graphics.Bitmap cached = circularAvatarCache.get(cacheKey);
        if (cached != null && !cached.isRecycled()) {
            return cached;
        }
        android.graphics.Bitmap bmp = null;
        if (!cleanUrl.isEmpty()) {
            bmp = fetchCircularAvatarWithBadge(cleanUrl);
        }
        if (bmp == null) {
            bmp = createInitialAvatar(cleanName);
        }
        if (bmp != null) {
            if (circularAvatarCache.size() > 30) {
                circularAvatarCache.clear();
            }
            circularAvatarCache.put(cacheKey, bmp);
        }
        return bmp;
    }
    private void showCategorizedNotification(String type, String title, String body, String route, String imageUrl, String avatarUrl) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;

        ensureAllNotificationChannels(this);
        String channelId = resolveChannelIdForType(nm, type);

        Intent intent = new Intent(this, MainActivity.class);
        intent.setAction("OPEN_ROUTE");
        if (route != null && !route.trim().isEmpty()) intent.putExtra("route", route);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int notifId = (int) (System.currentTimeMillis() & 0x7FFFFFFF);
        PendingIntent pi = PendingIntent.getActivity(
            this, notifId, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        android.graphics.Bitmap avatarBitmap = null;
        if (avatarUrl != null && !avatarUrl.trim().isEmpty()) {
            avatarBitmap = fetchCircularAvatarWithBadge(avatarUrl.trim());
        }
        if (avatarBitmap == null) {
            avatarBitmap = android.graphics.BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
        }

        String category = NotificationCompat.CATEGORY_STATUS;
        int priority = NotificationCompat.PRIORITY_HIGH;
        if ("like".equals(type) || "comment".equals(type) || "reply".equals(type) || "quote".equals(type)
                || "follow".equals(type) || "follow_request".equals(type) || "friend_request".equals(type)
                || "friend_connected".equals(type) || "portal_invite".equals(type) || "portal_join_request".equals(type)) {
            category = NotificationCompat.CATEGORY_SOCIAL;
            if ("like".equals(type)) priority = NotificationCompat.PRIORITY_DEFAULT;
        } else if ("security".equals(type)) {
            category = NotificationCompat.CATEGORY_ALARM;
        } else if ("admin_broadcast".equals(type)) {
            category = NotificationCompat.CATEGORY_EVENT;
            priority = NotificationCompat.PRIORITY_MAX;
        } else if ("app_update".equals(type) || "account_update".equals(type)) {
            priority = NotificationCompat.PRIORITY_DEFAULT;
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, channelId)
            .setSmallIcon(getSafeSmallIcon())
            .setLargeIcon(avatarBitmap)
            .setSubText("Oxypace")
            .setContentTitle(title != null ? title : "Oxypace")
            .setContentText(body != null ? body : "")
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setCategory(category)
            .setPriority(priority)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(
                new NotificationCompat.Builder(this, channelId)
                    .setSmallIcon(getSafeSmallIcon())
                    .setContentTitle("Oxypace")
                    .setContentText("Yeni bildirim")
                    .build()
            )
            .setDefaults(NotificationCompat.DEFAULT_ALL);

        if (body != null && body.length() > 60 && (imageUrl == null || imageUrl.isEmpty())) {
            builder.setStyle(new NotificationCompat.BigTextStyle().bigText(body));
        }

        // If an image URL is present, download bitmap and apply BigPictureStyle
        if (imageUrl != null && !imageUrl.isEmpty()) {
            try {
                java.net.URL url = new java.net.URL(imageUrl);
                java.net.HttpURLConnection conn = (java.net.HttpURLConnection) url.openConnection();
                conn.setDoInput(true);
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.connect();
                java.io.InputStream is = conn.getInputStream();
                android.graphics.Bitmap bitmap = android.graphics.BitmapFactory.decodeStream(is);
                is.close();
                conn.disconnect();
                if (bitmap != null) {
                    NotificationCompat.BigPictureStyle bigPic = new NotificationCompat.BigPictureStyle()
                        .bigPicture(bitmap)
                        .setBigContentTitle(title != null ? title : "Oxypace")
                        .setSummaryText(body != null ? body : "");
                    if (avatarBitmap != null) {
                        bigPic.bigLargeIcon(avatarBitmap);
                    }
                    builder.setStyle(bigPic);
                }
            } catch (Exception e) {
                android.util.Log.w("OxypaceMessaging", "Failed to download push notification image: " + e.getMessage());
            }
        }

        try {
            nm.notify(notifId, builder.build());
        } catch (Exception e) {
            android.util.Log.e("OxypaceMessaging", "Failed to notify categorized notification: " + e.getMessage());
        }
    }

    private void showStandardSystemNotification(String title, String body, String route, String imageUrl, String avatarUrl) {
        showCategorizedNotification("account_update", title, body, route, imageUrl, avatarUrl);
    }

    private void showStandardSystemNotification(String title, String body, String route, String imageUrl) {
        showCategorizedNotification("account_update", title, body, route, imageUrl, null);
    }

    private void showPortalPostNotification(java.util.Map<String, String> data, RemoteMessage.Notification notif) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;

        String portalId = getOrDefault(data, "portalId", "portal").trim();
        String portalName = getOrDefault(data, "portalName", "Oxypace").trim();
        String channelName = getOrDefault(data, "channelName", "genel").trim();
        String rawChannelId = getOrDefault(data, "channelId", "").trim();
        if (rawChannelId.isEmpty() || rawChannelId.toLowerCase().startsWith("oxypace_")) {
            rawChannelId = channelName.isEmpty() ? "general" : channelName;
        }
        String channelKey = portalId + "_" + rawChannelId;

        // If user is actively viewing this exact portal + channel in the foreground, suppress & clear history
        if (MainActivity.isAppForeground && MainActivity.activePortalChannelKey != null && MainActivity.activePortalChannelKey.equals(channelKey)) {
            clearPortalHistoryForChannel(this, channelKey);
            return;
        }

        ensureAllNotificationChannels(this);
        String notifChannelId = CHANNEL_PORTAL_POSTS;

        String route = getOrDefault(data, "route", "/portal/" + portalId + "?channel=" + rawChannelId);
        String portalAvatar = getOrDefault(data, "portalAvatar", getOrDefault(data, "avatar", "")).trim();
        String postId = getOrDefault(data, "postId", String.valueOf(System.currentTimeMillis())).trim();
        String authorName = getOrDefault(data, "authorName", "Oxypace Üyesi").trim();
        String authorUsername = getOrDefault(data, "authorUsername", "").trim();
        String authorAvatar = getOrDefault(data, "authorAvatar", "").trim();
        String postText = getOrDefault(data, "postText", "").trim();
        String postLinkUrl = getOrDefault(data, "postLinkUrl", "").trim();
        // Extract & strip raw http(s) URLs from postText so notifications show clean text + "Bağlantıyı Aç" action button instead of ugly URLs
        try {
            java.util.regex.Matcher urlMatcher = java.util.regex.Pattern
                .compile("https?://[^\\s<>\"'\\)\\]]+", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(postText);
            if (postLinkUrl.isEmpty() && urlMatcher.find()) {
                postLinkUrl = urlMatcher.group(0).replaceAll("[.,!?;:]+$", "").trim();
            }
            if (!postText.isEmpty() && !postLinkUrl.isEmpty()) {
                postText = postText
                    .replaceAll("https?://[^\\s<>\"'\\)\\]]+", "")
                    .replaceAll("\\s{2,}", " ")
                    .trim();
            }
        } catch (Exception ignored) {}
        String mediaType = getOrDefault(data, "mediaType", "none").trim();
        String postMedia = getOrDefault(data, "postMedia", "").trim();
        String pdfName = getOrDefault(data, "pdfName", "").trim();
        String pdfSize = getOrDefault(data, "pdfSize", "").trim();
        String fileName = getOrDefault(data, "fileName", "").trim();
        String fileExt = getOrDefault(data, "fileExt", "").trim().toLowerCase();
        String fileSize = getOrDefault(data, "fileSize", "").trim();
        String folderFileCount = getOrDefault(data, "folderFileCount", "").trim();
        String audioName = getOrDefault(data, "audioName", "").trim();
        String audioDuration = getOrDefault(data, "audioDuration", "").trim();
        String audioSize = getOrDefault(data, "audioSize", "").trim();
        boolean isVoiceRecording = "true".equalsIgnoreCase(getOrDefault(data, "isVoiceRecording", "false"));
        String audioColor = getOrDefault(data, "audioColor", "").trim();

        // Fallback extraction if legacy payload without postText was sent
        if (postText.isEmpty() && "none".equalsIgnoreCase(mediaType)) {
            String rawBody = getOrDefault(data, "body", notif != null && notif.getBody() != null ? notif.getBody() : "").trim();
            String prefix = authorName + ":";
            if (rawBody.startsWith(prefix)) {
                rawBody = rawBody.substring(prefix.length()).trim();
            }
            if (!"Yeni bir paylaşım yaptı".equalsIgnoreCase(rawBody)) {
                postText = rawBody;
            }
        }

        int notifId = Math.abs(("portal_channel_" + channelKey).hashCode());

        // Portal post notifications do NOT accumulate: always show only the latest single post cleanly.
        clearPortalHistoryForChannel(this, channelKey);

        PortalPostItem currentItem = new PortalPostItem(
            postId, authorName, authorUsername, authorAvatar,
            postText, mediaType, postMedia, pdfName, pdfSize,
            fileName, fileExt, fileSize, folderFileCount,
            audioName, audioDuration, audioSize, isVoiceRecording, audioColor,
            System.currentTimeMillis()
        );
        int totalUnreadCount = 1;
        java.util.List<PortalPostItem> itemsToDisplay = java.util.Collections.singletonList(currentItem);

        Intent intent = new Intent(this, MainActivity.class);
        intent.setAction("OPEN_ROUTE");
        if (!route.isEmpty()) intent.putExtra("route", route);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            this, notifId, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        // Circular avatar bitmap of the portal (shown on the LEFT of the notification)
        android.graphics.Bitmap portalAvatarBitmap = null;
        if (!portalAvatar.isEmpty()) {
            android.graphics.Bitmap rawAvatar = fetchBitmapFromUrl(portalAvatar);
            if (rawAvatar != null) {
                portalAvatarBitmap = createCircularAvatar(rawAvatar);
            }
        }
        if (portalAvatarBitmap == null) {
            portalAvatarBitmap = createInitialAvatar(portalName);
        }

        androidx.core.graphics.drawable.IconCompat portalIconCompat = null;
        if (portalAvatarBitmap != null) {
            portalIconCompat = androidx.core.graphics.drawable.IconCompat.createWithBitmap(portalAvatarBitmap);
        }

        String baseTitle = portalName + " • #" + channelName;
        String headerTitle = baseTitle;
        if (totalUnreadCount > MAX_VISIBLE_PORTAL_POSTS) {
            headerTitle = baseTitle + " (+" + (totalUnreadCount - MAX_VISIBLE_PORTAL_POSTS) + " diğer • " + totalUnreadCount + " yeni)";
        } else if (totalUnreadCount > 1) {
            headerTitle = baseTitle + " (" + totalUnreadCount + " yeni)";
        }

        androidx.core.app.Person portalPerson = new androidx.core.app.Person.Builder()
            .setName(baseTitle)
            .setKey("portal_channel_" + channelKey)
            .setIcon(portalIconCompat)
            .build();

        androidx.core.app.Person userPerson = new androidx.core.app.Person.Builder()
            .setName("Ben")
            .build();

        // Push dynamic shortcut per portal/channel so each portal/channel has its own distinct conversation entry
        String shortcutId = "portal_conv_" + channelKey;
        try {
            androidx.core.content.pm.ShortcutInfoCompat.Builder scBuilder = new androidx.core.content.pm.ShortcutInfoCompat.Builder(this, shortcutId)
                .setShortLabel("#" + channelName)
                .setLongLabel(baseTitle)
                .setPerson(portalPerson)
                .setIntent(intent)
                .setLongLived(true);
            if (portalIconCompat != null) {
                scBuilder.setIcon(portalIconCompat);
            }
            androidx.core.content.pm.ShortcutManagerCompat.pushDynamicShortcut(this, scBuilder.build());
        } catch (Exception ignored) {}

        // Group conversation = true ensures Android ALWAYS displays each post's author name & @username
        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(userPerson)
            .setConversationTitle(headerTitle)
            .setGroupConversation(true);

        boolean isAccumulated = itemsToDisplay.size() > 1;
        String latestSummaryText = "";
        android.graphics.Bitmap expandedRichBitmap = null;
        String expandedAuthorLabel = "";
        String expandedFullText = "";

        if (!isAccumulated) {
            PortalPostItem item = itemsToDisplay.get(0);
            String authorLabel = formatAuthorLabel(item.authorName, item.authorUsername);
            expandedAuthorLabel = authorLabel;

            String fallbackText = item.text;
            if (fallbackText.isEmpty()) {
                if ("pdf".equalsIgnoreCase(item.mediaType)) {
                    String pName = item.pdfName.isEmpty() ? "Doküman.pdf" : item.pdfName;
                    fallbackText = "📄 " + pName + (item.pdfSize.isEmpty() ? "" : " • " + item.pdfSize);
                } else if ("audio".equalsIgnoreCase(item.mediaType)) {
                    String aTitle = item.audioName.isEmpty() ? (item.isVoiceRecording ? "Ses Kaydı" : "Ses Dosyası") : item.audioName;
                    fallbackText = (item.isVoiceRecording ? "🎙️ " : "🎵 ") + aTitle
                        + (item.audioDuration.isEmpty() ? "" : " (" + item.audioDuration + ")");
                } else if ("folder".equalsIgnoreCase(item.mediaType)) {
                    String fLabel = item.fileName.isEmpty() ? "Klasör" : item.fileName;
                    fallbackText = "📁 " + fLabel + (item.folderFileCount.isEmpty() ? "" : " (" + item.folderFileCount + " dosya)");
                } else if ("file".equalsIgnoreCase(item.mediaType)) {
                    String fLabel = item.fileName.isEmpty() ? "Dosya" : item.fileName;
                    fallbackText = getFileEmoji(item.fileExt) + " " + fLabel + (item.fileSize.isEmpty() ? "" : " • " + item.fileSize);
                } else if ("video".equalsIgnoreCase(item.mediaType)) {
                    fallbackText = "🎬 Video paylaştı";
                } else if ("youtube".equalsIgnoreCase(item.mediaType)) {
                    fallbackText = "▶️ YouTube videosu paylaştı";
                } else if ("gif".equalsIgnoreCase(item.mediaType)) {
                    fallbackText = "👾 GIF paylaştı";
                } else if (!item.postMedia.isEmpty() || "image".equalsIgnoreCase(item.mediaType)) {
                    fallbackText = "🖼️ Görsel paylaştı";
                } else if (!postLinkUrl.isEmpty()) {
                    fallbackText = "🔗 Bağlantı paylaştı";
                } else {
                    fallbackText = "Yeni bir paylaşım yaptı";
                }
            }
            expandedFullText = !item.text.isEmpty() ? item.text : fallbackText;
            latestSummaryText = authorLabel + ": " + fallbackText;

            android.graphics.Bitmap visualContentBmp = null;
            if ("pdf".equalsIgnoreCase(item.mediaType)) {
                android.graphics.Bitmap pageThumb = null;
                if (!item.postMedia.isEmpty() && !item.postMedia.equalsIgnoreCase(portalAvatar)) {
                    pageThumb = fetchBitmapFromUrl(item.postMedia);
                }
                visualContentBmp = createMinimalPdfCardBitmap(
                    pageThumb,
                    item.pdfName.isEmpty() ? "Doküman.pdf" : item.pdfName,
                    item.pdfSize.isEmpty() ? "PDF" : item.pdfSize
                );
            } else if ("audio".equalsIgnoreCase(item.mediaType)) {
                android.graphics.Bitmap coverThumb = null;
                if (!item.postMedia.isEmpty() && !item.postMedia.equalsIgnoreCase(portalAvatar)) {
                    coverThumb = fetchBitmapFromUrl(item.postMedia);
                }
                visualContentBmp = createMinimalAudioCardBitmap(
                    coverThumb,
                    item.audioName,
                    item.audioDuration,
                    item.audioSize,
                    item.isVoiceRecording,
                    item.audioColor
                );
            } else if ("file".equalsIgnoreCase(item.mediaType) || "folder".equalsIgnoreCase(item.mediaType)) {
                visualContentBmp = createMinimalFileCardBitmap(
                    item.fileName,
                    item.fileExt,
                    item.fileSize,
                    "folder".equalsIgnoreCase(item.mediaType),
                    item.folderFileCount
                );
            } else if (!item.postMedia.isEmpty() && !item.postMedia.equalsIgnoreCase(portalAvatar)) {
                android.graphics.Bitmap rawMedia = fetchBitmapFromUrl(item.postMedia);
                if (rawMedia != null) {
                    boolean isVid = "video".equalsIgnoreCase(item.mediaType) || "youtube".equalsIgnoreCase(item.mediaType);
                    visualContentBmp = createCompactMediaPreviewBitmap(rawMedia, isVid);
                }
            }

            if (visualContentBmp != null) {
                expandedRichBitmap = createRichPostNotificationBitmap(
                    authorLabel,
                    !item.text.isEmpty() ? item.text : "",
                    visualContentBmp
                );
            }
        } else {
            // ACCUMULATED UNREAD POSTS (itemsToDisplay.size() > 1, capped at MAX_VISIBLE_PORTAL_POSTS = 5):
            // Never attach full-size setData images when accumulated.
            // Instead, show media/PDFs in SMALL size (96x96 thumbnail icon on the message row + compact tag).
            for (int i = 0; i < itemsToDisplay.size(); i++) {
                PortalPostItem item = itemsToDisplay.get(i);
                String authorLabel = formatAuthorLabel(item.authorName, item.authorUsername);
                boolean hasMedia = "pdf".equalsIgnoreCase(item.mediaType)
                    || "audio".equalsIgnoreCase(item.mediaType)
                    || (!item.postMedia.isEmpty() && !item.postMedia.equalsIgnoreCase(portalAvatar))
                    || "image".equalsIgnoreCase(item.mediaType)
                    || "video".equalsIgnoreCase(item.mediaType)
                    || "gif".equalsIgnoreCase(item.mediaType);

                android.graphics.Bitmap rowIconBmp = null;
                if (hasMedia) {
                    android.graphics.Bitmap rawThumb = null;
                    if (!item.postMedia.isEmpty() && !item.postMedia.equalsIgnoreCase(portalAvatar)) {
                        rawThumb = fetchBitmapFromUrl(item.postMedia);
                    }
                    rowIconBmp = createSmallMediaThumbIcon(rawThumb, item.mediaType);
                } else {
                    if (!item.authorAvatar.isEmpty()) {
                        android.graphics.Bitmap rawAuthor = fetchBitmapFromUrl(item.authorAvatar);
                        if (rawAuthor != null) rowIconBmp = createCircularAvatar(rawAuthor);
                    }
                    if (rowIconBmp == null) {
                        rowIconBmp = createInitialAvatar(item.authorName);
                    }
                }

                androidx.core.app.Person.Builder rowPersonBuilder = new androidx.core.app.Person.Builder()
                    .setName(authorLabel)
                    .setKey("row_" + i + "_" + item.postId);
                if (rowIconBmp != null) {
                    rowPersonBuilder.setIcon(androidx.core.graphics.drawable.IconCompat.createWithBitmap(rowIconBmp));
                }

                String rowText;
                if ("pdf".equalsIgnoreCase(item.mediaType)) {
                    String pName = item.pdfName.isEmpty() ? "Doküman.pdf" : item.pdfName;
                    String pdfBadge = "📄 " + pName + (item.pdfSize.isEmpty() ? "" : " (" + item.pdfSize + ")");
                    rowText = item.text.isEmpty() ? pdfBadge : (item.text + " • " + pdfBadge);
                } else if ("audio".equalsIgnoreCase(item.mediaType)) {
                    String aTitle = item.audioName.isEmpty() ? (item.isVoiceRecording ? "Ses Kaydı" : "Ses Dosyası") : item.audioName;
                    String audioBadge = (item.isVoiceRecording ? "🎙️ " : "🎵 ") + aTitle
                        + (item.audioDuration.isEmpty() ? "" : " (" + item.audioDuration + ")");
                    rowText = item.text.isEmpty() ? audioBadge : (item.text + " • " + audioBadge);
                } else if ("video".equalsIgnoreCase(item.mediaType)) {
                    rowText = item.text.isEmpty() ? "🎬 Video" : (item.text + " • 🎬 Video");
                } else if ("gif".equalsIgnoreCase(item.mediaType)) {
                    rowText = item.text.isEmpty() ? "👾 GIF" : (item.text + " • 👾 GIF");
                } else if (!item.postMedia.isEmpty() || "image".equalsIgnoreCase(item.mediaType)) {
                    rowText = item.text.isEmpty() ? "🖼️ Görsel" : (item.text + " • 🖼️ Görsel");
                } else {
                    rowText = item.text.isEmpty() ? "Yeni bir paylaşım yaptı" : item.text;
                }

                latestSummaryText = authorLabel + ": " + rowText;
                style.addMessage(new NotificationCompat.MessagingStyle.Message(
                    rowText,
                    item.timestamp > 0 ? item.timestamp : (System.currentTimeMillis() + i),
                    rowPersonBuilder.build()
                ));
            }
        }

        int smallIcon = getSafeSmallIcon();
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, notifChannelId)
            .setSmallIcon(smallIcon)
            .setContentTitle(headerTitle)
            .setContentText(latestSummaryText)
            .setNumber(totalUnreadCount)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setDeleteIntent(createDismissPendingIntent(this, "portal_post", channelKey, notifId + 200000))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_SOCIAL)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(
                new NotificationCompat.Builder(this, notifChannelId)
                    .setSmallIcon(smallIcon)
                    .setContentTitle("Oxypace")
                    .setContentText("Yeni portal bildirimi")
                    .build()
            )
            .setDefaults(NotificationCompat.DEFAULT_ALL);

        if (!isAccumulated) {
            if (expandedRichBitmap != null) {
                builder.setStyle(
                    new NotificationCompat.BigPictureStyle()
                        .bigPicture(expandedRichBitmap)
                        .bigLargeIcon((android.graphics.Bitmap) null)
                        .setBigContentTitle(headerTitle)
                        .setSummaryText(expandedAuthorLabel)
                );
            } else {
                builder.setStyle(
                    new NotificationCompat.BigTextStyle()
                        .setBigContentTitle(headerTitle)
                        .setSummaryText(expandedAuthorLabel)
                        .bigText(expandedAuthorLabel + "\n" + expandedFullText)
                );
            }
        } else {
            builder.setShortcutId(shortcutId);
            builder.setStyle(style);
        }

        if (portalAvatarBitmap != null) {
            builder.setLargeIcon(portalAvatarBitmap);
        }

        // If this post contains a link, attach a clean "Bağlantıyı Aç" action button
        if (!postLinkUrl.isEmpty() && (postLinkUrl.startsWith("http://") || postLinkUrl.startsWith("https://"))) {
            try {
                PendingIntent openLinkPi = null;
                Uri parsedLink = Uri.parse(postLinkUrl);
                String host = parsedLink.getHost() != null ? parsedLink.getHost().toLowerCase() : "";
                String path = parsedLink.getPath() != null ? parsedLink.getPath() : "/";
                if ((host.equals("oxypace.com.tr") || host.equals("www.oxypace.com.tr")) && !path.startsWith("/blog")) {
                    String internalRoute = path + (parsedLink.getQuery() != null ? ("?" + parsedLink.getQuery()) : "");
                    Intent inAppIntent = new Intent(this, MainActivity.class);
                    inAppIntent.setAction("OPEN_ROUTE");
                    inAppIntent.putExtra("route", internalRoute);
                    inAppIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                    openLinkPi = PendingIntent.getActivity(
                        this,
                        notifId + 300000,
                        inAppIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                    );
                } else {
                    Intent viewLinkIntent = new Intent(Intent.ACTION_VIEW, parsedLink);
                    viewLinkIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    openLinkPi = PendingIntent.getActivity(
                        this,
                        notifId + 300000,
                        viewLinkIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                    );
                }
                if (openLinkPi != null) {
                    builder.addAction(0, "Bağlantıyı Aç", openLinkPi);
                }
            } catch (Exception linkEx) {
                android.util.Log.w("OxypaceMessaging", "Open link action skipped: " + linkEx.getMessage());
            }
        }

        try {
            nm.notify(notifId, builder.build());
            android.util.Log.d("OxypaceMessaging", "Portal channel notification posted for " + headerTitle + " (unread=" + totalUnreadCount + ")");
        } catch (Exception e) {
            android.util.Log.e("OxypaceMessaging", "Failed to notify portal post: " + e.getMessage());
            try {
                NotificationCompat.Builder fallback = new NotificationCompat.Builder(this, notifChannelId)
                    .setSmallIcon(smallIcon)
                    .setContentTitle(headerTitle)
                    .setContentText(latestSummaryText)
                    .setContentIntent(pi)
                    .setAutoCancel(true);
                if (portalAvatarBitmap != null) fallback.setLargeIcon(portalAvatarBitmap);
                nm.notify(notifId, fallback.build());
            } catch (Exception ignored) {}
        }
    }

    private static String formatAuthorLabel(String authorName, String authorUsername) {
        String name = (authorName != null && !authorName.trim().isEmpty()) ? authorName.trim() : "Oxypace Üyesi";
        if (name.startsWith("@") && name.length() > 1) {
            name = name.substring(1).trim();
        }
        String user = (authorUsername != null && !authorUsername.trim().isEmpty()) ? authorUsername.trim() : "";
        if (user.startsWith("@") && user.length() > 1) {
            user = user.substring(1).trim();
        }
        if (!user.isEmpty()) {
            return name + " (@" + user + ")";
        }
        return name;
    }

    private static int blendAudioCardAccent(String hexColor) {
        int fallbackBg = 0xFF1A1B24;
        if (hexColor == null || hexColor.trim().isEmpty()) return fallbackBg;
        try {
            int parsed = android.graphics.Color.parseColor(hexColor.trim());
            int r = Math.round(android.graphics.Color.red(parsed) * 0.42f + 18 * 0.58f);
            int g = Math.round(android.graphics.Color.green(parsed) * 0.42f + 20 * 0.58f);
            int b = Math.round(android.graphics.Color.blue(parsed) * 0.42f + 28 * 0.58f);
            return android.graphics.Color.rgb(
                Math.max(16, Math.min(185, r)),
                Math.max(16, Math.min(185, g)),
                Math.max(18, Math.min(185, b))
            );
        } catch (Exception ignored) {
            return fallbackBg;
        }
    }

    /**
     * Renders a dedicated horizontal audio/music card bitmap for notifications:
     * Left: album cover art (or gradient music tile) with crisp Play triangle overlay.
     * Right: track title, sleek audio waveform bars, and concise music/duration/size metadata.
     * Includes transparent bottom padding so Android does not clip card corners at notification edge.
     */
    private android.graphics.Bitmap createMinimalAudioCardBitmap(
        android.graphics.Bitmap coverBmp,
        String audioName,
        String audioDuration,
        String audioSize,
        boolean isVoiceRecording,
        String audioColor
    ) {
        int width = 520;
        int cardHeight = 124;
        int topPad = 6;
        int bottomPad = 24;
        android.graphics.Bitmap bmp = android.graphics.Bitmap.createBitmap(
            width, cardHeight + topPad + bottomPad, android.graphics.Bitmap.Config.ARGB_8888
        );
        android.graphics.Canvas canvas = new android.graphics.Canvas(bmp);
        android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);

        int bgColor = isVoiceRecording ? 0xFF151C28 : blendAudioCardAccent(audioColor);
        paint.setColor(bgColor);
        android.graphics.RectF cardRect = new android.graphics.RectF(2f, topPad + 2f, width - 2f, topPad + cardHeight - 2f);
        canvas.drawRoundRect(cardRect, 22f, 22f, paint);

        android.graphics.Paint borderPaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        borderPaint.setStyle(android.graphics.Paint.Style.STROKE);
        borderPaint.setStrokeWidth(1.8f);
        borderPaint.setColor(0x36FFFFFF);
        canvas.drawRoundRect(cardRect, 22f, 22f, borderPaint);

        // Left square cover / artwork box (84x84)
        float boxLeft = 18f;
        float boxTop = topPad + 20f;
        float boxSize = 84f;
        android.graphics.RectF artRect = new android.graphics.RectF(boxLeft, boxTop, boxLeft + boxSize, boxTop + boxSize);
        android.graphics.Path artClip = new android.graphics.Path();
        artClip.addRoundRect(artRect, 14f, 14f, android.graphics.Path.Direction.CW);

        canvas.save();
        canvas.clipPath(artClip);
        if (coverBmp != null) {
            int cw = coverBmp.getWidth();
            int ch = coverBmp.getHeight();
            int crop = Math.min(cw, ch);
            int cx = (cw - crop) / 2;
            int cy = (ch - crop) / 2;
            canvas.drawBitmap(coverBmp, new android.graphics.Rect(cx, cy, cx + crop, cy + crop), artRect, paint);
            paint.setColor(0x45000000);
            canvas.drawRect(artRect, paint);
        } else {
            paint.setColor(isVoiceRecording ? 0xFF1F2B3E : 0xFF282B3A);
            canvas.drawRect(artRect, paint);
        }
        canvas.restore();

        // Crisp translucent play circle + white Play triangle in center of artwork box
        float centerX = boxLeft + boxSize / 2f;
        float centerY = boxTop + boxSize / 2f;
        paint.setColor(0x99000000);
        canvas.drawCircle(centerX, centerY, 20f, paint);

        android.graphics.Path playTri = new android.graphics.Path();
        playTri.moveTo(centerX - 6f, centerY - 9f);
        playTri.lineTo(centerX + 10f, centerY);
        playTri.lineTo(centerX - 6f, centerY + 9f);
        playTri.close();
        paint.setColor(0xFFFFFFFF);
        canvas.drawPath(playTri, paint);

        // Right text column
        float textLeft = boxLeft + boxSize + 18f;
        float maxTextWidth = width - textLeft - 20f;

        String fallbackTitle = isVoiceRecording ? "Ses Kaydı" : "Müzik / Ses Dosyası";
        String cleanTitle = (audioName != null && !audioName.trim().isEmpty()) ? audioName.trim() : fallbackTitle;
        android.text.TextPaint titlePaint = new android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        titlePaint.setColor(0xFFFFFFFF);
        titlePaint.setTextSize(24f);
        titlePaint.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD));
        CharSequence ellipsizedTitle = android.text.TextUtils.ellipsize(
            cleanTitle, titlePaint, maxTextWidth, android.text.TextUtils.TruncateAt.END
        );
        canvas.drawText(ellipsizedTitle.toString(), textLeft, topPad + 44f, titlePaint);

        // Sleek horizontal audio waveform bars in middle
        float[] barHeights = { 9f, 15f, 21f, 13f, 23f, 17f, 11f, 20f, 15f, 22f, 12f, 18f, 21f, 14f, 19f, 11f, 16f, 10f };
        float barStartX = textLeft;
        float barCenterY = topPad + 68f;
        float barWidth = 5f;
        float barGap = 8f;
        for (int i = 0; i < barHeights.length; i++) {
            float bx = barStartX + i * (barWidth + barGap);
            if (bx + barWidth > width - 20f) break;
            float bh = barHeights[i];
            paint.setColor(i < 5 ? 0xFFFFFFFF : 0x5AFFFFFF);
            android.graphics.RectF barRect = new android.graphics.RectF(bx, barCenterY - bh / 2f, bx + barWidth, barCenterY + bh / 2f);
            canvas.drawRoundRect(barRect, 2.5f, 2.5f, paint);
        }

        // Bottom concise metadata row
        StringBuilder meta = new StringBuilder(isVoiceRecording ? "Ses Kaydı" : "Müzik");
        if (audioDuration != null && !audioDuration.trim().isEmpty()) {
            meta.append(" • ").append(audioDuration.trim());
        }
        if (audioSize != null && !audioSize.trim().isEmpty()) {
            meta.append(" • ").append(audioSize.trim());
        }
        android.text.TextPaint metaPaint = new android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        metaPaint.setColor(0xCCFFFFFF);
        metaPaint.setTextSize(19f);
        canvas.drawText(meta.toString(), textLeft, topPad + 104f, metaPaint);

        return bmp;
    }

    /**
     * Renders a minimal horizontal PDF card bitmap matching the clean dark UI card:
     * Left: small vertical page preview with red "PDF" bottom strip.
     * Right: bold filename (e.g. EEM203_04.pdf) and muted file size (e.g. 0.48 MB).
     */
    private android.graphics.Bitmap createMinimalPdfCardBitmap(android.graphics.Bitmap pageThumb, String pdfName, String pdfSize) {
        int width = 520;
        int cardHeight = 132;
        int topPad = 6;
        int bottomPad = 24;
        android.graphics.Bitmap bmp = android.graphics.Bitmap.createBitmap(width, cardHeight + topPad + bottomPad, android.graphics.Bitmap.Config.ARGB_8888);
        android.graphics.Canvas canvas = new android.graphics.Canvas(bmp);

        android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);

        // Dark rounded card background (#14161B)
        paint.setColor(0xFF14161B);
        android.graphics.RectF cardRect = new android.graphics.RectF(2f, topPad + 2f, width - 2f, topPad + cardHeight - 2f);
        canvas.drawRoundRect(cardRect, 22f, 22f, paint);

        // Subtle border (#262A34)
        android.graphics.Paint borderPaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        borderPaint.setStyle(android.graphics.Paint.Style.STROKE);
        borderPaint.setStrokeWidth(2f);
        borderPaint.setColor(0xFF262A34);
        canvas.drawRoundRect(cardRect, 22f, 22f, borderPaint);

        // Left PDF page thumbnail box (x: 18..90, y: topPad+16..topPad+116 -> 72x100)
        float thumbLeft = 18f;
        float thumbTop = topPad + 16f;
        float thumbWidth = 72f;
        float thumbHeight = 100f;
        android.graphics.RectF thumbRect = new android.graphics.RectF(thumbLeft, thumbTop, thumbLeft + thumbWidth, thumbTop + thumbHeight);

        android.graphics.Path clipPath = new android.graphics.Path();
        clipPath.addRoundRect(thumbRect, 12f, 12f, android.graphics.Path.Direction.CW);
        canvas.save();
        canvas.clipPath(clipPath);

        // White page background
        paint.setColor(0xFFFFFFFF);
        canvas.drawRect(thumbRect, paint);

        if (pageThumb != null) {
            android.graphics.Rect src = new android.graphics.Rect(0, 0, pageThumb.getWidth(), pageThumb.getHeight());
            android.graphics.RectF dst = new android.graphics.RectF(thumbLeft, thumbTop, thumbLeft + thumbWidth, thumbTop + thumbHeight - 24f);
            canvas.drawBitmap(pageThumb, src, dst, paint);
        } else {
            // Minimalist document lines placeholder on white page
            paint.setColor(0xFFD0D5DD);
            canvas.drawRoundRect(new android.graphics.RectF(thumbLeft + 10f, thumbTop + 14f, thumbLeft + thumbWidth - 10f, thumbTop + 20f), 3f, 3f, paint);
            canvas.drawRoundRect(new android.graphics.RectF(thumbLeft + 10f, thumbTop + 28f, thumbLeft + thumbWidth - 16f, thumbTop + 33f), 2.5f, 2.5f, paint);
            canvas.drawRoundRect(new android.graphics.RectF(thumbLeft + 10f, thumbTop + 40f, thumbLeft + thumbWidth - 12f, thumbTop + 45f), 2.5f, 2.5f, paint);
            canvas.drawRoundRect(new android.graphics.RectF(thumbLeft + 10f, thumbTop + 52f, thumbLeft + thumbWidth - 22f, thumbTop + 57f), 2.5f, 2.5f, paint);
        }

        // Red "PDF" badge banner at the bottom of the page thumbnail
        paint.setColor(0xFFE53935);
        android.graphics.RectF badgeRect = new android.graphics.RectF(thumbLeft, thumbTop + thumbHeight - 26f, thumbLeft + thumbWidth, thumbTop + thumbHeight);
        canvas.drawRect(badgeRect, paint);

        android.graphics.Paint badgeTextPaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        badgeTextPaint.setColor(0xFFFFFFFF);
        badgeTextPaint.setTextSize(17f);
        badgeTextPaint.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD));
        badgeTextPaint.setTextAlign(android.graphics.Paint.Align.CENTER);
        canvas.drawText("PDF", thumbLeft + thumbWidth / 2f, thumbTop + thumbHeight - 7f, badgeTextPaint);
        canvas.restore();

        // Right side: Filename (bold white) + File size (muted gray)
        float textLeft = thumbLeft + thumbWidth + 22f;
        float maxTextWidth = width - textLeft - 20f;

        android.text.TextPaint titlePaint = new android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        titlePaint.setColor(0xFFF2F4F7);
        titlePaint.setTextSize(26f);
        titlePaint.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD));

        String cleanName = (pdfName != null && !pdfName.isEmpty()) ? pdfName : "Doküman.pdf";
        CharSequence ellipsizedName = android.text.TextUtils.ellipsize(cleanName, titlePaint, maxTextWidth, android.text.TextUtils.TruncateAt.MIDDLE);
        canvas.drawText(ellipsizedName.toString(), textLeft, topPad + 60f, titlePaint);

        android.text.TextPaint sizePaint = new android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        sizePaint.setColor(0xFF98A2B3);
        sizePaint.setTextSize(21f);
        String cleanSize = (pdfSize != null && !pdfSize.isEmpty()) ? pdfSize : "PDF Belgesi";
        canvas.drawText(cleanSize, textLeft, topPad + 92f, sizePaint);

        return bmp;
    }

    /**
     * Creates a small 96x96 thumbnail icon for accumulated notification rows
     * so media/PDFs/audio are displayed in small size alongside the message without taking up vertical space.
     */
    private android.graphics.Bitmap createSmallMediaThumbIcon(android.graphics.Bitmap rawBmp, String mediaType) {
        int size = 96;
        android.graphics.Bitmap out = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888);
        android.graphics.Canvas canvas = new android.graphics.Canvas(out);
        android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);

        android.graphics.RectF rect = new android.graphics.RectF(4f, 4f, size - 4f, size - 4f);
        android.graphics.Path path = new android.graphics.Path();
        path.addRoundRect(rect, 18f, 18f, android.graphics.Path.Direction.CW);
        canvas.save();
        canvas.clipPath(path);

        if ("pdf".equalsIgnoreCase(mediaType)) {
            paint.setColor(0xFFFFFFFF);
            canvas.drawRect(rect, paint);
            if (rawBmp != null) {
                android.graphics.Rect src = new android.graphics.Rect(0, 0, rawBmp.getWidth(), rawBmp.getHeight());
                android.graphics.RectF dst = new android.graphics.RectF(4f, 4f, size - 4f, size - 28f);
                canvas.drawBitmap(rawBmp, src, dst, paint);
            }
            paint.setColor(0xFFE53935);
            canvas.drawRect(new android.graphics.RectF(4f, size - 28f, size - 4f, size - 4f), paint);
            android.graphics.Paint tp = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            tp.setColor(0xFFFFFFFF);
            tp.setTextSize(18f);
            tp.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD));
            tp.setTextAlign(android.graphics.Paint.Align.CENTER);
            canvas.drawText("PDF", size / 2f, size - 10f, tp);
        } else if ("audio".equalsIgnoreCase(mediaType)) {
            if (rawBmp != null) {
                int bw = rawBmp.getWidth();
                int bh = rawBmp.getHeight();
                int crop = Math.min(bw, bh);
                int cx = (bw - crop) / 2;
                int cy = (bh - crop) / 2;
                canvas.drawBitmap(rawBmp, new android.graphics.Rect(cx, cy, cx + crop, cy + crop), rect, paint);
                paint.setColor(0x55000000);
                canvas.drawRect(rect, paint);
            } else {
                paint.setColor(0xFF1F2433);
                canvas.drawRect(rect, paint);
            }
            float mcx = size / 2f;
            float mcy = size / 2f;
            paint.setColor(0x99000000);
            canvas.drawCircle(mcx, mcy, 20f, paint);
            android.graphics.Path tri = new android.graphics.Path();
            tri.moveTo(mcx - 6f, mcy - 9f);
            tri.lineTo(mcx + 10f, mcy);
            tri.lineTo(mcx - 6f, mcy + 9f);
            tri.close();
            paint.setColor(0xFFFFFFFF);
            canvas.drawPath(tri, paint);
        } else if (rawBmp != null) {
            int bw = rawBmp.getWidth();
            int bh = rawBmp.getHeight();
            int crop = Math.min(bw, bh);
            int cx = (bw - crop) / 2;
            int cy = (bh - crop) / 2;
            android.graphics.Rect src = new android.graphics.Rect(cx, cy, cx + crop, cy + crop);
            canvas.drawBitmap(rawBmp, src, rect, paint);
        } else {
            paint.setColor(0xFF1F242F);
            canvas.drawRect(rect, paint);
        }
        canvas.restore();
        return out;
    }

    private static String getFileEmoji(String ext) {
        if (ext == null) return "📎";
        switch (ext.toLowerCase()) {
            case "doc":
            case "docx":
            case "odt":
            case "rtf":
                return "📝";
            case "ppt":
            case "pptx":
            case "ppsx":
            case "odp":
                return "📽️";
            case "xls":
            case "xlsx":
            case "xlsm":
            case "ods":
            case "csv":
                return "📊";
            case "zip":
            case "rar":
            case "7z":
            case "tar":
            case "gz":
                return "🗜️";
            case "js":
            case "jsx":
            case "ts":
            case "tsx":
            case "py":
            case "html":
            case "htm":
            case "css":
            case "json":
            case "xml":
                return "💻";
            default:
                return "📎";
        }
    }

    /**
     * Renders an extension-specific notification card bitmap for documents, archives, code files, and folders:
     * Word (.docx), PowerPoint (.pptx), Excel (.xlsx), Archives (.zip/.rar), Code, Text, and Folders.
     */
    private android.graphics.Bitmap createMinimalFileCardBitmap(
        String fileName,
        String fileExt,
        String fileSize,
        boolean isFolder,
        String folderFileCount
    ) {
        int width = 520;
        int cardHeight = 128;
        int topPad = 6;
        int bottomPad = 24;
        android.graphics.Bitmap bmp = android.graphics.Bitmap.createBitmap(
            width, cardHeight + topPad + bottomPad, android.graphics.Bitmap.Config.ARGB_8888
        );
        android.graphics.Canvas canvas = new android.graphics.Canvas(bmp);
        android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);

        // Dark card shell
        paint.setColor(0xFF14161D);
        android.graphics.RectF cardRect = new android.graphics.RectF(2f, topPad + 2f, width - 2f, topPad + cardHeight - 2f);
        canvas.drawRoundRect(cardRect, 22f, 22f, paint);

        android.graphics.Paint borderPaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        borderPaint.setStyle(android.graphics.Paint.Style.STROKE);
        borderPaint.setStrokeWidth(1.8f);
        borderPaint.setColor(0xFF282C38);
        canvas.drawRoundRect(cardRect, 22f, 22f, borderPaint);

        String cleanExt = fileExt != null ? fileExt.trim().toLowerCase() : "";
        int accentColor = 0xFF4F46E5;
        String badgeText = cleanExt.isEmpty() ? "DOSYA" : cleanExt.toUpperCase();
        String typeLabel = "Dosya";
        String glyphMode = "doc";

        if (isFolder || "folder".equals(cleanExt)) {
            accentColor = 0xFFD97706;
            badgeText = "KLASÖR";
            typeLabel = "Klasör Arşivi";
            glyphMode = "folder";
        } else if ("doc".equals(cleanExt) || "docx".equals(cleanExt) || "odt".equals(cleanExt) || "rtf".equals(cleanExt)) {
            accentColor = 0xFF2563EB;
            typeLabel = "Word Belgesi";
            glyphMode = "word";
        } else if ("ppt".equals(cleanExt) || "pptx".equals(cleanExt) || "ppsx".equals(cleanExt) || "odp".equals(cleanExt)) {
            accentColor = 0xFFEA580C;
            typeLabel = "PowerPoint Sunumu";
            glyphMode = "ppt";
        } else if ("xls".equals(cleanExt) || "xlsx".equals(cleanExt) || "xlsm".equals(cleanExt) || "ods".equals(cleanExt) || "csv".equals(cleanExt)) {
            accentColor = 0xFF16A34A;
            typeLabel = "Excel Tablosu";
            glyphMode = "sheet";
        } else if ("zip".equals(cleanExt) || "rar".equals(cleanExt) || "7z".equals(cleanExt) || "tar".equals(cleanExt) || "gz".equals(cleanExt)) {
            accentColor = 0xFFD97706;
            typeLabel = "Sıkıştırılmış Arşiv";
            glyphMode = "archive";
        } else if ("js".equals(cleanExt) || "jsx".equals(cleanExt) || "ts".equals(cleanExt) || "tsx".equals(cleanExt)
                || "py".equals(cleanExt) || "html".equals(cleanExt) || "htm".equals(cleanExt) || "css".equals(cleanExt)
                || "json".equals(cleanExt) || "xml".equals(cleanExt)) {
            accentColor = 0xFF0891B2;
            typeLabel = "Kaynak Kodu";
            glyphMode = "code";
        } else if ("txt".equals(cleanExt) || "md".equals(cleanExt)) {
            accentColor = 0xFF64748B;
            typeLabel = "Metin Belgesi";
            glyphMode = "doc";
        }

        if (badgeText.length() > 6) {
            badgeText = badgeText.substring(0, 6);
        }

        // Left colored extension tile (74x92)
        float tileLeft = 18f;
        float tileTop = topPad + 18f;
        float tileW = 74f;
        float tileH = 92f;
        android.graphics.RectF tileRect = new android.graphics.RectF(tileLeft, tileTop, tileLeft + tileW, tileTop + tileH);
        android.graphics.Path tileClip = new android.graphics.Path();
        tileClip.addRoundRect(tileRect, 14f, 14f, android.graphics.Path.Direction.CW);
        canvas.save();
        canvas.clipPath(tileClip);

        paint.setColor(0xFF1D202B);
        canvas.drawRect(tileRect, paint);

        // Minimal vector icon in upper part of tile
        float cx = tileLeft + tileW / 2f;
        float cy = tileTop + 33f;
        paint.setColor(0xFFE2E8F0);
        if ("folder".equals(glyphMode)) {
            paint.setColor(0xFFFBBF24);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 14f, tileTop + 16f, tileLeft + 36f, tileTop + 26f), 4f, 4f, paint);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 14f, tileTop + 22f, tileLeft + tileW - 14f, tileTop + 52f), 6f, 6f, paint);
        } else if ("sheet".equals(glyphMode)) {
            paint.setColor(0xFF86EFAC);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 16f, tileTop + 18f, tileLeft + 34f, tileTop + 29f), 3f, 3f, paint);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 40f, tileTop + 18f, tileLeft + 58f, tileTop + 29f), 3f, 3f, paint);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 16f, tileTop + 34f, tileLeft + 34f, tileTop + 45f), 3f, 3f, paint);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 40f, tileTop + 34f, tileLeft + 58f, tileTop + 45f), 3f, 3f, paint);
        } else if ("archive".equals(glyphMode)) {
            paint.setColor(0xFFFCD34D);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 17f, tileTop + 16f, tileLeft + tileW - 17f, tileTop + 50f), 6f, 6f, paint);
            paint.setColor(0xFF1D202B);
            canvas.drawRect(cx - 3f, tileTop + 18f, cx + 3f, tileTop + 25f, paint);
            canvas.drawRect(cx - 3f, tileTop + 29f, cx + 3f, tileTop + 36f, paint);
            canvas.drawRect(cx - 3f, tileTop + 40f, cx + 3f, tileTop + 47f, paint);
        } else if ("code".equals(glyphMode)) {
            android.graphics.Paint codePaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            codePaint.setColor(0xFF67E8F9);
            codePaint.setTextSize(26f);
            codePaint.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.MONOSPACE, android.graphics.Typeface.BOLD));
            codePaint.setTextAlign(android.graphics.Paint.Align.CENTER);
            canvas.drawText("</>", cx, cy + 8f, codePaint);
        } else if ("ppt".equals(glyphMode)) {
            paint.setColor(0xFFFDBA74);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 15f, tileTop + 18f, tileLeft + tileW - 15f, tileTop + 48f), 5f, 5f, paint);
            paint.setColor(0xFF1D202B);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 21f, tileTop + 25f, tileLeft + tileW - 21f, tileTop + 31f), 2f, 2f, paint);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 21f, tileTop + 36f, tileLeft + tileW - 28f, tileTop + 41f), 2f, 2f, paint);
        } else {
            paint.setColor(0xFF93C5FD);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 18f, tileTop + 18f, tileLeft + tileW - 18f, tileTop + 23f), 2.5f, 2.5f, paint);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 18f, tileTop + 28f, tileLeft + tileW - 18f, tileTop + 33f), 2.5f, 2.5f, paint);
            canvas.drawRoundRect(new android.graphics.RectF(tileLeft + 18f, tileTop + 38f, tileLeft + tileW - 26f, tileTop + 43f), 2.5f, 2.5f, paint);
        }

        // Colored extension footer strip
        paint.setColor(accentColor);
        canvas.drawRect(new android.graphics.RectF(tileLeft, tileTop + tileH - 27f, tileLeft + tileW, tileTop + tileH), paint);
        android.graphics.Paint badgePaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        badgePaint.setColor(0xFFFFFFFF);
        badgePaint.setTextSize(badgeText.length() >= 5 ? 14.5f : 16.5f);
        badgePaint.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD));
        badgePaint.setTextAlign(android.graphics.Paint.Align.CENTER);
        canvas.drawText(badgeText, cx, tileTop + tileH - 8f, badgePaint);
        canvas.restore();

        // Right text column
        float textLeft = tileLeft + tileW + 20f;
        float maxTextWidth = width - textLeft - 20f;

        String cleanName = (fileName != null && !fileName.trim().isEmpty()) ? fileName.trim() : (isFolder ? "Klasör" : "Dosya");
        android.text.TextPaint titlePaint = new android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        titlePaint.setColor(0xFFF2F4F7);
        titlePaint.setTextSize(25f);
        titlePaint.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD));
        CharSequence ellipsized = android.text.TextUtils.ellipsize(
            cleanName, titlePaint, maxTextWidth, android.text.TextUtils.TruncateAt.MIDDLE
        );
        canvas.drawText(ellipsized.toString(), textLeft, topPad + 56f, titlePaint);

        StringBuilder sub = new StringBuilder(typeLabel);
        if (isFolder && folderFileCount != null && !folderFileCount.isEmpty()) {
            sub.append(" • ").append(folderFileCount).append(" dosya");
        }
        if (fileSize != null && !fileSize.isEmpty()) {
            sub.append(" • ").append(fileSize);
        }
        android.text.TextPaint subPaint = new android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        subPaint.setColor(0xFF98A2B3);
        subPaint.setTextSize(20f);
        canvas.drawText(sub.toString(), textLeft, topPad + 90f, subPaint);

        return bmp;
    }

    /**
     * Scales a post media image to a clean, compact rounded preview bitmap with transparent
     * bottom spacing so Android notifications never sit flush against the card border.
     */
    private static android.graphics.Bitmap createCompactMediaPreviewBitmap(android.graphics.Bitmap rawBmp) {
        return createCompactMediaPreviewBitmap(rawBmp, false);
    }

    private static android.graphics.Bitmap createCompactMediaPreviewBitmap(android.graphics.Bitmap rawBmp, boolean isVideo) {
        if (rawBmp == null) return null;
        int maxW = 1080;
        int maxH = 640;
        int w = rawBmp.getWidth();
        int h = rawBmp.getHeight();
        if (w <= 0 || h <= 0) return rawBmp;

        float scale = Math.min((float) maxW / w, (float) maxH / h);
        int targetW = Math.max(240, Math.round(w * scale));
        int targetH = Math.max(140, Math.round(h * scale));
        int topPad = 8;
        int bottomPad = 16;

        android.graphics.Bitmap out = android.graphics.Bitmap.createBitmap(
            targetW, targetH + topPad + bottomPad, android.graphics.Bitmap.Config.ARGB_8888
        );
        android.graphics.Canvas canvas = new android.graphics.Canvas(out);
        android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG | android.graphics.Paint.FILTER_BITMAP_FLAG);
        android.graphics.RectF rect = new android.graphics.RectF(0f, topPad, targetW, topPad + targetH);
        android.graphics.Path path = new android.graphics.Path();
        path.addRoundRect(rect, 22f, 22f, android.graphics.Path.Direction.CW);
        canvas.save();
        canvas.clipPath(path);
        canvas.drawBitmap(rawBmp, new android.graphics.Rect(0, 0, w, h), rect, paint);

        if (isVideo) {
            float vcx = targetW / 2f;
            float vcy = topPad + targetH / 2f;
            paint.setColor(0xAA000000);
            canvas.drawCircle(vcx, vcy, 46f, paint);
            android.graphics.Path playTri = new android.graphics.Path();
            playTri.moveTo(vcx - 12f, vcy - 18f);
            playTri.lineTo(vcx + 20f, vcy);
            playTri.lineTo(vcx - 12f, vcy + 18f);
            playTri.close();
            paint.setColor(0xFFFFFFFF);
            canvas.drawPath(playTri, paint);
        }
        canvas.restore();
        return out;
    }

    /**
     * Composes a spacious 1080px-wide BigPicture notification canvas showing author label,
     * wrapped post description (if present), and the full media/document/audio card cleanly.
     */
    private static android.graphics.Bitmap createRichPostNotificationBitmap(
        String authorLabel,
        String postText,
        android.graphics.Bitmap contentBmp
    ) {
        if (contentBmp == null) return null;
        final int canvasW = 1080;
        final int padX = 28;
        final int padTop = 24;
        final int padBottom = 28;
        final int innerW = canvasW - (padX * 2);

        String cleanAuthor = (authorLabel != null && !authorLabel.trim().isEmpty()) ? authorLabel.trim() : "Oxypace";
        String cleanText = (postText != null) ? postText.trim() : "";

        android.text.TextPaint authorPaint = new android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        authorPaint.setColor(0xFF94A3B8);
        authorPaint.setTextSize(26f);
        authorPaint.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD));

        android.text.TextPaint bodyPaint = new android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        bodyPaint.setColor(0xFFF8FAFC);
        bodyPaint.setTextSize(30f);

        float textBlockH = 0f;
        android.text.StaticLayout bodyLayout = null;
        if (!cleanText.isEmpty()) {
            android.text.StaticLayout fullLayout;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                fullLayout = android.text.StaticLayout.Builder
                    .obtain(cleanText, 0, cleanText.length(), bodyPaint, innerW)
                    .setMaxLines(6)
                    .setEllipsize(android.text.TextUtils.TruncateAt.END)
                    .setLineSpacing(6f, 1.0f)
                    .build();
            } else {
                fullLayout = new android.text.StaticLayout(
                    cleanText, bodyPaint, innerW, android.text.Layout.Alignment.ALIGN_NORMAL, 1.15f, 4f, false
                );
            }
            bodyLayout = fullLayout;
            textBlockH = 38f + bodyLayout.getHeight() + 18f;
        }

        int srcW = Math.max(1, contentBmp.getWidth());
        int srcH = Math.max(1, contentBmp.getHeight());
        float scale = Math.min((float) innerW / srcW, 640f / srcH);
        // Scale crisp cards smoothly up to full inner width without distorting tiny icons
        int drawW = Math.max(200, Math.round(srcW * scale));
        int drawH = Math.max(100, Math.round(srcH * scale));
        int drawLeft = Math.round((canvasW - drawW) / 2f);

        int totalH = Math.round(padTop + textBlockH + drawH + padBottom);
        android.graphics.Bitmap out = android.graphics.Bitmap.createBitmap(
            canvasW, totalH, android.graphics.Bitmap.Config.ARGB_8888
        );
        android.graphics.Canvas canvas = new android.graphics.Canvas(out);
        android.graphics.Paint bgPaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        bgPaint.setColor(0xFF12151C);
        android.graphics.RectF bgRect = new android.graphics.RectF(4f, 4f, canvasW - 4f, totalH - 4f);
        canvas.drawRoundRect(bgRect, 24f, 24f, bgPaint);

        android.graphics.Paint borderPaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        borderPaint.setStyle(android.graphics.Paint.Style.STROKE);
        borderPaint.setStrokeWidth(2f);
        borderPaint.setColor(0x22FFFFFF);
        canvas.drawRoundRect(bgRect, 24f, 24f, borderPaint);

        float cursorY = padTop;
        if (bodyLayout != null) {
            CharSequence ellipAuthor = android.text.TextUtils.ellipsize(
                cleanAuthor, authorPaint, innerW, android.text.TextUtils.TruncateAt.END
            );
            canvas.drawText(ellipAuthor.toString(), padX, cursorY + 26f, authorPaint);
            cursorY += 38f;
            canvas.save();
            canvas.translate(padX, cursorY);
            bodyLayout.draw(canvas);
            canvas.restore();
            cursorY += bodyLayout.getHeight() + 18f;
        }

        android.graphics.Paint imgPaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG | android.graphics.Paint.FILTER_BITMAP_FLAG);
        android.graphics.RectF dstRect = new android.graphics.RectF(drawLeft, cursorY, drawLeft + drawW, cursorY + drawH);
        android.graphics.Path imgClip = new android.graphics.Path();
        imgClip.addRoundRect(dstRect, 18f, 18f, android.graphics.Path.Direction.CW);
        canvas.save();
        canvas.clipPath(imgClip);
        canvas.drawBitmap(contentBmp, new android.graphics.Rect(0, 0, srcW, srcH), dstRect, imgPaint);
        canvas.restore();

        return out;
    }

    private android.net.Uri saveBitmapToContentUri(android.graphics.Bitmap bmp, String fileKey) {
        if (bmp == null) return null;
        try {
            File cacheDir = getCacheDir();
            String safeName = fileKey.replaceAll("[^a-zA-Z0-9_-]", "_");
            File imgFile = new File(cacheDir, "notif_" + safeName + ".png");
            FileOutputStream fos = new FileOutputStream(imgFile);
            bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 92, fos);
            fos.flush();
            fos.close();
            return FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", imgFile);
        } catch (Exception e) {
            android.util.Log.w("OxypaceMessaging", "saveBitmapToContentUri failed: " + e.getMessage());
            return null;
        }
    }
    private void showIncomingCallNotification(java.util.Map<String, String> data) {
        String senderName  = getOrDefault(data, "senderName",  "Birisi");
        String senderAvatar = getOrDefault(data, "senderAvatar", "");
        String channelName = getOrDefault(data, "channelName", "Görüntülü Sohbet");
        String route       = getOrDefault(data, "route",       "");
        String portalId    = getOrDefault(data, "portalId",    "");
        String channelId   = getOrDefault(data, "channelId",   "");
        String notificationId = getOrDefault(data, "notificationId", "");

        if ((route == null || route.isEmpty()) && !portalId.isEmpty() && !channelId.isEmpty()) {
            route = "/portal/" + portalId + "?channel=" + channelId + "&joinVoice=true";
        }

        wakeScreen();
        createNotificationChannel();

        // JOIN intent — opens MainActivity and navigates to the voice channel (MUTABLE required on Android 12+)
        Intent joinIntent = new Intent(this, MainActivity.class);
        joinIntent.setAction("JOIN_VOICE_CALL");
        joinIntent.putExtra("route", route);
        joinIntent.putExtra("portalId", portalId);
        joinIntent.putExtra("channelId", channelId);
        joinIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent joinPI = PendingIntent.getActivity(
            this, 12, joinIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
        );

        // Full-screen intent (displayed over lock screen)
        Intent fullScreenIntent = new Intent(this, MainActivity.class);
        fullScreenIntent.setAction("JOIN_VOICE_CALL");
        fullScreenIntent.putExtra("route", route);
        fullScreenIntent.putExtra("portalId", portalId);
        fullScreenIntent.putExtra("channelId", channelId);
        fullScreenIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent fullScreenPI = PendingIntent.getActivity(
            this, 22, fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
        );

        android.net.Uri ringtoneUri = android.media.RingtoneManager.getDefaultUri(
            android.media.RingtoneManager.TYPE_RINGTONE
        );

        int smallIcon = getSafeSmallIcon();

        // WhatsApp-style avatar: sender circular avatar with mini app logo badge
        android.graphics.Bitmap avatarBitmap = null;
        if (senderAvatar != null && !senderAvatar.trim().isEmpty()) {
            avatarBitmap = fetchCircularAvatarWithBadge(senderAvatar.trim());
        }
        if (avatarBitmap == null) {
            avatarBitmap = createInitialAvatarWithBadge(senderName);
        }

        // "Katıl" (Join) + "Reddet" (Decline -> triggers 10-minute invite block on server)
        NotificationCompat.Action joinAction = new NotificationCompat.Action.Builder(
            smallIcon,
            "Katıl",
            joinPI
        ).build();

        Intent declineIntent = new Intent(this, CallActionReceiver.class);
        declineIntent.setAction(CallActionReceiver.ACTION_DECLINE_INVITE);
        declineIntent.putExtra("notificationId", notificationId);
        declineIntent.putExtra("portalId", portalId);
        declineIntent.putExtra("channelId", channelId);
        PendingIntent declinePI = PendingIntent.getBroadcast(
            this, 13, declineIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Action declineAction = new NotificationCompat.Action.Builder(
            smallIcon,
            "Reddet",
            declinePI
        ).build();

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, VOICE_INVITE_CHANNEL_ID)
            .setSmallIcon(smallIcon)
            .setContentTitle("📞 Görüntülü Sohbet Daveti")
            .setContentText(senderName + " seni " + channelName + " odasına davet ediyor!")
            .setSubText("Oxypace")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setOngoing(false)   // Swipeable — user can dismiss without joining
            .setSound(ringtoneUri)
            .setVibrate(new long[]{0, 1000, 500, 1000})
            .setTimeoutAfter(60_000L)  // Auto-dismiss after 60 seconds
            .setFullScreenIntent(fullScreenPI, true)
            .setContentIntent(joinPI)  // Tapping the notification body also joins
            .setDefaults(NotificationCompat.DEFAULT_LIGHTS)
            .addAction(joinAction)
            .addAction(declineAction);

        if (avatarBitmap != null) {
            builder.setLargeIcon(avatarBitmap);
        }

        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(VOICE_INVITE_NOTIF_ID, builder.build());
        }
    }


    /**
     * Acquires a brief WakeLock to turn on the screen when an incoming call arrives.
     */
    private void wakeScreen() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                @SuppressWarnings("deprecation")
                PowerManager.WakeLock wl = pm.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK
                        | PowerManager.ACQUIRE_CAUSES_WAKEUP
                        | PowerManager.ON_AFTER_RELEASE,
                    "oxypace:incoming_call_wake"
                );
                wl.acquire(10_000L);
            }
        } catch (Exception e) {
            android.util.Log.w("OxypaceMessaging", "WakeLock acquisition failed: " + e.getMessage());
        }
    }

    private void createNotificationChannel() {
        ensureAllNotificationChannels(this);
    }


    /**
     * Downloads an image from a remote HTTP URL, saves it to the app cache directory,
     * and returns a FileProvider content:// URI suitable for MessagingStyle.Message.setData().
     * Returns null if the download fails or the URL is empty.
     */
    private static android.net.Uri downloadImageToContentUri(Context context, String imageUrl, String senderId) {
        if (context == null || imageUrl == null || imageUrl.trim().isEmpty()) return null;
        try {
            java.net.URL url = new java.net.URL(imageUrl.trim());
            java.net.HttpURLConnection conn = (java.net.HttpURLConnection) url.openConnection();
            conn.setDoInput(true);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14; Mobile) OxypaceApp");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.connect();
            if (conn.getResponseCode() != java.net.HttpURLConnection.HTTP_OK) return null;

            java.io.InputStream is = conn.getInputStream();
            android.graphics.Bitmap bmp = android.graphics.BitmapFactory.decodeStream(is);
            is.close();
            conn.disconnect();
            if (bmp == null) return null;

            android.graphics.Bitmap compactBmp = createCompactMediaPreviewBitmap(bmp);
            if (compactBmp == null) compactBmp = bmp;

            // Save bitmap to cache directory with a stable name per sender
            File cacheDir = context.getCacheDir();
            File imgFile = new File(cacheDir, "notif_img_" + senderId.replaceAll("[^a-zA-Z0-9_-]", "_") + ".png");
            FileOutputStream fos = new FileOutputStream(imgFile);
            compactBmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 92, fos);
            fos.flush();
            fos.close();

            // Return a FileProvider content URI that the notification system can read
            return FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", imgFile);
        } catch (Exception e) {
            android.util.Log.w("OxypaceMessaging", "downloadImageToContentUri failed: " + e.getMessage());
            return null;
        }
    }

    private static String getOrDefault(java.util.Map<String, String> map, String key, String def) {
        String val = map.get(key);
        return (val != null && !val.isEmpty()) ? val : def;
    }

    private int getSafeSmallIcon() {
        return getSafeSmallIcon(this);
    }

    private static int getSafeSmallIcon(Context context) {
        try {
            int iconRes = context.getResources().getIdentifier("ic_notification", "drawable", context.getPackageName());
            if (iconRes != 0) return iconRes;
        } catch (Exception ignored) {}
        try {
            int statRes = context.getResources().getIdentifier("ic_stat_name", "drawable", context.getPackageName());
            if (statRes != 0) return statRes;
        } catch (Exception ignored) {}
        return android.R.drawable.ic_dialog_info;
    }

    @Override
    public void onNewToken(String token) {
        super.onNewToken(token);
        if (token == null || token.trim().isEmpty()) return;

        android.util.Log.d("OxypaceMessaging", "Firebase onNewToken received: " + token);

        // 1. Forward to Capacitor plugin if active
        try {
            com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin.onNewToken(token);
        } catch (Throwable ignored) {}

        // 2. Persist locally in SharedPreferences
        try {
            android.content.SharedPreferences prefs = getSharedPreferences("OxypaceAuthPrefs", Context.MODE_PRIVATE);
            prefs.edit().putString("fcm_token", token).apply();

            // 3. If user is logged in (JWT token available in SharedPreferences), sync immediately to backend
            String jwtToken = prefs.getString("jwt_token", null);
            String serverUrl = prefs.getString("server_url", "https://api.oxypace.com.tr");
            final String apiBase = (serverUrl != null && serverUrl.contains("oxypace.com.tr") && !serverUrl.contains("api.oxypace.com.tr"))
                ? "https://api.oxypace.com.tr"
                : (serverUrl != null ? serverUrl.replaceAll("/+$", "") : "https://api.oxypace.com.tr");
            if (jwtToken != null && !jwtToken.isEmpty()) {
                new Thread(() -> {
                    try {
                        String apiUrl = apiBase + "/api/users/fcm-token";
                        java.net.URL url = new java.net.URL(apiUrl);
                        java.net.HttpURLConnection conn = (java.net.HttpURLConnection) url.openConnection();
                        conn.setRequestMethod("POST");
                        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                        conn.setRequestProperty("Authorization", "Bearer " + jwtToken);
                        conn.setDoOutput(true);
                        conn.setConnectTimeout(10000);
                        conn.setReadTimeout(10000);

                        String jsonBody = "{\"token\":\"" + token + "\"}";
                        try (java.io.OutputStream os = conn.getOutputStream()) {
                            os.write(jsonBody.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                        }

                        int code = conn.getResponseCode();
                        android.util.Log.d("OxypaceMessaging", "Background FCM token sync HTTP response: " + code);
                        conn.disconnect();
                    } catch (Exception e) {
                        android.util.Log.w("OxypaceMessaging", "Background FCM token sync failed: " + e.getMessage());
                    }
                }).start();
            }
        } catch (Exception e) {
            android.util.Log.w("OxypaceMessaging", "Failed to save onNewToken: " + e.getMessage());
        }
    }
}
