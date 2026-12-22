import { useState, useEffect, useLayoutEffect, useRef, lazy, Suspense } from 'react';
import { BrowserRouter, HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';

const isElectron = typeof window !== 'undefined' && (!!window.desktopAPI?.isElectron || (window.navigator && window.navigator.userAgent && window.navigator.userAgent.indexOf('Electron') !== -1));

const baseName = isElectron ? '/' : '/';

const Router = isElectron ? HashRouter : (props) => <BrowserRouter basename={baseName} {...props} />;
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider, useSocket } from './context/SocketContext';
import { ThemeProvider } from './context/ThemeContext';
import { BadgeProvider } from './context/BadgeContext';
import { VoiceProvider, useActiveVoiceRoom } from './context/VoiceContext';
import { useNavigate } from 'react-router-dom';
import PrivateRoute from './components/PrivateRoute';
import { consumePendingRedirect } from './utils/redirectUtils';
import {
    getPendingExternalChatResume,
    clearExternalChatResume,
    wasJustLeftForInAppLink,
    notifyBeforeChatNavigation,
    getInternalOxypaceRoute,
    getInAppChatReturnTarget,
} from './utils/chatReturnContext';
import {
    dispatchRegisteredBackHandlers,
    showExitToast,
    hideExitToast,
} from './utils/nativeBackHandler';
import {
    syncNativeNotificationPreferences,
    detectNativeNotificationChannelDelta,
} from './utils/notificationUtils';
import { ChevronLeft } from 'lucide-react';


// Advanced lazy loading wrapper to forcefully reload the page (once) 
// if a chunk fails to load due to a new deployment.
const lazyWithRetry = (componentImport) =>
    lazy(async () => {
        const pageHasAlreadyBeenForceRefreshed = JSON.parse(
            window.sessionStorage.getItem('page-has-been-force-refreshed') || 'false'
        );
        try {
            const component = await componentImport();
            // Once successful, reset the flag
            window.sessionStorage.setItem('page-has-been-force-refreshed', 'false');
            return component;
        } catch (error) {
            if (!pageHasAlreadyBeenForceRefreshed) {
                console.warn('Chunk load error detected. Forcing page reload to fetch new chunks from server...', error);
                window.sessionStorage.setItem('page-has-been-force-refreshed', 'true');
                window.location.reload();
                // Return a promise that never resolves while the page is reloading
                return new Promise(() => { });
            }
            throw error;
        }
    });

// Preload core navigation chunks during idle time on fast desktop/flagship devices only.
// On low-end / Android WebView (perf-lite), skip eager multi-chunk warming so cold boot
// never freezes the main thread parsing 1.3+ MB of unused routes simultaneously.
let coreChunksPreloaded = false;
const warmCoreRouteChunks = () => {
    if (coreChunksPreloaded || typeof window === 'undefined') return;
    if (isPerfLiteActive()) {
        coreChunksPreloaded = true;
        return;
    }
    coreChunksPreloaded = true;
    const loadCore = () => {
        import('./pages/Portal').catch(() => { });
        import('./pages/Inbox').catch(() => { });
        import('./pages/Search').catch(() => { });
        import('./pages/Profile').catch(() => { });
        import('./pages/Notifications').catch(() => { });
        import('./pages/Settings').catch(() => { });
        import('./pages/PostDetail').catch(() => { });
    };
    if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(loadCore, { timeout: 2500 });
    } else {
        setTimeout(loadCore, 1200);
    }
};

// Lazy load pages for better performance
const Login = lazyWithRetry(() => import('./pages/Login'));
const Register = lazyWithRetry(() => import('./pages/Register'));
const ForgotPassword = lazyWithRetry(() => import('./pages/ForgotPassword'));
const ResetPassword = lazyWithRetry(() => import('./pages/ResetPassword'));
const VerifyEmail = lazyWithRetry(() => import('./pages/VerifyEmail'));
const GoogleCallback = lazyWithRetry(() => import('./pages/GoogleCallback'));
const AuthProcess = lazyWithRetry(() => import('./pages/AuthProcess'));
const Onboarding = lazyWithRetry(() => import('./pages/Onboarding'));
const CreatePost = lazyWithRetry(() => import('./pages/CreatePost'));
const Profile = lazyWithRetry(() => import('./pages/Profile'));
const Search = lazyWithRetry(() => import('./pages/Search'));
const Inbox = lazyWithRetry(() => import('./pages/Inbox'));
const Settings = lazyWithRetry(() => import('./pages/Settings'));
const Saved = lazyWithRetry(() => import('./pages/Saved'));
const PostDetail = lazyWithRetry(() => import('./pages/PostDetail'));
const CommentDetail = lazyWithRetry(() => import('./pages/CommentDetail'));
const Notifications = lazyWithRetry(() => import('./pages/Notifications'));
const AdminDashboard = lazyWithRetry(() => import('./pages/AdminDashboard'));
const PrivacyPolicy = lazyWithRetry(() => import('./pages/PrivacyPolicy'));
const TermsOfService = lazyWithRetry(() => import('./pages/TermsOfService'));
const Contact = lazyWithRetry(() => import('./pages/Contact'));
const Portal = lazyWithRetry(() => import('./pages/Portal'));
const MobileWelcomeFlow = lazyWithRetry(() => import('./components/MobileWelcomeFlow'));
const Maintenance = lazyWithRetry(() => import('./pages/Maintenance'));
const EarthSimulation = lazyWithRetry(() => import('./pages/MapDirectory/EarthSimulation'));
const Feedback = lazyWithRetry(() => import('./pages/Feedback'));
const Home = lazyWithRetry(() => import('./pages/Home'));
const DesktopOverlay = lazyWithRetry(() => import('./pages/DesktopOverlay'));
const GlobalVideoPIP = lazyWithRetry(() => import('./components/GlobalVideoPIP'));
const VoiceInviteBanner = lazyWithRetry(() => import('./components/VoiceInviteBanner'));

