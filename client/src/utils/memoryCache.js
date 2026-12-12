// Live-Synced Session RAM Cache
// -----------------------------------------------------------------------------
// Design:
// 1. NEVER reads/writes UI snapshots from localStorage or sessionStorage across
//    reloads/deploys — completely eliminates stale-data / old-UI flash on boot.
// 2. Keeps a fast in-memory Map (<0.01ms reads) during the active live session
//    so navigating between Portals, Channels, Profiles, Explore, and Inbox is
//    instant (0ms) with ZERO loading flicker.
// 3. Synchronized in real time via Socket.IO & local mutation patchers
//    (patchCachedPortal, patchCachedUser, patchCachedPost, patchCachedMessage)
//    so every cached item reflects the exact live state.
// 4. Automatically purged on logout, account switch, socket reconnect after
//    offline gap, or tab resume after long inactivity.

const RAM_CACHE = new Map();
const MAX_RAM_ENTRIES = 180;

const LEGACY_STALE_PREFIXES = [
    'oxypace_portal_cache_',
    'portal_posts_',
    'oxypace_cached_profile_',
    'oxypace_cached_explore_portals',
    'oxypace_cached_conversations',
    'oxypace_profile_posts_',
    'profile_posts_',
];

export const purgeStaleClientCaches = () => {
    if (typeof window === 'undefined') return;
    for (const store of [window.sessionStorage, window.localStorage]) {
        if (!store) continue;
        try {
            const keysToRemove = [];
            for (let i = 0; i < store.length; i++) {
                const k = store.key(i);
                if (k && LEGACY_STALE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
                    keysToRemove.push(k);
                }
            }
            keysToRemove.forEach((k) => {
                try {
                    store.removeItem(k);
                } catch (_) {}
            });
        } catch (_) {}
    }
};

// Purge any legacy persisted disk snapshots once on boot
purgeStaleClientCaches();

export const getCached = (key, { maxAgeMs } = {}) => {
    if (!key) return null;
    const entry = RAM_CACHE.get(key);
    if (!entry) return null;
    if (typeof maxAgeMs === 'number' && Date.now() - entry.updatedAt > maxAgeMs) {
        RAM_CACHE.delete(key);
        return null;
    }
    // LRU touch
    RAM_CACHE.delete(key);
    RAM_CACHE.set(key, entry);
    return entry.value;
};

export const isCacheFresh = (key, maxAgeMs = 15000) => {
    if (!key) return false;
    const entry = RAM_CACHE.get(key);
    if (!entry) return false;
    return Date.now() - entry.updatedAt <= maxAgeMs;
};

export const setRamOnly = (key, value) => {
    if (!key) return;
    if (RAM_CACHE.has(key)) {
        RAM_CACHE.delete(key);
    } else if (RAM_CACHE.size >= MAX_RAM_ENTRIES) {
        const oldestKey = RAM_CACHE.keys().next().value;
        if (oldestKey !== undefined) RAM_CACHE.delete(oldestKey);
    }
    RAM_CACHE.set(key, { value, updatedAt: Date.now() });
};

// Keep compatible signature with existing callers — stores ONLY in session RAM
export const setCached = (key, value) => {
    if (!key) return;
    setRamOnly(key, value);
};

export const invalidateCache = (key) => {
    if (!key) return;
    RAM_CACHE.delete(key);
};

export const invalidateCachePrefix = (prefix) => {
    if (!prefix) return;
    for (const k of Array.from(RAM_CACHE.keys())) {
        if (k.startsWith(prefix)) {
            RAM_CACHE.delete(k);
        }
    }
};

export const clearMemoryCache = () => {
    RAM_CACHE.clear();
    purgeStaleClientCaches();
};

export const persistLocalIdle = (key, value) => {
    if (!key || typeof window === 'undefined') return;
    // Offline fallback metadata only (never hydrated into UI before live /api/users/me)
    try {
        window.localStorage?.setItem(key, JSON.stringify(value));
    } catch (_) {}
};

// -----------------------------------------------------------------------------
// Real-Time Entity Patchers — keep RAM cache 100% live across every view
// -----------------------------------------------------------------------------

