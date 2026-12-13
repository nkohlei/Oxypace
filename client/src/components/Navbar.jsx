import { useState, useRef, useEffect, memo } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import axios from 'axios';
import { getImageUrl } from '../utils/imageUtils';
import { Moon, Sun, User, Shield, Bookmark, MessageSquare, Bell, Settings, LogOut, Plus, Forward, ChevronDown, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useSocket } from '../context/SocketContext';
import { useUI } from '../context/UIContext';
import { useActiveVoiceRoom } from '../context/VoiceContext';
import { ConnectionState } from '../utils/voiceConnectionState';
import './Navbar.css';
import UserAvatar from './UserAvatar';
import FadeTruncateText from './FadeTruncateText';
import GhostModeBar from './GhostModeBar';
import AddAccountModal from './AddAccountModal';
import { useGlobalStore } from '../store/useGlobalStore';
import { useUploadStore } from '../store/useUploadStore';

let cachedNavbarCountsUserId = null;
let cachedNavbarCountsFetchedAt = 0;
let cachedAdminPendingCount = 0;

const Navbar = ({ centerContent = null, hideThemeToggle = false, mapMode = false }) => {
    const location = useLocation();
    const { user, token, logout, savedAccounts, switchAccount, removeSavedAccount } = useAuth();
    const [showAccountSwitcher, setShowAccountSwitcher] = useState(false);
    const [showAddAccountModal, setShowAddAccountModal] = useState(false);
    const isGhostMode = typeof window !== 'undefined' && !!localStorage.getItem('admin_backup_token');
    const { isDark, toggleTheme } = useTheme();
    const { socket } = useSocket();
    const { toggleSidebar, isMobileView, setMobileChannelOpen } = useUI() || {};
    const { activeRoom, connectionState } = useActiveVoiceRoom();
    const isVoiceConnected = connectionState === ConnectionState.Connected;
    const isLiveRoomActive = isVoiceConnected && !!activeRoom;
    const roomDisplayName = activeRoom?.channelName || activeRoom?.roomName || 'Canlı Oda';
    const liveTrackRef = useRef(null);
    const liveTextSpanRef = useRef(null);
    const [isLiveTextOverflowing, setIsLiveTextOverflowing] = useState(false);

    useEffect(() => {
        if (!isLiveRoomActive) {
            setIsLiveTextOverflowing(false);
            return;
        }
        const checkOverflow = () => {
            if (liveTrackRef.current && liveTextSpanRef.current) {
                const trackWidth = liveTrackRef.current.clientWidth;
                const textWidth = liveTextSpanRef.current.offsetWidth || liveTextSpanRef.current.scrollWidth;
                setIsLiveTextOverflowing(textWidth > trackWidth + 1);
            }
        };
        checkOverflow();
        const timer1 = setTimeout(checkOverflow, 120);
        const timer2 = setTimeout(checkOverflow, 400);
        window.addEventListener('resize', checkOverflow);
        return () => {
            clearTimeout(timer1);
            clearTimeout(timer2);
            window.removeEventListener('resize', checkOverflow);
        };
    }, [isLiveRoomActive, roomDisplayName]);

    const handleGoToActiveRoom = (e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        if (!activeRoom) return;
        if (setMobileChannelOpen) {
            setMobileChannelOpen(true);
        }

        window.dispatchEvent(new CustomEvent('oxypace:switch_channel', {
            detail: {
                portalId: activeRoom.portalId,
                channelId: activeRoom.channelId
            }
        }));

        navigate(`/portal/${activeRoom.portalId}?channel=${activeRoom.channelId}&joinVoice=true`);
    };

    const activeUploads = useUploadStore((state) => state.activeUploads);
    const activeUploadList = Object.values(activeUploads);
    const uploadingItem = activeUploadList.find((u) => u.status === 'uploading');
    const navigate = useNavigate();

    // Check guest status and home page for render check at the end
    const isGuest = !token;
    const isHomePage = location.pathname === '/';

    const [showMenu, setShowMenu] = useState(false);
    const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
    const [accountToRemove, setAccountToRemove] = useState(null);
    const [ehPressed, setEhPressed] = useState(false);
    const ehPressTimerRef = useRef(null);

    useEffect(() => {
        return () => {
            if (ehPressTimerRef.current) clearTimeout(ehPressTimerRef.current);
        };
    }, []);

    useEffect(() => {
        if (!accountToRemove && !showLogoutConfirm) return undefined;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                setAccountToRemove(null);
                setShowLogoutConfirm(false);
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [accountToRemove, showLogoutConfirm]);
    const unreadCount = useGlobalStore((state) => state.unreadNotificationsCount);
    const setUnreadCount = useGlobalStore((state) => state.setUnreadNotificationsCount);
    const [adminPendingCount, setAdminPendingCount] = useState(cachedAdminPendingCount);
    const [hidden, setHidden] = useState(false);
    const menuRef = useRef(null);
    const lastScrollY = useRef(0);

    const isActive = (path) => {
        if (path === '/profile') {
            return location.pathname === '/profile' || location.pathname.startsWith('/profile/');
        }
        return location.pathname === path;
    };

    // Smart Navbar scroll behavior (hide on scroll down, show on scroll up) - ONLY ON GUEST HOME PAGE
    useEffect(() => {
        // If not on '/' OR if user is logged in (meaning '/' represents the Inbox), disable smart scroll
        if (location.pathname !== '/' || user) {
            setHidden(false);
            return;
        }

        const handleScroll = (e) => {
            const target = e.target;
            let currentScrollY = 0;
            
            if (target === document || target === window) {
                currentScrollY = window.scrollY;
            } else if (target.scrollTop !== undefined) {
                currentScrollY = target.scrollTop;
            }
            
            if (currentScrollY > lastScrollY.current && currentScrollY > 120) {
                setHidden(true); // Hide when scrolling down
            } else if (currentScrollY < lastScrollY.current) {
                setHidden(false); // Show when scrolling up
            }
            lastScrollY.current = currentScrollY <= 0 ? 0 : currentScrollY;
        };

        window.addEventListener('scroll', handleScroll, { passive: true, capture: true });
        return () => window.removeEventListener('scroll', handleScroll, { capture: true });
    }, [location.pathname, user]);

    // Fetch initial unread count with 60s cross-route throttle (live updates arrive via Socket.IO)
    useEffect(() => {
        if (user?._id) {
            const uidStr = String(user._id);
            const now = Date.now();
            if (cachedNavbarCountsUserId === uidStr && now - cachedNavbarCountsFetchedAt < 60000) {
                return;
            }
            cachedNavbarCountsUserId = uidStr;
            cachedNavbarCountsFetchedAt = now;

            const fetchUnreadCount = async () => {
                try {
                    const response = await axios.get('/api/notifications?limit=1');
                    setUnreadCount(response.data.unreadCount || 0);
                } catch (error) {
                    console.error('Fetch unread count error:', error);
                }
            };
            fetchUnreadCount();

            if (user.isAdmin || user.isTouristAdmin) {
                const fetchAdminCount = async () => {
                    try {
                        const response = await axios.get('/api/admin/pending-count');
                        const nextCount = response.data.count || 0;
                        cachedAdminPendingCount = nextCount;
                        setAdminPendingCount(nextCount);
                    } catch (error) {
                        console.error('Fetch admin pending count error:', error);
                    }
                };
                fetchAdminCount();
            }
        }
    }, [user?._id, user?.isAdmin, user?.isTouristAdmin, setUnreadCount]);

    // Listen for real-time notifications
    useEffect(() => {
        if (!socket) return;

        const handleNewNotification = (notification) => {
            // Don't count own actions or messages/portal_posts which have their own badge systems
            const senderId = notification?.sender?._id || notification?.sender;
            if (
                senderId !== user?._id &&
                notification?.type !== 'message' &&
                notification?.type !== 'portal_post'
            ) {
                setUnreadCount((prev) => prev + 1);
            }
        };

        socket.on('newNotification', handleNewNotification);

        return () => {
            socket.off('newNotification', handleNewNotification);
        };
    }, [socket, user]);

    // Reset count when visiting notifications page
    useEffect(() => {
        if (location.pathname === '/notifications') {
            // eslint-disable-next-line react-hooks/exhaustive-deps
            setUnreadCount(0);
            // Optionally call backend to mark all as read here or keep it manual in Notifications page
        }
    }, [location.pathname]);

    // Close menu when clicking outside
    useEffect(() => {
        const handleClickOutside = (event) => {
            // Ignore clicks within the onboarding tour components to avoid state conflicts
            if (event.target.closest('.tour-card') || event.target.closest('.tour-overlay-container')) {
                return;
            }
            if (menuRef.current && !menuRef.current.contains(event.target)) {
                setShowMenu(false);
                setShowAccountSwitcher(false);
            }
        };

        if (showMenu) {
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [showMenu]);

    const handleRequestLogout = () => {
        setShowMenu(false);
        setShowLogoutConfirm(true);
    };

    const handleLogout = () => {
        setShowLogoutConfirm(false);
        if (socket) {
            try {
                socket.emit('logout');
                socket.disconnect();
            } catch (e) {}
        }
        logout();
        window.location.href = '/';
    };

    const isNativeOrMobileLogo = Capacitor.isNativePlatform() || (typeof window !== 'undefined' && window.innerWidth <= 768);

    const handleLogoClick = (e) => {
        const isMobile = Capacitor.isNativePlatform() || (typeof window !== 'undefined' && window.innerWidth <= 768);
        if (isMobile) {
            e.preventDefault();
            e.stopPropagation();
        }
    };

    // Hide Navbar on non-home pages ONLY for guests (not logged-in users)
    // Placed after all hooks to guarantee identical hook count across all renders
    if (isGuest && !isHomePage) {
        return null;
    }

    const otherAccounts = (savedAccounts || []).filter(acc => acc.userId !== user?._id);
    const previewSavedAccounts = otherAccounts.slice(0, 3);
    const savedCountClass = previewSavedAccounts.length > 0 ? `has-saved-${previewSavedAccounts.length}` : 'has-saved-0';

    return (
        <>
            {/* Upload Progress Bar (Floating below navbar) */}
            {uploadingItem && (
                <div className="navbar-upload-progress">
                    <div 
                        className="navbar-upload-fill" 
                        style={{ width: `${uploadingItem.progress}%` }} 
                    />
                </div>
            )}
            {/* Top Header */}
            <header className={`navbar${mapMode ? ' navbar-map-mode' : ''}${hidden ? ' navbar-hidden' : ''}`}>
                <div className="nav-container">
                    <div className="nav-left">
                        {isNativeOrMobileLogo ? (
                            <div className="brand-logo brand-logo--static" aria-label="Oxypace">
                                <img src="/logo-emblem-hd.png" alt="Oxypace Logo" className="logo-image" width="46" height="35" decoding="async" />
                                <span className="brand-logo-divider" aria-hidden="true" />
                                <img src="/oxypace-wordmark-hd.png" alt="oxypace" className="logo-text" width="104" height="24" decoding="async" />
                            </div>
                        ) : (
                            <Link to="/" className="brand-logo" onClick={handleLogoClick} aria-label="Oxypace Anasayfa">
                                <img src="/logo-emblem-hd.png" alt="Oxypace Logo" className="logo-image" width="46" height="35" decoding="async" />
                                <span className="brand-logo-divider" aria-hidden="true" />
                                <img src="/oxypace-wordmark-hd.png" alt="oxypace" className="logo-text" width="104" height="24" decoding="async" />
                            </Link>
                        )}

                        {isLiveRoomActive && (
                            <button
                                type="button"
                                className="nav-live-room-pill"
                                onClick={handleGoToActiveRoom}
                                title={`${roomDisplayName} - Canlı Odaya Git`}
                                aria-label={`${roomDisplayName} - Canlı Odaya Git`}
                            >
                                <div className={`nav-live-pill-track ${isLiveTextOverflowing ? 'is-overflowing' : ''}`} ref={liveTrackRef}>
                                    <div className={`nav-live-pill-scroll-wrapper ${isLiveTextOverflowing ? 'is-marquee' : ''}`}>
                                        <span className="nav-live-pill-text" ref={liveTextSpanRef}>{roomDisplayName}</span>
                                        {isLiveTextOverflowing && (
                                            <>
                                                <span className="nav-live-pill-spacer" aria-hidden="true" />
                                                <span className="nav-live-pill-text clone" aria-hidden="true">
                                                    {roomDisplayName}
                                                </span>
                                                <span className="nav-live-pill-spacer" aria-hidden="true" />
                                            </>
                                        )}
                                    </div>
                                </div>
                                <span className="nav-live-pill-icon-box">
                                    <Forward size={13} strokeWidth={2.4} className="nav-live-pill-forward-icon" />
                                </span>
                            </button>
                        )}
                    </div>

                    {/* Center slot — used by Ghost Mode (highest priority) OR map page portal search */}
                    {(isGhostMode || centerContent) && (
                        <div className="nav-center">
                            {isGhostMode ? <GhostModeBar user={user} /> : centerContent}
                        </div>
                    )}

                    <div className="nav-right">
                        {/* EVENT HORIZON Blog Button (Visible when logged in and in platform) */}
                        {user && !location.pathname.startsWith('/blog') && (
                            <button
                                type="button"
                                className={`event-horizon-nav-btn${ehPressed ? ' is-pressed' : ''}`}
                                title="EVENT HORIZON"
                                aria-label="EVENT HORIZON"
                                onPointerDown={() => {
                                    setEhPressed(true);
                                    if (ehPressTimerRef.current) clearTimeout(ehPressTimerRef.current);
                                }}
                                onPointerUp={() => {
                                    ehPressTimerRef.current = setTimeout(() => setEhPressed(false), 260);
                                }}
                                onPointerLeave={() => {
                                    ehPressTimerRef.current = setTimeout(() => setEhPressed(false), 180);
                                }}
                                onPointerCancel={() => setEhPressed(false)}
                                onClick={async () => {
                                    setEhPressed(true);
                                    if (ehPressTimerRef.current) clearTimeout(ehPressTimerRef.current);
                                    ehPressTimerRef.current = setTimeout(() => setEhPressed(false), 320);
                                    if (Capacitor.isNativePlatform()) {
                                        try {
                                            await Browser.open({
                                                url: 'https://oxypace.com.tr/blog',
                                                toolbarColor: '#060913',
                                                presentationStyle: 'fullscreen'
                                            });
                                        } catch (err) {
                                            console.error('Failed to open EVENT HORIZON in browser:', err);
                                            window.open('https://oxypace.com.tr/blog', '_system');
                                        }
                                    } else {
                                        window.location.href = '/blog';
                                    }
                                }}
                            >
                                <img
                                    src="/event-horizon-logo-hd.png?v=2"
                                    alt="EVENT HORIZON"
                                    className="event-horizon-logo-img"
                                    width="74"
                                    height="29"
                                    decoding="async"
                                />
                            </button>
                        )}

                        {!user && !token && !hideThemeToggle && (
                            <button
                                type="button"
                                className="nav-theme-toggle-btn"
                                onClick={toggleTheme}
                                title={isDark ? "Aydınlık Tema" : "Karanlık Tema"}
                                aria-label={isDark ? "Aydınlık Tema" : "Karanlık Tema"}
                            >
                                {isDark ? <Sun size={20} /> : <Moon size={20} />}
                            </button>
                        )}

                        {/* Oxypace Portal Button (Visible on /blog page when user is logged in) */}
                        {user && location.pathname === '/blog' && (
                            <button
                                className="oxypace-portal-nav-btn"
                                onClick={() => {
                                    if (user.joinedPortals && user.joinedPortals.length > 0) {
                                        const firstPortalId = typeof user.joinedPortals[0] === 'string' ? user.joinedPortals[0] : user.joinedPortals[0]._id;
                                        navigate(`/portal/${firstPortalId}`);
                                    } else {
                                        navigate('/messages');
                                    }
                                }}
                                title="Oxypace Platformuna Dön"
                            >
                                <span>Oxypace Portal</span>
                                <span className="arrow">→</span>
                            </button>
                        )}

                        {/* Unified Profile Button (Toggles Dropdown) */}
                        <div className="header-menu-wrapper" ref={menuRef}>
                            {user ? (
                                <button
                                    id="tour-step-profile"
                                    className={`header-icon profile-unified-btn ${showMenu ? 'active' : ''} ${unreadCount > 0 ? 'has-unread' : ''} ${adminPendingCount > 0 ? 'has-admin-unread' : ''}`}
                                    onClick={() => {
                                        setShowMenu(prev => !prev);
                                        setShowAccountSwitcher(false);
                                    }}
                                    title="Profilim ve Menü"
                                    aria-label="Profilim ve Menü"
                                    aria-expanded={showMenu}
                                    aria-haspopup="true"
                                >
                                    <div className="nav-icon-wrapper" style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <UserAvatar
                                            src={user?.profile?.avatar}
                                            alt="Profile"
                                            className="nav-profile-img"
                                            size={28}
                                            loading="eager"
                                        />
                                        {unreadCount > 0 && (
                                            <span className="nav-badge count-badge">
                                                {unreadCount > 9 ? '9+' : unreadCount}
                                            </span>
                                        )}
                                    </div>
                                </button>
                            ) : token ? (
                                // While we have a token but no user yet, show a subtle loading state instead of Guest buttons
                                <div className="nav-right-loading" style={{ width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <div className="nav-spinner-small" />
                                </div>
                            ) : (
                                <div className="guest-nav-actions">
                                    <Link
                                        to="/login"
                                        className="guest-login-btn"
                                    >
                                        Giriş Yap
                                    </Link>
                                    <Link
                                        to="/register"
                                        className="guest-register-btn"
                                    >
                                        Kaydol
                                    </Link>
                                </div>
                            )}
                            {showMenu && (
                                <div className={`header-dropdown glass-panel ${savedCountClass}`}>
                                    {/* Dropdown Header Row - Link to Profile & Account Switcher Toggle */}
                                    <div className="dropdown-header-row">
                                        <Link 
                                            to="/profile" 
                                            className="dropdown-user-info"
                                            onClick={() => {
                                                setShowMenu(false);
                                                setShowAccountSwitcher(false);
                                            }}
                                        >
                                             <UserAvatar
                                                 src={user?.profile?.avatar}
                                                 alt="Avatar"
                                                 className="dropdown-avatar"
                                                 size={32}
                                             />
                                             <div className="dropdown-user-details">
                                                 <FadeTruncateText className="dropdown-username">{user?.username}</FadeTruncateText>
                                                 <span className="dropdown-user-status">giriş yapıldı</span>
                                             </div>
                                         </Link>

                                        <button
                                            type="button"
                                            className={`dropdown-switch-toggle-btn ${previewSavedAccounts.length > 0 ? 'has-avatars' : ''} ${showAccountSwitcher ? 'active' : ''}`}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setShowAccountSwitcher(prev => !prev);
                                            }}
                                            title={showAccountSwitcher ? "Hesap Menüsünü Kapat" : "Hesap Değiştir"}
                                            aria-label="Hesap Değiştir"
                                            aria-expanded={showAccountSwitcher}
                                        >
                                            {previewSavedAccounts.length > 0 ? (
                                                <span className="dropdown-saved-avatar-stack">
                                                    {previewSavedAccounts.map((acc, idx) => (
                                                        <span
                                                            key={acc.userId}
                                                            className="dropdown-saved-mini-ring"
                                                            style={{ zIndex: previewSavedAccounts.length - idx }}
                                                        >
                                                            <UserAvatar
                                                                src={acc.profile?.avatar}
                                                                alt={acc.username}
                                                                size={20}
                                                                className="dropdown-saved-mini-avatar"
                                                            />
                                                        </span>
                                                    ))}
                                                </span>
                                            ) : (
                                                <ChevronDown size={15} className={`switch-arrow-icon ${showAccountSwitcher ? 'rotated' : ''}`} />
                                            )}
                                        </button>
                                    </div>

                                    {/* Expandable Multi-Account Switcher Section */}
                                    {showAccountSwitcher && (
                                        <div className="dropdown-account-switcher-drawer">
                                            <div className="account-switcher-header">
                                                <span className="account-switcher-title">Kayıtlı Hesaplar</span>
                                            </div>

                                            {otherAccounts.length > 0 ? (
                                                <div className="saved-accounts-list">
                                                    {otherAccounts.map((acc) => (
                                                        <div 
                                                            key={acc.userId}
                                                            className="saved-account-row"
                                                            onClick={() => {
                                                                setShowMenu(false);
                                                                setShowAccountSwitcher(false);
                                                                switchAccount(acc.userId);
                                                            }}
                                                            title={`@${acc.username} hesabına geçiş yap`}
                                                            role="button"
                                                            tabIndex={0}
                                                        >
                                                            <UserAvatar
                                                                src={acc.profile?.avatar}
                                                                alt={acc.username}
                                                                size={30}
                                                                className="saved-account-avatar"
                                                            />
                                                            <div className="saved-account-details">
                                                                <FadeTruncateText className="saved-account-name">{acc.username}</FadeTruncateText>
                                                                <span className="saved-account-action">Geçiş Yap</span>
                                                            </div>
                                                            <button
                                                                type="button"
                                                                className="saved-account-remove-btn"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setAccountToRemove(acc);
                                                                }}
                                                                title="Bu hesabı listeden kaldır"
                                                                aria-label="Hesabı kaldır"
                                                            >
                                                                <X size={13} />
                                                            </button>
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : (
                                                <div className="no-saved-accounts-message">
                                                    Başka kayıtlı hesap bulunmuyor
                                                </div>
                                            )}

                                            <button
                                                type="button"
                                                className="dropdown-add-account-btn"
                                                onClick={() => {
                                                    setShowMenu(false);
                                                    setShowAccountSwitcher(false);
                                                    setShowAddAccountModal(true);
                                                }}
                                            >
                                                <Plus size={14} />
                                                <span>Hesap Ekle</span>
                                            </button>
                                        </div>
                                    )}

                                    {(user?.isAdmin || user?.isTouristAdmin || user?.username === 'oxypace') && (
                                        <Link
                                            to="/admin"
                                            className="dropdown-item admin-link"
                                            onClick={() => setShowMenu(false)}
                                        >
                                            <Shield size={20} strokeWidth={1.5} />
                                            Yönetici Paneli
                                        </Link>
                                    )}
                                    <Link
                                        to="/feedback"
                                        className="dropdown-item"
                                        onClick={() => setShowMenu(false)}
                                    >
                                        <MessageSquare size={20} strokeWidth={1.5} />
                                        Destek
                                    </Link>

                                    <Link
                                        to="/notifications"
                                        className="dropdown-item"
                                        onClick={() => setShowMenu(false)}
                                    >
                                        <Bell size={20} strokeWidth={1.5} />
                                        <span>Bildirimler</span>
                                        {unreadCount > 0 && <span className="badge-pill">{unreadCount > 9 ? '9+' : unreadCount}</span>}
                                    </Link>

                                    <Link
                                        to="/settings"
                                        className="dropdown-item"
                                        onClick={() => setShowMenu(false)}
                                    >
                                        <Settings size={20} strokeWidth={1.5} />
                                        Ayarlar
                                    </Link>
                                    <div className="dropdown-divider" />
                                    <div className="dropdown-footer-row">
                                        <button
                                            type="button"
                                            className="dropdown-item logout dropdown-logout-compact"
                                            onClick={handleRequestLogout}
                                        >
                                            <LogOut size={17} strokeWidth={1.6} />
                                            <span>Çıkış</span>
                                        </button>

                                        {!hideThemeToggle && (
                                            <button
                                                type="button"
                                                role="switch"
                                                aria-checked={isDark}
                                                className={`dropdown-theme-switch ${isDark ? 'is-dark' : 'is-light'}`}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    toggleTheme();
                                                }}
                                                title={isDark ? 'Aydınlık Tema' : 'Karanlık Tema'}
                                                aria-label={isDark ? 'Aydınlık Temaya Geç' : 'Karanlık Temaya Geç'}
                                            >
                                                {/* Dark mode icon on left side (crescent moon + 4 four-point stars) */}
                                                <svg className="dts-icon dts-icon-moon" viewBox="0 0 28 24" fill="none" aria-hidden="true">
                                                    <path
                                                        d="M15.8 5.2C14.7 4.9 13.5 4.9 12.3 5.2C8.9 6.1 6.8 9.6 7.7 13.1C8.6 16.5 12.1 18.6 15.6 17.7C16.2 17.5 16.8 17.2 17.3 16.8C14.5 16.5 12.3 14.1 12.3 11.2C12.3 8.5 13.8 6.3 15.8 5.2Z"
                                                        fill="currentColor"
                                                    />
                                                    <path d="M19.8 8.2L20.5 10.2L22.5 10.9L20.5 11.6L19.8 13.6L19.1 11.6L17.1 10.9L19.1 10.2L19.8 8.2Z" fill="currentColor" />
                                                    <path d="M10.8 1.5L11.2 2.7L12.4 3.1L11.2 3.5L10.8 4.7L10.4 3.5L9.2 3.1L10.4 2.7L10.8 1.5Z" fill="currentColor" />
                                                    <path d="M4.2 10.2L4.6 11.2L5.6 11.6L4.6 12L4.2 13L3.8 12L2.8 11.6L3.8 11.2L4.2 10.2Z" fill="currentColor" />
                                                    <path d="M11.2 19.3L11.6 20.5L12.8 20.9L11.6 21.3L11.2 22.5L10.8 21.3L9.6 20.9L10.8 20.5L11.2 19.3Z" fill="currentColor" />
                                                    <path d="M23.2 14.8L23.5 15.7L24.4 16L23.5 16.3L23.2 17.2L22.9 16.3L22 16L22.9 15.7L23.2 14.8Z" fill="currentColor" />
                                                </svg>

                                                {/* Light mode icon on right side (clean geometric sun ring with triangular rays) */}
                                                <svg className="dts-icon dts-icon-sun" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                                    <circle cx="12" cy="12" r="4.6" stroke="currentColor" strokeWidth="1.9" />
                                                    <path
                                                        d="M12 2.4L13.3 5.2H10.7L12 2.4ZM12 21.6L10.7 18.8H13.3L12 21.6ZM2.4 12L5.2 10.7V13.3L2.4 12ZM21.6 12L18.8 13.3V10.7L21.6 12ZM5.2 5.2L8.1 6.3L6.3 8.1L5.2 5.2ZM18.8 18.8L15.9 17.7L17.7 15.9L18.8 18.8ZM18.8 5.2L17.7 8.1L15.9 6.3L18.8 5.2ZM5.2 18.8L6.3 15.9L8.1 17.7L5.2 18.8Z"
                                                        fill="currentColor"
                                                    />
                                                </svg>

                                                <span className="dts-thumb" aria-hidden="true" />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </header>
            <Link to="/create" className="mobile-fab-create">
                <div className="fab-icon">
                    <Plus size={24} strokeWidth={2} />
                </div>
            </Link>

            <AddAccountModal
                isOpen={showAddAccountModal}
                onClose={() => setShowAddAccountModal(false)}
            />

            {accountToRemove && createPortal(
                <div
                    className="navbar-logout-confirm-overlay"
                    onClick={() => setAccountToRemove(null)}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Kayıtlı hesabı kaldırma onayı"
                >
                    <div
                        className="navbar-logout-confirm-dialog"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="navbar-remove-account-avatar-wrap">
                            <UserAvatar
                                src={accountToRemove.profile?.avatar}
                                alt={accountToRemove.username}
                                size={48}
                                className="navbar-remove-account-avatar"
                            />
                        </div>
                        <h3 className="navbar-logout-confirm-title">Kayıtlı Hesap Kaldırılsın mı?</h3>
                        <p className="navbar-logout-confirm-desc">
                            <strong>@{accountToRemove.username}</strong> hesabı bu cihazdaki kayıtlı hesaplar listesinden kaldırılacak. Tekrar geçiş yapmak için yeniden giriş yapmanız gerekir.
                        </p>
                        <div className="navbar-logout-confirm-actions">
                            <button
                                type="button"
                                className="navbar-logout-btn-cancel"
                                onClick={() => setAccountToRemove(null)}
                            >
                                Vazgeç
                            </button>
                            <button
                                type="button"
                                className="navbar-logout-btn-confirm"
                                onClick={() => {
                                    const targetId = accountToRemove.userId;
                                    setAccountToRemove(null);
                                    removeSavedAccount(targetId);
                                }}
                            >
                                Kaldır
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {showLogoutConfirm && createPortal(
                <div
                    className="navbar-logout-confirm-overlay"
                    onClick={() => setShowLogoutConfirm(false)}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Çıkış onayı"
                >
                    <div
                        className="navbar-logout-confirm-dialog"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="navbar-logout-confirm-icon">
                            <LogOut size={20} strokeWidth={2} />
                        </div>
                        <h3 className="navbar-logout-confirm-title">Çıkış Yapılsın mı?</h3>
                        <p className="navbar-logout-confirm-desc">
                            <strong>@{user?.username}</strong> hesabından çıkış yapmak istediğinize emin misiniz?
                        </p>
                        <div className="navbar-logout-confirm-actions">
                            <button
                                type="button"
                                className="navbar-logout-btn-cancel"
                                onClick={() => setShowLogoutConfirm(false)}
                            >
                                Vazgeç
                            </button>
                            <button
                                type="button"
                                className="navbar-logout-btn-confirm"
                                onClick={handleLogout}
                            >
                                Çıkış Yap
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </>
    );
};

export default memo(Navbar);