import { Capacitor, registerPlugin } from '@capacitor/core';
import { initPerformanceMode, isPerfLiteActive } from './utils/performanceMode';
import { lockPortrait } from './utils/orientationManager';
if (typeof document !== 'undefined') {
    // Detect older Android System WebView (< Chromium 108) lacking `100dvh` support
    // and sync an exact `--app-vh` fallback so layouts never collapse or overlap.
    const docEl = document.documentElement;
    const supportsDvh = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('height', '100dvh');
    if (docEl && !supportsDvh) {
        docEl.classList.add('legacy-webview');
    }
    let lastSyncedVh = 0;
    const syncAppViewportHeight = () => {
        if (!docEl) return;
        const vv = window.visualViewport;
        const nextH = Math.round(vv && vv.height > 120 ? vv.height : window.innerHeight);
        if (nextH > 120 && Math.abs(nextH - lastSyncedVh) >= 1) {
            lastSyncedVh = nextH;
            docEl.style.setProperty('--app-vh', `${nextH}px`);
        }
    };
    syncAppViewportHeight();
    window.addEventListener('resize', syncAppViewportHeight, { passive: true });
    window.addEventListener('orientationchange', () => setTimeout(syncAppViewportHeight, 120), { passive: true });
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', syncAppViewportHeight, { passive: true });
    }

    if (Capacitor.isNativePlatform()) {
        document.body.classList.add('native-app');
        lockPortrait();
        const ensurePortraitOutsideFullscreen = () => {
            const fsEl =
                document.fullscreenElement ||
                document.webkitFullscreenElement ||
                document.mozFullScreenElement ||
                document.msFullscreenElement;
            if (!fsEl) {
                lockPortrait();
            }
        };
        window.addEventListener('popstate', ensurePortraitOutsideFullscreen);
        document.addEventListener('fullscreenchange', ensurePortraitOutsideFullscreen);
        document.addEventListener('webkitfullscreenchange', ensurePortraitOutsideFullscreen);
    }
    initPerformanceMode();
}
if (typeof document !== 'undefined' && Capacitor.isNativePlatform()) {
    try {
        const sysPlugin = registerPlugin('SystemBarManager');
        let lastInsetSig = '';
        const syncSystemBarInsets = () => {
            sysPlugin?.getInsets?.().then(res => {
                if (!res) return;
                const navBottom = Math.round(res.navBottomDp || 0);
                const statusTop = Math.round(res.statusBarTopDp || 0);
                const is3Btn = !!res.is3ButtonNav;
                const effectiveBottom = is3Btn ? Math.max(navBottom, 48) : navBottom;
                const sig = `${statusTop}:${effectiveBottom}:${is3Btn ? 1 : 0}`;
                if (sig === lastInsetSig) return;
                lastInsetSig = sig;
                const doc = document.documentElement;
                if (doc) {
                    if (statusTop > 0) {
                        doc.style.setProperty('--safe-area-top', `${statusTop}px`);
                        doc.style.setProperty('--system-top-height', `${statusTop}px`);
                    }
                    if (is3Btn) {
                        doc.classList.add('has-3button-nav');
                        doc.classList.remove('has-gesture-nav');
                    } else {
                        doc.classList.remove('has-3button-nav');
                        doc.classList.add('has-gesture-nav');
                    }
                    doc.style.setProperty('--safe-area-bottom', `${effectiveBottom}px`);
                    doc.style.setProperty('--system-nav-height', `${effectiveBottom}px`);
                }
            }).catch(() => { });
        };
        // Retry insets on slow low-end cold boot where native WindowInsetsCompat resolves after t=0ms
        syncSystemBarInsets();
        setTimeout(syncSystemBarInsets, 350);
        setTimeout(syncSystemBarInsets, 1200);
        window.addEventListener('orientationchange', () => setTimeout(syncSystemBarInsets, 200), { passive: true });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') syncSystemBarInsets();
        });
    } catch (e) { }
}
import { StatusBar, Style } from '@capacitor/status-bar';
import { Device } from '@capacitor/device';
import { Camera } from '@capacitor/camera';
import { Filesystem } from '@capacitor/filesystem';

import PortalSidebar from './components/PortalSidebar';
import UserBar from './components/UserBar';
import ScrollToTop from './components/ScrollToTop';
import WarpGridBackground from './components/WarpGridBackground';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import './AppLayout.css';
import InAppBrowser from './components/InAppBrowser';
import { Browser } from '@capacitor/browser';
import UpdateModal from './components/UpdateModal';
const LazyGlobalWatchPartyWrapper = lazyWithRetry(() =>
    import('./components/WatchPartyPlayer').then((m) => ({ default: m.GlobalWatchPartyWrapper }))
);
const LazyRegisterDeviceModal = lazyWithRetry(() => import('./components/RegisterDeviceModal'));
const LazyQuotePortalModal = lazyWithRetry(() => import('./components/QuotePortalModal'));
const LazyPortalInfoModal = lazyWithRetry(() => import('./components/PortalInfoModal'));
import { getDeviceInfo } from './utils/deviceHelper';
import {
    OPEN_PORTAL_INFO_MODAL_EVENT,
    extractPortalIdFromRoute,
    openPortalSafe,
} from './utils/portalNavigation';
import axios from 'axios';

const ShareTargetManager = registerPlugin('ShareTargetManager');

// 🔧 MAINTENANCE MODE - Set to true to show maintenance page
const MAINTENANCE_MODE = false;

import { useUI, UIProvider } from './context/UIContext';

// Native Permission Helper
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { dismissDeliveredMessageNotifications } from './utils/notificationUtils';
import { useGlobalStore } from './store/useGlobalStore';