const mergeUserFields = (target, payload) => {
    if (!target || typeof target !== 'object') return target;
    return {
        ...target,
        ...(payload.username !== undefined ? { username: payload.username } : {}),
        ...(payload.verificationBadge !== undefined ? { verificationBadge: payload.verificationBadge } : {}),
        ...(payload.isVerified !== undefined ? { isVerified: payload.isVerified } : {}),
        ...(payload.customBadge !== undefined ? { customBadge: payload.customBadge } : {}),
        ...(payload.specialBadges !== undefined ? { specialBadges: payload.specialBadges } : {}),
        ...(payload.isAdmin !== undefined ? { isAdmin: payload.isAdmin } : {}),
        profile: {
            ...(target.profile || {}),
            ...(payload.profile || {}),
        },
    };
};

const mergePortalFields = (target, payload) => {
    if (!target || typeof target !== 'object') return target;
    return {
        ...target,
        ...payload,
        channels:
            Array.isArray(payload.channels) && payload.channels.length > 0
                ? payload.channels
                : target.channels,
    };
};

export const patchCachedPortal = (portalPayload) => {
    if (!portalPayload || !portalPayload._id) return;
    const pid = String(portalPayload._id);

    for (const [key, entry] of RAM_CACHE.entries()) {
        const val = entry?.value;
        if (!val) continue;

        // 1. Direct portal cache
        if (key === `oxypace_portal_cache_${pid}` && typeof val === 'object') {
            entry.value = mergePortalFields(val, portalPayload);
            entry.updatedAt = Date.now();
            continue;
        }

        // 2. Explore portals list
        if (key === 'oxypace_cached_explore_portals' && Array.isArray(val)) {
            let changed = false;
            const next = val.map((p) => {
                if (p && String(p._id) === pid) {
                    changed = true;
                    return mergePortalFields(p, portalPayload);
                }
                return p;
            });
            if (changed) {
                entry.value = next;
                entry.updatedAt = Date.now();
            }
            continue;
        }

        // 3. Cached profiles (portals / mutualPortals / joinedPortals)
        if (key.startsWith('oxypace_cached_profile_') && typeof val === 'object') {
            let changed = false;
            const patchList = (list) => {
                if (!Array.isArray(list)) return list;
                return list.map((p) => {
                    if (p && typeof p === 'object' && String(p._id) === pid) {
                        changed = true;
                        return mergePortalFields(p, portalPayload);
                    }
                    return p;
                });
            };
            const nextPortals = patchList(val.portals);
            const nextJoined = patchList(val.joinedPortals);
            const nextMutual = patchList(val.mutualPortals);
            if (changed) {
                entry.value = {
                    ...val,
                    portals: nextPortals,
                    joinedPortals: nextJoined,
                    mutualPortals: nextMutual,
                };
                entry.updatedAt = Date.now();
            }
            continue;
        }

        // 4. Cached posts (portal header metadata on posts)
        if ((key.startsWith('portal_posts_') || key.startsWith('oxypace_profile_posts_')) && Array.isArray(val)) {
            let changed = false;
            const next = val.map((post) => {
                const postPid = post?.portal?._id || post?.portal;
                if (postPid && String(postPid) === pid && typeof post.portal === 'object' && post.portal !== null) {
                    changed = true;
                    return {
                        ...post,
                        portal: {
                            ...post.portal,
                            ...(portalPayload.name !== undefined ? { name: portalPayload.name } : {}),
                            ...(portalPayload.avatar !== undefined ? { avatar: portalPayload.avatar } : {}),
                            ...(portalPayload.lowResAvatar !== undefined ? { lowResAvatar: portalPayload.lowResAvatar } : {}),
                            ...(portalPayload.badges !== undefined ? { badges: portalPayload.badges } : {}),
                            ...(portalPayload.verificationBadge !== undefined ? { verificationBadge: portalPayload.verificationBadge } : {}),
                            ...(portalPayload.customBadge !== undefined ? { customBadge: portalPayload.customBadge } : {}),
                        },
                    };
                }
                return post;
            });
            if (changed) {
                entry.value = next;
                entry.updatedAt = Date.now();
            }
        }
    }
};

