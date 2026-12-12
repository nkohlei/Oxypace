/**
 * Persistent Active Chat Return Context
 *
 * Ensures seamless return to the exact DM conversation, exact scroll/message anchor,
 * and unsent draft text after leaving a chat for:
 *  - In-app links (shared posts, portals, profiles, comments, internal Oxypace URLs)
 *  - External links / apps (YouTube, Chrome Custom Tabs, Instagram, PDFs, phone/mail)
 *  - Backgrounding or Android WebView low-memory eviction (cold resume within TTL)
 */

const SESSION_KEY = 'oxypace_chat_return_v1';
const LOCAL_RESUME_KEY = 'oxypace_chat_external_resume_v1';

const IN_APP_TTL_MS = 30 * 60 * 1000;      // 30 minutes for in-app Back return
const EXTERNAL_TTL_MS = 30 * 60 * 1000;    // 30 minutes for returning from external app / cold restart

let activeSnapshotter = null;
let lastInAppLeaveAt = 0;

const safeParse = (raw) => {
    if (!raw) return null;
    try {
        return JSON.parse(raw);
    } catch (_) {
        return null;
    }
};

export const getCurrentOwnerUserId = () => {
    try {
        const raw = localStorage.getItem('user');
        if (!raw) return '';
        const parsed = JSON.parse(raw);
        return parsed?._id ? String(parsed._id) : '';
    } catch (_) {
        return '';
    }
};

export const buildPartnerSnapshot = (partner) => {
    if (!partner || !partner._id) return null;
    return {
        _id: String(partner._id),
        username: partner.username || '',
        profile: partner.profile ? {
            displayName: partner.profile.displayName || '',
            avatar: partner.profile.avatar || '',
            lowResAvatar: partner.profile.lowResAvatar || '',
            bio: partner.profile.bio || '',
        } : {},
        verificationBadge: partner.verificationBadge || null,
        customBadge: partner.customBadge || null,
        isDeleted: Boolean(partner.isDeleted),
        isSystemAccount: Boolean(partner.isSystemAccount),
        canMessage: partner.canMessage,
        dmBlockReason: partner.dmBlockReason || '',
        dmSettings: partner.dmSettings,
    };
};

/**
 * Captures the exact scroll position + topmost visible message anchor inside `.messages-container`
 * so returning to a scrolled-up chat restores the exact pixel position even if images load later.
 */
export const captureContainerScrollAnchor = (container, pinnedToBottom) => {
    if (!container) {
        return {
            scrollTop: 0,
            scrollHeight: 0,
            pinnedToBottom: Boolean(pinnedToBottom),
            anchorMessageId: null,
            anchorOffsetTop: 0,
        };
    }

    const scrollTop = Math.max(0, Math.round(container.scrollTop));
    const scrollHeight = Math.max(0, Math.round(container.scrollHeight));
    const distanceFromBottom = container.scrollHeight - container.clientHeight - container.scrollTop;
    const effectivelyPinned = Boolean(pinnedToBottom) || distanceFromBottom <= 48;

    let anchorMessageId = null;
    let anchorOffsetTop = 0;

    if (!effectivelyPinned) {
        try {
            const containerRect = container.getBoundingClientRect();
            const rows = container.querySelectorAll('[data-message-id]');
            for (let i = 0; i < rows.length; i++) {
                const row = rows[i];
                const rect = row.getBoundingClientRect();
                if (rect.bottom > containerRect.top + 8) {
                    anchorMessageId = row.getAttribute('data-message-id');
                    anchorOffsetTop = Math.round(rect.top - containerRect.top);
                    break;
                }
            }
        } catch (_) {
            // Fallback cleanly to scrollTop
        }
    }

    return {
        scrollTop,
        scrollHeight,
        pinnedToBottom: effectivelyPinned,
        anchorMessageId,
        anchorOffsetTop,
    };
};

/**
 * Restores a previously captured scroll anchor inside `.messages-container`.
 * Returns true if restoration was applied.
 */
