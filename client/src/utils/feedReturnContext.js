/**
 * Portal Feed Return Context
 *
 * Preserves the full loaded post list, exact clicked post ID, and exact viewport pixel
 * offset when navigating from a Portal channel feed to /post/:id (or /profile/:username),
 * so returning even hundreds of posts deep snaps back to the exact post with zero drift
 * even while images, ads, link previews, or newly-arrived posts above settle asynchronously.
 */

import { getCached, setCached } from './memoryCache';
import { useGlobalStore } from '../store/useGlobalStore';

const RETURN_CTX_KEY = 'oxypace_return_feed_context';
const RETURN_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CACHED_FEED_POSTS = 1000;

export const getActivePortalFeedElement = () => {
    if (typeof document === 'undefined') return null;
    return (
        document.querySelector('.portal-feed-container.discord-feed') ||
        document.querySelector('.discord-feed') ||
        document.querySelector('.portal-feed-container') ||
        document.querySelector('.content-scroll-area')
    );
};

/**
 * Saves full feed snapshot + exact viewport offset of the clicked post
 * right before leaving a Portal channel feed.
 */
export const saveFeedReturnContext = (post, overrides = {}) => {
    if (typeof window === 'undefined' || !post) return null;
    try {
        const pathMatch = window.location.pathname.match(/^\/portal\/([^/?#]+)/);
        if (!pathMatch && !overrides.portalId) {
            // Only save portal return context when actually navigating from a Portal feed
            return null;
        }

        const portalId = String(
            overrides.portalId ||
            pathMatch?.[1] ||
            (typeof post.portal === 'object' ? post.portal?._id : post.portal) ||
            ''
        );
        const channelId = String(
            overrides.channelId ||
            (typeof post.channel === 'object' ? post.channel?._id : post.channel) ||
            ''
        );
        const postId = String(overrides.postId || post._id || '');
        if (!portalId || !postId) return null;

        const feedEl = getActivePortalFeedElement();
        const postEl = document.getElementById(`post-${postId}`);

        let postOffsetTop = null;
        if (feedEl && postEl) {
            const feedRect = feedEl.getBoundingClientRect();
            const postRect = postEl.getBoundingClientRect();
            postOffsetTop = Math.round(postRect.top - feedRect.top);
        }

        const currentFeedPosts = useGlobalStore.getState().posts;
        let postIndex = -1;
        let loadedCount = 0;

        if (Array.isArray(currentFeedPosts) && currentFeedPosts.length > 0) {
            loadedCount = currentFeedPosts.length;
            postIndex = currentFeedPosts.findIndex((p) => String(p?._id) === postId);

            // Preserve the ENTIRE loaded list (up to 1000 posts) so deep-scroll returns never lose tail posts
            const snapshot =
                currentFeedPosts.length > MAX_CACHED_FEED_POSTS
                    ? currentFeedPosts.slice(0, Math.max(MAX_CACHED_FEED_POSTS, postIndex + 20))
                    : currentFeedPosts.slice();

            if (channelId) {
                setCached(`return_feed_${portalId}_${channelId}`, snapshot);
                setCached(`portal_posts_${portalId}_${channelId}`, snapshot);
            }
        }

        const ctx = {
            pathname: window.location.pathname,
            portalId,
            channelId: channelId || null,
            postId,
            postIndex,
            loadedCount,
            scrollTop: feedEl ? Math.round(feedEl.scrollTop) : Math.round(window.scrollY || 0),
            postOffsetTop,
            timestamp: Date.now(),
        };

        sessionStorage.setItem(RETURN_CTX_KEY, JSON.stringify(ctx));
        return ctx;
    } catch (_) {
        return null;
    }
};

export const readFreshReturnFeedContext = (portalId) => {
    if (typeof window === 'undefined') return null;
    try {
        const raw = sessionStorage.getItem(RETURN_CTX_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (
            parsed &&
            parsed.portalId &&
            (!portalId || String(parsed.portalId) === String(portalId)) &&
            Date.now() - (parsed.timestamp || 0) < RETURN_TTL_MS
        ) {
            return parsed;
        }
    } catch (_) {}
    return null;
};

export const clearFeedReturnContext = () => {
    try {
        sessionStorage.removeItem(RETURN_CTX_KEY);
    } catch (_) {}
};

export const getReturnFeedPostsSnapshot = (portalId, channelId) => {
    if (!portalId || !channelId) return null;
    const snap = getCached(`return_feed_${portalId}_${channelId}`);
    if (Array.isArray(snap) && snap.length > 0) return snap;
    return null;
};

/**
 * Locks the target post element cleanly at the exact viewport offset where the user left it.
 * Returns true if the target post element was found and positioned.
 */
export const pinPostInFeedContainer = (feedEl, ctx) => {
    if (!ctx) return false;
    const postEl = ctx.postId ? document.getElementById(`post-${ctx.postId}`) : null;

    if (postEl && feedEl && feedEl.contains(postEl)) {
        const feedRect = feedEl.getBoundingClientRect();
        const postRect = postEl.getBoundingClientRect();
        const maxSafeOffset = Math.max(24, feedRect.height - Math.min(postRect.height, 140) - 24);
        const desiredOffset =
            typeof ctx.postOffsetTop === 'number' && !Number.isNaN(ctx.postOffsetTop)
                ? Math.max(12, Math.min(ctx.postOffsetTop, maxSafeOffset))
                : Math.max(16, Math.round(feedRect.height / 2 - Math.min(postRect.height, feedRect.height * 0.7) / 2));

        const currentOffset = postRect.top - feedRect.top;
        const delta = currentOffset - desiredOffset;
        if (Math.abs(delta) >= 1) {
            feedEl.scrollTop = Math.max(0, Math.round(feedEl.scrollTop + delta));
        }
        return true;
    }

    if (postEl) {
        postEl.scrollIntoView({ behavior: 'instant', block: 'center' });
        return true;
    }

    if (feedEl && typeof ctx.scrollTop === 'number' && ctx.scrollTop > 0) {
        if (Math.abs(feedEl.scrollTop - ctx.scrollTop) >= 2) {
            feedEl.scrollTop = ctx.scrollTop;
        }
    }
    return false;
};
