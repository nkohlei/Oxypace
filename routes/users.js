import express from 'express';
import multer from 'multer';
import { protect, optionalProtect } from '../middleware/auth.js';
import { profileValidation, mongoIdValidation } from '../middleware/validation.js';
import { escapeRegex } from '../utils/security.js';
import { getClientIp } from '../middleware/banCheck.js';
import bcrypt from 'bcryptjs';

import User from '../models/User.js';
import Post from '../models/Post.js';
import Notification from '../models/Notification.js';
import { constructProxiedUrl } from '../utils/mediaConfig.js';
import { processAndUploadMultiResAvatars, processAndUploadOptimizedBanner, resolveAvatarAndLowRes } from '../utils/avatarOptimizer.js';
import Comment from '../models/Comment.js';
import Portal from '../models/Portal.js';
import { pubClient } from '../sockets/redisAdapter.js';
import { enrollInTanitimPortal } from '../utils/portalAutoEnroll.js';
import { validateProfileFields } from '../utils/profanityFilter.js';
import logActivity from '../utils/auditLogger.js';
import { computeDmAccess } from '../utils/dmPrivacy.js';
import { isValidProfileLocation } from '../utils/locations.js';
import { ALLOWED_NOTIFICATION_PREF_KEYS } from '../utils/notificationPreferences.js';

const router = express.Router();

function emitUserProfileUpdated(userDoc) {
    if (!global.io || !userDoc?._id) return;
    const payload = {
        _id: userDoc._id,
        username: userDoc.username,
        profile: {
            displayName: userDoc.profile?.displayName,
            bio: userDoc.profile?.bio,
            location: userDoc.profile?.location || '',
            website: userDoc.profile?.website || '',
            avatar: userDoc.profile?.avatar,
            lowResAvatar: userDoc.profile?.lowResAvatar,
            coverImage: userDoc.profile?.coverImage,
        },
        updatedAt: new Date().toISOString(),
    };
    global.io.emit('user:profile_updated', payload);
    global.io.to(userDoc._id.toString()).emit('user:profile_updated', payload);
    global.io.to(`user:${userDoc._id.toString()}`).emit('user:profile_updated', payload);
}

// @route   POST /api/users/fcm-token
// @desc    Save/update the device FCM push notification token for the logged-in user
// @access  Private
router.post('/fcm-token', protect, async (req, res) => {
    try {
        const { token } = req.body;
        if (!token) return res.status(400).json({ message: 'Token is required' });

        const userId = req.user._id;
        const cleanToken = String(token).trim();

        // 🔒 Single Device Ownership Guarantee:
        // A physical device can only be logged in with ONE active account at any given moment.
        // If this FCM token exists in any other user account (e.g. quick-switched inactive accounts),
        // immediately remove it so inactive accounts NEVER receive push notifications on this device.
        await User.updateMany(
            { _id: { $ne: userId }, fcmTokens: cleanToken },
            { $pull: { fcmTokens: cleanToken } }
        );
        await User.updateMany(
            { _id: { $ne: userId }, fcmToken: cleanToken },
            { $unset: { fcmToken: 1 } }
        );

        await User.updateOne(
            { _id: userId },
            {
                $set: { fcmToken: cleanToken, lastActive: new Date() },
                $addToSet: { fcmTokens: cleanToken },
            }
        );
        const updatedUser = await User.findById(userId).select('username fcmTokens').lean();
        if (updatedUser) {
            console.log(`📱 [FCM] Device token registered to active user @${updatedUser.username}. Disassociated from all other accounts.`);
        }

        res.json({ message: 'FCM token saved', tokenCount: updatedUser?.fcmTokens?.length || 1 });
    } catch (err) {
        console.error('FCM token save error:', err);
        res.status(500).json({ message: 'Failed to save FCM token' });
    }
});

// @route   POST /api/users/unbind-fcm-token
// @desc    Explicitly unbind a device token when switching accounts or logging out
// @access  Private
router.post('/unbind-fcm-token', protect, async (req, res) => {
    try {
        const { token, platform, clearAll } = req.body || {};
        if (token && String(token).trim()) {
            const cleanToken = String(token).trim();
            await User.updateOne(
                { _id: req.user._id },
                { 
                    $pull: { fcmTokens: cleanToken },
                    ...(req.user.fcmToken === cleanToken ? { $unset: { fcmToken: 1 } } : {})
                }
            );
        } else if (platform === 'native' || clearAll === true) {
            // Only clear all tokens when explicitly requested by a native mobile client
            // that lost its in-memory FCM token during account switch/logout.
            // Never wipe mobile FCM tokens when a desktop/web browser logs out with an empty token!
            await User.updateOne(
                { _id: req.user._id },
                {
                    $set: { fcmTokens: [] },
                    $unset: { fcmToken: 1 }
                }
            );
        } else {
            return res.json({ success: true, ignored: true, message: 'Web session has no device FCM token to unlink' });
        }
        res.json({ success: true, message: 'FCM token unlinked' });
    } catch (err) {
        console.error('FCM token unbind error:', err);
        res.status(500).json({ message: 'Failed to unbind FCM token' });
    }
});

// @route   POST /api/users/test-push
// @desc    Send an immediate test push notification to the logged-in user's devices
// @access  Private
router.post('/test-push', protect, async (req, res) => {
    try {
        const user = await User.findById(req.user._id).select('username fcmTokens fcmToken settings profile');
        if (!user) return res.status(404).json({ message: 'User not found' });

        const tokens = user.fcmTokens && user.fcmTokens.length > 0
            ? user.fcmTokens
            : (user.fcmToken ? [user.fcmToken] : []);

        if (tokens.length === 0) {
            return res.status(400).json({
                message: 'Cihazınıza ait FCM bildirim token\'ı bulunamadı. Lütfen uygulamayı açıp bildirim izni verdiğinizden emin olun.',
                tokenCount: 0
            });
        }

        const { sendPushNotification } = await import('../services/pushService.js');
        const testPayload = {
            title: 'Oxypace Test Bildirimi',
            body: `Selam @${user.username}! Bildirim sistemin ve mobil uygulaman kusursuz çalışıyor 🚀`,
            data: {
                type: 'message',
                senderId: user._id.toString(),
                senderName: 'Oxypace Sistem',
                senderUsername: 'oxypace',
                route: '/inbox',
                url: '/inbox',
                isTest: 'true'
            }
        };

        const result = await sendPushNotification(tokens, testPayload);
        res.json({
            message: 'Test bildirimi başarıyla gönderildi!',
            tokenCount: tokens.length,
            successCount: result?.successCount || 0,
            failureCount: result?.failureCount || 0,
        });
    } catch (err) {
        console.error('Test push error:', err);
        res.status(500).json({ message: 'Test bildirimi gönderilemedi: ' + err.message });
    }
});


