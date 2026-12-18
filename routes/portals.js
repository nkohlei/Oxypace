import express from 'express';
import mongoose from 'mongoose';
import Portal from '../models/Portal.js';
import Post from '../models/Post.js';
import User from '../models/User.js';
import BotConfig from '../models/BotConfig.js';
import Notification from '../models/Notification.js';
import { constructProxiedUrl } from '../utils/mediaConfig.js';
import { processAndUploadMultiResAvatars, processAndUploadOptimizedBanner, resolveAvatarAndLowRes } from '../utils/avatarOptimizer.js';
import { protect, optionalProtect } from '../middleware/auth.js';
import { mongoIdValidation } from '../middleware/validation.js';
import multer from 'multer';
import upload from '../middleware/upload.js';
import { escapeRegex } from '../utils/security.js';
import { invalidatePortalRuleCache } from '../sockets/voiceHandler.js';
import logActivity from '../utils/auditLogger.js';
import ActivityLog from '../models/ActivityLog.js';
import { sendPushNotification } from '../services/pushService.js';
import { isPushEnabledForUser, isInAppNotificationEnabledForUser, collectUserFcmTokens } from '../utils/notificationPreferences.js';
import { pubClient } from '../sockets/redisAdapter.js';
import { generateBotPassword } from '../utils/botPassword.js';

async function getLiveOnlineUserIdSet() {
    const onlineSet = new Set();
    if (pubClient) {
        try {
            const [rOnline, rHidden] = await Promise.all([
                pubClient.smembers('online_user_ids'),
                pubClient.smembers('hidden_user_ids'),
            ]);
            const hiddenSet = new Set((Array.isArray(rHidden) ? rHidden : []).map(String));
            if (Array.isArray(rOnline)) {
                for (const id of rOnline) {
                    const sId = String(id);
                    if (!hiddenSet.has(sId)) onlineSet.add(sId);
                }
            }
        } catch (err) {
            console.warn('⚠️ [Portals] Redis online_user_ids fetch failed:', err.message);
        }
    }
    return onlineSet;
}

function buildCompactPortalPayload(portalDoc) {
    if (!portalDoc) return null;
    const obj = typeof portalDoc.toObject === 'function' ? portalDoc.toObject() : portalDoc;
    return {
        _id: obj._id,
        name: obj.name,
        description: obj.description,
        privacy: obj.privacy,
        avatar: obj.avatar,
        lowResAvatar: obj.lowResAvatar,
        banner: obj.banner,
        owner: obj.owner,
        admins: obj.admins,
        channels: obj.channels,
        verificationBadge: obj.verificationBadge,
        customBadge: obj.customBadge,
        isOfficial: obj.isOfficial,
        isReadOnly: obj.isReadOnly,
        isNSFW: obj.isNSFW,
        liveRoomSettings: obj.liveRoomSettings,
        location: obj.location,
        showOnMap: obj.showOnMap,
        memberCount: Array.isArray(obj.members) ? obj.members.length : obj.memberCount,
        updatedAt: new Date().toISOString(),
    };
}

function emitPortalSync(portalDoc) {
    if (!global.io || !portalDoc?._id) return;
    const payload = buildCompactPortalPayload(portalDoc);
    if (!payload) return;
    global.io.emit('portal:updated', payload);
}

function emitPortalMembership(userId, portalDoc, action) {
    if (!global.io || !userId || !portalDoc?._id) return;
    const portalIdStr = portalDoc._id.toString();
    const userIdStr = userId.toString();
    const compactPortal = {
        _id: portalDoc._id,
        name: portalDoc.name,
        avatar: portalDoc.avatar,
        lowResAvatar: portalDoc.lowResAvatar,
        privacy: portalDoc.privacy,
        verificationBadge: portalDoc.verificationBadge,
        customBadge: portalDoc.customBadge,
        isOfficial: portalDoc.isOfficial,
    };
    const eventPayload = {
        userId: userIdStr,
        portalId: portalIdStr,
        action,
        portal: compactPortal,
        memberCount: Array.isArray(portalDoc.members) ? portalDoc.members.length : undefined,
        updatedAt: new Date().toISOString(),
    };
    global.io.to(userIdStr).emit('portal:membership_changed', eventPayload);
    global.io.to(`user:${userIdStr}`).emit('portal:membership_changed', eventPayload);
    global.io.to(`portal:${portalIdStr}`).emit('portal:membership_changed', eventPayload);
    global.io.emit('portal:updated', {
        _id: portalDoc._id,
        memberCount: Array.isArray(portalDoc.members) ? portalDoc.members.length : undefined,
        admins: portalDoc.admins,
        updatedAt: eventPayload.updatedAt,
    });
}

/**
 * Foolproof channel query and filter generator for a portal.
 * Guarantees that:
 * 1. Specific channels (Sports, Tech, Announcement, etc.) match only their own posts.
 * 2. The primary / general channel matches its own posts AND any early/legacy/orphan posts
 *    in the portal that do not belong to other specific channels.
 * 3. Both String and BSON ObjectId representations of channel IDs are matched.
 */
function getPortalChannelFilter(portal, channelQuery) {
    if (!portal || !Array.isArray(portal.channels) || portal.channels.length === 0) {
        return null;
    }

    const channelStr = String(channelQuery || '').trim();

    // 1. Find matching channel in portal
    // Try matching by exact ID first
    let targetChannel = portal.channels.find((c) => c._id.toString() === channelStr);

    // If not matched by ID, try matching by exact name (case-insensitive)
    if (!targetChannel && channelStr && channelStr !== 'general' && channelStr !== 'genel') {
        targetChannel = portal.channels.find((c) => c.name.toLowerCase() === channelStr.toLowerCase());
    }

    // Fallback: If not matched or generic query, ALWAYS fallback to primary channel (channels[0])
    if (!targetChannel) {
        targetChannel = portal.channels[0];
    }

    const targetIdStr = targetChannel._id.toString();
    const isPrimary = portal.channels[0]._id.toString() === targetIdStr;

    // Direct identifiers for target channel: ID string, Name, and ObjectId
    const directMatches = [targetIdStr, targetChannel.name];
    try {
        directMatches.push(new mongoose.Types.ObjectId(targetIdStr));
    } catch (e) {}

    // If single channel or primary channel, also capture legacy/generic channel strings
    if (portal.channels.length === 1 || isPrimary) {
        directMatches.push('general', 'genel', '', null);
    }

    if (!isPrimary && portal.channels.length > 1) {
        // Specific secondary channel: matches ONLY its own direct matches
        return {
            targetChannel,
            isPrimary: false,
            filter: { $in: directMatches }
        };
    }

    // Primary / Main channel (portal.channels[0]):
    // Matches its own direct matches AND legacy/orphan posts not belonging to any other channel!
    const otherChannelIdentifiers = [];
    portal.channels.forEach((c) => {
        if (c._id.toString() !== targetIdStr) {
            const otherIdStr = c._id.toString();
            otherChannelIdentifiers.push(otherIdStr);
            try {
                otherChannelIdentifiers.push(new mongoose.Types.ObjectId(otherIdStr));
            } catch (e) {}
            if (c.name) {
                otherChannelIdentifiers.push(c.name);
            }
        }
    });

    return {
        targetChannel,
        isPrimary: true,
        filter: otherChannelIdentifiers.length > 0
            ? { $nin: otherChannelIdentifiers }
            : { $nin: [] }
    };
}

const router = express.Router();

const isVerifiedUserOrAdmin = (user) =>
    Boolean(user && (user.isAdmin || user.isVerified || (user.verificationBadge && user.verificationBadge !== 'none')));

const isVerifiedPortalDoc = (portal) =>
    Boolean(portal && (portal.isVerified || (Array.isArray(portal.badges) && portal.badges.some((b) => b && b !== 'none'))));