const requestNativePermissions = async () => {
    if (!Capacitor.isNativePlatform()) return;

    try {
        // Request Filesystem (Storage)
        const fsStatus = await Filesystem.checkPermissions();
        if (fsStatus.publicStorage !== 'granted') {
            await Filesystem.requestPermissions();
        }
        // Register Action Types for Local Notifications (Voice Invite Join Action)
        try {
            await LocalNotifications.registerActionTypes({
                types: [
                    {
                        id: 'VOICE_INVITE',
                        actions: [
                            {
                                id: 'join',
                                title: 'Katıl',
                                foreground: true
                            },
                            {
                                id: 'decline',
                                title: 'Reddet',
                                foreground: false,
                                destructive: true
                            }
                        ]
                    }
                ]
            });
        } catch (err) {
            console.warn('Error registering action types:', err);
        }

        // Attach listeners BEFORE calling register() so no events are lost
        try {
            await PushNotifications.removeAllListeners();
        } catch (e) { }

        await PushNotifications.addListener('registration', (token) => {
            const tokenVal = token?.value || token;
            if (!tokenVal) return;
            localStorage.setItem('fcm_token', tokenVal);
            const authToken = localStorage.getItem('token');
            if (authToken) {
                axios.post('/api/users/fcm-token', { token: tokenVal }, {
                    headers: { Authorization: `Bearer ${authToken}` }
                }).then(() => {
                    console.log('✅ FCM Token synced to backend immediately on registration.');
                }).catch(err => {
                    console.warn('⚠️ FCM Token sync initial error:', err?.message || err);
                });
            }
            window.dispatchEvent(new CustomEvent('oxypace:fcm_registered', { detail: tokenVal }));
        });

        await PushNotifications.addListener('registrationError', (error) => {
            console.error('Push registration error: ' + JSON.stringify(error));
        });

        await PushNotifications.addListener('pushNotificationReceived', async (notification) => {
            console.log('Push notification received in foreground:', notification);

            // Strict Single-Session Guard: Never show notifications if logged out or for an inactive saved account
            try {
                const activeToken = localStorage.getItem('token');
                const activeUserRaw = localStorage.getItem('user');
                const activeUser = activeUserRaw ? JSON.parse(activeUserRaw) : null;
                const activeUserId = activeUser?._id ? String(activeUser._id).trim() : '';
                if (!activeToken || !activeUserId) {
                    return;
                }
                const targetUid = String(
                    notification.data?.targetUserId ||
                    notification.data?.recipientUserId ||
                    notification.data?.recipientId ||
                    ''
                ).trim();
                if (targetUid && targetUid !== 'all' && targetUid.toLowerCase() !== activeUserId.toLowerCase()) {
                    console.log('🔇 Suppressing foreground notification for inactive account:', targetUid);
                    return;
                }
            } catch (_) { }

            // Check if this notification is for a chat/message
            const notifType = notification.data?.type;
            const notifSenderId = notification.data?.senderId || notification.data?.sender;
            const notifUrl = notification.data?.url || notification.data?.route || '';

            if (notifType === 'message' || notifUrl.includes('/inbox/') || notifUrl.includes('/messages/')) {
                const activeChatUserId = useGlobalStore.getState().activeChatUserId;
                const currentPath = window.location.pathname;

                const isCurrentActiveChat =
                    (activeChatUserId && notifSenderId && String(activeChatUserId) === String(notifSenderId)) ||
                    (notifSenderId && currentPath.includes(`/inbox/${notifSenderId}`)) ||
                    (notifUrl && currentPath === notifUrl);

                if (isCurrentActiveChat) {
                    console.log('🔇 Suppressing device notification because user is actively inside this conversation:', notifSenderId);
                    if (notifSenderId) {
                        dismissDeliveredMessageNotifications(notifSenderId);
                    }
                    return;
                }
            }

            const imageUrl = notification.data?.picture || notification.data?.image || notification.data?.bigPicture;
            const isVoiceInvite = notification.data?.type === 'voice_invite' || notification.title?.includes('Görüntülü');

            try {
                await LocalNotifications.schedule({
                    notifications: [
                        {
                            title: notification.title || 'Yeni Bildirim',
                            body: notification.body || '',
                            id: Math.floor(Math.random() * 1000000),
                            extra: notification.data || {},
                            actionTypeId: isVoiceInvite ? 'VOICE_INVITE' : undefined,
                            ...(imageUrl && {
                                attachments: [
                                    {
                                        id: 'picture',
                                        url: imageUrl
                                    }
                                ]
                            })
                        }
                    ]
                });
            } catch (localErr) {
                console.error('Error triggering local notification:', localErr);
            }
        });

        // Local Notification action listener for routing when clicked in foreground
        try {
            await LocalNotifications.removeAllListeners();
        } catch (e) { }

        await LocalNotifications.addListener('localNotificationActionPerformed', async (action) => {
            console.log('Local notification action performed:', action);
            if (action.actionId === 'dismiss') return;
            if (action.actionId === 'decline') {
                const extra = action.notification?.extra || {};
                const authToken = localStorage.getItem('token');
                if (authToken) {
                    try {
                        await axios.post(
                            '/api/voice/invite/decline',
                            {
                                notificationId: extra.notificationId || null,
                                portalId: extra.portalId || null,
                                channelId: extra.channelId || null,
                            },
                            { headers: { Authorization: `Bearer ${authToken}` } }
                        );
                    } catch (err) {
                        console.warn('Foreground local notification voice decline error:', err?.message || err);
                    }
                }
                return;
            }
            handleNotificationRoute(action.notification?.extra, action.actionId);
        });

        await PushNotifications.addListener('pushNotificationActionPerformed', async (notification) => {
            console.log('Push notification action performed:', notification);
            if (notification.actionId === 'decline') {
                const data = notification.notification?.data || {};
                const authToken = localStorage.getItem('token');
                if (authToken) {
                    try {
                        await axios.post(
                            '/api/voice/invite/decline',
                            {
                                notificationId: data.notificationId || null,
                                portalId: data.portalId || null,
                                channelId: data.channelId || null,
                            },
                            { headers: { Authorization: `Bearer ${authToken}` } }
                        );
                    } catch (err) {
                        console.warn('Push notification voice decline error:', err?.message || err);
                    }
                }
                return;
            }
            handleNotificationRoute(notification.notification?.data, notification.actionId);
        });

        // Push Notifications Permission Check and Registration
        let pushStatus = await PushNotifications.checkPermissions();
        if (pushStatus.receive !== 'granted') {
            pushStatus = await PushNotifications.requestPermissions();
        }

        if (pushStatus.receive === 'granted') {
            await PushNotifications.register();
        }

        // Configure Status Bar for professional look
        await StatusBar.setStyle({ style: Style.Dark });
        await StatusBar.setBackgroundColor({ color: '#0a0a0a' });

        // Add native app class for CSS targeting
        document.body.classList.add('native-app');
    } catch (err) {
        console.warn('Native initialization error:', err);
    }
};

// Loading fallback component
const PageLoader = () => (
    <div style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100vh',
        background: 'transparent'
    }}>
        <div className="loading-spinner" style={{
            width: '40px',
            height: '40px',
            border: '3px solid rgba(255,255,255,0.1)',
            borderTop: '3px solid #6366f1',
            borderRadius: '50%',
            animation: 'spin 1s linear infinite'
        }} />
    </div>
);

export const safeMobileNavigate = (destination) => {
    if (!destination) return;
    try {
        if (typeof window !== 'undefined' && window.__oxypaceNavigate) {
            window.__oxypaceNavigate(destination);
        } else {
            sessionStorage.setItem('pending_mobile_route', destination);
            window.location.href = destination;
        }
    } catch (e) {
        window.location.href = destination;
    }
};

const handleNotificationRoute = (data, actionId) => {
    if (!data) return;
    const { type, targetId, route, url, portalId, channelId } = data;
    let destination = route || url;

    if (actionId === 'join' || type === 'voice_invite') {
        if (!destination && portalId && channelId) {
            destination = `/portal/${portalId}?channel=${channelId}&joinVoice=true`;
        }
        if (destination) {
            sessionStorage.setItem('pending_auto_join_voice', JSON.stringify({
                portalId: portalId || null,
                channelId: channelId || null,
                timestamp: Date.now()
            }));
            window.dispatchEvent(new CustomEvent('oxypace:join_voice', {
                detail: { route: destination, portalId, channelId }
            }));
        }
    }

    if (type === 'message' || destination?.includes('/inbox/') || destination?.includes('/messages/')) {
        const senderId = data.senderId || data.sender || targetId;
        if (senderId) {
            dismissDeliveredMessageNotifications(senderId);
        }
    }

    if (destination) {
        safeMobileNavigate(destination);
    } else if (type === 'message' && targetId) {
        safeMobileNavigate(`/inbox/${targetId}`);
    } else if (type === 'quote' && targetId) {
        safeMobileNavigate(`/post/${targetId}`);
    } else if (type === 'app_update') {
        safeMobileNavigate(`/settings?section=version`);
    } else if (type === 'security') {
        safeMobileNavigate(`/settings?tab=security`);
    } else if (type === 'friend_request') {
        safeMobileNavigate(`/notifications`);
    }
};

