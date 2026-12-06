// Fresh-First Cache Policy:
// Stale-while-revalidate hydration from RAM/sessionStorage/localStorage is intentionally disabled
// so users NEVER see outdated portal names, badges, avatars, profiles, or posts flash before live API data arrives.

const STALE_KEY_PREFIXES = [
    'oxypace_portal_cache_',
    'portal_posts_',
    'oxypace_cached_profile_',
    'oxypace_cached_explore_portals',
    'oxypace_cached_conversations',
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
                if (k && STALE_KEY_PREFIXES.some((prefix) => k.startsWith(prefix))) {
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

// Purge any legacy stale snapshots left over from previous builds once on boot
purgeStaleClientCaches();

export const getCached = () => null;

export const setRamOnly = () => {};

export const setCached = (key) => {
    if (!key || typeof window === 'undefined') return;
    try { window.sessionStorage?.removeItem(key); } catch (_) {}
    try { window.localStorage?.removeItem(key); } catch (_) {}
};

export const clearMemoryCache = () => {
    purgeStaleClientCaches();
};

export const persistLocalIdle = (key, value) => {
    if (!key || typeof window === 'undefined') return;
    // Keep writing offline fallback metadata only (never hydrated before live /api/users/me)
    try {
        window.localStorage?.setItem(key, JSON.stringify(value));
    } catch (_) {}
};
