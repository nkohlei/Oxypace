// Parallel Zero-Waterfall Boot & Intent Prefetcher
// -----------------------------------------------------------------------------
// Starts critical API requests at t = 0ms (before React even mounts) so:
//   /api/users/me + /api/badges + active route data
// ALL resolve in a SINGLE parallel network round-trip with 100% LIVE data.
// Also provides deduplicated hover/pointer-down intent prefetching for instant
// 0ms route & channel transitions.

import axios from 'axios';
import { getCached, isCacheFresh, setCached } from './memoryCache';

const INFLIGHT = new Map();
let bootInitialized = false;

const trackInflight = (key, promiseFactory) => {
    if (INFLIGHT.has(key)) {
        return INFLIGHT.get(key);
    }
    const p = Promise.resolve()
        .then(promiseFactory)
        .finally(() => {
            if (INFLIGHT.get(key) === p) {
                INFLIGHT.delete(key);
            }
        });
    INFLIGHT.set(key, p);
    return p;
};

/**
 * Consume an in-flight boot/prefetch promise if one already exists.
 * Returns null if no request is currently in flight for `key`.
 */
export const consumeInflightRequest = (key) => {
    return INFLIGHT.get(key) || null;
};

/**
 * Kick off parallel boot requests at module startup (called from main.jsx right
 * after axios.defaults.baseURL & Authorization header are configured).
 */
