import { getImageUrl } from './imageUtils';
import { isPerfLiteActive } from './performanceMode';

const preloadedSet = new Set();
const MAX_PRELOAD_ITEMS = 1500;

// Queue management with bounded concurrency
const PRELOAD_QUEUE = [];
let activePreloads = 0;
const MAX_CONCURRENT_PRELOADS = 3;

function processQueue() {
    while (activePreloads < MAX_CONCURRENT_PRELOADS && PRELOAD_QUEUE.length > 0) {
        const item = PRELOAD_QUEUE.shift();
        if (!item) continue;
        const { resolved, priority } = item;

        activePreloads++;
        const img = new window.Image();
        img.decoding = 'async';
        if ('fetchPriority' in img) {
            img.fetchPriority = priority;
        }

        const done = () => {
            activePreloads--;
            img.onload = null;
            img.onerror = null;
            processQueue();
        };

        img.onload = done;
        img.onerror = done;
        img.src = resolved;
    }
}

/**
 * Preload an image URL into browser cache with optional priority ('high' | 'low').
 * Disabled under perf-lite (Android / low-end devices) to avoid bandwidth and decode contention.
 */
export const preloadImage = (url, sizeType = 'original', priority = 'low') => {
    if (!url || typeof window === 'undefined' || isPerfLiteActive()) return;
    const resolved = getImageUrl(url, sizeType);
    if (!resolved || preloadedSet.has(resolved)) return;

    if (preloadedSet.size >= MAX_PRELOAD_ITEMS) {
        const first = preloadedSet.keys().next().value;
        if (first) preloadedSet.delete(first);
    }
    preloadedSet.add(resolved);

    // If high priority (e.g. above-the-fold first items), insert at head of queue
    if (priority === 'high') {
        PRELOAD_QUEUE.unshift({ resolved, priority: 'high' });
    } else {
        PRELOAD_QUEUE.push({ resolved, priority: 'low' });
    }
    processQueue();
};

/**
 * Preload multiple image URLs into browser cache.
 */
export const preloadImages = (urls = [], sizeType = 'original', priority = 'low') => {
    if (!Array.isArray(urls) || typeof window === 'undefined' || isPerfLiteActive()) return;
    urls.forEach((u) => preloadImage(u, sizeType, priority));
};

/**
 * Preload lightweight portal avatar thumbnails only (never eagerly preload full banners or GIFs,
 * so native loading="lazy" protects LCP and keeps network payload lean).
 */
export const preloadPortals = (portals = []) => {
    if (!Array.isArray(portals) || typeof window === 'undefined' || isPerfLiteActive()) return;
    portals.slice(0, 8).forEach((p) => {
        if (!p) return;
        const avatar = p.avatar;
        if (avatar && !avatar.startsWith('/defaults/') && !/\.gif($|\?)/i.test(avatar)) {
            preloadImage(avatar, 'thumbnail', 'low');
        }
    });
};

/**
 * Preload user avatar thumbnails (skip oversized animated GIFs).
 */
export const preloadUsers = (users = []) => {
    if (!Array.isArray(users) || typeof window === 'undefined' || isPerfLiteActive()) return;
    users.slice(0, 12).forEach((u) => {
        if (!u) return;
        const avatar = u.profile?.avatar || u.avatar;
        if (avatar && !avatar.startsWith('/defaults/') && !/\.gif($|\?)/i.test(avatar)) {
            preloadImage(avatar, 'thumbnail', 'low');
        }
    });
};

/**
 * Preload ONLY lightweight WebP feed previews & avatar thumbnails for the top 4 visible posts.
 * Never eagerly prefetch full-resolution original post images or below-the-fold carousels.
 */
export const preloadPosts = (posts = []) => {
    if (!Array.isArray(posts) || typeof window === 'undefined' || isPerfLiteActive()) return;

    posts.slice(0, 4).forEach((post, idx) => {
        if (!post) return;
        const priority = idx < 2 ? 'high' : 'low';
        const author = post.author;
        if (author) {
            const avatar = author.profile?.avatar || author.avatar;
            if (avatar && !avatar.startsWith('/defaults/') && !/\.gif($|\?)/i.test(avatar)) {
                preloadImage(avatar, 'thumbnail', 'low');
            }
        }
        // Only preload lightweight pre-generated WebP feed preview (never full-res 4K original)
        const preview = (Array.isArray(post.mediaPreviews) && post.mediaPreviews[0]) || post.mediaPreview || null;
        if (preview && typeof preview === 'string') {
            preloadImage(preview, 'feed', priority);
        }
    });
};

/**
 * Preload lightweight message avatars & WebP previews only (never full original chat media).
 */
export const preloadMessages = (messages = []) => {
    if (!Array.isArray(messages) || typeof window === 'undefined' || isPerfLiteActive()) return;
    messages.slice(-10).forEach((msg) => {
        if (!msg) return;
        const sender = msg.sender;
        if (sender) {
            const avatar = sender.profile?.avatar || sender.avatar;
            if (avatar && !avatar.startsWith('/defaults/') && !/\.gif($|\?)/i.test(avatar)) {
                preloadImage(avatar, 'thumbnail', 'low');
            }
        }
        if (msg.mediaPreview && typeof msg.mediaPreview === 'string') {
            preloadImage(msg.mediaPreview, 'feed', 'low');
        }
    });
};
