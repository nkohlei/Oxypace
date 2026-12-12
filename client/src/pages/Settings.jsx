import { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import axios from 'axios';
import {
    Eye, EyeOff, ShieldCheck, KeyRound, Lock, CheckCircle2, AlertTriangle,
    Hourglass, ChevronDown, Sliders, Type, MoveVertical, RotateCcw,
    Sparkles, Film, Grid, Check, RefreshCw, Tv, Volume2, Shield, Zap, Info, Download, Video,
    Bell, ExternalLink
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import Navbar from '../components/Navbar';
import Badge from '../components/Badge';
import UserBadges from '../components/UserBadges';
import { getImageUrl, DEFAULT_USER_AVATAR } from '../utils/imageUtils';
import { Capacitor } from '@capacitor/core';
import { registerBackHandler } from '../utils/nativeBackHandler';
import { App as CapacitorApp } from '@capacitor/app';
import { getVersionSummary, downloadOtaUpdate, applyReadyOtaBundle, deferReadyOtaBundle, checkOtaAvailability, CURRENT_OTA_VERSION } from '../utils/otaUpdater';
import { getPerformanceMode, applyPerformanceMode, detectLowEndDevice } from '../utils/performanceMode';
import {
    FONT_SCALE_OPTIONS,
    getDisplayScaleSettings,
    applyDisplayScale,
    resetDisplayScale,
} from '../utils/displayScale';
import {
    ANDROID_CHANNEL_IDS,
    syncNativeNotificationPreferences,
    getNativeNotificationChannelStates,
    openNativeNotificationSettings,
    detectNativeNotificationChannelDelta,
} from '../utils/notificationUtils';
import '../components/InfoPage.css';
import './Settings.css';

const Settings = () => {
    const { logout, user, updateUser, loading: authLoading } = useAuth();
    const { socket } = useSocket();
    const navigate = useNavigate();
    const location = useLocation();

    // Navigation State
    const [activeMenu, setActiveMenu] = useState(() => {
        try {
            const params = new URLSearchParams(window.location.search);
            const sec = params.get('section') || params.get('tab');
            if (sec) return sec;
        } catch (_) {}
        return 'main';
    }); // main, account, notifications, privacy, verification, version

    useEffect(() => {
        try {
            const params = new URLSearchParams(location.search);
            const sec = params.get('section') || params.get('tab') || location.state?.section || location.state?.menu;
            if (sec && sec !== activeMenu) {
                setActiveMenu(sec);
            }
        } catch (_) {}
    }, [location.search, location.state]);

    const pushedSubSectionRef = useRef(false);

    const openSettingsSection = (section) => {
        if (!section || section === 'main') {
            goBackToMain();
            return;
        }
        const comingFromMain = activeMenu === 'main';
        setActiveMenu(section);
        if (comingFromMain) {
            pushedSubSectionRef.current = true;
        }
        navigate(`/settings?section=${encodeURIComponent(section)}`, {
            replace: !comingFromMain,
        });
    };

    const goBackToMain = () => {
        setActiveMenu('main');
        if (pushedSubSectionRef.current) {
            pushedSubSectionRef.current = false;
            navigate(-1);
            return;
        }
        const params = new URLSearchParams(location.search);
        if (params.get('section') || params.get('tab')) {
            navigate('/settings', { replace: true });
        }
    };

    // Settings State
    const [notifications, setNotifications] = useState({
        email: true,
        push: true,
        messages: true,
        portalPosts: true,
        voiceInvites: true,
        portalEvents: true,
        mentions: true,
        likes: true,
        comments: true,
        friendRequests: true,
        security: true,
        accountUpdates: true,
        appUpdates: true,
    });
    const [nativeNotifStatus, setNativeNotifStatus] = useState(null);
    const [privacy, setPrivacy] = useState({
        isPrivate: false,
        portalVisibility: 'public',
        showOnlineStatus: true,
        dmSettings: 'everyone',
        searchVisibility: true,
        readReceipts: true,
    });
    const [videoSettings, setVideoSettings] = useState(() => ({
        playbackQuality: localStorage.getItem('video_playback_quality') || 'auto',
        downloadQuality: localStorage.getItem('video_download_quality') || 'ask',
        downloadFormat: localStorage.getItem('video_download_format') || 'ask',
        autoplay: localStorage.getItem('video_autoplay') || 'on',
    }));
    // Canlı Oda Kalite & Veri Tasarrufu Modu
    const [liveRoomQuality, setLiveRoomQuality] = useState(() => {
        return localStorage.getItem('oxypace_call_quality') || 'saver';
    });
    const [perfMode, setPerfMode] = useState(() => getPerformanceMode());
    const [perfModeApplied, setPerfModeApplied] = useState(() => getPerformanceMode() === 'lite' || (getPerformanceMode() === 'auto' && detectLowEndDevice()));
    const isLowEndHardwareDetected = useMemo(() => detectLowEndDevice(), []);

    const handlePerformanceModeChange = (mode) => {
        const res = applyPerformanceMode(mode);
        setPerfMode(res.mode);
        setPerfModeApplied(res.isLite);
    };

    // Text Size & Proportional Layout Scale State
    const [displayScale, setDisplayScale] = useState(() => getDisplayScaleSettings());

    const handleFontScaleChange = (nextFontScale) => {
        const applied = applyDisplayScale({ fontScale: nextFontScale });
        setDisplayScale(applied);
    };

    const handleResetDisplayScale = () => {
        const applied = resetDisplayScale();
        setDisplayScale(applied);
    };
    const [versionInfo, setVersionInfo] = useState({
        platform: Capacitor.isNativePlatform() ? 'android' : 'web',
        appVersion: '2.6.7',
        versionCode: Capacitor.isNativePlatform() ? 268 : 0,
        otaVersion: CURRENT_OTA_VERSION,
        hasOtaUpdate: false,
        hasApkUpdate: false,
        latestAppVersion: '2.6.7',
        latestOtaVersion: CURRENT_OTA_VERSION,
        checked: false,
        downloadUrl: 'https://api.oxypace.com.tr/downloads/oxypace.apk',
        changelog: '',
    });
    const [otaCheckState, setOtaCheckState] = useState({ checking: false, percent: 0, label: '' });
    const [otaReadyPrompt, setOtaReadyPrompt] = useState(null); // { bundle, version, applying: false }
    const otaTargetPctRef = useRef(0);
    const otaDisplayPctRef = useRef(0);
    const otaRafRef = useRef(null);
    const otaLastStepAtRef = useRef(0);

    const stopOtaProgressAnimator = () => {
        if (otaRafRef.current) {
            cancelAnimationFrame(otaRafRef.current);
            otaRafRef.current = null;
        }
    };

    const startOtaProgressAnimator = () => {
        stopOtaProgressAnimator();
        otaTargetPctRef.current = 1;
        otaDisplayPctRef.current = 1;
        otaLastStepAtRef.current = performance.now();

        const tick = (now) => {
            const current = otaDisplayPctRef.current;
            const target = otaTargetPctRef.current;
            const elapsed = now - otaLastStepAtRef.current;

            if (current < target) {
                // Smooth 1% increments at high FPS (~28ms per 1% step, faster when catching up to 100%)
                const stepInterval = target >= 100 ? 14 : (target - current > 12 ? 22 : 34);
                if (elapsed >= stepInterval) {
                    const next = Math.min(target, current + 1);
                    otaDisplayPctRef.current = next;
                    otaLastStepAtRef.current = now;
                    setOtaCheckState((prev) => ({
                        ...prev,
                        percent: next,
                        label: next >= 90 ? 'Paket hazırlanıyor...' : 'Güncelleme indiriliyor...',
                    }));
                }
            } else if (current < 94 && elapsed >= 480) {
                // Gentle monotonic 1% trickle between coarse native 10% WorkManager events
                const next = current + 1;
                otaDisplayPctRef.current = next;
                otaTargetPctRef.current = next;
                otaLastStepAtRef.current = now;
                setOtaCheckState((prev) => ({
                    ...prev,
                    percent: next,
                    label: next >= 90 ? 'Paket hazırlanıyor...' : 'Güncelleme indiriliyor...',
                }));
            }

            if (otaDisplayPctRef.current < 100 || otaTargetPctRef.current < 100) {
                otaRafRef.current = requestAnimationFrame(tick);
            } else {
                otaRafRef.current = null;
            }
        };

        otaRafRef.current = requestAnimationFrame(tick);
    };

    useEffect(() => {
        return () => stopOtaProgressAnimator();
    }, []);
    const contentScrollRef = useRef(null);
    const videoMutationSeqRef = useRef(0);
    const lastLocalVideoEditRef = useRef(0);

    useEffect(() => {
        let mounted = true;
        getVersionSummary().then((summary) => {
            if (mounted && summary) setVersionInfo((prev) => ({ ...prev, ...summary }));
        }).catch(() => { });
        return () => { mounted = false; };
    }, []);

    useEffect(() => {
        if (contentScrollRef.current) {
            contentScrollRef.current.scrollTop = 0;
        }
        if (activeMenu === 'version') {
            let mounted = true;
            checkOtaAvailability().then((info) => {
                if (mounted && info) {
                    setVersionInfo((prev) => ({ ...prev, ...info }));
                }
            }).catch(() => { });
            return () => { mounted = false; };
        }
    }, [activeMenu]);

    const handleDownloadOtaUpdate = async () => {
        if (otaCheckState.checking) return;
        setOtaCheckState({ checking: true, percent: 1, label: 'Güncelleme indiriliyor...' });
        startOtaProgressAnimator();
        const res = await downloadOtaUpdate({
            onProgress: (pct) => {
                // Strictly monotonic target — never allow backward jump
                if (pct > otaTargetPctRef.current) {
                    otaTargetPctRef.current = Math.min(98, pct);
                }
            },
        });
        if (res?.status === 'up_to_date') {
            stopOtaProgressAnimator();
            setOtaCheckState({ checking: false, percent: 0, label: 'Uygulama güncel.' });
            setVersionInfo((prev) => ({ ...prev, hasOtaUpdate: false }));
        } else if (res?.status === 'ready' && res?.bundle) {
            // Smoothly finish stepping up to 100% before popping the minimal restart modal
            otaTargetPctRef.current = 100;
            const remaining = Math.max(0, 100 - otaDisplayPctRef.current);
            const finishDelay = Math.min(550, remaining * 16 + 80);
            await new Promise((r) => setTimeout(r, finishDelay));
            stopOtaProgressAnimator();
            otaDisplayPctRef.current = 100;
            setOtaCheckState({ checking: false, percent: 100, label: 'Güncelleme indirildi ve kuruluma hazır.' });
            setOtaReadyPrompt({ bundle: res.bundle, version: res.version || versionInfo.latestOtaVersion, applying: false });
        } else if (res?.status === 'downloading') {
            stopOtaProgressAnimator();
            setOtaCheckState((prev) => ({ ...prev, checking: false, label: 'İndirme zaten devam ediyor...' }));
        } else {
            stopOtaProgressAnimator();
            setOtaCheckState({ checking: false, percent: 0, label: res?.message || 'Güncelleme indirilemedi. Lütfen tekrar deneyin.' });
        }
        checkOtaAvailability().then((info) => {
            if (info) setVersionInfo((prev) => ({ ...prev, ...info }));
        }).catch(() => { });
    };

    const handleRestartForOta = async () => {
        if (!otaReadyPrompt?.bundle || otaReadyPrompt.applying) return;
        setOtaReadyPrompt((prev) => prev ? { ...prev, applying: true } : prev);
        const ok = await applyReadyOtaBundle(otaReadyPrompt.bundle, otaReadyPrompt.version);
        if (!ok) {
            setOtaReadyPrompt(null);
            setOtaCheckState({ checking: false, percent: 0, label: 'Yeniden başlatma tamamlanamadı. Uygulamayı kapatıp tekrar açın.' });
        }
    };

    const handleDeferOtaRestart = async () => {
        if (otaReadyPrompt?.bundle) {
            await deferReadyOtaBundle(otaReadyPrompt.bundle, otaReadyPrompt.version);
        }
        setOtaReadyPrompt(null);
        setOtaCheckState({ checking: false, percent: 100, label: 'Güncelleme hazır. Uygulamayı bir sonraki açışınızda etkinleşecek.' });
    };

    const handleLiveRoomQualityChange = (mode) => {
        setLiveRoomQuality(mode);
        localStorage.setItem('oxypace_call_quality', mode);
        window.dispatchEvent(new CustomEvent('oxypace:call_quality_changed', { detail: { mode } }));
    };

    // Watch Party Subtitle Engine Studio States
    const [wpSubScale, setWpSubScale] = useState(() => {
        const s = localStorage.getItem('watchPartySubScale');
        return s !== null ? parseFloat(s) : 1.0;
    });
    const [wpSubBottom, setWpSubBottom] = useState(() => {
        const b = localStorage.getItem('watchPartySubBottomPercent');
        return b !== null ? parseInt(b, 10) : 6;
    });
    const [wpSubColor, setWpSubColor] = useState(() => {
        return localStorage.getItem('watchPartySubColor') || '#ffffff';
    });
    const [wpSubBg, setWpSubBg] = useState(() => {
        return localStorage.getItem('watchPartySubBg') || 'none';
    });
    const [wpSubShadow, setWpSubShadow] = useState(() => {
        return localStorage.getItem('watchPartySubShadow') || 'deep';
    });
    const [wpSubFont, setWpSubFont] = useState(() => {
        return localStorage.getItem('watchPartySubFont') || 'sans';
    });
    const [wpSampleText, setWpSampleText] = useState('Neyi bekliyorsun? Sen sadece bir insansın.');
    const [isWpDragging, setIsWpDragging] = useState(false);
    const [wpGuidesVisible, setWpGuidesVisible] = useState(true);
    const [wpSavedNotice, setWpSavedNotice] = useState(false);
    const previewContainerRef = useRef(null);
    const wpDragStartRef = useRef({ startY: 0, startBottom: 6 });

    const triggerWpSync = (key, value) => {
        localStorage.setItem(key, typeof value === 'number' ? value.toString() : value);
        window.dispatchEvent(new CustomEvent('watchparty:subtitles-updated'));
        setWpSavedNotice(true);
        setTimeout(() => setWpSavedNotice(false), 2200);
    };

    const handleWpScaleChange = (scale) => {
        const clamped = Math.max(0.6, Math.min(1.8, Math.round(scale * 100) / 100));
        setWpSubScale(clamped);
        triggerWpSync('watchPartySubScale', clamped);
    };

    const handleWpBottomChange = (bottom) => {
        const clamped = Math.max(2, Math.min(85, Math.round(bottom)));
        setWpSubBottom(clamped);
        triggerWpSync('watchPartySubBottomPercent', clamped);
    };

    const handleWpResetDefaults = () => {
        setWpSubScale(1.0);
        setWpSubBottom(6);
        setWpSubColor('#ffffff');
        setWpSubBg('none');
        setWpSubShadow('deep');
        setWpSubFont('sans');
        localStorage.setItem('watchPartySubScale', '1.0');
        localStorage.setItem('watchPartySubBottomPercent', '6');
        localStorage.setItem('watchPartySubColor', '#ffffff');
        localStorage.setItem('watchPartySubBg', 'none');
        localStorage.setItem('watchPartySubShadow', 'deep');
        localStorage.setItem('watchPartySubFont', 'sans');
        window.dispatchEvent(new CustomEvent('watchparty:subtitles-updated'));
        setWpSavedNotice(true);
        setTimeout(() => setWpSavedNotice(false), 2200);
    };

    const handlePreviewSubDragStart = (e) => {
        if (e.target.closest('button') || e.target.closest('input')) return;
        e.preventDefault();
        e.stopPropagation();
        setIsWpDragging(true);
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        wpDragStartRef.current = { startY: clientY, startBottom: wpSubBottom };

        const onDragMove = (moveEvt) => {
            const curY = moveEvt.touches ? moveEvt.touches[0].clientY : moveEvt.clientY;
            const deltaY = wpDragStartRef.current.startY - curY;
            const containerHeight = previewContainerRef.current ? previewContainerRef.current.offsetHeight : 320;
            const deltaPercent = (deltaY / containerHeight) * 100;
            const nextPercent = Math.max(2, Math.min(85, Math.round(wpDragStartRef.current.startBottom + deltaPercent)));
            setWpSubBottom(nextPercent);
            localStorage.setItem('watchPartySubBottomPercent', nextPercent.toString());
            window.dispatchEvent(new CustomEvent('watchparty:subtitles-updated'));
        };

        const onDragEnd = () => {
            setIsWpDragging(false);
            window.removeEventListener('mousemove', onDragMove);
            window.removeEventListener('mouseup', onDragEnd);
            window.removeEventListener('touchmove', onDragMove);
            window.removeEventListener('touchend', onDragEnd);
            setWpSavedNotice(true);
            setTimeout(() => setWpSavedNotice(false), 2200);
        };

        window.addEventListener('mousemove', onDragMove);
        window.addEventListener('mouseup', onDragEnd);
        window.addEventListener('touchmove', onDragMove, { passive: false });
        window.addEventListener('touchend', onDragEnd);
    };


    const getWpShadowStyle = (shadowType) => {
        switch (shadowType) {
            case 'strong':
                return '0 0 4px #000, 2px 2px 0 #000, -2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 0 3px 6px rgba(0,0,0,0.95)';
            case 'glow':
                return '0 0 12px rgba(255, 255, 255, 0.8), 0 0 4px #000, 1px 1px 2px #000, -1px -1px 2px #000';
            case 'clean':
                return '0 1px 2px rgba(0,0,0,0.85)';
            case 'deep':
            default:
                return '0 0 3px #000, 1px 1px 2px #000, -1px -1px 2px #000, 1px -1px 2px #000, -1px 1px 2px #000, 0 2px 5px rgba(0,0,0,0.95)';
        }
    };

    const getWpBgStyle = (bgType) => {
        switch (bgType) {
            case 'semi':
                return 'rgba(0, 0, 0, 0.65)';
            case 'box':
                return 'rgba(0, 0, 0, 0.92)';
            case 'blur':
                return 'rgba(10, 10, 15, 0.75)';
            case 'none':
            default:
                return 'transparent';
        }
    };

    const getWpFontFamily = (fontType) => {
        switch (fontType) {
            case 'matrix':
            case 'mono':
                return 'Consolas, "SF Mono", monospace';
            case 'serif':
                return 'Georgia, "Times New Roman", serif';
            case 'sans':
            default:
                return '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
        }
    };

    // UI State
    const [loading, setLoading] = useState(true);
    const [showPasswordModal, setShowPasswordModal] = useState(false);
    const [showDeleteModal, setShowDeleteModal] = useState(false);

    // Profile Form State
    const [profileForm, setProfileForm] = useState({
        displayName: '',
        username: '',
        bio: '',
    });
    const [profileLoading, setProfileLoading] = useState(false);
    const [profileError, setProfileError] = useState('');
    const [profileSuccess, setProfileSuccess] = useState('');

    // Forms State
    const [passwordForm, setPasswordForm] = useState({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
        selectedCategory: '',
    });
    const [passwordError, setPasswordError] = useState('');
    const [passwordSuccess, setPasswordSuccess] = useState('');
    const [isDropdownOpen, setIsDropdownOpen] = useState(false); // For custom verification dropdown
    const [reapplyMode, setReapplyMode] = useState(false);

    const SECURITY_QUESTIONS_POOL = [
        'İlk evcil hayvanınızın adı nedir?',
        'En sevdiğiniz film hangisidir?',
        'Annenizin kızlık soyadı nedir?',
        'İlk okulunuzun adı nedir?',
        'Hangi şehirde doğdunuz?',
        'En sevdiğiniz öğretmenin adı nedir?'
    ];

    const [securityQ1, setSecurityQ1] = useState(SECURITY_QUESTIONS_POOL[0]);
    const [securityQ2, setSecurityQ2] = useState(SECURITY_QUESTIONS_POOL[1]);
    const [securityA1, setSecurityA1] = useState('');
    const [securityA2, setSecurityA2] = useState('');
    const [showSecurityA1, setShowSecurityA1] = useState(false);
    const [showSecurityA2, setShowSecurityA2] = useState(false);
    const [securitySuccess, setSecuritySuccess] = useState('');
    const [securityError, setSecurityError] = useState('');
    const [securityLoading, setSecurityLoading] = useState(false);

    // Devices State
    const [userDevices, setUserDevices] = useState([]);
    const [devicesLoading, setDevicesLoading] = useState(false);

    const fetchUserDevices = async () => {
        setDevicesLoading(true);
        try {
            const res = await axios.get('/api/users/devices');
            setUserDevices(res.data.devices || []);
        } catch (err) {
            console.error('Fetch devices error:', err);
        } finally {
            setDevicesLoading(false);
        }
    };

    const handleRemoveDevice = async (deviceId) => {
        if (!window.confirm('Bu cihazın erişim kaydını silmek istediğinize emin misiniz?')) return;
        try {
            const res = await axios.delete(`/api/users/devices/${deviceId}`);
            setUserDevices(res.data.devices || []);
        } catch (err) {
            alert(err.response?.data?.message || 'Cihaz silinemedi');
        }
    };

    const handleRenameDevice = async (deviceId, currentName) => {
        const newName = window.prompt('Cihaz için yeni bir isim girin:', currentName);
        if (!newName || !newName.trim() || newName.trim() === currentName) return;
        try {
            const res = await axios.put(`/api/users/devices/${deviceId}/rename`, { deviceName: newName.trim() });
            setUserDevices(res.data.devices || []);
        } catch (err) {
            alert(err.response?.data?.message || 'Cihaz ismi güncellenemedi');
        }
    };

    // Extract query params to open specific section
    useLayoutEffect(() => {
        const params = new URLSearchParams(location.search);
        const section = params.get('section') || params.get('tab');
        const validSections = [
            'account',
            'verification',
            'devices',
            'privacy',
            'notifications',
            'video',
            'live_rooms',
            'performance',
            'display',
            'version',
            'danger',
        ];
        if (section && validSections.includes(section)) {
            setActiveMenu(section);
        } else if (!location.state?.section && !location.state?.menu) {
            setActiveMenu('main');
        }
    }, [location.search, location.state]);

    // Keep Android hardware/gesture Back button 100% synced with in-app Settings back navigation
    const backStateRef = useRef({
        activeMenu: 'main',
        showPasswordModal: false,
        showDeleteModal: false,
        otaReadyPrompt: null,
    });

    useEffect(() => {
        backStateRef.current = {
            activeMenu,
            showPasswordModal,
            showDeleteModal,
            otaReadyPrompt,
        };
    }, [activeMenu, showPasswordModal, showDeleteModal, otaReadyPrompt]);

    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return undefined;
        return registerBackHandler(() => {
            const st = backStateRef.current;
            if (st.showPasswordModal) {
                setShowPasswordModal(false);
                return true;
            }
            if (st.showDeleteModal) {
                setShowDeleteModal(false);
                return true;
            }
            if (st.otaReadyPrompt) {
                setOtaReadyPrompt(null);
                return true;
            }
            if (st.activeMenu && st.activeMenu !== 'main') {
                goBackToMain();
                return true;
            }
            // On Settings main menu, pass through to App.jsx global back navigation
            return false;
        }, 20);
    }, []);

    useEffect(() => {
        fetchSettings();
    }, []);

    useEffect(() => {
        if (activeMenu === 'devices') {
            fetchUserDevices();
        }
    }, [activeMenu]);

    // Sync profileForm and securityAnswers when user is loaded
    useEffect(() => {
        if (user) {
            setProfileForm({
                displayName: user.profile?.displayName || '',
                username: user.username || '',
                bio: user.profile?.bio || '',
            });
            if (user.securityAnswers && user.securityAnswers.length >= 2) {
                setSecurityQ1(user.securityAnswers[0].question || SECURITY_QUESTIONS_POOL[0]);
                setSecurityQ2(user.securityAnswers[1].question || SECURITY_QUESTIONS_POOL[1]);

                const rawAns1 = user.securityAnswers[0].answer || '';
                const rawAns2 = user.securityAnswers[1].answer || '';

                // Filter out masked bullets (•) and any bcrypt hash ($2a$, $2b$, $2y$)
                const isHashOrMask = (str) => !str || str.includes('•') || str.startsWith('$2');

                setSecurityA1(isHashOrMask(rawAns1) ? '' : rawAns1);
                setSecurityA2(isHashOrMask(rawAns2) ? '' : rawAns2);
            }
        }
    }, [user]);

    const handleProfileUpdate = async (e) => {
        e.preventDefault();
        setProfileError('');
        setProfileSuccess('');
        setProfileLoading(true);

        try {
            const res = await axios.put('/api/users/me', {
                displayName: profileForm.displayName,
                username: profileForm.username,
                bio: profileForm.bio,
            });

            // Sync with auth context
            updateUser({
                ...user,
                username: res.data.user.username,
                profile: res.data.user.profile
            });
            setProfileSuccess('Profil bilgileriniz başarıyla güncellendi.');
            setTimeout(() => setProfileSuccess(''), 4000);
        } catch (err) {
            console.error('Profile update error:', err);
            setProfileError(err.response?.data?.message || 'Profil güncellenemedi.');
            setTimeout(() => setProfileError(''), 4000);
        } finally {
            setProfileLoading(false);
        }
    };

    const handleSecurityQuestionsUpdate = async (e) => {
        e.preventDefault();
        setSecurityError('');
        setSecuritySuccess('');

        if (securityQ1 === securityQ2) {
            setSecurityError('Lütfen iki farklı güvenlik sorusu seçin.');
            return;
        }

        if (!securityA1.trim() || !securityA2.trim()) {
            setSecurityError('Cevaplar boş olamaz.');
            return;
        }

        setSecurityLoading(true);

        try {
            const res = await axios.put('/api/users/security-questions', {
                securityAnswers: [
                    { question: securityQ1, answer: securityA1.trim() },
                    { question: securityQ2, answer: securityA2.trim() }
                ]
            });
            updateUser({
                ...user,
                securityQuestionsConfigured: true,
                securityAnswers: res.data.securityAnswers
            });
            setSecuritySuccess('Güvenlik soruları başarıyla güncellendi.');
            setTimeout(() => setSecuritySuccess(''), 4000);
        } catch (err) {
            console.error('Failed to update security questions:', err);
            setSecurityError(err.response?.data?.message || 'Güvenlik soruları güncellenemedi.');
            setTimeout(() => setSecurityError(''), 4000);
        } finally {
            setSecurityLoading(false);
        }
    };

    const fetchSettings = async () => {
        const startSeq = videoMutationSeqRef.current;
        try {
            const response = await axios.get('/api/users/me');
            if (response.data.user) {
                const u = response.data.user;
                if (u.securityAnswers && u.securityAnswers.length >= 2) {
                    setSecurityQ1(u.securityAnswers[0].question || SECURITY_QUESTIONS_POOL[0]);
                    setSecurityQ2(u.securityAnswers[1].question || SECURITY_QUESTIONS_POOL[1]);
                    const rawAns1 = u.securityAnswers[0].answer || '';
                    const rawAns2 = u.securityAnswers[1].answer || '';
                    const isHashOrMask = (str) => !str || str.includes('•') || str.startsWith('$2');
                    setSecurityA1(isHashOrMask(rawAns1) ? '' : rawAns1);
                    setSecurityA2(isHashOrMask(rawAns2) ? '' : rawAns2);
                }
            }
            if (response.data.settings) {
                const remoteNotifs = response.data.settings.notifications || {};
                setNotifications((prev) => {
                    const merged = { ...prev, ...remoteNotifs };
                    syncNativeNotificationPreferences(merged);
                    return merged;
                });
                setPrivacy((prev) => ({ ...prev, ...response.data.settings.privacy }));
                const noConcurrentVideoEdit =
                    videoMutationSeqRef.current === startSeq &&
                    Date.now() - lastLocalVideoEditRef.current > 1500;
                if (response.data.settings.video && noConcurrentVideoEdit) {
                    const remoteVideo = response.data.settings.video;
                    setVideoSettings((prev) => ({
                        ...prev,
                        ...(remoteVideo.playbackQuality ? { playbackQuality: remoteVideo.playbackQuality } : {}),
                        ...(remoteVideo.downloadQuality ? { downloadQuality: remoteVideo.downloadQuality } : {}),
                        ...(remoteVideo.downloadFormat ? { downloadFormat: remoteVideo.downloadFormat } : {}),
                        ...((remoteVideo.autoplay === 'on' || remoteVideo.autoplay === 'off')
                            ? { autoplay: remoteVideo.autoplay }
                            : {}),
                    }));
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
            }
        } catch (error) {
            console.error('Failed to fetch settings:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleVideoSelectChange = async (setting, value) => {
        videoMutationSeqRef.current += 1;
        lastLocalVideoEditRef.current = Date.now();
        const prevValue = videoSettings[setting];

        setVideoSettings((prev) => ({ ...prev, [setting]: value }));

        // Save to localStorage for instant client-side sync across all players
        if (setting === 'playbackQuality') {
            localStorage.setItem('video_playback_quality', value);
        } else if (setting === 'downloadQuality') {
            localStorage.setItem('video_download_quality', value);
        } else if (setting === 'downloadFormat') {
            localStorage.setItem('video_download_format', value);
        } else if (setting === 'autoplay') {
            localStorage.setItem('video_autoplay', value);
            window.dispatchEvent(new CustomEvent('video-autoplay-changed', { detail: value }));
        }

        try {
            const res = await axios.put('/api/users/settings', { video: { [setting]: value } });
            const confirmedVideo = res?.data?.settings?.video || {
                ...(user?.settings?.video || {}),
                [setting]: value,
            };
            if (user) {
                updateUser({
                    ...user,
                    settings: {
                        ...(user.settings || {}),
                        video: confirmedVideo
                    }
                });
            }
        } catch (error) {
            console.error('Failed to update settings:', error);
            if (prevValue !== undefined) {
                setVideoSettings((prev) => ({ ...prev, [setting]: prevValue }));
                if (setting === 'playbackQuality') {
                    localStorage.setItem('video_playback_quality', prevValue);
                } else if (setting === 'downloadQuality') {
                    localStorage.setItem('video_download_quality', prevValue);
                } else if (setting === 'downloadFormat') {
                    localStorage.setItem('video_download_format', prevValue);
                } else if (setting === 'autoplay') {
                    localStorage.setItem('video_autoplay', prevValue);
                    window.dispatchEvent(new CustomEvent('video-autoplay-changed', { detail: prevValue }));
                }
            }
        }
    };

    // Sync live Android OS notification channel states when viewing Bildirimler on mobile
    useEffect(() => {
        if (!Capacitor.isNativePlatform() || activeMenu !== 'notifications') return;
        let cancelled = false;

        const refreshNativeChannels = async (applyDelta = false) => {
            try {
                if (applyDelta) {
                    const { state, delta } = await detectNativeNotificationChannelDelta();
                    if (!cancelled && state) setNativeNotifStatus(state);
                    if (!cancelled && delta) {
                        setNotifications((prev) => {
                            const next = { ...prev, ...delta };
                            syncNativeNotificationPreferences(next);
                            return next;
                        });
                        await axios.put('/api/users/settings', { notifications: delta }).catch(() => {});
                    }
                } else {
                    const state = await getNativeNotificationChannelStates();
                    if (!cancelled && state) setNativeNotifStatus(state);
                }
            } catch {
                // Ignore on older APKs without native channel status bridge
            }
        };

        refreshNativeChannels(false);

        let appStateHandle = null;
        CapacitorApp.addListener('appStateChange', ({ isActive }) => {
            if (isActive) {
                refreshNativeChannels(true);
            }
        }).then((h) => { appStateHandle = h; }).catch(() => {});

        return () => {
            cancelled = true;
            try { appStateHandle?.remove(); } catch (_) {}
        };
    }, [activeMenu]);

    const handleToggle = async (setting, type = 'notifications') => {
        const currentVal = type === 'notifications' ? notifications[setting] !== false : Boolean(privacy[setting]);
        const newValue = !currentVal;

        // Optimistic update
        if (type === 'notifications') {
            setNotifications((prev) => {
                const next = { ...prev, [setting]: newValue };
                syncNativeNotificationPreferences(next);
                return next;
            });
        } else {
            setPrivacy((prev) => ({ ...prev, [setting]: newValue }));
        }

        // Canlı socket güncellemesi
        if (setting === 'showOnlineStatus' && socket) {
            socket.emit('update_show_online_status', { showOnlineStatus: newValue });
        }

        try {
            const payload =
                type === 'notifications'
                    ? { notifications: { [setting]: newValue } }
                    : { privacy: { [setting]: newValue } };

            await axios.put('/api/users/settings', payload);
            if (user) {
                updateUser({
                    ...user,
                    settings: {
                        ...user.settings,
                        [type]: {
                            ...(user.settings?.[type] || {}),
                            [setting]: newValue
                        }
                    }
                });
            }
        } catch (error) {
            console.error('Failed to update settings:', error);
            // Revert on error
            if (type === 'notifications') {
                setNotifications((prev) => {
                    const reverted = { ...prev, [setting]: !newValue };
                    syncNativeNotificationPreferences(reverted);
                    return reverted;
                });
            } else {
                setPrivacy((prev) => ({ ...prev, [setting]: !newValue }));
            }
            if (setting === 'showOnlineStatus' && socket) {
                socket.emit('update_show_online_status', { showOnlineStatus: !newValue });
            }
        }
    };

    const handleSelectChange = async (setting, value, type = 'privacy') => {
        if (type === 'privacy') {
            setPrivacy((prev) => ({ ...prev, [setting]: value }));
        }
        try {
            await axios.put('/api/users/settings', { [type]: { [setting]: value } });
        } catch (error) {
            console.error('Failed to update settings:', error);
            fetchSettings();
        }
    };

    const handlePasswordChange = async (e) => {
        e.preventDefault();
        setPasswordError('');
        setPasswordSuccess('');

        if (passwordForm.newPassword !== passwordForm.confirmPassword) {
            setPasswordError('Yeni şifreler eşleşmiyor.');
            return;
        }

        if (passwordForm.newPassword.length < 6) {
            setPasswordError('Şifre en az 6 karakter olmalıdır.');
            return;
        }

        try {
            await axios.put('/api/users/password', {
                currentPassword: passwordForm.currentPassword,
                newPassword: passwordForm.newPassword,
            });
            setPasswordSuccess('Şifreniz başarıyla güncellendi.');
            setPasswordForm({
                currentPassword: '',
                newPassword: '',
                confirmPassword: '',
                selectedCategory: '',
            });
            setTimeout(() => setShowPasswordModal(false), 2000);
        } catch (error) {
            setPasswordError(error.response?.data?.message || 'Şifre değiştirilemedi.');
        }
    };

    const handleDeleteAccount = async () => {
        try {
            await axios.delete('/api/users/me');
            logout();
            navigate('/register');
        } catch (error) {
            console.error('Delete account error:', error);
            const msg =
                error.response?.data?.message ||
                error.message ||
                'Hesap silinirken bir hata oluştu.';
            alert(`Hata: ${msg} (${error.response?.status})`);
        }
    };

    const handleLogout = () => {
        if (socket) {
            try {
                socket.emit('logout');
                socket.disconnect();
            } catch (e) { }
        }
        logout();
        window.location.href = '/';
    };

    // Check for mobile/window width to adjust layout logic if needed
    // For now, we'll use CSS to handle the split, but we might need to know if we are in "mobile view"
    // to handle the 'back' button behavior (hidden on desktop).

    const renderSidebar = () => (
        <div className={`channel-sidebar settings-sidebar-global ${activeMenu !== 'main' ? 'hidden-on-mobile' : ''}`}>
            {/* Sidebar Header mimicking Inbox Header */}
            <div className="channel-header" style={{ cursor: 'default' }}>
                <div className="settings-sidebar-header-inner">
                    {activeMenu === 'main' && (
                        <button
                            className="mobile-back-btn-inline"
                            onClick={() => navigate(-1)}
                        >
                            <svg
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                width="24"
                                height="24"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            >
                                <polyline points="15 18 9 12 15 6" />
                            </svg>
                        </button>
                    )}
                    {activeMenu !== 'main' && (
                        <button
                            className="mobile-back-btn-inline"
                            onClick={goBackToMain}
                        >
                            <svg
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                width="24"
                                height="24"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            >
                                <polyline points="15 18 9 12 15 6" />
                            </svg>
                        </button>
                    )}
                    <h2 className="settings-sidebar-title">Ayarlar</h2>
                </div>
            </div>

            {/* Menu List */}
            <div className="custom-scrollbar" style={{ flex: '1 1 0', minHeight: 0, padding: '16px 8px 24px 8px', overflowY: 'auto', overflowX: 'hidden' }}>
                <div style={{
                    padding: '0 8px 8px 8px',
                    color: '#949ba4',
                    textTransform: 'uppercase',
                    fontSize: '12px',
                    fontWeight: 'bold',
                    fontFamily: 'var(--font-primary)'
                }}>
                    Hesap & Gizlilik
                </div>

                <div
                    className={`channel-item ${activeMenu === 'account' ? 'active' : ''}`}
                    onClick={() => openSettingsSection('account')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: activeMenu === 'account' ? 'var(--text-primary)' : 'var(--text-secondary)', backgroundColor: activeMenu === 'account' ? 'var(--bg-hover)' : 'transparent' }}
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
                    <span style={{ fontWeight: 500 }}>Hesabım</span>
                </div>

                <div
                    className={`channel-item ${activeMenu === 'verification' ? 'active' : ''}`}
                    onClick={() => openSettingsSection('verification')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: activeMenu === 'verification' ? 'var(--text-primary)' : 'var(--text-secondary)', backgroundColor: activeMenu === 'verification' ? 'var(--bg-hover)' : 'transparent' }}
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>
                    <span style={{ fontWeight: 500 }}>Doğrulama</span>
                </div>

                <div
                    className={`channel-item ${activeMenu === 'privacy' ? 'active' : ''}`}
                    onClick={() => openSettingsSection('privacy')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: activeMenu === 'privacy' ? 'var(--text-primary)' : 'var(--text-secondary)', backgroundColor: activeMenu === 'privacy' ? 'var(--bg-hover)' : 'transparent' }}
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                    <span style={{ fontWeight: 500 }}>Gizlilik ve Güvenlik</span>
                </div>

                <div
                    className={`channel-item ${activeMenu === 'devices' ? 'active' : ''}`}
                    onClick={() => openSettingsSection('devices')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: activeMenu === 'devices' ? 'var(--text-primary)' : 'var(--text-secondary)', backgroundColor: activeMenu === 'devices' ? 'var(--bg-hover)' : 'transparent' }}
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect><line x1="12" y1="18" x2="12.01" y2="18"></line></svg>
                    <span style={{ fontWeight: 500 }}>Kayıtlı Cihazlar</span>
                </div>

                <div style={{
                    padding: '24px 8px 8px 8px',
                    color: '#949ba4',
                    textTransform: 'uppercase',
                    fontSize: '12px',
                    fontWeight: 'bold',
                    fontFamily: 'var(--font-primary)'
                }}>
                    Uygulama
                </div>

                <div
                    className={`channel-item ${activeMenu === 'notifications' ? 'active' : ''}`}
                    onClick={() => openSettingsSection('notifications')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: activeMenu === 'notifications' ? 'var(--text-primary)' : 'var(--text-secondary)', backgroundColor: activeMenu === 'notifications' ? 'var(--bg-hover)' : 'transparent' }}
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg>
                    <span style={{ fontWeight: 500 }}>Bildirimler</span>
                </div>

                <div
                    className={`channel-item ${activeMenu === 'video' ? 'active' : ''}`}
                    onClick={() => openSettingsSection('video')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: activeMenu === 'video' ? 'var(--text-primary)' : 'var(--text-secondary)', backgroundColor: activeMenu === 'video' ? 'var(--bg-hover)' : 'transparent' }}
                >
                    <Video size={20} />
                    <span style={{ fontWeight: 500 }}>Video Ayarları</span>
                </div>

                <div
                    className={`channel-item ${activeMenu === 'live_rooms' ? 'active' : ''}`}
                    onClick={() => openSettingsSection('live_rooms')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: activeMenu === 'live_rooms' ? 'var(--text-primary)' : 'var(--text-secondary)', backgroundColor: activeMenu === 'live_rooms' ? 'var(--bg-hover)' : 'transparent' }}
                >
                    <Tv size={20} />
                    <span style={{ fontWeight: 500 }}>Canlı Oda Ayarları</span>
                </div>

                <div
                    className={`channel-item ${activeMenu === 'display' ? 'active' : ''}`}
                    onClick={() => openSettingsSection('display')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: activeMenu === 'display' ? 'var(--text-primary)' : 'var(--text-secondary)', backgroundColor: activeMenu === 'display' ? 'var(--bg-hover)' : 'transparent' }}
                >
                    <Type size={20} />
                    <span style={{ fontWeight: 500 }}>Yazı Boyutu</span>
                </div>

                <div
                    className={`channel-item ${activeMenu === 'performance' ? 'active' : ''}`}
                    onClick={() => openSettingsSection('performance')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: activeMenu === 'performance' ? 'var(--text-primary)' : 'var(--text-secondary)', backgroundColor: activeMenu === 'performance' ? 'var(--bg-hover)' : 'transparent' }}
                >
                    <Zap size={20} />
                    <span style={{ fontWeight: 500 }}>Performans ve Akıcılık</span>
                </div>

                <div
                    className={`channel-item ${activeMenu === 'version' ? 'active' : ''}`}
                    onClick={() => openSettingsSection('version')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: activeMenu === 'version' ? 'var(--text-primary)' : 'var(--text-secondary)', backgroundColor: activeMenu === 'version' ? 'var(--bg-hover)' : 'transparent' }}
                >
                    <Info size={20} />
                    <span style={{ fontWeight: 500 }}>Sürüm Bilgisi</span>
                </div>

                <div style={{
                    padding: '24px 8px 8px 8px',
                    color: '#949ba4',
                    textTransform: 'uppercase',
                    fontSize: '12px',
                    fontWeight: 'bold',
                    fontFamily: 'var(--font-primary)'
                }}>
                    Hakkımızda
                </div>

                <div
                    className="channel-item"
                    onClick={() => navigate('/privacy')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: '#949ba4', backgroundColor: 'transparent' }}
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
                    <span style={{ fontWeight: 500 }}>Gizlilik Politikası</span>
                </div>

                <div
                    className="channel-item"
                    onClick={() => navigate('/terms')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: '#949ba4', backgroundColor: 'transparent' }}
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
                    <span style={{ fontWeight: 500 }}>Kullanım Koşulları</span>
                </div>


                <div style={{
                    padding: '24px 8px 8px 8px',
                    color: '#ff4d4d',
                    textTransform: 'uppercase',
                    fontSize: '12px',
                    fontWeight: 'bold',
                    fontFamily: 'var(--font-primary)'
                }}>
                    Tehlikeli Alan
                </div>

                <div
                    className={`channel-item ${activeMenu === 'danger' ? 'active' : ''}`}
                    onClick={() => openSettingsSection('danger')}
                    style={{ padding: '8px', margin: '2px 0', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', color: activeMenu === 'danger' ? 'var(--text-primary)' : '#ff4d4d', backgroundColor: activeMenu === 'danger' ? 'rgba(255, 77, 77, 0.1)' : 'transparent' }}
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: '#ff4d4d' }}><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
                    <span style={{ fontWeight: 500, color: '#ff4d4d' }}>Hesap İşlemleri</span>
                </div>

                <div className="settings-footer-info" style={{ marginTop: 'auto', paddingTop: '24px' }}>
                    <p>&copy; 2026 Oxypace</p>
                </div>
            </div>
        </div>
    );


    const renderContent = () => {
        let content = null;
        let title = "Ayarlar";

        switch (activeMenu) {
            case 'account':
                title = "Hesabım";
                content = renderAccountMenu();
                break;
            case 'verification':
                title = "Doğrulama";
                content = renderVerificationMenu();
                break;
            case 'privacy':
                title = "Gizlilik ve Güvenlik";
                content = renderPrivacyMenu();
                break;
            case 'devices':
                title = "Kayıtlı Cihazlar";
                content = renderDevicesMenu();
                break;
            case 'notifications':
                title = "Bildirimler";
                content = renderNotificationsMenu();
                break;
            case 'video':
                title = "Video Ayarları";
                content = renderVideoMenu();
                break;
            case 'live_rooms':
                title = "Canlı Oda Ayarları";
                content = renderLiveRoomsMenu();
                break;
            case 'display':
                title = "Yazı Boyutu";
                content = renderDisplayMenu();
                break;
            case 'performance':
                title = "Performans ve Akıcılık";
                content = renderPerformanceMenu();
                break;
            case 'version':
                title = "Sürüm Bilgisi";
                content = renderVersionMenu();
                break;
            case 'danger':
                title = "Tehlikeli Alan";
                content = renderDangerMenu();
                break;
            default:
                content = (
                    <div className="placeholder-content">
                        <div className="placeholder-icon">⚙️</div>
                        <h3>Ayarlar</h3>
                        <p>Sol menüden bir seçenek belirleyerek ayarlarınızı yönetebilirsiniz.</p>
                    </div>
                );
        }

        return (
            <main className={`discord-main-content ${activeMenu === 'main' ? 'hidden-on-mobile' : ''}`}>
                {activeMenu !== 'main' && (
                    <div className="info-page-header" style={{ padding: '8px 20px 0 20px', marginBottom: '6px' }}>
                        <div className="title-group">
                            <button
                                className="minimal-back-btn"
                                onClick={goBackToMain}
                                aria-label="Geri Dön"
                            >
                                <svg
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.5"
                                    width="24"
                                    height="24"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                >
                                    <polyline points="15 18 9 12 15 6" />
                                </svg>
                            </button>
                            <h1 className="gradient-title" style={{ fontSize: '2rem' }}>{title}</h1>
                        </div>
                    </div>
                )}
                <div
                    ref={contentScrollRef}
                    className="settings-content-scrollable custom-scrollbar"
                    style={{ flex: '1 1 0', minHeight: 0, overflowY: 'auto' }}
                >
                    <div className={activeMenu !== 'main' ? 'settings-main-panel' : ''}>
                        {content}
                    </div>
                </div>
            </main>
        );
    };

    const renderAccountMenu = () => (
        <div className="submenu-content animation-slide-in">
            {/* Account Overview Header Card */}
            <div className="settings-card account-profile-card">
                <div className="account-profile-header">
                    <img
                        src={getImageUrl(user?.profile?.avatar) || DEFAULT_USER_AVATAR}
                        alt={user?.username || 'Avatar'}
                        className="account-avatar-img"
                        onError={(e) => {
                            if (!e.currentTarget.src.endsWith(DEFAULT_USER_AVATAR)) {
                                e.currentTarget.src = DEFAULT_USER_AVATAR;
                            }
                        }}
                    />
                    <div className="account-user-details">
                        <div className="account-name-row">
                            <h3 className="account-display-name">
                                {user?.profile?.displayName || user?.username}
                            </h3>
                            <UserBadges user={user} size={18} />
                        </div>
                        <span className="account-username-text">@{user?.username}</span>
                        {user?.profile?.bio && (
                            <p className="account-bio-preview">{user.profile.bio}</p>
                        )}
                    </div>
                    <button
                        className="account-edit-profile-btn"
                        onClick={() => navigate(`/profile/${user?.username}`)}
                    >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                        </svg>
                        Profili Düzenle
                    </button>
                </div>
            </div>

            {/* Account Security & Credentials Section */}
            <div className="settings-group-container">
                <h3 className="settings-group-title">Hesap Güvenliği & Kimlik</h3>

                <div className="settings-card-stack">
                    {/* E-posta */}
                    <div className="settings-item-row">
                        <div className="settings-item-info">
                            <span className="settings-item-label">{user?.isBot ? 'Bot Sistem Kimliği' : 'E-Posta Adresi'}</span>
                            <span className="settings-item-value">{user?.email}</span>
                        </div>
                        <span className="settings-badge success">
                            {user?.isBot ? '🤖 Bot Hesabı' : '✓ Doğrulanmış'}
                        </span>
                    </div>

                    {/* Şifre */}
                    <div className="settings-item-row">
                        <div className="settings-item-info">
                            <span className="settings-item-title">Hesap Şifresi</span>
                            <span className="settings-item-desc">Şifrenizi düzenli aralıklarla değiştirerek hesabınızı koruyabilirsiniz.</span>
                        </div>
                        <button
                            className="settings-action-btn"
                            onClick={() => setShowPasswordModal(true)}
                        >
                            Şifreyi Güncelle
                        </button>
                    </div>

                    {/* Güvenlik Soruları (Bot hesaplarında devre dışı) */}
                    {!user?.isBot && (
                        <div className="settings-item-row">
                            <div className="settings-item-info">
                                <span className="settings-item-title">Güvenlik Soruları</span>
                                <span className="settings-item-desc">Şifrenizi unutmanız durumunda hesabınızı kurtarmanızı sağlar.</span>
                            </div>
                            <button
                                className="settings-action-btn"
                                onClick={() => openSettingsSection('privacy')}
                            >
                                Soruları Yönet
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Account Details Grid */}
            <div className="settings-group-container" style={{ marginTop: '24px' }}>
                <h3 className="settings-group-title">Hesap Detayları</h3>

                <div className="settings-grid-two">
                    <div className="settings-grid-card">
                        <span className="settings-item-label">Kayıt Tarihi</span>
                        <span className="settings-grid-value">
                            {user?.createdAt ? new Date(user.createdAt).toLocaleDateString('tr-TR', { year: 'numeric', month: 'long', day: 'numeric' }) : '-'}
                        </span>
                    </div>

                    <div className="settings-grid-card">
                        <span className="settings-item-label">Hesap Rolü</span>
                        <span className="settings-grid-value role">
                            {user?.isAdmin ? 'Baş Yönetici (Admin)' : 'Standart Üye'}
                        </span>
                    </div>

                    <div className="settings-grid-card">
                        <span className="settings-item-label">Oturum Durumu</span>
                        <span className="settings-grid-value status-active">
                            ● Aktif ve Güvenli
                        </span>
                    </div>

                    <div className="settings-grid-card">
                        <span className="settings-item-label">Doğrulama Rozeti</span>
                        <span className="settings-grid-value">
                            {user?.isVerified ? 'Mavi Tık Doğrulanmış' : 'Doğrulanmamış'}
                        </span>
                    </div>
                </div>
            </div>

            {/* Danger Zone Link */}
            <div className="settings-group-container" style={{ marginTop: '24px' }}>
                <div className="settings-item-row danger-row">
                    <div className="settings-item-info">
                        <span className="settings-item-title danger">Hesabımı Dondur veya Sil</span>
                        <span className="settings-item-desc">Hesabınızı geçici olarak dondurabilir veya kalıcı olarak silebilirsiniz.</span>
                    </div>
                    <button
                        className="settings-action-btn danger"
                        onClick={() => openSettingsSection('danger')}
                    >
                        Hesap İşlemleri
                    </button>
                </div>
            </div>
        </div>
    );

    const renderVerificationMenu = () => (
        <div className="submenu-content animation-slide-in">
            {user?.verificationRequest?.status === 'pending' ? (
                <div className="settings-card verification-status-card pending">
                    <div className="verification-status-icon">⏳</div>
                    <div className="verification-status-details">
                        <h4>Doğrulama Başvurunuz İncelemede</h4>
                        <p>Talebiniz ekibimiz tarafından değerlendiriliyor. Sonuçlandığında anlık bildirim alacaksınız.</p>
                    </div>
                </div>
            ) : user?.verificationBadge !== 'none' && user?.verificationBadge !== 'staff' && !reapplyMode ? (
                <div className="settings-card verification-status-card approved">
                    <div className="verification-status-icon success">✓</div>
                    <div className="verification-status-details">
                        <h4>Hesabınız Doğrulandı</h4>
                        <p>Tebrikler! Doğrulanmış rozetiniz aktif durumdadır.</p>
                        <div className="verification-badge-preview-row">
                            <span>Aktif Rozetler:</span>
                            <UserBadges user={user} size={18} />
                        </div>
                        <button
                            className="settings-action-btn"
                            style={{ marginTop: '16px' }}
                            onClick={() => setReapplyMode(true)}
                        >
                            Farklı Bir Kategori İçin Yeniden Başvur
                        </button>
                    </div>
                </div>
            ) : (
                <div className="settings-group-container">
                    {user?.verificationRequest?.status === 'rejected' && (
                        <div className="settings-card verification-status-card rejected">
                            <span className="status-warning-icon">⚠️</span>
                            <div>
                                <h4>Önceki Başvurunuz Reddedildi</h4>
                                <p>Önceki doğrulama talebiniz kriterlerimize uymadığı için reddedilmiştir. Bilgilerinizi güncelleyerek tekrar başvurabilirsiniz.</p>
                            </div>
                        </div>
                    )}
                    <p className="settings-section-desc">
                        Hesabınızın türünü en iyi anlatan kategoriyi seçerek başvurabilirsiniz. Başvurunuz ardından hesabınız topluluk kriterlerimize göre incelenecektir.
                    </p>

                    <div className="custom-dropdown-container">
                        <div
                            className={`dropdown-trigger ${isDropdownOpen ? 'open' : ''} ${passwordForm.selectedCategory ? 'has-selection' : ''}`}
                            onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                        >
                            {passwordForm.selectedCategory ? (
                                <div className="selected-preview">
                                    <span className="cat-icon-small">
                                        {passwordForm.selectedCategory === 'creator' && '⭐'}
                                        {passwordForm.selectedCategory === 'business' && '🏢'}
                                        {passwordForm.selectedCategory === 'government' && '🏛️'}
                                        {passwordForm.selectedCategory === 'partner' && '🤝'}
                                    </span>
                                    <div className="selected-text-group">
                                        <span className="selected-title">
                                            {passwordForm.selectedCategory === 'creator' && 'Tanınmış Kişi / Üretici'}
                                            {passwordForm.selectedCategory === 'business' && 'İşletme / Kurum'}
                                            {passwordForm.selectedCategory === 'government' && 'Devlet Yetkilisi'}
                                            {passwordForm.selectedCategory === 'partner' && 'Platform Ortağı'}
                                        </span>
                                        <span className="selected-badge-preview">
                                            {passwordForm.selectedCategory === 'creator' && 'Mavi Tik Rozeti'}
                                            {passwordForm.selectedCategory === 'business' && 'Altın Tik Rozeti'}
                                            {passwordForm.selectedCategory === 'government' && 'Platin Tik Rozeti'}
                                            {passwordForm.selectedCategory === 'partner' && 'Özel Tik Rozeti'}
                                        </span>
                                    </div>
                                </div>
                            ) : (
                                <span className="placeholder-text">Kategori Seçimi Yap</span>
                            )}
                            <svg
                                className="dropdown-arrow"
                                viewBox="0 0 24 24"
                                width="20"
                                height="20"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                            >
                                <polyline points="6 9 12 15 18 9"></polyline>
                            </svg>
                        </div>

                        {isDropdownOpen && (
                            <div className="dropdown-options">
                                <div
                                    className="dropdown-option"
                                    onClick={() => {
                                        setPasswordForm((prev) => ({ ...prev, selectedCategory: 'creator' }));
                                        setIsDropdownOpen(false);
                                    }}
                                >
                                    <div className="cat-icon-box blue-glow">⭐</div>
                                    <div className="option-info">
                                        <h4>Tanınmış Kişi / Üretici</h4>
                                        <p>Mavi Tik Alırsınız</p>
                                    </div>
                                </div>

                                <div
                                    className="dropdown-option"
                                    onClick={() => {
                                        setPasswordForm((prev) => ({ ...prev, selectedCategory: 'business' }));
                                        setIsDropdownOpen(false);
                                    }}
                                >
                                    <div className="cat-icon-box gold-glow">🏢</div>
                                    <div className="option-info">
                                        <h4>İşletme / Kurum</h4>
                                        <p>Altın Tik Alırsınız</p>
                                    </div>
                                </div>

                                <div
                                    className="dropdown-option"
                                    onClick={() => {
                                        setPasswordForm((prev) => ({ ...prev, selectedCategory: 'government' }));
                                        setIsDropdownOpen(false);
                                    }}
                                >
                                    <div className="cat-icon-box platinum-glow">🏛️</div>
                                    <div className="option-info">
                                        <h4>Devlet Yetkilisi</h4>
                                        <p>Platin Tik Alırsınız</p>
                                    </div>
                                </div>

                                <div
                                    className="dropdown-option"
                                    onClick={() => {
                                        setPasswordForm((prev) => ({ ...prev, selectedCategory: 'partner' }));
                                        setIsDropdownOpen(false);
                                    }}
                                >
                                    <div className="cat-icon-box special-glow">🤝</div>
                                    <div className="option-info">
                                        <h4>Platform Ortağı</h4>
                                        <p>Özel Tik Alırsınız</p>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Real-time Badge Preview Card */}
                    {passwordForm.selectedCategory && (
                        <div className="settings-card badge-preview-card">
                            <span className="settings-item-label">Canlı Rozet Önizlemesi</span>
                            <div className="badge-preview-user-row">
                                <span className="badge-preview-name">
                                    {profileForm.displayName || user?.profile?.displayName || user?.username}
                                </span>
                                <Badge type={
                                    passwordForm.selectedCategory === 'creator' ? 'blue' :
                                        passwordForm.selectedCategory === 'business' ? 'gold' :
                                            passwordForm.selectedCategory === 'government' ? 'platinum' :
                                                passwordForm.selectedCategory === 'partner' ? 'special' : 'none'
                                } size={18} />
                            </div>
                            <p className="settings-item-desc">Gönderilerinizde ve profil sayfanızda bu şekilde görüntülenecektir.</p>
                        </div>
                    )}

                    {/* Verification Criteria Checklist */}
                    <div className="settings-card verification-criteria-card">
                        <h4 className="verification-criteria-title">
                            📋 Doğrulama Başvuru Şartları
                        </h4>
                        <ul className="verification-criteria-list">
                            <li><strong>Özgünlük:</strong> Hesabınız gerçek bir kişiyi, markayı veya resmi kurumu temsil etmelidir.</li>
                            <li><strong>Tam Profil:</strong> Hesabınızın bir profil fotoğrafı ve biyografisi bulunmalıdır.</li>
                            <li><strong>Aktiflik:</strong> Son 30 günde platformda aktif etkileşimde bulunmuş olmanız gerekir.</li>
                            <li><strong>Güvenilirlik:</strong> Topluluk kurallarına uyum sağlanmalıdır.</li>
                        </ul>
                    </div>

                    <button
                        className="settings-action-btn primary-btn"
                        disabled={!passwordForm.selectedCategory}
                        onClick={async () => {
                            if (!passwordForm.selectedCategory) return;
                            try {
                                await axios.post('/api/users/request-verification', {
                                    category: passwordForm.selectedCategory,
                                });
                                window.location.reload();
                            } catch (err) {
                                alert(err.response?.data?.message || 'Hata oluştu');
                            }
                        }}
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18">
                            <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
                        </svg>
                        Başvuruyu Gönder
                    </button>
                </div>
            )}
        </div>
    );

    const renderPrivacyMenu = () => (
        <div className="submenu-content animation-slide-in">
            {/* Privacy Status Banner */}
            <div className={`settings-card privacy-status-banner ${privacy.isPrivate ? 'private' : 'public'}`}>
                <div className="privacy-banner-icon">
                    {privacy.isPrivate ? <ShieldCheck size={28} /> : <Lock size={28} />}
                </div>
                <div className="privacy-banner-text">
                    <h4>{privacy.isPrivate ? 'Hesabınız Korumalı' : 'Hesabınız Herkese Açık'}</h4>
                    <p>
                        {privacy.isPrivate
                            ? 'Sadece onayladığınız arkadaşlarınız profil detaylarınızı ve gönderilerinizi görebilir.'
                            : 'Tüm Oxypace kullanıcıları profilinizi inceleyebilir ve gönderilerinize erişebilir.'}
                    </p>
                </div>
            </div>

            <div className="settings-group-container">
                <h3 className="settings-group-title">Profil Görünürlüğü</h3>
                <div className="settings-card-stack">
                    {/* 1. Gizli Hesap */}
                    <div className="settings-item-row settings-toggle-row">
                        <div className="settings-item-info">
                            <span className="settings-item-title">Gizli Hesap</span>
                            <span className="settings-item-desc">Profilinizi kilitler. Yalnızca arkadaşlarınız içeriklerinizi görebilir.</span>
                        </div>
                        <label className="switch">
                            <input
                                type="checkbox"
                                checked={privacy.isPrivate || false}
                                onChange={() => handleToggle('isPrivate', 'privacy')}
                            />
                            <span className="slider"></span>
                        </label>
                    </div>

                    {/* 2. Arama Görünürlüğü */}
                    <div className="settings-item-row settings-toggle-row">
                        <div className="settings-item-info">
                            <span className="settings-item-title">Arama Sonuçlarında Görünme</span>
                            <span className="settings-item-desc">Kapatırsanız, arama sayfasında kullanıcı adınız aratıldığında profiliniz gizlenir.</span>
                        </div>
                        <label className="switch">
                            <input
                                type="checkbox"
                                checked={privacy.searchVisibility !== false}
                                onChange={() => handleToggle('searchVisibility', 'privacy')}
                            />
                            <span className="slider"></span>
                        </label>
                    </div>

                    {/* 3. Portal Görünürlüğü */}
                    <div className="settings-item-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '12px' }}>
                        <div className="settings-item-info">
                            <span className="settings-item-title">Portal Katılım Görünürlüğü</span>
                            <span className="settings-item-desc">Profil sayfanızda katıldığınız portalları kimlerin listeleyebileceğini seçin.</span>
                        </div>
                        <div className="segmented-options-group">
                            {[
                                { value: 'public', label: 'Herkes (Açık)' },
                                { value: 'friends', label: 'Sadece Arkadaşlarım' },
                                { value: 'private', label: 'Gizli (Yalnızca Ben)' }
                            ].map((opt) => (
                                <button
                                    key={opt.value}
                                    type="button"
                                    className={`segment-btn ${(privacy.portalVisibility || 'public') === opt.value ? 'active' : ''}`}
                                    onClick={() => handleSelectChange('portalVisibility', opt.value)}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            </div>

            <div className="settings-group-container" style={{ marginTop: '24px' }}>
                <h3 className="settings-group-title">İletişim & Etkileşim</h3>
                <div className="settings-card-stack">
                    {/* Çevrimiçi Durumu */}
                    <div className="settings-item-row settings-toggle-row">
                        <div className="settings-item-info">
                            <span className="settings-item-title">Çevrimiçi Durumunu Göster</span>
                            <span className="settings-item-desc">Aktif olduğunuzda diğer kullanıcılara çevrimiçi simgesini gösterir.</span>
                        </div>
                        <label className="switch">
                            <input
                                type="checkbox"
                                checked={privacy.showOnlineStatus !== false}
                                onChange={() => handleToggle('showOnlineStatus', 'privacy')}
                            />
                            <span className="slider"></span>
                        </label>
                    </div>

                    {/* Okundu Bilgisi */}
                    <div className="settings-item-row settings-toggle-row">
                        <div className="settings-item-info">
                            <span className="settings-item-title">Okundu Bilgisi (Sohbet)</span>
                            <span className="settings-item-desc">Mesajları okuduğunuzda karşı tarafa okundu bilgisi iletilmesini kontrol eder.</span>
                        </div>
                        <label className="switch">
                            <input
                                type="checkbox"
                                checked={privacy.readReceipts !== false}
                                onChange={() => handleToggle('readReceipts', 'privacy')}
                            />
                            <span className="slider"></span>
                        </label>
                    </div>

                    {/* DM İzinleri */}
                    <div className="settings-item-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '12px' }}>
                        <div className="settings-item-info">
                            <span className="settings-item-title">Doğrudan Mesaj (DM) İzinleri</span>
                            <span className="settings-item-desc">Kimlerin size doğrudan mesaj atabileceğini belirler.</span>
                        </div>
                        <div className="segmented-options-group">
                            {[
                                { value: 'everyone', label: 'Herkes Gönderebilir' },
                                { value: 'friends', label: 'Sadece Arkadaşlarım' },
                                { value: 'none', label: 'Hiç Kimse (Kapalı)' }
                            ].map((opt) => (
                                <button
                                    key={opt.value}
                                    type="button"
                                    className={`segment-btn ${(privacy.dmSettings || 'everyone') === opt.value ? 'active' : ''}`}
                                    onClick={() => handleSelectChange('dmSettings', opt.value)}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            </div>

            {/* Güvenlik Soruları Kartı (Bot hesapları muaftır) */}
            {!user?.isBot && (
            <div className="settings-group-container" style={{ marginTop: '24px' }}>
                <h3 className="settings-group-title">Hesap Kurtarma Soruları</h3>
                <div className="settings-card security-questions-card">
                    <p className="settings-section-desc">
                        Hesap kurtarma durumlarında kimliğinizi doğrulamak için kullanılacak güvenlik sorularınızı güncelleyebilirsiniz. Cevaplarınız görünür durumdadır.
                    </p>

                    <form onSubmit={handleSecurityQuestionsUpdate} className="settings-form">
                        <div className="security-question-item">
                            <div className="security-question-header">
                                <ShieldCheck size={15} /> GÜVENLİK SORUSU 1
                            </div>
                            <div className="security-select-wrapper">
                                <select
                                    value={securityQ1}
                                    onChange={(e) => setSecurityQ1(e.target.value)}
                                    className="security-question-select"
                                >
                                    {SECURITY_QUESTIONS_POOL.map((q) => (
                                        <option key={q} value={q}>{q}</option>
                                    ))}
                                </select>
                                <ChevronDown size={18} className="security-select-arrow" />
                            </div>
                            <div className="security-answer-box">
                                <input
                                    type={showSecurityA1 ? 'text' : 'password'}
                                    placeholder="Birinci cevabınızı yazın..."
                                    required
                                    value={securityA1}
                                    onChange={(e) => setSecurityA1(e.target.value)}
                                    className="security-answer-input"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowSecurityA1(!showSecurityA1)}
                                    className="security-eye-toggle"
                                    title={showSecurityA1 ? 'Cevabı Gizle' : 'Cevabı Göster'}
                                >
                                    {showSecurityA1 ? <Eye size={18} /> : <EyeOff size={18} />}
                                </button>
                            </div>
                        </div>

                        <div className="security-question-item">
                            <div className="security-question-header">
                                <KeyRound size={15} /> GÜVENLİK SORUSU 2
                            </div>
                            <div className="security-select-wrapper">
                                <select
                                    value={securityQ2}
                                    onChange={(e) => setSecurityQ2(e.target.value)}
                                    className="security-question-select"
                                >
                                    {SECURITY_QUESTIONS_POOL.map((q) => (
                                        <option key={q} value={q}>{q}</option>
                                    ))}
                                </select>
                                <ChevronDown size={18} className="security-select-arrow" />
                            </div>
                            <div className="security-answer-box">
                                <input
                                    type={showSecurityA2 ? 'text' : 'password'}
                                    placeholder="İkinci cevabınızı yazın..."
                                    required
                                    value={securityA2}
                                    onChange={(e) => setSecurityA2(e.target.value)}
                                    className="security-answer-input"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowSecurityA2(!showSecurityA2)}
                                    className="security-eye-toggle"
                                    title={showSecurityA2 ? 'Cevabı Gizle' : 'Cevabı Göster'}
                                >
                                    {showSecurityA2 ? <Eye size={18} /> : <EyeOff size={18} />}
                                </button>
                            </div>
                        </div>

                        {securityError && <div className="settings-msg error">{securityError}</div>}
                        {securitySuccess && <div className="settings-msg success">{securitySuccess}</div>}

                        <button
                            type="submit"
                            disabled={securityLoading}
                            className="settings-action-btn primary-btn"
                            style={{ alignSelf: 'flex-start', marginTop: '8px' }}
                        >
                            {securityLoading ? 'Kaydediliyor...' : 'Güvenlik Sorularını Güncelle'}
                        </button>
                    </form>
                </div>
            </div>
            )}
        </div>
    );

    const renderDevicesMenu = () => {
        const currentDeviceId = localStorage.getItem('oxypace_device_id');
        return (
            <div className="submenu-content animation-slide-in">
                <div className="settings-group-container">
                    <h3 className="settings-group-title">Kayıtlı Cihazlarınız ve Oturum Geçmişi</h3>
                    <p className="settings-section-desc" style={{ marginBottom: '16px' }}>
                        Hesabınıza erişim izni verilmiş cihazların listesidir. Tanımadığınız bir cihaz görürseniz listeden kaldırarak erişimini sonlandırabilirsiniz.
                    </p>

                    {devicesLoading ? (
                        <div style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}>Cihazlar yükleniyor...</div>
                    ) : userDevices.length === 0 ? (
                        <div className="settings-card" style={{ padding: '24px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                            Kayıtlı cihaz bulunamadı.
                        </div>
                    ) : (
                        <div className="settings-card-stack">
                            {userDevices.map((dev) => {
                                const isCurrent = dev.deviceId === currentDeviceId;
                                return (
                                    <div key={dev.deviceId || dev._id} className="settings-item-row" style={{ alignItems: 'center' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                            <div style={{
                                                fontSize: '20px',
                                                width: '40px',
                                                height: '40px',
                                                borderRadius: '10px',
                                                background: isCurrent ? 'rgba(34, 197, 94, 0.15)' : 'rgba(255, 255, 255, 0.05)',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                color: isCurrent ? '#22c55e' : '#aaa'
                                            }}>
                                                {dev.deviceType === 'desktop' ? '💻' : (dev.deviceType === 'android' || dev.deviceType === 'ios' || dev.deviceType === 'mobile') ? '📱' : '🌐'}
                                            </div>
                                            <div className="settings-item-info">
                                                <span className="settings-item-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                    {dev.deviceName || 'Bilinmeyen Cihaz'}
                                                    {isCurrent && (
                                                        <span style={{ fontSize: '11px', background: 'rgba(34, 197, 94, 0.2)', color: '#22c55e', padding: '2px 8px', borderRadius: '12px', fontWeight: '600' }}>
                                                            Şu Anki Cihaz
                                                        </span>
                                                    )}
                                                </span>
                                                <span className="settings-item-desc" style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                                                    Son İP: {dev.lastIP || 'Bilinmiyor'} • İlk Kayıt: {dev.firstSeenAt ? new Date(dev.firstSeenAt).toLocaleDateString('tr-TR') : '-'}
                                                </span>
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <button
                                                className="settings-action-btn secondary-btn"
                                                onClick={() => handleRenameDevice(dev.deviceId, dev.deviceName)}
                                                style={{
                                                    padding: '6px 12px',
                                                    fontSize: '12px',
                                                    background: 'rgba(255, 255, 255, 0.06)',
                                                    color: 'var(--text-primary)',
                                                    border: '1px solid rgba(255, 255, 255, 0.12)',
                                                    borderRadius: '8px',
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                Yeniden İsimlendir
                                            </button>
                                            <button
                                                className="settings-action-btn danger-btn"
                                                onClick={() => handleRemoveDevice(dev.deviceId || dev._id)}
                                                style={{
                                                    padding: '6px 12px',
                                                    fontSize: '12px',
                                                    background: 'rgba(239, 68, 68, 0.1)',
                                                    color: '#ef4444',
                                                    border: '1px solid rgba(239, 68, 68, 0.3)',
                                                    borderRadius: '8px',
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                Kaldır
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        );
    };

    const renderNotificationToggleRow = (prefKey, title, desc) => {
        const isNative = Capacitor.isNativePlatform();
        const osChannelDisabled =
            isNative &&
            nativeNotifStatus &&
            nativeNotifStatus.notificationsEnabled !== false &&
            nativeNotifStatus.channels &&
            nativeNotifStatus.channels[prefKey] === false;

        return (
            <div className="settings-item-row settings-toggle-row" key={prefKey}>
                <div className="settings-item-info">
                    <span className="settings-item-title">{title}</span>
                    <span className="settings-item-desc">{desc}</span>
                    {osChannelDisabled && (
                        <button
                            type="button"
                            className="notif-os-channel-pill"
                            onClick={() => openNativeNotificationSettings(ANDROID_CHANNEL_IDS[prefKey])}
                        >
                            <span>Cihaz ayarlarında kapalı · Aç</span>
                            <ExternalLink size={12} />
                        </button>
                    )}
                </div>
                <label className="switch">
                    <input
                        type="checkbox"
                        checked={notifications[prefKey] !== false}
                        onChange={() => handleToggle(prefKey)}
                    />
                    <span className="slider"></span>
                </label>
            </div>
        );
    };

    const renderNotificationsMenu = () => {
        const isNative = Capacitor.isNativePlatform();
        const osMasterDisabled = isNative && nativeNotifStatus && nativeNotifStatus.notificationsEnabled === false;

        return (
            <div className="submenu-content animation-slide-in">
                {isNative && (
                    <div className="settings-group-container" style={{ marginBottom: '20px' }}>
                        <div className={`notif-device-banner ${osMasterDisabled ? 'is-blocked' : ''}`}>
                            <div className="notif-device-banner-main">
                                <div className="notif-device-banner-icon">
                                    <Bell size={18} />
                                </div>
                                <div className="notif-device-banner-text">
                                    <span className="notif-device-banner-title">
                                        {osMasterDisabled ? 'Cihaz Bildirimleri Kapalı' : 'Cihaz Bildirim Kategorileri'}
                                    </span>
                                    <span className="notif-device-banner-desc">
                                        {osMasterDisabled
                                            ? 'Oxypace bildirimleri Android cihaz ayarlarından kapatılmış. Bildirim almak için açın.'
                                            : 'Her bildirim türünün ses, titreşim ve kilit ekranı tercihini doğrudan Android uygulama ayarlarından da yönetebilirsiniz.'}
                                    </span>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="notif-device-settings-btn"
                                onClick={() => openNativeNotificationSettings()}
                            >
                                <span>Cihaz Ayarları</span>
                                <ExternalLink size={14} />
                            </button>
                        </div>
                    </div>
                )}

                <div className="settings-group-container">
                    <h3 className="settings-group-title">Genel Kanallar</h3>
                    <div className="settings-card-stack">
                        <div className="settings-item-row settings-toggle-row">
                            <div className="settings-item-info">
                                <span className="settings-item-title">E-posta Bildirimleri</span>
                                <span className="settings-item-desc">Önemli etkileşim özetleri ve hesap bildirimleri e-posta adresinize gönderilir.</span>
                            </div>
                            <label className="switch">
                                <input
                                    type="checkbox"
                                    checked={notifications.email !== false}
                                    onChange={() => handleToggle('email')}
                                />
                                <span className="slider"></span>
                            </label>
                        </div>

                        <div className="settings-item-row settings-toggle-row">
                            <div className="settings-item-info">
                                <span className="settings-item-title">Anlık (Push) Bildirimler</span>
                                <span className="settings-item-desc">Tarayıcı veya mobil cihazınıza anlık bildirim gönderilmesini kontrol eder.</span>
                            </div>
                            <label className="switch">
                                <input
                                    type="checkbox"
                                    checked={notifications.push !== false}
                                    onChange={() => handleToggle('push')}
                                />
                                <span className="slider"></span>
                            </label>
                        </div>
                    </div>
                </div>

                <div className="settings-group-container" style={{ marginTop: '24px' }}>
                    <h3 className="settings-group-title">Mesajlar ve Görüşmeler</h3>
                    <div className="settings-card-stack">
                        {renderNotificationToggleRow(
                            'messages',
                            'Doğrudan Mesajlar',
                            'Özel sohbet mesajları ve destek yanıtları geldiğinde bildirim alın.'
                        )}
                        {renderNotificationToggleRow(
                            'voiceInvites',
                            'Canlı Oda Davetleri',
                            'Sesli veya görüntülü sohbet odalarına davet edildiğinizde haber verilsin.'
                        )}
                    </div>
                </div>

                <div className="settings-group-container" style={{ marginTop: '24px' }}>
                    <h3 className="settings-group-title">Portallar</h3>
                    <div className="settings-card-stack">
                        {renderNotificationToggleRow(
                            'portalPosts',
                            'Portal Paylaşımları',
                            'Üyesi olduğunuz portallardaki yeni gönderilerden anında haberdar olun.'
                        )}
                        {renderNotificationToggleRow(
                            'portalEvents',
                            'Portal İstekleri ve Davetleri',
                            'Portal üyelik istekleri, davetler ve portal yönetim olayları için bildirim alın.'
                        )}
                    </div>
                </div>

                <div className="settings-group-container" style={{ marginTop: '24px' }}>
                    <h3 className="settings-group-title">Sosyal ve Etkileşimler</h3>
                    <div className="settings-card-stack">
                        {renderNotificationToggleRow(
                            'friendRequests',
                            'Arkadaşlık ve Bağlantılar',
                            'Yeni arkadaşlık istekleri, kabul edilen bağlantılar ve takipçiler için bildirim alın.'
                        )}
                        {renderNotificationToggleRow(
                            'comments',
                            'Yorumlar, Yanıtlar ve Alıntılar',
                            'Gönderilerinize yorum yapıldığında, yanıtlandığında veya alıntılandığında bildirim alın.'
                        )}
                        {renderNotificationToggleRow(
                            'likes',
                            'Beğeniler',
                            'Gönderileriniz veya yorumlarınız beğenildiğinde bildirim alın.'
                        )}
                    </div>
                </div>

                <div className="settings-group-container" style={{ marginTop: '24px' }}>
                    <h3 className="settings-group-title">Hesap ve Uygulama</h3>
                    <div className="settings-card-stack">
                        {renderNotificationToggleRow(
                            'security',
                            'Hesap Güvenliği',
                            'Hesabınıza farklı bir cihaz veya konumdan giriş yapıldığında uyarı alın.'
                        )}
                        {renderNotificationToggleRow(
                            'accountUpdates',
                            'Hesap ve Rozet Bildirimleri',
                            'Doğrulama sonuçları, özel rozet atamaları ve yetki değişiklikleri.'
                        )}
                        {renderNotificationToggleRow(
                            'appUpdates',
                            'Uygulama Güncellemeleri',
                            'Yeni Oxypace sürümü veya canlı güncelleme yayınlandığında bildirim alın.'
                        )}
                    </div>
                </div>
            </div>
        );
    };

    const renderVideoMenu = () => (
        <div className="submenu-content animation-slide-in">
            {/* VİDEO OYNATMA VE İNDİRME GENEL AYARLARI */}
            <div className="settings-group-container">
                <h3 className="settings-group-title">Video Oynatma Kalitesi</h3>
                <div className="settings-card">
                    <p className="settings-section-desc" style={{ marginBottom: '12px' }}>
                        Videolar oynatılırken varsayılan olarak hangi kalitede açılacağını seçin.
                    </p>
                    <div className="segmented-options-group">
                        {[
                            { value: 'auto', label: 'Otomatik (Önerilen)' },
                            { value: 'performance', label: 'Yüksek Performans' },
                            { value: 'saver', label: 'Veri Tasarrufu' },
                            { value: 'lowest', label: 'En Düşük (144p)' }
                        ].map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`segment-btn ${(videoSettings.playbackQuality || 'auto') === opt.value ? 'active' : ''}`}
                                onClick={() => handleVideoSelectChange('playbackQuality', opt.value)}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            <div className="settings-group-container" style={{ marginTop: '24px' }}>
                <h3 className="settings-group-title">Otomatik Video Oynatma</h3>
                <div className="settings-card">
                    <p className="settings-section-desc" style={{ marginBottom: '12px' }}>
                        Post akış sayfalarında gezinirken videoların otomatik olarak başlamasını veya kapak görseli üzerindeki oynat butonuna basılarak başlatılmasını seçin.
                    </p>
                    <div className="segmented-options-group">
                        {[
                            { value: 'on', label: 'Açık (Akışta Otomatik Oynat)' },
                            { value: 'off', label: 'Kapalı (Tıklayınca Oynat)' }
                        ].map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`segment-btn ${(videoSettings.autoplay || 'on') === opt.value ? 'active' : ''}`}
                                onClick={() => handleVideoSelectChange('autoplay', opt.value)}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            <div className="settings-group-container" style={{ marginTop: '24px' }}>
                <h3 className="settings-group-title">Video İndirme Kalitesi</h3>
                <div className="settings-card">
                    <p className="settings-section-desc" style={{ marginBottom: '12px' }}>
                        Video indirmelerinde varsayılan kaliteyi seçin (Görseller ve GIF'ler orijinal kalitede inmeye devam eder).
                    </p>
                    <div className="segmented-options-group">
                        {[
                            { value: 'ask', label: 'Her Defasında Sor' },
                            { value: '1080', label: 'Orijinal (1080p)' },
                            { value: '720', label: 'Yüksek (720p)' },
                            { value: '360', label: 'Standart (360p)' }
                        ].map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`segment-btn ${(videoSettings.downloadQuality || 'ask') === opt.value ? 'active' : ''}`}
                                onClick={() => handleVideoSelectChange('downloadQuality', opt.value)}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            <div className="settings-group-container" style={{ marginTop: '24px' }}>
                <h3 className="settings-group-title">İndirilecek Video Biçimi</h3>
                <div className="settings-card">
                    <p className="settings-section-desc" style={{ marginBottom: '12px' }}>
                        Cihazınızın varsayılan galerisinde sorunsuz oynatma için <b>Evrensel MP4</b> önerilir.
                    </p>
                    <div className="segmented-options-group">
                        {[
                            { value: 'ask', label: 'Her Defasında Sor' },
                            { value: 'mp4', label: 'Evrensel MP4 (Önerilen)' },
                            { value: 'original', label: 'Orijinal Ham Biçim' }
                        ].map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`segment-btn ${(videoSettings.downloadFormat || 'ask') === opt.value ? 'active' : ''}`}
                                onClick={() => handleVideoSelectChange('downloadFormat', opt.value)}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );

    const renderPerformanceMenu = () => (
        <div className="submenu-content animation-slide-in">
            <div className="settings-group-container">
                <h3 className="settings-group-title">Grafik ve Animasyon Profili</h3>
                <div className="settings-card">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
                        <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                            Cihaz profili: <strong style={{ color: 'var(--text-primary)' }}>{isLowEndHardwareDetected ? 'Akıcı mod önerilir' : 'Standart donanım'}</strong>
                        </span>
                        <span className="lr-rec-pill">
                            {perfModeApplied ? 'Akıcı Mod Etkin' : 'Tam Efektler Etkin'}
                        </span>
                    </div>

                    <div className="segmented-options-group">
                        {[
                            { value: 'auto', label: 'Otomatik (Önerilen)' },
                            { value: 'lite', label: 'Yüksek Akıcılık' },
                            { value: 'full', label: 'Tam Efektler' }
                        ].map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`segment-btn ${perfMode === opt.value ? 'active' : ''}`}
                                onClick={() => handlePerformanceModeChange(opt.value)}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>

                    <ul style={{ margin: '14px 0 0 18px', padding: 0, fontSize: '0.83rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                        <li>Bulanıklık katmanlarını ve cam efektli video butonlarını hafifletip GPU yükünü azaltır.</li>
                        <li>Video kontrolleri ve süre çizgisi geçişlerini sıfır gecikmeli anlık tepkiye alır.</li>
                        <li>Sürekli dönen/parlayan rozet animasyonlarını durdurur.</li>
                        <li>Tekil video dekoderi ve hafif zaman çizgisiyle bellek kullanımını düşürür.</li>
                    </ul>
                </div>
            </div>
        </div>
    );

    const renderDisplayMenu = () => {
        const isDefaultScale = displayScale.fontScale === 1.0;
        const activeFontOpt = FONT_SCALE_OPTIONS.find((o) => o.value === displayScale.fontScale) || FONT_SCALE_OPTIONS[2];

        return (
            <div className="submenu-content animation-slide-in">
                {/* Live Preview */}
                <div className="settings-group-container">
                    <h3 className="settings-group-title">Canlı Önizleme</h3>
                    <div className="settings-card">
                        <div className="display-preview-row">
                            <div className="display-preview-avatar">O</div>
                            <div className="display-preview-body">
                                <div className="display-preview-header">
                                    <span className="display-preview-name">
                                        Oxypace
                                        <Badge type="blue" size={15} />
                                    </span>
                                    <span className="display-preview-time">Şimdi</span>
                                </div>
                                <p className="display-preview-text">
                                    Yazı boyutu değiştiğinde metinler, simgeler, rozetler, avatarlar ve kart düzenleri ekran genişliğini bozmadan tüm sayfalarda orantılı olarak uyarlanır.
                                </p>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Text Size Controls (Platform-native Settings style) */}
                <div className="settings-group-container" style={{ marginTop: '24px' }}>
                    <h3 className="settings-group-title">Yazı ve Arayüz Yoğunluğu</h3>
                    <div className="settings-card">
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
                            <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                                Mevcut boyut: <strong style={{ color: 'var(--text-primary)' }}>{activeFontOpt.label}</strong>
                            </span>
                            <span className="lr-rec-pill">
                                {activeFontOpt.pct}
                            </span>
                        </div>

                        <p className="settings-section-desc" style={{ marginBottom: '14px' }}>
                            Varsayılan düzen <b>%100</b> değerindedir. Seçtiğiniz ölçeğe göre tüm sayfalardaki yazılar, ikonlar, rozetler, portal avatarları ve butonlar orantılı büyür veya küçülür.
                        </p>

                        <div className="segmented-options-group display-scale-segmented" role="radiogroup" aria-label="Yazı Boyutu">
                            {FONT_SCALE_OPTIONS.map((opt) => {
                                const isActive = displayScale.fontScale === opt.value;
                                return (
                                    <button
                                        key={opt.value}
                                        type="button"
                                        role="radio"
                                        aria-checked={isActive}
                                        className={`segment-btn display-scale-seg-btn ${isActive ? 'active' : ''}`}
                                        onClick={() => handleFontScaleChange(opt.value)}
                                    >
                                        <span>{opt.label}</span>
                                        <span className="display-scale-seg-pct">{opt.pct}</span>
                                    </button>
                                );
                            })}
                        </div>

                        {!isDefaultScale && (
                            <div style={{ marginTop: '14px', display: 'flex', justifyContent: 'flex-end' }}>
                                <button
                                    type="button"
                                    className="segment-btn display-scale-inline-reset"
                                    onClick={handleResetDisplayScale}
                                >
                                    <RotateCcw size={14} />
                                    <span>Varsayılana Sıfırla (%100)</span>
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        );
    };

    const renderVersionMenu = () => (
        <div className="submenu-content">
            <div className="settings-group-container">
                <h3 className="settings-group-title">Uygulama Detayları</h3>
                <div className="settings-card">
                    <div className="version-info-list">
                        <div className="version-info-row">
                            <span className="version-info-label">Platform</span>
                            <span className="version-info-value">
                                {versionInfo.platform === 'android' ? 'Android Uygulaması' : 'Web'}
                            </span>
                        </div>
                        <div className="version-info-row">
                            <span className="version-info-label">Uygulama Sürümü</span>
                            <span className="version-info-value">v{versionInfo.appVersion}</span>
                        </div>
                        {versionInfo.platform === 'android' && versionInfo.versionCode > 0 && (
                            <div className="version-info-row">
                                <span className="version-info-label">Derleme Numarası</span>
                                <span className="version-info-value">{versionInfo.versionCode}</span>
                            </div>
                        )}
                        <div className="version-info-row">
                            <span className="version-info-label">Canlı Paket (OTA)</span>
                            <span className="version-info-value">{versionInfo.otaVersion}</span>
                        </div>
                        <div className="version-info-row">
                            <span className="version-info-label">Güncelleme Durumu</span>
                            <span className="version-info-value">
                                {versionInfo.hasApkUpdate
                                    ? `Yeni uygulama sürümü mevcut (v${versionInfo.latestAppVersion})`
                                    : versionInfo.hasOtaUpdate
                                        ? `Yeni canlı güncelleme mevcut (${versionInfo.latestOtaVersion})`
                                        : 'Uygulama güncel'}
                            </span>
                        </div>
                    </div>

                    {versionInfo.hasOtaUpdate && (
                        <div className="version-update-box">
                            <div className="version-update-meta">
                                <span className="version-update-title">
                                    İndirilebilir Güncelleme: {versionInfo.latestOtaVersion}
                                </span>
                                {versionInfo.changelog && (
                                    <p className="version-update-notes">{versionInfo.changelog}</p>
                                )}
                            </div>
                            <div className="version-download-row">
                                <button
                                    type="button"
                                    className="version-download-btn"
                                    onClick={handleDownloadOtaUpdate}
                                    disabled={otaCheckState.checking}
                                >
                                    <Download size={15} />
                                    <span>{otaCheckState.checking ? 'İndiriliyor...' : 'Güncellemeyi İndir ve Yükle'}</span>
                                </button>
                                {otaCheckState.checking && (
                                    <div className="version-progress-indicator" aria-live="polite">
                                        <svg
                                            className={`version-progress-ring ${otaCheckState.percent === 0 ? 'indeterminate' : ''}`}
                                            viewBox="0 0 36 36"
                                            width="30"
                                            height="30"
                                        >
                                            <circle
                                                className="version-progress-track"
                                                cx="18"
                                                cy="18"
                                                r="14"
                                                fill="none"
                                                strokeWidth="3"
                                            />
                                            <circle
                                                className="version-progress-fill"
                                                cx="18"
                                                cy="18"
                                                r="14"
                                                fill="none"
                                                strokeWidth="3"
                                                strokeDasharray={2 * Math.PI * 14}
                                                strokeDashoffset={
                                                    2 * Math.PI * 14 * (1 - (otaCheckState.percent > 0 ? otaCheckState.percent : 18) / 100)
                                                }
                                            />
                                        </svg>
                                        <span className="version-progress-pct">%{otaCheckState.percent}</span>
                                    </div>
                                )}
                            </div>
                            {otaCheckState.label && (
                                <span className="version-status-note">{otaCheckState.label}</span>
                            )}
                        </div>
                    )}

                    {otaReadyPrompt && (
                        <div className="version-restart-backdrop" role="dialog" aria-modal="true" aria-labelledby="ota-ready-title">
                            <div className="version-restart-modal">
                                <div className="version-restart-icon" aria-hidden="true">
                                    <RefreshCw size={20} />
                                </div>
                                <h4 id="ota-ready-title" className="version-restart-title">
                                    Güncelleme Hazır
                                </h4>
                                <p className="version-restart-desc">
                                    Oxypace <strong>{otaReadyPrompt.version}</strong> indirildi. Yeni sürümün etkinleşmesi için uygulamanın yeniden başlatılması gerekiyor.
                                </p>
                                <div className="version-restart-actions">
                                    <button
                                        type="button"
                                        className="version-restart-primary"
                                        onClick={handleRestartForOta}
                                        disabled={otaReadyPrompt.applying}
                                    >
                                        {otaReadyPrompt.applying ? 'Yeniden Başlatılıyor...' : 'Şimdi Yeniden Başlat'}
                                    </button>
                                    <button
                                        type="button"
                                        className="version-restart-secondary"
                                        onClick={handleDeferOtaRestart}
                                        disabled={otaReadyPrompt.applying}
                                    >
                                        Daha Sonra
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {versionInfo.hasApkUpdate && (
                        <div className="version-update-box">
                            <div className="version-update-meta">
                                <span className="version-update-title">
                                    Yeni Sürüm Mevcut: v{versionInfo.latestAppVersion}
                                </span>
                                {versionInfo.changelog && (
                                    <p className="version-update-notes">{versionInfo.changelog}</p>
                                )}
                            </div>
                            <a
                                href={versionInfo.downloadUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="version-download-btn"
                            >
                                <Download size={15} />
                                <span>Yeni Sürümü İndir</span>
                            </a>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );

    const renderLiveRoomsMenu = () => (
        <div className="submenu-content animation-slide-in">
            {/* Yayın Kalitesi */}
            <div className="settings-group-container">
                <h3 className="settings-group-title">Yayın Kalitesi</h3>
                <div className="settings-card">
                    <p className="settings-section-desc lr-section-desc">
                        Kamera, ses ve ekran paylaşımı veri tüketimini seçin.
                    </p>
                    <div className="lr-quality-grid">
                        <button
                            type="button"
                            className={`lr-quality-card ${liveRoomQuality === 'saver' ? 'active' : ''}`}
                            onClick={() => handleLiveRoomQualityChange('saver')}
                        >
                            <div className="lr-quality-card-head">
                                <span className="lr-quality-title">Veri Tasarrufu</span>
                                <div className="lr-quality-meta">
                                    <span className="lr-rec-pill">Önerilen</span>
                                    {liveRoomQuality === 'saver' && <Check size={15} className="lr-quality-check" />}
                                </div>
                            </div>
                            <span className="lr-quality-desc">480p video, optimize ses ve düşük veri.</span>
                        </button>

                        <button
                            type="button"
                            className={`lr-quality-card ${liveRoomQuality === 'high' ? 'active' : ''}`}
                            onClick={() => handleLiveRoomQualityChange('high')}
                        >
                            <div className="lr-quality-card-head">
                                <span className="lr-quality-title">Yüksek Kalite</span>
                                {liveRoomQuality === 'high' && <Check size={15} className="lr-quality-check" />}
                            </div>
                            <span className="lr-quality-desc">720p 30fps video ve yüksek bit hızı.</span>
                        </button>
                    </div>
                </div>
            </div>

            {/* Altyazı Görünümü */}
            <div className="settings-group-container" style={{ marginTop: '24px' }}>
                <h3 className="settings-group-title">Altyazı Görünümü</h3>
                <div className="settings-card lr-subtitle-card">
                    <div className="lr-preview-bar">
                        <div className="lr-preview-bar-left">
                            <span className="lr-preview-label">Önizleme</span>
                            {wpSavedNotice && (
                                <span className="lr-saved-pill">
                                    <Check size={11} />
                                    <span>Kaydedildi</span>
                                </span>
                            )}
                        </div>
                        <div className="lr-preview-bar-actions">
                            <button
                                type="button"
                                className={`lr-ghost-btn ${wpGuidesVisible ? 'active' : ''}`}
                                onClick={() => setWpGuidesVisible(prev => !prev)}
                                title="Kılavuz çizgilerini aç/kapat"
                            >
                                <Grid size={13} />
                                <span>Kılavuz</span>
                            </button>
                            <button
                                type="button"
                                className="lr-ghost-btn"
                                onClick={handleWpResetDefaults}
                                title="Varsayılanlara dön"
                            >
                                <RotateCcw size={13} />
                                <span>Sıfırla</span>
                            </button>
                        </div>
                    </div>

                    <div
                        className={`lr-preview-stage ${isWpDragging ? 'is-dragging' : ''}`}
                        ref={previewContainerRef}
                    >
                        <img
                            src="/system/matrix-preview.jpg"
                            alt="Altyazı Önizleme"
                            className="lr-preview-img"
                            draggable={false}
                        />

                        {wpGuidesVisible && (
                            <div className="lr-guides">
                                <div className="lr-guide-line h-top" />
                                <div className="lr-guide-line h-bottom" />
                                <div className="lr-guide-line v-left" />
                                <div className="lr-guide-line v-right" />
                                <div className="lr-safe-box" />
                            </div>
                        )}

                        <div
                            className={`lr-sub-overlay ${isWpDragging ? 'dragging' : ''}`}
                            style={{ bottom: `${wpSubBottom}%` }}
                            onMouseDown={handlePreviewSubDragStart}
                            onTouchStart={handlePreviewSubDragStart}
                            title="Altyazıyı yukarı veya aşağı sürükleyin"
                        >
                            <div className="lr-sub-box">
                                <div className="lr-drag-badge">
                                    <MoveVertical size={10} />
                                    <span>%{wpSubBottom}</span>
                                </div>
                                <div
                                    className="lr-sub-text"
                                    style={{
                                        fontSize: `calc(clamp(12px, 2.3cqw, 22px) * ${wpSubScale})`,
                                        color: wpSubColor,
                                        textShadow: getWpShadowStyle(wpSubShadow),
                                        backgroundColor: getWpBgStyle(wpSubBg),
                                        fontFamily: getWpFontFamily(wpSubFont),
                                        padding: wpSubBg !== 'none' ? '4px 10px' : '0',
                                        borderRadius: wpSubBg !== 'none' ? '6px' : '0px',
                                        backdropFilter: wpSubBg === 'blur' ? 'blur(6px)' : 'none',
                                        WebkitBackdropFilter: wpSubBg === 'blur' ? 'blur(6px)' : 'none',
                                        lineHeight: 1.35
                                    }}
                                >
                                    {wpSampleText}
                                </div>
                            </div>
                        </div>
                    </div>

                    <p className="lr-preview-hint">Altyazıyı görsel üzerinde yukarı/aşağı sürükleyebilirsiniz.</p>

                    <div className="lr-controls-grid">
                        {/* Dikey Konum */}
                        <div className="lr-control-box">
                            <div className="lr-control-head">
                                <span className="lr-control-label">Dikey Konum</span>
                                <span className="lr-val-pill">%{wpSubBottom}</span>
                            </div>
                            <input
                                type="range"
                                min="2"
                                max="85"
                                step="1"
                                value={wpSubBottom}
                                onChange={(e) => handleWpBottomChange(parseInt(e.target.value, 10))}
                                className="lr-slider"
                            />
                            <div className="lr-pill-row">
                                {[
                                    { label: 'Alt', val: 4 },
                                    { label: 'Normal', val: 12 },
                                    { label: 'Orta', val: 45 },
                                    { label: 'Üst', val: 75 }
                                ].map(p => (
                                    <button
                                        key={p.label}
                                        type="button"
                                        className={`lr-pill-btn ${Math.abs(wpSubBottom - p.val) <= 2 ? 'active' : ''}`}
                                        onClick={() => handleWpBottomChange(p.val)}
                                    >
                                        {p.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Yazı Boyutu */}
                        <div className="lr-control-box">
                            <div className="lr-control-head">
                                <span className="lr-control-label">Yazı Boyutu</span>
                                <span className="lr-val-pill">%{Math.round(wpSubScale * 100)}</span>
                            </div>
                            <input
                                type="range"
                                min="0.6"
                                max="1.8"
                                step="0.05"
                                value={wpSubScale}
                                onChange={(e) => handleWpScaleChange(parseFloat(e.target.value))}
                                className="lr-slider"
                            />
                            <div className="lr-pill-row">
                                {[
                                    { label: 'Küçük', scale: 0.8 },
                                    { label: 'Normal', scale: 1.0 },
                                    { label: 'Büyük', scale: 1.25 },
                                    { label: 'Çok Büyük', scale: 1.5 }
                                ].map(p => (
                                    <button
                                        key={p.label}
                                        type="button"
                                        className={`lr-pill-btn ${Math.abs(wpSubScale - p.scale) < 0.05 ? 'active' : ''}`}
                                        onClick={() => handleWpScaleChange(p.scale)}
                                    >
                                        {p.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Metin Rengi */}
                        <div className="lr-control-box">
                            <div className="lr-control-head">
                                <span className="lr-control-label">Metin Rengi</span>
                                <span className="lr-val-pill">{wpSubColor.toUpperCase()}</span>
                            </div>
                            <div className="lr-color-row">
                                {[
                                    { name: 'Saf Beyaz', color: '#ffffff' },
                                    { name: 'Yumuşak Sarı', color: '#f3e08b' },
                                    { name: 'Sıcak Krem', color: '#efe5d1' },
                                    { name: 'Açık Gri', color: '#d4d4d8' },
                                    { name: 'Gümüş', color: '#9ca3af' }
                                ].map(c => (
                                    <button
                                        key={c.color}
                                        type="button"
                                        className={`lr-color-swatch ${wpSubColor.toLowerCase() === c.color.toLowerCase() ? 'active' : ''}`}
                                        style={{ backgroundColor: c.color }}
                                        onClick={() => {
                                            setWpSubColor(c.color);
                                            triggerWpSync('watchPartySubColor', c.color);
                                        }}
                                        title={c.name}
                                        aria-label={c.name}
                                    />
                                ))}
                                <label className="lr-color-custom" title="Özel renk seç">
                                    <span>Özel</span>
                                    <input
                                        type="color"
                                        value={wpSubColor.startsWith('#') ? wpSubColor : '#ffffff'}
                                        onChange={(e) => {
                                            setWpSubColor(e.target.value);
                                            triggerWpSync('watchPartySubColor', e.target.value);
                                        }}
                                        aria-label="Özel renk seç"
                                    />
                                </label>
                            </div>
                        </div>

                        {/* Gölge */}
                        <div className="lr-control-box">
                            <div className="lr-control-head">
                                <span className="lr-control-label">Gölge</span>
                            </div>
                            <div className="lr-pill-grid">
                                {[
                                    { id: 'deep', label: 'Derin' },
                                    { id: 'strong', label: 'Kontur' },
                                    { id: 'glow', label: 'Yumuşak' },
                                    { id: 'clean', label: 'Minimal' }
                                ].map(opt => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        className={`lr-pill-btn ${wpSubShadow === opt.id ? 'active' : ''}`}
                                        onClick={() => {
                                            setWpSubShadow(opt.id);
                                            triggerWpSync('watchPartySubShadow', opt.id);
                                        }}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Arka Plan */}
                        <div className="lr-control-box">
                            <div className="lr-control-head">
                                <span className="lr-control-label">Arka Plan</span>
                            </div>
                            <div className="lr-pill-grid">
                                {[
                                    { id: 'none', label: 'Şeffaf' },
                                    { id: 'semi', label: 'Yarı Saydam' },
                                    { id: 'blur', label: 'Buzlu Cam' },
                                    { id: 'box', label: 'Opak' }
                                ].map(opt => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        className={`lr-pill-btn ${wpSubBg === opt.id ? 'active' : ''}`}
                                        onClick={() => {
                                            setWpSubBg(opt.id);
                                            triggerWpSync('watchPartySubBg', opt.id);
                                        }}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Yazı Tipi & Metin */}
                        <div className="lr-control-box">
                            <div className="lr-control-head">
                                <span className="lr-control-label">Yazı Tipi</span>
                            </div>
                            <div className="lr-pill-row">
                                {[
                                    { id: 'sans', label: 'Sans' },
                                    { id: 'matrix', label: 'Mono' },
                                    { id: 'serif', label: 'Serif' }
                                ].map(f => (
                                    <button
                                        key={f.id}
                                        type="button"
                                        className={`lr-pill-btn ${wpSubFont === f.id ? 'active' : ''}`}
                                        onClick={() => {
                                            setWpSubFont(f.id);
                                            triggerWpSync('watchPartySubFont', f.id);
                                        }}
                                    >
                                        {f.label}
                                    </button>
                                ))}
                            </div>
                            <input
                                type="text"
                                value={wpSampleText}
                                onChange={(e) => setWpSampleText(e.target.value)}
                                className="settings-text-input lr-sample-input"
                                placeholder="Önizleme metni..."
                            />
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );

    const renderDangerMenu = () => (
        <div className="submenu-content">
            <div className="settings-section danger-section">
                <button className="logout-btn" onClick={handleLogout}>
                    Çıkış Yap
                </button>
                <button className="delete-btn" onClick={() => setShowDeleteModal(true)}>
                    Hesabı Sil
                </button>
            </div>
        </div>
    );

    return (
        <div className="app-wrapper full-height settings-page-wrapper glass-redesign" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <Navbar />

            <div className="discord-split-view" style={{ flex: 1, minHeight: 0 }}>
                {renderSidebar()}
                {renderContent()}

                {/* Modals */}
                {showPasswordModal && (
                    <div className="modal-overlay" onClick={() => setShowPasswordModal(false)}>
                        <div className="modal-content" onClick={(e) => e.stopPropagation()}>
                            <h2>Şifre Değiştir</h2>
                            <form onSubmit={handlePasswordChange}>
                                <input
                                    type="password"
                                    placeholder="Mevcut Şifre"
                                    value={passwordForm.currentPassword}
                                    onChange={(e) =>
                                        setPasswordForm({
                                            ...passwordForm,
                                            currentPassword: e.target.value,
                                        })
                                    }
                                    required
                                    className="modal-input"
                                />
                                <input
                                    type="password"
                                    placeholder="Yeni Şifre"
                                    value={passwordForm.newPassword}
                                    onChange={(e) =>
                                        setPasswordForm({
                                            ...passwordForm,
                                            newPassword: e.target.value,
                                        })
                                    }
                                    required
                                    className="modal-input"
                                    minLength={6}
                                />
                                <input
                                    type="password"
                                    placeholder="Yeni Şifre (Tekrar)"
                                    value={passwordForm.confirmPassword}
                                    onChange={(e) =>
                                        setPasswordForm({
                                            ...passwordForm,
                                            confirmPassword: e.target.value,
                                        })
                                    }
                                    required
                                    className="modal-input"
                                />
                                {passwordError && <p className="error-msg">{passwordError}</p>}
                                {passwordSuccess && (
                                    <p className="success-msg">{passwordSuccess}</p>
                                )}
                                <div className="modal-actions">
                                    <button
                                        type="button"
                                        onClick={() => setShowPasswordModal(false)}
                                        className="cancel-btn"
                                    >
                                        İptal
                                    </button>
                                    <button type="submit" className="confirm-btn">
                                        Güncelle
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                )}

                {/* Delete Confirm Modal */}
                {showDeleteModal && (
                    <div className="modal-overlay" onClick={() => setShowDeleteModal(false)}>
                        <div
                            className="modal-content danger"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <h2>Hesabı Sil?</h2>
                            <p>
                                Bu işlem geri alınamaz. Tüm verileriniz kalıcı olarak
                                silinecektir.
                            </p>
                            <div className="modal-actions">
                                <button
                                    onClick={() => setShowDeleteModal(false)}
                                    className="cancel-btn"
                                >
                                    İptal
                                </button>
                                <button
                                    onClick={handleDeleteAccount}
                                    className="delete-confirm-btn"
                                >
                                    Evet, Sil
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default Settings;
