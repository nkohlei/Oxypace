import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import axios from 'axios';
import Navbar from '../components/Navbar';
import { useSocket } from '../context/SocketContext';
import { useAuth } from '../context/AuthContext';
import { getImageUrl } from '../utils/imageUtils';
import { downloadFile } from '../utils/downloadHelper';
import {
    Heart,
    MessageSquare,
    Reply,
    Quote,
    UserPlus,
    UserCheck,
    UserX,
    Mail,
    Compass,
    Mic,
    Megaphone,
    ShieldAlert,
    Bell,
    Users,
    Download,
    X,
} from 'lucide-react';
import './Notifications.css';
import { useGlobalStore } from '../store/useGlobalStore';

const Notifications = () => {
    const navigate = useNavigate();
    const { user: currentUser, updateUser } = useAuth();
    const [notifications, setNotifications] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [activeFilter, setActiveFilter] = useState('all');
    const [handlingRequests, setHandlingRequests] = useState({}); // { [notifId]: 'accept' | 'decline' }
    const [selectedSystemNotif, setSelectedSystemNotif] = useState(null);
    const { socket } = useSocket();
    const setUnreadNotificationsCount = useGlobalStore((state) => state.setUnreadNotificationsCount);

    const handleAccept = async (e, senderId, notifId) => {
        e.preventDefault();
        e.stopPropagation();
        if (handlingRequests[notifId]) return;
        setHandlingRequests((prev) => ({ ...prev, [notifId]: 'accept' }));
        try {
            await axios.post(`/api/users/follow/accept/${senderId}`);

            // Immediately transform this notification to "friend_connected"
            setNotifications((prev) =>
                prev.map((n) => {
                    if (n._id === notifId) {
                        return { ...n, type: 'friend_connected' };
                    }
                    return n;
                })
            );
            const updatedRequests = currentUser.followRequests.filter((id) => id !== senderId);
            updateUser({
                ...currentUser,
                followRequests: updatedRequests,
            });
        } catch (error) {
            console.error('Accept error:', error);
        } finally {
            setHandlingRequests((prev) => {
                const copy = { ...prev };
                delete copy[notifId];
                return copy;
            });
        }
    };

    const handleDecline = async (e, senderId, notifId) => {
        e.preventDefault();
        e.stopPropagation();
        if (handlingRequests[notifId]) return;
        setHandlingRequests((prev) => ({ ...prev, [notifId]: 'decline' }));
        try {
            await axios.post(`/api/users/follow/decline/${senderId}`);

            setNotifications((prev) =>
                prev.map((n) => {
                    if (n._id === notifId) {
                        return { ...n, type: 'follow_request_handled' };
                    }
                    return n;
                })
            );

            const updatedRequests = currentUser.followRequests.filter((id) => id !== senderId);
            updateUser({ ...currentUser, followRequests: updatedRequests });
        } catch (error) {
            console.error('Decline error:', error);
        } finally {
            setHandlingRequests((prev) => {
                const copy = { ...prev };
                delete copy[notifId];
                return copy;
            });
        }
    };

    const handleDeclineVoiceInvite = async (e, notif) => {
        e.preventDefault();
        e.stopPropagation();
        if (isGhost || !notif?._id || handlingRequests[notif._id]) return;

        setHandlingRequests((prev) => ({ ...prev, [notif._id]: 'decline' }));
        try {
            await axios.post('/api/voice/invite/decline', {
                notificationId: notif._id,
                portalId: notif.portal?._id || notif.portal || null,
                channelId: notif.channel || null,
            });
            setNotifications((prev) =>
                prev.map((n) =>
                    n._id === notif._id ||
                    (n.type === 'voice_invite' &&
                        String(n.portal?._id || n.portal || '') === String(notif.portal?._id || notif.portal || '') &&
                        String(n.channel || '') === String(notif.channel || ''))
                        ? { ...n, inviteStatus: 'declined', read: true }
                        : n
                )
            );
        } catch (err) {
            console.error('Voice invite decline error:', err);
        } finally {
            setHandlingRequests((prev) => {
                const copy = { ...prev };
                delete copy[notif._id];
                return copy;
            });
        }
    };

    const handleJoinVoiceInvite = (e, notif, targetUrl) => {
        e.preventDefault();
        e.stopPropagation();
        const portalId = notif.portal?._id || notif.portal || null;
        const channelId = notif.channel || null;
        try {
            sessionStorage.setItem(
                'pending_auto_join_voice',
                JSON.stringify({ portalId, channelId, timestamp: Date.now() })
            );
        } catch (_) {}
        navigate(targetUrl);
    };

    const isGhost = typeof window !== 'undefined' && !!localStorage.getItem('admin_backup_token');

    const handleDelete = async (e, id) => {
        e.preventDefault();
        e.stopPropagation();
        if (isGhost) return;
        const notifToDelete = notifications.find(n => n._id === id);
        const wasUnread = notifToDelete && !notifToDelete.read;
        try {
            await axios.delete(`/api/notifications/${id}`);
            setNotifications((prev) => prev.filter((n) => n._id !== id));
            if (wasUnread) {
                setUnreadNotificationsCount(Math.max(0, useGlobalStore.getState().unreadNotificationsCount - 1));
            }
        } catch (error) {
            console.error('Delete notification error:', error);
        }
    };

    const handleDeleteAllNotifications = async () => {
        if (isGhost) return;
        const confirmDelete = window.confirm("Tüm bildirimlerinizi kalıcı olarak silmek istediğinizden emin misiniz?");
        if (!confirmDelete) return;
        try {
            await axios.delete('/api/notifications');
            setNotifications([]);
            setUnreadNotificationsCount(0);
            useGlobalStore.getState().setUnreadNotificationsCount(0);
        } catch (err) {
            console.error('Tüm bildirimleri silme hatası:', err);
        }
    };

    useEffect(() => {
        fetchNotifications();
    }, []);

    useEffect(() => {
        if (!socket) return;

        const onNewNotif = (newNotif) => {
            setNotifications((prev) => {
                if (prev.some((n) => n._id === newNotif._id)) return prev;
                return [newNotif, ...prev];
            });
        };

        const onVoiceDeclinedSelf = (payload) => {
            if (!payload) return;
            setNotifications((prev) =>
                prev.map((n) => {
                    if (n.type !== 'voice_invite') return n;
                    const matchesId = payload.notificationId && String(n._id) === String(payload.notificationId);
                    const matchesRoom =
                        payload.portalId &&
                        payload.channelId &&
                        String(n.portal?._id || n.portal || '') === String(payload.portalId) &&
                        String(n.channel || '') === String(payload.channelId);
                    return matchesId || matchesRoom ? { ...n, inviteStatus: 'declined', read: true } : n;
                })
            );
        };

        socket.on('newNotification', onNewNotif);
        socket.on('voice:invite-declined-self', onVoiceDeclinedSelf);

        return () => {
            socket.off('newNotification', onNewNotif);
            socket.off('voice:invite-declined-self', onVoiceDeclinedSelf);
        };
    }, [socket]);

    const fetchNotifications = async () => {
        try {
            const response = await axios.get('/api/notifications');
            setNotifications(response.data.notifications);
            setUnreadNotificationsCount(response.data.unreadCount || 0);

            // Ghost Mode guard: observer must never auto-mark notifications as read
            if (!isGhost && response.data.notifications.some((n) => !n.read)) {
                handleMarkAllRead();
            }
        } catch (err) {
            console.error('Fetch notifications error:', err);
            setError('Bildirimler yüklenemedi');
        } finally {
            setLoading(false);
        }
    };

    const handleMarkAllRead = async () => {
        if (isGhost) return;
        try {
            await axios.put('/api/notifications/read');
            setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
            setUnreadNotificationsCount(0);
            useGlobalStore.getState().setUnreadNotificationsCount(0);
        } catch (err) {
            console.error('Mark all read error:', err);
        }
    };

    const handleOpenSystemNotification = async (notif) => {
        const directLink = typeof notif?.link === 'string' && notif.link.startsWith('/') ? notif.link : null;
        if (!directLink) {
            setSelectedSystemNotif(notif);
        }
        if (!notif.read && !isGhost) {
            try {
                await axios.put(`/api/notifications/${notif._id}/read`);
                setNotifications((prev) =>
                    prev.map((n) => (n._id === notif._id ? { ...n, read: true } : n))
                );
                const currentCount = useGlobalStore.getState().unreadNotificationsCount;
                const newCount = Math.max(0, currentCount - 1);
                setUnreadNotificationsCount(newCount);
                useGlobalStore.getState().setUnreadNotificationsCount(newCount);
            } catch (err) {
                console.error('Failed to mark notification as read:', err);
            }
        }
        if (directLink) {
            navigate(directLink);
        }
    };

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape' && selectedSystemNotif) {
                setSelectedSystemNotif(null);
            }
        };
        if (selectedSystemNotif) {
            window.addEventListener('keydown', handleKeyDown);
        }
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [selectedSystemNotif]);

    const formatDate = (date) => {
        const now = new Date();
        const notifDate = new Date(date);
        const diff = now - notifDate;

        const minutes = Math.floor(diff / 60000);
        const hours = Math.floor(diff / 3600000);
        const days = Math.floor(diff / 86400000);

        if (minutes < 1) return 'Az önce';
        if (minutes < 60) return `${minutes}d`;
        if (hours < 24) return `${hours}s`;
        if (days < 7) return `${days}g`;
        return notifDate.toLocaleDateString('tr-TR');
    };

    if (loading) {
        return (
            <div className="app-wrapper">
                <Navbar />
                <main className="app-content">
                    <div className="spinner-container">
                        <div className="spinner"></div>
                    </div>
                </main>
            </div>
        );
    }

    const filteredNotifications = notifications.filter((notif) => {
        if (activeFilter === 'all') return true;
        if (activeFilter === 'quotes') {
            return notif.type === 'comment' || notif.type === 'reply' || notif.type === 'quote';
        }
        if (activeFilter === 'friends') {
            return notif.type === 'follow' || notif.type === 'follow_request' || notif.type === 'friend_request' || notif.type === 'friend_connected' || notif.type === 'follow_request_handled';
        }
        if (activeFilter === 'system') {
            return notif.type === 'system' || notif.type === 'security' || notif.type === 'security_silent';
        }
        return true;
    });

    return (
        <div className="app-wrapper notifications-page-wrapper">
            <Navbar />
            <main className="app-content notifications-app-content">
                <div className="notifications-container">
                    <div className="notifications-header">
                        <div className="title-with-back">
                            <button 
                                className="back-btn-minimalist" 
                                onClick={() => navigate(-1)}
                                aria-label="Geri"
                            >
                                <svg
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    width="20"
                                    height="20"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                >
                                    <polyline points="15 18 9 12 15 6" />
                                </svg>
                            </button>
                            <h1 className="notifications-title">Bildirimler</h1>
                        </div>
                        <div className="notifications-header-actions">
                            {notifications.length > 0 && !isGhost && (
                                <>
                                    <button className="mark-read-btn" onClick={handleMarkAllRead}>
                                        Tümünü Oku
                                    </button>
                                    <button className="clear-all-btn" onClick={handleDeleteAllNotifications}>
                                        Tümünü Sil
                                    </button>
                                </>
                            )}
                        </div>
                    </div>

                    {/* Filter Tabs */}
                    <div className="notifications-filter-bar">
                        <button 
                            className={`filter-tab-btn ${activeFilter === 'all' ? 'active' : ''}`}
                            onClick={() => setActiveFilter('all')}
                        >
                            Hepsi
                        </button>
                        <button 
                            className={`filter-tab-btn ${activeFilter === 'quotes' ? 'active' : ''}`}
                            onClick={() => setActiveFilter('quotes')}
                        >
                            Alıntılar
                        </button>
                        <button 
                            className={`filter-tab-btn ${activeFilter === 'friends' ? 'active' : ''}`}
                            onClick={() => setActiveFilter('friends')}
                        >
                            Arkadaşlık
                        </button>
                        <button 
                            className={`filter-tab-btn ${activeFilter === 'system' ? 'active' : ''}`}
                            onClick={() => setActiveFilter('system')}
                        >
                            Sistem
                        </button>
                    </div>

                    <div className="notifications-list">
                        {filteredNotifications.length > 0 ? (
                            filteredNotifications.map((notif) => {
                                const senderName = notif.sender?.profile?.displayName || notif.sender?.username || 'Oxypace';
                                const senderInitial = senderName ? senderName[0].toUpperCase() : 'O';

                                const isSystemNotif = notif.type === 'system' || notif.type === 'security' || notif.type === 'security_silent';

                                const targetUrl = 
                                    notif.type === 'security' || notif.type === 'security_silent'
                                        ? '/settings?section=devices'
                                        : notif.type === 'message'
                                            ? `/inbox?user=${notif.sender?.username || ''}`
                                            : notif.type === 'portal_post' || notif.type === 'portal_invite'
                                                ? (notif.portal ? `/portal/${notif.portal._id || notif.portal}` : '/')
                                                : notif.type === 'voice_invite'
                                                    ? (notif.link || (notif.portal ? `/portal/${notif.portal._id || notif.portal}` : '/'))
                                                    : notif.post
                                                        ? `/post/${notif.post._id || notif.post}`
                                                        : notif.sender?.username
                                                            ? `/profile/${notif.sender.username}`
                                                            : '#';

                                const CardComponent = isSystemNotif ? 'div' : Link;
                                const cardProps = isSystemNotif
                                    ? {
                                        role: 'button',
                                        tabIndex: 0,
                                        onClick: () => handleOpenSystemNotification(notif),
                                        onKeyDown: (e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                handleOpenSystemNotification(notif);
                                            }
                                        },
                                    }
                                    : { to: targetUrl };

                                return (
                                    <CardComponent
                                        key={notif._id}
                                        className={`notification-item ${isSystemNotif ? 'system-notif-item' : ''} ${!notif.read ? 'unread' : ''}`}
                                        {...cardProps}
                                    >
                                        <div className="notif-avatar">
                                            {notif.sender?.profile?.avatar ? (
                                                <img
                                                    src={getImageUrl(notif.sender.profile.avatar)}
                                                    alt={senderName}
                                                    loading="lazy"
                                                    decoding="async"
                                                    width="36"
                                                    height="36"
                                                />
                                            ) : (
                                                <div className="notif-avatar-placeholder">
                                                    {senderInitial}
                                                </div>
                                            )}
                                            <div className={`notif-icon-badge ${notif.type}`}>
                                                {notif.type === 'like' && <Heart size={11} strokeWidth={2.5} fill="currentColor" />}
                                                {notif.type === 'comment' && <MessageSquare size={11} strokeWidth={2.5} />}
                                                {notif.type === 'reply' && <Reply size={11} strokeWidth={2.5} />}
                                                {notif.type === 'quote' && <Quote size={11} strokeWidth={2.5} />}
                                                {notif.type === 'follow' && <UserPlus size={11} strokeWidth={2.5} />}
                                                {(notif.type === 'follow_request' || notif.type === 'friend_request') && <UserPlus size={11} strokeWidth={2.5} />}
                                                {notif.type === 'friend_connected' && <UserCheck size={11} strokeWidth={2.5} />}
                                                {notif.type === 'follow_request_handled' && <UserX size={11} strokeWidth={2.5} />}
                                                {notif.type === 'message' && <Mail size={11} strokeWidth={2.5} />}
                                                {(notif.type === 'portal_invite' || notif.type === 'portal_post') && <Compass size={11} strokeWidth={2.5} />}
                                                {notif.type === 'voice_invite' && <Mic size={11} strokeWidth={2.5} />}
                                                {notif.type === 'system' && <Megaphone size={11} strokeWidth={2.5} />}
                                                {(notif.type === 'security' || notif.type === 'security_silent') && <ShieldAlert size={11} strokeWidth={2.5} />}
                                            </div>
                                        </div>

                                        <div className="notif-content">
                                            <div className="notif-text-row">
                                                <div className="notif-text-left">
                                                    <p className="notif-message-text">
                                                        {notif.type !== 'security' && notif.type !== 'security_silent' && notif.type !== 'system' && (
                                                            <span className="notif-user">
                                                                {senderName}
                                                            </span>
                                                        )}
                                                        {notif.type === 'like' && ' gönderini beğendi.'}
                                                        {notif.type === 'comment' && ' gönderine yorum yaptı: '}
                                                        {notif.type === 'reply' && ' yorumuna yanıt verdi: '}
                                                        {notif.type === 'quote' && ' gönderini alıntıladı.'}
                                                        {notif.type === 'follow' && ' seni takip etmeye başladı.'}
                                                        {(notif.type === 'follow_request' || notif.type === 'friend_request') && ' seninle tanışmak istiyor.'}
                                                        {notif.type === 'friend_connected' && ' ile artık arkadaşsınız!'}
                                                        {notif.type === 'follow_request_handled' && ' tanışma isteği reddedildi.'}
                                                        {notif.type === 'message' && ' sana bir mesaj gönderdi.'}
                                                        {notif.type === 'portal_invite' && ' seni bir portala davet etti.'}
                                                        {notif.type === 'portal_post' && ' portalında yeni bir gönderi paylaşıldı.'}
                                                        {notif.type === 'voice_invite' && ' seni canlı sohbet odasına davet etti.'}
                                                        {(notif.type === 'system' || notif.type === 'security' || notif.type === 'security_silent') && (
                                                            <span>{notif.content || 'Sistem bildirimi.'}</span>
                                                        )}
                                                        {!['like', 'comment', 'reply', 'quote', 'follow', 'follow_request', 'friend_request', 'friend_connected', 'follow_request_handled', 'message', 'portal_invite', 'portal_post', 'voice_invite', 'system', 'security', 'security_silent'].includes(notif.type) && (
                                                            <span>{notif.content || ' Yeni bir bildiriminiz var.'}</span>
                                                        )}
                                                    </p>

                                                    {/* Voice Room Invite Actions: Katıl & Reddet */}
                                                    {notif.type === 'voice_invite' && !isGhost && (
                                                        <div className="notif-actions">
                                                            {notif.inviteStatus === 'declined' ? (
                                                                <span className="notif-voice-declined-pill">
                                                                    Reddedildi
                                                                </span>
                                                            ) : (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        className="notif-btn-primary compact"
                                                                        disabled={!!handlingRequests[notif._id]}
                                                                        onClick={(e) => handleJoinVoiceInvite(e, notif, targetUrl)}
                                                                    >
                                                                        Katıl
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className="notif-btn-secondary compact notif-btn-decline"
                                                                        disabled={!!handlingRequests[notif._id]}
                                                                        onClick={(e) => handleDeclineVoiceInvite(e, notif)}
                                                                    >
                                                                        {handlingRequests[notif._id] === 'decline' ? '...' : 'Reddet'}
                                                                    </button>
                                                                </>
                                                            )}
                                                        </div>
                                                    )}

                                                    {/* Follow Request Actions inline & compact */}
                                                    {(notif.type === 'follow_request' || notif.type === 'friend_request') && (
                                                        <div className="notif-actions">
                                                            <button
                                                                className="notif-btn-primary compact"
                                                                disabled={handlingRequests[notif._id]}
                                                                onClick={(e) =>
                                                                    handleAccept(
                                                                        e,
                                                                        notif.sender._id,
                                                                        notif._id
                                                                    )
                                                                }
                                                            >
                                                                {handlingRequests[notif._id] === 'accept' ? '...' : 'Onayla'}
                                                            </button>
                                                            <button
                                                                className="notif-btn-secondary compact"
                                                                disabled={handlingRequests[notif._id]}
                                                                onClick={(e) =>
                                                                    handleDecline(
                                                                        e,
                                                                        notif.sender._id,
                                                                        notif._id
                                                                    )
                                                                }
                                                            >
                                                                {handlingRequests[notif._id] === 'decline' ? '...' : 'Reddet'}
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>

                                                <span className="notif-time-new">
                                                    {formatDate(notif.createdAt)}
                                                </span>
                                            </div>

                                            {(notif.type === 'comment' || notif.type === 'reply') &&
                                                notif.comment && (
                                                    <p className="notif-text-preview">
                                                        "{notif.comment.content}"
                                                    </p>
                                                )}
                                            {notif.type === 'quote' && notif.post && (
                                                <p className="notif-text-preview">
                                                    "{notif.post.content}"
                                                </p>
                                            )}
                                        </div>

                                        {notif.post && notif.post.media ? (
                                            <div className="notif-post-preview">
                                                {notif.post.mediaType === 'video' ? (
                                                    <video src={getImageUrl(notif.post.media)} loop muted autoPlay playsInline />
                                                ) : (
                                                    <img
                                                        src={getImageUrl(notif.post.media)}
                                                        alt="Post"
                                                        loading="lazy"
                                                        decoding="async"
                                                        width="50"
                                                        height="50"
                                                    />
                                                )}
                                            </div>
                                        ) : notif.imageUrl ? (
                                            <div className="notif-post-preview">
                                                <img
                                                    src={getImageUrl(notif.imageUrl)}
                                                    alt="Media"
                                                    loading="lazy"
                                                    decoding="async"
                                                    width="50"
                                                    height="50"
                                                />
                                            </div>
                                        ) : null}

                                        {/* Delete Button (Hidden in Ghost Mode) */}
                                        {!isGhost && (
                                            <button
                                                className="delete-notif-btn"
                                                onClick={(e) => handleDelete(e, notif._id)}
                                                title="Bildirimi sil"
                                            >
                                                <svg
                                                    viewBox="0 0 24 24"
                                                    fill="none"
                                                    stroke="currentColor"
                                                    strokeWidth="2"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                >
                                                    <polyline points="3 6 5 6 21 6"></polyline>
                                                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                                                </svg>
                                            </button>
                                        )}
                                    </CardComponent>
                                );
                            })
                        ) : (
                            <div className="empty-state">
                                <div className="empty-icon">
                                    {activeFilter === 'all' && <Bell size={42} strokeWidth={1.5} />}
                                    {activeFilter === 'quotes' && <Quote size={42} strokeWidth={1.5} />}
                                    {activeFilter === 'friends' && <Users size={42} strokeWidth={1.5} />}
                                    {activeFilter === 'system' && <Megaphone size={42} strokeWidth={1.5} />}
                                </div>
                                <h3>
                                    {activeFilter === 'all' && 'Bildirim yok'}
                                    {activeFilter === 'quotes' && 'Alıntı yok'}
                                    {activeFilter === 'friends' && 'Arkadaşlık bildirimi yok'}
                                    {activeFilter === 'system' && 'Sistem bildirimi yok'}
                                </h3>
                                <p>
                                    {activeFilter === 'all' && 'Henüz yeni bir etkileşimin yok.'}
                                    {activeFilter === 'quotes' && 'Henüz bir alıntı bildiriminiz yok.'}
                                    {activeFilter === 'friends' && 'Henüz bir arkadaşlık bildiriminiz yok.'}
                                    {activeFilter === 'system' && 'Henüz bir sistem bildiriminiz yok.'}
                                </p>
                            </div>
                        )}
                    </div>
                </div>
            </main>

            {/* System Notification Detail Modal */}
            {selectedSystemNotif && createPortal(
                <div 
                    className="system-notif-modal-overlay" 
                    onClick={(e) => {
                        if (e.target === e.currentTarget) setSelectedSystemNotif(null);
                    }}
                >
                    <div className="system-notif-modal-card" role="dialog" aria-modal="true">
                        <div className="system-notif-modal-header">
                            <div className="system-notif-modal-header-left">
                                <div className={`system-notif-modal-badge ${selectedSystemNotif.type}`}>
                                    {selectedSystemNotif.type === 'system' ? (
                                        <Megaphone size={18} strokeWidth={2} />
                                    ) : (
                                        <ShieldAlert size={18} strokeWidth={2} />
                                    )}
                                </div>
                                <div className="system-notif-modal-header-info">
                                    <h3 className="system-notif-modal-title">
                                        {selectedSystemNotif.type === 'system' ? 'Sistem Bildirimi' : 'Güvenlik Bildirimi'}
                                    </h3>
                                    <span className="system-notif-modal-date">
                                        {new Date(selectedSystemNotif.createdAt).toLocaleString('tr-TR', {
                                            day: 'numeric',
                                            month: 'long',
                                            year: 'numeric',
                                            hour: '2-digit',
                                            minute: '2-digit',
                                        })}
                                    </span>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="system-notif-modal-close"
                                onClick={() => setSelectedSystemNotif(null)}
                                aria-label="Kapat"
                            >
                                <X size={18} strokeWidth={2.2} />
                            </button>
                        </div>

                        <div className="system-notif-modal-body">
                            {selectedSystemNotif.content && (
                                <div className="system-notif-modal-text">
                                    {selectedSystemNotif.content}
                                </div>
                            )}

                            {(selectedSystemNotif.imageUrl || selectedSystemNotif.post?.media) && (
                                <div className="system-notif-modal-media-box">
                                    <div className="system-notif-modal-img-container">
                                        <img
                                            src={getImageUrl(selectedSystemNotif.imageUrl || selectedSystemNotif.post?.media)}
                                            alt="Sistem Bildirim Görseli"
                                            className="system-notif-modal-image"
                                        />
                                    </div>
                                    <button
                                        type="button"
                                        className="system-notif-download-btn"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            const mediaUrl = selectedSystemNotif.imageUrl || selectedSystemNotif.post?.media;
                                            const filename = mediaUrl.split('/').pop() || `oxypace-sistem-${Date.now()}`;
                                            downloadFile(mediaUrl, filename);
                                        }}
                                    >
                                        <Download size={15} strokeWidth={2} />
                                        <span>Görseli İndir</span>
                                    </button>
                                </div>
                            )}
                        </div>

                        <div className="system-notif-modal-footer">
                            {(selectedSystemNotif.type === 'security' || selectedSystemNotif.type === 'security_silent') && (
                                <button
                                    type="button"
                                    className="system-notif-action-btn"
                                    onClick={() => {
                                        setSelectedSystemNotif(null);
                                        navigate('/settings?section=devices');
                                    }}
                                >
                                    Cihaz Yönetimi
                                </button>
                            )}
                            <button
                                type="button"
                                className="system-notif-close-btn"
                                onClick={() => setSelectedSystemNotif(null)}
                            >
                                Kapat
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};

export default Notifications;
