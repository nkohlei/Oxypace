/**
 * Tracks whether the full live voice/conference room stage is currently
 * mounted and visible in the main viewport for a given `portalId:channelId`.
 * Used by GlobalVideoPIP on Desktop Web to automatically float the participant
 * camera window whenever the user navigates away, switches channels, or
 * obscures the live room view, and to auto-dock when returning.
 */

const visibleStageCounts = new Map(); // roomKey -> number of visible mounted instances
const listeners = new Set();

export const makeVoiceStageKey = (portalId, channelId) => {
    if (!portalId || !channelId) return '';
    return `${String(portalId)}:${String(channelId)}`;
};

const notifyListeners = () => {
    listeners.forEach((fn) => {
        try {
            fn();
        } catch (_) {}
    });
};

export const setVoiceStageVisible = (roomKey, isVisible) => {
    if (!roomKey) return;
    const prev = visibleStageCounts.get(roomKey) || 0;
    const next = isVisible ? prev + 1 : Math.max(0, prev - 1);
    if (next === 0) {
        visibleStageCounts.delete(roomKey);
    } else {
        visibleStageCounts.set(roomKey, next);
    }
    if ((prev > 0) !== (next > 0)) {
        notifyListeners();
    }
};

export const isVoiceStageVisible = (roomKey) => {
    if (!roomKey) return false;
    return (visibleStageCounts.get(roomKey) || 0) > 0;
};

export const subscribeVoiceStageVisibility = (listener) => {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};
