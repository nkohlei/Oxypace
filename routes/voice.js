import express from 'express';
import crypto from 'crypto';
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
    getRoomUserInviteCooldown,
    getRoomInviteStates,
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

// Helper: Build dynamic ICE servers with time-limited RFC 8489 HMAC-SHA1 TURN credentials
const TURN_TTL_SEC = 12 * 60 * 60; // 12 hours

const buildIceServers = (userId) => {
    const servers = [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
    ];

    const turnSecret = (process.env.TURN_SECRET || '').trim();
    const turnDomain = (process.env.TURN_DOMAIN || 'api.oxypace.com.tr').trim();
    const expiresAt = Math.floor(Date.now() / 1000) + TURN_TTL_SEC;

    if (turnSecret && turnDomain) {
        const cleanUid = String(userId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'anon';
        const username = `${expiresAt}:${cleanUid}`;
        const credential = crypto.createHmac('sha1', turnSecret).update(username).digest('base64');

        servers.push(
            {
                urls: [
                    `turns:${turnDomain}:80?transport=tcp`,
                    `turn:${turnDomain}:80?transport=tcp`,
                    `turn:${turnDomain}:3478?transport=udp`,
                    `turn:${turnDomain}:3478?transport=tcp`,
                    `turns:${turnDomain}:5349?transport=tcp`,
                ],
                username,
                credential,
            }
        );
    }

    return { iceServers: servers, expiresAt: expiresAt * 1000 };
};

// Helper: Generate a unique room name from portal+channel IDs
const getRoomName = (portalId, channelId) => `portal_${portalId}_channel_${channelId}`;

// Helper: Determine user role in a portal
const getUserRole = (portal, userId, isGlobalAdmin = false) => {
    const uid = userId.toString();
    if (portal.owner.toString() === uid) return 'owner';
    if (portal.admins?.some((a) => a.toString() === uid)) return 'admin';
    if (portal.members?.some((m) => m.toString() === uid)) return 'member';
    if (isGlobalAdmin) return 'admin';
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
            return res.status(404).json({ message: 'Portal bulunamadı' });
        }

        const isGlobalAdmin = Boolean(req.user?.isAdmin);
        const uid = req.user._id.toString();
        const isBlocked = !isGlobalAdmin && portal.owner.toString() !== uid &&
            portal.blockedUsers?.some((b) => b.toString() === uid);
        if (isBlocked) {
            return res.status(403).json({
                code: 'BLOCKED_FROM_PORTAL',
                message: 'Bu portalda engellendiğiniz için canlı odaya katılamazsınız.'
            });
        }

        const userRole = getUserRole(portal, req.user._id, isGlobalAdmin);
        if (userRole === 'guest') {
            return res.status(403).json({
                code: 'NOT_A_MEMBER',
                message: 'Bu canlı odaya katılmak için önce bu portala üye olmalısınız.'
            });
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
        const { iceServers, expiresAt: iceServersExpiresAt } = buildIceServers(req.user._id);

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
            consensusRule: portal.liveRoomSettings?.watchPartyConsensusRule || 'all',
            iceServers,
            iceServersExpiresAt,
        });
    } catch (error) {
        console.error('Voice token generation error:', error);
        res.status(500).json({ message: 'Failed to generate voice token' });
    }
});

/**
 * GET /api/voice/ice-servers
 * Issue fresh ephemeral HMAC-SHA1 TURN/STUN ICE server credentials for WebRTC connections
 */