export const startBootPrefetch = () => {
    if (bootInitialized || typeof window === 'undefined') return;
    bootInitialized = true;

    // 1. Always fetch live badge definitions in parallel from t = 0ms
    trackInflight('boot:badges', () =>
        axios
            .get('/api/badges')
            .then((res) => res.data)
            .catch(() => null)
    );

    const token = localStorage.getItem('token');
    if (!token) return;

    const authHeaders = { Authorization: `Bearer ${token}` };

    // 2. Fetch live authenticated user in parallel from t = 0ms
    trackInflight('boot:me', () =>
        axios.get('/api/users/me', { headers: authHeaders })
    );

    // 3. Inspect current pathname & start route-specific live fetch + chunk warm in parallel!
    const path = window.location.pathname || '/';
    const searchParams = new URLSearchParams(window.location.search || '');

    const portalMatch = path.match(/^\/portal\/([a-fA-F0-9]{24})/);
    if (portalMatch) {
        const portalId = portalMatch[1];
        const chHint = searchParams.get('channel') || 'general';
        import('../pages/Portal').catch(() => {});
        trackInflight(`portal:${portalId}`, () =>
            axios
                .get(`/api/portals/${portalId}`, { headers: authHeaders })
                .then((res) => {
                    if (res?.data?._id) {
                        setCached(`oxypace_portal_cache_${portalId}`, res.data);
                    }
                    return res;
                })
                .catch(() => null)
        );
        trackInflight(`portal_posts:${portalId}:${chHint}`, () =>
            axios
                .get(`/api/portals/${portalId}/posts?channel=${encodeURIComponent(chHint)}&limit=10`, {
                    headers: authHeaders,
                })
                .catch(() => null)
        );
        return;
    }

    const profileMatch = path.match(/^\/profile\/([^/?#]+)/);
    if (profileMatch) {
        const uname = decodeURIComponent(profileMatch[1]);
        import('../pages/Profile').catch(() => {});
        trackInflight(`profile:${uname}`, () =>
            axios
                .get(`/api/users/${encodeURIComponent(uname)}`, { headers: authHeaders })
                .then((res) => {
                    if (res?.data) {
                        setCached(`oxypace_cached_profile_${uname}`, res.data);
                    }
                    return res;
                })
                .catch(() => null)
        );
        return;
    }

    if (path === '/profile') {
        import('../pages/Profile').catch(() => {});
        return;
    }

    if (path === '/inbox' || path === '/messages' || path.startsWith('/messages/')) {
        import('../pages/Inbox').catch(() => {});
        trackInflight('inbox:conversations', () =>
            axios
                .get('/api/messages/conversations', { headers: authHeaders })
                .then((res) => {
                    if (Array.isArray(res?.data)) {
                        setCached('oxypace_cached_conversations', res.data);
                    }
                    return res;
                })
                .catch(() => null)
        );
        return;
    }

    if (path === '/search') {
        import('../pages/Search').catch(() => {});
        trackInflight('explore:portals', () =>
            axios
                .get('/api/portals?keyword=', { headers: authHeaders })
                .then((res) => {
                    if (Array.isArray(res?.data)) {
                        setCached('oxypace_cached_explore_portals', res.data);
                    }
                    return res;
                })
                .catch(() => null)
        );
    }
};

// -----------------------------------------------------------------------------
// Hover / Pointer-Down Intent Prefetchers (deduplicated, respects fresh cache)
// -----------------------------------------------------------------------------

export const prefetchPortal = (portalId) => {
    if (!portalId) return;
    const idStr = String(portalId);
    const cacheKey = `oxypace_portal_cache_${idStr}`;
    const existing = getCached(cacheKey);
    if (existing && isCacheFresh(cacheKey, 25000)) {
        // Also ensure first text channel's posts are warm
        const firstCh = existing.channels?.find((c) => c.type !== 'voice' && c.type !== 'conference') || existing.channels?.[0];
        if (firstCh?._id) {
            prefetchChannelPosts(idStr, firstCh._id);
        }
        return;
    }

    const token = localStorage.getItem('token');
    const config = token ? { headers: { Authorization: `Bearer ${token}` } } : {};

    trackInflight(`portal:${idStr}`, () =>
        axios
            .get(`/api/portals/${idStr}`, config)
            .then((res) => {
                if (res?.data?._id) {
                    setCached(cacheKey, res.data);
                    const firstCh = res.data.channels?.find((c) => c.type !== 'voice' && c.type !== 'conference') || res.data.channels?.[0];
                    if (firstCh?._id) {
                        prefetchChannelPosts(idStr, firstCh._id);
                    }
                }
                return res;
            })
            .catch(() => null)
    );
};

export const prefetchChannelPosts = (portalId, channelId) => {
    if (!portalId || !channelId) return;
    const pStr = String(portalId);
    const cStr = String(channelId);
    const cacheKey = `portal_posts_${pStr}_${cStr}`;
    if (isCacheFresh(cacheKey, 20000)) return;

    const token = localStorage.getItem('token');
    const config = token ? { headers: { Authorization: `Bearer ${token}` } } : {};

    trackInflight(`portal_posts:${pStr}:${cStr}`, () =>
        axios
            .get(`/api/portals/${pStr}/posts?channel=${encodeURIComponent(cStr)}&limit=10`, config)
            .then((res) => {
                if (Array.isArray(res?.data)) {
                    setCached(cacheKey, res.data.slice(0, 15));
                }
                return res;
            })
            .catch(() => null)
    );
};

export const prefetchExplore = () => {
    if (isCacheFresh('oxypace_cached_explore_portals', 25000)) return;
    const token = localStorage.getItem('token');
    const config = token ? { headers: { Authorization: `Bearer ${token}` } } : {};
    trackInflight('explore:portals', () =>
        axios
            .get('/api/portals?keyword=', config)
            .then((res) => {
                if (Array.isArray(res?.data)) {
                    setCached('oxypace_cached_explore_portals', res.data);
                }
                return res;
            })
            .catch(() => null)
    );
};

export const prefetchInbox = () => {
    if (isCacheFresh('oxypace_cached_conversations', 15000)) return;
    const token = localStorage.getItem('token');
    if (!token) return;
    trackInflight('inbox:conversations', () =>
        axios
            .get('/api/messages/conversations', { headers: { Authorization: `Bearer ${token}` } })
            .then((res) => {
                if (Array.isArray(res?.data)) {
                    setCached('oxypace_cached_conversations', res.data);
                }
                return res;
            })
            .catch(() => null)
    );
};

export const prefetchProfile = (username) => {
    if (!username) return;
    const cacheKey = `oxypace_cached_profile_${username}`;
    if (isCacheFresh(cacheKey, 20000)) return;
    const token = localStorage.getItem('token');
    const config = token ? { headers: { Authorization: `Bearer ${token}` } } : {};
    trackInflight(`profile:${username}`, () =>
        axios
            .get(`/api/users/${encodeURIComponent(username)}`, config)
            .then((res) => {
                if (res?.data) {
                    setCached(cacheKey, res.data);
                }
                return res;
            })
            .catch(() => null)
    );
};