// @route   POST /api/users/follow/:id
// @desc    Follow/Unfollow user or cancel request
// @access  Private
router.post('/follow/:id', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        if (req.params.id === req.user._id.toString()) {
            return res.status(400).json({ message: 'You cannot follow yourself' });
        }

        const targetUser = await User.findById(req.params.id);
        const currentUser = await User.findById(req.user._id);

        if (!targetUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Initialize arrays if missing
        if (!targetUser.followers) targetUser.followers = [];
        if (!targetUser.following) targetUser.following = [];
        if (!targetUser.followRequests) targetUser.followRequests = [];
        if (!currentUser.followers) currentUser.followers = [];
        if (!currentUser.following) currentUser.following = [];
        if (!currentUser.followRequests) currentUser.followRequests = [];

        const targetIdStr = targetUser._id.toString();
        const currentIdStr = currentUser._id.toString();

        const isFollowing = currentUser.following.some(id => id.toString() === targetIdStr) ||
                            targetUser.followers.some(id => id.toString() === currentIdStr);
        const isFollowedBy = currentUser.followers.some(id => id.toString() === targetIdStr) ||
                             targetUser.following.some(id => id.toString() === currentIdStr);
        const isFriend = isFollowing && isFollowedBy;

        const hasRequested = targetUser.followRequests.some(id => id.toString() === currentIdStr);
        const hasIncomingRequest = currentUser.followRequests.some(id => id.toString() === targetIdStr);

        if (isFollowing || isFriend) {
            // Unfriend / Unfollow in both directions
            targetUser.followers = targetUser.followers.filter(
                (id) => id.toString() !== currentIdStr
            );
            targetUser.following = targetUser.following.filter(
                (id) => id.toString() !== currentIdStr
            );
            targetUser.followRequests = targetUser.followRequests.filter(
                (id) => id.toString() !== currentIdStr
            );
            targetUser.followerCount = targetUser.followers.length;
            targetUser.followingCount = targetUser.following.length;

            currentUser.following = currentUser.following.filter(
                (id) => id.toString() !== targetIdStr
            );
            currentUser.followers = currentUser.followers.filter(
                (id) => id.toString() !== targetIdStr
            );
            currentUser.followRequests = currentUser.followRequests.filter(
                (id) => id.toString() !== targetIdStr
            );
            currentUser.followerCount = currentUser.followers.length;
            currentUser.followingCount = currentUser.following.length;

            await targetUser.save();
            await currentUser.save();

            // Clean up any lingering request notifications
            await Notification.deleteMany({
                $or: [
                    { recipient: targetUser._id, sender: currentUser._id, type: { $in: ['follow_request', 'friend_request'] } },
                    { recipient: currentUser._id, sender: targetUser._id, type: { $in: ['follow_request', 'friend_request'] } }
                ]
            });

            return res.json({ message: 'Arkadaşlıktan çıkarıldı', isFollowing: false, hasRequested: false, isFriend: false });
        }

        if (hasRequested) {
            // Cancel Request
            targetUser.followRequests = targetUser.followRequests.filter(
                (id) => id.toString() !== currentIdStr
            );
            await targetUser.save();

            await Notification.deleteMany({
                recipient: targetUser._id,
                sender: currentUser._id,
                type: { $in: ['follow_request', 'friend_request'] }
            });

            return res.json({
                message: 'İstek iptal edildi',
                isFollowing: false,
                hasRequested: false,
                isFriend: false,
            });
        }

        // If targetUser already requested currentUser, clicking connect directly accepts it
        if (hasIncomingRequest) {
            currentUser.followRequests = currentUser.followRequests.filter(
                (id) => id.toString() !== targetIdStr
            );
            targetUser.followRequests = targetUser.followRequests.filter(
                (id) => id.toString() !== currentIdStr
            );

            if (!currentUser.followers.some(id => id.toString() === targetIdStr)) currentUser.followers.push(targetUser._id);
            if (!currentUser.following.some(id => id.toString() === targetIdStr)) currentUser.following.push(targetUser._id);
            if (!targetUser.followers.some(id => id.toString() === currentIdStr)) targetUser.followers.push(currentUser._id);
            if (!targetUser.following.some(id => id.toString() === currentIdStr)) targetUser.following.push(currentUser._id);

            currentUser.followerCount = currentUser.followers.length;
            currentUser.followingCount = currentUser.following.length;
            targetUser.followerCount = targetUser.followers.length;
            targetUser.followingCount = targetUser.following.length;

            await currentUser.save();
            await targetUser.save();

            await Notification.updateMany(
                {
                    $or: [
                        { recipient: currentUser._id, sender: targetUser._id, type: { $in: ['follow_request', 'friend_request'] } },
                        { recipient: targetUser._id, sender: currentUser._id, type: { $in: ['follow_request', 'friend_request'] } }
                    ]
                },
                { type: 'friend_connected', read: true }
            );

            const io = req.app.get('io');
            if (io) {
                io.to(targetIdStr).emit('friendRequestAccepted', { senderId: currentUser._id });
                io.to(currentIdStr).emit('friendRequestAccepted', { senderId: targetUser._id });
            }

            return res.json({
                message: 'Tanışma isteği kabul edildi. Artık arkadaşsınız.',
                isFollowing: true,
                hasRequested: false,
                isFriend: true,
            });
        }

        // START FOLLOW (TANIŞMA) REQUEST
        if (!targetUser.followRequests.some(id => id.toString() === currentIdStr)) {
            targetUser.followRequests.push(currentUser._id);
        }
        await targetUser.save();

        // Notify
        const friendRequestsEnabled = targetUser.settings?.notifications?.friendRequests !== false;
        if (friendRequestsEnabled) {
            const notification = await Notification.create({
                recipient: targetUser._id,
                sender: currentUser._id,
                type: 'follow_request',
            });

            const io = req.app.get('io');
            if (io) {
                const populated = await notification.populate(
                    'sender',
                    'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge'
                );
                io.to(targetIdStr).emit('newNotification', populated);
            }
        }

        return res.json({
            message: 'Tanışma isteği gönderildi',
            isFollowing: false,
            hasRequested: true,
            isFriend: false,
        });
    } catch (error) {
        console.error('Follow error:', error);
        res.status(500).json({ message: 'Server error: ' + error.message });
    }
});

// @route   POST /api/users/friends/remove/:id
// @desc    Explicitly remove a friend
// @access  Private
router.post('/friends/remove/:id', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const targetIdStr = req.params.id;
        const currentIdStr = req.user._id.toString();

        const targetUser = await User.findById(targetIdStr);
        const currentUser = await User.findById(currentIdStr);

        if (!targetUser) {
            return res.status(404).json({ message: 'Kullanıcı bulunamadı' });
        }

        targetUser.followers = (targetUser.followers || []).filter(id => id.toString() !== currentIdStr);
        targetUser.following = (targetUser.following || []).filter(id => id.toString() !== currentIdStr);
        targetUser.followRequests = (targetUser.followRequests || []).filter(id => id.toString() !== currentIdStr);
        targetUser.followerCount = targetUser.followers.length;
        targetUser.followingCount = targetUser.following.length;

        currentUser.followers = (currentUser.followers || []).filter(id => id.toString() !== targetIdStr);
        currentUser.following = (currentUser.following || []).filter(id => id.toString() !== targetIdStr);
        currentUser.followRequests = (currentUser.followRequests || []).filter(id => id.toString() !== targetIdStr);
        currentUser.followerCount = currentUser.followers.length;
        currentUser.followingCount = currentUser.following.length;

        await targetUser.save();
        await currentUser.save();

        await Notification.deleteMany({
            $or: [
                { recipient: targetUser._id, sender: currentUser._id, type: { $in: ['follow_request', 'friend_request'] } },
                { recipient: currentUser._id, sender: targetUser._id, type: { $in: ['follow_request', 'friend_request'] } }
            ]
        });

        return res.json({ message: 'Arkadaşlıktan çıkarıldı', success: true });
    } catch (error) {
        console.error('Remove friend error:', error);
        return res.status(500).json({ message: 'Sunucu hatası: ' + error.message });
    }
});

// @route   POST /api/users/follow/accept/:id
// @desc    Accept follow request (Enable Mutual Friendship)
// @access  Private
router.post('/follow/accept/:id', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const requesterId = req.params.id;
        const currentUser = await User.findById(req.user._id);
        const requester = await User.findById(requesterId);

        if (!requester) {
            return res.status(404).json({ message: 'User not found' });
        }

        const requesterIdStr = requesterId.toString();
        const currentUserIdStr = currentUser._id.toString();

        if (!currentUser.followRequests) currentUser.followRequests = [];
        if (!requester.followRequests) requester.followRequests = [];
        if (!currentUser.followers) currentUser.followers = [];
        if (!currentUser.following) currentUser.following = [];
        if (!requester.followers) requester.followers = [];
        if (!requester.following) requester.following = [];

        // Move from requests to followers (Requester follows User) & clean both sides
        currentUser.followRequests = currentUser.followRequests.filter(
            (id) => id.toString() !== requesterIdStr
        );
        requester.followRequests = requester.followRequests.filter(
            (id) => id.toString() !== currentUserIdStr
        );

        if (!currentUser.followers.some(id => id.toString() === requesterIdStr)) {
            currentUser.followers.push(requester._id);
        }
        if (!currentUser.following.some(id => id.toString() === requesterIdStr)) {
            currentUser.following.push(requester._id);
        }

        if (!requester.following.some(id => id.toString() === currentUserIdStr)) {
            requester.following.push(currentUser._id);
        }
        if (!requester.followers.some(id => id.toString() === currentUserIdStr)) {
            requester.followers.push(currentUser._id);
        }

        // Recalculate counts
        currentUser.followerCount = currentUser.followers.length;
        currentUser.followingCount = currentUser.following.length;
        requester.followerCount = requester.followers.length;
        requester.followingCount = requester.following.length;

        await currentUser.save();
        await requester.save();

        // Update ALL matching notifications in both directions to friend_connected
        await Notification.updateMany(
            {
                $or: [
                    { recipient: currentUser._id, sender: requester._id, type: { $in: ['follow_request', 'friend_request'] } },
                    { recipient: requester._id, sender: currentUser._id, type: { $in: ['follow_request', 'friend_request'] } }
                ]
            },
            { type: 'friend_connected', read: true }
        );

        // Notify Requester (They are now friends with me)
        const friendRequestsEnabled = requester.settings?.notifications?.friendRequests !== false;
        let notification = null;

        if (friendRequestsEnabled) {
            notification = await Notification.create({
                recipient: requester._id,
                sender: currentUser._id,
                type: 'friend_connected',
            });
        }

        const io = req.app.get('io');
        if (io) {
            if (notification) {
                const populated = await notification.populate(
                    'sender',
                    'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge'
                );
                io.to(requesterIdStr).emit('newNotification', populated);
            }

            io.to(currentUserIdStr).emit('friendRequestAccepted', {
                senderId: requester._id,
                notificationId: notification ? notification._id : null,
            });
            io.to(requesterIdStr).emit('friendRequestAccepted', {
                senderId: currentUser._id,
                notificationId: notification ? notification._id : null,
            });
        }

        res.json({
            message: 'Tanışma isteği kabul edildi. Artık arkadaşsınız.',
            isFollowing: true,
            hasRequested: false,
            isFriend: true
        });
    } catch (error) {
        console.error('Accept follow error:', error);
        res.status(500).json({ message: 'Server error: ' + error.message });
    }
});

