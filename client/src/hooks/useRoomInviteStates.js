import { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { useSocket } from '../context/SocketContext';

export const formatInviteCountdown = (seconds) => {
    const secs = Math.max(0, Math.ceil(Number(seconds) || 0));
    if (secs >= 60) {
        const m = Math.floor(secs / 60);
        const s = secs % 60;
        return `${m}:${s < 10 ? '0' : ''}${s}`;
    }
    return `${secs}s`;
};

/**
 * Shared room-wide live invite state hook.
 * Keeps ALL participants in a live voice/conference room synchronized on:
 *  - 30s room-wide invite cooldowns (broadcast via `voice:invite-cooldown-update`)
 *  - 10m global decline blocks (broadcast via `voice:invite-declined-global`)
 *  - Initial server snapshot (`GET /api/voice/invite-status/:portalId/:channelId`)
 */
export function useRoomInviteStates(portalId, channelId, isOpen = false) {
    const { socket } = useSocket();
    // Map: userId -> { type: 'invited' | 'declined', expiresAt: localEpochMs, invitedByName?: string }
    const [entries, setEntries] = useState({});
    const [nowMs, setNowMs] = useState(() => Date.now());
    const [inviteNotice, setInviteNotice] = useState('');
    const noticeTimerRef = useRef(null);

    const showNotice = useCallback((msg) => {
        if (!msg) return;
        setInviteNotice(msg);
        if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = setTimeout(() => setInviteNotice(''), 4200);
    }, []);

    useEffect(() => {
        return () => {
            if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
        };
    }, []);

    // Convert server expiresAt/remainingSeconds into local clock epoch ms cleanly
    const toLocalExpiresAt = useCallback((expiresAt, remainingSeconds, serverNow) => {
        const localNow = Date.now();
        if (Number.isFinite(Number(expiresAt)) && Number(expiresAt) > 0 && Number.isFinite(Number(serverNow)) && Number(serverNow) > 0) {
            const delta = Number(expiresAt) - Number(serverNow);
            return localNow + Math.max(0, delta);
        }
        if (Number.isFinite(Number(remainingSeconds)) && Number(remainingSeconds) > 0) {
            return localNow + Number(remainingSeconds) * 1000;
        }
        if (Number.isFinite(Number(expiresAt)) && Number(expiresAt) > localNow) {
            return Number(expiresAt);
        }
        return 0;
    }, []);

    // Fetch current room-wide cooldowns & global decline blocks when panel opens or room changes
    const refreshInviteStates = useCallback(async () => {
        if (!portalId || !channelId) return;
        try {
            const res = await axios.get(`/api/voice/invite-status/${portalId}/${channelId}`);
            const states = res.data?.states || {};
            const serverNow = res.data?.serverNow || Date.now();
            const next = {};
            Object.entries(states).forEach(([uid, st]) => {
                if (!st) return;
                const localExp = toLocalExpiresAt(st.expiresAt, st.remainingSeconds, serverNow);
                if (localExp > Date.now()) {
                    next[String(uid)] = {
                        type: st.type === 'declined' ? 'declined' : 'invited',
                        expiresAt: localExp,
                        invitedByName: st.invitedByName || '',
                    };
                }
            });
            setEntries(next);
            setNowMs(Date.now());
        } catch (err) {
            console.warn('[useRoomInviteStates] Failed to fetch room invite status:', err?.message || err);
        }
    }, [portalId, channelId, toLocalExpiresAt]);

    useEffect(() => {
        if (isOpen && portalId && channelId) {
            refreshInviteStates();
        }
    }, [isOpen, portalId, channelId, refreshInviteStates]);

    // Real-time Socket.IO sync across ALL room participants
    useEffect(() => {
        if (!socket || !portalId || !channelId) return;

        const onRoomCooldownUpdate = (payload) => {
            if (!payload || !payload.targetUserId) return;
            if (String(payload.portalId) !== String(portalId) || String(payload.channelId) !== String(channelId)) {
                return;
            }
            const localExp = toLocalExpiresAt(payload.expiresAt, payload.remainingSeconds, payload.serverNow);
            if (localExp <= Date.now()) return;
            const uid = String(payload.targetUserId);
            setEntries((prev) => {
                // Never let a shorter 30s invite overwrite an active 10m decline block
                const existing = prev[uid];
                if (existing && existing.type === 'declined' && existing.expiresAt > localExp) {
                    return prev;
                }
                return {
                    ...prev,
                    [uid]: {
                        type: payload.type === 'declined' ? 'declined' : 'invited',
                        expiresAt: localExp,
                        invitedByName: payload.invitedByName || '',
                    },
                };
            });
            setNowMs(Date.now());
        };

        const onGlobalDeclined = (payload) => {
            if (!payload || !payload.targetUserId) return;
            const localExp = toLocalExpiresAt(payload.expiresAt, payload.remainingSeconds, payload.serverNow);
            if (localExp <= Date.now()) return;
            const uid = String(payload.targetUserId);
            setEntries((prev) => ({
                ...prev,
                [uid]: {
                    type: 'declined',
                    expiresAt: localExp,
                },
            }));
            setNowMs(Date.now());
        };

        socket.on('voice:invite-cooldown-update', onRoomCooldownUpdate);
        socket.on('voice:invite-declined-global', onGlobalDeclined);

        return () => {
            socket.off('voice:invite-cooldown-update', onRoomCooldownUpdate);
            socket.off('voice:invite-declined-global', onGlobalDeclined);
        };
    }, [socket, portalId, channelId, toLocalExpiresAt]);

    // 1-second lightweight ticker ONLY while at least one countdown is active
    const hasActiveEntries = Object.keys(entries).length > 0;
    useEffect(() => {
        if (!hasActiveEntries) return;
        const interval = setInterval(() => {
            const current = Date.now();
            setNowMs(current);
            setEntries((prev) => {
                let changed = false;
                const next = {};
                Object.entries(prev).forEach(([uid, item]) => {
                    if (item && item.expiresAt > current) {
                        next[uid] = item;
                    } else {
                        changed = true;
                    }
                });
                return changed ? next : prev;
            });
        }, 1000);
        return () => clearInterval(interval);
    }, [hasActiveEntries]);

    const getInviteState = useCallback(
        (userId) => {
            const uid = String(userId || '');
            const item = entries[uid];
            if (!item || item.expiresAt <= nowMs) {
                return {
                    active: false,
                    type: null,
                    remainingSeconds: 0,
                    formattedTimer: '',
                    invitedByName: '',
                };
            }
            const remainingSeconds = Math.max(1, Math.ceil((item.expiresAt - nowMs) / 1000));
            return {
                active: true,
                type: item.type,
                remainingSeconds,
                formattedTimer: formatInviteCountdown(remainingSeconds),
                invitedByName: item.invitedByName || '',
            };
        },
        [entries, nowMs]
    );

    const sendInvite = useCallback(
        async (targetUserId) => {
            const uid = String(targetUserId || '');
            if (!uid || !portalId || !channelId) return false;
            const currentState = entries[uid];
            if (currentState && currentState.expiresAt > Date.now()) {
                return false;
            }

            const optimisticExpiresAt = Date.now() + 30000;
            setEntries((prev) => ({
                ...prev,
                [uid]: { type: 'invited', expiresAt: optimisticExpiresAt },
            }));
            setNowMs(Date.now());

            try {
                const res = await axios.post('/api/voice/invite', {
                    portalId,
                    channelId,
                    targetUserIds: [uid],
                });
                const serverCd = res.data?.cooldowns?.[uid];
                if (serverCd) {
                    const syncedExp = toLocalExpiresAt(serverCd.expiresAt, serverCd.remainingSeconds, res.data?.serverNow);
                    if (syncedExp > Date.now()) {
                        setEntries((prev) => ({
                            ...prev,
                            [uid]: {
                                type: 'invited',
                                expiresAt: syncedExp,
                                invitedByName: serverCd.invitedByName || '',
                            },
                        }));
                    }
                }
                return true;
            } catch (error) {
                const errData = error?.response?.data;
                if (error?.response?.status === 429 && errData) {
                    const syncedExp = toLocalExpiresAt(errData.expiresAt, errData.remainingSeconds, errData.serverNow);
                    if (syncedExp > Date.now()) {
                        setEntries((prev) => ({
                            ...prev,
                            [uid]: {
                                type: errData.reason === 'declined' ? 'declined' : 'invited',
                                expiresAt: syncedExp,
                            },
                        }));
                        setNowMs(Date.now());
                    }
                    if (errData.message) {
                        showNotice(errData.message);
                    }
                } else {
                    setEntries((prev) => {
                        const next = { ...prev };
                        if (next[uid]?.expiresAt === optimisticExpiresAt) {
                            delete next[uid];
                        }
                        return next;
                    });
                    console.error('Failed to send call invitation:', error);
                }
                return false;
            }
        },
        [portalId, channelId, entries, toLocalExpiresAt, showNotice]
    );

    return {
        getInviteState,
        sendInvite,
        refreshInviteStates,
        inviteNotice,
    };
}
