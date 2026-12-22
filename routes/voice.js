import express from 'express';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import { protect } from '../middleware/auth.js';
import Portal from '../models/Portal.js';
import User from '../models/User.js';
import { getVoiceRoomData, getVoiceRoomParticipantsFromRedis } from '../sockets/voiceHandler.js';
import Notification from '../models/Notification.js';
import { sendPushNotification } from '../utils/firebase.js';
import { isInAppNotificationEnabledForUser } from '../utils/notificationPreferences.js';
import {
    setUserInviteDeclined,
    getUserInviteDeclineUntil,
    setRoomUserInviteCooldown,
} from '../utils/voiceInviteManager.js';

const router = express.Router();

// Helper: Get LiveKit config lazily at runtime
const getLiveKitConfig = () => {
    let LIVEKIT_API_KEY = (process.env.LIVEKIT_API_KEY || 'devkey').trim();
    let LIVEKIT_API_SECRET = (process.env.LIVEKIT_API_SECRET || 'secret').trim();
    let LIVEKIT_URL = (process.env.LIVEKIT_URL || 'ws://localhost:7880').trim();

    // Ensure protocol for RoomServiceClient
    let LIVEKIT_HTTP_URL = LIVEKIT_URL;
    if (LIVEKIT_HTTP_URL.startsWith('wss://')) {
        LIVEKIT_HTTP_URL = LIVEKIT_HTTP_URL.replace('wss://', 'https://');
    } else if (LIVEKIT_HTTP_URL.startsWith('ws://')) {
        LIVEKIT_HTTP_URL = LIVEKIT_HTTP_URL.replace('ws://', 'http://');
    } else if (!LIVEKIT_HTTP_URL.startsWith('http')) {
        LIVEKIT_HTTP_URL = `https://${LIVEKIT_HTTP_URL}`; // Default to https for cloud
    }

    return { LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL, LIVEKIT_HTTP_URL };
};

// Helper: Generate a unique room name from portal+channel IDs
const getRoomName = (portalId, channelId) => `portal_${portalId}_channel_${channelId}`;

// Helper: Determine user role in a portal
const getUserRole = (portal, userId) => {
    const uid = userId.toString();
    if (portal.owner.toString() === uid) return 'owner';
    if (portal.admins?.some((a) => a.toString() === uid)) return 'admin';
    if (portal.members?.some((m) => m.toString() === uid)) return 'member';
    return 'guest';
};

/**
 * POST /api/voice/token
 * Generate a LiveKit access token for the user to join a voice/conference channel
 * Body: { portalId, channelId }
 */
router.post('/token', protect, async (req, res) => {
    try {
        const { portalId, channelId } = req.body;
        if (!portalId || !channelId) {
            return res.status(400).json({ message: 'portalId and channelId are required' });
        }

        // Fetch portal and validate membership
        const portal = await Portal.findById(portalId);
        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const userRole = getUserRole(portal, req.user._id);
        if (userRole === 'guest') {
            return res.status(403).json({ message: 'You must be a member to join voice channels' });
        }

        // Find the channel
        const channel = portal.channels.id(channelId);
        if (!channel) {
            return res.status(404).json({ message: 'Channel not found' });
        }

        if (channel.type !== 'voice' && channel.type !== 'conference') {
            return res.status(400).json({ message: 'This is not a voice or conference channel' });
        }

        const roomName = getRoomName(portalId, channelId);
        const isStageMode = channel.type === 'conference' || channel.roomMode === 'stage';
        const isAdmin = userRole === 'owner' || userRole === 'admin';

        const { LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL } = getLiveKitConfig();

        // Create access token with appropriate permissions
        const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
            identity: req.user._id.toString(),
            name: req.user.profile?.displayName || req.user.username,
            metadata: JSON.stringify({
                username: req.user.username,
                avatar: req.user.profile?.avatar || '',
                role: userRole,
            }),
        });

        // Set permissions based on room mode and user role
        if (isStageMode && !isAdmin) {
            // Stage mode: listeners can only subscribe, not publish
            at.addGrant({
                room: roomName,
                roomJoin: true,
                canPublish: false,
                canSubscribe: true,
                canPublishData: true, // Allow data messages (raise hand, etc.)
            });
        } else {
            // Free mode or admin in stage mode: full publish rights
            at.addGrant({
                room: roomName,
                roomJoin: true,
                canPublish: true,
                canSubscribe: true,
                canPublishData: true,
            });
        }

        const token = await at.toJwt();

        const roomData = getVoiceRoomData(roomName);

        res.json({
            token,
            serverUrl: LIVEKIT_URL,
            roomName,
            portalId: portal._id.toString(),
            roomMode: isStageMode ? 'stage' : 'free',
            userRole,
            channelName: channel.name,
            startedAt: roomData ? roomData.startedAt : null,
            serverNow: Date.now(),
            consensusRule: portal.liveRoomSettings?.watchPartyConsensusRule || 'all'
        });
    } catch (error) {
        console.error('Voice token generation error:', error);
        res.status(500).json({ message: 'Failed to generate voice token' });
    }
});

