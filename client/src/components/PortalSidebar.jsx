import { useState, useEffect, useRef, useMemo, memo, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { useGlobalStore } from '../store/useGlobalStore';
import { useUploadStore } from '../store/useUploadStore';
const CreatePortalModal = lazy(() => import('./CreatePortalModal'));
import { isPerfLiteActive } from '../utils/performanceMode';
import { getImageUrl, getAvatarUrl, handleAvatarImageError, DEFAULT_PORTAL_AVATAR } from '../utils/imageUtils';
import { prefetchPortal, prefetchExplore, prefetchInbox } from '../utils/bootPrefetch';
import { preloadPortals } from '../utils/preloadUtils';
import { MessageSquare, Compass, Plus, Save, ArrowUpDown, Sparkles, ChevronRight } from 'lucide-react';
import './PortalSidebar.css';

const PortalUploadRing = memo(({ portalId }) => {
    const activeUpload = useUploadStore(state => state.activeUploads[`portal-${portalId}`]);
    if (!activeUpload || activeUpload.status !== 'uploading') return null;
    return (
        <svg className="portal-upload-progress-ring" viewBox="0 0 48 48">
            <circle
                className="progress-ring-circle"
                strokeWidth="3.5"
                fill="transparent"
                r="21.5"
                cx="24"
                cy="24"
                strokeDasharray="135"
                strokeDashoffset={135 - (135 * (activeUpload.progress || 0)) / 100}
            />
        </svg>
    );
});

const PortalSidebar = () => {
    const { user, isAuthenticated, updateUser, refreshUser } = useAuth();
    const { closeSidebar, toggleSidebar, isSidebarOpen, mobileChannelOpen } = useUI();
    const unreadPostsByPortal = useGlobalStore(state => state.unreadPostsByPortal);
    const unreadPostsByChannel = useGlobalStore(state => state.unreadPostsByChannel);
    const clearUnreadForPortal = useGlobalStore(state => state.clearUnreadForPortal);
    const syncUnreadCounts = useGlobalStore(state => state.syncUnreadCounts);
    const unreadMessagesCount = useGlobalStore(state => state.unreadMessagesCount);
    const fetchUnreadMessagesCount = useGlobalStore(state => state.fetchUnreadMessagesCount);
    const navigate = useNavigate();
    const location = useLocation();
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [failedThumbnails, setFailedThumbnails] = useState({});
    const orderedPortalsRef = useRef([]);
    const hydratedMissingPortalsRef = useRef(new Set());
    const lastUnreadSyncRef = useRef(0);

    const handlePortalImageError = (portalId, srcKey) => {
        setFailedThumbnails(prev => ({ ...prev, [portalId]: srcKey || true }));
    };
    
    const unreadNotificationItems = useGlobalStore(state => state.unreadNotificationItems) || [];

    // Helper to filter unread counts based on user's muted channels settings
    const getFilteredUnreadCount = (portalId) => {
        if (!portalId) return 0;
        const targetIdStr = portalId.toString();
        const settings = user?.portalNotificationSettings?.find((s) => {
            if (!s || !s.portal) return false;
            const pId = typeof s.portal === 'object' ? (s.portal._id || s.portal.id || s.portal) : s.portal;
            return pId?.toString() === targetIdStr;
        });

        // Device notifications toggle (isAllMuted) only controls FCM push notifications.
        // In-app portal avatar unread badge continues to count all active/unmuted channels!
        const allUnread = unreadPostsByPortal[targetIdStr] || [];
        if (!allUnread.length) return 0;

        const mutedChannels = (settings?.mutedChannels || []).map(id => {
            if (!id) return '';
            const chId = typeof id === 'object' ? (id._id || id.id || id) : id;
            return chId?.toString() || '';
        }).filter(Boolean);

        if (mutedChannels.length === 0) return allUnread.length;

        const mutedSet = new Set(mutedChannels);

        const filtered = allUnread.filter(postId => {
            const strPostId = postId?.toString();
            // 1. Check direct unreadNotificationItems mapping
            const notifItem = unreadNotificationItems.find(
                item => item && item.portalId?.toString() === targetIdStr && item.postId?.toString() === strPostId
            );
            if (notifItem && notifItem.channelId && mutedSet.has(notifItem.channelId.toString())) {
                return false; // Exclude muted channel post
            }

            // 2. Check if this post ID is listed under any muted channel's unread list
            for (const chId of mutedChannels) {
                const channelPosts = unreadPostsByChannel[chId];
                if (Array.isArray(channelPosts) && channelPosts.some(p => p?.toString() === strPostId)) {
                    return false; // Exclude muted channel post
                }
            }

            return true;
        });

        return filtered.length;
    };
    
    // Reorder & Tooltip State
    const [orderedPortals, setOrderedPortals] = useState([]);
    const [isReordering, setIsReordering] = useState(false);
    const [draggedIndex, setDraggedIndex] = useState(null);
    const [isSaving, setIsSaving] = useState(false);
    const discoverBtnRef = useRef(null);
    const [discoverCalloutPos, setDiscoverCalloutPos] = useState(null);

    // Eligible only for users who have no joined portals other than Oxypace Tanıtım
    // Keeps the Discover button itself highlighted across pages, while the floating label
    // is strictly limited to the Portal menu screen (never over Messages, channel feeds, or modals).
    const isDiscoverGuideEligible = useMemo(() => {
        if (!isAuthenticated || !user || user.isBot) return false;
        if (isReordering || location.pathname === '/search') return false;

        const uniqueIds = new Set();
        const namedPortals = [];
        const collect = (list) => {
            if (!Array.isArray(list)) return;
            for (const p of list) {
                if (!p) continue;
                const pid = (typeof p === 'object' ? (p._id || p.id) : p)?.toString();
                if (pid) uniqueIds.add(pid);
                if (typeof p === 'object' && p.name) namedPortals.push(p);
            }
        };
        collect(orderedPortals);
        collect(user.joinedPortals);
        collect(user.portals);

        if (uniqueIds.size > 1) return false;
        if (uniqueIds.size === 0) return true;
        // Exactly 1 portal: show only when confirmed to be Oxypace Tanıtım
        return namedPortals.some((p) => /Oxypace\s*Tan[ıi]t[ıi]m/i.test(String(p.name || '')));
    }, [isAuthenticated, user, orderedPortals, isReordering, location.pathname]);

    const isOnPortalRoute = location.pathname.startsWith('/portal/');
    const canShowDiscoverCallout = isDiscoverGuideEligible && isOnPortalRoute && !showCreateModal;

    useEffect(() => {
        if (!canShowDiscoverCallout) {
            setDiscoverCalloutPos(null);
            return;
        }

        let rafId = null;

        const updatePos = () => {
            const el = discoverBtnRef.current;
            if (!el) {
                setDiscoverCalloutPos(null);
                return;
            }

            const isMobileView = window.innerWidth <= 768;
            // On mobile, show ONLY on the Portal menu bar screen (never inside channel post feeds or voice rooms)
            if (isMobileView && mobileChannelOpen) {
                setDiscoverCalloutPos(null);
                return;
            }

            const wrapper = el.closest('.portal-sidebar-wrapper');
            if (isMobileView && wrapper && !wrapper.classList.contains('mobile-show-sidebar') && !wrapper.classList.contains('sidebar-open')) {
                setDiscoverCalloutPos(null);
                return;
            }

            // Never float over any open modal, sheet, lightbox, or dialog
            const blockingModal = document.querySelector(
                '.bottom-sheet-overlay, .portal-info-modal-overlay, .modal-overlay, .portal-settings-overlay, .portal-notifications-overlay, .invite-modal-overlay, .lightbox-overlay, .create-portal-modal-overlay, .report-modal-overlay, [role="dialog"]'
            );
            if (blockingModal) {
                const mStyle = window.getComputedStyle(blockingModal);
                if (mStyle.display !== 'none' && mStyle.visibility !== 'hidden' && Number(mStyle.opacity) > 0) {
                    setDiscoverCalloutPos(null);
                    return;
                }
            }

            const rect = el.getBoundingClientRect();
            const isVisible =
                rect.width > 0 &&
                rect.height > 0 &&
                rect.left >= -2 &&
                rect.right <= window.innerWidth &&
                rect.top >= 0 &&
                rect.bottom <= window.innerHeight;
            if (!isVisible) {
                setDiscoverCalloutPos(null);
                return;
            }

            // Real hit-test check: ensure the Discover button itself is not occluded by another view/overlay
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const hitEl = document.elementFromPoint(centerX, centerY);
            if (hitEl && !el.contains(hitEl) && !hitEl.closest('.portal-sidebar')) {
                setDiscoverCalloutPos(null);
                return;
            }

            const nextTop = Math.round(rect.top + rect.height / 2);
            const nextLeft = Math.round(rect.right + 12);
            setDiscoverCalloutPos((prev) =>
                prev && prev.top === nextTop && prev.left === nextLeft
                    ? prev
                    : { top: nextTop, left: nextLeft }
            );
        };

        const scheduleUpdate = () => {
            if (rafId !== null) return;
            rafId = requestAnimationFrame(() => {
                rafId = null;
                updatePos();
            });
        };

        updatePos();
        const t1 = setTimeout(updatePos, 140);
        const t2 = setTimeout(updatePos, 380);
        const observer = new MutationObserver(scheduleUpdate);
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'style'],
        });
        window.addEventListener('resize', scheduleUpdate, { passive: true });
        return () => {
            if (rafId !== null) cancelAnimationFrame(rafId);
            clearTimeout(t1);
            clearTimeout(t2);
            observer.disconnect();
            window.removeEventListener('resize', scheduleUpdate);
        };
    }, [canShowDiscoverCallout, isSidebarOpen, mobileChannelOpen, location.pathname]);

    useEffect(() => {
        // Collect and merge portals from both user.portals and user.joinedPortals
        const portalMap = new Map();
        const missingIds = [];
        const addPortal = (p) => {
            if (!p) return;
            const pid = (p._id || p)?.toString();
            if (!pid) return;
            if (typeof p === 'object' && p.name) {
                const existing = portalMap.get(pid);
                portalMap.set(pid, { ...(existing || {}), ...p });
            } else if (!hydratedMissingPortalsRef.current.has(pid)) {
                missingIds.push(pid);
            }
        };

        if (Array.isArray(user?.joinedPortals)) {
            user.joinedPortals.forEach(addPortal);
        }
        if (Array.isArray(user?.portals)) {
            user.portals.forEach(addPortal);
        }

        if (missingIds.length > 0 && typeof refreshUser === 'function') {
            missingIds.forEach((pid) => hydratedMissingPortalsRef.current.add(pid));
            refreshUser().catch(() => {});
        }

        const filtered = Array.from(portalMap.values());
        if (filtered.length > 0 || (user && (user.portals || user.joinedPortals))) {
            const prevOrdered = orderedPortalsRef.current || [];
            const currentIdsSorted = [...prevOrdered].map(p => (p._id || p)?.toString()).sort().join(',');
            const newIdsSorted = filtered.map(p => (p._id || p)?.toString()).sort().join(',');

            if (currentIdsSorted !== newIdsSorted) {
                // Keep current order, append new portals at the end, remove unjoined ones
                const existingOrdered = prevOrdered
                    .filter(op => portalMap.has((op._id || op)?.toString()))
                    .map(op => portalMap.get((op._id || op)?.toString()) || op);

                const existingIds = new Set(existingOrdered.map(p => (p._id || p)?.toString()));
                const newlyAdded = filtered.filter(p => !existingIds.has((p._id || p)?.toString()));
                const nextOrdered = [...existingOrdered, ...newlyAdded];
                orderedPortalsRef.current = nextOrdered;
                setOrderedPortals(nextOrdered);
            } else {
                const updated = prevOrdered.map(op => {
                    const latest = filtered.find(fp => (fp._id || fp)?.toString() === (op._id || op)?.toString());
                    return latest ? latest : op;
                });
                const hasChanged =
                    prevOrdered.length !== updated.length ||
                    prevOrdered.some((op, i) => {
                        const np = updated[i];
                        return (
                            (op?._id || op)?.toString() !== (np?._id || np)?.toString() ||
                            op?.name !== np?.name ||
                            op?.avatar !== np?.avatar ||
                            op?.coverImage !== np?.coverImage ||
                            op?.banner !== np?.banner
                        );
                    });
                if (hasChanged) {
                    orderedPortalsRef.current = updated;
                    setOrderedPortals(updated);
                }
            }
            // Throttle unread counts sync to avoid redundant API bursts on frequent state refreshes
            const now = Date.now();
            if (now - lastUnreadSyncRef.current > 15000) {
                lastUnreadSyncRef.current = now;
                if (isPerfLiteActive()) {
                    setTimeout(() => {
                        syncUnreadCounts();
                        fetchUnreadMessagesCount();
                    }, 400);
                } else {
                    syncUnreadCounts();
                    fetchUnreadMessagesCount();
                }
            }
            preloadPortals(filtered);
        }
    }, [user?.portals, user?.joinedPortals, syncUnreadCounts, fetchUnreadMessagesCount, refreshUser]);

    useEffect(() => {
        // Sync unread counts on navigation
    }, [location.pathname]);

    const handleDragStart = (e, index) => {
        setDraggedIndex(index);
        e.dataTransfer.effectAllowed = 'move';
    };

    const handleDragOver = (e, index) => {
        e.preventDefault();
        if (draggedIndex === null || draggedIndex === index) return;
        const newOrder = [...orderedPortals];
        const draggedItem = newOrder[draggedIndex];
        newOrder.splice(draggedIndex, 1);
        newOrder.splice(index, 0, draggedItem);
        setDraggedIndex(index);
        setOrderedPortals(newOrder);
    };

    const handleDragEnd = async () => {
        setDraggedIndex(null);
        setIsSaving(true);
        try {
            const orderedIds = orderedPortals.map(p => p._id);
            const response = await axios.post('/api/users/updatePortalOrder', { orderedPortalIds: orderedIds });
            
            if (user && response.data.user) {
                updateUser(response.data.user);
            } else if (user) {
                updateUser({ 
                    ...user, 
                    portals: orderedPortals,
                    joinedPortals: orderedPortals 
                });
            }
        } catch (err) {
            console.error('Failed to update portal order:', err);
        } finally {
            setIsSaving(false);
        }
    };

    const handleTouchStart = (e, index) => {
        if (!isReordering) return;
        setDraggedIndex(index);
    };

    const handleTouchMove = (e) => {
        if (!isReordering || draggedIndex === null) return;
        if (e.cancelable) {
            e.preventDefault();
        }
        
        const touch = e.touches[0];
        const element = document.elementFromPoint(touch.clientX, touch.clientY);
        if (!element) return;
        
        const sidebarItem = element.closest('.sidebar-item');
        if (!sidebarItem) return;
        
        const items = Array.from(document.querySelectorAll('.portals-scroll-area .sidebar-item'));
        const targetIndex = items.indexOf(sidebarItem);
        
        if (targetIndex !== -1 && targetIndex !== draggedIndex) {
            const newOrder = [...orderedPortals];
            const draggedItem = newOrder[draggedIndex];
            newOrder.splice(draggedIndex, 1);
            newOrder.splice(targetIndex, 0, draggedItem);
            setDraggedIndex(targetIndex);
            setOrderedPortals(newOrder);
        }
    };

    const handleTouchEnd = () => {
        if (draggedIndex !== null) {
            handleDragEnd();
        }
    };

    const toggleReorderMode = () => {
        setIsReordering(!isReordering);
    };


    // If not authenticated, don't show sidebar (or show limited version)
    if (!isAuthenticated) return null;

    const isActive = (path) => {
        return location.pathname === path;
    };

    const isPortalActive = (portalId) => {
        if (!portalId) return false;
        const strId = String(portalId);
        return location.pathname === `/portal/${strId}` || location.pathname.startsWith(`/portal/${strId}/`);
    };

    const handleNavigation = (path, options) => {
        navigate(path, options);
        closeSidebar();
    };

    const handlePortalClick = (targetPortal) => {
        if (isReordering || !targetPortal?._id) return;
        const targetId = String(targetPortal._id);
        if (isPortalActive(targetId)) {
            // Already inside this portal: smooth scroll feed to top and close mobile sidebar
            window.dispatchEvent(new CustomEvent('oxypace:scroll_portal_top'));
            closeSidebar();
            return;
        }
        // Navigate to different portal without passing shallow, channel-less state
        handleNavigation(`/portal/${targetId}`);
    };

    return (
        <>
            <div className="portal-sidebar">
                {/* Top Actions: Messages and Search */}
                <div
                    id="tour-step-messages"
                    className={`sidebar-item ${location.pathname.startsWith('/messages') || location.pathname.startsWith('/inbox') ? 'active' : ''}`}
                    onClick={() => handleNavigation('/messages')}
                    onMouseEnter={prefetchInbox}
                    onPointerDown={prefetchInbox}
                >
                    <div className="portal-icon-container">
                        <div className="portal-icon">
                            <MessageSquare size={20} strokeWidth={2} />
                        </div>
                        {unreadMessagesCount > 0 && (
                            <div className="unread-badge">
                                {unreadMessagesCount > 9 ? '9+' : unreadMessagesCount}
                            </div>
                        )}
                    </div>
                </div>

                <div className="sidebar-separator"></div>

                {/* User's Portals (Scrollable Area) */}
                <div className="portals-scroll-area">
                    {orderedPortals.map((portal, index) => {
                        const filteredCount = getFilteredUnreadCount(portal._id);
                        return (
                            <div
                                key={portal._id}
                                draggable={isReordering}
                                className={`sidebar-item ${isPortalActive(portal._id) ? 'active' : ''} ${isReordering ? 'reordering' : ''} ${draggedIndex === index ? 'dragging' : ''} ${filteredCount > 0 ? 'has-unread' : ''}`}
                                title={`${portal.name} • ${portal.postCount || 0} gönderi`}
                                onClick={() => handlePortalClick(portal)}
                                onMouseEnter={() => !isReordering && prefetchPortal(portal._id)}
                                onPointerDown={() => !isReordering && prefetchPortal(portal._id)}
                                onDragStart={(e) => handleDragStart(e, index)}
                                onDragOver={(e) => handleDragOver(e, index)}
                                onDragEnd={handleDragEnd}
                                onTouchStart={(e) => handleTouchStart(e, index)}
                                onTouchMove={handleTouchMove}
                                onTouchEnd={handleTouchEnd}
                            >
                                {/* Discord-style left indicator bar - Edge Aligned */}
                                <div className="sidebar-indicator" />

                                <div className="portal-icon-container">
                                    <div className="portal-icon">
                                        <img
                                            src={getAvatarUrl(portal.avatar, DEFAULT_PORTAL_AVATAR)}
                                            alt={portal.name}
                                            draggable="false"
                                            loading="eager"
                                            decoding="async"
                                            style={{ imageRendering: '-webkit-optimize-contrast' }}
                                            onError={(e) => handleAvatarImageError(e, portal.avatar, DEFAULT_PORTAL_AVATAR)}
                                        />
                                    </div>

                                    {/* Isolated Upload Progress Ring — only this portal icon re-renders on progress */}
                                    <PortalUploadRing portalId={portal._id} />

                                    {/* Red Notification Badge - Moved outside .portal-icon to avoid clipping */}
                                    {filteredCount > 0 && (
                                        <div className="unread-badge">
                                            {filteredCount > 9 ? '9+' : filteredCount}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>

                <div className="sidebar-separator"></div>

                {/* Bottom Actions: Create Portal and Sidebar Toggle */}
                <div className="sidebar-bottom-actions">
                    <div
                        ref={discoverBtnRef}
                        id="tour-step-discover"
                        className={`sidebar-item ${isActive('/search') ? 'active' : ''} ${isDiscoverGuideEligible ? 'discover-guide-highlight' : ''}`}
                        onClick={() => handleNavigation('/search')}
                        onMouseEnter={prefetchExplore}
                        onPointerDown={prefetchExplore}
                        style={isReordering ? { opacity: 0.3, pointerEvents: 'none' } : {}}
                    >
                        <div className="portal-icon">
                            <Compass size={20} strokeWidth={2} />
                        </div>
                    </div>

                    <div
                        id="tour-step-create"
                        className="sidebar-item create-action"
                        onClick={() => setShowCreateModal(true)}
                        style={isReordering ? { opacity: 0.3, pointerEvents: 'none' } : {}}
                    >
                        <div className="portal-icon">
                            <Plus size={20} strokeWidth={2} />
                        </div>
                    </div>

                    <div className="sidebar-separator" style={{ margin: '4px auto' }}></div>
                    
                    <div
                        id="tour-step-reorder"
                        className={`sidebar-item ${isReordering ? 'active' : ''}`}
                        onClick={toggleReorderMode}
                        style={isSaving ? { opacity: 0.5, pointerEvents: 'none' } : {}}
                    >
                        <div className="portal-icon" style={{ background: isReordering ? 'var(--primary-color)' : 'transparent', color: isReordering ? '#fff' : 'inherit' }}>
                            {isReordering ? (
                                <Save size={20} strokeWidth={2.5} />
                            ) : (
                                <ArrowUpDown size={20} strokeWidth={2} />
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Modern framed "Portalları Keşfet!" pointer callout — strictly over the Portal menu bar */}
            {canShowDiscoverCallout && discoverCalloutPos && createPortal(
                <button
                    type="button"
                    className="discover-guide-callout"
                    style={{
                        top: `${discoverCalloutPos.top}px`,
                        left: `${discoverCalloutPos.left}px`,
                    }}
                    onClick={() => handleNavigation('/search')}
                    aria-label="Portalları Keşfet"
                >
                    <span className="discover-guide-arrow" aria-hidden="true" />
                    <span className="discover-guide-icon-pill" aria-hidden="true">
                        <Sparkles size={13} strokeWidth={2.3} className="discover-guide-sparkle" />
                    </span>
                    <span className="discover-guide-text">Portalları Keşfet!</span>
                    <ChevronRight size={14} strokeWidth={2.4} className="discover-guide-chevron" aria-hidden="true" />
                </button>,
                document.body
            )}

            {/* Create Portal Modal - Lazy-loaded & rendered at root level to bypass sidebar transforms */}
            {showCreateModal && createPortal(
                <Suspense fallback={null}>
                    <CreatePortalModal onClose={() => setShowCreateModal(false)} />
                </Suspense>,
                document.body
            )}
        </>
    );
};

export default memo(PortalSidebar);