router.get('/ice-servers', protect, (req, res) => {
    try {
        const { iceServers, expiresAt } = buildIceServers(req.user._id);
        res.json({ iceServers, expiresAt });
    } catch (error) {
        console.error('ICE server generation error:', error);
        res.status(500).json({ message: 'Failed to generate ICE servers' });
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
 * GET /api/voice/invite-status/:portalId/:channelId
 * Returns active room-wide invite countdowns (30s) and global 10-min decline blocks
 * for all members of the portal so every participant in the live room sees the same live timers.
 */
router.get('/invite-status/:portalId/:channelId', protect, async (req, res) => {
    try {
        const { portalId, channelId } = req.params;
        if (!portalId || !channelId) {
            return res.status(400).json({ message: 'portalId and channelId are required' });
        }

        const portal = await Portal.findById(portalId).select('_id owner admins members').lean();
        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const userRole = getUserRole(portal, req.user._id);
        if (userRole === 'guest') {
            return res.status(403).json({ message: 'You must be a member to view invite status' });
        }

        const memberIds = new Set();
        if (portal.owner) memberIds.add(String(portal.owner));
        if (Array.isArray(portal.admins)) portal.admins.forEach((a) => memberIds.add(String(a)));
        if (Array.isArray(portal.members)) {
            portal.members.forEach((m) => {
                const id = m?.user ? String(m.user) : String(m);
                if (id) memberIds.add(id);
            });
        }

        const states = await getRoomInviteStates(portalId, channelId, Array.from(memberIds));
        res.json({
            portalId: String(portalId),
            channelId: String(channelId),
            serverNow: Date.now(),
            states,
        });
    } catch (error) {
        console.error('Voice invite status error:', error);
        res.status(500).json({ message: 'Davet durumları alınamadı' });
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
        const cooldowns = {};
        const io = req.app.get('io');
        const roomName = getRoomName(portalId, channelId);
        const senderDisplayName = req.user.profile?.displayName || req.user.username;

        const targetUsers = await User.find({ _id: { $in: targetUserIds } }).select('_id settings').lean();
        const targetUserMap = new Map(targetUsers.map((u) => [String(u._id), u]));

        for (const targetId of targetUserIds) {
            const targetIdStr = String(targetId);
            if (targetIdStr === req.user._id.toString()) continue;

            // 1. Enforce 10-minute global block if the target user explicitly declined a live room invite
            const declineStatus = await getUserInviteDeclineUntil(targetIdStr);
            if (declineStatus.blocked) {
                blockedUsers.push({
                    userId: targetIdStr,
                    reason: 'declined',
                    remainingSeconds: declineStatus.remainingSeconds,
                    expiresAt: declineStatus.expiresAt,
                });
                continue;
            }

            // 2. Enforce room-wide 30s cooldown so multiple participants cannot spam-invite the same user
            const roomCooldown = await getRoomUserInviteCooldown(portalId, channelId, targetIdStr);
            if (roomCooldown.active) {
                blockedUsers.push({
                    userId: targetIdStr,
                    reason: 'invited',
                    remainingSeconds: roomCooldown.remainingSeconds,
                    expiresAt: roomCooldown.expiresAt,
                    invitedBy: roomCooldown.invitedBy,
                });
                continue;
            }

            const targetUserDoc = targetUserMap.get(targetIdStr);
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
                content: `${senderDisplayName} seni ${portal.name} portalındaki ${channel.name} görüntülü konuşma odasına davet etti.`,
            });

            const populated = await notification.populate('sender', 'username profile.displayName profile.avatar');

            const cooldownState = await setRoomUserInviteCooldown(portalId, channelId, targetIdStr, req.user._id, senderDisplayName);
            cooldowns[targetIdStr] = {
                type: 'invited',
                expiresAt: cooldownState.expiresAt,
                remainingSeconds: cooldownState.remainingSeconds,
                invitedBy: String(req.user._id),
                invitedByName: senderDisplayName,
            };

            if (io) {
                io.to(targetIdStr).emit('newNotification', populated);
                // Direct in-app incoming invite banner for the invited user
                io.to(targetIdStr).emit('voice:incoming-invite', {
                    notificationId: notification._id.toString(),
                    portalId: String(portalId),
                    channelId: String(channelId),
                    channelName: channel.name,
                    portalName: portal.name,
                    senderId: String(req.user._id),
                    senderName: senderDisplayName,
                    senderAvatar: req.user.profile?.avatar || '',
                    link: `/portal/${portalId}?channel=${channelId}&joinVoice=true`,
                });
                // Broadcast synchronized countdown to ALL participants currently in this live room
                io.to(`voice:${roomName}`).emit('voice:invite-cooldown-update', {
                    portalId: String(portalId),
                    channelId: String(channelId),
                    targetUserId: targetIdStr,
                    type: 'invited',
                    expiresAt: cooldownState.expiresAt,
                    remainingSeconds: cooldownState.remainingSeconds,
                    invitedBy: String(req.user._id),
                    invitedByName: senderDisplayName,
                    serverNow: Date.now(),
                });
            }

            notifications.push(populated);
        }

        if (notifications.length === 0 && blockedUsers.length > 0) {
            const firstBlocked = blockedUsers[0];
            const mins = Math.floor(firstBlocked.remainingSeconds / 60);
            const secs = firstBlocked.remainingSeconds % 60;
            const timeLabel = mins > 0 ? `${mins} dk ${secs} sn` : `${secs} sn`;
            const msg =
                firstBlocked.reason === 'declined'
                    ? `Bu kullanıcı görüntülü sohbet davetini reddettiği için ${timeLabel} boyunca davet edilemez.`
                    : `Bu kullanıcıya odadan az önce davet gönderildi. ${timeLabel} sonra tekrar davet edilebilir.`;
            return res.status(429).json({
                message: msg,
                reason: firstBlocked.reason,
                remainingSeconds: firstBlocked.remainingSeconds,
                expiresAt: firstBlocked.expiresAt,
                blockedUsers,
                serverNow: Date.now(),
            });
        }

        res.json({
            message: 'Invitations sent successfully',
            count: notifications.length,
            cooldowns,
            blockedUsers,
            serverNow: Date.now(),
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