/**
 * GET /api/voice/rooms/:portalId/:channelId/participants
 * List participants in a voice room
 */
router.get('/rooms/:portalId/:channelId/participants', protect, async (req, res) => {
    try {
        const { portalId, channelId } = req.params;
        const roomName = getRoomName(portalId, channelId);

        const { LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_HTTP_URL } = getLiveKitConfig();

        const roomService = new RoomServiceClient(LIVEKIT_HTTP_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);

        let participantsList = [];

        try {
            const participants = await roomService.listParticipants(roomName);
            if (Array.isArray(participants)) {
                participantsList = participants.map((p) => {
                    let parsedMeta = {};
                    if (p.metadata) {
                        try {
                            parsedMeta = JSON.parse(p.metadata);
                        } catch (e) {
                            parsedMeta = { raw: p.metadata };
                        }
                    }

                    return {
                        identity: p.identity,
                        name: p.name,
                        metadata: parsedMeta,
                        isSpeaking: p.isSpeaking,
                        joinedAt: p.joinedAt,
                        tracks: p.tracks?.map((t) => ({
                            source: t.source,
                            type: t.type,
                            muted: t.muted,
                        })),
                    };
                });
            }
        } catch (err) {
            console.warn('[Livekit listParticipants fallback to socket]:', err.message);
        }

        // Merge with Redis-synchronized voice room participants
        try {
            const redisParticipants = await getVoiceRoomParticipantsFromRedis(roomName);
            if (Array.isArray(redisParticipants) && redisParticipants.length > 0) {
                const existingIds = new Set(participantsList.map(p => String(p.identity)));
                for (const rp of redisParticipants) {
                    const rpId = String(rp.userId || rp.identity);
                    if (!existingIds.has(rpId)) {
                        participantsList.push({
                            identity: rpId,
                            name: rp.username || 'User',
                            metadata: { avatar: rp.avatar || '' },
                            isSpeaking: false,
                            joinedAt: rp.joinedAt || Date.now()
                        });
                        existingIds.add(rpId);
                    }
                }
            }
        } catch (redisErr) {
            console.error('Error merging Redis voice room participants:', redisErr);
        }

        res.json({ participants: participantsList, roomName });
    } catch (error) {
        console.error('List participants outer error:', error);
        res.json({ participants: [], roomName: 'unknown' });
    }
});

/**
 * POST /api/voice/rooms/:portalId/:channelId/permissions
 * Update a participant's permissions (grant/revoke speak in stage mode)
 * Body: { targetUserId, canPublish }
 */
router.post('/rooms/:portalId/:channelId/permissions', protect, async (req, res) => {
    try {
        const { portalId, channelId } = req.params;
        const { targetUserId, canPublish } = req.body;

        // Verify requester is admin/owner
        const portal = await Portal.findById(portalId);
        if (!portal) return res.status(404).json({ message: 'Portal not found' });

        const requesterRole = getUserRole(portal, req.user._id);
        if (requesterRole !== 'owner' && requesterRole !== 'admin') {
            return res.status(403).json({ message: 'Only admins can change permissions' });
        }

        const roomName = getRoomName(portalId, channelId);
        const { LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_HTTP_URL } = getLiveKitConfig();
        try {
            const roomService = new RoomServiceClient(LIVEKIT_HTTP_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);
            await roomService.updateParticipant(roomName, targetUserId, undefined, {
                canPublish: canPublish,
                canSubscribe: true,
                canPublishData: true,
            });
        } catch (lkErr) {
            console.warn('[Livekit updateParticipant fallback to socket]:', lkErr.message);
        }

        // Notify via Socket.IO
        const io = req.app.get('io');
        if (io) {
            io.to(`voice:${roomName}`).emit('voice:permissions-updated', {
                userId: targetUserId,
                canPublish,
            });
        }

        res.json({ message: 'Permissions updated', targetUserId, canPublish });
    } catch (error) {
        console.error('Update permissions error:', error);
        res.status(500).json({ message: 'Failed to update permissions' });
    }
});