export const patchCachedUser = (userPayload) => {
    if (!userPayload || !userPayload._id) return;
    const uid = String(userPayload._id);

    for (const [key, entry] of RAM_CACHE.entries()) {
        const val = entry?.value;
        if (!val) continue;

        // 1. Cached profiles
        if (key.startsWith('oxypace_cached_profile_') && typeof val === 'object') {
            let next = val;
            let changed = false;

            if (String(val._id) === uid) {
                next = mergeUserFields(next, userPayload);
                changed = true;
            }
            const patchList = (list) => {
                if (!Array.isArray(list)) return list;
                let listChanged = false;
                const mapped = list.map((f) => {
                    if (f && typeof f === 'object' && String(f._id) === uid) {
                        listChanged = true;
                        return mergeUserFields(f, userPayload);
                    }
                    return f;
                });
                if (listChanged) changed = true;
                return listChanged ? mapped : list;
            };
            const nextFriends = patchList(next.friends);
            const nextMutual = patchList(next.mutualFriends);
            if (changed) {
                entry.value = { ...next, friends: nextFriends, mutualFriends: nextMutual };
                entry.updatedAt = Date.now();
            }
            continue;
        }

        // 2. Cached inbox conversations
        if (key === 'oxypace_cached_conversations' && Array.isArray(val)) {
            let changed = false;
            const next = val.map((conv) => {
                if (conv?.user && String(conv.user._id) === uid) {
                    changed = true;
                    return { ...conv, user: mergeUserFields(conv.user, userPayload) };
                }
                return conv;
            });
            if (changed) {
                entry.value = next;
                entry.updatedAt = Date.now();
            }
            continue;
        }

        // 3. Cached portals (owner / admins / members)
        if (key.startsWith('oxypace_portal_cache_') && typeof val === 'object') {
            let changed = false;
            const patchPerson = (person) => {
                if (!person || typeof person !== 'object') return person;
                if (String(person._id || person.id) !== uid) return person;
                changed = true;
                return mergeUserFields(person, userPayload);
            };
            const nextOwner = patchPerson(val.owner);
            const nextAdmins = Array.isArray(val.admins) ? val.admins.map(patchPerson) : val.admins;
            const nextMembers = Array.isArray(val.members) ? val.members.map(patchPerson) : val.members;
            if (changed) {
                entry.value = { ...val, owner: nextOwner, admins: nextAdmins, members: nextMembers };
                entry.updatedAt = Date.now();
            }
            continue;
        }

        // 4. Cached posts (author metadata)
        if ((key.startsWith('portal_posts_') || key.startsWith('oxypace_profile_posts_')) && Array.isArray(val)) {
            let changed = false;
            const next = val.map((post) => {
                const authorId = post?.author?._id || post?.author?.id || post?.author;
                if (authorId && String(authorId) === uid && typeof post.author === 'object' && post.author !== null) {
                    changed = true;
                    return { ...post, author: mergeUserFields(post.author, userPayload) };
                }
                return post;
            });
            if (changed) {
                entry.value = next;
                entry.updatedAt = Date.now();
            }
        }
    }
};