// @desc    Create a new portal
// @route   POST /api/portals
// @access  Private
router.post('/', protect, async (req, res) => {
    try {
        const { name, description, privacy, avatar, allowedUsers } = req.body;
        const maxPortalNameLen = isVerifiedUserOrAdmin(req.user) ? 35 : 20;

        if (!name || name.trim().length < 2 || name.trim().length > maxPortalNameLen) {
            return res.status(400).json({ message: `Portal adı 2 ile ${maxPortalNameLen} karakter arasında olmalıdır.` });
        }

        const portalExists = await Portal.findOne({ name: name.trim() });
        if (portalExists) {
            return res.status(400).json({ message: 'Portal name already exists' });
        }

        const portal = await Portal.create({
            name,
            description,
            privacy,
            avatar,
            allowedUsers: allowedUsers || [],
            owner: req.user._id,
            admins: [req.user._id],
            members: [req.user._id],
            channels: [{ name: 'genel', type: 'text' }],
        });

        // Add to user's joined portals
        await User.findByIdAndUpdate(req.user._id, {
            $addToSet: { joinedPortals: portal._id },
        });

        emitPortalMembership(req.user._id, portal, 'joined');

        logActivity({
            user: req.user._id,
            username: req.user.username,
            action: 'PORTAL_CREATE',
            category: 'portal',
            req,
            targetId: portal._id,
            targetType: 'Portal',
            details: { name: portal.name, privacy: portal.privacy }
        });

        res.status(201).json(portal);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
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

// @desc    Get all portals (Search & Popular)
// @route   GET /api/portals
// @access  Public (Optional Auth)
router.get('/', optionalProtect, async (req, res) => {
    try {
        let searchFilter = {};
        const rawKeyword = (req.query.keyword || '').trim();

        if (rawKeyword) {
            const fuzzyPattern = buildFuzzySearchRegex(rawKeyword);
            const tokens = rawKeyword.split(/\s+/).filter(Boolean);

            const searchOr = [
                { name: { $regex: fuzzyPattern, $options: 'i' } },
                { description: { $regex: fuzzyPattern, $options: 'i' } },
            ];

            if (tokens.length > 1) {
                tokens.forEach(tok => {
                    const tokPattern = buildFuzzySearchRegex(tok);
                    searchOr.push({ name: { $regex: tokPattern, $options: 'i' } });
                    searchOr.push({ description: { $regex: tokPattern, $options: 'i' } });
                });
            }

            searchFilter.$or = searchOr;
        }

        // Exclude portals where user is blocked and filter by privacy
        // Also exclude closed and NSFW portals from discovery/search
        searchFilter.isNSFW = { $ne: true };
        searchFilter.status = { $ne: 'closed' }; // Hide closed portals

        if (req.user) {
            searchFilter.blockedUsers = { $ne: req.user._id };
            const privacyCondition = [
                { privacy: 'public' },
                { privacy: 'private' },
                { privacy: 'restricted', members: req.user._id },
                { privacy: 'restricted', allowedUsers: req.user._id }
            ];

            if (searchFilter.$or) {
                searchFilter.$and = [
                    { $or: searchFilter.$or },
                    { $or: privacyCondition }
                ];
                delete searchFilter.$or;
            } else {
                searchFilter.$or = privacyCondition;
            }
        } else {
            searchFilter.privacy = { $in: ['public', 'private'] };
        }

        const portals = await Portal.find(searchFilter)
            .select('name description avatar lowResAvatar banner privacy members joinRequests themeColor badges customBadge isVerified isNSFW status statusReason')
            .populate('members', 'isDeleted')
            .limit(100);

        // Intelligent ranking for search results
        if (rawKeyword) {
            const kLower = rawKeyword.toLowerCase();
            portals.sort((a, b) => {
                const aName = (a.name || '').toLowerCase();
                const bName = (b.name || '').toLowerCase();
                const aDesc = (a.description || '').toLowerCase();
                const bDesc = (b.description || '').toLowerCase();

                const score = (name, desc) => {
                    if (name === kLower) return 100;
                    if (name.startsWith(kLower)) return 80;
                    if (name.includes(kLower)) return 60;
                    if (desc.includes(kLower)) return 40;
                    return 10;
                };

                return score(bName, bDesc) - score(aName, aDesc);
            });
        }

        // Get post counts for all these portals in one aggregation
        const portalIds = portals.map(p => p._id);
        const postCounts = await Post.aggregate([
            { $match: { portal: { $in: portalIds } } },
            { $group: { _id: '$portal', count: { $sum: 1 } } }
        ]);
        const postCountMap = {};
        postCounts.forEach(pc => {
            postCountMap[pc._id.toString()] = pc.count;
        });

        const userId = req.user?._id?.toString();
        const onlineIdSet = await getLiveOnlineUserIdSet();
        const formattedPortals = portals.map((portal) => {
            const portalObj = portal.toObject();
            const activeMembers = (portal.members || []).filter(m => m && !m.isDeleted);
            portalObj.memberCount = activeMembers.length;
            if (portalObj.privacy !== 'private') {
                portalObj.onlineCount = activeMembers.reduce(
                    (acc, m) => acc + (onlineIdSet.has(String(m._id || m)) ? 1 : 0),
                    0
                );
            }
            portalObj.postCount = postCountMap[portal._id.toString()] || 0;

            if (userId) {
                portalObj.isMember = activeMembers.some((m) => m && (m._id || m).toString() === userId);
                portalObj.isRequested = portal.joinRequests?.some((r) => r.toString() === userId);
            }

            // Remove potentially large arrays before sending
            delete portalObj.members;
            delete portalObj.joinRequests;

            return portalObj;
        });

        // Randomize the order (Fisher-Yates Shuffle)
        for (let i = formattedPortals.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [formattedPortals[i], formattedPortals[j]] = [formattedPortals[j], formattedPortals[i]];
        }

        res.json(formattedPortals);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Get Tanitim Showcase Portals (Oxypace Global + Top 3 Popular Non-Bot Non-NSFW Portals)
// @route   GET /api/portals/showcase
// @access  Public / Optional Auth
router.get('/showcase', optionalProtect, async (req, res) => {
    try {
        const userId = req.user?._id?.toString();
        const onlineIdSet = await getLiveOnlineUserIdSet();

        const formatPortalHelper = (portalDoc) => {
            if (!portalDoc) return null;
            const p = portalDoc.toObject ? portalDoc.toObject() : { ...portalDoc };
            const activeMembers = (p.members || []).filter(m => m && !m.isDeleted);
            p.memberCount = activeMembers.length;
            if (p.privacy !== 'private') {
                p.onlineCount = activeMembers.reduce(
                    (acc, m) => acc + (onlineIdSet.has(String(m._id || m)) ? 1 : 0),
                    0
                );
            }
            if (userId) {
                p.isMember = activeMembers.some((m) => m && (m._id || m).toString() === userId);
                p.isRequested = (p.joinRequests || []).some((r) => r.toString() === userId);
            } else {
                p.isMember = false;
                p.isRequested = false;
            }
            delete p.members;
            delete p.joinRequests;
            return p;
        };

        // 1. Fetch Oxypace Global portal
        let globalPortal = await Portal.findOne({
            name: { $regex: /^Oxypace Global$/i },
            status: { $ne: 'closed' }
        })
        .select('name description avatar lowResAvatar banner privacy members joinRequests themeColor badges customBadge isVerified isNSFW status')
        .populate('members', 'isDeleted');

        // Fallback if not named exactly "Oxypace Global"
        if (!globalPortal) {
            globalPortal = await Portal.findOne({
                name: { $not: { $regex: /Tan[ıi]t[ıi]m/i } },
                status: 'active',
                isNSFW: { $ne: true }
            })
            .sort({ 'members.length': -1 })
            .select('name description avatar lowResAvatar banner privacy members joinRequests themeColor badges customBadge isVerified isNSFW status')
            .populate('members', 'isDeleted');
        }

        const excludedIds = [];
        if (globalPortal?._id) excludedIds.push(globalPortal._id);

        // Exclude Tanitim portal itself
        const tanitim = await Portal.findOne({ name: { $regex: /Oxypace Tan[ıi]t[ıi]m/i } }).select('_id');
        if (tanitim?._id) excludedIds.push(tanitim._id);

        // 2. Identify bot user IDs so we strictly exclude bot posts
        const botUsers = await User.find({ isBot: true }).distinct('_id');

        // 3. Count non-bot posts per portal to find the most active/popular portals
        const postActivity = await Post.aggregate([
            {
                $match: {
                    portal: { $nin: excludedIds },
                    author: { $nin: botUsers }
                }
            },
            {
                $group: {
                    _id: '$portal',
                    nonBotPostCount: { $sum: 1 }
                }
            },
            { $sort: { nonBotPostCount: -1 } },
            { $limit: 10 }
        ]);

        const activePortalIds = postActivity.map(item => item._id).filter(Boolean);

        // Fetch portal details for active portals, strictly excluding +18 NSFW
        let topPortals = [];
        if (activePortalIds.length > 0) {
            const fetched = await Portal.find({
                _id: { $in: activePortalIds, $nin: excludedIds },
                isNSFW: { $ne: true },
                status: 'active',
                privacy: { $in: ['public', 'private'] }
            })
            .select('name description avatar lowResAvatar banner privacy members joinRequests themeColor badges customBadge isVerified isNSFW status')
            .populate('members', 'isDeleted');

            topPortals = activePortalIds
                .map(id => fetched.find(p => p._id.toString() === id.toString()))
                .filter(Boolean);
        }

        // If less than 3 portals found by post count, fill remaining from member count
        if (topPortals.length < 3) {
            const alreadySelectedIds = [...excludedIds, ...topPortals.map(p => p._id)];
            const fillPortals = await Portal.find({
                _id: { $nin: alreadySelectedIds },
                isNSFW: { $ne: true },
                status: 'active',
                privacy: { $in: ['public', 'private'] }
            })
            .select('name description avatar lowResAvatar banner privacy members joinRequests themeColor badges customBadge isVerified isNSFW status')
            .populate('members', 'isDeleted')
            .limit(10);

            fillPortals.sort((a, b) => (b.members?.length || 0) - (a.members?.length || 0));

            for (const fp of fillPortals) {
                if (topPortals.length >= 3) break;
                topPortals.push(fp);
            }
        }

        topPortals = topPortals.slice(0, 3);

        const allShowcaseIds = [globalPortal?._id, ...topPortals.map(p => p._id)].filter(Boolean);
        const showcasePostCounts = await Post.aggregate([
            { $match: { portal: { $in: allShowcaseIds } } },
            { $group: { _id: '$portal', count: { $sum: 1 } } }
        ]);
        const showcasePostCountMap = {};
        showcasePostCounts.forEach(pc => {
            showcasePostCountMap[pc._id.toString()] = pc.count;
        });

        const formatWithPostCount = (portalDoc) => {
            if (!portalDoc) return null;
            const res = formatPortalHelper(portalDoc);
            if (res && res._id) {
                res.postCount = showcasePostCountMap[res._id.toString()] || 0;
            }
            return res;
        };

        res.json({
            globalPortal: formatWithPostCount(globalPortal),
            topPortals: topPortals.map(formatWithPostCount)
        });
    } catch (error) {
        console.error('Error fetching showcase portals:', error);
        res.status(500).json({ message: 'Vitrin portalları yüklenemedi' });
    }
});

// @desc    Get portals with location (for 3D map)
// @route   GET /api/portals/map
// @access  Semi-public (members see private portals, blocked users are excluded)
router.get('/map', optionalProtect, async (req, res) => {
    try {
        const userId = req.user?._id;

        // Base filter: must have location set and showOnMap enabled
        const baseFilter = {
            showOnMap: true,
            'location.lat': { $exists: true, $ne: null },
            'location.lng': { $exists: true, $ne: null },
            status: 'active',
        };

        let privacyFilter;
        if (userId) {
            // Logged-in: public + private for all, restricted only if member/allowedUser
            privacyFilter = {
                $or: [
                    { privacy: 'public' },
                    { privacy: 'private' },
                    { privacy: 'restricted', members: userId },
                    { privacy: 'restricted', allowedUsers: userId }
                ],
                // Exclude portals where user is blocked
                blockedUsers: { $ne: userId }
            };
        } else {
            // Anonymous: only public and private (content is locked, but portal is visible)
            privacyFilter = {
                privacy: { $in: ['public', 'private'] }
            };
        }

        const portals = await Portal.find({ ...baseFilter, ...privacyFilter })
            .select('name description avatar banner location showOnMap members')
            .populate('members', 'isDeleted');

        const result = portals.map(p => ({
            _id: p._id,
            name: p.name,
            description: p.description || '',
            avatar: p.avatar || '',
            lowResAvatar: p.lowResAvatar || '',
            banner: p.banner || '',
            lat: p.location.lat,
            lng: p.location.lng,
            label: p.location.label || p.name,
            memberCount: (p.members || []).filter(m => m && !m.isDeleted).length,
        }));

        res.json(result);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});


// @desc    Get portal by ID
// @route   GET /api/portals/:id
// @access  Public
router.get('/:id', optionalProtect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id)
            .populate('owner', 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge isDeleted isBot')
            .populate('admins', 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge isDeleted isBot')
            .populate('members', 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge lastActive isDeleted isBot')
            .populate('allowedUsers', 'username profile.displayName profile.avatar profile.lowResAvatar isDeleted isBot');

        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const userId = req.user?._id?.toString();

        // Access Control: Blocked check
        if (userId && portal.blockedUsers?.includes(userId)) {
            return res.status(403).json({ message: 'Bu portala erişiminiz engellendi.' });
        }

        // Auto-reactivation: if suspension has expired, reactivate portal
        if (portal.status === 'suspended' && portal.suspendedUntil && new Date() >= portal.suspendedUntil) {
            portal.status = 'active';
            portal.statusReason = '';
            portal.suspendedUntil = null;
            await portal.save();
        }

        // Status Check — Block ALL users (including admins/owners) for suspended portals
        if (portal.status && portal.status !== 'active') {
            return res.status(403).json({
                message: portal.status === 'suspended'
                    ? 'Bu portal geçici olarak askıya alınmıştır.'
                    : 'Bu portal kapatılmıştır.',
                portalStatus: portal.status,
                statusReason: portal.statusReason || '',
                suspendedUntil: portal.suspendedUntil || null,
                portalName: portal.name,
                portalAvatar: portal.avatar || ''
            });
        }

        const portalObj = portal.toObject();

        // Oxypace Tanıtım portal never displays bot accounts as members
        if (/^Oxypace Tan[ıi]t[ıi]m$/i.test(String(portalObj.name || '').trim())) {
            portalObj.members = (portalObj.members || []).filter(m => m && !m.isBot && !/@bot\.oxypace\.internal$/i.test(m.email || ''));
        }

        portalObj.humanMemberCount = (portalObj.members || []).filter(m => m && !m.isBot).length;
        portalObj.botMemberCount = (portalObj.members || []).filter(m => m && m.isBot).length;

        // Attach IDs of bots specifically assigned as THIS portal's own Portal Bots
        try {
            const ownBots = await BotConfig.find({ defaultPortal: portal._id }).select('bot').lean();
            portalObj.portalBotIds = ownBots.map((b) => String(b.bot)).filter(Boolean);
        } catch (_) {
            portalObj.portalBotIds = [];
        }

        if (userId) {
            portalObj.members = (portalObj.members || []).filter(Boolean);
        portalObj.admins = (portalObj.admins || []).filter(Boolean);
        portalObj.allowedUsers = (portalObj.allowedUsers || []).filter(Boolean);
        portalObj.isMember = (portal.members || []).some((m) => m && (m._id || m).toString() === userId);
            portalObj.isRequested = portal.joinRequests?.some((r) => r.toString() === userId);
        } else {
            portalObj.isMember = false;
            portalObj.isRequested = false;
        }

        // Non-member visiting a private portal: return card metadata ONLY (zero internal channels, member lists, or alerts)
        if (portal.privacy === 'private' && !portalObj.isMember && !req.user?.isAdmin) {
            portalObj.memberCount = (portalObj.members || []).length;
            portalObj.channels = [];
            portalObj.members = [];
            portalObj.admins = [];
            portalObj.allowedUsers = [];
            portalObj.joinRequests = [];
            portalObj.alerts = [];
        } else if (!portalObj.isMember) {
            // Public/restricted portal non-member: filter out private channels
            portalObj.channels = portalObj.channels.filter((ch) => !ch.isPrivate);
        }

        // --- Alert Auto-Cleanup & Filtering ---
        const now = new Date();
        let alertsDirty = false;

        // Deactivate expired alerts
        if (portal.alerts && portal.alerts.length > 0) {
            portal.alerts.forEach(alert => {
                if (alert.isActive && alert.expiresAt && new Date(alert.expiresAt) <= now) {
                    alert.isActive = false;
                    alertsDirty = true;
                }
            });
            if (alertsDirty) {
                await portal.save();
            }
        }

        // Return only active, non-expired alerts
        // Public portal → show to everyone; Private portal → show only to members
        if (portal.privacy === 'private' && !portalObj.isMember) {
            portalObj.alerts = [];
        } else {
            portalObj.alerts = (portalObj.alerts || []).filter(
                a => a.isActive && new Date(a.expiresAt) > now
            );
        }

        // Single-pass aggregation for portal + per-channel post counts (replaces 1 + N countDocuments scans)
        const channelGroups = await Post.aggregate([
            { $match: { portal: portal._id, isArchived: { $ne: true } } },
            { $group: { _id: '$channel', count: { $sum: 1 } } }
        ]);

        let totalPortalPosts = 0;
        const rawChannelMap = new Map();
        for (const row of channelGroups) {
            const c = row.count || 0;
            totalPortalPosts += c;
            const key = row._id == null ? '' : String(row._id);
            rawChannelMap.set(key, (rawChannelMap.get(key) || 0) + c);
        }
        portalObj.postCount = totalPortalPosts;

        if (portalObj.channels && Array.isArray(portalObj.channels) && portalObj.channels.length > 0) {
            let secondarySum = 0;
            const computedCounts = portalObj.channels.map((ch, idx) => {
                if (idx === 0) return 0; // Primary channel computed as remainder below
                const chIdStr = String(ch._id);
                const chNameLower = String(ch.name || '').toLowerCase();
                let count = 0;
                for (const [k, v] of rawChannelMap.entries()) {
                    if (k === chIdStr || (chNameLower && k.toLowerCase() === chNameLower)) {
                        count += v;
                    }
                }
                secondarySum += count;
                return count;
            });
            computedCounts[0] = Math.max(0, totalPortalPosts - secondarySum);

            portalObj.channels = portalObj.channels.map((ch, idx) => {
                const chObj = ch && ch.toObject ? ch.toObject() : { ...ch };
                chObj.postCount = computedCounts[idx] || 0;
                return chObj;
            });
        }

        res.json(portalObj);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Get posts for a specific portal
// @route   GET /api/portals/:id/posts
// @access  Public (if public portal) / Private (if private)
router.get('/:id/posts', optionalProtect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portalId = req.params.id;
        const channel = req.query.channel || 'general';

        const portal = await Portal.findById(portalId);
        if (!portal) {
            return res.status(404).json({ message: 'Portal bulunamadı' });
        }

        // Privacy Check
        const userId = req.user?._id;

        // Block check
        if (userId && portal.blockedUsers?.includes(userId)) {
            return res.status(403).json({ message: 'Bu portala erişiminiz engellendi.' });
        }

        // Auto-reactivation for expired suspensions
        if (portal.status === 'suspended' && portal.suspendedUntil && new Date() >= portal.suspendedUntil) {
            portal.status = 'active';
            portal.statusReason = '';
            portal.suspendedUntil = null;
            await portal.save();
        }

        // Status Check (Freeze Content)
        if (portal.status && portal.status !== 'active') {
            return res.status(403).json({ message: 'Portal aktif değil.' });
        }

        if (portal.privacy === 'private') {
            let isMember = userId && portal.members.some((m) => m.toString() === userId.toString());

            // Self-Healing: Check if user has this portal in joinedPortals but is missing from portal.members
            if (!isMember && userId) {
                const user = await User.findById(userId);
                if (user && user.joinedPortals.includes(portalId)) {
                    console.log(`Self-healing membership for user ${userId} in portal ${portalId}`);
                    // Repair: Add to portal members
                    portal.members.push(userId);
                    await portal.save();
                    isMember = true;
                }
            }

            if (!isMember) {
                return res
                    .status(403)
                    .json({ message: 'Bu portal gizlidir. İçeriği görmek için üye olmalısınız.' });
            }
        }

        const query = { 
            portal: portalId, 
            isArchived: { $ne: true },
            $or: [
                { isProcessing: { $ne: true } },
                ...(userId ? [{ author: userId }] : [])
            ]
        };

        // Channel Filtering Logic: Use unified getPortalChannelFilter
        const channelFilterInfo = getPortalChannelFilter(portal, channel);
        if (!channelFilterInfo) {
            return res.json([]);
        }

        const targetChannel = channelFilterInfo.targetChannel;
        query.channel = channelFilterInfo.filter;

        // Pagination
        const limit = parseInt(req.query.limit) || 10;
        const before = req.query.before;

        if (before) {
            query.createdAt = { $lt: new Date(before) };
            query.isPinned = { $ne: true };
        }

        const sortOptions = before
            ? { createdAt: -1 }
            : { isPinned: -1, pinnedAt: -1, createdAt: -1 };

        const [posts, totalChannelPosts] = await Promise.all([
            Post.find(query)
                .populate('author', 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge isDeleted')
                .populate({
                    path: 'promotedPortal',
                    select: 'name description avatar lowResAvatar banner privacy members joinRequests themeColor badges customBadge isVerified isNSFW status'
                })
                .populate({
                    path: 'quotedPost',
                    populate: [
                        { path: 'author', select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge settings.privacy isDeleted' },
                        { path: 'portal', select: 'name avatar lowResAvatar privacy members blockedUsers allowedUsers badges customBadge isVerified' },
                        {
                            path: 'quotedPost',
                            populate: [
                                { path: 'author', select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge settings.privacy isDeleted' },
                                { path: 'portal', select: 'name avatar lowResAvatar privacy members blockedUsers allowedUsers badges customBadge isVerified' }
                            ]
                        }
                    ]
                })
                .sort(sortOptions)
                .limit(limit)
                .lean(),
            !before ? Post.countDocuments({
                portal: portalId,
                isArchived: { $ne: true },
                channel: query.channel
            }) : Promise.resolve(null)
        ]);

        // Format and filter promoted portals (+18 NSFW filter enforced)
        const userIdStr = userId?.toString();
        posts.forEach((p) => {
            if (p.promotedPortal) {
                if (p.promotedPortal.isNSFW) {
                    p.promotedPortal = null;
                } else {
                    const members = p.promotedPortal.members || [];
                    p.promotedPortal.memberCount = members.length;
                    if (userIdStr) {
                        p.promotedPortal.isMember = members.some(
                            (m) => (m._id || m).toString() === userIdStr
                        );
                        p.promotedPortal.isRequested = (p.promotedPortal.joinRequests || []).some(
                            (r) => (r._id || r).toString() === userIdStr
                        );
                    } else {
                        p.promotedPortal.isMember = false;
                        p.promotedPortal.isRequested = false;
                    }
                    delete p.promotedPortal.members;
                    delete p.promotedPortal.joinRequests;
                }
            }
        });

        // --- PERSISTENT NOTIFICATION SYNC (Fix for Critical Bug 1) ---
        // When a user successfully fetches posts for a specific channel, mark those notifications as read.
        // In Ghost Mode, skip this entirely so target user's notification badges and unread dots remain untouched.
        if (userId && targetChannel && !req.user?.isGhost) {
            const channelId = targetChannel._id.toString();
            // Fire and forget (async) to avoid delaying the response
            Notification.updateMany(
                { 
                    recipient: userId, 
                    portal: portalId, 
                    channel: channelId, 
                    read: false 
                },
                { $set: { read: true } }
            ).catch(err => console.error('Error marking notifications as read on GET:', err));
        }

        const activePosts = posts;
        if (totalChannelPosts !== null && totalChannelPosts !== undefined) {
            res.set('X-Total-Count', totalChannelPosts.toString());
            res.set('Access-Control-Expose-Headers', 'X-Total-Count');
        }
        res.json(activePosts);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Join a portal
// @route   POST /api/portals/:id/join
// @access  Private
router.post('/:id/join', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal bulunamadı' });
        }

        if (portal.members.some((m) => m.toString() === req.user._id.toString())) {
            return res.status(400).json({ message: 'Zaten üyesiniz' });
        }

        // Restricted Mode Check
        if (portal.privacy === 'restricted') {
            const isAllowed = portal.allowedUsers?.some(
                (u) => u.toString() === req.user._id.toString()
            );
            if (!isAllowed) {
                return res
                    .status(403)
                    .json({ message: 'Bu portala erişim izniniz yok (Kısıtlı Erişim).' });
            }
            // If allowed, fall through to join immediately (like public)
        }

        if (portal.blockedUsers?.includes(req.user._id)) {
            return res.status(403).json({ message: 'Bu portaldan engellendiniz.' });
        }

        if (portal.status && portal.status !== 'active') {
            return res.status(403).json({ message: 'Bu portal şu anda üye kabul etmiyor.' });
        }

        if (portal.privacy === 'private') {
            // Check if already requested
            if (
                portal.joinRequests &&
                portal.joinRequests.some((r) => r.toString() === req.user._id.toString())
            ) {
                return res.status(400).json({ message: 'Zaten üyelik isteği gönderdiniz' });
            }

            portal.joinRequests.push(req.user._id);
            await portal.save();

            // Notify portal owner & admins (in-app + live socket badge + FCM device push)
            try {
                const adminIdSet = new Set();
                if (portal.owner) adminIdSet.add(String(portal.owner));
                (portal.admins || []).forEach((a) => {
                    if (a) adminIdSet.add(String(a));
                });
                adminIdSet.delete(String(req.user._id));
                const recipientIds = Array.from(adminIdSet);

                const requesterName = req.user.profile?.displayName || req.user.username || 'Bir kullanıcı';
                const notifBody = `${requesterName} (@${req.user.username}) "${portal.name}" portalına üyelik isteği gönderdi.`;

                const io = req.app.get('io');
                if (io) {
                    io.to(`portal:${portal._id}`).emit('portal_updated', {
                        _id: portal._id,
                        joinRequests: portal.joinRequests,
                    });
                }

                if (recipientIds.length > 0) {
                    const admins = await User.find({ _id: { $in: recipientIds } })
                        .select('_id fcmTokens fcmToken settings portalNotificationSettings');

                    const pushTokens = [];
                    for (const adm of admins) {
                        if (isInAppNotificationEnabledForUser(adm, 'portal_join_request')) {
                            const createdNotif = await Notification.create({
                                recipient: adm._id,
                                sender: req.user._id,
                                type: 'system',
                                content: notifBody,
                                link: `/portal/${portal._id}`,
                                skipPush: true, // Prevent duplicate push; rich push sent below
                            });
                            if (io) {
                                io.to(String(adm._id)).emit('new_notification', createdNotif);
                            }
                        }

                        const pushEnabled = isPushEnabledForUser(adm, 'portal_join_request');
                        const portalPref = (adm.portalNotificationSettings || []).find(
                            (s) => s.portal && String(s.portal) === String(portal._id)
                        );
                        if (pushEnabled && !portalPref?.isAllMuted) {
                            pushTokens.push(...collectUserFcmTokens(adm));
                        }
                    }

                    const uniqueTokens = [...new Set(pushTokens)];
                    if (uniqueTokens.length > 0) {
                        sendPushNotification(uniqueTokens, {
                            title: `${portal.name} • Üyelik İsteği`,
                            body: notifBody,
                            data: {
                                type: 'portal_join_request',
                                portalId: String(portal._id),
                                requesterId: String(req.user._id),
                                route: `/portal/${portal._id}`,
                                avatar: req.user.profile?.lowResAvatar || req.user.profile?.avatar || portal.lowResAvatar || portal.avatar || '',
                            },
                        }).catch((e) => console.warn('Join request push failed:', e?.message));
                    }
                }
            } catch (notifyErr) {
                console.warn('Join request notification error:', notifyErr?.message);
            }

            return res.json({ message: 'Üyelik isteğiniz gönderildi', status: 'requested' });
        }

        // Public portal: Join immediately
        portal.members.push(req.user._id);
        portal.memberJoinDates = (portal.memberJoinDates || []).filter(
            (entry) => String(entry.user) !== String(req.user._id)
        );
        portal.memberJoinDates.push({ user: req.user._id, joinedAt: new Date() });
        await portal.save();

        await User.findByIdAndUpdate(req.user._id, {
            $addToSet: { joinedPortals: portal._id },
        });

        emitPortalMembership(req.user._id, portal, 'joined');

        logActivity({
            user: req.user,
            action: 'PORTAL_JOIN',
            category: 'portal',
            portal: portal._id,
            portalName: portal.name,
            req,
            details: { username: req.user.username }
        });

        res.json({ message: 'Portala başarıyla katıldınız', status: 'joined' });
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Leave a portal
// @route   POST /api/portals/:id/leave
// @access  Private
router.post('/:id/leave', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        // Prevent owner from leaving without transferring ownership (simplified: owner can't leave)
        if (portal.owner.toString() === req.user._id.toString()) {
            return res
                .status(400)
                .json({ message: 'Owner cannot leave the portal. Transfer ownership first.' });
        }

        portal.members = portal.members.filter(
            (memberId) => memberId.toString() !== req.user._id.toString()
        );
        portal.admins = (portal.admins || []).filter(
            (adminId) => adminId.toString() !== req.user._id.toString()
        );
        await portal.save();

        await User.findByIdAndUpdate(req.user._id, {
            $pull: { joinedPortals: portal._id },
        });

        emitPortalMembership(req.user._id, portal, 'left');

        logActivity({
            user: req.user,
            action: 'PORTAL_LEAVE',
            category: 'portal',
            portal: portal._id,
            portalName: portal.name,
            req,
            details: { username: req.user.username }
        });

        res.json({ message: 'Left portal successfully' });
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

router.put('/:id', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const { name, description, privacy, allowedUsers, location, showOnMap, liveRoomSettings, isReadOnly, isNSFW } = req.body;
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isAdmin = isOwner || (Array.isArray(portal.admins) && portal.admins.some(a => a.toString() === req.user._id.toString()));

        if (!isAdmin) {
            return res.status(403).json({ message: 'Not authorized to update this portal' });
        }

        if (name !== undefined) {
            const trimmedName = name.trim();
            const maxPortalNameLen = (isVerifiedPortalDoc(portal) || isVerifiedUserOrAdmin(req.user)) ? 35 : 20;
            if (trimmedName.length < 2 || trimmedName.length > maxPortalNameLen) {
                return res.status(400).json({ message: `Portal adı 2 ile ${maxPortalNameLen} karakter arasında olmalıdır.` });
            }
            portal.name = trimmedName;
        }
        portal.description = description || portal.description;
        portal.privacy = privacy || portal.privacy;
        if (allowedUsers) {
            portal.allowedUsers = allowedUsers;
        }
        if (location !== undefined) {
            portal.location = location;
        }
        if (showOnMap !== undefined) {
            portal.showOnMap = showOnMap;
        }
        if (isReadOnly !== undefined) {
            portal.isReadOnly = Boolean(isReadOnly);
        }
        if (isNSFW !== undefined) {
            portal.isNSFW = Boolean(isNSFW);
        }
        if (liveRoomSettings !== undefined) {
            portal.liveRoomSettings = {
                ...(portal.liveRoomSettings?.toObject?.() || portal.liveRoomSettings || {}),
                ...liveRoomSettings
            };
            try {
                invalidatePortalRuleCache(portal._id.toString());
            } catch (err) {
                console.error('[Portal] invalidatePortalRuleCache failed:', err.message);
            }
            try {
                const io = req.app.get('io');
                if (io) {
                    io.to(`portal:${portal._id.toString()}`).emit('voice:consensus-rule-updated', {
                        portalId: portal._id.toString(),
                        consensusRule: portal.liveRoomSettings?.watchPartyConsensusRule || 'all'
                    });
                }
            } catch (err) {
                console.error('[Portal] emit consensus-rule-updated failed:', err.message);
            }
        }

        await portal.save();

        // Repopulate owner for frontend consistency
        await portal.populate('owner', 'username profile.displayName profile.avatar profile.lowResAvatar isDeleted');
        await portal.populate('allowedUsers', 'username profile.displayName profile.avatar profile.lowResAvatar isDeleted');

        emitPortalSync(portal);

        res.json(portal);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Upload portal avatar
// @route   POST /api/portals/:id/avatar
// @access  Private (Owner only)
router.post('/:id/avatar', protect, mongoIdValidation('id'), upload.single('avatar'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);
        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        if (portal.owner.toString() !== req.user._id.toString()) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        let targetAvatarKey = null;
        if (req.body.mediaKey) {
            targetAvatarKey = req.body.mediaKey;
        } else if (req.file) {
            targetAvatarKey = req.file;
        }

        if (!targetAvatarKey) {
            return res.status(400).json({ message: 'No file uploaded or mediaKey provided' });
        }

        const prevAvatar = portal.avatar;
        const result = await processAndUploadMultiResAvatars(targetAvatarKey);
        const isGif = Boolean(result.original && /\.gif($|\?)/i.test(result.original));
        portal.avatar = result.original;
        portal.lowResAvatar = isGif ? '' : result.lowRes;

        if (!Array.isArray(portal.avatarHistory)) portal.avatarHistory = [];
        if (prevAvatar && !portal.avatarHistory.some(h => h.url === prevAvatar)) {
            portal.avatarHistory.push({ url: prevAvatar, changedAt: new Date(), changedBy: req.user._id });
        }
        portal.avatarHistory.push({ url: result.original, changedAt: new Date(), changedBy: req.user._id });

        await portal.save();
        await portal.populate('owner', 'username profile.displayName profile.avatar profile.lowResAvatar isDeleted');

        emitPortalSync(portal);

        logActivity({
            user: req.user._id,
            username: req.user.username,
            action: 'PORTAL_AVATAR_UPDATE',
            category: 'portal',
            portal: portal._id,
            portalName: portal.name,
            req,
            diff: { before: { avatar: prevAvatar }, after: { avatar: result.original } },
            details: { portalName: portal.name, avatar: result.original }
        });

        res.json(portal);

    } catch (error) {
        console.error('Avatar upload error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @desc    Remove portal avatar (reset to default portal avatar)
// @route   DELETE /api/portals/:id/avatar
// @access  Private (Owner only)
router.delete('/:id/avatar', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);
        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        if (portal.owner.toString() !== req.user._id.toString()) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        const prevAvatar = portal.avatar;
        portal.avatar = '/defaults/default-portal-avatar.svg';
        portal.lowResAvatar = '';

        await portal.save();
        await portal.populate('owner', 'username profile.displayName profile.avatar profile.lowResAvatar isDeleted');

        emitPortalSync(portal);

        logActivity({
            user: req.user._id,
            username: req.user.username,
            action: 'PORTAL_AVATAR_REMOVE',
            category: 'portal',
            portal: portal._id,
            portalName: portal.name,
            req,
            diff: { before: { avatar: prevAvatar }, after: { avatar: portal.avatar } },
            details: { portalName: portal.name }
        });

        res.json(portal);
    } catch (error) {
        console.error('Avatar remove error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @desc    Upload portal banner
// @route   POST /api/portals/:id/banner
// @access  Private (Owner only)
router.post('/:id/banner', protect, mongoIdValidation('id'), upload.single('banner'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);
        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        if (portal.owner.toString() !== req.user._id.toString()) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        const prevBanner = portal.banner;
        let newBannerUrl = '';
        if (req.body.mediaKey) {
            newBannerUrl = await processAndUploadOptimizedBanner(req.body.mediaKey);
        } else if (req.file) {
            newBannerUrl = await processAndUploadOptimizedBanner(req.file);
        } else {
            return res.status(400).json({ message: 'No file uploaded or mediaKey provided' });
        }

        portal.banner = newBannerUrl;
        if (!Array.isArray(portal.bannerHistory)) portal.bannerHistory = [];
        if (prevBanner && !portal.bannerHistory.some(h => h.url === prevBanner)) {
            portal.bannerHistory.push({ url: prevBanner, changedAt: new Date(), changedBy: req.user._id });
        }
        portal.bannerHistory.push({ url: newBannerUrl, changedAt: new Date(), changedBy: req.user._id });

        await portal.save();
        await portal.populate('owner', 'username profile.displayName profile.avatar isDeleted');

        emitPortalSync(portal);

        logActivity({
            user: req.user._id,
            username: req.user.username,
            action: 'PORTAL_BANNER_UPDATE',
            category: 'portal',
            portal: portal._id,
            portalName: portal.name,
            req,
            diff: { before: { banner: prevBanner }, after: { banner: newBannerUrl } },
            details: { portalName: portal.name, banner: newBannerUrl }
        });

        res.json(portal);

    } catch (error) {
        console.error('Banner upload error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @desc    Remove portal banner
// @route   DELETE /api/portals/:id/banner
// @access  Private (Owner only)
router.delete('/:id/banner', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);
        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        if (portal.owner.toString() !== req.user._id.toString()) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        const prevBanner = portal.banner;
        portal.banner = '';

        await portal.save();
        await portal.populate('owner', 'username profile.displayName profile.avatar isDeleted');

        emitPortalSync(portal);

        logActivity({
            user: req.user._id,
            username: req.user.username,
            action: 'PORTAL_BANNER_REMOVE',
            category: 'portal',
            portal: portal._id,
            portalName: portal.name,
            req,
            diff: { before: { banner: prevBanner }, after: { banner: '' } },
            details: { portalName: portal.name }
        });

        res.json(portal);
    } catch (error) {
        console.error('Banner remove error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// --- Channel Management ---

// @desc    Add a channel
// @route   POST /api/portals/:id/channels
// @access  Private (Owner/Admin)
router.post('/:id/channels', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const { name, type, roomMode } = req.body;
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        // Authorization: Owner or Admin or Site Admin
        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isAdmin = portal.admins.includes(req.user._id);

        if (!isOwner && !isAdmin && !req.user.isAdmin) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        if (!name || typeof name !== 'string' || !name.trim()) {
            return res.status(400).json({ message: 'Kanal adı gereklidir' });
        }
        const trimmedName = name.trim();
        if (trimmedName.length > 20) {
            return res.status(400).json({ message: 'Kanal adı en fazla 20 karakter olabilir' });
        }

        const channelData = { name: trimmedName };
        if (type && ['text', 'voice', 'conference', 'image'].includes(type)) {
            channelData.type = type;
        }
        if (roomMode && ['free', 'stage'].includes(roomMode)) {
            channelData.roomMode = roomMode;
        }
        // Conference channels default to 'stage' mode
        if (type === 'conference' && !roomMode) {
            channelData.roomMode = 'stage';
        }

        portal.channels.push(channelData);
        await portal.save();
        emitPortalSync(portal);

        logActivity({
            user: req.user,
            action: 'CHANNEL_CREATE',
            category: 'portal',
            portal: portal._id,
            portalName: portal.name,
            channel: trimmedName,
            req,
            details: { name: trimmedName, type: channelData.type || 'text', roomMode: channelData.roomMode || 'free' }
        });

        res.json(portal.channels);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Delete a channel
// @route   DELETE /api/portals/:id/channels/:channelId
// @access  Private (Owner/Admin)
router.delete('/:id/channels/:channelId', protect, mongoIdValidation('id'), mongoIdValidation('channelId'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);
        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isAdmin = portal.admins.includes(req.user._id);

        if (!isOwner && !isAdmin && !req.user.isAdmin) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        portal.channels = portal.channels.filter(
            (ch) => ch._id.toString() !== req.params.channelId
        );
        await portal.save();
        emitPortalSync(portal);

        logActivity({
            user: req.user,
            action: 'CHANNEL_DELETE',
            category: 'portal',
            severity: 'warning',
            portal: portal._id,
            portalName: portal.name,
            targetId: req.params.channelId,
            req,
            details: { channelId: req.params.channelId }
        });

        try {
            const fallbackChannelId = portal.channels[0] ? portal.channels[0]._id.toString() : 'general';
            await BotConfig.updateMany(
                { defaultPortal: portal._id, defaultChannel: req.params.channelId },
                { $set: { defaultChannel: fallbackChannelId } }
            );
        } catch (botErr) {
            console.error('Error syncing BotConfig on channel deletion:', botErr);
        }

        res.json(portal.channels);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Reorder channels
// @route   PUT /api/portals/:id/channels/reorder
// @access  Private (Owner/Admin)
router.put('/:id/channels/reorder', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const { orderedIds } = req.body;
        const portal = await Portal.findById(req.params.id);
        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isAdmin = portal.admins.includes(req.user._id);

        if (!isOwner && !isAdmin && !req.user.isAdmin) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        // Update order for each channel
        if (Array.isArray(orderedIds)) {
            orderedIds.forEach((id, index) => {
                const channel = portal.channels.id(id);
                if (channel) {
                    channel.order = index;
                }
            });
        }

        await portal.save();
        emitPortalSync(portal);
        res.json(portal.channels);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Update a channel
// @route   PUT /api/portals/:id/channels/:channelId
// @access  Private (Owner/Admin)
router.put('/:id/channels/:channelId', protect, mongoIdValidation('id'), mongoIdValidation('channelId'), async (req, res) => {
    try {
        const { name, isPrivate, type, description, isReadOnly, defaultNotificationsEnabled, maxParticipants, roomMode } = req.body;
        const portal = await Portal.findById(req.params.id);
        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isAdmin = portal.admins.includes(req.user._id);

        if (!isOwner && !isAdmin && !req.user.isAdmin) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        const channel = portal.channels.id(req.params.channelId);
        if (!channel) {
            return res.status(404).json({ message: 'Channel not found' });
        }

        if (name !== undefined) {
            if (typeof name !== 'string' || !name.trim()) {
                return res.status(400).json({ message: 'Kanal adı gereklidir' });
            }
            const trimmedName = name.trim();
            if (trimmedName.length > 20) {
                return res.status(400).json({ message: 'Kanal adı en fazla 20 karakter olabilir' });
            }
            const oldName = channel.name;
            channel.name = trimmedName;

            try {
                // 1. Re-bind all existing posts in this portal that were tagged with old name or channelId to the permanent channelId
                const Post = (await import('../models/Post.js')).default;
                await Post.updateMany(
                    { portal: portal._id, channel: { $in: [oldName, req.params.channelId] } },
                    { $set: { channel: req.params.channelId } }
                );

                // 2. Ensure any bot targeting this channel points directly to channel ID
                await BotConfig.updateMany(
                    { defaultPortal: portal._id, defaultChannel: { $in: [oldName, req.params.channelId, 'general', 'genel'] } },
                    { $set: { defaultChannel: req.params.channelId } }
                );
            } catch (botErr) {
                console.error('Error syncing Post and BotConfig on channel rename:', botErr);
            }
        }
        if (isPrivate !== undefined) {
            channel.isPrivate = Boolean(isPrivate);
        }
        if (isReadOnly !== undefined) {
            channel.isReadOnly = Boolean(isReadOnly);
        }
        if (defaultNotificationsEnabled !== undefined) {
            channel.defaultNotificationsEnabled = Boolean(defaultNotificationsEnabled);
        }
        if (description !== undefined && typeof description === 'string') {
            channel.description = description.trim().slice(0, 200);
        }
        if (maxParticipants !== undefined) {
            const parsedMax = parseInt(maxParticipants, 10);
            if (!Number.isNaN(parsedMax)) {
                channel.maxParticipants = Math.max(2, Math.min(100, parsedMax));
            }
        }
        if (type && ['text', 'voice', 'conference', 'image'].includes(type)) {
            channel.type = type;
            // Defaults for specific types
            if (type === 'conference' && !roomMode) channel.roomMode = 'stage';
            if (type === 'voice' && !roomMode) channel.roomMode = 'free';
        }
        if (roomMode && ['free', 'stage'].includes(roomMode)) {
            channel.roomMode = roomMode;
        }

        await portal.save();
        emitPortalSync(portal);
        res.json(portal.channels);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// --- Member & Role Management ---

// @desc    Link/Unlink Admin (Er Yönetici Atama/Alma)
// @route   POST /api/portals/:id/roles
// @access  Private (Owner Only - As Yönetici)
router.post('/:id/roles', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const { userId, action } = req.body; // action: 'promote' or 'demote'
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        // Only Owner (As Yönetici) can manage roles
        if (portal.owner.toString() !== req.user._id.toString()) {
            return res
                .status(403)
                .json({ message: 'Only the Owner (As Yönetici) can manage roles' });
        }

        if (action === 'promote') {
            if (!portal.admins.includes(userId)) {
                portal.admins.push(userId);
            }
        } else if (action === 'demote') {
            portal.admins = portal.admins.filter((id) => id.toString() !== userId);
        }

        await portal.save();
        emitPortalSync(portal);
        // Return full member details to look reactive
        await portal.populate('admins', 'username profile.displayName profile.avatar profile.lowResAvatar isDeleted');
        res.json(portal.admins);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Kick Member
// @route   POST /api/portals/:id/kick
// @access  Private (Owner/Admin)
router.post('/:id/kick', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const { userId } = req.body;
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isAdmin = portal.admins.includes(req.user._id);

        // Target user check
        if (portal.owner.toString() === userId) {
            return res.status(400).json({ message: 'Cannot kick the owner' });
        }

        // Permissions logic
        if (!isOwner && !isAdmin) {
            return res.status(403).json({ message: 'Not authorized' });
        }
        // Admin cannot kick another admin (Only Owner can)
        if (isAdmin && portal.admins.includes(userId) && !isOwner) {
            return res.status(403).json({ message: 'Admins cannot kick other admins' });
        }

        // Remove from members and admins
        portal.members = portal.members.filter((id) => id.toString() !== userId);
        portal.admins = portal.admins.filter((id) => id.toString() !== userId);

        await portal.save();

        // Remove from user's joined list
        await User.findByIdAndUpdate(userId, {
            $pull: { joinedPortals: portal._id },
        });

        emitPortalMembership(userId, portal, 'left');

        res.json({ message: 'User kicked', userId });
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Block User
// @route   POST /api/portals/:id/block
// @access  Private (Owner/Admin)
router.post('/:id/block', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const { userId } = req.body;
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isAdmin = portal.admins.includes(req.user._id);

        if (!isOwner && !isAdmin) {
            return res.status(403).json({ message: 'Not authorized' });
        }
        if (portal.owner.toString() === userId) {
            return res.status(400).json({ message: 'Cannot block owner' });
        }

        // Remove from members/admins/requests
        portal.members = portal.members.filter((id) => id.toString() !== userId);
        portal.admins = portal.admins.filter((id) => id.toString() !== userId);
        portal.joinRequests = portal.joinRequests.filter((id) => id.toString() !== userId);

        // Add to blocked
        if (!portal.blockedUsers.includes(userId)) {
            portal.blockedUsers.push(userId);
        }

        await portal.save();

        // Remove from user's joined list
        await User.findByIdAndUpdate(userId, {
            $pull: { joinedPortals: portal._id },
        });

        res.json({ message: 'User blocked', userId });
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Unblock User
// @route   POST /api/portals/:id/unblock
// @access  Private (Owner/Admin)
router.post('/:id/unblock', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const { userId } = req.body;
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isAdmin = portal.admins.includes(req.user._id);

        if (!isOwner && !isAdmin) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        portal.blockedUsers = portal.blockedUsers.filter((id) => id.toString() !== userId);
        await portal.save();

        res.json({ message: 'User unblocked', userId });
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Get blocked users
// @route   GET /api/portals/:id/blocked
// @access  Private (Owner/Admin)
router.get('/:id/blocked', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id).populate(
            'blockedUsers',
            'username profile.displayName profile.avatar isDeleted'
        );

        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isAdmin = portal.admins.some((a) => a.toString() === req.user._id.toString());

        if (!isOwner && !isAdmin) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        res.json(portal.blockedUsers);
    } catch (error) {
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Invite user to portal
// @route   POST /api/portals/:id/invite
// @access  Private
router.post('/:id/invite', protect, async (req, res) => {
    try {
        const { userId } = req.body;
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }
        if (!userId) {
            return res.status(400).json({ message: 'User ID is required' });
        }

        if (!portal.members.some((m) => m.toString() === req.user._id.toString())) {
            return res.status(403).json({ message: 'Bu portala üye değilsiniz.' });
        }

        if (portal.members.some((m) => m.toString() === userId.toString())) {
            return res.status(400).json({ message: 'Bu kullanıcı zaten üye.' });
        }

        // We no longer send a specialized portal_invite notification here
        // as the frontend sends a formal message which triggers a 'message' notification.

        res.json({ message: 'Davet başarıyla açıklandı (Mesaj yoluyla)' });
    } catch (error) {
        console.error('Invite error details:', {
            portalId: req.params.id,
            targetUserId: req.body.userId,
            senderId: req.user?._id,
            error: error.message,
        });
        res.status(500).json({ message: 'Sunucu hatası: ' + error.message });
    }
});

// @desc    Get portal notifications (settings for all members, requests/recent members for admins)
// @route   GET /api/portals/:id/notifications
// @access  Private
router.get('/:id/notifications', protect, async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id)
            .populate('joinRequests', 'username profile.avatar profile.lowResAvatar profile.displayName createdAt isDeleted')
            .populate('members', 'username profile.avatar profile.lowResAvatar profile.displayName createdAt lastActive isDeleted');

        if (!portal) {
            return res.status(404).json({ message: 'Portal bulunamadı' });
        }

        // Check if user is member
        const validMembers = (portal.members || []).filter(Boolean);
        const isMember = validMembers.some((m) => (m._id || m).toString() === req.user._id.toString());
        const isAdmin = portal.admins.some((a) => a.toString() === req.user._id.toString());
        const isOwner = portal.owner.toString() === req.user._id.toString();

        if (!isMember && !isAdmin && !isOwner) {
            return res.status(403).json({ message: 'Bu portalın üyesi değilsiniz' });
        }

        // Fetch user's notification preferences for this portal
        const user = await User.findById(req.user._id);
        const settings = user.portalNotificationSettings?.find(
            (s) => s.portal && s.portal.toString() === portal._id.toString()
        ) || { isAllMuted: false, mutedChannels: [], unmutedChannels: [] };

        const isUserAdmin = isAdmin || isOwner;

        const responseData = {
            isAllMuted: settings.isAllMuted,
            mutedChannels: settings.mutedChannels || [],
            unmutedChannels: settings.unmutedChannels || [],
            channelDefaults: (portal.channels || []).map((c) => ({
                _id: c._id,
                defaultNotificationsEnabled: c.defaultNotificationsEnabled !== false,
            })),
            isAdmin: isUserAdmin,
        };

        // Append admin-only data
        if (isUserAdmin) {
            const recentSlice = validMembers.slice(-10).reverse();
            const joinDateMap = new Map();
            (portal.memberJoinDates || []).forEach((entry) => {
                if (entry?.user && entry?.joinedAt) {
                    joinDateMap.set(String(entry.user), entry.joinedAt);
                }
            });

            // Backfill missing join dates from ActivityLog (PORTAL_JOIN) before falling back to portal.createdAt
            const missingIds = recentSlice
                .map((m) => String(m._id))
                .filter((uid) => !joinDateMap.has(uid));

            if (missingIds.length > 0) {
                try {
                    const joinLogs = await ActivityLog.find({
                        portal: portal._id,
                        action: 'PORTAL_JOIN',
                        user: { $in: missingIds },
                    })
                        .select('user createdAt')
                        .sort({ createdAt: -1 })
                        .lean();
                    for (const log of joinLogs) {
                        const uid = String(log.user);
                        if (!joinDateMap.has(uid) && log.createdAt) {
                            joinDateMap.set(uid, log.createdAt);
                        }
                    }
                } catch (_) {}
            }

            const recentMembers = recentSlice.map((member) => {
                const uid = String(member._id);
                const portalJoinedAt =
                    joinDateMap.get(uid) ||
                    (portal.createdAt && member.createdAt && new Date(portal.createdAt) > new Date(member.createdAt)
                        ? portal.createdAt
                        : (portal.createdAt || member.createdAt));
                return {
                    _id: member._id,
                    username: member.username,
                    profile: member.profile,
                    joinedAt: portalJoinedAt,
                };
            });

            // Get active alerts (non-expired, isActive)
            const now = new Date();
            const activeAlerts = (portal.alerts || []).filter(
                a => a.isActive && new Date(a.expiresAt) > now
            );

            responseData.joinRequests = portal.joinRequests;
            responseData.recentMembers = recentMembers;
            responseData.alerts = activeAlerts;
        }

        res.json(responseData);
    } catch (error) {
        console.error('Get notifications error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Update portal notification settings
// @route   PUT /api/portals/:id/notifications
// @access  Private
router.put('/:id/notifications', protect, async (req, res) => {
    try {
        const { isAllMuted, mutedChannels, unmutedChannels } = req.body;
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal bulunamadı' });
        }

        // Check if user is a member, admin, or owner
        const isMember = portal.members.some((m) => m.toString() === req.user._id.toString());
        const isAdmin = portal.admins.some((a) => a.toString() === req.user._id.toString());
        const isOwner = portal.owner.toString() === req.user._id.toString();

        if (!isMember && !isAdmin && !isOwner) {
            return res.status(403).json({ message: 'Bu portalın üyesi değilsiniz' });
        }

        const user = await User.findById(req.user._id);
        if (!user.portalNotificationSettings) {
            user.portalNotificationSettings = [];
        }

        const settingIndex = user.portalNotificationSettings.findIndex(
            (s) => s.portal && s.portal.toString() === portal._id.toString()
        );

        if (settingIndex > -1) {
            if (isAllMuted !== undefined) {
                user.portalNotificationSettings[settingIndex].isAllMuted = isAllMuted;
            }
            if (mutedChannels !== undefined) {
                user.portalNotificationSettings[settingIndex].mutedChannels = mutedChannels;
            }
            if (unmutedChannels !== undefined) {
                user.portalNotificationSettings[settingIndex].unmutedChannels = unmutedChannels;
            }
        } else {
            user.portalNotificationSettings.push({
                portal: portal._id,
                isAllMuted: isAllMuted || false,
                mutedChannels: mutedChannels || [],
                unmutedChannels: unmutedChannels || [],
            });
        }

        user.markModified('portalNotificationSettings');
        await user.save();

        res.json({
            message: 'Bildirim ayarları güncellendi',
            isAllMuted: isAllMuted !== undefined ? isAllMuted : false,
            mutedChannels: mutedChannels || [],
            unmutedChannels: unmutedChannels || [],
            portalNotificationSettings: user.portalNotificationSettings
        });
    } catch (error) {
        console.error('Update notifications error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Approve join request
// @route   POST /api/portals/:id/approve-member
// @access  Private (Admin only)
router.post('/:id/approve-member', protect, async (req, res) => {
    try {
        const { userId } = req.body;
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal bulunamadı' });
        }

        // Check if user is admin or owner
        const isAdmin = portal.admins.some((a) => a.toString() === req.user._id.toString());
        const isOwner = portal.owner.toString() === req.user._id.toString();

        if (!isAdmin && !isOwner) {
            return res.status(403).json({ message: 'Bu işlem için yetkiniz yok' });
        }

        // Check if user is in joinRequests
        if (!portal.joinRequests.some((r) => r.toString() === userId)) {
            return res.status(400).json({ message: 'Bu kullanıcı için bekleyen istek yok' });
        }

        // Remove from joinRequests and add to members + record exact portal join date
        portal.joinRequests = portal.joinRequests.filter((r) => r.toString() !== userId);
        if (!portal.members.some((m) => m.toString() === String(userId))) {
            portal.members.push(userId);
        }
        portal.memberJoinDates = (portal.memberJoinDates || []).filter(
            (entry) => String(entry.user) !== String(userId)
        );
        portal.memberJoinDates.push({ user: userId, joinedAt: new Date() });
        await portal.save();

        // Update user's joinedPortals
        await User.findByIdAndUpdate(userId, {
            $addToSet: { joinedPortals: portal._id },
        });

        emitPortalMembership(userId, portal, 'joined');

        const io = req.app.get('io');
        if (io) {
            io.to(`portal:${portal._id}`).emit('portal_updated', {
                _id: portal._id,
                joinRequests: portal.joinRequests,
            });
        }

        res.json({ message: 'Üyelik isteği onaylandı', userId });
    } catch (error) {
        console.error('Approve member error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Reject join request
// @route   POST /api/portals/:id/reject-member
// @access  Private (Admin only)
router.post('/:id/reject-member', protect, async (req, res) => {
    try {
        const { userId } = req.body;
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal bulunamadı' });
        }

        // Check if user is admin or owner
        const isAdmin = portal.admins.some((a) => a.toString() === req.user._id.toString());
        const isOwner = portal.owner.toString() === req.user._id.toString();

        if (!isAdmin && !isOwner) {
            return res.status(403).json({ message: 'Bu işlem için yetkiniz yok' });
        }

        // Check if user is in joinRequests
        if (!portal.joinRequests.some((r) => r.toString() === userId)) {
            return res.status(400).json({ message: 'Bu kullanıcı için bekleyen istek yok' });
        }

        // Remove from joinRequests
        portal.joinRequests = portal.joinRequests.filter((r) => r.toString() !== userId);
        await portal.save();

        const io = req.app.get('io');
        if (io) {
            io.to(`portal:${portal._id}`).emit('portal_updated', {
                _id: portal._id,
                joinRequests: portal.joinRequests,
            });
        }

        res.json({ message: 'Üyelik isteği reddedildi', userId });
    } catch (error) {
        console.error('Reject member error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});
// @desc    Change portal status (Active / Closed / Suspended)
// @route   PUT /api/portals/:id/status
// @access  Private (Owner only)
router.put('/:id/status', protect, async (req, res) => {
    try {
        const { status } = req.body;
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal bulunamadı' });
        }

        if (portal.owner.toString() !== req.user._id.toString()) {
            return res.status(403).json({ message: 'Sadece kurucu bu işlemi yapabilir' });
        }

        if (!['active', 'suspended', 'closed'].includes(status)) {
            return res.status(400).json({ message: 'Geçersiz durum değeri' });
        }

        portal.status = status;
        const updatedPortal = await portal.save();

        res.json(updatedPortal);
    } catch (error) {
        console.error('Portal status update error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Transfer Portal Ownership
// @route   PUT /api/portals/:id/transfer
// @access  Private (Owner only)
router.put('/:id/transfer', protect, async (req, res) => {
    try {
        const { newOwnerId } = req.body;
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal bulunamadı' });
        }

        if (portal.owner.toString() !== req.user._id.toString()) {
            return res.status(403).json({ message: 'Sadece kurucu bu işlemi yapabilir' });
        }

        // Verify new owner is a member
        if (!portal.members.some((m) => m.toString() === newOwnerId.toString())) {
            return res.status(400).json({ message: 'Yeni kurucu portal üyesi olmalıdır' });
        }

        // Make new owner an admin if they aren't already
        if (!portal.admins.some((a) => a.toString() === newOwnerId.toString())) {
            portal.admins.push(newOwnerId);
        }

        portal.owner = newOwnerId;
        const updatedPortal = await portal.save();

        res.json(updatedPortal);
    } catch (error) {
        console.error('Portal ownership transfer error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @desc    Delete Portal Permanently
// @route   DELETE /api/portals/:id
// @access  Private (Owner only)
router.delete('/:id', protect, async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);

        if (!portal) {
            return res.status(404).json({ message: 'Portal bulunamadı' });
        }

        if (portal.owner.toString() !== req.user._id.toString()) {
            return res.status(403).json({ message: 'Sadece kurucu bu işlemi yapabilir' });
        }

        // 1. Snapshot all posts of this portal to ActivityLog so their content and media are permanently archived
        try {
            const portalPosts = await Post.find({ portal: portal._id }).lean();
            if (portalPosts.length > 0) {
                for (const p of portalPosts) {
                    logActivity({
                        user: p.author,
                        action: 'POST_DELETE',
                        category: 'content',
                        severity: 'warning',
                        portal: portal._id,
                        portalName: portal.name,
                        channel: String(p.channel || 'general'),
                        targetId: p._id.toString(),
                        targetType: 'Post',
                        targetName: p.content ? p.content.substring(0, 30) : 'Portal Silinmesiyle Arşivlenen Gönderi',
                        req,
                        details: {
                            postId: p._id.toString(),
                            title: p.title || '',
                            content: p.content || '',
                            mediaType: p.mediaType || 'none',
                            media: p.media || '',
                            pdfUrl: p.pdfUrl || '',
                            pdfName: p.pdfName || '',
                            portalId: portal._id.toString(),
                            portalName: portal.name,
                            channelId: p.channel ? p.channel.toString() : 'general',
                            channelName: String(p.channel || 'general'),
                            createdAt: p.createdAt,
                            deletedAt: new Date(),
                            deletedBy: req.user.username,
                            reason: 'Portal silindiği için gönderi arşivlendi',
                            isDeleted: true
                        }
                    });
                }
            }
        } catch (e) {
            console.error('Archive portal posts error:', e);
        }

        // 2. Remove portal reference from all users' joinedPortals array
        await User.updateMany(
            { joinedPortals: portal._id },
            { $pull: { joinedPortals: portal._id } }
        );

        // 3. Delete all posts associated with this portal
        await Post.deleteMany({ portal: portal._id });

        // 4. Create complete portal forensic snapshot
        const portalSnapshot = {
            portalId: portal._id.toString(),
            name: portal.name,
            description: portal.description,
            owner: portal.owner,
            admins: portal.admins,
            membersCount: portal.members ? portal.members.length : 0,
            avatar: portal.avatar,
            banner: portal.banner,
            avatarHistory: portal.avatarHistory || [],
            bannerHistory: portal.bannerHistory || [],
            channels: portal.channels || [],
            privacy: portal.privacy,
            createdAt: portal.createdAt,
            deletedAt: new Date(),
            deletedBy: req.user.username,
            isDeleted: true
        };

        // 5. Delete the portal document
        await portal.deleteOne();

        logActivity({
            user: req.user,
            username: req.user.username,
            action: 'PORTAL_DELETE',
            category: 'portal',
            severity: 'critical',
            portal: portal._id,
            portalName: portal.name,
            req,
            details: {
                name: portal.name,
                portalSnapshot
            }
        });

        res.json({ message: 'Portal kalıcı olarak silindi ve tüm içerikleri arşive kaydedildi' });
    } catch (error) {
        console.error('Portal delete error:', error);
        res.status(500).json({ message: 'Sunucu hatası' });
    }
});

// @route   GET /api/portals/:id/audit-logs
// @desc    Get portal audit history for portal owner and admins
// @access  Private (Portal Owner/Admin)
router.get('/:id/audit-logs', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);
        if (!portal) return res.status(404).json({ message: 'Portal bulunamadı' });

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isPortalAdmin = Array.isArray(portal.admins) && portal.admins.some(a => a.toString() === req.user._id.toString());
        const isSystemAdmin = req.user.isAdmin;

        if (!isOwner && !isPortalAdmin && !isSystemAdmin) {
            return res.status(403).json({ message: 'Bu portalın denetim günlüğünü görüntüleme yetkiniz yok.' });
        }

        const { category, page = 1, limit = 50 } = req.query;
        let query = {
            $or: [
                { portal: portal._id },
                { 'details.portalId': String(portal._id) }
            ]
        };
        if (category && category !== 'all') {
            query.category = category;
        }

        const skip = (parseInt(page) - 1) * parseInt(limit);
        const [rawLogs, total] = await Promise.all([
            ActivityLog.find(query)
                .populate('user', 'username profile.displayName profile.avatar')
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(parseInt(limit))
                .lean(),
            ActivityLog.countDocuments(query)
        ]);

        const enrichedLogs = rawLogs.map(log => {
            let chName = log.channel || log.details?.channelName || '';
            if (chName && portal.channels) {
                const foundCh = portal.channels.find(c => c._id?.toString() === chName || c.name === chName);
                if (foundCh) chName = foundCh.name;
            }
            return {
                ...log,
                portalName: portal.name,
                channel: chName || 'genel'
            };
        });

        res.json({
            logs: enrichedLogs,
            total,
            page: parseInt(page),
            pages: Math.ceil(total / parseInt(limit)),
            avatarHistory: portal.avatarHistory || [],
            bannerHistory: portal.bannerHistory || []
        });
    } catch (err) {
        console.error('Fetch portal audit logs error:', err);
        res.status(500).json({ message: 'Portal denetim kayıtları getirilemedi' });
    }
});


// ==========================================
// 🤖 PORTAL BOT MANAGEMENT ENDPOINTS
// ==========================================

const isSystemAdminUser = (user) =>
    Boolean(user && (user.isAdmin || user.role === 'admin' || user.role === 'superadmin'));

const resolvePortalChannelId = (portal, requestedChannel) => {
    const channels = Array.isArray(portal?.channels) ? portal.channels : [];
    const raw = requestedChannel ? String(requestedChannel).trim() : '';
    if (channels.length === 0) return raw || 'general';
    if (raw) {
        const lower = raw.toLowerCase();
        const matched = channels.find(
            (c) =>
                (c._id && c._id.toString() === raw) ||
                (c.name && c.name.toLowerCase() === lower)
        );
        if (matched && matched._id) return matched._id.toString();
    }
    return channels[0]?._id ? channels[0]._id.toString() : (raw || 'general');
};

// @route   GET /api/portals/:id/bots
// @desc    Get all bots configured for this portal
// @access  Private (Portal Owner / Admin / System Admin)
router.get('/:id/bots', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);
        if (!portal) return res.status(404).json({ message: 'Portal bulunamadı' });

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isPortalAdmin = Array.isArray(portal.admins) && portal.admins.some(a => a.toString() === req.user._id.toString());
        const isSystemAdmin = isSystemAdminUser(req.user);

        if (!isOwner && !isPortalAdmin && !isSystemAdmin) {
            return res.status(403).json({ message: 'Bu portalın botlarını görüntüleme yetkiniz yok.' });
        }

        const configs = await BotConfig.find({ defaultPortal: portal._id })
            .populate('bot', 'username profile isBot isBanned createdAt postCount')
            .populate('creator', 'username profile.displayName');

        const botsList = configs.map(c => ({
            _id: c.bot?._id || c._id,
            configId: c._id,
            username: c.bot?.username || 'Bilinmeyen Bot',
            profile: c.bot?.profile || {},
            isBot: true,
            isBanned: c.bot?.isBanned || false,
            postCount: c.bot?.postCount || 0,
            channel: c.defaultChannel || 'general',
            feeds: c.feeds || [],
            intervalMinutes: c.intervalMinutes || 15,
            isActive: c.isActive !== false,
            autoTranslate: c.autoTranslate !== false,
            postPrefix: c.postPrefix || '',
            creator: c.creator ? { _id: c.creator._id, username: c.creator.username, displayName: c.creator.profile?.displayName } : null,
            stats: c.stats || {},
            createdAt: c.createdAt
        }));

        res.json(botsList);
    } catch (err) {
        console.error('Fetch portal bots error:', err);
        res.status(500).json({ message: 'Portal botları getirilemedi: ' + err.message });
    }
});

// @route   POST /api/portals/:id/bots
// @desc    Create a new bot for this portal
// @access  Private (Portal Owner / Admin / System Admin)
router.post('/:id/bots', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);
        if (!portal) return res.status(404).json({ message: 'Portal bulunamadı' });

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isPortalAdmin = Array.isArray(portal.admins) && portal.admins.some(a => a.toString() === req.user._id.toString());
        const isSystemAdmin = isSystemAdminUser(req.user);

        if (!isOwner && !isPortalAdmin && !isSystemAdmin) {
            return res.status(403).json({ message: 'Bu portalda bot oluşturma yetkiniz yok.' });
        }

        const { name, bio, avatar, channel, feeds, intervalMinutes, autoTranslate, postPrefix } = req.body;
        if (!name || !name.trim()) {
            return res.status(400).json({ message: 'Bot adı zorunludur.' });
        }

        let baseUsername = (req.body.username || name)
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9_]/g, '_')
            .replace(/_+/g, '_')
            .substring(0, 15);

        if (!baseUsername.endsWith('bot')) {
            baseUsername = `${baseUsername}_bot`.substring(0, 20);
        }

        // Guarantee username uniqueness
        let finalUsername = baseUsername;
        let counter = 1;
        while (await User.findOne({ username: finalUsername })) {
            finalUsername = `${baseUsername.substring(0, 14)}_${counter++}`;
        }

        const password = generateBotPassword();
        const email = `${finalUsername}@bot.oxypace.internal`;

        const resolvedNewAvatar = avatar
            ? await resolveAvatarAndLowRes(avatar)
            : { avatar: '/uploads/bot_avatar_default.png', lowResAvatar: '' };

        const botUser = new User({
            username: finalUsername,
            email,
            password,
            botPassword: password,
            profile: {
                displayName: name.trim(),
                bio: bio ? bio.trim() : `${portal.name} portalı için otomatik haber ve içerik botu.`,
                avatar: resolvedNewAvatar.avatar || '/uploads/bot_avatar_default.png',
                lowResAvatar: resolvedNewAvatar.lowResAvatar || '',
                coverImage: ''
            },
            isBot: true,
            isVerified: true,
            verificationBadge: 'special'
        });

        await botUser.save();

        // Add to portal members & bot's joinedPortals
        await Portal.updateOne({ _id: portal._id }, { $addToSet: { members: botUser._id } });
        await User.updateOne({ _id: botUser._id }, { $addToSet: { joinedPortals: portal._id } });

        const resolvedChannel = resolvePortalChannelId(portal, channel);
        const cleanFeeds = Array.isArray(feeds) 
            ? feeds.map(f => String(f).trim()).filter(Boolean) 
            : (feeds ? [String(feeds).trim()] : []);

        const botConfig = new BotConfig({
            bot: botUser._id,
            creator: req.user._id,
            defaultPortal: portal._id,
            defaultChannel: resolvedChannel,
            feeds: cleanFeeds,
            intervalMinutes: intervalMinutes ? parseInt(intervalMinutes) : 15,
            isActive: true,
            autoTranslate: autoTranslate !== false,
            postPrefix: postPrefix || '',
            stats: {
                totalPosts: 0,
                lastRunAt: null,
                lastSuccessAt: null,
                lastPostTitle: '',
                lastError: ''
            }
        });

        await botConfig.save();

        logActivity({
            user: req.user._id,
            username: req.user.username,
            action: 'PORTAL_BOT_CREATED',
            category: 'bot',
            portal: portal._id,
            portalName: portal.name,
            details: {
                botUsername: finalUsername,
                botName: name.trim(),
                channel: resolvedChannel,
                feeds: cleanFeeds
            }
        });

        res.status(201).json({
            message: 'Bot başarıyla oluşturuldu ve portala bağlandı.',
            bot: {
                _id: botUser._id,
                configId: botConfig._id,
                username: botUser.username,
                profile: botUser.profile,
                isBot: true,
                channel: resolvedChannel,
                feeds: cleanFeeds,
                intervalMinutes: botConfig.intervalMinutes,
                isActive: true,
                autoTranslate: botConfig.autoTranslate,
                stats: botConfig.stats,
                createdAt: botUser.createdAt
            }
        });
    } catch (err) {
        console.error('Create portal bot error:', err);
        res.status(500).json({ message: 'Bot oluşturulamadı: ' + err.message });
    }
});

// @route   PUT /api/portals/:id/bots/:botId
// @desc    Update portal bot configuration
// @access  Private (Portal Owner / Admin / System Admin)
router.put('/:id/bots/:botId', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);
        if (!portal) return res.status(404).json({ message: 'Portal bulunamadı' });

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isPortalAdmin = Array.isArray(portal.admins) && portal.admins.some(a => a.toString() === req.user._id.toString());
        const isSystemAdmin = isSystemAdminUser(req.user);

        if (!isOwner && !isPortalAdmin && !isSystemAdmin) {
            return res.status(403).json({ message: 'Bu portalın botunu düzenleme yetkiniz yok.' });
        }

        const botUser = await User.findOne({ _id: req.params.botId, isBot: true });
        if (!botUser) return res.status(404).json({ message: 'Bot hesabı bulunamadı' });

        let botConfig = await BotConfig.findOne({ bot: botUser._id, defaultPortal: portal._id });
        if (!botConfig) {
            botConfig = await BotConfig.findOne({ bot: botUser._id });
        }
        if (!botConfig) {
            botConfig = new BotConfig({ bot: botUser._id, defaultPortal: portal._id });
        }

        const { name, bio, avatar, channel, feeds, intervalMinutes, isActive, autoTranslate, postPrefix } = req.body;

        if (name) botUser.profile.displayName = name.trim();
        if (bio !== undefined) botUser.profile.bio = bio.trim();
        if (avatar !== undefined) {
            const avatarChanged = String(avatar || '').trim() !== String(botUser.profile?.avatar || '').trim();
            if (avatarChanged || (avatar && !botUser.profile?.lowResAvatar)) {
                const resolvedAvatar = await resolveAvatarAndLowRes(avatar);
                botUser.profile.avatar = resolvedAvatar.avatar;
                botUser.profile.lowResAvatar = resolvedAvatar.lowResAvatar;
            }
        }
        await botUser.save();

        if (global.io) {
            global.io.emit('user:profile_updated', {
                _id: botUser._id,
                username: botUser.username,
                profile: {
                    displayName: botUser.profile?.displayName,
                    bio: botUser.profile?.bio,
                    avatar: botUser.profile?.avatar,
                    lowResAvatar: botUser.profile?.lowResAvatar,
                    coverImage: botUser.profile?.coverImage,
                },
                updatedAt: new Date().toISOString(),
            });
        }

        botConfig.defaultPortal = portal._id;
        await Portal.updateOne({ _id: portal._id }, { $addToSet: { members: botUser._id } });
        await User.updateOne({ _id: botUser._id }, { $addToSet: { joinedPortals: portal._id } });

        if (channel !== undefined) {
            botConfig.defaultChannel = resolvePortalChannelId(portal, channel);
        } else if (botConfig.defaultChannel) {
            botConfig.defaultChannel = resolvePortalChannelId(portal, botConfig.defaultChannel);
        }
        if (feeds !== undefined) {
            botConfig.feeds = Array.isArray(feeds) 
                ? feeds.map(f => String(f).trim()).filter(Boolean) 
                : [];
        }
        if (intervalMinutes) botConfig.intervalMinutes = parseInt(intervalMinutes);
        if (isActive !== undefined) botConfig.isActive = !!isActive;
        if (autoTranslate !== undefined) botConfig.autoTranslate = !!autoTranslate;
        if (postPrefix !== undefined) botConfig.postPrefix = postPrefix;

        if (feeds !== undefined || channel !== undefined || isActive !== undefined) {
            botConfig.stats = { ...(botConfig.stats || {}), lastError: '' };
        }

        await botConfig.save();

        res.json({
            message: 'Bot ayarları başarıyla güncellendi.',
            bot: {
                _id: botUser._id,
                configId: botConfig._id,
                username: botUser.username,
                profile: botUser.profile,
                isBot: true,
                channel: botConfig.defaultChannel,
                feeds: botConfig.feeds,
                intervalMinutes: botConfig.intervalMinutes,
                isActive: botConfig.isActive,
                autoTranslate: botConfig.autoTranslate,
                stats: botConfig.stats
            }
        });
    } catch (err) {
        console.error('Update portal bot error:', err);
        res.status(500).json({ message: 'Bot güncellenemedi: ' + err.message });
    }
});

// @route   DELETE /api/portals/:id/bots/:botId
// @desc    Delete/Remove bot from portal
// @access  Private (Portal Owner / Admin / System Admin)
router.delete('/:id/bots/:botId', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);
        if (!portal) return res.status(404).json({ message: 'Portal bulunamadı' });

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isPortalAdmin = Array.isArray(portal.admins) && portal.admins.some(a => a.toString() === req.user._id.toString());
        const isSystemAdmin = isSystemAdminUser(req.user);

        if (!isOwner && !isPortalAdmin && !isSystemAdmin) {
            return res.status(403).json({ message: 'Bu portalın botunu silme yetkiniz yok.' });
        }

        const botUser = await User.findOne({ _id: req.params.botId, isBot: true });
        if (botUser) {
            portal.members = (portal.members || []).filter(m => m.toString() !== botUser._id.toString());
            await portal.save();

            await BotConfig.deleteOne({ bot: botUser._id });
            await User.deleteOne({ _id: botUser._id });
        }

        res.json({ message: 'Bot hesabı ve yapılandırması başarıyla silindi.' });
    } catch (err) {
        console.error('Delete portal bot error:', err);
        res.status(500).json({ message: 'Bot silinemedi: ' + err.message });
    }
});

// @route   POST /api/portals/:id/bots/:botId/run
// @desc    Manually test and run bot right now (Immediate Test & Share)
// @access  Private (Portal Owner / Admin / System Admin)
router.post('/:id/bots/:botId/run', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const portal = await Portal.findById(req.params.id);
        if (!portal) return res.status(404).json({ message: 'Portal bulunamadı' });

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isPortalAdmin = Array.isArray(portal.admins) && portal.admins.some(a => a.toString() === req.user._id.toString());
        const isSystemAdmin = isSystemAdminUser(req.user);

        if (!isOwner && !isPortalAdmin && !isSystemAdmin) {
            return res.status(403).json({ message: 'Bot çalıştırma yetkiniz yok.' });
        }

        const { runSingleBot } = await import('../bots/newsBot.js');
        const result = await runSingleBot(req.params.botId, req.app.get('io'));

        res.json(result);
    } catch (err) {
        console.error('Run portal bot error:', err);
        res.status(500).json({ success: false, message: 'Bot çalıştırma hatası: ' + err.message });
    }
});



// @route   POST /api/portals/:id/bots/discover-feed
// @desc    Auto-discover RSS feed from a website URL
// @access  Private (Owner/Admin)
router.post('/:id/bots/discover-feed', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const { url } = req.body;
        if (!url || !url.trim()) {
            return res.status(400).json({ message: 'Lütfen bir web sitesi veya feed bağlantısı girin.' });
        }
        const { discoverRssFeed } = await import('../bots/newsBot.js');
        const result = await discoverRssFeed(url);
        res.json({ success: true, ...result });
    } catch (error) {
        res.status(400).json({ success: false, message: error.message || 'RSS beslemesi bulunamadı.' });
    }
});

export default router;