export const restoreContainerScrollAnchor = (container, snapshot) => {
    if (!container || !snapshot) return false;

    if (snapshot.pinnedToBottom) {
        container.scrollTop = container.scrollHeight;
        return true;
    }

    if (snapshot.anchorMessageId) {
        try {
            const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
                ? CSS.escape(String(snapshot.anchorMessageId))
                : String(snapshot.anchorMessageId).replace(/"/g, '\\"');
            const anchorEl = container.querySelector(`[data-message-id="${escapedId}"]`);
            if (anchorEl) {
                const containerRect = container.getBoundingClientRect();
                const anchorRect = anchorEl.getBoundingClientRect();
                const currentOffsetTop = anchorRect.top - containerRect.top;
                const desiredOffsetTop = Number(snapshot.anchorOffsetTop) || 0;
                const delta = currentOffsetTop - desiredOffsetTop;
                const targetTop = Math.max(0, Math.round(container.scrollTop + delta));
                container.scrollTop = targetTop;
                return true;
            }
        } catch (_) {
            // Fallback to raw scrollTop below
        }
    }

    if (typeof snapshot.scrollTop === 'number' && snapshot.scrollTop >= 0) {
        container.scrollTop = snapshot.scrollTop;
        return true;
    }

    return false;
};

export const saveChatReturnSnapshot = (payload) => {
    if (!payload || !payload.partnerId) return null;
    const ownerUserId = payload.ownerUserId || getCurrentOwnerUserId();
    if (!ownerUserId) return null;

    const record = {
        ownerUserId: String(ownerUserId),
        partnerId: String(payload.partnerId),
        partnerUsername: payload.partnerUsername || payload.partnerSnapshot?.username || '',
        partnerSnapshot: payload.partnerSnapshot || null,
        route: `/messages/${payload.partnerId}`,
        scrollTop: Number(payload.scrollTop) || 0,
        scrollHeight: Number(payload.scrollHeight) || 0,
        pinnedToBottom: payload.pinnedToBottom !== false,
        anchorMessageId: payload.anchorMessageId || null,
        anchorOffsetTop: Number(payload.anchorOffsetTop) || 0,
        draftText: typeof payload.draftText === 'string' ? payload.draftText : '',
        reason: payload.reason || 'in_chat',
        updatedAt: Date.now(),
    };

    try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(record));
    } catch (_) {}

    // Persist in localStorage too so Android OS WebView eviction / reload after switching
    // to an external app (YouTube, Chrome, Instagram, etc.) can resume the exact chat.
    if (record.reason === 'external_app' || record.reason === 'backgrounded' || record.reason === 'in_chat') {
        try {
            localStorage.setItem(LOCAL_RESUME_KEY, JSON.stringify(record));
        } catch (_) {}
    }

    if (record.reason === 'in_app_link') {
        lastInAppLeaveAt = Date.now();
    }

    return record;
};

export const getChatReturnSnapshot = (expectedOwnerId = null) => {
    const ownerId = expectedOwnerId ? String(expectedOwnerId) : getCurrentOwnerUserId();
    const sessionSnap = safeParse(sessionStorage.getItem(SESSION_KEY));
    if (sessionSnap && sessionSnap.partnerId) {
        const age = Date.now() - (sessionSnap.updatedAt || 0);
        if (age <= IN_APP_TTL_MS && (!ownerId || String(sessionSnap.ownerUserId) === ownerId)) {
            return sessionSnap;
        }
    }

    const localSnap = safeParse(localStorage.getItem(LOCAL_RESUME_KEY));
    if (localSnap && localSnap.partnerId) {
        const age = Date.now() - (localSnap.updatedAt || 0);
        if (age <= EXTERNAL_TTL_MS && (!ownerId || String(localSnap.ownerUserId) === ownerId)) {
            return localSnap;
        }
    }

    return null;
};

export const getChatReturnSnapshotFor = (partnerIdentifier, expectedOwnerId = null) => {
    if (!partnerIdentifier) return null;
    const snap = getChatReturnSnapshot(expectedOwnerId);
    if (!snap) return null;
    const target = String(partnerIdentifier).toLowerCase();
    const matchesId = snap.partnerId && String(snap.partnerId).toLowerCase() === target;
    const matchesUser = snap.partnerUsername && String(snap.partnerUsername).toLowerCase() === target;
    return matchesId || matchesUser ? snap : null;
};