// Separate layout component to use useUI hook
const AppLayout = () => {
    useRealtimeSync(); // Global websocket synchronization
    const navigate = useNavigate();
    const { isSidebarOpen, toggleSidebar, closeSidebar, mobileChannelOpen, setMobileChannelOpen } = useUI();
    const { user, token, updateUser, isAuthenticated } = useAuth();
    const userId = user?._id;
    const location = useLocation();
    const { socket, connected } = useSocket();
    const { hasWatchParty } = useActiveVoiceRoom();

    const isLoggedIn = isAuthenticated;

    // External Android Share Target ("Farklı uygulamada paylaş") -> Portal & Channel Picker Modal state
    const [sharedContentForModal, setSharedContentForModal] = useState(null);
    // Global Discover-style PortalInfoModal for non-member private portal links/invites opened from any page
    const [globalPortalModal, setGlobalPortalModal] = useState(null);
    const userRefForNav = useRef(user);
    userRefForNav.current = user;
    if (typeof window !== 'undefined') {
        window.__oxypaceCurrentUser = user || null;
    }

    useEffect(() => {
        const handleOpenPortalModal = (e) => {
            const p = e?.detail?.portal;
            if (p) setGlobalPortalModal(p);
        };
        window.addEventListener(OPEN_PORTAL_INFO_MODAL_EVENT, handleOpenPortalModal);
        return () => window.removeEventListener(OPEN_PORTAL_INFO_MODAL_EVENT, handleOpenPortalModal);
    }, []);

    useEffect(() => {
        let isMounted = true;

        const hasValidSharePayload = (payload) => {
            if (!payload) return false;
            const hasText = Boolean(payload.text?.trim() || payload.subject?.trim());
            const hasFiles = Array.isArray(payload.files) && payload.files.length > 0;
            return hasText || hasFiles;
        };

        const openSharedPortalPicker = (payload) => {
            if (!isMounted || !hasValidSharePayload(payload)) return;
            window.__oxypaceSharedData = null;
            sessionStorage.removeItem('pending_mobile_route');
            localStorage.removeItem('pending_mobile_route');
            if (Capacitor.isNativePlatform()) {
                ShareTargetManager.clearSharedData().catch(() => { });
            }
            setSharedContentForModal(payload);
        };

        const consumeNativeSharedData = (incomingPayload = null) => {
            if (incomingPayload && hasValidSharePayload(incomingPayload)) {
                openSharedPortalPicker(incomingPayload);
                return;
            }
            if (window.__oxypaceSharedData && hasValidSharePayload(window.__oxypaceSharedData)) {
                openSharedPortalPicker(window.__oxypaceSharedData);
                return;
            }
            if (Capacitor.isNativePlatform()) {
                ShareTargetManager.getSharedData()
                    .then((res) => {
                        if (res && res.hasData && hasValidSharePayload(res)) {
                            openSharedPortalPicker(res);
                        }
                    })
                    .catch(() => { });
            }
        };

        // Register direct & privacy-guarded React router navigation handlers
        window.__oxypaceDirectNavigate = (route, opts) => {
            if (route) navigate(route, opts);
        };
        window.__oxypaceNavigate = (route) => {
            if (!route) return;
            // Intercept legacy share routes from native MainActivity so we open the Portal/Channel picker modal instead of /create
            if (route.includes('shared=1') || route.startsWith('/create')) {
                sessionStorage.removeItem('pending_mobile_route');
                localStorage.removeItem('pending_mobile_route');
                consumeNativeSharedData();
                return;
            }
            const targetPortalId = extractPortalIdFromRoute(route);
            if (targetPortalId) {
                openPortalSafe({
                    portalId: targetPortalId,
                    route,
                    user: userRefForNav.current,
                    navigate,
                });
                return;
            }
            navigate(route);
        };

        const pendingRoute = sessionStorage.getItem('pending_mobile_route') || localStorage.getItem('pending_mobile_route');
        if (pendingRoute) {
            sessionStorage.removeItem('pending_mobile_route');
            localStorage.removeItem('pending_mobile_route');
            if (pendingRoute.includes('shared=1') || pendingRoute.startsWith('/create')) {
                consumeNativeSharedData();
            } else {
                navigate(pendingRoute);
            }
        } else {
            consumeNativeSharedData();
        }

        const handleSharedContent = (e) => {
            sessionStorage.removeItem('pending_mobile_route');
            localStorage.removeItem('pending_mobile_route');
            consumeNativeSharedData(e?.detail || null);
        };
        window.addEventListener('oxypace:shared_content', handleSharedContent);

        let appStateSub = null;
        if (Capacitor.isNativePlatform()) {
            appStateSub = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
                if (isActive) {
                    const pRoute = sessionStorage.getItem('pending_mobile_route') || localStorage.getItem('pending_mobile_route');
                    if (pRoute && (pRoute.includes('shared=1') || pRoute.startsWith('/create'))) {
                        sessionStorage.removeItem('pending_mobile_route');
                        localStorage.removeItem('pending_mobile_route');
                    }
                    consumeNativeSharedData();
                }
            });
        }

        return () => {
            isMounted = false;
            delete window.__oxypaceNavigate;
            delete window.__oxypaceDirectNavigate;
            window.removeEventListener('oxypace:shared_content', handleSharedContent);
            if (appStateSub) {
                appStateSub.then((h) => h.remove()).catch(() => { });
            }
        };
    }, [navigate]);

    // If cold start ever landed on /create?shared=1 before React mounted, bounce back cleanly and show the Portal Picker Modal
    useEffect(() => {
        if ((location.pathname === '/create' || location.pathname === '/create-post') && location.search.includes('shared=1')) {
            navigate('/', { replace: true });
        }
    }, [location.pathname, location.search, navigate]);

    const handleSharedPortalSelect = (portalId, channelId) => {
        const payloadToTransfer = sharedContentForModal;
        setSharedContentForModal(null);
        if (!payloadToTransfer) return;

        window.__oxypacePendingChannelShare = {
            payload: payloadToTransfer,
            portalId: String(portalId),
            channelId: String(channelId),
            timestamp: Date.now()
        };

        if (closeSidebar) closeSidebar();
        if (setMobileChannelOpen) setMobileChannelOpen(true);

        navigate(`/portal/${portalId}?channel=${channelId}`, {
            state: {
                selectedChannelId: channelId,
                sharedTrigger: Date.now()
            }
        });

        window.dispatchEvent(new CustomEvent('oxypace:apply_shared_to_channel', {
            detail: { portalId: String(portalId), channelId: String(channelId) }
        }));
    };

    // Auto-dismiss delivered device notifications when accessing chat conversation
    useEffect(() => {
        if (location.pathname.startsWith('/inbox/')) {
            const parts = location.pathname.split('/');
            const targetId = parts[2];
            if (targetId) {
                dismissDeliveredMessageNotifications(targetId);
            }
        }
    }, [location.pathname]);

    // Gezinme (navigasyon) takibi ve 45 saniyelik heartbeat varlık bildirimi
    useEffect(() => {
        if (isLoggedIn && socket && connected) {
            const sendUpdate = () => {
                const isVoice = !!(useGlobalStore.getState().isVoiceActive || (typeof window !== 'undefined' && window.__isOxypaceVoiceActive));
                const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
                if (isHidden && !isVoice) return;
                const clientMeta = (typeof window !== 'undefined' && window.__oxypaceClientMeta) || {};
                socket.emit('presence_update', {
                    path: location.pathname,
                    platform: Capacitor.isNativePlatform()
                        ? (Capacitor.getPlatform?.() === 'ios' ? 'ios' : 'android')
                        : 'web',
                    ...(clientMeta.appVersion ? { appVersion: clientMeta.appVersion } : {}),
                    ...(clientMeta.versionCode ? { versionCode: clientMeta.versionCode } : {}),
                    ...(clientMeta.otaVersion ? { otaVersion: clientMeta.otaVersion } : {}),
                    ...(clientMeta.deviceId ? { deviceId: clientMeta.deviceId } : {}),
                    ...(clientMeta.deviceName ? { deviceName: clientMeta.deviceName } : {}),
                });
            };

            // Sayfa değiştiğinde bildir
            sendUpdate();

            // 45 saniyede bir varlığı tazele
            const interval = setInterval(sendUpdate, 45000);

            return () => {
                clearInterval(interval);
            };
        }
    }, [location.pathname, socket, connected, isLoggedIn]);

    // Device Prompt State
    const [showDeviceModal, setShowDeviceModal] = useState(false);
    const [currentDeviceInfo, setCurrentDeviceInfo] = useState({ deviceId: '', deviceName: '', deviceType: '' });

    // Single centralized Android hardware Back Button handler for the entire app
    const backContextRef = useRef({});
    backContextRef.current = {
        pathname: location.pathname,
        isSidebarOpen,
        mobileChannelOpen,
        sharedContentForModal,
        globalPortalModal,
        showDeviceModal,
        userId,
        closeSidebar,
        navigate,
    };

    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return undefined;
        let handle = null;
        let cancelled = false;
        let lastExitPromptAt = 0;

        CapacitorApp.addListener('backButton', (evt) => {
            // 1. Exit active video/DOM fullscreen first
            const fsEl =
                document.fullscreenElement ||
                document.webkitFullscreenElement ||
                document.mozFullScreenElement ||
                document.msFullscreenElement;
            if (fsEl) {
                const exitFs =
                    document.exitFullscreen ||
                    document.webkitExitFullscreen ||
                    document.mozCancelFullScreen ||
                    document.msExitFullscreen;
                if (typeof exitFs === 'function') {
                    Promise.resolve(exitFs.call(document)).catch(() => {});
                }
                return;
            }

            // 2. Give active page/modal handlers first chance to consume Back (Inbox, Settings, Portal)
            if (dispatchRegisteredBackHandlers(evt)) {
                lastExitPromptAt = 0;
                hideExitToast();
                return;
            }

            const ctx = backContextRef.current;

            // 3. Close global overlays / modals / sidebar if open
            if (ctx.globalPortalModal) {
                setGlobalPortalModal(null);
                return;
            }
            if (ctx.sharedContentForModal) {
                setSharedContentForModal(null);
                window.__oxypacePendingChannelShare = null;
                return;
            }
            if (ctx.showDeviceModal) {
                setShowDeviceModal(false);
                return;
            }
            if (ctx.isSidebarOpen) {
                ctx.closeSidebar?.();
                return;
            }

            const p = ctx.pathname || '/';
            const historyIdx =
                typeof window !== 'undefined' && typeof window.history.state?.idx === 'number'
                    ? window.history.state.idx
                    : 0;
            const chatReturnTarget = getInAppChatReturnTarget(ctx.userId);

            // If user jumped to a Portal from a DM chat link, return straight back to that chat
            if (p.startsWith('/portal/') && chatReturnTarget && historyIdx > 0) {
                lastExitPromptAt = 0;
                hideExitToast();
                ctx.navigate(-1);
                return;
            }

            // 4. Identify top-level root screens where Double-Back exits the app cleanly
            const isPortalRootMenu = p.startsWith('/portal/') && !ctx.mobileChannelOpen;
            const isInboxRootList = p === '/messages' || p === '/inbox';
            const isTopAuthOrHome = p === '/' || p === '/login' || p === '/welcome' || p === '/blog';
            const isRootExitScreen = isPortalRootMenu || isInboxRootList || isTopAuthOrHome;

            if (!isRootExitScreen) {
                lastExitPromptAt = 0;
                hideExitToast();
                if (historyIdx > 0) {
                    ctx.navigate(-1);
                    return;
                }
                if (chatReturnTarget?.partnerId) {
                    ctx.navigate(`/messages/${chatReturnTarget.partnerId}`, { replace: true });
                    return;
                }
                ctx.navigate('/', { replace: true });
                return;
            }

            // 5. Double-Back within 2.2s exits Android app cleanly
            const now = Date.now();
            if (now - lastExitPromptAt < 2200) {
                lastExitPromptAt = 0;
                hideExitToast();
                CapacitorApp.exitApp().catch(() => {});
            } else {
                lastExitPromptAt = now;
                showExitToast('Çıkmak için geri tuşuna tekrar basın', 2200);
            }
        }).then((h) => {
            if (cancelled) h?.remove?.();
            else handle = h;
        }).catch(() => {});

        return () => {
            cancelled = true;
            hideExitToast();
            handle?.remove?.();
        };
    }, []);

    useEffect(() => {
        if (!isLoggedIn || !userId || !token) return;

        // Only show the device prompt right after a real login event.
        // Login pages set 'oxypace_fresh_login' before calling login().
        // We consume (delete) the flag immediately so page refreshes
        // and new visits never re-trigger the modal.
        const isFreshLogin = sessionStorage.getItem('oxypace_fresh_login') === 'true';
        if (!isFreshLogin) return;

        // Consume the flag right away — one chance per login
        sessionStorage.removeItem('oxypace_fresh_login');

        let cancelled = false;

        const checkDeviceRegistration = async () => {
            try {
                const info = await getDeviceInfo();
                if (cancelled) return;
                setCurrentDeviceInfo(info);

                const res = await axios.get('/api/users/devices', {
                    headers: { Authorization: `Bearer ${token}` }
                });
                if (cancelled) return;

                const registeredList = res.data.devices || [];
                const isRegistered = registeredList.some(d => d.deviceId === info.deviceId);

                if (!isRegistered) {
                    setShowDeviceModal(true);
                }
            } catch (err) {
                console.error('Check device registration error:', err);
                if (!cancelled) {
                    setShowDeviceModal(true);
                }
            }
        };

        checkDeviceRegistration();

        return () => {
            cancelled = true;
        };
    }, [isLoggedIn, userId, token]);

    // Listen for incoming voice invite socket events → fire local notification with action buttons
    useEffect(() => {
        if (!socket || !isLoggedIn) return;

        const handleVoiceInvite = async (data) => {
            if (!Capacitor.isNativePlatform()) return;
            try {
                const { portalId, channelId, channelName, portalName, senderName, link } = data;
                const joinLink = link || `/portal/${portalId}?channel=${channelId}&joinVoice=true`;
                await LocalNotifications.schedule({
                    notifications: [
                        {
                            title: '📞 Görüntülü Sohbet Daveti',
                            body: `${senderName} seni ${channelName || 'görüntülü sohbet'} odasına davet ediyor!`,
                            id: Math.floor(Math.random() * 999999) + 1,
                            actionTypeId: 'VOICE_INVITE',
                            extra: {
                                type: 'voice_invite',
                                route: joinLink,
                                portalId,
                                channelId
                            },
                            sound: 'default',
                            smallIcon: 'ic_stat_icon_config_sample',
                            ongoing: false
                        }
                    ]
                });
            } catch (err) {
                console.error('Failed to schedule voice invite notification:', err);
            }
        };

        socket.on('voice:incoming-invite', handleVoiceInvite);
        return () => {
            socket.off('voice:incoming-invite', handleVoiceInvite);
        };
    }, [socket, isLoggedIn]);

    // Map, admin and blog pages get a clean layout — no sidebar
    const isMapPage = location.pathname === '/map';
    const isAdminPage = location.pathname.startsWith('/admin');
    const isPortalPage = location.pathname.startsWith('/portal/');
    const isBlogPage = location.pathname === '/blog';
    const isCleanLayout = isMapPage || isAdminPage || isBlogPage;

    // Route-based sidebar visibility for mobile (Discord-style)
    // Sidebar visible on Portal Selection screen (when channel feed is NOT open)
    const showSidebarOnMobile = isLoggedIn && isPortalPage && !mobileChannelOpen;

    const prevIsLoggedInRef = useRef(isLoggedIn);

    useLayoutEffect(() => {
        const root = document.getElementById('root');
        const authChanged = prevIsLoggedInRef.current !== isLoggedIn;
        prevIsLoggedInRef.current = isLoggedIn;

        if (isLoggedIn && !isBlogPage) {
            warmCoreRouteChunks();
            document.documentElement.classList.add('discord-layout-active');
            document.body.classList.add('discord-layout-active');

            if (root && root.style.height !== '100%') {
                root.style.height = '100%';
                root.style.maxHeight = '100%';
                root.style.overflow = 'hidden';
            }

            if (authChanged) {
                window.scrollTo(0, 0);
                document.documentElement.scrollTop = 0;
                document.body.scrollTop = 0;
                const appContainer = document.querySelector('.app-container');
                if (appContainer) {
                    void appContainer.offsetHeight; // Force reflow only when switching guest -> logged-in layout
                }
            }
        } else {
            document.documentElement.classList.remove('discord-layout-active');
            document.body.classList.remove('discord-layout-active');

            if (root) {
                root.style.height = '';
                root.style.maxHeight = '';
                root.style.overflow = '';
            }
        }
        return () => {
            document.documentElement.classList.remove('discord-layout-active');
            document.body.classList.remove('discord-layout-active');
        };
    }, [isLoggedIn, isBlogPage]);

    useLayoutEffect(() => {
        // Check whether we are returning from PostDetail back into the same portal feed
        let returningToPortalFeed = false;
        if (location.pathname.startsWith('/portal/')) {
            try {
                const rawCtx = sessionStorage.getItem('oxypace_return_feed_context');
                if (rawCtx) {
                    const ctx = JSON.parse(rawCtx);
                    const pathPortalId = location.pathname.split('/')[2];
                    if (
                        ctx &&
                        ctx.portalId &&
                        String(ctx.portalId) === String(pathPortalId) &&
                        Date.now() - (ctx.timestamp || 0) < 10 * 60 * 1000
                    ) {
                        returningToPortalFeed = true;
                    }
                }
            } catch (_) { }
        }

        // Reset sidebar state on every route transition
        closeSidebar();
        if (setMobileChannelOpen && location.pathname.startsWith('/portal/')) {
            setMobileChannelOpen(returningToPortalFeed);
        }

        const overlay = document.querySelector('.mobile-sidebar-overlay');
        if (overlay) {
            overlay.classList.remove('active');
        }

        if (isLoggedIn && !isBlogPage && !returningToPortalFeed) {
            const scrollArea = document.querySelector('.content-scroll-area');
            if (scrollArea) scrollArea.scrollTop = 0;
        }

        // If the user explicitly navigated away from messages via sidebar/navbar (not via an in-chat link),
        // clear external cold-start resume so future cold launches open their usual landing portal.
        const isChatRoute = location.pathname.startsWith('/messages') || location.pathname.startsWith('/inbox');
        if (!isChatRoute && location.pathname !== '/' && !wasJustLeftForInAppLink()) {
            clearExternalChatResume();
        }
    }, [location.pathname, isLoggedIn, isBlogPage]);

    // Redirect from '/' directly to pending redirect, resumed active chat (after external app switch), user's portal or '/messages' when logged in
    useEffect(() => {
        if (location.pathname === '/' && isAuthenticated && user) {
            const pendingRedirect = consumePendingRedirect();
            if (pendingRedirect) {
                navigate(pendingRedirect, { replace: true });
                return;
            }
            const resumedChat = getPendingExternalChatResume(user._id);
            if (resumedChat && resumedChat.partnerId) {
                navigate(`/messages/${resumedChat.partnerId}`, { replace: true });
                return;
            }
            const topPortal = localStorage.getItem('oxypace_top_portal');
            if (topPortal) {
                try {
                    const parsed = JSON.parse(topPortal);
                    if (parsed && parsed.id) {
                        navigate(`/portal/${parsed.id}`, { replace: true });
                        return;
                    }
                } catch (_) { }
            }
            if (user.joinedPortals && user.joinedPortals.length > 0) {
                const firstPortalId = typeof user.joinedPortals[0] === 'string'
                    ? user.joinedPortals[0]
                    : user.joinedPortals[0]._id;
                navigate(`/portal/${firstPortalId}`, { replace: true });
                return;
            }
            navigate('/messages', { replace: true });
        }
    }, [isAuthenticated, user, location.pathname, navigate]);

    // Page titles for mobile header
    const getPageTitle = () => {
        if (location.pathname === '/' || location.pathname === '/blog') return 'Oxypace';
        if (location.pathname.startsWith('/portal/')) return 'Portal';
        if (location.pathname === '/profile') return 'Profilim';
        if (location.pathname.startsWith('/profile/')) return 'Profil';
        if (location.pathname === '/settings') return 'Ayarlar';
        if (location.pathname.startsWith('/inbox') || location.pathname.startsWith('/messages')) return 'Mesajlar';
        if (location.pathname === '/notifications') return 'Bildirimler';
        if (location.pathname === '/search') return 'Keşfet';
        return 'Oxypace';
    };

    return (
        <div className={`app-container ${(!isLoggedIn || location.pathname === '/blog') ? 'guest-mode' : ''} ${isCleanLayout ? 'map-page-active' : ''}`}>
            {isLoggedIn && <WarpGridBackground />}
            {showDeviceModal && (
                <Suspense fallback={null}>
                    <LazyRegisterDeviceModal
                        isOpen={showDeviceModal}
                        onClose={() => setShowDeviceModal(false)}
                        deviceId={currentDeviceInfo.deviceId}
                        deviceName={currentDeviceInfo.deviceName}
                        deviceType={currentDeviceInfo.deviceType}
                        token={token}
                        onRegistered={() => {
                            setShowDeviceModal(false);
                        }}
                    />
                </Suspense>
            )}
            <div className="horizontal-layout-container" style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }}>
                {/* Mobile Overlay */}
                <div
                    className={`mobile-sidebar-overlay ${isSidebarOpen ? 'active' : ''}`}
                    onClick={closeSidebar}
                    aria-hidden="true"
                />


                {/* Portal Sidebar — hidden on clean layout pages */}
                {user && !isCleanLayout && (
                    <div className={`portal-sidebar-wrapper ${isSidebarOpen ? 'sidebar-open' : ''} ${showSidebarOnMobile ? 'mobile-show-sidebar' : ''}`}>
                        <PortalSidebar />
                    </div>
                )}

                {/* Global User Bar Removed - Moved to Sidebars */}

                <div className={`main-content-wrapper ${isSidebarOpen ? 'sidebar-open' : ''} ${!showSidebarOnMobile ? 'mobile-no-sidebar' : ''}`}>
                    <div className="content-scroll-area">
                        <Suspense fallback={<PageLoader />}>
                            <Routes>
                                <Route path="/" element={<Home />} />
                                <Route path="/blog" element={<Home />} />
                                <Route path="/login" element={<Login />} />
                                <Route path="/register" element={<Register />} />
                                <Route path="/forgot-password" element={<ForgotPassword />} />
                                <Route path="/reset-password" element={<ResetPassword />} />
                                <Route path="/verify-email" element={<VerifyEmail />} />
                                <Route path="/onboarding" element={<Onboarding />} />
                                <Route path="/welcome" element={<MobileWelcomeFlow />} />
                                <Route path="/auth/process" element={<AuthProcess />} />
                                <Route path="/auth/google/success" element={<GoogleCallback />} />
                                <Route path="/privacy" element={<PrivacyPolicy />} />
                                <Route path="/terms" element={<TermsOfService />} />
                                <Route path="/contact" element={<Contact />} />
                                <Route path="/messages" element={
                                    <PrivateRoute>
                                        <Inbox />
                                    </PrivateRoute>
                                } />
                                <Route path="/messages/:userId" element={
                                    <PrivateRoute>
                                        <Inbox />
                                    </PrivateRoute>
                                } />
                                <Route path="/inbox/:userId" element={
                                    <PrivateRoute>
                                        <Inbox />
                                    </PrivateRoute>
                                } />

                                {/* Portal Route */}
                                <Route path="/portal/:id" element={
                                    <PrivateRoute>
                                        <Portal />
                                    </PrivateRoute>
                                } />
                                <Route
                                    path="/map"
                                    element={
                                        <PrivateRoute>
                                            <EarthSimulation />
                                        </PrivateRoute>
                                    }
                                />

                                <Route
                                    path="/create"
                                    element={
                                        <PrivateRoute>
                                            <CreatePost />
                                        </PrivateRoute>
                                    }
                                />
                                <Route
                                    path="/create-post"
                                    element={
                                        <PrivateRoute>
                                            <CreatePost />
                                        </PrivateRoute>
                                    }
                                />
                                <Route path="/search" element={
                                    <PrivateRoute>
                                        <Search />
                                    </PrivateRoute>
                                } />
                                <Route
                                    path="/profile"
                                    element={
                                        <PrivateRoute>
                                            <Profile />
                                        </PrivateRoute>
                                    }
                                />
                                <Route path="/profile/:username" element={
                                    <PrivateRoute>
                                        <Profile />
                                    </PrivateRoute>
                                } />
                                <Route
                                    path="/inbox"
                                    element={
                                        <PrivateRoute>
                                            <Inbox />
                                        </PrivateRoute>
                                    }
                                />
                                <Route
                                    path="/settings"
                                    element={
                                        <PrivateRoute>
                                            <Settings />
                                        </PrivateRoute>
                                    }
                                />
                                <Route
                                    path="/notifications"
                                    element={
                                        <PrivateRoute>
                                            <Notifications />
                                        </PrivateRoute>
                                    }
                                />
                                <Route
                                    path="/admin"
                                    element={
                                        <PrivateRoute requireAdmin>
                                            <AdminDashboard />
                                        </PrivateRoute>
                                    }
                                />
                                <Route
                                    path="/feedback"
                                    element={
                                        <PrivateRoute>
                                            <Feedback />
                                        </PrivateRoute>
                                    }
                                />
                                <Route
                                    path="/saved"
                                    element={
                                        <PrivateRoute>
                                            <Saved />
                                        </PrivateRoute>
                                    }
                                />
                                <Route path="/post/:postId" element={
                                    <PrivateRoute>
                                        <PostDetail />
                                    </PrivateRoute>
                                } />
                                <Route
                                    path="/comment/:commentId"
                                    element={
                                        <PrivateRoute>
                                            <CommentDetail />
                                        </PrivateRoute>
                                    }
                                />

                                <Route path="/desktop-overlay" element={<DesktopOverlay />} />

                                <Route path="*" element={<Navigate to="/" replace />} />
                            </Routes>
                        </Suspense>
                    </div>
                </div>
            </div>
            <InAppBrowser />
            {hasWatchParty && (
                <Suspense fallback={null}>
                    <LazyGlobalWatchPartyWrapper />
                </Suspense>
            )}
            <Suspense fallback={null}>
                <GlobalVideoPIP />
                <VoiceInviteBanner />
            </Suspense>
            <UpdateModal />
            {globalPortalModal && (
                <Suspense fallback={null}>
                    <LazyPortalInfoModal
                        portal={globalPortalModal}
                        isMobile={typeof window !== 'undefined' && window.innerWidth <= 768}
                        onClose={() => setGlobalPortalModal(null)}
                        onOpenSettings={() => {
                            const pId = globalPortalModal._id;
                            setGlobalPortalModal(null);
                            if (pId) navigate(`/portal/${pId}?openSettings=true`);
                        }}
                    />
                </Suspense>
            )}
            {sharedContentForModal && isLoggedIn && (
                <Suspense fallback={null}>
                    <LazyQuotePortalModal
                        portals={user?.portals || user?.joinedPortals || []}
                        onSelect={handleSharedPortalSelect}
                        onClose={() => {
                            setSharedContentForModal(null);
                            window.__oxypacePendingChannelShare = null;
                        }}
                    />
                </Suspense>
            )}
        </div>
    );
};