export const patchCachedPost = (action, postPayload) => {
    if (!postPayload) return;
    const postId = typeof postPayload === 'string' ? postPayload : postPayload._id ? String(postPayload._id) : null;
    if (!postId) return;

    if (action === 'deleted') {
        for (const [key, entry] of RAM_CACHE.entries()) {
            if ((key.startsWith('portal_posts_') || key.startsWith('return_feed_') || key.startsWith('oxypace_profile_posts_')) && Array.isArray(entry.value)) {
                const filtered = entry.value.filter((p) => String(p?._id) !== postId);
                if (filtered.length !== entry.value.length) {
                    entry.value = filtered;
                    entry.updatedAt = Date.now();
                }
            }
        }
        return;
    }

    if (action === 'updated' && typeof postPayload === 'object') {
        for (const [key, entry] of RAM_CACHE.entries()) {
            if ((key.startsWith('portal_posts_') || key.startsWith('return_feed_') || key.startsWith('oxypace_profile_posts_')) && Array.isArray(entry.value)) {
                let changed = false;
                const mapped = entry.value.map((p) => {
                    if (String(p?._id) === postId) {
                        changed = true;
                        return { ...p, ...postPayload };
                    }
                    return p;
                });
                if (changed) {
                    entry.value = mapped;
                    entry.updatedAt = Date.now();
                }
            }
        }
        return;
    }

    if (action === 'created' && typeof postPayload === 'object') {
        const portalId = postPayload.portal?._id || postPayload.portal;
        const channelId = postPayload.channel?._id || postPayload.channel;
        if (portalId && channelId) {
            const pKey = `portal_posts_${portalId}_${channelId}`;
            const entry = RAM_CACHE.get(pKey);
            if (entry && Array.isArray(entry.value) && !entry.value.some((p) => String(p?._id) === postId)) {
                // Never truncate an already-loaded deep feed down to 30 when a new post arrives
                const cap = Math.max(200, Math.min(1000, entry.value.length + 1));
                entry.value = [postPayload, ...entry.value].slice(0, cap);
                entry.updatedAt = Date.now();
            }
        }
        const authorUsername = postPayload.author?.username;
        const authorId = postPayload.author?._id || postPayload.author;
        for (const k of [
            authorUsername ? `oxypace_profile_posts_${authorUsername}` : null,
            authorId ? `oxypace_profile_posts_${authorId}` : null,
        ]) {
            if (!k) continue;
            const entry = RAM_CACHE.get(k);
            if (entry && Array.isArray(entry.value) && !entry.value.some((p) => String(p?._id) === postId)) {
                const cap = Math.max(60, Math.min(500, entry.value.length + 1));
                entry.value = [postPayload, ...entry.value].slice(0, cap);
                entry.updatedAt = Date.now();
            }
        }
    }
};

export const patchCachedPortalMembership = (portalId, action) => {
    if (!portalId) return;
    const pid = String(portalId);
    const exploreEntry = RAM_CACHE.get('oxypace_cached_explore_portals');
    if (exploreEntry && Array.isArray(exploreEntry.value)) {
        let changed = false;
        const next = exploreEntry.value.map((p) => {
            if (p && String(p._id) === pid) {
                changed = true;
                if (action === 'joined') {
                    return { ...p, isMember: true, isRequested: false };
                }
                if (action === 'left') {
                    return { ...p, isMember: false };
                }
            }
            return p;
        });
        if (changed) {
            exploreEntry.value = next;
            exploreEntry.updatedAt = Date.now();
        }
    }
    invalidateCachePrefix('oxypace_cached_profile_');
};

export const patchCachedMessage = (message, currentUserId) => {
    if (!message || !message._id || !currentUserId) return;
    const senderId = String(message.sender?._id || message.sender || '');
    const recipientId = String(message.recipient?._id || message.recipient || '');
    const me = String(currentUserId);
    const partnerId = senderId === me ? recipientId : senderId;
    if (!partnerId) return;

    const msgKey = `oxypace_cached_messages_${partnerId}`;
    const msgEntry = RAM_CACHE.get(msgKey);
    if (msgEntry && Array.isArray(msgEntry.value)) {
        if (!msgEntry.value.some((m) => String(m?._id) === String(message._id))) {
            msgEntry.value = [...msgEntry.value, message];
            msgEntry.updatedAt = Date.now();
        }
    }

    // Invalidate conversations list if partner isn't in it, or update lastMessage in place
    const convEntry = RAM_CACHE.get('oxypace_cached_conversations');
    if (convEntry && Array.isArray(convEntry.value)) {
        const idx = convEntry.value.findIndex((c) => String(c?.user?._id) === partnerId);
        if (idx > -1) {
            const existing = convEntry.value[idx];
            const updated = {
                ...existing,
                lastMessage: message,
            };
            const copy = [...convEntry.value];
            copy.splice(idx, 1);
            convEntry.value = [updated, ...copy];
            convEntry.updatedAt = Date.now();
        } else {
            RAM_CACHE.delete('oxypace_cached_conversations');
        }
    }
};