// @route   POST /api/users/follow/decline/:id
// @desc    Decline follow request
// @access  Private
router.post('/follow/decline/:id', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const requesterId = req.params.id;
        const currentUser = await User.findById(req.user._id);

        if (currentUser) {
            currentUser.followRequests = (currentUser.followRequests || []).filter(
                (id) => id.toString() !== requesterId
            );
            await currentUser.save();
        }

        // Clean up or mark notification as handled
        await Notification.updateMany(
            { recipient: req.user._id, sender: requesterId, type: { $in: ['follow_request', 'friend_request'] } },
            { type: 'follow_request_handled', read: true }
        );

        res.json({ message: 'Request declined' });
    } catch (error) {
        console.error('Decline follow error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

import upload from '../middleware/upload.js';

// @route   GET /api/users/me
// @desc    Get current user profile
// @access  Private
router.get('/me', protect, async (req, res) => {
    try {
        const [user, postCount, outgoingUserRequests, outgoingPortalRequests, ownedPortals] = await Promise.all([
            User.findById(req.user._id)
                .select('-password -verificationToken')
                .populate('joinedPortals', 'name avatar lowResAvatar banner themeColor badges customBadge isVerified privacy owner')
                .populate('following', 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge'),
            Post.countDocuments({ author: req.user._id }),
            User.find({ followRequests: req.user._id }).select('username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge'),
            Portal.find({ joinRequests: req.user._id }).select('name avatar lowResAvatar privacy'),
            Portal.find({ owner: req.user._id }).select('name avatar lowResAvatar banner themeColor badges customBadge isVerified privacy owner')
        ]);

        // Pre-build follower ID set for fast lookup
        // user.followers is an array of raw ObjectIDs (not populated)
        const followerIdSet = new Set(
            (user.followers || []).filter(Boolean).map((id) => id.toString())
        );

        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const userObj = user.toObject();
        userObj.postCount = postCount;
        userObj.outgoingUserRequests = outgoingUserRequests;
        userObj.outgoingPortalRequests = outgoingPortalRequests;

        // Merge joined and owned portals to create unified 'portals' list
        const allPortals = [...(user.joinedPortals || [])].filter(Boolean);
        ownedPortals.forEach((owned) => {
            if (!allPortals.some((p) => p && p._id && p._id.toString() === owned._id.toString())) {
                allPortals.push(owned);
            }
        });

        // Auto-enroll in Oxypace Tanıtım if user has no joined or owned portals at all (bots excluded)
        if (allPortals.length === 0 && !user.isBot) {
            const tanitimPortal = await enrollInTanitimPortal(req.user._id);
            if (tanitimPortal) {
                allPortals.push({
                    _id: tanitimPortal._id,
                    name: tanitimPortal.name,
                    avatar: tanitimPortal.avatar || '',
                    lowResAvatar: tanitimPortal.lowResAvatar || '',
                });
            }
        }

        // Aggregate post counts for user portals
        const userPortalIds = allPortals.map(p => p._id).filter(Boolean);
        if (userPortalIds.length > 0) {
            const portalPostCounts = await Post.aggregate([
                { $match: { portal: { $in: userPortalIds } } },
                { $group: { _id: '$portal', count: { $sum: 1 } } }
            ]);
            const countMap = {};
            portalPostCounts.forEach(pc => {
                countMap[pc._id.toString()] = pc.count;
            });
            userObj.portals = allPortals.map(p => {
                const po = p.toObject ? p.toObject() : { ...p };
                po.postCount = countMap[po._id?.toString()] || 0;
                return po;
            });
        } else {
            userObj.portals = allPortals;
        }

        // Filter out nulls from following array
        if (Array.isArray(userObj.following)) {
            userObj.following = userObj.following.filter(Boolean);
        }

        // Compute TRUE mutual friends: people I follow AND who follow me back.
        // following is already populated with user objects; filter to those also in followerIdSet.
        userObj.friends = (userObj.following || []).filter(
            (f) => f && followerIdSet.has(f._id.toString())
        );
        userObj.friendCount = userObj.friends.length;

        // Clean up outgoing requests if any are already friends!
        const friendIdSet = new Set(userObj.friends.map(f => f._id.toString()));
        userObj.outgoingUserRequests = (outgoingUserRequests || []).filter(
            (u) => u && !friendIdSet.has(u._id.toString())
        );

        // Background self-healing: If user had stale followRequests with mutual friends, purge them
        const staleFollowRequests = (user.followRequests || []).filter(id => id && friendIdSet.has(id.toString()));
        if (staleFollowRequests.length > 0) {
            User.updateOne(
                { _id: req.user._id },
                { $pull: { followRequests: { $in: staleFollowRequests } } }
            ).exec().catch(err => console.error('Self heal followRequests error:', err));
        }

        // Also if any outgoing requests were already mutual friends, pull current user from their followRequests
        const staleTargetUsers = (outgoingUserRequests || []).filter(u => u && friendIdSet.has(u._id.toString()));
        if (staleTargetUsers.length > 0) {
            const staleTargetIds = staleTargetUsers.map(u => u._id);
            User.updateMany(
                { _id: { $in: staleTargetIds } },
                { $pull: { followRequests: req.user._id } }
            ).exec().catch(err => console.error('Self heal target followRequests error:', err));
        }

        userObj.securityAnswers = [];
        userObj.securityQuestionsConfigured = true;

        res.json(userObj);
    } catch (error) {
        console.error('Get profile error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   PUT /api/users/me
// @desc    Update current user profile
// @access  Private
router.put('/me', protect, profileValidation, async (req, res) => {
    try {
        const { displayName, bio, avatar, username, location, website } = req.body;

        // Check for profanity, insults, or sexual expressions in any field
        const profanityCheck = validateProfileFields({ username, displayName, bio });
        if (profanityCheck.hasProfanity) {
            return res.status(400).json({ message: profanityCheck.message });
        }

        const user = await User.findById(req.user._id);
        const oldProfile = {
            username: user.username,
            displayName: user.profile?.displayName,
            bio: user.profile?.bio,
            location: user.profile?.location || '',
            website: user.profile?.website || '',
            avatar: user.profile?.avatar
        };

        // Handle Username Change
        if (username && username !== user.username) {
            const cleanUsername = username.trim().toLowerCase();
            const isVerifiedOrAdmin = Boolean(
                user.isAdmin ||
                user.isVerified ||
                (user.verificationBadge && user.verificationBadge !== 'none')
            );
            const maxUsernameLen = isVerifiedOrAdmin ? 35 : 30;
            const usernameRegex = new RegExp(`^[a-zA-Z0-9_]{3,${maxUsernameLen}}$`);
            if (!usernameRegex.test(cleanUsername)) {
                return res.status(400).json({
                    message: `Kullanıcı adı 3-${maxUsernameLen} karakter arasında olmalı ve yalnızca harf, rakam ile alt çizgi (_) içerebilir.`,
                });
            }

            // Check if username taken
            const existingUser = await User.findOne({ username: cleanUsername });
            if (existingUser && String(existingUser._id) !== String(user._id)) {
                return res.status(400).json({ message: 'Bu kullanıcı adı zaten alınmış.' });
            }
            user.username = cleanUsername;
        }

        if (displayName !== undefined) {
            user.profile.displayName = displayName;
        }
        if (bio !== undefined) {
            user.profile.bio = bio;
        }
        if (location !== undefined) {
            const cleanLoc = String(location || '').trim();
            if (!isValidProfileLocation(cleanLoc)) {
                return res.status(400).json({ message: 'Lütfen listeden geçerli bir konum seçin.' });
            }
            user.profile.location = cleanLoc;
        }
        if (website !== undefined) {
            const rawSite = String(website || '').trim().slice(0, 120);
            if (!rawSite) {
                user.profile.website = '';
            } else {
                const lowerSite = rawSite.toLowerCase();
                if (lowerSite.startsWith('javascript:') || lowerSite.startsWith('data:') || lowerSite.startsWith('vbscript:')) {
                    return res.status(400).json({ message: 'Geçersiz web sitesi adresi.' });
                }
                const normalizedUrl = /^https?:\/\//i.test(rawSite) ? rawSite : `https://${rawSite}`;
                try {
                    const parsed = new URL(normalizedUrl);
                    if (!parsed.hostname || !parsed.hostname.includes('.')) {
                        return res.status(400).json({ message: 'Geçerli bir web sitesi adresi girin (ör. oxypace.com.tr).' });
                    }
                    user.profile.website = normalizedUrl;
                } catch {
                    return res.status(400).json({ message: 'Geçerli bir web sitesi adresi girin (ör. oxypace.com.tr).' });
                }
            }
        }
        if (avatar !== undefined) {
            const avatarChanged = String(avatar || '').trim() !== String(user.profile?.avatar || '').trim();
            if (avatarChanged) {
                const resolvedAvatar = await resolveAvatarAndLowRes(avatar);
                user.profile.avatar = resolvedAvatar.avatar;
                user.profile.lowResAvatar = resolvedAvatar.lowResAvatar;
            }
        }

        await user.save();
        emitUserProfileUpdated(user);

        const newProfile = {
            username: user.username,
            displayName: user.profile?.displayName,
            bio: user.profile?.bio,
            location: user.profile?.location || '',
            website: user.profile?.website || '',
            avatar: user.profile?.avatar
        };
        const changedFields = Object.keys(newProfile).filter(k => oldProfile[k] !== newProfile[k]);
        if (changedFields.length > 0) {
            logActivity({
                user: user._id,
                username: user.username,
                action: 'PROFILE_UPDATE',
                category: 'auth',
                req,
                diff: { before: oldProfile, after: newProfile },
                details: { changedFields }
            });
        }

        res.json({
            message: 'Profile updated successfully',
            user: {
                id: user._id,
                email: user.email,
                username: user.username,
                profile: user.profile,
            },
        });
    } catch (error) {
        console.error('Update profile error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   DELETE /api/users/me/avatar
// @desc    Remove custom profile avatar and restore default avatar
// @access  Private
router.delete('/me/avatar', protect, async (req, res) => {
    try {
        const user = await User.findById(req.user._id);
        if (!user) return res.status(404).json({ message: 'Kullanıcı bulunamadı.' });

        user.profile.avatar = '/defaults/default-user-avatar.svg';
        user.profile.lowResAvatar = '';
        await user.save();
        emitUserProfileUpdated(user);

        res.json({
            message: 'Profil fotoğrafı kaldırıldı.',
            avatar: user.profile.avatar,
            lowResAvatar: '',
            profile: user.profile,
        });
    } catch (error) {
        console.error('Remove avatar error:', error);
        res.status(500).json({ message: 'Profil fotoğrafı kaldırılamadı.' });
    }
});

// @route   DELETE /api/users/me/cover
// @desc    Remove profile banner/cover image
// @access  Private
router.delete('/me/cover', protect, async (req, res) => {
    try {
        const user = await User.findById(req.user._id);
        if (!user) return res.status(404).json({ message: 'Kullanıcı bulunamadı.' });

        user.profile.coverImage = '';
        await user.save();
        emitUserProfileUpdated(user);

        res.json({
            message: 'Kapak fotoğrafı kaldırıldı.',
            coverImage: '',
            profile: user.profile,
        });
    } catch (error) {
        console.error('Remove cover error:', error);
        res.status(500).json({ message: 'Kapak fotoğrafı kaldırılamadı.' });
    }
});

// Build flexible regex that accounts for Turkish diacritics
function buildFuzzySearchRegex(str) {
    const escaped = escapeRegex(str);
    const map = {
        'c': '[cçÇ]',
        'ç': '[cçÇ]',
        'g': '[gğĞ]',
        'ğ': '[gğĞ]',
        'i': '[iıİI]',
        'ı': '[iıİI]',
        'o': '[oöÖ]',
        'ö': '[oöÖ]',
        's': '[sşŞ]',
        'ş': '[sşŞ]',
        'u': '[uüÜ]',
        'ü': '[uüÜ]',
    };
    return escaped.split('').map(ch => map[ch.toLowerCase()] || ch).join('');
}

// @route   GET /api/users/search
// @desc    Search users by username and displayName with precision & similar ranking
// @access  Private
router.get('/search', protect, async (req, res) => {
    try {
        const rawQ = (req.query.q || '').trim();
        if (!rawQ) {
            return res.json([]);
        }

        const cleanQ = rawQ.replace(/^@/, '').trim();
        if (!cleanQ) {
            return res.json([]);
        }

        const fuzzyPattern = buildFuzzySearchRegex(cleanQ);
        const tokens = cleanQ.split(/\s+/).filter(Boolean);

        const orConditions = [
            { username: { $regex: fuzzyPattern, $options: 'i' } },
            { 'profile.displayName': { $regex: fuzzyPattern, $options: 'i' } },
        ];

        // If multi-word search, also match individual tokens
        if (tokens.length > 1) {
            tokens.forEach(tok => {
                const tokPattern = buildFuzzySearchRegex(tok);
                orConditions.push({ username: { $regex: tokPattern, $options: 'i' } });
                orConditions.push({ 'profile.displayName': { $regex: tokPattern, $options: 'i' } });
            });
        }

        const users = await User.find({
            _id: { $ne: req.user._id }, // Exclude current user
            isDeleted: { $ne: true }, // Exclude deleted users
            isBot: { $ne: true }, // Exclude bot accounts from regular user search
            'settings.privacy.searchVisibility': { $ne: false }, // Exclude hidden users
            $or: orConditions,
        })
            .select('username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge isSystemAccount settings.privacy.dmSettings followers following')
            .limit(50);

        // Intelligent ranking: exact matches at top, followed by prefix and similar matches
        const qLower = cleanQ.toLowerCase();
        users.sort((a, b) => {
            const aUser = (a.username || '').toLowerCase();
            const bUser = (b.username || '').toLowerCase();
            const aName = (a.profile?.displayName || '').toLowerCase();
            const bName = (b.profile?.displayName || '').toLowerCase();

            const score = (u, d) => {
                if (u === qLower) return 100;
                if (d === qLower) return 95;
                if (u.startsWith(qLower)) return 80;
                if (d.startsWith(qLower)) return 75;
                if (u.includes(qLower)) return 60;
                if (d.includes(qLower)) return 55;
                return 10;
            };

            return score(bUser, bName) - score(aUser, aName);
        });

        const sanitizedResults = users.slice(0, 30).map((u) => {
            const dmAccess = computeDmAccess(u, req.user);
            return {
                _id: u._id,
                username: u.username,
                profile: u.profile,
                verificationBadge: u.verificationBadge,
                customBadge: u.customBadge,
                isSystemAccount: Boolean(u.isSystemAccount),
                dmSettings: dmAccess.dmSettings,
                canMessage: dmAccess.canMessage,
                dmBlockReason: dmAccess.dmBlockReason,
            };
        });

        res.json(sanitizedResults);
    } catch (error) {
        console.error('Search users error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   GET /api/users/devices
// @desc    Get user's registered devices
// @access  Private
router.get('/devices', protect, async (req, res) => {
    try {
        const user = await User.findById(req.user._id).select('registeredDevices');
        res.json({ devices: user?.registeredDevices || [] });
    } catch (error) {
        console.error('Get devices error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @route   POST /api/users/sync-version
// @desc    Sync user app version and platform for admin tracking and live IP/device install status
// @access  Private
router.post('/sync-version', protect, async (req, res) => {
    try {
        const { appVersion, versionCode, platform, otaVersion, deviceId, deviceName } = req.body || {};
        const normalizedPlatform = String(platform || 'web').trim().toLowerCase();
        const isNativeMobile = normalizedPlatform === 'android' || normalizedPlatform === 'ios';
        const clientIp = getClientIp(req) || '';
        const now = new Date();

        const existingUser = await User.findById(req.user._id).select(
            'appVersion versionCode otaVersion appPlatform lastMobileAppVersion lastMobileVersionCode lastMobileOtaVersion lastMobilePlatform lastMobileSeenAt lastMobileIP mobileInstallations'
        );
        if (!existingUser) {
            return res.status(404).json({ message: 'Kullanıcı bulunamadı' });
        }

        const updateData = {
            appPlatform: normalizedPlatform,
            lastAppSyncAt: now,
        };
        if (clientIp) {
            updateData.lastIP = clientIp;
        }

        const parsedVersionCode = Number(versionCode);
        const validVersionCode = Number.isFinite(parsedVersionCode) && parsedVersionCode > 0 ? parsedVersionCode : 0;
        const cleanAppVersion = appVersion && String(appVersion).trim() && String(appVersion).trim().toLowerCase() !== 'web'
            ? String(appVersion).trim()
            : null;
        const cleanOtaVersion = otaVersion && typeof otaVersion === 'string' && otaVersion.trim()
            ? otaVersion.trim()
            : null;

        if (isNativeMobile) {
            if (cleanAppVersion) {
                updateData.appVersion = cleanAppVersion;
                updateData.lastMobileAppVersion = cleanAppVersion;
            }
            if (validVersionCode > 0) {
                updateData.versionCode = validVersionCode;
                updateData.lastMobileVersionCode = validVersionCode;
            }
            if (cleanOtaVersion) {
                updateData.otaVersion = cleanOtaVersion;
                updateData.lastOtaSyncAt = now;
                updateData.lastMobileOtaVersion = cleanOtaVersion;
            }
            updateData.lastMobilePlatform = normalizedPlatform;
            updateData.lastMobileSeenAt = now;
            if (clientIp) {
                updateData.lastMobileIP = clientIp;
            }

            // Upsert live per-device / per-IP mobile installation record
            const installs = Array.isArray(existingUser.mobileInstallations)
                ? existingUser.mobileInstallations.map((item) => (typeof item.toObject === 'function' ? item.toObject() : { ...item }))
                : [];
            const cleanDevId = String(deviceId || '').trim();
            const cleanDevName = String(deviceName || (normalizedPlatform === 'ios' ? 'iOS Cihaz' : 'Android Cihaz')).trim();

            const matchIdx = installs.findIndex((entry) => {
                if (cleanDevId && entry.deviceId && entry.deviceId === cleanDevId) return true;
                if (!cleanDevId && clientIp && entry.ip === clientIp && entry.platform === normalizedPlatform) return true;
                return false;
            });

            if (matchIdx >= 0) {
                installs[matchIdx] = {
                    ...installs[matchIdx],
                    deviceId: cleanDevId || installs[matchIdx].deviceId || '',
                    deviceName: cleanDevName || installs[matchIdx].deviceName || 'Android Cihaz',
                    platform: normalizedPlatform,
                    appVersion: cleanAppVersion || installs[matchIdx].appVersion || null,
                    versionCode: validVersionCode || installs[matchIdx].versionCode || 0,
                    otaVersion: cleanOtaVersion || installs[matchIdx].otaVersion || null,
                    ip: clientIp || installs[matchIdx].ip || '',
                    isInstalled: true,
                    lastSeenAt: now,
                };
            } else {
                installs.unshift({
                    deviceId: cleanDevId,
                    deviceName: cleanDevName,
                    platform: normalizedPlatform,
                    appVersion: cleanAppVersion,
                    versionCode: validVersionCode,
                    otaVersion: cleanOtaVersion,
                    ip: clientIp,
                    isInstalled: true,
                    firstSeenAt: now,
                    lastSeenAt: now,
                });
            }

            // Keep latest 12 mobile installations sorted by recency
            installs.sort((a, b) => new Date(b.lastSeenAt || 0) - new Date(a.lastSeenAt || 0));
            updateData.mobileInstallations = installs.slice(0, 12);
        } else {
            // Web login: NEVER overwrite sticky lastMobile* fields!
            // Backfill legacy mobile version fields if this user previously synced on Android/iOS
            const prevPlatform = String(existingUser.appPlatform || '').toLowerCase();
            if (
                !existingUser.lastMobileAppVersion &&
                (prevPlatform === 'android' || prevPlatform === 'ios') &&
                existingUser.appVersion &&
                String(existingUser.appVersion).toLowerCase() !== 'web'
            ) {
                updateData.lastMobileAppVersion = existingUser.appVersion;
                updateData.lastMobileVersionCode = Number(existingUser.versionCode) || 0;
                updateData.lastMobileOtaVersion = existingUser.otaVersion || null;
                updateData.lastMobilePlatform = prevPlatform;
                updateData.lastMobileSeenAt = existingUser.lastAppSyncAt || now;
            }
        }

        const user = await User.findByIdAndUpdate(req.user._id, { $set: updateData }, { new: true })
            .select(
                'appVersion versionCode otaVersion appPlatform lastAppSyncAt lastOtaSyncAt lastMobileAppVersion lastMobileVersionCode lastMobileOtaVersion lastMobilePlatform lastMobileSeenAt lastMobileIP mobileInstallations'
            );

        if (global.io && isNativeMobile) {
            global.io.to('admin_presence').emit('admin_mobile_install_update', {
                userId: String(req.user._id),
                lastMobileAppVersion: user.lastMobileAppVersion,
                lastMobileVersionCode: user.lastMobileVersionCode,
                lastMobileOtaVersion: user.lastMobileOtaVersion,
                lastMobilePlatform: user.lastMobilePlatform,
                lastMobileSeenAt: user.lastMobileSeenAt,
                lastMobileIP: user.lastMobileIP,
                mobileInstallations: user.mobileInstallations || [],
            });
        }

        res.json({ success: true, user });
    } catch (err) {
        console.error('sync-version error:', err);
        res.status(500).json({ error: err.message });
    }
});

// @route   POST /api/users/devices/save
// @desc    Explicitly save/register a device when prompted
// @access  Private
router.post('/devices/save', protect, async (req, res) => {
    try {
        const { deviceId, deviceName, deviceType } = req.body;
        if (!deviceId) return res.status(400).json({ message: 'deviceId gereklidir' });

        const user = await User.findById(req.user._id);
        if (!user.registeredDevices) user.registeredDevices = [];

        const incomingIP = getClientIp(req);
        const existingIndex = user.registeredDevices.findIndex(d => d.deviceId === deviceId);

        if (existingIndex >= 0) {
            user.registeredDevices[existingIndex].lastSeenAt = new Date();
            user.registeredDevices[existingIndex].lastIP = incomingIP;
            if (deviceName) user.registeredDevices[existingIndex].deviceName = deviceName;
            if (deviceType) user.registeredDevices[existingIndex].deviceType = deviceType;
        } else {
            user.registeredDevices.push({
                deviceId,
                deviceName: deviceName || 'Bilinmeyen Cihaz',
                deviceType: deviceType || 'web',
                lastIP: incomingIP,
                firstSeenAt: new Date(),
                lastSeenAt: new Date(),
            });
        }

        await user.save();
        res.json({ message: 'Cihaz başarıyla kaydedildi', devices: user.registeredDevices });
    } catch (error) {
        console.error('Save device error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @route   PUT /api/users/devices/:deviceId/rename
// @desc    Rename a registered device
// @access  Private
router.put('/devices/:deviceId/rename', protect, async (req, res) => {
    try {
        const { deviceId } = req.params;
        const { deviceName } = req.body;

        if (!deviceName || !deviceName.trim()) {
            return res.status(400).json({ message: 'Cihaz adı boş olamaz.' });
        }

        const user = await User.findById(req.user._id);
        if (!user.registeredDevices) user.registeredDevices = [];

        const existingIndex = user.registeredDevices.findIndex(d => d.deviceId === deviceId);
        if (existingIndex < 0) {
            return res.status(444).json({ message: 'Cihaz bulunamadı.' });
        }

        user.registeredDevices[existingIndex].deviceName = deviceName.trim();
        await user.save();

        res.json({ message: 'Cihaz adı güncellendi', devices: user.registeredDevices });
    } catch (error) {
        console.error('Rename device error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @route   DELETE /api/users/devices/:deviceId
// @desc    Remove a registered device
// @access  Private
router.delete('/devices/:deviceId', protect, async (req, res) => {
    try {
        const { deviceId } = req.params;
        const user = await User.findById(req.user._id);

        if (!user.registeredDevices) user.registeredDevices = [];

        const targetIdStr = deviceId.toString();
        user.registeredDevices = user.registeredDevices.filter(d => {
            const dId = d.deviceId ? d.deviceId.toString() : '';
            const subId = d._id ? d._id.toString() : '';
            return dId !== targetIdStr && subId !== targetIdStr;
        });
        await user.save();

        logActivity({
            user: user._id,
            username: user.username,
            action: 'SESSION_REVOKE',
            category: 'auth',
            req,
            details: { deviceId }
        });

        res.json({ message: 'Cihaz kaydı silindi', devices: user.registeredDevices });
    } catch (error) {
        console.error('Remove device error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @route   GET /api/users/:username
// @desc    Get user profile by username or ObjectId
// @access  Public (Optional Auth)
router.get('/:username', optionalProtect, async (req, res) => {
    try {
        const identifier = req.params.username;
        const isObjectId = /^[0-9a-fA-F]{24}$/.test(identifier);
        const query = isObjectId ? { $or: [{ _id: identifier }, { username: identifier }] } : { username: identifier };

        const user = await User.findOne(query)
            .select(
                'username profile.displayName profile.bio profile.location profile.website profile.avatar profile.lowResAvatar profile.coverImage followerCount followingCount createdAt settings verificationBadge customBadge joinedPortals following followers followRequests isDeleted isBot isAdmin'
            )
            .populate('joinedPortals', 'name avatar lowResAvatar badges customBadge isVerified privacy members allowedUsers owner admins');

        if (!user || user.isDeleted) {
            return res.status(404).json({ message: 'User not found' });
        }

        const userObj = user.toObject();
        delete userObj.password;
        delete userObj.verificationToken;

        // Run post count and viewer lookup in parallel instead of sequential awaits
        const [postCount, currentUser] = await Promise.all([
            Post.countDocuments({ author: user._id }),
            req.user
                ? User.findById(req.user._id).select('following followers joinedPortals followRequests').lean()
                : Promise.resolve(null),
        ]);
        userObj.postCount = postCount;

        let isOwner = false;
        let isFriend = false;
        let mutualFriends = [];
        let mutualPortals = [];

        if (req.user && currentUser) {
            isOwner = req.user._id.toString() === user._id.toString();

            // Check following status
            userObj.isFollowing = (currentUser.following || []).some(
                (id) => id.toString() === user._id.toString()
            );

            // Check if friend (Mutual follow)
            const isFollowedBy = (user.following || []).some(
                (id) => id.toString() === req.user._id.toString()
            );
            isFriend = userObj.isFollowing && isFollowedBy;

            userObj.isFriend = isFriend;

            if (isFriend) {
                // If they are friends, hasRequested CANNOT be true
                userObj.hasRequested = false;

                // Self-healing: if either side still has a stale followRequest for the other, clear it in the background!
                const userHasStale = (user.followRequests || []).some(id => id.toString() === req.user._id.toString());
                const currentHasStale = (currentUser.followRequests || []).some(id => id.toString() === user._id.toString());
                if (userHasStale || currentHasStale) {
                    User.updateOne({ _id: user._id }, { $pull: { followRequests: req.user._id } }).exec().catch(err => console.error('Self heal user followRequests error:', err));
                    User.updateOne({ _id: req.user._id }, { $pull: { followRequests: user._id } }).exec().catch(err => console.error('Self heal currentUser followRequests error:', err));
                }
            } else {
                userObj.hasRequested =
                    user.followRequests &&
                    user.followRequests.some((id) => id.toString() === req.user._id.toString());
            }

            if (!isOwner) {
                // Calculate TRUE Mutual Friends (friends of currentUser that are also friends of targetUser)
                const myFollowerIdSet = new Set((currentUser.followers || []).map(id => id.toString()));
                const myFriendIds = new Set(
                    (currentUser.following || [])
                        .filter(id => id && myFollowerIdSet.has(id.toString()))
                        .map(id => id.toString())
                );

                const theirFollowerIdSet = new Set((user.followers || []).map(id => id.toString()));
                const theirFriendIds = (user.following || [])
                    .filter(id => id && theirFollowerIdSet.has(id.toString()))
                    .map(id => id.toString());

                const mutualFriendIds = theirFriendIds.filter(
                    id => myFriendIds.has(id) && id !== req.user._id.toString() && id !== user._id.toString()
                );

                if (mutualFriendIds.length > 0) {
                    mutualFriends = await User.find({ _id: { $in: mutualFriendIds }, isDeleted: { $ne: true } })
                        .select('username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge')
                        .limit(20)
                        .lean();
                }

                // Calculate Mutual Portals
                const myPortalIds = (currentUser.joinedPortals || []).map((id) => id.toString());
                const theirPortalIds = (user.joinedPortals || []).filter(Boolean).map((p) =>
                    p._id ? p._id.toString() : p.toString()
                );
                const mutualPortalIds = myPortalIds.filter((id) => theirPortalIds.includes(id));

                if (mutualPortalIds.length > 0) {
                    // Filter from the already populated user.joinedPortals and strip heavy member lists
                    mutualPortals = (user.joinedPortals || [])
                        .filter((p) => p && p._id && mutualPortalIds.includes(p._id.toString()))
                        .map((p) => {
                            const pObj = p.toObject ? p.toObject() : { ...p };
                            delete pObj.members;
                            delete pObj.allowedUsers;
                            delete pObj.admins;
                            return pObj;
                        });
                }
            }
        } else {
            userObj.isFollowing = false;
            userObj.hasRequested = false;
            userObj.isFriend = false;
        }

        userObj.mutualFriends = mutualFriends;
        userObj.mutualFriendsCount = mutualFriends.length;
        userObj.mutualPortals = mutualPortals;
        userObj.mutualPortalsCount = mutualPortals.length;

        // Friendship = mutual follow (both in each other's followers+following)
        // user.followers and user.following are raw ID arrays (not populated here)
        const followerIdSet = new Set(
            (user.followers || []).filter(Boolean).map((id) => id.toString())
        );
        const friendIds = (user.following || []).filter(
            (id) => id && followerIdSet.has(id.toString())
        );

        userObj.friendCount = friendIds.length;

        const dmAccess = computeDmAccess(user, req.user);

        // ─── PRIVATE ACCOUNT GATE ────────────────────────────────────────────────
        // If the account is private AND the viewer is not the owner AND not a friend,
        // return only the minimal public surface. Nothing else leaks.
        const isPrivateAccount = user.settings?.privacy?.isPrivate === true;
        if (isPrivateAccount && !isOwner && !isFriend) {
            return res.json({
                _id: userObj._id,
                username: userObj.username,
                profile: {
                    displayName: userObj.profile?.displayName,
                    bio: null,          // bio hidden for strangers
                    avatar: userObj.profile?.avatar,
                    coverImage: userObj.profile?.coverImage,
                },
                friendCount: friendIds.length,
                friends: [],
                postCount: 0,           // exact count hidden
                verificationBadge: userObj.verificationBadge,
                createdAt: userObj.createdAt,
                isPrivate: true,
                contentLocked: true,
                isFollowing: userObj.isFollowing || false,
                hasRequested: userObj.hasRequested || false,
                isFriend: false,
                isSystemAccount: Boolean(user.isSystemAccount),
                dmSettings: dmAccess.dmSettings,
                canMessage: dmAccess.canMessage,
                dmBlockReason: dmAccess.dmBlockReason,
                settings: { privacy: { isPrivate: true, dmSettings: dmAccess.dmSettings } },
                portals: [],
                portalsHidden: true,
                mutualFriends: [],
                mutualFriendsCount: 0,
                mutualPortals: [],
                mutualPortalsCount: 0,
            });
        }
        // ─────────────────────────────────────────────────────────────────────────

        // Fetch friends list and owned portals in parallel
        const [friendsList, ownedPortals] = await Promise.all([
            friendIds.length > 0
                ? User.find({
                    _id: { $in: friendIds },
                    isDeleted: { $ne: true }
                })
                    .select('username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge')
                    .lean()
                : Promise.resolve([]),
            Portal.find({ owner: user._id })
                .select('name avatar lowResAvatar badges customBadge isVerified privacy members allowedUsers owner admins')
                .lean(),
        ]);
        userObj.friends = friendsList;

        // Privacy Check for Portals
        // Default to public if setting missing
        const portalVisibility = user.settings?.privacy?.portalVisibility || 'public';

        let showPortals = false;
        if (isOwner) {
            showPortals = true;
        } else if (portalVisibility === 'public') {
            showPortals = true;
        } else if (portalVisibility === 'friends' && isFriend) {
            showPortals = true;
        }

        if (!showPortals) {
            userObj.portals = []; // Hide
            userObj.portalsHidden = true;
        } else {
            // Merge joinedPortals and ownedPortals, distinct by _id
            const rawPortals = [...user.joinedPortals].filter(Boolean);

            // Add owned portals if not already present
            ownedPortals.forEach((owned) => {
                if (!rawPortals.some((p) => p && p._id && p._id.toString() === owned._id.toString())) {
                    rawPortals.push(owned);
                }
            });

            // Privacy Filter: Remove 'restricted' portals if viewer doesn't have access
            const viewerId = req.user?._id?.toString();
            const filteredPortals = rawPortals.filter(portal => {
                if (!portal) return false;
                if (portal.privacy !== 'restricted') return true;
                
                // Restricted portal: check if viewer is owner, member, admin, or allowed
                if (!viewerId) return false;
                const isOwner = portal.owner?.toString() === viewerId;
                const isMember = portal.members?.some(m => m.toString() === viewerId);
                const isAdmin = portal.admins?.some(a => a.toString() === viewerId);
                const isAllowed = portal.allowedUsers?.some(u => u.toString() === viewerId);
                
                return isOwner || isMember || isAdmin || isAllowed;
            });

            // Clean up objects for client (remove internal membership lists)
            userObj.portals = filteredPortals.map(p => {
                const pObj = p.toObject ? p.toObject() : { ...p };
                delete pObj.members;
                delete pObj.allowedUsers;
                delete pObj.admins;
                return pObj;
            });
            userObj.portalsHidden = false;
        }

        userObj.dmSettings = dmAccess.dmSettings;
        userObj.canMessage = dmAccess.canMessage;
        userObj.dmBlockReason = dmAccess.dmBlockReason;

        delete userObj.joinedPortals;
        delete userObj.followers;
        delete userObj.following;

        res.json(userObj);
    } catch (error) {
        console.error('Get user error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});


// @route   POST /api/users/me/avatar
// @desc    Upload profile photo
// @access  Private
// @route   POST /api/users/me/avatar
// @desc    Upload profile photo
// @access  Private
router.post(
    '/me/avatar',
    protect,
    (req, res, next) => {
        upload.single('avatar')(req, res, (err) => {
            if (err instanceof multer.MulterError) {
                return res.status(400).json({ message: `Upload error: ${err.message}` });
            } else if (err) {
                return res.status(400).json({ message: err.message });
            }
            next();
        });
    },
    async (req, res) => {
        try {
            const user = await User.findById(req.user._id);

            let targetAvatarKey = null;
            if (req.body.mediaKey) {
                targetAvatarKey = req.body.mediaKey;
            } else if (req.file) {
                targetAvatarKey = req.file;
            }

            if (!targetAvatarKey) {
                return res.status(400).json({ message: 'No file uploaded or mediaKey provided' });
            }

            const prevAvatar = user.profile?.avatar;
            const result = await processAndUploadMultiResAvatars(targetAvatarKey);
            const isGif = Boolean(result.original && /\.gif($|\?)/i.test(result.original));
            user.profile.avatar = result.original;
            user.profile.lowResAvatar = isGif ? '' : result.lowRes;

            if (!Array.isArray(user.profile.avatarHistory)) user.profile.avatarHistory = [];
            if (prevAvatar && !user.profile.avatarHistory.some(h => h.url === prevAvatar)) {
                user.profile.avatarHistory.push({ url: prevAvatar, changedAt: new Date(), changedBy: req.user._id });
            }
            user.profile.avatarHistory.push({ url: result.original, changedAt: new Date(), changedBy: req.user._id });

            await user.save();
            emitUserProfileUpdated(user);

            logActivity({
                user: user._id,
                username: user.username,
                action: 'AVATAR_UPDATE',
                category: 'auth',
                req,
                diff: { before: { avatar: prevAvatar }, after: { avatar: result.original } },
                details: { avatar: result.original }
            });

            res.json({
                message: 'Avatar uploaded successfully',
                avatar: user.profile.avatar,
                lowResAvatar: user.profile.lowResAvatar,
            });

        } catch (error) {
            console.error('Upload avatar error:', error);
            res.status(500).json({ message: 'Server error' });
        }
    }
);

// @route   POST /api/users/me/cover
// @desc    Upload cover image
// @access  Private
router.post(
    '/me/cover',
    protect,
    (req, res, next) => {
        upload.single('cover')(req, res, (err) => {
            if (err instanceof multer.MulterError) {
                return res.status(400).json({ message: `Upload error: ${err.message}` });
            } else if (err) {
                return res.status(400).json({ message: err.message });
            }
            next();
        });
    },
    async (req, res) => {
        try {
            const user = await User.findById(req.user._id);

            const prevCover = user.profile?.coverImage;
            let newCoverUrl = '';
            if (req.body.mediaKey) {
                newCoverUrl = await processAndUploadOptimizedBanner(req.body.mediaKey);
            } else if (req.file) {
                newCoverUrl = await processAndUploadOptimizedBanner(req.file);
            } else {
                return res.status(400).json({ message: 'No file uploaded or mediaKey provided' });
            }

            user.profile.coverImage = newCoverUrl;
            if (!Array.isArray(user.profile.bannerHistory)) user.profile.bannerHistory = [];
            if (prevCover && !user.profile.bannerHistory.some(h => h.url === prevCover)) {
                user.profile.bannerHistory.push({ url: prevCover, changedAt: new Date(), changedBy: req.user._id });
            }
            user.profile.bannerHistory.push({ url: newCoverUrl, changedAt: new Date(), changedBy: req.user._id });

            await user.save();
            emitUserProfileUpdated(user);

            logActivity({
                user: user._id,
                username: user.username,
                action: 'BANNER_UPDATE',
                category: 'auth',
                req,
                diff: { before: { coverImage: prevCover }, after: { coverImage: newCoverUrl } },
                details: { coverImage: newCoverUrl }
            });

            res.json({
                message: 'Cover image uploaded successfully',
                coverImage: user.profile.coverImage,
            });

        } catch (error) {
            console.error('Upload cover error:', error);
            res.status(500).json({ message: 'Server error' });
        }
    }
);

// @route   POST /api/users/me/save/:postId
// @desc    Save/unsave a post
// @access  Private
router.post('/me/save/:postId', protect, mongoIdValidation('postId'), async (req, res) => {
    try {
        const user = await User.findById(req.user._id);
        const postId = req.params.postId;

        // DEBUG: Log status for specific user debugging
        console.log(
            `[SavePost] User: ${user.username}, SavedPosts Type: ${typeof user.savedPosts}, IsArray: ${Array.isArray(user.savedPosts)}`
        );

        // Repair corrupt data: Force ALL arrays to be valid
        if (!Array.isArray(user.savedPosts)) {
            console.log('Repairing savedPosts');
            user.savedPosts = [];
        }
        if (!Array.isArray(user.hiddenPosts)) {
            console.log('Repairing hiddenPosts');
            user.hiddenPosts = [];
        }
        if (!Array.isArray(user.following)) {
            console.log('Repairing following');
            user.following = [];
        }
        if (!Array.isArray(user.followers)) {
            console.log('Repairing followers');
            user.followers = [];
        }

        const isSaved = user.savedPosts.includes(postId);

        if (isSaved) {
            user.savedPosts = user.savedPosts.filter((id) => id.toString() !== postId);
        } else {
            user.savedPosts.push(postId);
        }

        await user.save();

        res.json({
            saved: !isSaved,
            message: isSaved ? 'Post unsaved' : 'Post saved',
        });
    } catch (error) {
        console.error('Save post error:', error);

        if (error.name === 'ValidationError') {
            const messages = Object.values(error.errors).map((val) => val.message);
            return res.status(400).json({ message: 'Validation Error: ' + messages.join(', ') });
        }

        res.status(500).json({ message: 'Server error: ' + error.message });
    }
});

// @route   GET /api/users/me/saved
// @desc    Get saved posts
// @access  Private
router.get('/me/saved', protect, async (req, res) => {
    try {
        const user = await User.findById(req.user._id).populate({
            path: 'savedPosts',
            populate: {
                path: 'author',
                select: 'username profile.displayName profile.avatar',
            },
        });

        res.json(user.savedPosts || []);
    } catch (error) {
        console.error('Get saved posts error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   POST /api/users/me/hide/:postId
// @desc    Hide/unhide a post
// @access  Private
router.post('/me/hide/:postId', protect, mongoIdValidation('postId'), async (req, res) => {
    try {
        const user = await User.findById(req.user._id);
        const postId = req.params.postId;

        if (!user.hiddenPosts) {
            user.hiddenPosts = [];
        }
        const isHidden = user.hiddenPosts.includes(postId);

        if (isHidden) {
            user.hiddenPosts = user.hiddenPosts.filter((id) => id.toString() !== postId);
        } else {
            user.hiddenPosts.push(postId);
        }

        await user.save();

        res.json({
            hidden: !isHidden,
            message: isHidden ? 'Post unhidden' : 'Post hidden',
        });
    } catch (error) {
        console.error('Hide post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   GET /api/users/me/hidden
// @desc    Get hidden post IDs
// @access  Private
router.get('/me/hidden', protect, async (req, res) => {
    try {
        const user = await User.findById(req.user._id).select('hiddenPosts');
        res.json(user.hiddenPosts || []);
    } catch (error) {
        console.error('Get hidden posts error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   GET /api/users/:id/followers
// @desc    Get user followers
// @access  Private
router.get('/:id/followers', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const user = await User.findById(req.params.id).populate(
            'followers',
            'username profile.displayName profile.avatar profile.bio isDeleted'
        );
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Privacy Check
        if (user.settings && user.settings.privacy && user.settings.privacy.isPrivate) {
            const isOwner = req.user._id.toString() === user._id.toString();
            // Check if follower (since followers are populated, check safely)
            const isFollower = user.followers.some(
                (follower) => follower && follower._id && follower._id.toString() === req.user._id.toString()
            );

            if (!isOwner && !isFollower) {
                return res.status(403).json({ message: 'Bu hesap gizli.' });
            }
        }

        res.json(user.followers.filter(f => f && !f.isDeleted));
    } catch (error) {
        console.error('Get followers error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   GET /api/users/:id/following
// @desc    Get user following
// @access  Private
router.get('/:id/following', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const user = await User.findById(req.params.id).populate(
            'following',
            'username profile.displayName profile.avatar profile.bio isDeleted'
        );
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Privacy Check
        if (user.settings && user.settings.privacy && user.settings.privacy.isPrivate) {
            const isOwner = req.user._id.toString() === user._id.toString();
            const isFollower = user.followers.includes(req.user._id); // Check raw followers ID for efficiency?
            // Wait, existing query populates 'following', NOT 'followers'.
            // So user.followers is likely just IDs (if not selected/populated)?
            // Default select includes all fields? No, referencing other schemas.
            // If I verify followership, I should use the User document properly.
            // The `user` object here is fetched with just `findById`, so ALL fields are returned.
            // `followers` field is an array of IDs by default.
            // BUT, I did not populate `followers` in this query! I populated `following`.
            // So `user.followers` IS an array of IDs.

            if (!isOwner && !user.followers.includes(req.user._id)) {
                return res.status(403).json({ message: 'Bu hesap gizli.' });
            }
        }

        res.json(user.following.filter(f => f && !f.isDeleted));
    } catch (error) {
        console.error('Get following error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   PUT /api/users/settings
// @desc    Update user settings (notifications, privacy)
// @access  Private
router.put('/settings', protect, async (req, res) => {
    try {
        const { notifications, privacy, video } = req.body;
        const setPayload = {};

        if (notifications && typeof notifications === 'object') {
            for (const [k, v] of Object.entries(notifications)) {
                if (typeof v === 'boolean' && ALLOWED_NOTIFICATION_PREF_KEYS.has(k)) {
                    setPayload[`settings.notifications.${k}`] = v;
                }
            }
        }

        if (privacy && typeof privacy === 'object') {
            for (const [k, v] of Object.entries(privacy)) {
                if (v !== undefined) {
                    setPayload[`settings.privacy.${k}`] = v;
                }
            }
        }

        if (video && typeof video === 'object') {
            if (['auto', 'performance', 'saver', 'lowest'].includes(video.playbackQuality)) {
                setPayload['settings.video.playbackQuality'] = video.playbackQuality;
            }
            if (['ask', '1080', '720', '360'].includes(video.downloadQuality)) {
                setPayload['settings.video.downloadQuality'] = video.downloadQuality;
            }
            if (['ask', 'mp4', 'original'].includes(video.downloadFormat)) {
                setPayload['settings.video.downloadFormat'] = video.downloadFormat;
            }
            if (video.autoplay === 'on' || video.autoplay === 'off') {
                setPayload['settings.video.autoplay'] = video.autoplay;
            }
        }

        // Atomic $set update prevents VersionError / race overwrites with concurrent sync-version or fcm-token saves
        const updatedUser = await User.findByIdAndUpdate(
            req.user._id,
            Object.keys(setPayload).length > 0 ? { $set: setPayload } : {},
            { new: true }
        ).select('settings');

        if (!updatedUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Handle live real-time showOnlineStatus toggle across cluster & all clients
        if (privacy && typeof privacy.showOnlineStatus === 'boolean') {
            const io = req.app.get('io');
            const strUserId = String(updatedUser._id);
            if (!privacy.showOnlineStatus) {
                if (pubClient) {
                    try {
                        await pubClient.sadd('hidden_user_ids', strUserId);
                        await pubClient.srem('online_user_ids', strUserId);
                    } catch (err) {}
                }
                if (io) {
                    io.emit('user_status_change', { userId: strUserId, status: 'offline', lastActive: new Date() });
                    try {
                        const redisMembers = pubClient ? await pubClient.smembers('online_user_ids') : [];
                        const hiddenMembers = pubClient ? await pubClient.smembers('hidden_user_ids') : [];
                        const hiddenSet = new Set(hiddenMembers.map(String));
                        const filtered = (redisMembers || []).filter(id => !hiddenSet.has(String(id)));
                        io.emit('getOnlineUsers', filtered);
                    } catch (err) {}
                }
            } else {
                if (pubClient) {
                    try {
                        await pubClient.srem('hidden_user_ids', strUserId);
                        await pubClient.sadd('online_user_ids', strUserId);
                    } catch (err) {}
                }
                if (io) {
                    io.emit('user_status_change', { userId: strUserId, status: 'online' });
                    try {
                        const redisMembers = pubClient ? await pubClient.smembers('online_user_ids') : [];
                        io.emit('getOnlineUsers', redisMembers || []);
                    } catch (err) {}
                }
            }
        }

        res.json({ message: 'Settings updated', settings: updatedUser.settings });
    } catch (error) {
        console.error('Update settings error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   PUT /api/users/security-questions
// @desc    Update user security questions
// @access  Private
router.put('/security-questions', protect, async (req, res) => {
    try {
        const { securityAnswers } = req.body;
        if (!securityAnswers || !Array.isArray(securityAnswers) || securityAnswers.length < 2) {
            return res.status(400).json({ message: 'Lütfen en az 2 güvenlik sorusu belirleyin.' });
        }

        // Validate that questions and answers are not empty
        for (const item of securityAnswers) {
            if (!item.question || !item.question.trim() || !item.answer || !item.answer.trim()) {
                return res.status(400).json({ message: 'Tüm sorular ve cevaplar dolu olmalıdır.' });
            }
        }

        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(404).json({ message: 'Kullanıcı bulunamadı.' });
        }

        // Update answers as plain text (so user can view their saved answers in settings)
        const updatedAnswers = securityAnswers.map(item => ({
            question: item.question.trim(),
            answer: item.answer.trim()
        }));
        
        user.securityAnswers = updatedAnswers;
        await user.save();

        logActivity({
            user: user._id,
            username: user.username,
            action: 'SECURITY_QUESTIONS_UPDATE',
            category: 'auth',
            severity: 'warning',
            req,
            details: { count: updatedAnswers.length }
        });

        res.json({ 
            message: 'Güvenlik soruları başarıyla güncellendi.', 
            securityAnswers: updatedAnswers 
        });
    } catch (error) {
        console.error('Update security questions error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});



// @route   PUT /api/users/password
// @desc    Change password
// @access  Private
router.put('/password', protect, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;
        const user = await User.findById(req.user._id);

        if (!user.password && user.googleId) {
            return res.status(400).json({ message: 'Google users cannot change password' });
        }

        const isMatch = await user.comparePassword(currentPassword);
        if (!isMatch) {
            return res.status(400).json({ message: 'Current password is incorrect' });
        }

        user.password = newPassword; // Pre-save hook will hash it
        if (user.isBot) {
            user.botPassword = newPassword;
        }
        await user.save();

        logActivity({
            user: user._id,
            username: user.username,
            action: 'PASSWORD_CHANGE',
            category: 'auth',
            severity: 'warning',
            req
        });

        res.json({ message: 'Password updated successfully' });
    } catch (error) {
        console.error('Change password error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   POST /api/users/request-verification
// @desc    Request verification badge
// @access  Private
router.post('/request-verification', protect, async (req, res) => {
    try {
        const { category } = req.body;

        // Define Categories and their Badges
        const categoryMap = {
            creator: 'blue', // Sanatçı, Fenomen, Gazeteci
            business: 'gold', // Şirket, Marka, STK
            government: 'platinum', // Devlet Yetkilisi, Temsilci
            partner: 'special', // Platform Ortağı
        };

        if (!category || !categoryMap[category]) {
            return res.status(400).json({ message: 'Geçersiz kategori.' });
        }

        const badgeType = categoryMap[category];
        const user = await User.findById(req.user._id);

        if (user.verificationRequest && user.verificationRequest.status === 'pending') {
            return res.status(400).json({ message: 'Zaten bekleyen bir başvurunuz var.' });
        }

        user.verificationRequest = {
            status: 'pending',
            badgeType,
            category,
            requestedAt: new Date(),
        };

        await user.save();

        res.json({ message: 'Başvurunuz alındı.', verificationRequest: user.verificationRequest });
    } catch (error) {
        console.error('Verification request error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   DELETE /api/users/me
// @desc    Delete user account (Soft Delete)
// @access  Private
router.delete('/me', protect, async (req, res) => {
    try {
        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        if (user.username === 'oxypace' || req.user.isTouristAdmin) {
            return res.status(403).json({ message: 'As yetkiliye müdahale edilemez' });
        }

        user.isDeleted = true;
        user.status = 'passive';
        user.deletedAt = new Date();
        user.tokenValidFrom = new Date();
        user.deletionReason = req.body.reason || 'Kullanıcı kendi isteğiyle sildi';
        user.recoveryStatus = 'none';
        await user.save();

        logActivity({
            user: user._id,
            username: user.username,
            action: 'ACCOUNT_DELETE_REQUEST',
            category: 'auth',
            severity: 'critical',
            req,
            details: { reason: user.deletionReason, deletedAt: user.deletedAt }
        });

        res.json({ message: 'Hesabınız silindi ve pasif duruma alındı. Bilgileriniz sistemde güvenle saklanmaktadır.' });
    } catch (error) {
        console.error('Delete account error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   PUT /api/users/portals/reorder
// @desc    Reorder joined portals
// @access  Private
router.put('/portals/reorder', protect, async (req, res) => {
    try {
        const { orderedPortalIds } = req.body;
        
        if (!orderedPortalIds || !Array.isArray(orderedPortalIds)) {
            return res.status(400).json({ message: 'Lütfen geçerli bir sıralama dizisi gönderin.' });
        }

        const [user, ownedPortals] = await Promise.all([
            User.findById(req.user._id),
            Portal.find({ owner: req.user._id }).select('_id')
        ]);

        if (!user) return res.status(404).json({ message: 'User not found' });

        // Check integrity: Allowed IDs are those user joined OR owns
        const currentJoinedStrings = user.joinedPortals.map(id => id ? id.toString() : null).filter(Boolean);
        const ownedIds = ownedPortals.map(p => p._id.toString());
        const allowedIds = [...new Set([...currentJoinedStrings, ...ownedIds])];
        
        const providedStrings = orderedPortalIds.map(id => id ? id.toString() : null).filter(Boolean);
        const isValid = providedStrings.every(id => allowedIds.includes(id));

        if (!isValid) {
            return res.status(400).json({ message: 'Geçersiz sıralama: Veri tutarsızlığı saptandı.' });
        }

        // Keep any IDs that the frontend omitted (e.g. newly joined portals since last fetch) at the end
        const missingIds = currentJoinedStrings.filter(id => !providedStrings.includes(id));
        user.joinedPortals = [...providedStrings, ...missingIds];
        await user.save();

        res.json({ message: 'Sıralama güncellendi', joinedPortals: user.joinedPortals });
    } catch (error) {
        console.error('Reorder portals error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @route   POST /api/users/updatePortalOrder
// @desc    Reorder joined portals (POST version)
// @access  Private
router.post('/updatePortalOrder', protect, async (req, res) => {
    try {
        const { orderedPortalIds } = req.body;
        
        if (!orderedPortalIds || !Array.isArray(orderedPortalIds)) {
            return res.status(400).json({ message: 'Lütfen geçerli bir sıralama dizisi gönderin.' });
        }

        const [user, ownedPortals] = await Promise.all([
            User.findById(req.user._id),
            Portal.find({ owner: req.user._id }).select('_id')
        ]);

        if (!user) return res.status(404).json({ message: 'User not found' });

        const currentJoinedStrings = user.joinedPortals.map(id => id ? id.toString() : null).filter(Boolean);
        const ownedIds = ownedPortals.map(p => p._id.toString());
        const allowedIds = [...new Set([...currentJoinedStrings, ...ownedIds])];
        
        const providedStrings = orderedPortalIds.map(id => id ? id.toString() : null).filter(Boolean);
        const isValid = providedStrings.every(id => allowedIds.includes(id));

        if (!isValid) {
            return res.status(400).json({ message: 'Geçersiz sıralama: Veri tutarsızlığı saptandı.' });
        }

        const missingIds = currentJoinedStrings.filter(id => !providedStrings.includes(id));
        user.joinedPortals = [...providedStrings, ...missingIds];
        await user.save();

        const populatedUser = await User.findById(req.user._id)
            .select('-password -verificationToken')
            .populate('joinedPortals', 'name avatar badges customBadge isVerified privacy members allowedUsers owner admins');

        res.json({ message: 'Sıralama güncellendi', user: populatedUser });
    } catch (error) {
        console.error('Reorder portals POST error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

export default router;
