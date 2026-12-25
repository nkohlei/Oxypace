import { createContext, useContext, useEffect, useState, useRef, useMemo } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './AuthContext';
import { useGlobalStore } from '../store/useGlobalStore';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { getActiveOtaVersion } from '../utils/otaUpdater';

const SocketContext = createContext();
const OnlineUsersContext = createContext([]);
const UserLastActiveContext = createContext({});

export const useSocket = () => {
    const context = useContext(SocketContext);
    if (!context) {
        throw new Error('useSocket must be used within SocketProvider');
    }
    return context;
};

export const useOnlineUsers = () => useContext(OnlineUsersContext);
export const useUserLastActiveMap = () => useContext(UserLastActiveContext);

export const SocketProvider = ({ children }) => {
    const [socket, setSocket] = useState(null);
    const [connected, setConnected] = useState(false);
    const [onlineUsers, setOnlineUsers] = useState([]);
    const [lastActiveMap, setLastActiveMap] = useState({});
    const prevOnlineSetRef = useRef(new Set());
    const { user, isAuthenticated, updateUser } = useAuth();
    const navigate = useNavigate();
    const navigateRef = useRef(navigate);
    useEffect(() => {
        navigateRef.current = navigate;
    }, [navigate]);

    const userRef = useRef(user);
    const authRef = useRef(isAuthenticated);
    useEffect(() => {
        userRef.current = user;
        authRef.current = isAuthenticated;
    }, [user, isAuthenticated]);

    // Keep active userId in ref
    const cachedUserId = localStorage.getItem('_oxypace_uid');
    const userIdRef = useRef(cachedUserId || null);

    const socketRef = useRef(null);

    // 1. Establish Socket Connection ONCE on mount
    useEffect(() => {
        let socketUrl = (import.meta.env.VITE_API_BASE_URL || (!import.meta.env.DEV ? 'https://api.oxypace.com.tr' : 'http://localhost:5000'));

        if (socketUrl.endsWith('/api')) {
            socketUrl = socketUrl.slice(0, -4);
        }
        if (socketUrl.endsWith('/')) {
            socketUrl = socketUrl.slice(0, -1);
        }

        const newSocket = io(socketUrl, {
            transports: ['websocket', 'polling'],
            upgrade: true,
            rememberUpgrade: true,
            forceNew: false,
            multiplex: true,
            reconnection: true,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            reconnectionAttempts: Infinity,
            timeout: 20000,
            withCredentials: true,
            secure: true,
            auth: (cb) => cb({ token: localStorage.getItem('token') || '' }),
            autoConnect: !!(localStorage.getItem('token')), // Only connect if token exists
        });

        socketRef.current = newSocket;
        setSocket(newSocket);

        const isVoiceCallActive = () => {
            return !!(
                useGlobalStore.getState().isVoiceActive ||
                (typeof window !== 'undefined' && window.__isOxypaceVoiceActive)
            );
        };

        const syncPresence = (forceJoin = false) => {
            // Do NOT join if unauthenticated
            if (!authRef.current || !userRef.current?._id) return;
            const uid = String(userRef.current._id);

            if (!newSocket.connected) return;

            const isVoice = isVoiceCallActive();
            const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';

            // If app is hidden/backgrounded and user is NOT in a voice call, DO NOT emit join!
            if (isHidden && !isVoice && !forceJoin) {
                newSocket.emit('get_online_users');
                return;
            }

            const isGhost = !!localStorage.getItem('admin_backup_token');
            newSocket.emit('join', uid, isGhost);
            newSocket.emit('get_online_users');

            // Emit version sync via socket
            try {
                if (Capacitor.isNativePlatform()) {
                    Promise.all([
                        CapacitorApp.getInfo().catch(() => null),
                        getActiveOtaVersion().catch(() => null),
                    ]).then(([info, otaVersion]) => {
                        newSocket.emit('sync_app_version', {
                            appVersion: info?.version || '2.6.9',
                            versionCode: info?.build ? parseInt(info.build, 10) : 270,
                            platform: 'android',
                            ...(otaVersion ? { otaVersion } : {}),
                        });
                    }).catch(() => {});
                } else {
                    newSocket.emit('sync_app_version', {
                        appVersion: 'Web',
                        versionCode: 0,
                        platform: 'web'
                    });
                }
            } catch (_) {}
            console.log(`[Socket] SyncPresence — joined visible: ${uid} (voiceActive: ${isVoice})`);
        };

        newSocket.on('connect', () => {
            setConnected(true);
            syncPresence(true);
        });

        newSocket.on('disconnect', () => {
            setConnected(false);
        });

        const applyOnlineUsersSnapshot = (users) => {
            if (!Array.isArray(users)) return;
            const nextList = users.map(String);
            const nextSet = new Set(nextList);
            const prevSet = prevOnlineSetRef.current;

            // Anyone who just dropped off the online set gets an immediate live lastActive timestamp
            const justWentOffline = [];
            prevSet.forEach((uid) => {
                if (!nextSet.has(uid)) justWentOffline.push(uid);
            });
            prevOnlineSetRef.current = nextSet;

            setOnlineUsers(nextList);
            if (justWentOffline.length > 0) {
                const nowIso = new Date().toISOString();
                setLastActiveMap((prev) => {
                    const updated = { ...prev };
                    for (const uid of justWentOffline) {
                        updated[uid] = nowIso;
                    }
                    return updated;
                });
            }
        };

        newSocket.on('getOnlineUsers', (users) => {
            applyOnlineUsersSnapshot(users);
        });

        newSocket.on('members_presence_snapshot', ({ onlineUsers: snapOnline, lastActiveMap: snapLast } = {}) => {
            if (Array.isArray(snapOnline)) {
                applyOnlineUsersSnapshot(snapOnline);
            }
            if (snapLast && typeof snapLast === 'object') {
                setLastActiveMap((prev) => {
                    let changed = false;
                    const next = { ...prev };
                    for (const [uid, ts] of Object.entries(snapLast)) {
                        if (!ts) continue;
                        const prevMs = prev[uid] ? new Date(prev[uid]).getTime() : 0;
                        const nextMs = new Date(ts).getTime();
                        if (!Number.isNaN(nextMs) && nextMs >= prevMs) {
                            next[uid] = ts;
                            changed = true;
                        }
                    }
                    return changed ? next : prev;
                });
            }
        });

        newSocket.on('user_status_change', ({ userId, status, lastActive }) => {
            if (!userId) return;
            const strId = String(userId);
            setOnlineUsers(prev => {
                const list = Array.isArray(prev) ? prev : [];
                const exists = list.includes(strId);
                if (status === 'online') {
                    prevOnlineSetRef.current.add(strId);
                    return exists ? prev : [...list, strId];
                } else if (status === 'offline') {
                    prevOnlineSetRef.current.delete(strId);
                    return exists ? list.filter(id => id !== strId) : prev;
                }
                return prev;
            });
            const ts = lastActive || new Date().toISOString();
            setLastActiveMap((prev) => ({ ...prev, [strId]: ts }));
        });

        newSocket.on('maintenance_toggle', ({ active }) => {
            if (active) {
                window.location.reload();
            }
        });

        newSocket.on('user_banned', ({ reason, expiresAt }) => {
            let message = 'Erişiminiz Engellendi!\n\n';
            message += `Gerekçe: ${reason || 'Belirtilmedi'}\n`;
            if (expiresAt) {
                message += `Bitiş Tarihi: ${new Date(expiresAt).toLocaleString('tr-TR')}`;
            } else {
                message += 'Süre: Süresiz';
            }
            alert(message);
            updateUser(null);
            navigateRef.current('/login');
        });

        newSocket.on('tourist_admin_assigned', (data) => {
            useGlobalStore.setState({ isTouristAdmin: true });
            if (updateUser && data) {
                updateUser({
                    isTouristAdmin: true,
                    touristAdminExpiresAt: data.expiresAt,
                    touristAdminPermissions: data.permissions
                });
            }
        });

        newSocket.on('tourist_admin_permissions_updated', (data) => {
            useGlobalStore.setState({ isTouristAdmin: true });
            if (updateUser && data) {
                updateUser({
                    isTouristAdmin: true,
                    touristAdminExpiresAt: data.expiresAt,
                    touristAdminPermissions: data.permissions
                });
            }
        });

        newSocket.on('tourist_admin_revoked', ({ message }) => {
            useGlobalStore.setState({ isTouristAdmin: false });
            updateUser({ isTouristAdmin: false, touristAdminPermissions: {} });
            if (window.location.pathname.startsWith('/admin')) {
                navigateRef.current('/');
            }
        });

        newSocket.on('ota_update_available', () => {
            if (Capacitor.isNativePlatform()) {
                window.dispatchEvent(new CustomEvent('oxypace:ota_push'));
            }
        });

        newSocket.io.on('reconnect', () => {
            setConnected(true);
            syncPresence(true);
        });

        // 📱 Background / Foreground Lifecycle Management
        // When user minimizes or exits the app (even if it stays in RAM in background):
        // If they are NOT in an active live voice room, they MUST NOT appear online!
        const handleAppStateChange = (isActive) => {
            const isVoice = isVoiceCallActive();
            console.log(`📱 [Socket] App state changed — isActive: ${isActive}, isVoice: ${isVoice}`);

            if (!isActive) {
                // Entered background
                if (!isVoice) {
                    // Not in voice call -> mark offline immediately!
                    if (newSocket.connected) {
                        newSocket.emit('app_background');
                        // On native platform (Android/iOS), disconnect socket to guarantee offline and save battery
                        if (Capacitor.isNativePlatform()) {
                            newSocket.disconnect();
                        }
                    }
                } else {
                    console.log('🎙️ [Socket] Preserving background connection because live voice call is active');
                }
            } else {
                // Returned to foreground
                if (authRef.current && userRef.current?._id) {
                    if (!newSocket.connected) {
                        newSocket.connect();
                    } else {
                        newSocket.emit('app_foreground');
                        syncPresence(true);
                    }
                }
            }
        };

        // Listen for Native Capacitor App state changes (Android/iOS Home button, app switch, etc.)
        let appStateListener = null;
        if (Capacitor.isNativePlatform()) {
            CapacitorApp.addListener('appStateChange', ({ isActive }) => {
                handleAppStateChange(isActive);
            }).then(handle => {
                appStateListener = handle;
            }).catch(() => {});
        }

        // Listen for Web / PWA browser visibility changes
        const handleVisibilityChange = () => {
            handleAppStateChange(document.visibilityState === 'visible');
        };

        const handleWindowFocus = () => handleAppStateChange(true);
        const handleWindowResume = () => handleAppStateChange(true);

        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('focus', handleWindowFocus);
        window.addEventListener('pageshow', handleWindowFocus);
        window.addEventListener('online', handleWindowFocus);
        window.addEventListener('resume', handleWindowResume);

        // Before window/tab close or reload
        const handleBeforeUnload = (e) => {
            if (Capacitor.isNativePlatform() && isVoiceCallActive()) {
                console.log('🎙️ [Socket] Ignoring pagehide/beforeunload on native platform during active voice call');
                return;
            }
            if (newSocket.connected && userRef.current?._id) {
                try {
                    newSocket.emit('logout');
                    newSocket.disconnect();
                } catch (e) {}
            }
            try { localStorage.removeItem('_oxypace_uid'); } catch (e) {}
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        window.addEventListener('pagehide', handleBeforeUnload);

        // 25s Heartbeat — only pulses if active in foreground or in active voice call
        const heartbeatInterval = setInterval(() => {
            const isVoice = isVoiceCallActive();
            const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
            if (!isHidden || isVoice) {
                syncPresence();
            }
        }, 25000);

        return () => {
            clearInterval(heartbeatInterval);
            if (appStateListener && appStateListener.remove) {
                appStateListener.remove();
            }
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener('focus', handleWindowFocus);
            window.removeEventListener('pageshow', handleWindowFocus);
            window.removeEventListener('online', handleWindowFocus);
            window.removeEventListener('resume', handleWindowResume);
            window.removeEventListener('beforeunload', handleBeforeUnload);
            window.removeEventListener('pagehide', handleBeforeUnload);
            newSocket.close();
        };
    }, []); // Only run on mount

    // 2. React to Auth State Changes (Login / Logout)
    useEffect(() => {
        const s = socketRef.current || socket;
        if (!s) return;

        if (!isAuthenticated || !user?._id) {
            // User LOGGED OUT or session invalid
            userIdRef.current = null;
            try { localStorage.removeItem('_oxypace_uid'); } catch (e) {}
            if (s.connected) {
                s.emit('logout');
                s.disconnect();
            }
            setOnlineUsers([]);
            return;
        }

        // User is LOGGED IN
        const uid = String(user._id);
        userIdRef.current = uid;
        try { localStorage.setItem('_oxypace_uid', uid); } catch (e) {}

        if (!s.connected) {
            s.connect();
        } else {
            const isGhost = !!localStorage.getItem('admin_backup_token');
            s.emit('join', uid, isGhost);
            s.emit('get_online_users');
            console.log(`[Socket] Auth ready — joined as ${uid}`);
        }
    }, [socket, isAuthenticated, user?._id]);

    // Effective online users memo — only include self if app is visible OR active in a voice call
    const effectiveOnlineUsers = useMemo(() => {
        const set = new Set((onlineUsers || []).map(String));
        const showMyOnline = user?.settings?.privacy?.showOnlineStatus !== false;
        const isVoice = !!(
            useGlobalStore.getState().isVoiceActive ||
            (typeof window !== 'undefined' && window.__isOxypaceVoiceActive)
        );
        const isAppVisible = typeof document === 'undefined' || document.visibilityState === 'visible';

        if (user?._id && connected && showMyOnline && (isAppVisible || isVoice)) {
            set.add(String(user._id));
        } else if (user?._id && (!showMyOnline || (!isAppVisible && !isVoice))) {
            set.delete(String(user._id));
        }
        return Array.from(set);
    }, [onlineUsers, user?._id, user?.settings?.privacy?.showOnlineStatus, connected]);

    const socketValue = useMemo(() => ({
        socket,
        connected,
    }), [socket, connected]);

    return (
        <SocketContext.Provider value={socketValue}>
            <OnlineUsersContext.Provider value={effectiveOnlineUsers}>
                <UserLastActiveContext.Provider value={lastActiveMap}>
                    {children}
                </UserLastActiveContext.Provider>
            </OnlineUsersContext.Provider>
        </SocketContext.Provider>
    );
};