export const getPendingExternalChatResume = (expectedOwnerId = null) => {
    const ownerId = expectedOwnerId ? String(expectedOwnerId) : getCurrentOwnerUserId();
    if (!ownerId) return null;
    const localSnap = safeParse(localStorage.getItem(LOCAL_RESUME_KEY));
    if (!localSnap || !localSnap.partnerId) return null;
    if (String(localSnap.ownerUserId) !== ownerId) return null;
    const age = Date.now() - (localSnap.updatedAt || 0);
    if (age > EXTERNAL_TTL_MS) {
        try { localStorage.removeItem(LOCAL_RESUME_KEY); } catch (_) {}
        return null;
    }
    if (localSnap.reason === 'external_app' || localSnap.reason === 'backgrounded' || localSnap.reason === 'in_chat') {
        return localSnap;
    }
    return null;
};

export const getInAppChatReturnTarget = (expectedOwnerId = null) => {
    const snap = getChatReturnSnapshot(expectedOwnerId);
    if (!snap || snap.reason !== 'in_app_link') return null;
    return snap;
};

export const wasJustLeftForInAppLink = () => Date.now() - lastInAppLeaveAt < 2500;

export const clearExternalChatResume = () => {
    try { localStorage.removeItem(LOCAL_RESUME_KEY); } catch (_) {}
};

export const clearChatReturnSnapshot = () => {
    lastInAppLeaveAt = 0;
    try { sessionStorage.removeItem(SESSION_KEY); } catch (_) {}
    try { localStorage.removeItem(LOCAL_RESUME_KEY); } catch (_) {}
};

/**
 * Registers Inbox's live snapshot callback while a chat is open.
 */
export const registerActiveChatSnapshotter = (fn) => {
    activeSnapshotter = typeof fn === 'function' ? fn : null;
    return () => {
        if (activeSnapshotter === fn) {
            activeSnapshotter = null;
        }
    };
};

/**
 * Synchronously captures the active chat's exact scroll/anchor/draft state
 * right before navigating to an in-app route or launching an external app/browser.
 */
export const notifyBeforeChatNavigation = (reason = 'in_app_link') => {
    if (reason === 'in_app_link') {
        lastInAppLeaveAt = Date.now();
    }
    if (typeof activeSnapshotter === 'function') {
        try {
            return activeSnapshotter(reason);
        } catch (_) {
            return null;
        }
    }
    return null;
};

/**
 * Extracts an internal Oxypace SPA route from a full URL if it points to an
 * in-app resource (post, portal, profile, comment, messages/inbox, blog).
 * Returns null for external domains or non-SPA paths.
 */
export const getInternalOxypaceRoute = (rawUrl) => {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;

    if (trimmed.startsWith('/')) {
        if (
            trimmed.startsWith('/post/') ||
            trimmed.startsWith('/portal/') ||
            trimmed.startsWith('/profile/') ||
            trimmed.startsWith('/comment/') ||
            trimmed.startsWith('/messages') ||
            trimmed.startsWith('/inbox') ||
            trimmed.startsWith('/blog')
        ) {
            return trimmed;
        }
        return null;
    }

    try {
        const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
        const parsed = new URL(normalized);
        const host = (parsed.hostname || '').toLowerCase();
        const isOxypaceHost =
            host === 'oxypace.com.tr' ||
            host === 'www.oxypace.com.tr' ||
            (typeof window !== 'undefined' && host === window.location.hostname.toLowerCase() && host !== 'localhost');

        if (!isOxypaceHost) return null;

        const path = parsed.pathname || '';
        if (
            path.startsWith('/post/') ||
            path.startsWith('/portal/') ||
            path.startsWith('/profile/') ||
            path.startsWith('/comment/') ||
            path.startsWith('/messages') ||
            path.startsWith('/inbox') ||
            path.startsWith('/blog')
        ) {
            return `${path}${parsed.search || ''}${parsed.hash || ''}`;
        }
    } catch (_) {
        return null;
    }

    return null;
};