/**
 * POST /api/voice/rooms/:portalId/:channelId/raise-hand
 * Raise or lower hand in a stage room
 * Body: { raised } (boolean)
 */
router.post('/rooms/:portalId/:channelId/raise-hand', protect, async (req, res) => {
    try {
        const { portalId, channelId } = req.params;
        const { raised } = req.body;

        const portal = await Portal.findById(portalId);
        if (!portal) return res.status(404).json({ message: 'Portal not found' });

        const roomName = getRoomName(portalId, channelId);

        // Notify admins via Socket.IO
        const io = req.app.get('io');
        if (io) {
            io.to(`voice:${roomName}`).emit('voice:raise-hand', {
                userId: req.user._id.toString(),
                username: req.user.username,
                displayName: req.user.profile?.displayName || req.user.username,
                avatar: req.user.profile?.avatar || '',
                raised: raised !== false,
            });
        }

        res.json({ message: raised !== false ? 'Hand raised' : 'Hand lowered' });
    } catch (error) {
        console.error('Raise hand error:', error);
        res.status(500).json({ message: 'Failed to raise hand' });
    }
});

/**
 * POST /api/voice/invite
 * Send a video/voice call invitation notification
 * Body: { portalId, channelId, targetUserIds } (targetUserIds is an array of user IDs)
 */
router.post('/invite', protect, async (req, res) => {
    try {
        const { portalId, channelId, targetUserIds } = req.body;
        if (!portalId || !channelId || !targetUserIds || !Array.isArray(targetUserIds)) {
            return res.status(400).json({ message: 'portalId, channelId, and targetUserIds array are required' });
        }

        const portal = await Portal.findById(portalId);
        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const userRole = getUserRole(portal, req.user._id);
        if (userRole === 'guest') {
            return res.status(403).json({ message: 'You must be a member to send voice invites' });
        }

        const channel = portal.channels.id(channelId);
        if (!channel) {
            return res.status(404).json({ message: 'Channel not found' });
        }

        const notifications = [];
        const blockedUsers = [];
        const io = req.app.get('io');

        const targetUsers = await User.find({ _id: { $in: targetUserIds } }).select('_id settings').lean();
        const targetUserMap = new Map(targetUsers.map((u) => [String(u._id), u]));

        for (const targetId of targetUserIds) {
            if (targetId.toString() === req.user._id.toString()) continue;

            // Enforce 10-minute global block if the target user explicitly declined a live room invite
            const declineStatus = await getUserInviteDeclineUntil(targetId);
            if (declineStatus.blocked) {
                blockedUsers.push({
                    userId: String(targetId),
                    reason: 'declined',
                    remainingSeconds: declineStatus.remainingSeconds,
                    expiresAt: declineStatus.expiresAt,
                });
                continue;
            }

            const targetUserDoc = targetUserMap.get(String(targetId));
            if (targetUserDoc && !isInAppNotificationEnabledForUser(targetUserDoc, 'voice_invite')) {
                continue;
            }

            const notification = await Notification.create({
                recipient: targetId,
                sender: req.user._id,
                type: 'voice_invite',
                portal: portalId,
                channel: channelId,
                inviteStatus: 'pending',
                link: `/portal/${portalId}?channel=${channelId}&joinVoice=true`,
                content: `${req.user.profile?.displayName || req.user.username} seni ${portal.name} portalındaki ${channel.name} görüntülü konuşma odasına davet etti.`,
            });

            const populated = await notification.populate('sender', 'username profile.displayName profile.avatar');

            await setRoomUserInviteCooldown(portalId, channelId, targetId, req.user._id);

            if (io) {
                io.to(targetId.toString()).emit('newNotification', populated);
                // Also emit a specific direct call event so the app displays a live invite banner if currently open
                io.to(targetId.toString()).emit('voice:incoming-invite', {
                    notificationId: notification._id.toString(),
                    portalId: String(portalId),
                    channelId: String(channelId),
                    channelName: channel.name,
                    portalName: portal.name,
                    senderId: String(req.user._id),
                    senderName: req.user.profile?.displayName || req.user.username,
                    senderAvatar: req.user.profile?.avatar || '',
                    link: `/portal/${portalId}?channel=${channelId}&joinVoice=true`,
                });
            }

            notifications.push(populated);
        }

        if (notifications.length === 0 && blockedUsers.length > 0) {
            const firstBlocked = blockedUsers[0];
            const mins = Math.floor(firstBlocked.remainingSeconds / 60);
            const secs = firstBlocked.remainingSeconds % 60;
            const timeLabel = mins > 0 ? `${mins} dk ${secs} sn` : `${secs} sn`;
            return res.status(429).json({
                message: `Bu kullanıcı görüntülü sohbet davetini reddettiği için ${timeLabel} boyunca davet edilemez.`,
                reason: 'declined',
                remainingSeconds: firstBlocked.remainingSeconds,
                expiresAt: firstBlocked.expiresAt,
                blockedUsers,
            });
        }

        res.json({
            message: 'Invitations sent successfully',
            count: notifications.length,
            blockedUsers,
        });
    } catch (error) {
        console.error('Voice invite error:', error);
        res.status(500).json({ message: 'Failed to send invitations' });
    }
});

