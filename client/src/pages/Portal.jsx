import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, lazy, Suspense, Fragment } from 'react';
import { createPortal } from 'react-dom';
import { useParams, useNavigate, useSearchParams, useLocation, Navigate } from 'react-router-dom';
import axios from 'axios';
import { uploadFile } from '../utils/uploadUtils';
import { normalizeImageFilesForBrowser } from '../utils/heicHelper';
import { useVideoTranscoder } from '../hooks/useVideoTranscoder';
import { useUploadStore } from '../store/useUploadStore';

import PostCard from '../components/PostCard';
import AdPostCard from '../components/AdPostCard';
import ExternalAdHolder from '../components/ExternalAdHolder';
import AdsterraPostCard from '../components/AdsterraPostCard';
import { adsConfig } from '../config/ads';
import ChannelSidebar from '../components/ChannelSidebar';
import MembersSidebar from '../components/MembersSidebar';
import TanitimShowcase from '../components/TanitimShowcase';
import { useAuth } from '../context/AuthContext';
import { getImageUrl } from '../utils/imageUtils';
import { preloadImage, preloadUsers } from '../utils/preloadUtils';
import { getCached, setCached, patchCachedPost } from '../utils/memoryCache';
import { consumeInflightRequest } from '../utils/bootPrefetch';
import { useUI } from '../context/UIContext';
import { useActiveVoiceRoom } from '../context/VoiceContext';
const PortalSettingsModal = lazy(() => import('../components/PortalSettingsModal'));
const PortalNotifications = lazy(() => import('../components/PortalNotifications'));
import AdUnit from '../components/AdUnit';
import Navbar from '../components/Navbar';
import SubHeader from '../components/SubHeader';
import SEO from '../components/SEO';
import PortalInfoModal from '../components/PortalInfoModal';
import { openGlobalPortalInfoModal } from '../utils/portalNavigation';
const VoiceChannel = lazy(() => import('../components/VoiceChannel'));
const ConferenceChannel = lazy(() => import('../components/ConferenceChannel'));
import { useGlobalStore } from '../store/useGlobalStore';
import { setActivePortalChannel, dismissPortalChannelNotifications } from '../utils/notificationUtils';
import { useSocket } from '../context/SocketContext';
import { X, Youtube, Search, Users, SendHorizontal, MessageSquare, Image, Camera, Mic, FolderOpen, ClipboardPaste, Info, CheckCircle2, AlertTriangle, AlertCircle } from 'lucide-react';
import PortalAlertBanner from '../components/PortalAlertBanner';
import CameraCaptureModal from '../components/CameraCaptureModal';
import AudioRecorderPopover from '../components/AudioRecorderPopover';
import FileFolderPickerModal from '../components/FileFolderPickerModal';
import ComposerAttachmentTray from '../components/ComposerAttachmentTray';
import {
    extractYouTubeInfo,
    extractClipboardImageFiles,
    readClipboardImageFiles,
    revokeAttachmentDraft,
    appendAttachmentDrafts,
    createFolderDraftFromPackage,
    buildOptimisticPostMedia,
    prepareAndUploadPostAttachments,
} from '../utils/mediaAttachments';
import {
    readFreshReturnFeedContext,
    clearFeedReturnContext,
    getReturnFeedPostsSnapshot,
    pinPostInFeedContainer,
} from '../utils/feedReturnContext';
import { Capacitor, registerPlugin } from '@capacitor/core';

const ShareTargetManager = registerPlugin('ShareTargetManager');
import { registerBackHandler } from '../utils/nativeBackHandler';
import { getInAppChatReturnTarget } from '../utils/chatReturnContext';
import './Portal.css';


const scheduleIdleWrite = (fn) => {
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => { try { fn(); } catch (_) {} }, { timeout: 1500 });
    } else {
        setTimeout(() => { try { fn(); } catch (_) {} }, 50);
    }
};