// Maintenance Gate — wraps AppLayout and shows maintenance page
// when MAINTENANCE_MODE is active. Bypasses for @oxypace user and
// allows auth-related routes so users can still log in.
const MaintenanceGate = ({ children }) => {
    const { user } = useAuth();

    // If maintenance mode is off, always render children
    if (!MAINTENANCE_MODE) return children;

    // Allow @oxypace to bypass maintenance entirely
    if (user && user.username === 'oxypace') return children;

    // Everyone else sees the maintenance page

    return (
        <Suspense fallback={<PageLoader />}>
            <Maintenance />
        </Suspense>
    );
};

// Separate wrapper to access AuthContext
const AppContent = () => {
    const { loading, token, user, updateUser } = useAuth();
    const userRef = useRef(user);
    userRef.current = user;

    // Keep native Android SharedPreferences (`OxypaceNotifPrefs`) synchronized with saved user preferences
    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return;
        const notifPrefs = user?.settings?.notifications;
        if (notifPrefs && typeof notifPrefs === 'object') {
            syncNativeNotificationPreferences(notifPrefs);
        }
    }, [user?.settings?.notifications]);

    // Send FCM Token to Backend whenever token is available and in native platform
    // Also delta-reconcile any notification channel toggles changed in Android Device Settings
    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return;
        let lastSyncAt = 0;

        const reconcileDeviceNotifChannels = async () => {
            if (!token) return;
            try {
                const { delta } = await detectNativeNotificationChannelDelta();
                if (!delta) return;
                const resp = await axios.put('/api/users/settings', { notifications: delta }, {
                    headers: { Authorization: `Bearer ${token}` },
                });
                const merged = resp?.data?.settings?.notifications || {
                    ...(userRef.current?.settings?.notifications || {}),
                    ...delta,
                };
                syncNativeNotificationPreferences(merged);
                if (userRef.current && updateUser) {
                    updateUser({
                        ...userRef.current,
                        settings: {
                            ...(userRef.current.settings || {}),
                            notifications: merged,
                        },
                    });
                }
            } catch (err) {
                console.warn('⚠️ Device notification channel sync warning:', err?.message || err);
            }
        };

        const syncFcmToken = (fcmToken, force = false) => {
            const now = Date.now();
            if (!force && now - lastSyncAt < 5000) return;
            const tokenToSync = fcmToken || localStorage.getItem('fcm_token');
            if (tokenToSync && token) {
                lastSyncAt = now;
                axios.post('/api/users/fcm-token', { token: tokenToSync }, {
                    headers: { Authorization: `Bearer ${token}` }
                }).then(() => {
                    console.log('✅ FCM Token synced with authenticated user.');
                }).catch(err => {
                    lastSyncAt = 0;
                    console.warn('⚠️ FCM Token sync error:', err?.message || err);
                });
            }
        };

        syncFcmToken(null, true);
        reconcileDeviceNotifChannels();

        const handleFcmRegistered = (e) => {
            syncFcmToken(e.detail, true);
        };
        const handleVisibility = () => {
            if (document.visibilityState === 'visible') {
                syncFcmToken(null, false);
            }
        };
        let appStateHandle = null;
        CapacitorApp.addListener('appStateChange', ({ isActive }) => {
            if (isActive) {
                syncFcmToken(null, false);
                reconcileDeviceNotifChannels();
            }
        }).then((h) => { appStateHandle = h; }).catch(() => {});

        window.addEventListener('oxypace:fcm_registered', handleFcmRegistered);
        document.addEventListener('visibilitychange', handleVisibility);
        return () => {
            window.removeEventListener('oxypace:fcm_registered', handleFcmRegistered);
            document.removeEventListener('visibilitychange', handleVisibility);
            try { appStateHandle?.remove(); } catch (_) {}
        };
    }, [token]);

    if (loading) {
        return <PageLoader />;
    }

    return <AppLayout />;
};

