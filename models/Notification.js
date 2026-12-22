import mongoose from 'mongoose';
import { isPushEnabledForUser, collectUserFcmTokens } from '../utils/notificationPreferences.js';

const notificationSchema = new mongoose.Schema(
    {
        recipient: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        sender: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
        },
        type: {
            type: String,
            enum: [
                'like',
                'comment',
                'reply',
                'follow',
                'follow_request',
                'friend_request',
                'security',
                'security_silent',
                'system',
                'portal_invite',
                'portal_join_request',
                'message',
                'friend_connected',
                'portal_post',
                'quote',
                'voice_invite',
                'account_update',
                'app_update',
                'admin_broadcast',
            ],
            required: true,
        },
        post: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Post',
        },
        comment: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Comment',
        },
        portal: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Portal',
        },
        channel: {
            type: String, // 'general' or Channel ObjectId
        },
        read: {
            type: Boolean,
            default: false,
        },
        content: {
            type: String,
        },
        link: {
            type: String, // Optional direct link
        },
        imageUrl: {
            type: String,
        },
        skipPush: {
            type: Boolean,
            default: false,
        },
        inviteStatus: {
            type: String,
            enum: ['pending', 'accepted', 'declined'],
            default: 'pending',
        },
    },
    {
        timestamps: true,
    }
);

notificationSchema.pre('save', function (next) {
    this.wasNew = this.isNew;
    next();
});

notificationSchema.post('save', async function (doc) {
    // Only send push notification on initial creation
    if (!doc.wasNew) return;
    // Skip if marked skipPush or already read (e.g. actively viewing chat)
    if (doc.skipPush || doc.read) return;

    try {
        const User = mongoose.model('User');
        const recipient = await User.findById(doc.recipient).select('fcmTokens fcmToken settings username profile.displayName');
        
        const tokens = collectUserFcmTokens(recipient);

        // Skip if user doesn't exist, has no tokens, disabled this notification category, or if it's a silent security event
        if (!recipient || tokens.length === 0) return;
        if (!isPushEnabledForUser(recipient, doc.type)) return;

        let senderName = 'Oxypace';
        let senderAvatar = '';
        let senderUsername = '';
        if (doc.sender) {
             const sender = await User.findById(doc.sender).select('username profile.displayName profile.avatar profile.lowResAvatar');
             if (sender) {
                 senderName = sender.profile?.displayName || sender.username || 'Oxypace';
                 senderUsername = sender.username || senderName;
                 senderAvatar = sender.profile?.avatar || sender.profile?.lowResAvatar || '';
             }
        }

        let title = 'Oxypace';
        let body = 'Oxypace\'ten yeni bir bildiriminiz var.';
        let targetRoute = doc.link || '/';

        // Map notification types to localized push messages
        switch(doc.type) {
            case 'like':
                title = 'Yeni Beğeni';
                body = `${senderName} gönderini beğendi.`;
                break;
            case 'comment':
                title = 'Yeni Yorum';
                body = `${senderName} gönderine yorum yaptı.`;
                break;
            case 'reply':
                title = 'Yeni Yanıt';
                body = `${senderName} yorumuna yanıt verdi.`;
                break;
            case 'follow':
                title = 'Yeni Takipçi';
                body = `${senderName} seni takip etmeye başladı.`;
                break;
            case 'follow_request':
            case 'friend_request':
                title = 'Arkadaşlık İsteği';
                body = `${senderName} seninle tanışmak istiyor.`;
                break;
            case 'friend_connected':
                title = 'Yeni Arkadaş';
                body = `${senderName} ile artık arkadaşsınız!`;
                break;
            case 'portal_post':
                body = doc.content || `Portalında yeni bir paylaşım var.`;
                break;
            case 'message': 
                title = 'Oxypace';
                body = doc.content || 'Sana bir mesaj gönderdi.';
                targetRoute = `/inbox/${doc.sender}`;
                break;
            case 'portal_invite':
                title = 'Portal Daveti';
                body = doc.content || `${senderName} seni bir portala davet etti.`;
                break;
            case 'portal_join_request':
                title = 'Portal Üyelik İsteği';
                body = doc.content || `${senderName} portalına üyelik isteği gönderdi.`;
                break;
            case 'quote':
                title = 'Gönderin Alıntılandı';
                body = `${senderName} gönderini alıntıladı.`;
                break;
            case 'security':
                title = 'Hesap Güvenliği';
                body = doc.content || `Hesabınıza farklı bir cihaz/IP üzerinden giriş yapıldı.`;
                break;
            case 'security_silent':
                body = doc.content || `Hesabınıza giriş yapıldı.`;
                break;
            case 'account_update':
                title = 'Hesap Bildirimi';
                body = doc.content || 'Hesabınızda yeni bir güncelleme var.';
                break;
            case 'app_update':
                title = 'Oxypace Güncellemesi';
                body = doc.content || 'Yeni bir Oxypace güncellemesi mevcut.';
                break;
            case 'admin_broadcast':
            case 'system':
                title = 'Oxypace';
                body = doc.content || 'Oxypace\'ten yeni bir bildiriminiz var.';
                break;
            case 'voice_invite':
                title = '📞 Görüntülü Sohbet Daveti';
                body = `${senderName} seni görüntülü sohbet odasına davet ediyor!`;
                break;
        }

        // Dynamically import push service to prevent circular dependencies
        const { sendPushNotification } = await import('../services/pushService.js');
        
        const recipientIdStr = doc.recipient ? doc.recipient.toString() : '';

        // Format DM sender once as "Display Name (@username)" and omit separate senderUsername
        // so installed v2.6.0 Android MessagingStyle shortcuts match senderPerson cleanly
        // without rendering a duplicate top header line.
        const formattedMessageSender =
            senderUsername && senderName && senderUsername.toLowerCase() !== senderName.toLowerCase()
                ? `${senderName} (@${senderUsername})`
                : (senderName || (senderUsername ? `@${senderUsername}` : 'Oxypace'));

        await sendPushNotification(tokens, {
            title,
            body,
            image: doc.imageUrl,
            data: {
                targetUserId: recipientIdStr,
                recipientUserId: recipientIdStr,
                url: targetRoute,
                route: targetRoute,
                type: doc.type || 'notification',
                portalId: doc.portal ? doc.portal.toString() : '',
                channelId: doc.channel ? doc.channel.toString() : '',
                senderId: doc.sender ? doc.sender.toString() : '',
                senderName: doc.type === 'message' ? formattedMessageSender : senderName,
                senderUsername: doc.type === 'message' ? '' : senderUsername,
                senderAvatar: senderAvatar,
                notificationId: doc._id.toString()
            }
        });
    } catch (error) {
        console.error('Push Notification Trigger Error:', error);
    }
});

// Indexes for performance
notificationSchema.index({ recipient: 1, createdAt: -1 });
notificationSchema.index({ recipient: 1, read: 1, createdAt: -1 });
notificationSchema.index({ sender: 1, recipient: 1, type: 1 });
notificationSchema.index({ portal: 1, channel: 1 });

export default mongoose.model('Notification', notificationSchema);