const Portal = () => {
    const { id } = useParams();
    const location = useLocation();
    const [searchParams, setSearchParams] = useSearchParams();
    const urlChannel = searchParams.get('channel');
    const urlPost = searchParams.get('post');
    const lastAppliedUrlChannelRef = useRef(null);
    const pendingReturnCtxRef = useRef(readFreshReturnFeedContext(id));
    const shouldPreserveLoadedTailRef = useRef(Boolean(pendingReturnCtxRef.current?.postId));
    const preservedTailChannelRef = useRef(
        pendingReturnCtxRef.current?.channelId ? String(pendingReturnCtxRef.current.channelId) : null
    );
    const isRestoringReturnScrollRef = useRef(Boolean(pendingReturnCtxRef.current?.postId));
    const feedContentRef = useRef(null);
    const { user, token, updateUser, syncPortalInUser, syncPortalMembership, loading: authLoading } = useAuth();
    const { socket, connected } = useSocket();
    const navigate = useNavigate();
    const uiContext = useUI();
    const { isSidebarOpen, closeSidebar, isMobileView, mobileChannelOpen, setMobileChannelOpen } = uiContext || {};
    const { activeRoom } = useActiveVoiceRoom();
    const explicitMobileBackRef = useRef(false);
    const isDesktopSidebarCollapsed = uiContext?.isDesktopSidebarCollapsed || false;
    const isGhost = typeof window !== 'undefined' && !!localStorage.getItem('admin_backup_token');

    const [portal, setPortal] = useState(() => {
        const cached = getCached(`oxypace_portal_cache_${id}`);
        return cached && String(cached._id) === String(id) && Array.isArray(cached.channels) && cached.channels.length > 0
            ? cached
            : null;
    });
    const posts = useGlobalStore((state) => state.posts);
    const setPosts = useGlobalStore((state) => state.setPosts);
    const [loading, setLoading] = useState(() => {
        const cached = getCached(`oxypace_portal_cache_${id}`);
        return !(cached && String(cached._id) === String(id) && Array.isArray(cached.channels) && cached.channels.length > 0);
    });

    const [contentLoading, setContentLoading] = useState(false); // New state for channel content loading
    const [error, setError] = useState('');
    const [suspensionInfo, setSuspensionInfo] = useState(null);
    const [countdown, setCountdown] = useState(null); // { days, hours, minutes, seconds }
    const [isMember, setIsMember] = useState(false);

    // Channel State (initialize synchronously from return context / URL / cached portal for 0ms Frame-1 render)
    const [currentChannel, setCurrentChannel] = useState(() => {
        const cached = getCached(`oxypace_portal_cache_${id}`);
        if (!cached || String(cached._id) !== String(id) || !Array.isArray(cached.channels) || cached.channels.length === 0) {
            return null;
        }
        const returnCh = pendingReturnCtxRef.current?.channelId;
        if (returnCh) {
            const m = cached.channels.find((c) => String(c._id) === String(returnCh));
            if (m) return m._id;
        }
        if (urlChannel) {
            const m = cached.channels.find((c) => String(c._id) === String(urlChannel));
            if (m) return m._id;
        }
        return cached.channels[0]?._id || null;
    });
    const [channelPostCounts, setChannelPostCounts] = useState({});
    const [hasScrolledToPost, setHasScrolledToPost] = useState(false);
    const [messageText, setMessageText] = useState('');
    const [portalTypingUsers, setPortalTypingUsers] = useState([]); // Array of { userId, username, displayName, avatar }
    const typingTimeoutRef = useRef(null);
    const [isTypingSent, setIsTypingSent] = useState(false);

    // UI Toggles
    const [showMembers, setShowMembers] = useState(false); // Default to closed as requested
    const showMembersRef = useRef(false);
    showMembersRef.current = showMembers;
    const prevPortalIdRef = useRef(id);
    const prefetchedInitialPostsRef = useRef(null);
    const [toast, setToast] = useState({ show: false, message: '', type: 'info' }); // { show, message, type }
    const [nsfwConfirmed, setNsfwConfirmed] = useState(false); // +18 age gate state

    const [showPlusMenu, setShowPlusMenu] = useState(false);
    const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
    const galleryInputRef = useRef(null);
    const [attachmentDrafts, setAttachmentDrafts] = useState([]);
    const [showCameraModal, setShowCameraModal] = useState(false);
    const [showAudioPopover, setShowAudioPopover] = useState(false);
    const [showFilePickerModal, setShowFilePickerModal] = useState(false);
    const [quotedPost, setQuotedPost] = useState(null);
    const [uploadPercentage, setUploadPercentage] = useState(0);
    const [uploadLoading, setUploadLoading] = useState(false);
    const activePostUploadRef = useRef(null);
    const detectedYouTube = useMemo(() => extractYouTubeInfo(messageText), [messageText]);

    // Video transcoder hook (WASM, lazy-loaded)
    const { transcodeAndUpload } = useVideoTranscoder();
    const activeUploads = useUploadStore((state) => state.activeUploads);
    const activeUpload = activeUploads[`portal-${id}`];

    useEffect(() => {
        if (activeUpload && activeUpload.status === 'uploading') {
            setPosts((current) =>
                current.map((p) => (p.isOptimistic && (p.mediaType === 'video' || p.mediaType === 'mixed')) ? { ...p, uploadProgress: activeUpload.progress } : p)
            );
        }
    }, [activeUpload?.progress, activeUpload?.status]);

    const [showPortalInfo, setShowPortalInfo] = useState(false);
    const isTanitimPortal = Boolean(portal?.name && /Oxypace Tan[ıi]t[ıi]m/i.test(portal.name));
    const isOxypaceAdmin = Boolean(user && (user.username?.toLowerCase() === 'oxypace' || user.isAdmin));
    const isPortalManager = Boolean(
        user &&
        portal &&
        (String(portal.owner?._id || portal.owner || '') === String(user._id) ||
            (Array.isArray(portal.admins) && portal.admins.some((a) => String(a?._id || a) === String(user._id))))
    );
    const isPortalOwnBot = Boolean(
        user?.isBot &&
        Array.isArray(portal?.portalBotIds) &&
        portal.portalBotIds.some((bid) => String(bid) === String(user._id))
    );
    const activeChannelMeta = portal?.channels?.find((c) => String(c._id) === String(currentChannel));
    const isAnnouncementChannel = Boolean(activeChannelMeta?.isReadOnly || activeChannelMeta?.type === 'announcement');
    // Announcement / Read-Only channels: ONLY portal owner/admins and THIS portal's own bots may post
    const isRestrictedByAnnouncement =
        Boolean((portal?.isReadOnly && !isTanitimPortal) || isAnnouncementChannel) &&
        !isPortalManager &&
        !isPortalOwnBot;
    const canCreatePostInPortal = isTanitimPortal
        ? isOxypaceAdmin
        : (Boolean(user && isMember) && !isRestrictedByAnnouncement);
    const plusMenuRef = useRef(null);
    const plusButtonRef = useRef(null);
    const composerTextareaRef = useRef(null);
    const [isComposerExpanded, setIsComposerExpanded] = useState(false);

    const resizeComposerTextarea = useCallback(() => {
        const el = composerTextareaRef.current;
        if (!el) return;
        const isSmallViewport = typeof window !== 'undefined' && window.innerWidth <= 768;
        const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
        const maxHeight = isSmallViewport
            ? Math.min(240, Math.round(viewportH * 0.34))
            : Math.min(360, Math.round(viewportH * 0.45));

        // Empty state: clear inline height completely so pure rem CSS locks exact 48px (3rem) pill
        if (!el.value) {
            el.style.height = '';
            el.style.overflowY = 'hidden';
            setIsComposerExpanded((prev) => (prev ? false : prev));
            return;
        }

        const computed = typeof window !== 'undefined' ? window.getComputedStyle(el) : null;
        const lineHeight = parseFloat(computed?.lineHeight || '') || 22;

        el.style.height = '0px';
        const scrollH = el.scrollHeight;
        const isMultiLine = el.value.includes('\n') || scrollH > lineHeight * 1.45;

        if (!isMultiLine) {
            el.style.height = '';
            el.style.overflowY = 'hidden';
            setIsComposerExpanded((prev) => (prev ? false : prev));
            return;
        }

        const minExpandedHeight = Math.ceil(lineHeight * 2);
        const nextHeight = Math.max(minExpandedHeight, Math.min(scrollH, maxHeight));
        el.style.height = `${nextHeight}px`;
        el.style.overflowY = scrollH > maxHeight ? 'auto' : 'hidden';
        setIsComposerExpanded((prev) => (prev ? prev : true));
    }, []);

    useLayoutEffect(() => {
        resizeComposerTextarea();
    }, [messageText, currentChannel, canCreatePostInPortal, isMobileView, loading, portal?._id, resizeComposerTextarea]);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        window.addEventListener('resize', resizeComposerTextarea);
        return () => window.removeEventListener('resize', resizeComposerTextarea);
    }, [resizeComposerTextarea]);

    // Toggle handler for the plus button (opens downward)
    const handlePlusToggle = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        setShowPlusMenu(prev => {
            if (!prev) {
                if (plusButtonRef.current) {
                    const rect = plusButtonRef.current.getBoundingClientRect();
                    setMenuPosition({
                        top: rect.bottom + 8, // Opens downward
                        left: rect.left,
                    });
                }
            }
            return !prev;
        });
    }, []);

    useEffect(() => {
        if (!showPlusMenu) return;
        let active = true;

        const updatePosition = () => {
            if (plusButtonRef.current) {
                const rect = plusButtonRef.current.getBoundingClientRect();
                setMenuPosition({
                    top: rect.bottom + 8,
                    left: rect.left,
                });
            }
        };

        const handleClickOutside = (event) => {
            if (!active) return;
            const clickedMenu = event.target.closest('.plus-menu') || event.target.closest('.portal-plus-menu-portal');
            const clickedButton = event.target.closest('.upload-btn');
            if (!clickedMenu && !clickedButton) {
                setShowPlusMenu(false);
            }
        };

        const timer = setTimeout(() => {
            if (active) {
                document.addEventListener('click', handleClickOutside);
                document.addEventListener('touchstart', handleClickOutside);
            }
        }, 0);

        window.addEventListener('scroll', updatePosition, true);
        window.addEventListener('resize', updatePosition);

        return () => {
            active = false;
            clearTimeout(timer);
            document.removeEventListener('click', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
            window.removeEventListener('scroll', updatePosition, true);
            window.removeEventListener('resize', updatePosition);
        };
    }, [showPlusMenu]);

    useEffect(() => {
        return () => {
            setShowPlusMenu(false);
        };
    }, []);

    useEffect(() => {
        setShowPlusMenu(false);
    }, [currentChannel, id]);

    useEffect(() => {
        if (location.state?.quotedPost) {
            setQuotedPost(location.state.quotedPost);
            if (location.state.selectedChannelId) {
                setCurrentChannel(location.state.selectedChannelId);
            }
            if (closeSidebar) closeSidebar();
            if (setMobileChannelOpen) setMobileChannelOpen(true);
            // Clean up state to prevent re-triggering on manual refresh
            navigate(location.pathname + location.search, { replace: true, state: {} });
        }
    }, [location.state, id]);

    // External Share Target ("Farklı uygulamada paylaş") -> Auto-populate selected Portal & Channel composer
    useEffect(() => {
        let isSubscribed = true;

        const applyPendingChannelShare = async () => {
            const pending = window.__oxypacePendingChannelShare;
            if (!pending || !pending.payload) return;
            if (pending.portalId && String(pending.portalId) !== String(id)) return;

            // Consume immediately so it only runs once
            window.__oxypacePendingChannelShare = null;
            const payload = pending.payload;

            if (pending.channelId) {
                setCurrentChannel(pending.channelId);
            }
            if (closeSidebar) closeSidebar();
            if (setMobileChannelOpen) setMobileChannelOpen(true);

            // 1. Shared Text / Link / Subject
            const incomingText = (payload.text || payload.subject || '').trim();
            if (incomingText && isSubscribed) {
                setMessageText((prev) => (prev ? `${prev}\n${incomingText}` : incomingText));
            }

            // 2. Shared Files (Images, Videos, GIFs, PDFs, Large/Long Media)
            if (Array.isArray(payload.files) && payload.files.length > 0) {
                const decodeBase64ToBytes = (b64) => {
                    const byteChars = atob(b64);
                    const bytes = new Uint8Array(byteChars.length);
                    for (let i = 0; i < byteChars.length; i++) {
                        bytes[i] = byteChars.charCodeAt(i);
                    }
                    return bytes;
                };

                const readLargeSharedFileInChunks = async (filePath, mime) => {
                    const chunkParts = [];
                    let offset = 0;
                    const chunkLen = 2 * 1024 * 1024; // 2MB chunks
                    for (let guard = 0; guard < 1200; guard++) {
                        const res = await ShareTargetManager.readSharedFileChunk({
                            path: filePath,
                            offset,
                            length: chunkLen,
                        });
                        if (res?.data && res.bytesRead > 0) {
                            chunkParts.push(decodeBase64ToBytes(res.data));
                            offset += res.bytesRead;
                        }
                        if (!res || res.eof || !res.bytesRead) {
                            break;
                        }
                    }
                    if (chunkParts.length === 0) return null;
                    return new Blob(chunkParts, { type: mime || 'application/octet-stream' });
                };

                const hasLargeFile = payload.files.some((f) => !f.base64 && Number(f.size || 0) > 5 * 1024 * 1024);
                if (hasLargeFile && isSubscribed) {
                    triggerToast('Paylaşılan dosya hazırlanıyor...', 'info');
                }

                const convertedFiles = [];
                for (const f of payload.files) {
                    try {
                        let fileBlob = null;
                        const mime = f.mimeType || 'application/octet-stream';
                        if (f.base64) {
                            fileBlob = new Blob([decodeBase64ToBytes(f.base64)], { type: mime });
                        } else if (f.webPath || f.path) {
                            const candidateUrls = [];
                            if (f.webPath) candidateUrls.push(f.webPath);
                            if (f.path && typeof Capacitor?.convertFileSrc === 'function') {
                                const converted = Capacitor.convertFileSrc(f.path);
                                if (converted && !candidateUrls.includes(converted)) {
                                    candidateUrls.push(converted);
                                }
                            }
                            for (const url of candidateUrls) {
                                try {
                                    const res = await fetch(url);
                                    if (res.ok) {
                                        const blob = await res.blob();
                                        if (blob && blob.size > 0) {
                                            fileBlob = blob;
                                            break;
                                        }
                                    }
                                } catch (_) {
                                    // Try next candidate URL or chunked fallback
                                }
                            }
                            // Guaranteed native chunk-stream fallback for arbitrarily large/long videos & files
                            if (!fileBlob && f.path && Capacitor.isNativePlatform()) {
                                fileBlob = await readLargeSharedFileInChunks(f.path, mime);
                            }
                        }
                        if (fileBlob && fileBlob.size > 0) {
                            const newFile = new File([fileBlob], f.name || 'shared_file', {
                                type: mime || fileBlob.type || 'application/octet-stream'
                            });
                            convertedFiles.push(newFile);
                        }
                    } catch (err) {
                        console.error('Error loading shared file into portal composer:', f?.name, err);
                    }
                }

                if (convertedFiles.length > 0 && isSubscribed) {
                    setAttachmentDrafts((prev) => {
                        const { nextDrafts, warnings } = appendAttachmentDrafts(prev, convertedFiles);
                        if (warnings.length > 0) {
                            triggerToast(warnings[0], 'warning');
                        }
                        return nextDrafts;
                    });
                    setShowPlusMenu(false);
                }
            } else if (incomingText && isSubscribed) {
                // Auto-detected YouTube links in messageText will automatically show in ComposerAttachmentTray
                setShowPlusMenu(false);
            }

            if (location.state?.sharedTrigger) {
                navigate(location.pathname + location.search, { replace: true, state: {} });
            }
        };

        applyPendingChannelShare();

        const handleShareEvent = () => {
            applyPendingChannelShare();
        };
        window.addEventListener('oxypace:apply_shared_to_channel', handleShareEvent);
        return () => {
            isSubscribed = false;
            window.removeEventListener('oxypace:apply_shared_to_channel', handleShareEvent);
        };
    }, [id, location.state?.sharedTrigger]);

    const activeChannelObj = portal?.channels?.find((c) => String(c._id) === String(currentChannel));
    const portalRef = useRef(portal);
    const activeChannelObjRef = useRef(activeChannelObj);
    portalRef.current = portal;
    activeChannelObjRef.current = activeChannelObj;
    const isImageChannel = activeChannelObj?.type === 'image';
    const isVoiceChannel = activeChannelObj?.type === 'voice' || activeChannelObj?.type === 'conference';
    const isVoiceChannelActive = isVoiceChannel && (!isMobileView || mobileChannelOpen);

    useEffect(() => {
        if (portal?.channels && Array.isArray(portal.channels)) {
            setChannelPostCounts((prev) => {
                const next = { ...prev };
                portal.channels.forEach((ch) => {
                    const idStr = String(ch._id);
                    if (ch.postCount !== undefined) {
                        next[idStr] = ch.postCount;
                    }
                });
                return next;
            });
        }
    }, [portal?.channels]);

    // --- SOCKET ROOM MANAGEMENT ---
    useEffect(() => {
        if (!socket || !connected || !id) return;

        const joinRooms = () => {
            socket.emit('join_portal', id);
            socket.emit('get_online_users');
            if (currentChannel) {
                socket.emit('join_channel', currentChannel);
            }
        };

        joinRooms();
        socket.on('connect', joinRooms);

        // --- STRICT CONTEXT FILTERING ---
        // We listen here (within the component lifecycle) instead of globally
        // to ensure we only process events meant for THIS specific portal/channel.

        const handleNewPost = (newPost) => {
            // BEGİNSE: The "Doorman" check
            const latestPortal = portalRef.current;
            const latestChannelObj = activeChannelObjRef.current;
            const newPostPortalId = newPost.portal?._id || newPost.portal;
            const newPostChannelId = newPost.channel?._id || newPost.channel;
            const isTargetPortal = String(newPostPortalId) === String(id);
            const isOnlyChannel = latestPortal?.channels?.length === 1;
            const firstCh = latestPortal?.channels?.[0];
            const isPrimaryChannel = Boolean(firstCh && String(currentChannel) === String(firstCh._id));
            const normCh = String(newPostChannelId || 'general').toLowerCase();
            const isTargetChannel = String(newPostChannelId) === String(currentChannel) ||
                (String(newPostChannelId || 'general') === String(currentChannel || 'general')) ||
                isOnlyChannel ||
                (isPrimaryChannel && (normCh === 'general' || normCh === 'genel' || normCh === String(firstCh.name || '').toLowerCase() || String(newPostChannelId) === String(firstCh._id))) ||
                (latestChannelObj && (String(newPostChannelId) === String(latestChannelObj.name) || String(newPostChannelId) === String(latestChannelObj._id)));

            if (isTargetPortal && isTargetChannel) {
                console.log('✅ Realtime Post Accepted for this view');
                const postAuthorId = newPost.author?._id || newPost.author?.id || newPost.author;
                if (String(postAuthorId) !== String(user?._id)) {
                    const chKey = String(currentChannel);
                    setChannelPostCounts((prev) => ({
                        ...prev,
                        [chKey]: (prev[chKey] !== undefined ? prev[chKey] : (latestChannelObj?.postCount || 0)) + 1
                    }));
                }
                setPosts((prev) => {
                    if (prev.some(p => p._id === newPost._id)) return prev;

                    // Stitch deeply populated quotedPost from existing feed or state to avoid 'Yükleniyor...'
                    const qId = newPost.quotedPost && (typeof newPost.quotedPost === 'string' ? newPost.quotedPost : newPost.quotedPost._id);
                    if (qId) {
                        const existingQuoted = prev.find(p => p._id === qId);
                        if (existingQuoted && typeof existingQuoted === 'object' && existingQuoted.author) {
                            newPost.quotedPost = existingQuoted;
                        } else if (quotedPost && qId === quotedPost._id) {
                            newPost.quotedPost = quotedPost;
                        }
                    }

                    return [newPost, ...prev];
                });
                patchCachedPost('created', newPost);
            } else {
                console.log('🚫 Realtime Post Rejected: Wrong context', {
                    postPortal: newPostPortalId,
                    currentPortal: id,
                    postChannel: newPostChannelId,
                    currentChannel: currentChannel
                });
            }
        };

        const handleUpdatePost = (updatedPost) => {
            const updatedPortalId = updatedPost.portal?._id || updatedPost.portal;
            const isTargetPortal = !updatedPortalId || String(updatedPortalId) === String(id);
            if (isTargetPortal) {
                setPosts((prev) => prev.map(p => String(p._id) === String(updatedPost._id) ? updatedPost : p));
                patchCachedPost('updated', updatedPost);
            }
        };

        const handleRealtimePostDeleted = ({ postId, portalId }) => {
            if (!portalId || String(portalId) === String(id)) {
                if (postId) {
                    setPosts((prev) => prev.filter(p => String(p._id) !== String(postId)));
                    patchCachedPost('deleted', postId);
                }
            }
        };

        const handleUserStatusChange = ({ userId, status, lastActive }) => {
            if (status === 'offline') {
                setPortalTypingUsers((prev) => prev.filter((u) => String(u.userId) !== String(userId)));
            }
            // Skip cloning large portal member arrays when MembersSidebar is closed (ChannelSidebar uses OnlineUsersContext)
            if (!showMembersRef.current) return;
            setPortal((prev) => {
                if (!prev) return prev;
                const activeTime = lastActive || new Date();
                let changed = false;

                // Update owner lastActive if matched
                let updatedOwner = prev.owner;
                if (prev.owner) {
                    const ownerId = prev.owner._id || prev.owner.id || prev.owner;
                    if (String(ownerId) === String(userId) && typeof prev.owner === 'object') {
                        updatedOwner = { ...prev.owner, lastActive: activeTime };
                        changed = true;
                    }
                }

                // Update admins lastActive if matched
                let updatedAdmins = prev.admins;
                if (Array.isArray(prev.admins)) {
                    updatedAdmins = prev.admins.map(admin => {
                        const adminId = admin._id || admin.id || admin;
                        if (String(adminId) === String(userId) && typeof admin === 'object' && admin !== null) {
                            changed = true;
                            return { ...admin, lastActive: activeTime };
                        }
                        return admin;
                    });
                }

                // Update members lastActive if matched
                let updatedMembers = prev.members;
                if (Array.isArray(prev.members)) {
                    updatedMembers = prev.members.map((member) => {
                        const memberId = member._id || member.id || member;
                        if (String(memberId) === String(userId) && typeof member === 'object' && member !== null) {
                            changed = true;
                            return { ...member, lastActive: activeTime };
                        }
                        return member;
                    });
                }

                if (!changed) return prev;
                return { ...prev, owner: updatedOwner, admins: updatedAdmins, members: updatedMembers };
            });
        };

        const handlePortalTypingUpdate = ({ userId, username, displayName, avatar, isTyping }) => {
            if (String(userId) === String(user?._id)) return;
            setPortalTypingUsers((prev) => {
                if (isTyping) {
                    if (prev.some((u) => String(u.userId) === String(userId))) return prev;
                    return [...prev, { userId, username, displayName, avatar }];
                } else {
                    return prev.filter((u) => String(u.userId) !== String(userId));
                }
            });
        };

        const handlePortalUpdatedRealtime = (portalPayload) => {
            if (!portalPayload?._id || String(portalPayload._id) !== String(id)) return;
            const nowMs = Date.now();
            const cleanPayload = { ...portalPayload };
            if (Array.isArray(cleanPayload.alerts)) {
                cleanPayload.alerts = cleanPayload.alerts.filter(
                    (a) => a && a.isActive !== false && a.expiresAt && new Date(a.expiresAt).getTime() > nowMs
                );
            }
            setPortal((prev) => {
                if (!prev) return cleanPayload;
                const merged = {
                    ...prev,
                    ...cleanPayload,
                    channels: Array.isArray(cleanPayload.channels) && cleanPayload.channels.length > 0
                        ? cleanPayload.channels
                        : prev.channels,
                };
                setCached(`oxypace_portal_cache_${id}`, merged, { session: true, local: true });
                return merged;
            });
            setPosts((prev) => prev.map((p) => {
                const pPortalId = p.portal?._id || p.portal;
                if (String(pPortalId) === String(portalPayload._id) && typeof p.portal === 'object' && p.portal !== null) {
                    return {
                        ...p,
                        portal: {
                            ...p.portal,
                            ...(portalPayload.name !== undefined ? { name: portalPayload.name } : {}),
                            ...(portalPayload.avatar !== undefined ? { avatar: portalPayload.avatar } : {}),
                            ...(portalPayload.lowResAvatar !== undefined ? { lowResAvatar: portalPayload.lowResAvatar } : {}),
                        }
                    };
                }
                return p;
            }));
        };

        const handleUserUpdatedRealtime = (userPayload) => {
            const targetUid = userPayload?._id;
            if (!targetUid) return;
            const targetUidStr = String(targetUid);

            setPosts((prev) => prev.map((p) => {
                const authorId = p.author?._id || p.author?.id || p.author;
                if (String(authorId) === targetUidStr && typeof p.author === 'object' && p.author !== null) {
                    return {
                        ...p,
                        author: {
                            ...p.author,
                            ...(userPayload.username ? { username: userPayload.username } : {}),
                            profile: {
                                ...(p.author.profile || {}),
                                ...(userPayload.profile || {}),
                            }
                        }
                    };
                }
                return p;
            }));

            setPortal((prev) => {
                if (!prev) return prev;
                const patchPerson = (person) => {
                    if (!person || typeof person !== 'object') return person;
                    const pid = person._id || person.id;
                    if (String(pid) !== targetUidStr) return person;
                    return {
                        ...person,
                        ...(userPayload.username ? { username: userPayload.username } : {}),
                        profile: {
                            ...(person.profile || {}),
                            ...(userPayload.profile || {}),
                        }
                    };
                };
                return {
                    ...prev,
                    owner: patchPerson(prev.owner),
                    admins: Array.isArray(prev.admins) ? prev.admins.map(patchPerson) : prev.admins,
                    members: Array.isArray(prev.members) ? prev.members.map(patchPerson) : prev.members,
                };
            });
        };

        const onLocalPortalUpdated = (e) => handlePortalUpdatedRealtime(e.detail);
        const onLocalUserUpdated = (e) => handleUserUpdatedRealtime(e.detail);

        socket.on('post:created', handleNewPost);
        socket.on('post:updated', handleUpdatePost);
        socket.on('post:deleted', handleRealtimePostDeleted);
        socket.on('user_status_change', handleUserStatusChange);
        socket.on('portal_typing_update', handlePortalTypingUpdate);
        window.addEventListener('oxypace:portal_updated', onLocalPortalUpdated);
        window.addEventListener('oxypace:user_updated', onLocalUserUpdated);

        return () => {
            socket.off('connect', joinRooms);
            if (currentChannel) {
                socket.emit('leave_channel', currentChannel);
            }
            socket.emit('leave_portal', id);
            socket.off('post:created', handleNewPost);
            socket.off('post:updated', handleUpdatePost);
            socket.off('post:deleted', handleRealtimePostDeleted);
            socket.off('user_status_change', handleUserStatusChange);
            socket.off('portal_typing_update', handlePortalTypingUpdate);
            window.removeEventListener('oxypace:portal_updated', onLocalPortalUpdated);
            window.removeEventListener('oxypace:user_updated', onLocalUserUpdated);
        };
    }, [socket, connected, id, currentChannel, user?._id, setPosts]);




    // Scroll To Top Logic - 0 re-renders during scroll via imperative SVG strokeDashoffset ref
    const SCROLL_RING_RADIUS = 20;
    const SCROLL_RING_CIRCUMFERENCE = 2 * Math.PI * SCROLL_RING_RADIUS;
    const [showScrollTop, setShowScrollTop] = useState(false);
    const scrollProgressCircleRef = useRef(null);
    const feedRef = useRef(null);
    const scrollRafRef = useRef(null);
    const animationFrameRef = useRef(null);

    const handleScroll = useCallback((e) => {
        const el = e.target;
        if (scrollRafRef.current) return;

        scrollRafRef.current = requestAnimationFrame(() => {
            scrollRafRef.current = null;
            const scrollTop = el.scrollTop;
            const shouldShow = scrollTop > 300;
            setShowScrollTop(prev => prev !== shouldShow ? shouldShow : prev);

            const scrollHeight = el.scrollHeight - el.clientHeight;
            if (scrollHeight > 0 && scrollProgressCircleRef.current) {
                const ratio = Math.min(1, Math.max(0, scrollTop / scrollHeight));
                scrollProgressCircleRef.current.style.strokeDashoffset = String(
                    SCROLL_RING_CIRCUMFERENCE * (1 - ratio)
                );
            }
        });
    }, [SCROLL_RING_CIRCUMFERENCE]);

    // 100% Guaranteed High-Performance 60-120 FPS Eased Scroll To Top
    const scrollToTop = useCallback((e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }

        // Cancel any previous running animation
        if (animationFrameRef.current) {
            cancelAnimationFrame(animationFrameRef.current);
        }

        const el = feedRef.current || document.querySelector('.discord-feed') || document.querySelector('.portal-feed-container');
        if (!el) {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }

        const startTop = el.scrollTop;
        if (startTop <= 0) return;

        const duration = 800; // 800ms ultra smooth
        const startTime = performance.now();

        // Quintic Out Easing Curve - extremely smooth deceleration
        const easeOutQuint = (t) => 1 - Math.pow(1 - t, 5);

        const animateScroll = (currentTime) => {
            const elapsed = currentTime - startTime;
            const progress = Math.min(elapsed / duration, 1);
            const ease = easeOutQuint(progress);

            el.scrollTop = Math.round(startTop * (1 - ease));

            if (progress < 1) {
                animationFrameRef.current = requestAnimationFrame(animateScroll);
            } else {
                el.scrollTop = 0;
                animationFrameRef.current = null;
            }
        };

        animationFrameRef.current = requestAnimationFrame(animateScroll);
    }, []);

    // Listen to sidebar/header scroll top event & heal channel data if missing
    useEffect(() => {
        const handleScrollTopEvent = () => {
            scrollToTop();
            if (!portal || !Array.isArray(portal.channels) || portal.channels.length === 0) {
                fetchPortalData();
            }
        };
        window.addEventListener('oxypace:scroll_portal_top', handleScrollTopEvent);
        return () => window.removeEventListener('oxypace:scroll_portal_top', handleScrollTopEvent);
    }, [scrollToTop, portal?._id, portal?.channels?.length]);

    const clearChannelQueryParams = useCallback(() => {
        if (searchParams.has('channel') || searchParams.has('joinVoice')) {
            const nextParams = new URLSearchParams(searchParams);
            nextParams.delete('channel');
            nextParams.delete('joinVoice');
            setSearchParams(nextParams, { replace: true });
        }
    }, [searchParams, setSearchParams]);

    const handleMobileBackToPortalMenu = useCallback(() => {
        explicitMobileBackRef.current = true;
        pendingReturnCtxRef.current = null;
        isRestoringReturnScrollRef.current = false;
        preservedTailChannelRef.current = null;
        shouldPreserveLoadedTailRef.current = false;
        clearFeedReturnContext();
        clearChannelQueryParams();
        if (setMobileChannelOpen) {
            setMobileChannelOpen(false);
        }
    }, [clearChannelQueryParams, setMobileChannelOpen]);

    const handleChannelSelect = (channelId) => {
        explicitMobileBackRef.current = false;
        pendingReturnCtxRef.current = null;
        isRestoringReturnScrollRef.current = false;
        preservedTailChannelRef.current = null;
        shouldPreserveLoadedTailRef.current = false;
        clearFeedReturnContext();
        clearChannelQueryParams();
        setCurrentChannel(channelId);
        setShowScrollTop(false); // Reset scroll button when changing channels
        if (isMobileView) {
            closeSidebar();
            setMobileChannelOpen(true); // Go to fullscreen feed mode
        }
    };

    // Guard against Android WebView / browser fullscreen exit kicking connected users back to the portal channel menu
    useEffect(() => {
        const isCurrentVoiceConnected = Boolean(
            isVoiceChannel &&
            activeRoom &&
            String(activeRoom.portalId) === String(id) &&
            String(activeRoom.channelId) === String(currentChannel)
        );
        const restoreLiveRoomOnFsExit = () => {
            const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;
            if (!fsEl && isCurrentVoiceConnected && !explicitMobileBackRef.current) {
                closeSidebar?.();
                setMobileChannelOpen?.(true);
            }
        };
        document.addEventListener('fullscreenchange', restoreLiveRoomOnFsExit);
        document.addEventListener('webkitfullscreenchange', restoreLiveRoomOnFsExit);
        return () => {
            document.removeEventListener('fullscreenchange', restoreLiveRoomOnFsExit);
            document.removeEventListener('webkitfullscreenchange', restoreLiveRoomOnFsExit);
        };
    }, [isVoiceChannel, activeRoom, id, currentChannel, closeSidebar, setMobileChannelOpen]);

    const triggerToast = useCallback((message, type = 'info') => {
        setToast({ show: true, message, type });
        setTimeout(() => setToast(prev => ({ ...prev, show: false })), 4000);
    }, []);

    // Composer helpers for gallery, camera studio, audio recorder, files & folders (YouTube links are auto-detected)
    const appendComposerFiles = useCallback((files, extra = {}) => {
        if (!files || files.length === 0) return;
        setAttachmentDrafts((prev) => {
            const { nextDrafts, warnings } = appendAttachmentDrafts(prev, files, {
                extra,
                imagesOnly: isImageChannel,
            });
            if (warnings.length > 0) {
                triggerToast(warnings[0], 'warning');
            }
            return nextDrafts;
        });
    }, [isImageChannel, triggerToast]);

    const handleGallerySelect = async (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        if (files.length === 0) return;
        try {
            const normalized = await normalizeImageFilesForBrowser(files);
            appendComposerFiles(normalized);
        } catch (err) {
            console.error('HEIC conversion failed:', err);
            triggerToast(err?.message || 'HEIC görseli dönüştürülemedi.', 'error');
        }
        setShowPlusMenu(false);
    };

    const handleCameraCapture = (file) => {
        if (!file) return;
        appendComposerFiles([file]);
    };

    const handleAudioAttach = (file, meta = {}) => {
        if (!file) return;
        appendComposerFiles([file], meta);
    };

    const handlePickerFilesSelected = (files) => {
        if (!files || files.length === 0) return;
        appendComposerFiles(files);
    };

    const handleFolderPackaged = (packaged) => {
        try {
            const draft = createFolderDraftFromPackage(packaged);
            if (!draft) return;
            setAttachmentDrafts((prev) => {
                if (prev.length >= 15) {
                    revokeAttachmentDraft(draft);
                    triggerToast('Bir gönderiye en fazla 15 dosya veya içerik eklenebilir.', 'warning');
                    return prev;
                }
                return [...prev, draft];
            });
        } catch (err) {
            triggerToast(err?.message || 'Klasör eklenemedi.', 'error');
        }
    };

    const handleRemoveAttachmentDraft = (draftId) => {
        setAttachmentDrafts((prev) => {
            const target = prev.find((d) => d.id === draftId);
            if (target) revokeAttachmentDraft(target);
            return prev.filter((d) => d.id !== draftId);
        });
    };

    const handleUpdateAttachmentDraft = (draftId, nextFile) => {
        if (!nextFile) return;
        setAttachmentDrafts((prev) =>
            prev.map((d) => {
                if (d.id !== draftId) return d;
                revokeAttachmentDraft(d);
                return {
                    ...d,
                    file: nextFile,
                    previewUrl: URL.createObjectURL(nextFile),
                    name: nextFile.name || d.name,
                    size: nextFile.size || d.size,
                    mimeType: nextFile.type || d.mimeType,
                };
            })
        );
    };

    const handleClearAttachmentDrafts = () => {
        setAttachmentDrafts((prev) => {
            prev.forEach(revokeAttachmentDraft);
            return [];
        });
    };

    const handleComposerPaste = useCallback((e) => {
        if (!canCreatePostInPortal || isGhost || isTanitimPortal || uploadLoading || e.defaultPrevented) return;
        const files = extractClipboardImageFiles(e.clipboardData);
        if (files.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            appendComposerFiles(files);
            setShowPlusMenu(false);
        }
    }, [appendComposerFiles, canCreatePostInPortal, isGhost, isTanitimPortal, uploadLoading]);

    useEffect(() => {
        if (!canCreatePostInPortal || isGhost || isTanitimPortal || isVoiceChannelActive) return undefined;
        const onWindowPaste = (e) => {
            if (e.defaultPrevented) return;
            const active = document.activeElement;
            if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) {
                if (!active.closest?.('.channel-input-area')) return;
            }
            handleComposerPaste(e);
        };
        window.addEventListener('paste', onWindowPaste);
        return () => window.removeEventListener('paste', onWindowPaste);
    }, [canCreatePostInPortal, handleComposerPaste, isGhost, isTanitimPortal, isVoiceChannelActive]);

    const handleManualClipboardPaste = async () => {
        setShowPlusMenu(false);
        if (uploadLoading) return;
        const { files, error: clipErr } = await readClipboardImageFiles();
        if (files.length > 0) {
            appendComposerFiles(files);
        } else if (clipErr) {
            triggerToast(clipErr, 'warning');
        }
    };

    // Typing Indicator Persistence logic
    useEffect(() => {
        if (isGhost) return;
        if (!socket || !id) return;

        if (messageText.trim().length > 0 || attachmentDrafts.length > 0) {
            if (!isTypingSent) {
                setIsTypingSent(true);
                socket.emit('portal_typing', { portalId: id, isTyping: true });
            }
        } else {
            if (isTypingSent) {
                socket.emit('portal_typing', { portalId: id, isTyping: false });
                setIsTypingSent(false);
            }
        }
    }, [messageText, attachmentDrafts, id, socket, isTypingSent, isGhost]);

    useEffect(() => {
        return () => {
            if (!isGhost && socket && id && isTypingSent) {
                socket.emit('portal_typing', { portalId: id, isTyping: false });
            }
        };
    }, [id, socket, isTypingSent, isGhost]);

    const handleCancelPostUpload = useCallback((targetTempId = null) => {
        const active = activePostUploadRef.current;
        const uploadKey = `portal-${id}`;
        const effectiveTempId = targetTempId || active?.tempId || null;

        if (active && (!targetTempId || String(active.tempId) === String(targetTempId))) {
            active.cancelled = true;
            try { active.controller?.abort(); } catch (_) {}
            activePostUploadRef.current = null;
        }

        useUploadStore.getState().cancelUpload(uploadKey);

        if (effectiveTempId) {
            setPosts((currentPosts) => currentPosts.filter((p) => String(p._id) !== String(effectiveTempId)));
        } else {
            setPosts((currentPosts) => currentPosts.filter((p) => !p.isOptimistic));
        }

        const ch = active?.channel || currentChannel;
        if (ch) {
            const chKey = String(ch);
            setChannelPostCounts((prev) => ({
                ...prev,
                [chKey]: Math.max(0, (prev[chKey] || 1) - 1),
            }));
        }

        if (active?.currentData) {
            setMessageText((prev) => prev || active.currentData.content || '');
            setAttachmentDrafts((prev) => (prev.length > 0 ? prev : (active.currentData.drafts || [])));
            if (active.currentData.quotedPost) {
                setQuotedPost((prev) => prev || active.currentData.quotedPost);
            }
        }

        setUploadLoading(false);
        setUploadPercentage(0);
        triggerToast('Gönderi paylaşımı iptal edildi.', 'info');
    }, [id, currentChannel, triggerToast]);

    const handleSendMessage = async () => {
        if (isGhost) {
            triggerToast('Hayalet Modu: Salt okunur izleme modundasınız. Gönderi paylaşılamaz.', 'error');
            return;
        }
        const hasText = messageText.trim().length > 0;
        const hasAttachments = attachmentDrafts.length > 0;

        if (!hasText && !hasAttachments) return;

        // Clear typing indicator instantly on send
        if (socket && id) {
            socket.emit('portal_typing', { portalId: id, isTyping: false });
        }
        setIsTypingSent(false);

        const currentData = {
            content: messageText,
            drafts: [...attachmentDrafts],
            detectedYouTube,
            quotedPost,
        };

        // 1. Optimistic Update
        const tempId = `temp-${Date.now()}`;
        const controller = new AbortController();
        activePostUploadRef.current = {
            tempId,
            controller,
            channel: currentChannel,
            currentData,
            cancelled: false,
        };

        const optimisticVisual = buildOptimisticPostMedia(currentData.drafts, currentData.detectedYouTube);
        const optimisticPost = {
            _id: tempId,
            content: currentData.content,
            media: optimisticVisual.media,
            mediaType: optimisticVisual.mediaType || 'none',
            attachments: optimisticVisual.attachments || [],
            author: user,
            createdAt: new Date().toISOString(),
            likes: [],
            likeCount: 0,
            isOptimistic: true,
            quotedPost: currentData.quotedPost,
            isProcessing: optimisticVisual.isVideoUpload,
            processingProgress: 0,
            estimatedTime: optimisticVisual.isVideoUpload ? 'Hesaplanıyor...' : '',
        };

        setPosts((current) => [optimisticPost, ...current]);
        if (currentChannel) {
            const chKey = String(currentChannel);
            setChannelPostCounts((prev) => ({
                ...prev,
                [chKey]: (prev[chKey] !== undefined ? prev[chKey] : (activeChannelObj?.postCount || 0)) + 1,
            }));
        }

        // Clear composer immediately without revoking preview blobs needed by optimistic card
        setMessageText('');
        setAttachmentDrafts([]);
        setShowPlusMenu(false);
        setUploadLoading(true);
        setUploadPercentage(0);

        try {
            const prepared = await prepareAndUploadPostAttachments({
                drafts: currentData.drafts,
                uploadFileFn: uploadFile,
                targetId: id,
                hasAutoYouTube: Boolean(currentData.detectedYouTube),
                signal: controller.signal,
                onProgress: (progress) => {
                    if (controller.signal.aborted) return;
                    setUploadPercentage(progress);
                    setPosts((current) =>
                        current.map((p) => (String(p._id) === String(tempId) ? { ...p, uploadProgress: progress } : p))
                    );
                },
            });

            if (controller.signal.aborted) {
                return;
            }

            if (prepared.mode === 'video') {
                useUploadStore.getState().startVideoUpload({
                    file: prepared.primaryVideoFile,
                    portalId: id,
                    channel: currentChannel,
                    content: currentData.content,
                    quotedPostId: currentData.quotedPost?._id,
                    extraAttachments: prepared.extraAttachments,
                    onFinish: (err, createdPost) => {
                        const wasCancelled = Boolean(err?.isCancelled || activePostUploadRef.current?.cancelled);
                        if (activePostUploadRef.current?.tempId === tempId) {
                            activePostUploadRef.current = null;
                        }
                        if (wasCancelled) {
                            return;
                        }
                        currentData.drafts.forEach(revokeAttachmentDraft);
                        if (err) {
                            setPosts((currentPosts) => currentPosts.filter((p) => String(p._id) !== String(tempId)));
                            if (currentChannel) {
                                const chKey = String(currentChannel);
                                setChannelPostCounts((prev) => ({
                                    ...prev,
                                    [chKey]: Math.max(0, (prev[chKey] || 1) - 1),
                                }));
                            }
                            triggerToast('Video yükleme başarısız oldu.', 'error');
                        } else if (createdPost) {
                            const tempStrId = String(tempId);
                            setPosts((currentPosts) => {
                                const responseId = String(createdPost._id);
                                const alreadyExists = currentPosts.some((p) => String(p._id) === responseId);
                                if (alreadyExists) {
                                    return currentPosts.filter((p) => String(p._id) !== tempStrId);
                                }
                                return currentPosts.map((p) => {
                                    if (String(p._id) === tempStrId) {
                                        const backendPost = createdPost;
                                        const bqId = backendPost.quotedPost && (typeof backendPost.quotedPost === 'string' ? backendPost.quotedPost : backendPost.quotedPost._id);
                                        if (bqId && p.quotedPost && bqId === p.quotedPost._id) {
                                            backendPost.quotedPost = p.quotedPost;
                                        }
                                        return backendPost;
                                    }
                                    return p;
                                });
                            });
                        }
                    },
                });

                setUploadLoading(false);
                setQuotedPost(null);
                return;
            }

            const postData = {
                content: currentData.content,
                portalId: id,
                channel: currentChannel,
                quotedPostId: currentData.quotedPost?._id,
                ...prepared.payloadFields,
            };

            const res = await axios.post('/api/posts', postData, { signal: controller.signal });
            if (activePostUploadRef.current?.tempId === tempId) {
                activePostUploadRef.current = null;
            }
            setQuotedPost(null);
            currentData.drafts.forEach(revokeAttachmentDraft);

            const tempStrId = String(tempId);
            setPosts((currentPosts) => {
                const responseId = String(res.data._id);
                const alreadyExists = currentPosts.some((p) => String(p._id) === responseId);
                if (alreadyExists) {
                    return currentPosts.filter((p) => String(p._id) !== tempStrId);
                }
                return currentPosts.map((p) => {
                    if (String(p._id) === tempStrId) {
                        const backendPost = res.data;
                        const bqId = backendPost.quotedPost && (typeof backendPost.quotedPost === 'string' ? backendPost.quotedPost : backendPost.quotedPost._id);
                        if (bqId && p.quotedPost && bqId === p.quotedPost._id) {
                            backendPost.quotedPost = p.quotedPost;
                        }
                        return backendPost;
                    }
                    return p;
                });
            });
            if (res?.data?._id) {
                patchCachedPost('created', res.data);
            }
        } catch (err) {
            const isCancelled = axios.isCancel(err) || err?.name === 'CanceledError' || err?.name === 'AbortError' || controller.signal.aborted;
            if (activePostUploadRef.current?.tempId === tempId) {
                activePostUploadRef.current = null;
            }
            if (isCancelled) {
                return;
            }
            console.error('Send message failed', err);
            const errorMsg = err.response?.data?.message || err.message;
            triggerToast(errorMsg, 'error');

            setPosts((currentPosts) => currentPosts.filter((p) => String(p._id) !== String(tempId)));
            if (currentChannel) {
                const chKey = String(currentChannel);
                setChannelPostCounts((prev) => ({
                    ...prev,
                    [chKey]: Math.max(0, (prev[chKey] || 1) - 1),
                }));
            }
            setMessageText(currentData.content);
            setAttachmentDrafts(currentData.drafts);
            setQuotedPost(currentData.quotedPost || null);
        } finally {
            setUploadLoading(false);
            setUploadPercentage(0);
        }
    };

    // Edit State
    const [editing, setEditing] = useState(false);
    const [settingsTab, setSettingsTab] = useState('overview');
    const [editLoading, setEditLoading] = useState(false);

    // Native Android Back Button priority handler for Portal modals & mobile channel view
    // Placed AFTER all modal/state declarations (including `editing`) to avoid TDZ errors
    const portalBackStateRef = useRef({});
    portalBackStateRef.current = {
        showCameraModal,
        showAudioPopover,
        showFilePickerModal,
        showPlusMenu,
        showPortalInfo,
        editing,
        showMembers,
        isMobileView,
        mobileChannelOpen,
        userId: user?._id,
        handleMobileBackToPortalMenu,
    };

    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return undefined;
        return registerBackHandler(() => {
            const st = portalBackStateRef.current;
            if (st.showCameraModal) { setShowCameraModal(false); return true; }
            if (st.showAudioPopover) { setShowAudioPopover(false); return true; }
            if (st.showFilePickerModal) { setShowFilePickerModal(false); return true; }
            if (st.showPlusMenu) { setShowPlusMenu(false); return true; }
            if (st.showPortalInfo) { setShowPortalInfo(false); return true; }
            if (st.editing) { setEditing(false); return true; }
            if (st.showMembers) { setShowMembers(false); return true; }
            if (st.isMobileView && st.mobileChannelOpen) {
                // If user came straight here from a DM chat card, let App.jsx navigate(-1) back to chat
                const chatReturn = getInAppChatReturnTarget(st.userId);
                if (chatReturn && window.history.state?.idx > 0) {
                    return false;
                }
                st.handleMobileBackToPortalMenu?.();
                return true;
            }
            // On portal menu (mobileChannelOpen === false), pass through to App.jsx Double-Back-to-Exit
            return false;
        }, 15);
    }, []);
    const [editFormData, setEditFormData] = useState({
        name: '',
        description: '',
        privacy: 'public',
    });
    const avatarInputRef = useRef(null);
    const bannerInputRef = useRef(null);

    const isFetchingPortalRef = useRef(false);

    useEffect(() => {
        if (id && !authLoading) {
            fetchPortalData();
        }
    }, [id, authLoading]);

    // Self-healing guard: If id is active but portal data is missing channels, fetch immediately!
    useEffect(() => {
        if (id && !authLoading && !isFetchingPortalRef.current) {
            if (!portal || !Array.isArray(portal.channels) || portal.channels.length === 0 || String(portal._id) !== String(id)) {
                fetchPortalData();
            }
        }
    }, [id, authLoading, portal?._id, portal?.channels?.length]);

    useEffect(() => {
        if (searchParams.get('openSettings') === 'true') {
            setSettingsTab('overview');
            setEditing(true);
        }
    }, [searchParams]);

    // Track portal visit frequency and update most visited portal in localStorage
    useEffect(() => {
        if (portal && portal._id && portal.name) {
            try {
                const rawVisits = localStorage.getItem('oxypace_portal_visits');
                const visits = rawVisits ? JSON.parse(rawVisits) : {};
                const portalIdStr = String(portal._id);
                const cur = visits[portalIdStr] || { count: 0 };
                visits[portalIdStr] = {
                    id: portalIdStr,
                    name: portal.name,
                    avatar: portal.avatar,
                    count: (cur.count || 0) + 1,
                    lastVisited: Date.now()
                };
                localStorage.setItem('oxypace_portal_visits', JSON.stringify(visits));

                let maxCount = 0;
                let topPortal = null;
                Object.values(visits).forEach(v => {
                    if (v.count > maxCount) {
                        maxCount = v.count;
                        topPortal = v;
                    }
                });
                if (topPortal) {
                    localStorage.setItem('oxypace_top_portal', JSON.stringify({ id: topPortal.id, name: topPortal.name }));
                }
            } catch (_) { }
        }
    }, [portal?._id, portal?.name]);

    useEffect(() => {
        if (!authLoading && portal && String(portal._id) === String(id) && portal.channels && portal.channels.length > 0) {
            // Check if we need to set a default channel (only if currentChannel is null)
            if (!currentChannel) {
                const returnChannelId = pendingReturnCtxRef.current?.channelId;
                if (returnChannelId) {
                    const returnMatched = portal.channels.find(c => String(c._id) === String(returnChannelId));
                    if (returnMatched) {
                        setCurrentChannel(returnMatched._id);
                        return;
                    }
                }
                if (urlChannel) {
                    const matchedChannel = portal.channels.find(c => String(c._id) === String(urlChannel));
                    if (matchedChannel) {
                        lastAppliedUrlChannelRef.current = String(urlChannel);
                        setCurrentChannel(matchedChannel._id);
                        return;
                    }
                }
                const defaultChannel = portal.channels[0];
                if (defaultChannel) {
                    setCurrentChannel(defaultChannel._id);
                }
            } else {
                // Only apply urlChannel when the URL query parameter itself actually changes
                // (prevents background portal refreshes from bouncing user back to a previous channel)
                if (urlChannel && lastAppliedUrlChannelRef.current !== String(urlChannel)) {
                    const matchedChannel = portal.channels.find(c => String(c._id) === String(urlChannel));
                    if (matchedChannel) {
                        lastAppliedUrlChannelRef.current = String(urlChannel);
                        if (String(matchedChannel._id) !== String(currentChannel)) {
                            setCurrentChannel(matchedChannel._id);
                        }
                        return;
                    }
                }

                // Validate existing currentChannel
                const isValid = portal.channels.some(c => String(c._id) === String(currentChannel));
                if (!isValid) {
                    const defaultChannel = portal.channels[0];
                    if (defaultChannel) {
                        setCurrentChannel(defaultChannel._id);
                    }
                }
            }
        }
    }, [portal, authLoading, urlChannel, id, currentChannel]);

    // Direct channel switch event listener (used by UserBar / Navbar live room quick-nav)
    useEffect(() => {
        const handleChannelSwitch = (e) => {
            const { portalId, channelId } = e.detail || {};
            if ((!portalId || String(portalId) === String(id)) && channelId) {
                setCurrentChannel(channelId);
                setShowScrollTop(false);
                if (setMobileChannelOpen) {
                    setMobileChannelOpen(true);
                }
            }
        };
        window.addEventListener('oxypace:switch_channel', handleChannelSwitch);
        return () => window.removeEventListener('oxypace:switch_channel', handleChannelSwitch);
    }, [id, setMobileChannelOpen]);

    // Handle mobileChannelOpen when navigating into Portal:
    // If URL contains channel/joinVoice OR we are returning from PostDetail to the feed, open mobile channel view immediately!
    useLayoutEffect(() => {
        const hasChannelParam = !!urlChannel || searchParams.get('joinVoice') === 'true';
        const hasReturnFeed = Boolean(pendingReturnCtxRef.current || readFreshReturnFeedContext(id));
        if (setMobileChannelOpen && (hasChannelParam || hasReturnFeed)) {
            setMobileChannelOpen(true);
        }
    }, [id, urlChannel, searchParams, setMobileChannelOpen]);

    useEffect(() => {
        // Guard: Don't fetch if we are navigating (portal data mismatches URL id)
        // or if channel is not set yet.
        if (id && currentChannel && portal && isSameId(portal._id, id)) {
            fetchChannelPosts();
        }
    }, [id, currentChannel, portal?._id]);

    // Mark channel posts as read & notify native Android layer when user is actively viewing this channel
    useEffect(() => {
        const isViewingChannelPosts = !isMobileView || mobileChannelOpen || !!urlChannel;
        if (id && currentChannel && isViewingChannelPosts) {
            setActivePortalChannel(id, currentChannel);
            dismissPortalChannelNotifications(id, currentChannel);
            useGlobalStore.getState().clearUnreadForChannel(currentChannel, id);
        } else {
            setActivePortalChannel(null, null);
        }
        return () => {
            setActivePortalChannel(null, null);
        };
    }, [id, currentChannel, isMobileView, mobileChannelOpen, urlChannel]);

    // Synchronously restore deep-scroll feed snapshot on mount BEFORE paint if returning from PostDetail/Profile
    useLayoutEffect(() => {
        const ctx = pendingReturnCtxRef.current;
        if (!ctx || String(ctx.portalId) !== String(id)) return;
        const targetCh = ctx.channelId || currentChannel;
        if (!targetCh) return;
        const currentStorePosts = useGlobalStore.getState().posts;
        const alreadyHasTarget =
            Array.isArray(currentStorePosts) &&
            currentStorePosts.some((p) => String(p?._id) === String(ctx.postId));
        if (!alreadyHasTarget) {
            const snap = getReturnFeedPostsSnapshot(id, targetCh);
            if (Array.isArray(snap) && snap.length > 0) {
                setPosts(snap);
                setContentLoading(false);
            }
        }
        shouldPreserveLoadedTailRef.current = true;
        preservedTailChannelRef.current = String(targetCh);
    }, [id, currentChannel, setPosts]);

    // Restore exact feed scroll position / post element when returning from PostDetail or Profile
    // Uses continuous ResizeObserver + load capture so deep-scroll returns NEVER drift even when
    // dozens of images, videos, ads, link previews, or newly-arrived posts above settle asynchronously.
    useLayoutEffect(() => {
        const ctx = pendingReturnCtxRef.current;
        if (!ctx || String(ctx.portalId) !== String(id)) return undefined;
        if (ctx.channelId && currentChannel && String(ctx.channelId) !== String(currentChannel)) return undefined;
        if (contentLoading || !Array.isArray(posts) || posts.length === 0) return undefined;

        const feedEl =
            feedRef.current ||
            document.querySelector('.portal-feed-container.discord-feed') ||
            document.querySelector('.discord-feed');
        if (!feedEl) return undefined;

        const innerContent = feedContentRef.current;
        let released = false;
        isRestoringReturnScrollRef.current = true;

        // Disable browser overflow-anchor temporarily so it never fights our exact post pin
        const prevOverflowAnchor = feedEl.style.overflowAnchor;
        feedEl.style.overflowAnchor = 'none';

        const releaseLock = (consumeContext = true) => {
            if (released) return;
            released = true;
            isRestoringReturnScrollRef.current = false;
            feedEl.style.overflowAnchor = prevOverflowAnchor || '';
            if (consumeContext) {
                pendingReturnCtxRef.current = null;
                clearFeedReturnContext();
            }
        };

        const applyPin = () => {
            if (released) return false;
            return pinPostInFeedContainer(feedEl, ctx);
        };

        const onUserInteract = () => {
            releaseLock(true);
        };
        const onUserKeyDown = (e) => {
            if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Space', 'Home', 'End'].includes(e.code)) {
                releaseLock(true);
            }
        };

        // 1. Immediate synchronous jump BEFORE first paint (zero top-of-feed flash)
        applyPin();

        feedEl.addEventListener('wheel', onUserInteract, { passive: true, once: true });
        feedEl.addEventListener('touchstart', onUserInteract, { passive: true, once: true });
        feedEl.addEventListener('pointerdown', onUserInteract, { passive: true, once: true });
        window.addEventListener('keydown', onUserKeyDown, { passive: true });

        // 2. Continuous ResizeObserver + media load capture keeps exact post locked as cards above settle
        let resizeObserver = null;
        if (typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(() => {
                if (!released) applyPin();
            });
            if (innerContent) resizeObserver.observe(innerContent);
            resizeObserver.observe(feedEl);
        }
        feedEl.addEventListener('load', applyPin, true);

        const raf1 = requestAnimationFrame(() => {
            applyPin();
            requestAnimationFrame(() => applyPin());
        });

        // 3. Release cleanly after async media/ads/previews/refresh have settled (3.5s max safety cap)
        const maxLockTimer = setTimeout(() => {
            applyPin();
            releaseLock(true);
        }, 3500);

        return () => {
            clearTimeout(maxLockTimer);
            cancelAnimationFrame(raf1);
            feedEl.removeEventListener('wheel', onUserInteract);
            feedEl.removeEventListener('touchstart', onUserInteract);
            feedEl.removeEventListener('pointerdown', onUserInteract);
            window.removeEventListener('keydown', onUserKeyDown);
            feedEl.removeEventListener('load', applyPin, true);
            if (resizeObserver) resizeObserver.disconnect();
            feedEl.style.overflowAnchor = prevOverflowAnchor || '';
        };
    }, [id, currentChannel, contentLoading, posts.length]);

    // Scroll to specific post when loaded
    useEffect(() => {
        if (urlPost && !hasScrolledToPost && !contentLoading && Array.isArray(posts) && posts.length > 0) {
            const postElement = document.getElementById(`post-${urlPost}`);
            if (postElement) {
                setTimeout(() => {
                    postElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    postElement.classList.add('highlight-post');
                    setTimeout(() => postElement.classList.remove('highlight-post'), 2000);
                    setHasScrolledToPost(true);
                }, 100);
            }
        }
    }, [urlPost, posts, contentLoading, hasScrolledToPost]);

    useEffect(() => {
        if (portal && user) {
            const memberCheck =
                portal.members?.includes(user._id) ||
                user.joinedPortals?.some((p) => p._id === portal._id || p === portal._id);
            setIsMember(!!memberCheck);
        }
    }, [portal, user]);

    const fetchPortalData = async () => {
        if (isFetchingPortalRef.current) return;
        isFetchingPortalRef.current = true;
        setError('');

        // Hydrate immediately from RAM-first cache when switching between portals
        let cachedPortalForId = null;
        const parsedCache = getCached(`oxypace_portal_cache_${id}`);
        if (parsedCache && String(parsedCache._id) === String(id) && Array.isArray(parsedCache.channels) && parsedCache.channels.length > 0) {
            cachedPortalForId = parsedCache;
        }

        if (!portal || String(portal._id) !== String(id) || !Array.isArray(portal.channels) || portal.channels.length === 0) {
            if (cachedPortalForId) {
                setPortal(cachedPortalForId);
                const nextCh =
                    (urlChannel && cachedPortalForId.channels.find((c) => String(c._id) === String(urlChannel))?._id) ||
                    (pendingReturnCtxRef.current?.channelId &&
                        cachedPortalForId.channels.find((c) => String(c._id) === String(pendingReturnCtxRef.current.channelId))?._id) ||
                    cachedPortalForId.channels[0]?._id ||
                    null;
                if (nextCh) {
                    setCurrentChannel(nextCh);
                    const returnSnap = pendingReturnCtxRef.current?.postId
                        ? getReturnFeedPostsSnapshot(id, nextCh)
                        : null;
                    const cachedPosts = (Array.isArray(returnSnap) && returnSnap.length > 0)
                        ? returnSnap
                        : getCached(`portal_posts_${id}_${nextCh}`);
                    if (Array.isArray(cachedPosts) && cachedPosts.length > 0) {
                        setPosts(cachedPosts);
                        setContentLoading(false);
                    } else {
                        setPosts([]);
                    }
                }
                setLoading(false);
            } else {
                setPortal(null);
                setCurrentChannel(null);
                setPosts([]);
                setLoading(true);
                // Parallel prefetch of initial channel posts so uncached portals load in 1 RTT instead of 2!
                const initialChHint = pendingReturnCtxRef.current?.channelId || urlChannel || 'general';
                const existingInflight = consumeInflightRequest(`portal_posts:${id}:${initialChHint}`);
                const authTok = localStorage.getItem('token');
                const prefetchPromise = existingInflight || axios
                    .get(`/api/portals/${id}/posts?channel=${encodeURIComponent(initialChHint)}&limit=10`, {
                        ...(authTok ? { headers: { Authorization: `Bearer ${authTok}` } } : {}),
                    })
                    .catch(() => null);
                prefetchedInitialPostsRef.current = {
                    portalId: String(id),
                    channelHint: String(initialChHint),
                    promise: prefetchPromise,
                };
            }
            setShowScrollTop(false);
        }

        let lastErr = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const inflightPortal = attempt === 0 ? consumeInflightRequest(`portal:${id}`) : null;
                const res = (inflightPortal ? await inflightPortal : null) || await axios.get(`/api/portals/${id}`);
                // Never enter a private portal interior when current user is not a member:
                // bounce back cleanly and show the Discover-style PortalInfoModal card instead.
                if (res.data?.privacy === 'private' && !res.data?.isMember && !user?.isAdmin) {
                    isFetchingPortalRef.current = false;
                    setLoading(false);
                    openGlobalPortalInfoModal(res.data);
                    const hasHistory =
                        typeof window !== 'undefined' &&
                        typeof window.history.state?.idx === 'number' &&
                        window.history.state.idx > 0;
                    if (hasHistory) {
                        navigate(-1);
                    } else {
                        navigate('/search', { replace: true });
                    }
                    return;
                }
                setPortal(res.data);
                // Store full unstripped portal in session RAM (never localStorage) so member counts & metadata never flash/jump
                setCached(`oxypace_portal_cache_${id}`, res.data);
                if (res.data?.avatar) preloadImage(res.data.avatar, 'original');
                const b = res.data?.coverImage || res.data?.banner;
                if (b) preloadImage(b, 'original');
                setEditFormData({
                    name: res.data.name,
                    description: res.data.description || '',
                    privacy: res.data.privacy || 'public',
                });
                setError('');
                lastErr = null;
                break;
            } catch (err) {
                lastErr = err;
                const status = err.response?.status;
                if (status === 403 || status === 404) break;
                if (attempt < 2) {
                    await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
                }
            }
        }

        if (lastErr) {
            if (lastErr.response && lastErr.response.status === 403) {
                const data = lastErr.response.data || {};
                if (data.portalStatus === 'suspended' || data.portalStatus === 'closed') {
                    setSuspensionInfo({
                        portalStatus: data.portalStatus,
                        statusReason: data.statusReason,
                        suspendedUntil: data.suspendedUntil,
                        portalName: data.portalName,
                        portalAvatar: data.portalAvatar
                    });
                    setError('suspended');
                } else {
                    setError('blocked');
                }
            } else if (lastErr.response && lastErr.response.status === 404) {
                setError('blocked');
            } else if (!cachedPortalForId && (!portal || String(portal._id) !== String(id))) {
                setError('Portal yüklenemedi');
            }
            console.error(lastErr);
        }

        isFetchingPortalRef.current = false;
        setLoading(false);
    };

    // AbortController ref to cancel pending requests
    const abortControllerRef = useRef(null);



    // State management for infinite scroll to avoid stale closures
    // Update refs synchronously during render to ensure they are always fresh
    const postsRef = useRef(posts);
    postsRef.current = posts;

    const channelRef = useRef(currentChannel);
    channelRef.current = currentChannel;

    const fetchChannelPosts = useCallback(async (isLoadMore = false) => {
        const currentChannelId = channelRef.current;
        const cacheKey = `portal_posts_${id}_${currentChannelId}`;

        if (!isLoadMore) {
            // Cancel previous request if any
            if (abortControllerRef.current) {
                abortControllerRef.current.abort();
            }
            // Create new controller
            abortControllerRef.current = new AbortController();

            let hasCachedPosts = false;
            const returnSnapshot =
                (pendingReturnCtxRef.current?.postId || preservedTailChannelRef.current === String(currentChannelId))
                    ? getReturnFeedPostsSnapshot(id, currentChannelId)
                    : null;
            const cachedChannelPosts = getCached(cacheKey);
            const parsed =
                Array.isArray(returnSnapshot) && returnSnapshot.length >= (Array.isArray(cachedChannelPosts) ? cachedChannelPosts.length : 0)
                    ? returnSnapshot
                    : cachedChannelPosts;
            if (Array.isArray(parsed) && parsed.length > 0) {
                setPosts(parsed);
                setContentLoading(false);
                hasCachedPosts = true;
                const returnCtx = pendingReturnCtxRef.current;
                if (
                    (returnCtx && returnCtx.postId) ||
                    preservedTailChannelRef.current === String(currentChannelId) ||
                    parsed.length > 10
                ) {
                    shouldPreserveLoadedTailRef.current = true;
                    preservedTailChannelRef.current = String(currentChannelId);
                }
            }

            if (!hasCachedPosts) {
                setContentLoading(true);
                setPosts([]); // Clear posts only if no cache exists
            }
            setHasMore(true);
        } else {
            setLoadingMore(true);
        }

        try {
            const token = localStorage.getItem('token');
            const config = {
                signal: abortControllerRef.current?.signal, // Attach signal
                ...(token && { headers: { Authorization: `Bearer ${token}` } })
            };

            // Safety check: if we are loading more but channel changed, abort silently
            if (isLoadMore && currentChannelId !== channelRef.current) return;

            let url = `/api/portals/${id}/posts?channel=${currentChannelId}&limit=10`;

            const currentPosts = postsRef.current;
            if (isLoadMore && currentPosts.length > 0) {
                const lastPost = currentPosts[currentPosts.length - 1];
                url += `&before=${lastPost.createdAt}`;
            }

            let res = null;
            const prefetched = prefetchedInitialPostsRef.current;
            const primaryChId = portalRef.current?.channels?.[0]?._id;
            if (
                !isLoadMore &&
                prefetched &&
                prefetched.portalId === String(id) &&
                (prefetched.channelHint === String(currentChannelId) ||
                    (prefetched.channelHint === 'general' && primaryChId && String(currentChannelId) === String(primaryChId)))
            ) {
                prefetchedInitialPostsRef.current = null;
                res = await prefetched.promise;
            }
            if (!res && !isLoadMore) {
                const inflightDirect = consumeInflightRequest(`portal_posts:${id}:${currentChannelId}`);
                const inflightGeneral = !inflightDirect && primaryChId && String(currentChannelId) === String(primaryChId)
                    ? consumeInflightRequest(`portal_posts:${id}:general`)
                    : null;
                const inflightHit = inflightDirect || inflightGeneral;
                if (inflightHit) {
                    res = await inflightHit;
                }
            }
            if (!res) {
                res = await axios.get(url, config);
            }
            const newPosts = res.data;

            if (res.headers && res.headers['x-total-count'] !== undefined) {
                const totalCount = parseInt(res.headers['x-total-count'], 10);
                if (!isNaN(totalCount)) {
                    setChannelPostCounts((prev) => ({
                        ...prev,
                        [String(currentChannelId)]: totalCount
                    }));
                }
            }

            if (isLoadMore) {
                if (newPosts.length < 10) {
                    setHasMore(false);
                }
                setPosts(prev => {
                    const existingIds = new Set(prev.map(p => String(p._id)));
                    const uniqueNewPosts = newPosts.filter(p => !existingIds.has(String(p._id)));
                    const merged = [...prev, ...uniqueNewPosts];
                    setCached(cacheKey, merged.slice(0, 1000));
                    return merged;
                });
            } else {
                let finalPosts = newPosts;
                const shouldKeepTail =
                    shouldPreserveLoadedTailRef.current ||
                    preservedTailChannelRef.current === String(currentChannelId) ||
                    Boolean(pendingReturnCtxRef.current?.postId);
                if (shouldKeepTail && Array.isArray(postsRef.current) && postsRef.current.length > newPosts.length) {
                    const freshIds = new Set(newPosts.map(p => String(p._id)));
                    const olderTail = postsRef.current.filter(p => !freshIds.has(String(p._id)));
                    finalPosts = [...newPosts, ...olderTail];
                }
                if (newPosts.length < 10 && finalPosts.length <= newPosts.length) {
                    setHasMore(false);
                }
                setPosts(finalPosts);
                setCached(cacheKey, finalPosts.slice(0, 1000));
            }

            setError('');
        } catch (err) {
            if (axios.isCancel(err)) {
                console.log('Request canceled', err.message);
                return;
            }
            console.error('Fetch posts failed', err);
            if (err.response?.status === 403) {
                setError('private');
            } else {
                setError('Gönderiler yüklenemedi');
            }
        } finally {
            if (!isLoadMore) setContentLoading(false);
            setLoadingMore(false);
            setLoading(false);
        }
    }, [id]); // Only depend on ID, use refs for others to prevent loops

    const [hasMore, setHasMore] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const observer = useRef();

    const lastPostElementRef = useCallback(node => {
        if (loadingMore) return;
        if (observer.current) observer.current.disconnect();
        observer.current = new IntersectionObserver(entries => {
            if (entries[0].isIntersecting && hasMore && !isRestoringReturnScrollRef.current) {
                fetchChannelPosts(true);
            }
        }, {
            root: feedRef.current,
            rootMargin: '200px',
        });
        if (node) observer.current.observe(node);
    }, [loadingMore, hasMore, fetchChannelPosts]);

    // Single-batch portal switch hydration (never wipe initial mount cache to null!)
    useEffect(() => {
        const returnCtx = readFreshReturnFeedContext(id);
        pendingReturnCtxRef.current = returnCtx;
        const keepChannelOpen = Boolean(returnCtx || urlChannel || searchParams.get('joinVoice') === 'true');

        if (prevPortalIdRef.current === id) {
            if (keepChannelOpen) setMobileChannelOpen(true);
            return;
        }
        prevPortalIdRef.current = id;
        shouldPreserveLoadedTailRef.current = Boolean(returnCtx?.postId);
        preservedTailChannelRef.current = returnCtx?.channelId ? String(returnCtx.channelId) : null;
        isRestoringReturnScrollRef.current = Boolean(returnCtx?.postId);
        prefetchedInitialPostsRef.current = null;
        setHasMore(true);
        setError('');
        setMobileChannelOpen(keepChannelOpen);

        let hydratedPortal = null;
        const parsedPortal = getCached(`oxypace_portal_cache_${id}`);
        if (parsedPortal && String(parsedPortal._id) === String(id) && Array.isArray(parsedPortal.channels) && parsedPortal.channels.length > 0) {
            hydratedPortal = parsedPortal;
        }

        if (hydratedPortal) {
            const targetChId =
                (returnCtx?.channelId && hydratedPortal.channels.find((c) => String(c._id) === String(returnCtx.channelId))?._id) ||
                (urlChannel && hydratedPortal.channels.find((c) => String(c._id) === String(urlChannel))?._id) ||
                hydratedPortal.channels[0]?._id ||
                null;
            let hydratedPosts = [];
            if (targetChId) {
                const returnSnap = returnCtx?.postId ? getReturnFeedPostsSnapshot(id, targetChId) : null;
                const parsedPosts = (Array.isArray(returnSnap) && returnSnap.length > 0)
                    ? returnSnap
                    : getCached(`portal_posts_${id}_${targetChId}`);
                if (Array.isArray(parsedPosts)) hydratedPosts = parsedPosts;
            }
            setPortal(hydratedPortal);
            setCurrentChannel(targetChId);
            setPosts(hydratedPosts);
            setLoading(false);
            setContentLoading(false);
        } else {
            setPortal(null);
            setCurrentChannel(null);
            setPosts([]);
            setLoading(true);
        }
    }, [id]);

    const handleDeletePost = useCallback((postId) => {
        setPosts((prevPosts) => prevPosts.filter((p) => String(p._id) !== String(postId)));
        const chId = channelRef.current;
        if (chId) {
            setChannelPostCounts((prev) => ({
                ...prev,
                [String(chId)]: Math.max(0, (prev[String(chId)] || 1) - 1)
            }));
        }
    }, [setPosts]);

    const handleArchivePost = useCallback((postId, isArchived) => {
        if (isArchived) {
            setPosts((prevPosts) => prevPosts.filter((p) => String(p._id) !== String(postId)));
            const chId = channelRef.current;
            if (chId) {
                setChannelPostCounts((prev) => ({
                    ...prev,
                    [String(chId)]: Math.max(0, (prev[String(chId)] || 1) - 1)
                }));
            }
        }
    }, [setPosts]);

    const handlePin = useCallback(async (postId) => {
        try {
            const res = await axios.put(`/api/posts/${postId}/pin`);
            const updatedPost = res.data;

            setPosts((prevPosts) => {
                const newPosts = prevPosts.map((p) => (p._id === postId ? updatedPost : p));
                // Re-sort: Pinned first, then Newest
                return newPosts.sort((a, b) => {
                    if (a.isPinned === b.isPinned) {
                        return new Date(b.createdAt) - new Date(a.createdAt);
                    }
                    return a.isPinned ? -1 : 1;
                });
            });
        } catch (err) {
            console.error('Pin failed', err);
            triggerToast('Sabitleme işlemi başarısız', 'error');
        }
    }, [setPosts, triggerToast]);

    const handleJoin = async () => {
        if (!user) {
            // navigate('/login'); // Removed redirect
            triggerToast('Lütfen giriş yapın veya kaydolun!', 'warning');
            return;
        }
        try {
            const token = localStorage.getItem('token');
            const config = token ? { headers: { Authorization: `Bearer ${token}` } } : {};

            const res = await axios.post(`/api/portals/${id}/join`, {}, config);
            if (res.data.status === 'joined') {
                setIsMember(true);
                syncPortalMembership?.(portal || id, 'joined');
                setPortal((prev) => ({ ...prev, members: [...(prev.members || []), user._id] }));
                // Fetch posts now that we are a member
                fetchChannelPosts();
                triggerToast('Portala başarıyla katıldınız!', 'success');
                return 'joined';
            } else {
                triggerToast('Üyelik isteğiniz gönderildi!', 'info');
                setPortal((prev) => ({ ...prev, isRequested: true }));
                return 'requested';
            }
        } catch (err) {
            console.error('Join failed', err);
            triggerToast(err.response?.data?.message || 'Katılma başarısız', 'error');
            return null;
        }
    };

    const handleLeave = async () => {
        if (!window.confirm('Bu portaldan ayrılmak istediğine emin misin?')) return;
        try {
            await axios.post(`/api/portals/${id}/leave`);
            setIsMember(false);
            syncPortalMembership?.(id, 'left');
            navigate('/');
        } catch (err) {
            console.error('Leave failed', err);
            triggerToast(err.response?.data?.message || 'Ayrılma başarısız', 'error');
        }
    };

    // Safe ID comparison helper
    const isSameId = (id1, id2) => {
        if (!id1 || !id2) return false;
        const s1 = typeof id1 === 'object' ? id1.toString() : id1;
        const s2 = typeof id2 === 'object' ? id2.toString() : id2;
        return s1 === s2;
    };

    const isOwner =
        user && portal && portal.owner && isSameId(portal.owner._id || portal.owner, user._id);
    const isAdmin =
        isOwner ||
        (user &&
            portal &&
            portal.admins &&
            portal.admins.some((a) => isSameId(a._id || a, user._id)));

    // Countdown Timer for Suspension
    useEffect(() => {
        if (!suspensionInfo?.suspendedUntil) {
            setCountdown(null);
            return;
        }
        const updateCountdown = () => {
            const now = new Date();
            const end = new Date(suspensionInfo.suspendedUntil);
            const diff = end - now;
            if (diff <= 0) {
                setCountdown(null);
                // Auto-refresh when suspension expires
                window.location.reload();
                return;
            }
            setCountdown({
                days: Math.floor(diff / (1000 * 60 * 60 * 24)),
                hours: Math.floor((diff / (1000 * 60 * 60)) % 24),
                minutes: Math.floor((diff / (1000 * 60)) % 60),
                seconds: Math.floor((diff / 1000) % 60)
            });
        };
        updateCountdown();
        const interval = setInterval(updateCountdown, 1000);
        return () => clearInterval(interval);
    }, [suspensionInfo]);

    const handleSidebarEdit = useCallback((tab) => {
        const targetTab = typeof tab === 'string' ? tab : 'overview';
        setSettingsTab(targetTab);
        setEditing(true);
    }, []);

    const handleOpenPortalInfo = useCallback(() => {
        setShowPortalInfo(true);
    }, []);

    const renderedPostsList = useMemo(() => {
        if (!Array.isArray(posts)) return null;
        const targetReturnId = pendingReturnCtxRef.current?.postId ? String(pendingReturnCtxRef.current.postId) : null;
        const returnTargetIdx = targetReturnId
            ? posts.findIndex((p) => String(p?._id) === targetReturnId)
            : -1;
        let organicCount = 0;
        return posts.map((post, index) => {
            const isBotPost = post.isBot === true || post.author?.isBot === true;
            if (!isBotPost) {
                organicCount++;
            }
            const showAdAfter = adsConfig.enableAds && !isBotPost && organicCount > 0 && organicCount % 8 === 0;
            const isNearReturnTarget = returnTargetIdx >= 0 && Math.abs(index - returnTargetIdx) <= 3;
            return (
                <Fragment key={post._id}>
                    <PostCard
                        post={post}
                        priorityMount={index < 4 || isNearReturnTarget}
                        onDelete={handleDeletePost}
                        onPin={handlePin}
                        onArchive={handleArchivePost}
                        onCancelUpload={post.isOptimistic ? handleCancelPostUpload : undefined}
                        isAdmin={isAdmin}
                        portalPrivacy={portal?.privacy}
                    />
                    {index < posts.length - 1 && <div className="post-separator" />}
                    {showAdAfter && (
                        <Fragment key={`ad-${post._id}-${index}`}>
                            {adsConfig.enableAdsterraAds ? (
                                <AdsterraPostCard />
                            ) : adsConfig.enableProgrammaticAds ? (
                                <ExternalAdHolder />
                            ) : (
                                <AdPostCard index={Math.floor(organicCount / 8) - 1} />
                            )}
                            {index < posts.length - 1 && <div className="post-separator" />}
                        </Fragment>
                    )}
                </Fragment>
            );
        });
    }, [posts, handleDeletePost, handlePin, handleArchivePost, isAdmin]);

    // Guest protection: If no token/session, redirect directly to Home (no flash, no lock screen)
    if (!token && !authLoading) {
        return <Navigate to="/" replace />;
    }

    // Error State — Suspended/Closed Portal
    if (error === 'suspended' && suspensionInfo) {
        const isSuspended = suspensionInfo.portalStatus === 'suspended';
        const unlockDate = suspensionInfo.suspendedUntil
            ? new Date(suspensionInfo.suspendedUntil).toLocaleString('tr-TR', {
                day: 'numeric', month: 'long', year: 'numeric',
                hour: '2-digit', minute: '2-digit'
            })
            : null;

        return (
            <div className="app-wrapper full-height">
                <Navbar />
                <div className="suspension-screen">
                    <div className="suspension-card">
                        <div className="suspension-icon">
                            {isSuspended ? '⏸️' : '🔒'}
                        </div>
                        <h1 className="suspension-title">
                            {suspensionInfo.portalName || 'Portal'}
                        </h1>
                        <h2 className="suspension-subtitle">
                            {isSuspended
                                ? 'Bu portal geçici olarak askıya alındı'
                                : 'Bu portal kapatılmıştır'}
                        </h2>

                        {suspensionInfo.statusReason && (
                            <div className="suspension-reason">
                                <div className="suspension-reason-label">Sebep</div>
                                <p>{suspensionInfo.statusReason}</p>
                            </div>
                        )}

                        {isSuspended && unlockDate && (
                            <div className="suspension-unlock">
                                <div className="suspension-unlock-label">🔓 Erişim Açılma Tarihi</div>
                                <div className="suspension-unlock-date">{unlockDate}</div>

                                {countdown && (
                                    <div className="suspension-countdown">
                                        <div className="countdown-item">
                                            <span className="countdown-value">{String(countdown.days).padStart(2, '0')}</span>
                                            <span className="countdown-label">Gün</span>
                                        </div>
                                        <div className="countdown-separator">:</div>
                                        <div className="countdown-item">
                                            <span className="countdown-value">{String(countdown.hours).padStart(2, '0')}</span>
                                            <span className="countdown-label">Saat</span>
                                        </div>
                                        <div className="countdown-separator">:</div>
                                        <div className="countdown-item">
                                            <span className="countdown-value">{String(countdown.minutes).padStart(2, '0')}</span>
                                            <span className="countdown-label">Dakika</span>
                                        </div>
                                        <div className="countdown-separator">:</div>
                                        <div className="countdown-item">
                                            <span className="countdown-value">{String(countdown.seconds).padStart(2, '0')}</span>
                                            <span className="countdown-label">Saniye</span>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="suspension-policy">
                            <span>📋</span>
                            <p>Askıya alma nedenleri, platformun <strong>Politika ve Koşullar</strong>'ı kapsamında değerlendirilmektedir. Detaylı bilgi için kurallarımızı inceleyebilirsiniz.</p>
                        </div>

                        <button
                            onClick={() => navigate('/')}
                            className="suspension-home-btn"
                        >
                            Anasayfaya Dön
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    // Error State (Blocked/Not Found/Generic Error)
    if (error && error !== 'suspended') {
        return (
            <div className="app-wrapper full-height">
                <Navbar />
                <div
                    style={{
                        display: 'flex',
                        flex: 1,
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexDirection: 'column',
                        color: 'var(--text-muted)',
                    }}
                >
                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>🚫</div>
                    <h2>{error === 'blocked' ? 'Sonuç Bulunamadı' : 'Bir Hata Oluştu'}</h2>
                    <p>{error === 'blocked' ? 'Aradığınız portala ulaşılamıyor.' : (error || 'Portal yüklenirken bir sorun oluştu.')}</p>
                    <button
                        onClick={() => navigate('/')}
                        className="btn-save"
                        style={{ marginTop: '20px', float: 'none' }}
                    >
                        Anasayfaya Dön
                    </button>
                </div>
            </div>
        );
    }

    // Loading State
    if (loading || authLoading || !portal || !Array.isArray(portal.channels) || portal.channels.length === 0) {
        return (
            <div className="app-wrapper full-height">
                <Navbar />
                <div
                    style={{
                        display: 'flex',
                        flex: 1,
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}
                >
                    <div className="spinner"></div>
                </div>
            </div>
        );
    }

    // +18 Age Gate
    if (portal.isNSFW && !nsfwConfirmed && !sessionStorage.getItem(`nsfw_confirmed_${id}`)) {
        return (
            <div className="app-wrapper full-height">
                <Navbar />
                <div className="nsfw-gate-overlay">
                    <div className="nsfw-gate-card">
                        <div className="nsfw-gate-icon">
                            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                                <line x1="12" y1="9" x2="12" y2="13" />
                                <line x1="12" y1="17" x2="12.01" y2="17" />
                            </svg>
                        </div>
                        <div className="nsfw-gate-badge">+18</div>
                        <h1 className="nsfw-gate-title">Yaş Kısıtlaması</h1>
                        <p className="nsfw-gate-desc">
                            <strong>{portal.name}</strong> portalı yetişkin içerik barındırabilir.
                            Bu portala erişmek için 18 yaşından büyük olmanız gerekmektedir.
                        </p>
                        <div className="nsfw-gate-actions">
                            <button
                                className="nsfw-gate-confirm"
                                onClick={() => {
                                    sessionStorage.setItem(`nsfw_confirmed_${id}`, 'true');
                                    setNsfwConfirmed(true);
                                }}
                            >
                                18 yaşından büyüğüm, devam et
                            </button>
                            <button
                                className="nsfw-gate-cancel"
                                onClick={() => navigate(-1)}
                            >
                                Geri Dön
                            </button>
                        </div>
                        <p className="nsfw-gate-legal">
                            Devam ederek, yaşınızın 18'den büyük olduğunu ve yetişkin içerikle
                            ilgili yasal sorumluluğu kabul ettiğinizi onaylarsınız.
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className={`app-wrapper full-height discord-layout ${isVoiceChannelActive ? 'voice-channel-active' : ''}`}>
            <SEO
                title={portal.name}
                description={portal.description || `${portal.name} topluluğuna katılın.`}
                image={`${(axios.defaults.baseURL || 'https://api.oxypace.com.tr').replace(/\/$/, '')}/api/preview/portal-card/${portal._id}?v=4`}
                type="website"
                schema={{
                    "@context": "https://schema.org",
                    "@type": "Community",
                    "name": portal.name,
                    "description": portal.description,
                    "url": window.location.href,
                    "memberCount": portal.members?.length || 0
                }}
            />
            {/* Global Navbar - Hide when editing settings */}
            {!editing && <Navbar />}
            {/* App Toast System */}
            {toast.show && (
                <div className={`app-toast ${toast.type || 'info'}`} role="status" aria-live="polite">
                    <span className="app-toast-icon" aria-hidden="true">
                        {toast.type === 'error' ? (
                            <AlertCircle size={16} strokeWidth={2.2} />
                        ) : toast.type === 'success' ? (
                            <CheckCircle2 size={16} strokeWidth={2.2} />
                        ) : toast.type === 'warning' ? (
                            <AlertTriangle size={16} strokeWidth={2.2} />
                        ) : (
                            <Info size={16} strokeWidth={2.2} />
                        )}
                    </span>
                    <span className="app-toast-message">{toast.message}</span>
                </div>
            )}


            <div className={`discord-split-view ${isMobileView && mobileChannelOpen ? 'mobile-feed-active' : ''} ${isVoiceChannelActive ? 'voice-room-active' : ''} ${isDesktopSidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
                {user && isMobileView && mobileChannelOpen && isVoiceChannelActive && (
                    <button
                        type="button"
                        className="sidebar-toggle-btn mobile-live-portal-toggle-btn"
                        onClick={handleMobileBackToPortalMenu}
                        title="Portal Menüsüne Dön"
                        aria-label="Portal Menüsüne Dön"
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="9 18 15 12 9 6" />
                        </svg>
                    </button>
                )}
                {user && (
                    <ChannelSidebar
                        portal={portal}
                        isMember={isMember}
                        canManage={isOwner || isAdmin}
                        onEdit={handleSidebarEdit}
                        currentChannel={currentChannel}
                        onChangeChannel={handleChannelSelect}
                        className={`${isSidebarOpen ? 'mobile-open' : ''} ${isMobileView && mobileChannelOpen ? 'mobile-hidden' : ''}`}
                        onShowPortalInfo={handleOpenPortalInfo}
                    />
                )}

                <main className={`discord-main-content ${isMobileView && !mobileChannelOpen ? 'mobile-content-hidden' : ''} ${isVoiceChannel ? 'voice-channel-active' : ''}`}>
                    {/* Dual Header: Sub-Header System */}
                    {isMobileView && !mobileChannelOpen && (
                        <SubHeader
                            title={portal?.name || 'Portal'}
                            showBack={false}
                        />
                    )}

                    {/* Determine current channel type */}
                    {(() => {
                        const currentChannelObj = activeChannelObj;
                        const channelType = currentChannelObj?.type || 'text';
                        const channelName = currentChannelObj?.name || '...';
                        const isVoiceChannel = channelType === 'voice' || channelType === 'conference';

                        return (
                            <>
                                <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
                                    {/* Channel Content — Voice/Conference or Text Feed */}
                                    {isVoiceChannel ? (
                                        /* Voice or Conference Channel - Live rooms provide their own fullscreen controls and back button */
                                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
                                            <Suspense fallback={
                                                <div className="skeleton-loader">
                                                    <p>Canlı bağlantı odası hazırlanıyor...</p>
                                                </div>
                                            }>
                                                {channelType === 'conference' ? (
                                                    <ConferenceChannel
                                                        portalId={id}
                                                        channelId={currentChannel}
                                                        channelName={channelName}
                                                        onBack={handleMobileBackToPortalMenu}
                                                        isMember={isMember}
                                                        portalPrivacy={portal?.privacy}
                                                        isRequested={Boolean(portal?.isRequested)}
                                                        onJoinPortal={handleJoin}
                                                    />
                                                ) : (
                                                    <VoiceChannel
                                                        portalId={id}
                                                        channelId={currentChannel}
                                                        channelName={channelName}
                                                        onBack={handleMobileBackToPortalMenu}
                                                        isMember={isMember}
                                                        portalPrivacy={portal?.privacy}
                                                        isRequested={Boolean(portal?.isRequested)}
                                                        onJoinPortal={handleJoin}
                                                    />
                                                )}
                                            </Suspense>
                                        </div>
                                    ) : (
                                        /* Text Channel — Original Feed */
                                        <div
                                            className="channel-messages-area"
                                            style={{ flex: 1, display: 'flex', flexDirection: 'column' }}
                                        >
                                            {contentLoading ? (
                                                <div
                                                    style={{
                                                        flex: 1,
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        flexDirection: 'column',
                                                        gap: '16px'
                                                    }}
                                                >
                                                    <div className="spinner"></div>
                                                    <span style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>İçerik yükleniyor...</span>
                                                </div>
                                            ) : (
                                                <>
                                                    {!isVoiceChannel && (
                                                        <header className={`channel-top-bar ${!isMobileView ? 'desktop-only' : ''}`}>
                                                            <div className="channel-title-wrapper">
                                                                {isMobileView && (
                                                                    <button
                                                                        type="button"
                                                                        className="mobile-back-btn-inline"
                                                                        onClick={handleMobileBackToPortalMenu}
                                                                        aria-label="Portal menüsüne dön"
                                                                        title="Portal menüsüne dön"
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
                                                                <span className="hashtag">
                                                                    {channelType === 'image' ? '🖼️' : '#'}
                                                                </span>
                                                                {user ? (
                                                                    <h2 className="channel-name">
                                                                        {channelName}
                                                                    </h2>
                                                                ) : (
                                                                    <h1 className="channel-name">
                                                                        {channelName}
                                                                    </h1>
                                                                )}
                                                                {(() => {
                                                                    const currentChannelKey = String(currentChannelObj?._id || currentChannel || '');
                                                                    const count = channelPostCounts[currentChannelKey] !== undefined
                                                                        ? channelPostCounts[currentChannelKey]
                                                                        : (currentChannelObj?.postCount ?? 0);
                                                                    return (
                                                                        <div
                                                                            className="channel-post-count-badge"
                                                                            title={`${count} Gönderi`}
                                                                        >
                                                                            <MessageSquare size={13} />
                                                                            <span>{count}</span>
                                                                        </div>
                                                                    );
                                                                })()}
                                                            </div>

                                                            <div className="channel-header-actions">
                                                                {/* Toggle Members Button - Visible only to Members */}
                                                                {isMember && (
                                                                    <button
                                                                        type="button"
                                                                        className={`icon-btn ${showMembers ? 'active' : ''}`}
                                                                        onClick={() => setShowMembers(!showMembers)}
                                                                        title={showMembers ? 'Üyeleri Gizle' : 'Üyeleri Göster'}
                                                                        aria-label={showMembers ? 'Üyeleri Gizle' : 'Üyeleri Göster'}
                                                                        style={{
                                                                            background: 'none',
                                                                            border: 'none',
                                                                            color: showMembers
                                                                                ? 'var(--primary-color)'
                                                                                : 'var(--text-muted)',
                                                                        }}
                                                                    >
                                                                        <Users size={20} />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </header>
                                                    )}
                                                    {error === 'private' ? (
                                                        <PortalInfoModal
                                                            portal={portal}
                                                            onClose={() => {
                                                                if (window.history.length > 2) {
                                                                    navigate(-1);
                                                                } else {
                                                                    navigate('/search');
                                                                }
                                                            }}
                                                            isMobile={isMobileView}
                                                            onOpenSettings={() => {
                                                                setSettingsTab('overview');
                                                                setEditing(true);
                                                            }}
                                                            onJoinStatusChange={(status) => {
                                                                if (status === 'requested') {
                                                                    setPortal((prev) => (prev ? { ...prev, isRequested: true } : prev));
                                                                } else if (status === 'joined') {
                                                                    setIsMember(true);
                                                                    setError('');
                                                                    fetchPortalData();
                                                                    fetchChannelPosts();
                                                                }
                                                            }}
                                                        />
                                                    ) : (
                                                        <>
                                                            {/* Admin Alert Banner */}
                                                            {portal?.alerts && portal.alerts.length > 0 && (
                                                                <PortalAlertBanner alerts={portal.alerts} />
                                                            )}

                                                            {/* Message Area */}
                                                            <div
                                                                className={`portal-feed-container discord-feed ${isTanitimPortal ? 'tanitim-feed-mode' : ''} ${(isTanitimPortal || isRestrictedByAnnouncement) ? 'no-composer-gap' : ''}`}
                                                                onScroll={handleScroll}
                                                                ref={feedRef}
                                                            >
                                                                {isTanitimPortal ? (
                                                                    <TanitimShowcase />
                                                                ) : (
                                                                    <>
                                                                        {/* Feed Header / Welcome */}
                                                                        {posts.length === 0 && !loading && (
                                                                            <div className="empty-portal">
                                                                                <div className="empty-portal-icon">👋</div>
                                                                                <h3>
                                                                                    {portal?.channels?.find((c) => c._id === currentChannel)?.type === 'voice' ? '🎙️' :
                                                                                        portal?.channels?.find((c) => c._id === currentChannel)?.type === 'conference' ? '🎤' :
                                                                                            portal?.channels?.find((c) => c._id === currentChannel)?.type === 'image' ? '🖼️' : '#'}
                                                                                    {portal?.channels?.find(
                                                                                        (c) => String(c._id) === String(currentChannel)
                                                                                    )?.name || '...'}{' '}
                                                                                    kanalına hoş geldin!
                                                                                </h3>
                                                                                <p>
                                                                                    Bu kanalda henüz mesaj yok. İlk mesajı sen at!
                                                                                </p>
                                                                            </div>
                                                                        )}

                                                                        {/* Posts List (inner wrapper observed by ResizeObserver for rock-solid deep-scroll return) */}
                                                                        <div className="portal-posts-inner" ref={feedContentRef}>
                                                                            {renderedPostsList}
                                                                        </div>

                                                                        {/* Infinite Scroll Sentinel */}
                                                                        <div ref={lastPostElementRef} style={{ height: '40px', margin: '10px 0', textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                                            {loadingMore && <div className="spinner-small"></div>}
                                                                        </div>
                                                                    </>
                                                                )}
                                                            </div>

                                                            {/* Scroll To Top Button - Round with imperative progress ring */}
                                                            <button
                                                                className={`floating-scroll-top portal-scroll-top ${showScrollTop ? 'visible' : ''}`}
                                                                onClick={scrollToTop}
                                                                aria-label="Yukarı Çık"
                                                            >
                                                                <svg className="progress-ring" width="50" height="50" viewBox="0 0 50 50">
                                                                    <circle className="progress-ring-track" strokeWidth="3" fill="transparent" r={SCROLL_RING_RADIUS} cx="25" cy="25" />
                                                                    <circle
                                                                        ref={scrollProgressCircleRef}
                                                                        className="progress-ring-fill"
                                                                        strokeWidth="3"
                                                                        fill="transparent"
                                                                        r={SCROLL_RING_RADIUS}
                                                                        cx="25"
                                                                        cy="25"
                                                                        style={{ strokeDasharray: SCROLL_RING_CIRCUMFERENCE, strokeDashoffset: SCROLL_RING_CIRCUMFERENCE }}
                                                                    />
                                                                </svg>
                                                                <div className="scroll-icon">
                                                                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                        <path d="m18 15-6-6-6 6" />
                                                                    </svg>
                                                                </div>
                                                            </button>

                                                            {(isTanitimPortal || isRestrictedByAnnouncement) ? null : canCreatePostInPortal ? (
                                                                <div className="channel-input-area">
                                                                    {showPlusMenu && createPortal(
                                                                        <div
                                                                            className="plus-menu portal-plus-menu-portal"
                                                                            ref={plusMenuRef}
                                                                            style={{
                                                                                position: 'fixed',
                                                                                top: menuPosition.top,
                                                                                left: menuPosition.left,
                                                                                zIndex: 99999,
                                                                            }}
                                                                        >
                                                                            <div
                                                                                className="plus-menu-item"
                                                                                onClick={() => {
                                                                                    galleryInputRef.current?.click();
                                                                                    setShowPlusMenu(false);
                                                                                }}
                                                                            >
                                                                                <div className="plus-menu-icon">
                                                                                    <Image size={18} strokeWidth={1.9} />
                                                                                </div>
                                                                                Galeri
                                                                            </div>
                                                                            <div
                                                                                className="plus-menu-item"
                                                                                onClick={() => {
                                                                                    setShowCameraModal(true);
                                                                                    setShowPlusMenu(false);
                                                                                }}
                                                                            >
                                                                                <div className="plus-menu-icon">
                                                                                    <Camera size={18} strokeWidth={1.9} />
                                                                                </div>
                                                                                Kamera
                                                                            </div>
                                                                            <div
                                                                                className="plus-menu-item"
                                                                                onClick={handleManualClipboardPaste}
                                                                            >
                                                                                <div className="plus-menu-icon">
                                                                                    <ClipboardPaste size={18} strokeWidth={1.9} />
                                                                                </div>
                                                                                Panodan Yapıştır
                                                                            </div>
                                                                            {!isImageChannel && (
                                                                                <>
                                                                                    <div
                                                                                        className="plus-menu-item"
                                                                                        onClick={() => {
                                                                                            setShowAudioPopover(true);
                                                                                            setShowPlusMenu(false);
                                                                                        }}
                                                                                    >
                                                                                        <div className="plus-menu-icon">
                                                                                            <Mic size={18} strokeWidth={1.9} />
                                                                                        </div>
                                                                                        Ses
                                                                                    </div>
                                                                                    <div
                                                                                        className="plus-menu-item"
                                                                                        onClick={() => {
                                                                                            setShowFilePickerModal(true);
                                                                                            setShowPlusMenu(false);
                                                                                        }}
                                                                                    >
                                                                                        <div className="plus-menu-icon">
                                                                                            <FolderOpen size={18} strokeWidth={1.9} />
                                                                                        </div>
                                                                                        Dosya
                                                                                    </div>
                                                                                </>
                                                                            )}
                                                                        </div>,
                                                                        document.body
                                                                    )}
                                                                    <input
                                                                        type="file"
                                                                        ref={galleryInputRef}
                                                                        onChange={handleGallerySelect}
                                                                        style={{ display: 'none' }}
                                                                        accept={isImageChannel ? 'image/*,.gif,.heic,.heif,image/heic,image/heif' : 'image/*,video/*,.gif,.heic,.heif,image/heic,image/heif'}
                                                                        multiple
                                                                    />

                                                                    {quotedPost && (
                                                                        <div className="input-quoted-preview">
                                                                            <div className="input-quoted-preview-header">
                                                                                {quotedPost.author?.profile?.avatar ? (
                                                                                    <img
                                                                                        src={getImageUrl(quotedPost.author.profile.avatar)}
                                                                                        alt=""
                                                                                        className="quoted-preview-avatar"
                                                                                        loading="lazy"
                                                                                        decoding="async"
                                                                                        width="32"
                                                                                        height="32"
                                                                                    />
                                                                                ) : (
                                                                                    <div className="quoted-preview-avatar-placeholder">
                                                                                        {quotedPost.author?.username?.charAt(0).toUpperCase()}
                                                                                    </div>
                                                                                )}
                                                                                <div className="quoted-preview-meta">
                                                                                    <span className="quoted-preview-author">{quotedPost.author?.profile?.displayName || quotedPost.author?.username}</span>
                                                                                    <span className="quoted-preview-username">@{quotedPost.author?.username}</span>
                                                                                </div>
                                                                                <button
                                                                                    type="button"
                                                                                    className="remove-quote-btn"
                                                                                    onClick={() => setQuotedPost(null)}
                                                                                    aria-label="Alıntıyı kaldır"
                                                                                    title="Alıntıyı kaldır"
                                                                                >
                                                                                    <X size={16} />
                                                                                </button>
                                                                            </div>
                                                                            <div className="input-quoted-preview-body">
                                                                                <p className="input-quoted-preview-text">
                                                                                    {quotedPost.content}
                                                                                </p>
                                                                                {quotedPost.media && (
                                                                                    <div className="input-quoted-preview-media">
                                                                                        {quotedPost.mediaType === 'video' ? (
                                                                                            <div className="media-placeholder">
                                                                                                <Youtube size={20} />
                                                                                                <span>Video Alıntısı</span>
                                                                                            </div>
                                                                                        ) : (
                                                                                            <img
                                                                                                src={getImageUrl(quotedPost.media)}
                                                                                                alt=""
                                                                                                loading="lazy"
                                                                                                decoding="async"
                                                                                                width="120"
                                                                                                height="80"
                                                                                            />
                                                                                        )}
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                        </div>
                                                                    )}

                                                                    {isImageChannel && messageText.trim() && attachmentDrafts.length === 0 && (
                                                                        <div className="image-channel-warning" style={{
                                                                            backgroundColor: 'rgba(239, 68, 68, 0.1)',
                                                                            border: '1px solid rgba(239, 68, 68, 0.25)',
                                                                            color: '#f87171',
                                                                            padding: '8px 12px',
                                                                            borderRadius: '8px',
                                                                            fontSize: '13px',
                                                                            marginBottom: '8px',
                                                                            display: 'flex',
                                                                            alignItems: 'center',
                                                                            gap: '8px'
                                                                        }}>
                                                                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ flexShrink: 0 }}>
                                                                                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                                                                                <line x1="12" y1="9" x2="12" y2="13" />
                                                                                <line x1="12" y1="17" x2="12.01" y2="17" />
                                                                            </svg>
                                                                            <span>Görsel kanallarında paylaşım yapabilmek için mutlaka bir görsel eklemelisiniz.</span>
                                                                        </div>
                                                                    )}

                                                                    {!isGhost && (
                                                                        <ComposerAttachmentTray
                                                                            attachments={attachmentDrafts}
                                                                            detectedYouTube={detectedYouTube}
                                                                            onRemoveAttachment={handleRemoveAttachmentDraft}
                                                                            onUpdateAttachment={handleUpdateAttachmentDraft}
                                                                            onClearAll={handleClearAttachmentDrafts}
                                                                        />
                                                                    )}

                                                                    {isGhost ? (
                                                                        <div className="ghost-channel-notice" style={{
                                                                            backgroundColor: '#0c0c0c',
                                                                            borderTop: '1px solid #222',
                                                                            color: '#888',
                                                                            padding: '14px 20px',
                                                                            display: 'flex',
                                                                            alignItems: 'center',
                                                                            justifyContent: 'center',
                                                                            gap: '10px',
                                                                            fontSize: '13px'
                                                                        }}>
                                                                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" style={{ opacity: 0.7 }}>
                                                                                <path d="M12 2a5 5 0 0 0-5 5v14l3-2 2 2 2-2 3 2V7a5 5 0 0 0-5-5z" />
                                                                                <circle cx="10" cy="8" r="1" fill="currentColor" />
                                                                                <circle cx="14" cy="8" r="1" fill="currentColor" />
                                                                            </svg>
                                                                            <span>Hayalet Modu: Salt okunur izleme modundasınız. Kanalda mesaj ve gönderi paylaşılamaz.</span>
                                                                        </div>
                                                                    ) : (
                                                                        <div className={`message-input-wrapper portal-composer-wrapper${isComposerExpanded ? ' is-expanded' : ''}`}>
                                                                            <button
                                                                                ref={plusButtonRef}
                                                                                type="button"
                                                                                className={`input-action-btn upload-btn ${showPlusMenu ? 'active' : ''}`}
                                                                                onClick={handlePlusToggle}
                                                                                title="Dosya veya medya ekle"
                                                                                aria-label="Dosya veya medya ekle"
                                                                            >
                                                                                <svg
                                                                                    width="18"
                                                                                    height="18"
                                                                                    viewBox="0 0 24 24"
                                                                                    fill="currentColor"
                                                                                >
                                                                                    <path d="M12 2C6.48 2 2 6.48 2 12C2 17.52 6.48 22 12 22C17.52 22 22 17.52 22 12C22 6.48 17.52 2 12 2ZM16 13H13V16C13 16.55 12.55 17 12 17C11.45 17 11 16.55 11 16V13H8C7.45 13 7 12.55 7 12C7 11.45 7.45 11 8 11H11V8C11 7.45 11.45 7 12 7C12.55 7 13 7.45 13 8V11H16C16.55 11 17 11.45 17 12C17 12.55 16.55 13 16 13Z" />
                                                                                </svg>
                                                                            </button>

                                                                            <textarea
                                                                                ref={composerTextareaRef}
                                                                                rows={1}
                                                                                className="composer-textarea"
                                                                                enterKeyHint="enter"
                                                                                placeholder={
                                                                                    isImageChannel
                                                                                        ? 'Gönderi paylaşmak için bir görsel ekleyin...'
                                                                                        : `#${activeChannelObj?.name || '...'} kanalına mesaj gönder`
                                                                                }
                                                                                aria-label={
                                                                                    isImageChannel
                                                                                        ? 'Gönderi açıklaması'
                                                                                        : `#${activeChannelObj?.name || 'kanal'} gönderi açıklaması`
                                                                                }
                                                                                value={messageText}
                                                                                onChange={(e) => {
                                                                                    setMessageText(e.target.value);
                                                                                }}
                                                                                onPaste={handleComposerPaste}
                                                                                onKeyDown={(e) => {
                                                                                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                                                                        e.preventDefault();
                                                                                        handleSendMessage();
                                                                                    }
                                                                                }}
                                                                            />
                                                                            <div className="input-right-actions">
                                                                                {(uploadLoading || activeUpload?.status === 'uploading') ? (
                                                                                    <div className="compose-uploading-actions">
                                                                                        <div className="compose-spinner-wrapper" style={{ width: '22px', height: '22px' }}>
                                                                                            <div className="compose-spinner" style={{ width: '22px', height: '22px', borderTopColor: 'var(--primary-color)' }} />
                                                                                            <span className="compose-progress-text" style={{ fontSize: '7.5px', color: 'var(--text-primary)' }}>
                                                                                                {activeUpload?.status === 'uploading' ? Math.round(activeUpload.progress || 0) : uploadPercentage}%
                                                                                            </span>
                                                                                        </div>
                                                                                        <button
                                                                                            type="button"
                                                                                            className="compose-cancel-upload-btn"
                                                                                            onClick={() => handleCancelPostUpload()}
                                                                                            title="Paylaşımı iptal et"
                                                                                            aria-label="Paylaşımı iptal et"
                                                                                        >
                                                                                            <X size={14} strokeWidth={2.2} />
                                                                                            <span>İptal</span>
                                                                                        </button>
                                                                                    </div>
                                                                                ) : (
                                                                                    <button
                                                                                        className="input-action-btn send-btn"
                                                                                        onClick={handleSendMessage}
                                                                                        disabled={
                                                                                            isImageChannel
                                                                                                ? attachmentDrafts.length === 0
                                                                                                : (!messageText.trim() && attachmentDrafts.length === 0)
                                                                                        }
                                                                                        title="Gönder"
                                                                                        style={{
                                                                                            color:
                                                                                                messageText.trim() || attachmentDrafts.length > 0
                                                                                                    ? 'var(--primary-color)'
                                                                                                    : 'var(--text-tertiary)',
                                                                                        }}
                                                                                    >
                                                                                        <SendHorizontal size={20} />
                                                                                    </button>
                                                                                )}
                                                                            </div>
                                                                        </div>
                                                                    )}
                                                                    {/* Portal Typing Indicator */}
                                                                    {portalTypingUsers && portalTypingUsers.length > 0 && (
                                                                        <div className="portal-typing-indicator" style={{ marginTop: '8px' }}>
                                                                            <div className="typing-avatars-group">
                                                                                {portalTypingUsers.map((typer) => (
                                                                                    <img
                                                                                        key={typer.userId}
                                                                                        src={getImageUrl(typer.avatar)}
                                                                                        alt={typer.displayName}
                                                                                        className="typing-avatar"
                                                                                        title={typer.displayName}
                                                                                    />
                                                                                ))}
                                                                            </div>
                                                                            <span className="typing-text">
                                                                                {portalTypingUsers.length === 1 ? (
                                                                                    <><strong>{portalTypingUsers[0].displayName}</strong> yazıyor...</>
                                                                                ) : portalTypingUsers.length === 2 ? (
                                                                                    <><strong>{portalTypingUsers[0].displayName}</strong> ve <strong>{portalTypingUsers[1].displayName}</strong> yazıyor...</>
                                                                                ) : (
                                                                                    <><strong>{portalTypingUsers[0].displayName}</strong> ve {portalTypingUsers.length - 1} kişi daha yazıyor...</>
                                                                                )}
                                                                            </span>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            ) : (
                                                                <div className="channel-input-area" style={{ padding: '0 20px 24px 20px', backgroundColor: 'transparent', borderTop: 'none' }}>
                                                                    <div style={{
                                                                        display: 'flex',
                                                                        justifyContent: 'space-between',
                                                                        alignItems: 'center',
                                                                        background: 'var(--glass-bg)',
                                                                        padding: '12px 20px',
                                                                        borderRadius: '8px',
                                                                        border: '1px solid var(--glass-border)',
                                                                        backdropFilter: 'blur(20px) saturate(160%)',
                                                                        WebkitBackdropFilter: 'blur(20px) saturate(160%)',
                                                                        boxShadow: 'var(--glass-shadow)'
                                                                    }}>
                                                                        <span style={{ color: 'var(--text-secondary)', fontWeight: 500, fontSize: '14px' }}>
                                                                            Bu kanalda mesaj göndermek için {user ? 'portala katılmalısın.' : 'giriş yapmalısın.'}
                                                                        </span>
                                                                        {user ? (
                                                                            <button
                                                                                className="privacy-join-btn"
                                                                                onClick={handleJoin}
                                                                                disabled={portal.isRequested}
                                                                                style={{ margin: 0, padding: '8px 16px', borderRadius: '4px', fontSize: '13px', minWidth: 'auto', width: 'auto' }}
                                                                            >
                                                                                {portal.isRequested ? 'İstek Gönderildi' : 'Portala Katıl'}
                                                                            </button>
                                                                        ) : (
                                                                            <button
                                                                                className="privacy-join-btn"
                                                                                onClick={() => navigate('/login')}
                                                                                style={{ margin: 0, padding: '8px 16px', borderRadius: '4px', fontSize: '13px', minWidth: 'auto', width: 'auto' }}
                                                                            >
                                                                                Giriş Yap
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </>
                                                    )}
                                                </>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* Members Sidebar (Right Column) */}
                                {showMembers && (
                                    <MembersSidebar
                                        members={[
                                            ...(portal.owner ? [{ ...portal.owner, role: 'owner' }] : []),
                                            ...(portal.admins || []).map(a => ({ ...a, role: 'admin' })),
                                            ...(portal.members || [])
                                        ].filter((m, index, self) => {
                                            const mId = String(m._id || m.id || m);
                                            return m && self.findIndex(s => String(s._id || s.id || s) === mId) === index;
                                        })}
                                        onClose={() => setShowMembers(false)}
                                    />
                                )}
                            </>
                        );
                    })()}
                </main >
            </div>

            {/* New Settings Modal Integration */}
            {editing && settingsTab !== 'notifications' && (
                <Suspense fallback={null}>
                    <PortalSettingsModal
                        portal={portal}
                        currentUser={user}
                        initialTab={settingsTab}
                        onClose={() => setEditing(false)}
                        onUpdate={(updatedPortal) => {
                            setPortal(updatedPortal);
                            syncPortalInUser?.(updatedPortal);
                        }}
                    />
                </Suspense>
            )}

            {/* Portal Notifications Section */}
            {editing && settingsTab === 'notifications' && (
                <div
                    className="portal-notifications-modal"
                    onClick={() => setEditing(false)}
                >
                    <div
                        className="notifications-modal-content"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <button
                            type="button"
                            className="close-notifications-btn"
                            onClick={() => setEditing(false)}
                            aria-label="Portal ayarlarını kapat"
                            title="Kapat"
                        >
                            <svg
                                width="24"
                                height="24"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                            >
                                <line x1="18" y1="6" x2="6" y2="18"></line>
                                <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                        </button>
                        <Suspense fallback={null}>
                            <PortalNotifications
                                portalId={portal._id}
                                portalChannels={portal.channels || []}
                                onUpdate={fetchPortalData}
                            />
                        </Suspense>
                    </div>
                </div>
            )}

            {showPortalInfo && portal && (
                <PortalInfoModal
                    portal={portal}
                    onClose={() => setShowPortalInfo(false)}
                    isMobile={isMobileView}
                    onOpenSettings={() => {
                        setShowPortalInfo(false);
                        setSettingsTab('overview');
                        setEditing(true);
                    }}
                    onLeave={() => {
                        setShowPortalInfo(false);
                        setIsMember(false);
                        navigate('/');
                    }}
                />
            )}
            {showCameraModal && createPortal(
                <CameraCaptureModal
                    isOpen={showCameraModal}
                    onClose={() => setShowCameraModal(false)}
                    onCapture={handleCameraCapture}
                />,
                document.body
            )}
            {showAudioPopover && createPortal(
                <AudioRecorderPopover
                    isOpen={showAudioPopover}
                    onClose={() => setShowAudioPopover(false)}
                    onAttach={handleAudioAttach}
                />,
                document.body
            )}
            {showFilePickerModal && createPortal(
                <FileFolderPickerModal
                    isOpen={showFilePickerModal}
                    onClose={() => setShowFilePickerModal(false)}
                    onFilesSelected={handlePickerFilesSelected}
                    onFolderPackaged={handleFolderPackaged}
                />,
                document.body
            )}
        </div>
    );
};

export default Portal;