/**
 * POST /api/voice/invite/decline
 * Explicitly decline a live voice/video room invitation.
 * Blocks ALL users from sending live room invites to this user for 10 minutes.
 * Body: { notificationId?, portalId?, channelId? }
 */
router.post('/invite/decline', protect, async (req, res) => {
    try {
        const { notificationId, portalId, channelId } = req.body || {};
        const userId = String(req.user._id);

        // Set global 10-minute invite block for this user
        const blockState = await setUserInviteDeclined(userId);

        // Mark matching voice_invite notification(s) as declined and read
        try {
            if (notificationId) {
                await Notification.updateOne(
                    { _id: notificationId, recipient: req.user._id, type: 'voice_invite' },
                    { $set: { inviteStatus: 'declined', read: true } }
                );
            }
            const recentFilter = {
                recipient: req.user._id,
                type: 'voice_invite',
                inviteStatus: { $ne: 'declined' },
                createdAt: { $gte: new Date(Date.now() - 15 * 60 * 1000) },
            };
            if (portalId) recentFilter.portal = portalId;
            if (channelId) recentFilter.channel = String(channelId);
            await Notification.updateMany(recentFilter, {
                $set: { inviteStatus: 'declined', read: true },
            });
        } catch (notifErr) {
            console.warn('Voice invite decline notification update warning:', notifErr?.message || notifErr);
        }

        const io = req.app.get('io');
        if (io) {
            const payload = {
                targetUserId: userId,
                notificationId: notificationId ? String(notificationId) : null,
                portalId: portalId ? String(portalId) : null,
                channelId: channelId ? String(channelId) : null,
                expiresAt: blockState.expiresAt,
                remainingSeconds: blockState.remainingSeconds,
            };
            // Dismiss banner / update notification UI across all tabs/devices of the declining user
            io.to(userId).emit('voice:invite-declined-self', payload);
            // Inform active rooms so nobody can invite this user for 10 minutes
            io.emit('voice:invite-declined-global', payload);
        }

        res.json({
            success: true,
            blockedUntil: blockState.expiresAt,
            remainingSeconds: blockState.remainingSeconds,
            message: 'Görüntülü sohbet daveti reddedildi. 10 dakika boyunca kimse size davet gönderemez.',
        });
    } catch (error) {
        console.error('Voice invite decline error:', error);
        res.status(500).json({ message: 'Davet reddedilemedi' });
    }
});

export default router;
