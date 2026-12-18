import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import axios from 'axios';
import { useGlobalStore } from '../store/useGlobalStore';
import { getImageUrl } from '../utils/imageUtils';
import { getActiveOtaVersion } from '../utils/otaUpdater';
import { persistLocalIdle, clearMemoryCache, patchCachedUser, patchCachedPortal, patchCachedPortalMembership } from '../utils/memoryCache';
import { consumeInflightRequest } from '../utils/bootPrefetch';

const resolveAbsAvatarUrl = (raw) => {
    if (!raw) return '';
    const resolved = getImageUrl(raw);
    if (!resolved) return '';
    if (resolved.startsWith('http://') || resolved.startsWith('https://')) return resolved;
    return `https://api.oxypace.com.tr${resolved.startsWith('/') ? '' : '/'}${resolved}`;
};

const AuthContext = createContext();

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within AuthProvider');
    }
    return context;
};

import { Capacitor, registerPlugin } from '@capacitor/core';
const AuthSync = registerPlugin('AuthSync');

export const AuthProvider = ({ children }) => {
    // Never paint stale localStorage user/joinedPortals before live /api/users/me resolves
    const [user, setUser] = useState(null);
    const [token, setToken] = useState(() => localStorage.getItem('token'));
    const [loading, setLoading] = useState(() => !!localStorage.getItem('token'));

    // Multi-Account Management
    const getStoredAccounts = () => {
        try {
            const raw = localStorage.getItem('oxypace_saved_accounts');
            return raw ? JSON.parse(raw) : [];
        } catch (_) {
            return [];
        }
    };

    const persistAccounts = (accounts) => {
        try {
            localStorage.setItem('oxypace_saved_accounts', JSON.stringify(accounts));
        } catch (_) {}
    };

    const [savedAccounts, setSavedAccounts] = useState(() => getStoredAccounts());
    const userRef = useRef(user);
    const tokenRef = useRef(token);
    userRef.current = user;
    tokenRef.current = token;

    // Keep active user synchronized in saved accounts list
    useEffect(() => {
        if (user && user._id && token) {
            setSavedAccounts(prev => {
                const filtered = prev.filter(acc => acc.userId !== user._id);
                const currentAccount = {
                    userId: user._id,
                    username: user.username,
                    email: user.email,
                    profile: {
                        avatar: user.profile?.avatar,
                        displayName: user.profile?.displayName,
                    },
                    token: token,
                    lastActive: Date.now()
                };
                const updated = [currentAccount, ...filtered];
                persistAccounts(updated);
                return updated;
            });
        }
    }, [user?._id, user?.username, user?.profile?.avatar, token]);

    const getInactiveAccountIds = (activeId) => {
        try {
            const list = getStoredAccounts();
            const activeStr = activeId ? String(activeId).trim() : '';
            return list
                .map(a => (a?.userId ? String(a.userId).trim() : ''))
                .filter(id => id && id !== activeStr);
        } catch (_) {
            return [];
        }
    };

    const unbindFcmTokenReliable = (authToken) => {
        if (!authToken || !Capacitor.isNativePlatform()) return;
        try {
            const currentFcm = localStorage.getItem('fcm_token') || '';
            const payload = { token: currentFcm, platform: 'native' };
            // keepalive: true ensures the request completes even during window.location.reload() / navigation
            fetch('/api/users/unbind-fcm-token', {
                method: 'POST',
                keepalive: true,
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${authToken}`
                },
                body: JSON.stringify(payload)
            }).catch(() => {});
            if (currentFcm) {
                axios.post('/api/users/unbind-fcm-token', payload, {
                    headers: { Authorization: `Bearer ${authToken}` }
                }).catch(() => {});
            }
        } catch (_) {}
    };

    const bindFcmTokenReliable = (authToken) => {
        if (!authToken) return;
        try {
            const currentFcm = localStorage.getItem('fcm_token') || '';
            if (currentFcm) {
                fetch('/api/users/fcm-token', {
                    method: 'POST',
                    keepalive: true,
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${authToken}`
                    },
                    body: JSON.stringify({ token: currentFcm })
                }).catch(() => {});
            }
        } catch (_) {}
    };

    // Fetch fresh user profile on token change
    useEffect(() => {
        if (token) {
            axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
            try {
                document.cookie = `token=${encodeURIComponent(token)}; path=/; max-age=31536000; SameSite=Lax`;
            } catch (_) {}
            fetchUser(token);
        } else {
            setLoading(false);
        }
    }, [token]);

    // Sync active session metadata with native Android (never re-fetch user profile here)
    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return;
        const prodServerUrl = 'https://oxypace.com.tr';
        if (token) {
            const activeUid = user?._id ? String(user._id) : '';
            AuthSync.syncAuth({
                token,
                serverUrl: prodServerUrl,
                userId: activeUid,
                userName: user?.profile?.displayName || user?.username || '',
                userAvatar: resolveAbsAvatarUrl(user?.profile?.lowResAvatar || user?.profile?.avatar),
                inactiveUserIds: getInactiveAccountIds(activeUid)
            }).catch(() => {});
        } else {
            AuthSync.syncAuth({
                token: '',
                serverUrl: prodServerUrl,
                userId: '',
                userName: '',
                userAvatar: '',
                inactiveUserIds: getInactiveAccountIds('')
            }).catch(() => {});
        }
    }, [token, user?._id, user?.username, user?.profile?.avatar, user?.profile?.lowResAvatar, user?.profile?.displayName]);

    useEffect(() => {
        if (user && user._id) {
            if (user.securityQuestionsConfigured) {
                localStorage.setItem(`isSecurityConfigured_${user._id}`, 'true');
            } else if (localStorage.getItem(`isSecurityConfigured_${user._id}`) === 'true') {
                setUser(prev => prev ? { ...prev, securityQuestionsConfigured: true } : prev);
            }
        }
    }, [user]);

    useEffect(() => {
        if (user) {
            useGlobalStore.setState({ isTouristAdmin: !!user.isTouristAdmin });
        } else {
            useGlobalStore.setState({ isTouristAdmin: false });
        }
    }, [user]);

    const fetchUser = async (authToken = token) => {
        try {
            const inflightMe = authToken && authToken === localStorage.getItem('token')
                ? consumeInflightRequest('boot:me')
                : null;
            const response = inflightMe
                ? await inflightMe
                : await axios.get('/api/users/me', {
                    headers: {
                        Authorization: `Bearer ${authToken}`,
                    },
                });
            const userData = response.data;
            if (userData && userData._id && localStorage.getItem(`isSecurityConfigured_${userData._id}`) === 'true') {
                userData.securityQuestionsConfigured = true;
            }
            setUser(userData);
            try {
                localStorage.setItem('user', JSON.stringify(userData));
                // Immediately hydrate server-saved video preferences into localStorage so fresh APK installs / logins stay in sync
                const remoteVideo = userData?.settings?.video;
                if (remoteVideo && typeof remoteVideo === 'object') {
                    if (remoteVideo.playbackQuality) {
                        localStorage.setItem('video_playback_quality', remoteVideo.playbackQuality);
                    }
                    if (remoteVideo.downloadQuality) {
                        localStorage.setItem('video_download_quality', remoteVideo.downloadQuality);
                    }
                    if (remoteVideo.downloadFormat) {
                        localStorage.setItem('video_download_format', remoteVideo.downloadFormat);
                    }
                    if (remoteVideo.autoplay === 'on' || remoteVideo.autoplay === 'off') {
                        localStorage.setItem('video_autoplay', remoteVideo.autoplay);
                        window.dispatchEvent(new CustomEvent('video-autoplay-changed', { detail: remoteVideo.autoplay }));
                    }
                }
            } catch (_) {}

            // Auto-sync client app version, platform, and live device identity for admin tracking
            setTimeout(() => {
                try {
                    const syncPayloadPromise = Capacitor.isNativePlatform()
                        ? Promise.all([
                            import('@capacitor/app').then(({ App: CapApp }) => CapApp.getInfo()).catch(() => null),
                            getActiveOtaVersion().catch(() => null),
                            import('../utils/deviceHelper').then(({ getDeviceInfo }) => getDeviceInfo()).catch(() => null),
                        ]).then(([info, otaVersion, devInfo]) => {
                            const payload = {
                                appVersion: info?.version || '2.6.9',
                                versionCode: info?.build ? parseInt(info.build, 10) : 270,
                                platform: Capacitor.getPlatform?.() === 'ios' ? 'ios' : 'android',
                                ...(otaVersion ? { otaVersion } : {}),
                                ...(devInfo?.deviceId ? { deviceId: devInfo.deviceId } : {}),
                                ...(devInfo?.deviceName ? { deviceName: devInfo.deviceName } : {}),
                            };
                            if (typeof window !== 'undefined') {
                                window.__oxypaceClientMeta = payload;
                            }
                            return payload;
                        })
                        : Promise.resolve({
                            appVersion: 'Web',
                            versionCode: 0,
                            platform: 'web',
                        });

                    syncPayloadPromise.then((payload) => {
                        axios.post('/api/users/sync-version', payload, {
                            headers: { Authorization: `Bearer ${authToken}` },
                        }).catch(() => {});
                    }).catch(() => {});
                } catch (_) {}
            }, 3000);
        } catch (error) {
            console.error('Failed to fetch user:', error);
            // Only logout if it's a 401 (Unauthorized) to avoid logout on network errors
            if (error.response && error.response.status === 401) {
                logout();
            } else if (!userRef.current) {
                // Offline/network fallback only when server is unreachable
                try {
                    const fallback = localStorage.getItem('user');
                    if (fallback) setUser(JSON.parse(fallback));
                } catch (_) {}
            }
        } finally {
            setLoading(false);
        }
    };

    const login = (newToken, userData) => {
        localStorage.setItem('token', newToken);
        try {
            document.cookie = `token=${encodeURIComponent(newToken)}; path=/; max-age=31536000; SameSite=Lax`;
        } catch (_) {}
        setToken(newToken);
        if (userData && userData._id && localStorage.getItem(`isSecurityConfigured_${userData._id}`) === 'true') {
            userData.securityQuestionsConfigured = true;
        }
        setUser(userData);
        try {
            localStorage.setItem('user', JSON.stringify(userData));
        } catch (_) {}
        axios.defaults.headers.common['Authorization'] = `Bearer ${newToken}`;
        bindFcmTokenReliable(newToken);
        if (Capacitor.isNativePlatform()) {
            const activeUid = userData?._id ? String(userData._id) : '';
            AuthSync.syncAuth({
                token: newToken,
                serverUrl: 'https://oxypace.com.tr',
                userId: activeUid,
                userName: userData?.profile?.displayName || userData?.username || '',
                userAvatar: resolveAbsAvatarUrl(userData?.profile?.lowResAvatar || userData?.profile?.avatar),
                inactiveUserIds: getInactiveAccountIds(activeUid)
            }).catch(() => {});
        }
    };

    const switchAccount = (targetUserId) => {
        const list = getStoredAccounts();
        const target = list.find(a => a.userId === targetUserId);
        if (!target || !target.token) return false;

        // Ensure current account is up-to-date in saved list before switching
        if (user && user._id && token) {
            const filtered = list.filter(a => a.userId !== user._id && a.userId !== targetUserId);
            const reordered = [
                {
                    ...target,
                    lastActive: Date.now()
                },
                {
                    userId: user._id,
                    username: user.username,
                    email: user.email,
                    profile: {
                        avatar: user.profile?.avatar,
                        displayName: user.profile?.displayName,
                    },
                    token: token,
                    lastActive: Date.now()
                },
                ...filtered
            ];
            persistAccounts(reordered);
        }

        // Unbind current FCM device token from previous user before switching
        if (token) {
            unbindFcmTokenReliable(token);
        }

        localStorage.setItem('token', target.token);
        localStorage.setItem('user', JSON.stringify({
            _id: target.userId,
            username: target.username,
            email: target.email,
            profile: target.profile
        }));
        try {
            document.cookie = `token=${encodeURIComponent(target.token)}; path=/; max-age=31536000; SameSite=Lax`;
        } catch (_) {}

        // Immediately bind device FCM token to newly switched account
        bindFcmTokenReliable(target.token);

        if (Capacitor.isNativePlatform()) {
            const nextUid = String(target.userId);
            AuthSync.syncAuth({
                token: target.token,
                serverUrl: 'https://oxypace.com.tr',
                userId: nextUid,
                userName: target?.profile?.displayName || target?.username || '',
                userAvatar: resolveAbsAvatarUrl(target?.profile?.avatar),
                inactiveUserIds: getInactiveAccountIds(nextUid)
            }).catch(() => {});
        }

        localStorage.removeItem('_oxypace_uid');
        localStorage.removeItem('video_autoplay');
        localStorage.removeItem('video_playback_quality');
        localStorage.removeItem('video_download_quality');
        localStorage.removeItem('video_download_format');
        sessionStorage.clear();
        sessionStorage.setItem('oxypace_fresh_login', 'true');

        window.location.href = '/messages';
        return true;
    };

    const addAndSwitchAccount = (newToken, newUserData) => {
        if (!newToken || !newUserData || !newUserData._id) return;

        const list = getStoredAccounts();
        const newId = String(newUserData._id);
        const currentId = user?._id ? String(user._id) : null;

        const filtered = list.filter(a => String(a.userId) !== newId && String(a.userId) !== currentId);

        const reordered = [
            {
                userId: newUserData._id,
                username: newUserData.username,
                email: newUserData.email,
                profile: {
                    avatar: newUserData.profile?.avatar,
                    displayName: newUserData.profile?.displayName,
                },
                token: newToken,
                lastActive: Date.now()
            }
        ];

        if (user && user._id && token && currentId !== newId) {
            reordered.push({
                userId: user._id,
                username: user.username,
                email: user.email,
                profile: {
                    avatar: user.profile?.avatar,
                    displayName: user.profile?.displayName,
                },
                token: token,
                lastActive: Date.now()
            });
        }

        reordered.push(...filtered);
        persistAccounts(reordered);

        // Unbind current FCM device token from previous user before switching
        if (token) {
            unbindFcmTokenReliable(token);
        }

        login(newToken, newUserData);
        sessionStorage.setItem('oxypace_fresh_login', 'true');

        window.location.reload();
    };

    const removeSavedAccount = useCallback((targetUserId) => {
        setSavedAccounts(prev => {
            const updated = prev.filter(a => a.userId !== targetUserId);
            persistAccounts(updated);
            return updated;
        });
    }, []);

    const logout = useCallback((removeCurrent = true) => {
        try {
            const currentToken = tokenRef.current;
            const currentUser = userRef.current;
            if (currentToken) {
                unbindFcmTokenReliable(currentToken);
            }
            if (removeCurrent && currentUser?._id) {
                setSavedAccounts(prev => {
                    const updated = prev.filter(a => a.userId !== currentUser._id);
                    persistAccounts(updated);
                    return updated;
                });
            }
            clearMemoryCache();
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            localStorage.removeItem('_oxypace_uid'); // presence cache temizle
            localStorage.removeItem('video_autoplay');
            localStorage.removeItem('video_playback_quality');
            localStorage.removeItem('video_download_quality');
            localStorage.removeItem('video_download_format');
            sessionStorage.clear();
            document.cookie = "token=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
            axios.post('/api/auth/logout').catch(() => {});
        } catch (e) {}
        setToken(null);
        setUser(null);
        delete axios.defaults.headers.common['Authorization'];
        if (Capacitor.isNativePlatform()) {
            AuthSync.syncAuth({
                token: '',
                serverUrl: 'https://oxypace.com.tr',
                userId: '',
                userName: '',
                userAvatar: '',
                inactiveUserIds: getInactiveAccountIds('')
            }).catch(() => {});
        }
        // Reset unread counts and other portal state
        useGlobalStore.getState().resetStore();
    }, []);

    const updateUser = useCallback((userDataOrUpdater) => {
        setUser(prevUser => {
            const nextPatch = typeof userDataOrUpdater === 'function'
                ? userDataOrUpdater(prevUser)
                : userDataOrUpdater;
            if (!nextPatch) return prevUser;
            if (!prevUser) return nextPatch;

            const localKey = nextPatch?._id
                ? `isSecurityConfigured_${nextPatch._id}`
                : (prevUser?._id ? `isSecurityConfigured_${prevUser._id}` : null);
            const isLocalConfigured = localKey ? localStorage.getItem(localKey) === 'true' : false;

            const prevConfigured = prevUser.securityQuestionsConfigured || isLocalConfigured;
            const newConfigured = nextPatch?.securityQuestionsConfigured !== undefined
                ? nextPatch.securityQuestionsConfigured
                : prevConfigured;

            const updated = {
                ...prevUser,
                ...nextPatch,
                securityQuestionsConfigured: newConfigured
            };
            patchCachedUser(updated);
            persistLocalIdle('user', updated);
            return updated;
        });
    }, []);

    const refreshUser = useCallback(async () => {
        const currentToken = tokenRef.current;
        if (!currentToken) return null;
        return await fetchUser(currentToken);
    }, []);

    const syncPortalInUser = useCallback((portalPayload) => {
        if (!portalPayload?._id) return;
        const pid = String(portalPayload._id);
        patchCachedPortal(portalPayload);
        setUser((prevUser) => {
            if (!prevUser) return prevUser;
            const updateEntry = (entry) => {
                if (!entry) return entry;
                const entryId = (entry._id || entry)?.toString();
                if (entryId !== pid) return entry;
                const base = typeof entry === 'object' ? entry : { _id: pid };
                return { ...base, ...portalPayload };
            };
            const updated = {
                ...prevUser,
                joinedPortals: Array.isArray(prevUser.joinedPortals) ? prevUser.joinedPortals.map(updateEntry) : prevUser.joinedPortals,
                portals: Array.isArray(prevUser.portals) ? prevUser.portals.map(updateEntry) : prevUser.portals,
            };
            persistLocalIdle('user', updated);
            return updated;
        });
    }, []);

    const syncPortalMembership = useCallback((portalOrId, action = 'joined') => {
        if (!portalOrId) return;
        const pid = typeof portalOrId === 'object' ? String(portalOrId._id || '') : String(portalOrId);
        if (!pid) return;
        patchCachedPortalMembership(pid, action);
        const portalObj = typeof portalOrId === 'object' ? portalOrId : { _id: pid };

        setUser((prevUser) => {
            if (!prevUser) return prevUser;
            const mergeList = (list) => {
                const arr = Array.isArray(list) ? list : [];
                const filtered = arr.filter((p) => (p?._id || p)?.toString() !== pid);
                if (action === 'left' || action === 'removed' || action === 'kicked') {
                    return filtered;
                }
                const existing = arr.find((p) => (p?._id || p)?.toString() === pid);
                const merged = existing && typeof existing === 'object'
                    ? { ...existing, ...portalObj }
                    : portalObj;
                return [...filtered, merged];
            };
            const updated = {
                ...prevUser,
                joinedPortals: mergeList(prevUser.joinedPortals),
                portals: mergeList(prevUser.portals),
            };
            persistLocalIdle('user', updated);
            return updated;
        });
    }, []);

    // Axios global response interceptor to detect if client IP or authenticated user is banned
    useEffect(() => {
        const interceptor = axios.interceptors.response.use(
            (response) => response,
            (error) => {
                if (error.response && error.response.status === 403) {
                    const data = error.response.data;
                    if (data && data.isBanned) {
                        if (data.bannedDeviceToken) {
                            localStorage.setItem('banned_device', data.bannedDeviceToken);
                        }
                        let message = 'Erişiminiz Engellendi!\n\n';
                        message += `Gerekçe: ${data.banReason || 'Belirtilmedi'}\n`;
                        
                        if (data.banExpiresAt) {
                            const date = new Date(data.banExpiresAt);
                            message += `Bitiş Tarihi: ${date.toLocaleString()}`;
                        } else {
                            message += 'Bitiş Tarihi: Süresiz (Kalıcı)';
                        }
                        
                        alert(message);
                        
                        // Clean user session and token
                        logout();
                        
                        // Force clean page reload
                        window.location.reload();
                    }
                }
                return Promise.reject(error);
            }
        );

        return () => {
            axios.interceptors.response.eject(interceptor);
        };
    }, []);

    const value = useMemo(() => ({
        user,
        token,
        loading,
        login,
        logout,
        updateUser,
        refreshUser,
        syncPortalInUser,
        syncPortalMembership,
        savedAccounts,
        switchAccount,
        addAndSwitchAccount,
        removeSavedAccount,
        isAuthenticated: !!token && !!user,
    }), [
        user,
        token,
        loading,
        logout,
        updateUser,
        refreshUser,
        syncPortalInUser,
        syncPortalMembership,
        savedAccounts,
        removeSavedAccount,
    ]);

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