import { App as CapacitorApp } from '@capacitor/app';
import { initOtaUpdater } from './utils/otaUpdater';

function App() {
    useEffect(() => {
        let otaStartupTimer = null;
        let permissionsTimer = null;
        if (Capacitor.isNativePlatform()) {
            // Stagger non-critical native startup work so cold boot on low-end devices
            // renders & accepts taps smoothly without a multi-second main-thread freeze.
            otaStartupTimer = setTimeout(() => {
                initOtaUpdater();
            }, 1200);
            permissionsTimer = setTimeout(() => {
                requestNativePermissions();
            }, 2800);

            // Handle Deep Linking for Google Auth, App Links (https://oxypace.com.tr/...), and custom schemes
            CapacitorApp.addListener('appUrlOpen', (event) => {
                const url = event?.url || '';
                if (!url) return;
                if (url.includes('oxypace://auth/process')) {
                    try {
                        let token = null;
                        if (url.includes('?token=')) {
                            token = url.split('?token=')[1];
                        }
                        if (token) {
                            safeMobileNavigate(`/auth/process?token=${token}`);
                        }
                    } catch (e) {
                        console.error('Deep link error:', e);
                    }
                } else if (url.startsWith('oxypace://')) {
                    try {
                        const path = url.replace('oxypace://', '/');
                        if (path) {
                            safeMobileNavigate(path);
                        }
                    } catch (e) {
                        console.error('Custom scheme deep link error:', e);
                    }
                } else if (url.startsWith('http://') || url.startsWith('https://')) {
                    try {
                        const parsed = new URL(url);
                        const host = (parsed.hostname || '').toLowerCase();
                        if (host === 'oxypace.com.tr' || host === 'www.oxypace.com.tr') {
                            const route = `${parsed.pathname || '/'}${parsed.search || ''}`;
                            safeMobileNavigate(route);
                        }
                    } catch (e) {
                        console.error('HTTPS App Link error:', e);
                    }
                }
            });
        }

        // Global click interceptor for external & internal links (also persists active chat state before leaving)
        const handleExternalLinks = (e) => {
            const anchor = e.target.closest('a');
            if (anchor) {
                const href = anchor.getAttribute('href');
                if (!href) return;
                if (href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('whatsapp:') || href.startsWith('tg:')) {
                    notifyBeforeChatNavigation('external_app');
                    return;
                }
                if (href.startsWith('/portal/')) {
                    const pid = extractPortalIdFromRoute(href);
                    if (pid && !anchor.dataset.portalBypassGuard) {
                        e.preventDefault();
                        notifyBeforeChatNavigation('in_app_link');
                        safeMobileNavigate(href);
                        return;
                    }
                }
                if (href.startsWith('http://') || href.startsWith('https://')) {
                    const internalRoute = getInternalOxypaceRoute(href);
                    if (internalRoute && !internalRoute.startsWith('/blog')) {
                        e.preventDefault();
                        notifyBeforeChatNavigation('in_app_link');
                        safeMobileNavigate(internalRoute);
                        return;
                    }
                    notifyBeforeChatNavigation('external_app');
                    if (Capacitor.isNativePlatform()) {
                        e.preventDefault();
                        // Direct opening via safe native browser (Custom Tabs / SafariViewController)
                        // to avoid disallowed_useragent and other WebView security policy violations.
                        Browser.open({ url: href });
                    }
                }
            }
        };
        document.addEventListener('click', handleExternalLinks);

        // Global protection for images and videos - Disable Right Click
        const handleContextMenu = (e) => {
            if (e.target.tagName === 'IMG' || e.target.tagName === 'VIDEO') {
                e.preventDefault();
            }
        };
        document.addEventListener('contextmenu', handleContextMenu);
        return () => {
            if (otaStartupTimer) clearTimeout(otaStartupTimer);
            if (permissionsTimer) clearTimeout(permissionsTimer);
            document.removeEventListener('click', handleExternalLinks);
            document.removeEventListener('contextmenu', handleContextMenu);
        };
    }, []);



    return (
        <ThemeProvider>
            <Router>
                <ScrollToTop />
                <AuthProvider>
                    <BadgeProvider>
                        <SocketProvider>
                            <VoiceProvider>
                                <UIProvider>
                                    <AppContent />
                                </UIProvider>
                            </VoiceProvider>
                        </SocketProvider>
                    </BadgeProvider>
                </AuthProvider>
            </Router>
        </ThemeProvider>
    );
}

export default App;
