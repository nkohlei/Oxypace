import { useState, useEffect, useMemo, memo } from 'react';
import { useSocket, useOnlineUsers, useUserLastActiveMap } from '../context/SocketContext';
import { useAuth } from '../context/AuthContext';
import { getImageUrl, DEFAULT_USER_AVATAR } from '../utils/imageUtils';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import UserBadges from './UserBadges';
import './MembersSidebar.css';

const formatTimeAgo = (date) => {
    if (!date) return '';
    const pastTime = new Date(date).getTime();
    if (Number.isNaN(pastTime)) return '';
    const diffMs = Math.max(0, Date.now() - pastTime);

    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'şimdi';
    if (diffMins < 60) return `${diffMins}dk`;

    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}sa`;

    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 30) return `${diffDays}g`;

    const diffMonths = Math.floor(diffDays / 30);
    if (diffMonths < 12) return `${diffMonths}ay`;

    return `${Math.floor(diffMonths / 12)}y`;
};

const extractId = (v) => {
    if (!v) return null;
    if (typeof v === 'string') return v;
    const id = v._id || v.id;
    return id ? String(id) : null;
};

const getLastActiveMs = (dateVal) => {
    if (!dateVal) return 0;
    const t = new Date(dateVal).getTime();
    return Number.isNaN(t) ? 0 : t;
};

const MembersSidebar = ({ members = [], onClose }) => {
    const { socket, connected } = useSocket();
    const onlineUsers = useOnlineUsers();
    const lastActiveMap = useUserLastActiveMap();
    const { user: currentUser } = useAuth();
    const [, setTick] = useState(0);

    const memberIdsKey = useMemo(() => {
        const ids = (members || [])
            .map((m) => extractId(m))
            .filter(Boolean);
        return ids.join(',');
    }, [members]);

    // Sync live authoritative presence immediately on open, on reconnect, on foreground resume, and periodically
    useEffect(() => {
        if (!socket || !connected) return;
        const userIds = memberIdsKey ? memberIdsKey.split(',').filter(Boolean) : [];

        const requestLiveSnapshot = () => {
            if (!socket.connected) return;
            socket.emit('get_online_users');
            if (userIds.length > 0) {
                socket.emit('get_members_presence', { userIds });
            }
        };

        requestLiveSnapshot();

        const syncInterval = setInterval(requestLiveSnapshot, 20000);
        const onResume = () => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                requestLiveSnapshot();
            }
        };
        document.addEventListener('visibilitychange', onResume);
        window.addEventListener('focus', onResume);

        return () => {
            clearInterval(syncInterval);
            document.removeEventListener('visibilitychange', onResume);
            window.removeEventListener('focus', onResume);
        };
    }, [socket, connected, memberIdsKey]);

    // 15 saniyelik periyodik tetikleyici ile son aktiflik sürelerini canlı tut
    useEffect(() => {
        const timer = setInterval(() => {
            setTick((t) => t + 1);
        }, 15000);
        return () => clearInterval(timer);
    }, []);

    const sortedMembers = useMemo(() => {
        const onlineSet = new Set((onlineUsers || []).map((id) => String(id)));
        const currentUserId = currentUser?._id ? String(currentUser._id) : null;
        const showMyOnline = currentUser?.settings?.privacy?.showOnlineStatus !== false;
        if (currentUserId && showMyOnline && connected) {
            onlineSet.add(currentUserId);
        } else if (currentUserId && !showMyOnline) {
            onlineSet.delete(currentUserId);
        }

        const valid = (members || []).filter((m) => m && typeof m === 'object' && extractId(m));

        return valid
            .map((m) => {
                const id = extractId(m);
                const isOnline = Boolean(id && onlineSet.has(id));
                const liveTs = id && lastActiveMap ? lastActiveMap[id] : null;
                const propMs = getLastActiveMs(m.lastActive);
                const liveMs = getLastActiveMs(liveTs);
                const bestMs = Math.max(propMs, liveMs);
                const effectiveLastActive = liveMs >= propMs && liveTs ? liveTs : m.lastActive;
                return { member: m, id, isOnline, lastActiveMs: bestMs, effectiveLastActive };
            })
            .sort((a, b) => {
                // 1. Active (online) users always on top
                if (a.isOnline !== b.isOnline) {
                    return a.isOnline ? -1 : 1;
                }
                // 2. Sort by most recent activity descending
                if (b.lastActiveMs !== a.lastActiveMs) {
                    return b.lastActiveMs - a.lastActiveMs;
                }
                // 3. Fallback alphabetical
                const nameA = a.member.profile?.displayName || a.member.username || '';
                const nameB = b.member.profile?.displayName || b.member.username || '';
                return nameA.localeCompare(nameB, 'tr');
            });
    }, [members, onlineUsers, lastActiveMap, connected, currentUser?._id, currentUser?.settings?.privacy?.showOnlineStatus]);

    return (
        <aside className="members-sidebar custom-scrollbar" aria-label="Üyeler">
            <div className="members-header-top">
                <div className="members-header-title">
                    <h3>Üyeler</h3>
                    <span className="members-total-count">{sortedMembers.length}</span>
                </div>
                {onClose && (
                    <button onClick={onClose} className="close-members-btn" aria-label="Kapat" type="button">
                        <X size={18} strokeWidth={2} />
                    </button>
                )}
            </div>

            <div className="members-list">
                {sortedMembers.map(({ member, id, isOnline, effectiveLastActive }, index) => {
                    const username = member.username || 'Unknown';
                    const avatar = member.profile?.lowResAvatar || member.profile?.avatar || member.avatar;
                    const displayName = member.profile?.displayName || username;
                    const lastActiveLabel = !isOnline && effectiveLastActive ? formatTimeAgo(effectiveLastActive) : '';

                    return (
                        <Link
                            to={`/profile/${username}`}
                            key={id || index}
                            className={`member-item member-link ${isOnline ? 'is-online' : 'is-offline'}`}
                        >
                            <div className={`member-avatar-wrapper ${isOnline ? 'is-online' : ''}`}>
                                <img
                                    src={(avatar ? getImageUrl(avatar, 'thumbnail') : '') || DEFAULT_USER_AVATAR}
                                    alt=""
                                    className="member-avatar"
                                    loading="lazy"
                                    decoding="async"
                                    onError={(e) => {
                                        const orig = getImageUrl(member.profile?.avatar || member.avatar, 'original');
                                        if (orig && !e.currentTarget.src.endsWith(DEFAULT_USER_AVATAR) && e.currentTarget.src !== orig) {
                                            e.currentTarget.src = orig;
                                        } else if (!e.currentTarget.src.endsWith(DEFAULT_USER_AVATAR)) {
                                            e.currentTarget.src = DEFAULT_USER_AVATAR;
                                        }
                                    }}
                                />
                            </div>

                            <div className="member-info">
                                <div className="member-name-row">
                                    <span className={`member-name ${isOnline ? 'is-online' : ''}`}>
                                        {displayName}
                                    </span>
                                    <UserBadges user={member} size={14} />
                                </div>
                                {lastActiveLabel && (
                                    <span className="member-last-active">{lastActiveLabel}</span>
                                )}
                            </div>
                        </Link>
                    );
                })}
            </div>
        </aside>
    );
};

export default memo(MembersSidebar);
