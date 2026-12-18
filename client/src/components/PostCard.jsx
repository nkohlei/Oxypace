import { useState, useEffect, useCallback, useRef, useMemo, memo } from 'react';
import { createPortal } from 'react-dom';
import { shouldShowTranslation } from '../utils/languageUtils';
import { Link, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { useGlobalStore } from '../store/useGlobalStore';
import { setCached } from '../utils/memoryCache';
import { saveFeedReturnContext } from '../utils/feedReturnContext';
import { getImageUrl } from '../utils/imageUtils';
import CommentSection from './CommentSection';
import ShareModal from './ShareModal';
import UserAvatar from './UserAvatar';
import FadeTruncateText from './FadeTruncateText';
import UserBadges from './UserBadges';
import { linkifyText, truncateAndLinkifyText, extractFirstUrl } from '../utils/linkify';
import VideoPlayer from './VideoPlayer';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import './PostCard.css';
import './MessageBubble.css';
import LinkPreview from './LinkPreview';
import { Youtube, Pin, MoreHorizontal, Bookmark, Download, Send, PinOff, Trash2, Flag, Quote, Heart, MessageCircle, Share2, Eye, Reply, Link as LinkIcon, Globe, Lock, Maximize2, Archive, Copy, Check, Film, Bot, X } from 'lucide-react';
import { downloadFile as nativeDownloadFile } from '../utils/downloadHelper';
import QuotePortalModal from './QuotePortalModal';
import QuotedPost from './QuotedPost';
import ReportModal from './ReportModal';
import VideoDownloadModal from './VideoDownloadModal';
import PostImageGallery from './PostImageGallery';
import PromotedPortalCard from './PromotedPortalCard';
import PostAttachments from './PostAttachments';
import { extractYouTubeInfo } from '../utils/mediaAttachments';

// One-way lazy mount: mounts <VideoPlayer> once it approaches the viewport and keeps it mounted
// so scrolling away and back never collapses the card or reloads video from scratch.
// Network & playback isolation is enforced inside VideoPlayer (single centered active video).
const LazyVideoSlot = ({ poster, eagerMount = false, initialWidth = 0, initialHeight = 0, ...videoProps }) => {
    const slotRef = useRef(null);
    const [hasMounted, setHasMounted] = useState(Boolean(eagerMount));

    useEffect(() => {
        if (hasMounted) return;
        const node = slotRef.current;
        if (!node || typeof IntersectionObserver === 'undefined') {
            setHasMounted(true);
            return;
        }

        const observer = new IntersectionObserver(
            (entries) => {
                const entry = entries[0];
                if (entry?.isIntersecting) {
                    setHasMounted(true);
                    observer.disconnect();
                }
            },
            { rootMargin: '800px 0px', threshold: 0 }
        );

        observer.observe(node);
        return () => observer.disconnect();
    }, [hasMounted]);

    const w = Number(initialWidth) || 0;
    const h = Number(initialHeight) || 0;
    const ratio = w > 0 && h > 0 ? w / h : 16 / 9;
    const placeholderOrient = ratio < 0.85 ? 'media-orient-portrait' : ratio <= 1.08 ? 'media-orient-square' : 'media-orient-landscape';
    const placeholderStyle = ratio < 0.85 ? undefined : { aspectRatio: `${Math.min(ratio, 2.65)}` };

    return (
        <div ref={slotRef}>
            {hasMounted ? (
                <VideoPlayer poster={poster} initialWidth={w} initialHeight={h} {...videoProps} />
            ) : (
                <div className={`lazy-video-placeholder native-player-container v16-scale ${placeholderOrient}`} style={placeholderStyle}>
                    {poster && <img src={poster} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />}
                </div>
            )}
        </div>
    );
};

// Lightweight YouTube facade — loads iframe only on click
const YouTubeFacade = ({ media }) => {
    const [showIframe, setShowIframe] = useState(false);
    const containerRef = useRef(null);
    const iframeRef = useRef(null);

    const getVideoId = (url) => {
        try {
            const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
            const match = url.match(regExp);
            return (match && match[2].length === 11) ? match[2] : null;
        } catch { return null; }
    };

    const videoId = getVideoId(media);

    useEffect(() => {
        if (!showIframe) return;

        const observer = new IntersectionObserver(
            ([entry]) => {
                if (entry.intersectionRatio < 0.20) {
                    if (iframeRef.current) {
                        // Pause Video
                        iframeRef.current.contentWindow?.postMessage(
                            JSON.stringify({ event: 'command', func: 'pauseVideo', args: '' }),
                            '*'
                        );
                        // Mute Video
                        iframeRef.current.contentWindow?.postMessage(
                            JSON.stringify({ event: 'command', func: 'mute', args: '' }),
                            '*'
                        );
                    }
                }
            },
            { threshold: [0, 0.20, 1.0] }
        );

        if (containerRef.current) {
            observer.observe(containerRef.current);
        }

        return () => {
            observer.disconnect();
        };
    }, [showIframe]);

    if (!videoId) return null;

    return (
        <div ref={containerRef} className="youtube-embed-container" style={{
            position: 'relative',
            width: '100%',
            maxWidth: '622px',
            aspectRatio: '16/9',
            borderRadius: '12px',
            overflow: 'hidden',
            backgroundColor: '#000',
            cursor: showIframe ? 'default' : 'pointer',
            zIndex: 1
        }}>
            {showIframe ? (
                <iframe
                    ref={iframeRef}
                    src={`https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0&enablejsapi=1`}
                    style={{ width: '100%', height: '100%', border: 'none' }}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    title="YouTube Video"
                    referrerPolicy="strict-origin-when-cross-origin"
                />
            ) : (
                <div onClick={() => setShowIframe(true)} style={{ width: '100%', height: '100%', position: 'relative' }}>
                    <img
                        src={`https://img.youtube.com/vi/${videoId}/hqdefault.jpg`}
                        alt="YouTube Video"
                        loading="lazy"
                        decoding="async"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        width="622"
                        height="350"
                    />
                    <div style={{
                        position: 'absolute', inset: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: 'rgba(0,0,0,0.3)'
                    }}>
                        <svg height="64" width="64" viewBox="0 0 68 48">
                            <path d="M66.52,7.74c-0.78-2.93-2.49-5.41-5.42-6.19C55.79,.13,34,0,34,0S12.21,.13,6.9,1.55 C3.97,2.33,2.27,4.81,1.48,7.74C0.06,13.05,0,24,0,24s0.06,10.95,1.48,16.26c0.78,2.93,2.49,5.41,5.42,6.19 C12.21,47.87,34,48,34,48s21.79-0.13,27.1-1.55c2.93-0.78,4.64-3.26,5.42-6.19C67.94,34.95,68,24,68,24S67.94,13.05,66.52,7.74z" fill="#FF0000"></path>
                            <path d="M 45,24 27,14 27,34" fill="#FFFFFF"></path>
                        </svg>
                    </div>
                </div>
            )}
        </div>
    );
};


const PostCard = ({ post, onDelete, onUnsave, onPin, onArchive, onCancelUpload, isAdmin, portalPrivacy = null, priorityMount = false }) => {
    const { user, updateUser, token: authContextToken } = useAuth(); // Destructure updateUser and token

    const navigate = useNavigate();

    const [isPubliclyAccessible, setIsPubliclyAccessible] = useState(Boolean(post.isPubliclyAccessible));
    const [accessibilitySaving, setAccessibilitySaving] = useState(false);

    useEffect(() => {
        setIsPubliclyAccessible(Boolean(post.isPubliclyAccessible));
    }, [post.isPubliclyAccessible]);

    const effectivePortalPrivacy = portalPrivacy || post?.portal?.privacy || null;
    const isPrivatePortalPost = effectivePortalPrivacy === 'private' || effectivePortalPrivacy === 'restricted';

    const handleTogglePublicAccessibility = async () => {
        if (accessibilitySaving || !post?._id) return;
        const nextVal = !isPubliclyAccessible;
        setAccessibilitySaving(true);
        setIsPubliclyAccessible(nextVal);
        try {
            const activeToken = authContextToken || localStorage.getItem('token');
            const res = await axios.put(
                `/api/posts/${post._id}/accessibility`,
                { isPubliclyAccessible: nextVal },
                activeToken ? { headers: { Authorization: `Bearer ${activeToken}` } } : undefined
            );
            const confirmed = Boolean(res.data?.isPubliclyAccessible);
            setIsPubliclyAccessible(confirmed);
            post.isPubliclyAccessible = confirmed;
        } catch (err) {
            setIsPubliclyAccessible(!nextVal);
            console.error('Toggle post accessibility error:', err);
        } finally {
            setAccessibilitySaving(false);
        }
    };


    const [saved, setSaved] = useState(() =>
        Boolean(user?.savedPosts?.some((id) => String(id) === String(post._id)))
    );
    const [showMenu, setShowMenu] = useState(false);
    const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
    const moreBtnRef = useRef(null);
    const floatingMenuRef = useRef(null);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [showQuoteModal, setShowQuoteModal] = useState(false);
    const [showReportModal, setShowReportModal] = useState(false);
    const [showDownloadModal, setShowDownloadModal] = useState(false);
    const [isExpanded, setIsExpanded] = useState(false);
    const MAX_LENGTH = 150;

    const handleMenuToggle = (e) => {
        e.stopPropagation();
        setShowMenu(prev => {
            if (!prev && moreBtnRef.current) {
                const rect = moreBtnRef.current.getBoundingClientRect();
                const menuWidth = window.innerWidth <= 768 ? 140 : 165;
                setMenuPosition({
                    top: rect.bottom + 6,
                    left: Math.max(10, rect.right - menuWidth),
                });
            }
            return !prev;
        });
    };


    // Translation State
    const [isTranslated, setIsTranslated] = useState(false);
    const [translatedText, setTranslatedText] = useState('');
    const [isTranslating, setIsTranslating] = useState(false);

    const handleTranslate = async () => {
        if (isTranslated) {
            setIsTranslated(false);
            return;
        }

        if (translatedText) {
            setIsTranslated(true);
            return;
        }

        setIsTranslating(true);
        try {
            // Call our new high-accuracy backend translation service
            const response = await axios.post('/api/translate', { 
                text: post.content,
                target: 'tr'
            });

            if (response.data && response.data.translated) {
                setTranslatedText(response.data.translated);
                setIsTranslated(true);
            }
        } catch (error) {
            console.error('Translation failed:', error);
            alert('Çeviri şu an yapılamıyor, lütfen daha sonra tekrar dene.');
        } finally {
            setIsTranslating(false);
        }
    };

    const cachedUser = useGlobalStore(state => state.usersCache[post.author?._id]);

    const authorBase = post.author ? {
        ...post.author,
        ...cachedUser,
        isDeleted: post.author.isDeleted || cachedUser?.isDeleted,
        profile: {
            ...post.author.profile,
            ...(cachedUser?.profile || {})
        }
    } : null;

    // Safe check for author existence (Process orphaned posts)
    const author = authorBase || {
        _id: 'deleted',
        username: 'Silinmiş Kullanıcı',
        profile: { displayName: 'Silinmiş Kullanıcı', avatar: null },
    };

    const isOwnPost = user?._id === author._id;

    const lastSyncedPostIdRef = useRef(post._id);
    if (lastSyncedPostIdRef.current !== post._id) {
        lastSyncedPostIdRef.current = post._id;
        const nextSaved = Boolean(user?.savedPosts?.some((id) => String(id) === String(post._id)));
        if (nextSaved !== saved) {
            setSaved(nextSaved);
        }
    }

    const formatDate = (date) => {
        const now = new Date();
        const postDate = new Date(date);
        const diff = now - postDate;
        const minutes = Math.floor(diff / 60000);
        const hours = Math.floor(diff / 3600000);
        const days = Math.floor(diff / 86400000);

        if (minutes < 1) return 'şimdi';
        if (minutes < 60) return `${minutes}d`;
        if (hours < 24) return `${hours}s`;
        if (days < 7) return `${days}g`;
        return postDate.toLocaleDateString('tr-TR');
    };




    const handleSave = async () => {
        if (!user) {
            navigate('/login');
            return;
        }
        try {
            // Optimistic update
            const startSavedState = saved;
            setSaved(!startSavedState);

            const response = await axios.post(`/api/users/me/save/${post._id}`);

            // Sync with global context to prevent reversion
            if (response.data.saved !== startSavedState) {
                const currentSavedPosts = user.savedPosts || [];
                let newSavedPosts;

                if (response.data.saved) {
                    // Add to saved
                    newSavedPosts = [...currentSavedPosts, post._id];
                } else {
                    // Remove from saved
                    newSavedPosts = currentSavedPosts.filter(
                        (id) => String(id) !== String(post._id)
                    );
                }

                updateUser({ ...user, savedPosts: newSavedPosts });
            }

            setSaved(response.data.saved);
            if (!response.data.saved && onUnsave) {
                onUnsave(post._id);
            }
        } catch (error) {
            console.error('Save error:', error);
            // Revert on error
            setSaved(saved);
        }
    };


    const handleDelete = async () => {
        try {
            const activeToken = authContextToken || localStorage.getItem('token');
            const config = activeToken ? { headers: { Authorization: `Bearer ${activeToken}` } } : {};
            await axios.delete(`/api/posts/${post._id}`, config);
            setShowDeleteConfirm(false);
            if (onDelete) {
                onDelete(post._id);
            }
        } catch (error) {
            console.error('Delete error:', error);
        }
    };

    const handleArchiveToggle = async (e) => {
        if (e) e.stopPropagation();
        try {
            const activeToken = authContextToken || localStorage.getItem('token');
            const config = activeToken ? { headers: { Authorization: `Bearer ${activeToken}` } } : {};
            const endpoint = post.isArchived ? `/api/posts/${post._id}/unarchive` : `/api/posts/${post._id}/archive`;
            const response = await axios.put(endpoint, {}, config);
            setShowMenu(false);
            if (onArchive) {
                onArchive(post._id, response.data.isArchived);
            }
        } catch (error) {
            console.error('Failed to toggle archive status:', error);
        }
    };

    const [showShareModal, setShowShareModal] = useState(false);
    const [copiedVideoId, setCopiedVideoId] = useState(false);

    const handleCopyVideoId = (e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        if (post._id) {
            navigator.clipboard.writeText(post._id);
            setCopiedVideoId(true);
            setTimeout(() => setCopiedVideoId(false), 2000);
        }
    };

    const handleShare = () => {
        setShowShareModal(true);
    };

    const handleQuote = (e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        
        if (!user) {
            navigate('/login');
            return;
        }

        setShowMenu(false);
        setShowQuoteModal(true);
    };

    const handlePortalSelect = (portalId, channelId) => {
        setShowQuoteModal(false);
        navigate(`/portal/${portalId}?channel=${channelId}`, { state: { quotedPostId: post._id, quotedPost: post, selectedChannelId: channelId } });
    };

    const getDownloadUrlForQuality = (post, prefQuality, prefFormat = 'mp4') => {
        const qualities = post.videoQualities || {};
        const url720  = post.video720  || qualities.video720  || qualities.p720  || qualities['720p'];
        const url360  = post.video360  || qualities.video360  || qualities.p360  || qualities['360p'];
        const url144  = post.video144  || qualities.video144  || qualities.p144  || qualities['144p'];
        const url1080 = post.video1080 || qualities.video1080 || qualities.p1080 || qualities['1080p'];
        const url1440 = post.video1440 || qualities.video1440 || qualities.p1440 || qualities['1440p'];
        const url2160 = post.video2160 || qualities.video2160 || qualities.p2160 || qualities['2160p'];
        const rawMedia = Array.isArray(post.media) ? post.media[0] : (post.media || post.videoUrl);

        if (prefFormat === 'mp4') {
            // Evrensel MP4: Galeri uyumlu H.264 transcode akışlarını önceliklendir
            if (prefQuality === '2160' && url2160) return url2160;
            if (prefQuality === '1440' && url1440) return url1440;
            if (prefQuality === '1080' && url1080) return url1080;
            if (prefQuality === '720' && url720) return url720;
            if (prefQuality === '360' && url360) return url360;
            if (prefQuality === '144' && url144) return url144;

            if (url2160 && prefQuality === '2160') return url2160;
            if (url1440) return url1440;
            if (url1080) return url1080;
            if (url720) return url720;
            if (url360) return url360;
            if (url144) return url144;
            if (url2160) return url2160;
            return rawMedia;
        } else {
            // Orijinal: En yüksek ham kaynak dosyasını önceliklendir
            if (prefQuality === '2160' && url2160) return url2160;
            if (prefQuality === '1080' && url1080) return url1080;
            if (prefQuality === '720' && url720) return url720;
            if (prefQuality === '360' && url360) return url360;
            if (prefQuality === '144' && url144) return url144;

            if (url2160) return url2160;
            if (url1080) return url1080;
            if (url720) return url720;
            return rawMedia;
        }
    };

    const handleDownload = async (e) => {
        if (e) e.stopPropagation();
        if (Array.isArray(post.attachments) && post.attachments.length > 0 && ['mixed', 'audio', 'file', 'folder'].includes(post.mediaType)) {
            for (const att of post.attachments) {
                if (att?.url && att.kind !== 'youtube') {
                    const res = await nativeDownloadFile(getImageUrl(att.url), att.name || `oxypace-ek-${Date.now()}`);
                    if (res?.cancelled) break;
                }
            }
            setShowMenu(false);
            return;
        }
        if (post.pdfUrl) {
            const url = getImageUrl(post.pdfUrl);
            const filename = post.pdfName || 'Doküman.pdf';
            await nativeDownloadFile(url, filename);
            setShowMenu(false);
            return;
        }

        if (!post.media) return;

        if (post.mediaType === 'video') {
            const downloadPref = user?.settings?.video?.downloadQuality || 'ask';
            const formatPref = user?.settings?.video?.downloadFormat || 'ask';
            if (downloadPref === 'ask' || formatPref === 'ask') {
                setShowDownloadModal(true);
                setShowMenu(false);
                return;
            }

            const targetUrl = getDownloadUrlForQuality(post, downloadPref, formatPref);
            const ext = (targetUrl.split('?')[0].split('.').pop() || 'mp4').toLowerCase();
            const cleanExt = ['mp4', 'webm', 'mov'].includes(ext) ? ext : 'mp4';
            const postIdShort = (post._id ? post._id.toString().slice(-6) : Date.now().toString().slice(-6));
            const timeShort = Date.now().toString().slice(-4);
            const filename = `oxypace-video-${downloadPref || 'hd'}-${formatPref}-${postIdShort}-${timeShort}.${cleanExt}`;
            await nativeDownloadFile(getImageUrl(targetUrl), filename);
            setShowMenu(false);
            return;
        } else if (Array.isArray(post.media)) {
            // Download all images sequentially; stop immediately if user taps Cancel
            for (let i = 0; i < post.media.length; i++) {
                const img = post.media[i];
                if (img) {
                    const url = getImageUrl(img);
                    const filename = url.split('/').pop() || `oxypace-post-${post._id}-${i + 1}.jpg`;
                    const res = await nativeDownloadFile(url, filename);
                    if (res?.cancelled) break;
                }
            }
        } else {
            const url = getImageUrl(post.media);
            const filename = url.split('/').pop() || `oxypace-post-${Date.now()}`;
            await nativeDownloadFile(url, filename);
        }
        setShowMenu(false);
    };



    // Placeholder handlers for new menu items

    // Placeholder handlers for new menu items
    const handleMenuAction = (action) => {
        setShowMenu(false);
        if (action === 'report') {
            setShowReportModal(true);
        }
    };

    // Auto-close menu on outside click & update position on scroll/resize (Mobile/General)
    useEffect(() => {
        if (!showMenu) return;

        const updatePosition = () => {
            if (moreBtnRef.current) {
                const rect = moreBtnRef.current.getBoundingClientRect();
                
                // If post has scrolled behind top header/input area (approx top 120px) or off-screen, auto-close
                if (rect.bottom < 110 || rect.top > window.innerHeight - 20) {
                    setShowMenu(false);
                    return;
                }

                const menuWidth = window.innerWidth <= 768 ? 140 : 165;
                setMenuPosition({
                    top: rect.bottom + 6,
                    left: Math.max(10, rect.right - menuWidth),
                });
            }
        };

        let rafId = null;
        const handleScrollOrResize = () => {
            if (rafId) return;
            rafId = requestAnimationFrame(() => {
                rafId = null;
                updatePosition();
            });
        };

        const handleClickOutside = (event) => {
            const clickedMenu = event.target.closest('.post-floating-menu');
            const clickedBtn = moreBtnRef.current && moreBtnRef.current.contains(event.target);
            if (!clickedMenu && !clickedBtn) {
                setShowMenu(false);
            }
        };

        const timer = setTimeout(() => {
            document.addEventListener('click', handleClickOutside);
            document.addEventListener('touchstart', handleClickOutside);
        }, 0);

        window.addEventListener('scroll', handleScrollOrResize, { passive: true, capture: true });
        window.addEventListener('resize', handleScrollOrResize, { passive: true });

        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            clearTimeout(timer);
            document.removeEventListener('click', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
            window.removeEventListener('scroll', handleScrollOrResize, { capture: true });
            window.removeEventListener('resize', handleScrollOrResize);
        };
    }, [showMenu]);

    const firstContentUrl = useMemo(() => extractFirstUrl(post.content), [post.content]);
    const canTranslateContent = useMemo(
        () => Boolean(post.content && shouldShowTranslation(post.content)),
        [post.content]
    );
    const renderedPostBody = useMemo(() => {
        const contentStr = isTranslated && translatedText ? translatedText : post.content;
        if (!contentStr) return null;

        if (contentStr.length <= MAX_LENGTH) {
            return linkifyText(contentStr, firstContentUrl);
        }

        if (isExpanded) {
            return (
                <>
                    {linkifyText(contentStr, firstContentUrl)}
                    <button
                        onClick={(e) => { e.stopPropagation(); setIsExpanded(false); }}
                        className="read-more-btn"
                        style={{
                            background: 'none',
                            border: 'none',
                            color: 'var(--primary-cyan)',
                            cursor: 'pointer',
                            padding: 0,
                            marginLeft: '4px',
                            fontWeight: 600,
                            fontSize: '0.95em'
                        }}
                    >
                        daha az gör
                    </button>
                </>
            );
        }

        const { elements, isTruncated } = truncateAndLinkifyText(contentStr, MAX_LENGTH, firstContentUrl);
        return (
            <>
                {elements}
                {isTruncated && (
                    <button
                        onClick={(e) => { e.stopPropagation(); setIsExpanded(true); }}
                        className="read-more-btn"
                        style={{
                            background: 'none',
                            border: 'none',
                            color: 'var(--primary-cyan)',
                            cursor: 'pointer',
                            padding: 0,
                            marginLeft: '4px',
                            fontWeight: 600,
                            fontSize: '0.95em'
                        }}
                    >
                        devamını gör
                    </button>
                )}
            </>
        );
    }, [isTranslated, translatedText, post.content, isExpanded, firstContentUrl]);

    const handleMouseLeave = () => {
        // Desktop: Close menu when cursor leaves the post card
        if (window.innerWidth > 768 && showMenu) {
            setShowMenu(false);
        }
    };


    return (
        <article
            id={`post-${post._id}`}
            className={`post-card twitter-layout ${post.isOptimistic ? 'optimistic' : ''}`}
            onMouseLeave={handleMouseLeave}
            style={{
                zIndex: showMenu ? 100 : 1,
            }}
        >
            {post.isOptimistic && !post.media && (
                <div className="post-card-upload-overlay" style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '10px',
                    background: 'rgba(6, 9, 19, 0.52)',
                    backdropFilter: 'blur(5px)',
                    zIndex: 10,
                    borderRadius: 'inherit'
                }}>
                    <div className="compose-spinner-wrapper" style={{ width: '40px', height: '40px' }}>
                        <div className="compose-spinner" style={{ width: '40px', height: '40px', border: '3px solid rgba(255, 255, 255, 0.14)', borderTopColor: 'var(--primary-cyan)' }} />
                        <span className="compose-progress-text" style={{ fontSize: '11px', color: '#fff' }}>
                            {post.uploadProgress !== undefined ? `${Math.round(post.uploadProgress)}%` : '0%'}
                        </span>
                    </div>
                    {onCancelUpload && (
                        <button
                            type="button"
                            className="post-upload-cancel-btn"
                            onClick={(e) => {
                                e.stopPropagation();
                                onCancelUpload(post._id);
                            }}
                        >
                            <X size={13} strokeWidth={2.2} />
                            <span>Paylaşımı İptal Et</span>
                        </button>
                    )}
                </div>
            )}
            {/* Left Column: Avatar */}
            <div className="post-left">
                <Link
                    to={`/profile/${author.username}`}
                    className="avatar-link"
                    onClick={(e) => {
                        e.stopPropagation();
                        saveFeedReturnContext(post);
                    }}
                >
                    <UserAvatar
                        src={
                            (author.profile?.avatar && /\.gif($|\?)/i.test(author.profile?.avatar))
                                ? author.profile?.avatar
                                : (author.profile?.lowResAvatar || author.profile?.avatar)
                        }
                        alt={author.username}
                        className="author-avatar"
                        size={40}
                        isDeleted={author.isDeleted}
                    />
                </Link>
            </div>

            {/* Right Column: Content */}
            <div className="post-right">
                {post.isPinned && (
                    <div
                        className="pinned-indicator"
                        style={{
                            fontSize: '11px',
                            color: 'var(--text-secondary)',
                            fontWeight: '700',
                            marginBottom: '4px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                        }}
                    >
                        <Pin size={12} fill="currentColor" />
                        Sabitlendi
                    </div>
                )}
                <div className="post-header-row">
                    <div className="post-header-left header-left">
                        <Link
                            to={`/profile/${author.username}`}
                            className="header-info-link"
                            onClick={(e) => {
                                e.stopPropagation();
                                saveFeedReturnContext(post);
                            }}
                        >
                            <FadeTruncateText className="author-name">
                                {author.profile?.displayName || author.username}
                            </FadeTruncateText>
                            {author.isDeleted && (
                                <span className="deleted-user-badge" style={{
                                    marginLeft: '6px',
                                    padding: '2px 6px',
                                    fontSize: '10px',
                                    fontWeight: 'bold',
                                    borderRadius: '4px',
                                    background: 'rgba(239, 68, 68, 0.15)',
                                    color: '#f87171',
                                    border: '1px solid rgba(239, 68, 68, 0.3)',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    verticalAlign: 'middle'
                                }}>
                                    Silinmiş Kullanıcı
                                </span>
                            )}
                            <UserBadges user={author} size={17.5} />
                            {author.isBot && (
                                <span className="bot-tag-pill" style={{
                                    marginLeft: '4px',
                                    padding: '1px 6px',
                                    fontSize: '10px',
                                    fontWeight: '700',
                                    borderRadius: '4px',
                                    background: 'rgba(99, 102, 241, 0.2)',
                                    color: '#818cf8',
                                    border: '1px solid rgba(99, 102, 241, 0.4)',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    letterSpacing: '0.04em',
                                    verticalAlign: 'middle',
                                    lineHeight: '1.2'
                                }} title="Otomatik Bot Hesabı">
                                    <Bot size={11} strokeWidth={2.5} /> BOT
                                </span>
                            )}
                            <FadeTruncateText className="author-username">@{author.username}</FadeTruncateText>
                        </Link>
                        <span className="post-time">· {formatDate(post.createdAt)}</span>
                    </div>

                    {/* Post action buttons - top right */}
                    <div className="post-action-buttons">
                        {/* Go to post page button */}
                        <button
                            className="post-action-btn"
                            aria-label="Gönderiyi göster"
                            title="Gönderiyi Göster"
                            onClick={(e) => {
                                e.stopPropagation();
                                saveFeedReturnContext(post);
                                navigate(`/post/${post._id}`, {
                                    state: { fromFeed: true, postId: String(post._id) },
                                });
                            }}
                        >
                            <Maximize2 size={16} />
                        </button>

                        {/* Three-dot menu button (horizontal) */}
                        <button
                            ref={moreBtnRef}
                            className="post-action-btn"
                            aria-label="Gönderi seçenekleri"
                            aria-haspopup="true"
                            aria-expanded={showMenu}
                            title="Daha Fazla"
                            onClick={handleMenuToggle}
                        >
                            <MoreHorizontal size={18} />
                        </button>

                        {/* Floating Context Menu (Portal based to blur all background content) */}
                        {showMenu && createPortal(
                            <div
                                ref={floatingMenuRef}
                                className="post-floating-menu"
                                style={{
                                    position: 'fixed',
                                    top: menuPosition.top,
                                    left: menuPosition.left,
                                    zIndex: 25,
                                }}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <div
                                    className="menu-item"
                                    onClick={() => {
                                        setShowMenu(false);
                                        handleQuote();
                                    }}
                                >
                                    <div className="menu-item-icon">
                                        <Quote size={17} />
                                    </div>
                                    <span className="menu-item-label">Alıntıla</span>
                                </div>

                                <div
                                    className="menu-item"
                                    onClick={() => {
                                        handleSave();
                                        setShowMenu(false);
                                    }}
                                >
                                    <div className="menu-item-icon">
                                        <Bookmark size={17} fill={saved ? 'currentColor' : 'none'} />
                                    </div>
                                    <span className="menu-item-label">{saved ? 'Kaydı Kaldır' : 'Kaydet'}</span>
                                </div>
                                
                                {(post.media || post.pdfUrl) && (
                                    <div
                                        className="menu-item"
                                        onClick={(e) => {
                                            setShowMenu(false);
                                            handleDownload(e);
                                        }}
                                    >
                                        <div className="menu-item-icon">
                                            <Download size={17} />
                                        </div>
                                        <span className="menu-item-label">İndir</span>
                                    </div>
                                )}

                                <div
                                    className="menu-item"
                                    onClick={() => {
                                        setShowMenu(false);
                                        handleShare();
                                    }}
                                >
                                    <div className="menu-item-icon">
                                        <Send size={17} />
                                    </div>
                                    <span className="menu-item-label">Gönder</span>
                                </div>

                                {isAdmin && (
                                    <>
                                        <div className="menu-divider"></div>
                                        <div
                                            className="menu-item"
                                            onClick={() => {
                                                setShowMenu(false);
                                                onPin(post._id);
                                            }}
                                        >
                                            <div className="menu-item-icon">
                                                {post.isPinned ? <PinOff size={17} /> : <Pin size={17} />}
                                            </div>
                                            <span className="menu-item-label">{post.isPinned ? 'Sabitlemeyi Kaldır' : 'Sabitle'}</span>
                                        </div>
                                    </>
                                )}

                                <div className="menu-divider"></div>

                                {isOwnPost && (
                                    <>
                                        {isPrivatePortalPost && (
                                            <div
                                                className="menu-item"
                                                onClick={() => {
                                                    setShowMenu(false);
                                                    handleTogglePublicAccessibility();
                                                }}
                                            >
                                                <div className="menu-item-icon">
                                                    {isPubliclyAccessible ? <Lock size={17} /> : <Globe size={17} />}
                                                </div>
                                                <span className="menu-item-label">
                                                    {isPubliclyAccessible ? 'Dış Erişimi Kapat' : 'Dış Erişime Aç'}
                                                </span>
                                            </div>
                                        )}
                                        <div
                                            className="menu-item"
                                            onClick={() => {
                                                setShowMenu(false);
                                                handleArchiveToggle();
                                            }}
                                        >
                                            <div className="menu-item-icon">
                                                <Archive size={17} />
                                            </div>
                                            <span className="menu-item-label">{post.isArchived ? 'Arşivden Çıkar' : 'Arşivle'}</span>
                                        </div>
                                        <div
                                            className="menu-item delete-item"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setShowMenu(false);
                                                setShowDeleteConfirm(true);
                                            }}
                                        >
                                            <div className="menu-item-icon">
                                                <Trash2 size={17} />
                                            </div>
                                            <span className="menu-item-label">Sil</span>
                                        </div>
                                    </>
                                )}
                                {!isOwnPost && (
                                    <div
                                        className="menu-item delete-item"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setShowMenu(false);
                                            handleMenuAction('report');
                                        }}
                                    >
                                        <div className="menu-item-icon">
                                            <Flag size={16} />
                                        </div>
                                        <span className="menu-item-label">Bildir</span>
                                    </div>
                                )}
                            </div>,
                            document.body
                        )}
                    </div>
                </div>

                {Boolean((isTranslated && translatedText) || (post.content && post.content.trim())) && (
                    <div className="post-content-text">
                        <p style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                            {renderedPostBody}
                        </p>
                        {canTranslateContent && (
                            <span
                                role="button"
                                tabIndex={0}
                                className={`translation-toggle ${isTranslated ? 'translated' : ''}`}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleTranslate();
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        handleTranslate();
                                    }
                                }}
                            >
                                {isTranslating
                                    ? 'Çevriliyor...'
                                    : isTranslated
                                        ? 'Orijinalini gör'
                                        : 'Çevirisini gör'}
                            </span>
                        )}
                    </div>
                )}

                {/* Promoted Portal Showcase Card */}
                {post.promotedPortal && (
                    <PromotedPortalCard portal={post.promotedPortal} />
                )}

                {/* Structured Rich / Mixed Attachments (Audio, Office/Web Docs, Folders, Mixed Media) */}
                {(() => {
                    const useRichAttachments = Array.isArray(post.attachments) && post.attachments.length > 0 && (
                        post.mediaType === 'mixed' ||
                        ['audio', 'file', 'folder'].includes(post.mediaType) ||
                        post.attachments.some((a) => ['audio', 'file', 'folder'].includes(a.kind))
                    );

                    if (useRichAttachments) {
                        const fsPostMenuItems = [
                            { id: 'quote', label: 'Alıntıla', icon: <Quote size={16} />, closesFullscreen: true, onClick: () => handleQuote() },
                            { id: 'save', label: saved ? 'Kaydı Kaldır' : 'Kaydet', icon: <Bookmark size={16} fill={saved ? 'currentColor' : 'none'} />, onClick: () => handleSave() },
                            ...((post.media || post.pdfUrl) ? [{ id: 'download', label: 'İndir', icon: <Download size={16} />, closesFullscreen: true, onClick: (e) => handleDownload(e) }] : []),
                            { id: 'share', label: 'Gönder', icon: <Send size={16} />, closesFullscreen: true, onClick: () => handleShare() },
                            ...(isAdmin ? [{ id: 'pin', label: post.isPinned ? 'Sabitlemeyi Kaldır' : 'Sabitle', icon: post.isPinned ? <PinOff size={16} /> : <Pin size={16} />, dividerBefore: true, onClick: () => onPin(post._id) }] : []),
                            ...(isOwnPost ? [
                                { id: 'archive', label: post.isArchived ? 'Arşivden Çıkar' : 'Arşivle', icon: <Archive size={16} />, dividerBefore: true, onClick: () => handleArchiveToggle() },
                                { id: 'delete', label: 'Sil', icon: <Trash2 size={16} />, danger: true, closesFullscreen: true, onClick: () => setShowDeleteConfirm(true) },
                            ] : [
                                { id: 'report', label: 'Bildir', icon: <Flag size={16} />, danger: true, dividerBefore: true, closesFullscreen: true, onClick: () => handleMenuAction('report') },
                            ]),
                        ];
                        return (
                            <PostAttachments
                                post={post}
                                showVideoIdBadge={false}
                                onCopyVideoId={handleCopyVideoId}
                                copiedVideoId={copiedVideoId}
                                postAuthor={author}
                                postCaption={(isTranslated && translatedText) ? translatedText : (post.content || '')}
                                postMenuItems={fsPostMenuItems}
                                onAuthorClick={(a) => a?.username && navigate(`/profile/${a.username}`)}
                            />
                        );
                    }

                    return null;
                })()}

                {/* PDF Document Card */}
                {!(Array.isArray(post.attachments) && post.attachments.length > 0 && (post.mediaType === 'mixed' || post.attachments.some((a) => ['audio', 'file', 'folder'].includes(a.kind)))) && post.pdfUrl && (
                    <div className="post-pdf-container" onClick={(e) => e.stopPropagation()}>
                        <div
                            className="pdf-glass-card"
                            onClick={(e) => {
                                e.preventDefault();
                                if (Capacitor.isNativePlatform()) {
                                    window.open(getImageUrl(post.pdfUrl), '_system');
                                } else {
                                    window.open(getImageUrl(post.pdfUrl), '_blank', 'noopener,noreferrer');
                                }
                            }}
                        >
                            {post.pdfThumbnailUrl ? (
                                <div className="pdf-thumbnail-wrapper">
                                    <img
                                        src={getImageUrl(post.pdfThumbnailUrl)}
                                        alt="PDF preview"
                                        className="pdf-thumbnail"
                                        loading="lazy"
                                        decoding="async"
                                        width="150"
                                        height="200"
                                    />
                                    <div className="pdf-badge">PDF</div>
                                </div>
                            ) : (
                                <div className="pdf-icon-placeholder">
                                    <div className="pdf-icon-text">PDF</div>
                                </div>
                            )}
                            <div className="pdf-info">
                                <span className="pdf-name" title={post.pdfName || 'Doküman.pdf'}>
                                    {post.pdfName || 'Doküman.pdf'}
                                </span>
                                <span className="pdf-size">
                                    {post.pdfSize ? (post.pdfSize / (1024 * 1024)).toFixed(2) + ' MB' : '0.00 MB'}
                                </span>
                            </div>
                            <button
                                className="pdf-download-btn"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleDownload(e);
                                }}
                                aria-label="PDF İndir"
                                title="İndir"
                            >
                                <Download size={18} />
                            </button>
                        </div>
                    </div>
                )}

                {/* Media */}
                {!(Array.isArray(post.attachments) && post.attachments.length > 0 && (post.mediaType === 'mixed' || ['audio', 'file', 'folder'].includes(post.mediaType) || post.attachments.some((a) => ['audio', 'file', 'folder'].includes(a.kind)))) && post.media && (
                    <div className="post-media" onClick={(e) => e.stopPropagation()}>
                        <div style={{ position: 'relative', width: '100%', maxWidth: '650px' }}>
                            {post.mediaType === 'video' || post.mediaType === 'videoUrl' ? (
                                <>
                                    <LazyVideoSlot
                                        eagerMount={priorityMount}
                                        src={post.mediaType === 'videoUrl' ? post.media : getImageUrl(post.media)}
                                        poster={post.videoThumbnail ? getImageUrl(post.videoThumbnail) : null}
                                        qualities={post.videoQualities}
                                        videoUrl={post.mediaType === 'videoUrl' ? post.media : getImageUrl(post.videoUrl)}
                                        lowVideoUrl={post.mediaType === 'videoUrl' ? post.media : getImageUrl(post.lowVideoUrl)}
                                        video144={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video144)}
                                        video360={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video360)}
                                        video720={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video720)}
                                        video1080={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video1080)}
                                        video1440={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video1440)}
                                        video2160={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video2160)}
                                        originalHeight={post.videoOriginalHeight}
                                        initialWidth={post.videoWidth || 0}
                                        initialHeight={post.videoHeight || 0}
                                        className="post-video-player"
                                        isProcessing={Boolean(post.mediaType === 'video' && post.isProcessing)}
                                        processingProgress={post.processingProgress}
                                        processingStage={post.processingStage}
                                        estimatedTime={post.estimatedTime}
                                        postAuthor={author}
                                        postCaption={(isTranslated && translatedText) ? translatedText : (post.content || '')}
                                        postMenuItems={[
                                            { id: 'quote', label: 'Alıntıla', icon: <Quote size={16} />, closesFullscreen: true, onClick: () => handleQuote() },
                                            { id: 'save', label: saved ? 'Kaydı Kaldır' : 'Kaydet', icon: <Bookmark size={16} fill={saved ? 'currentColor' : 'none'} />, onClick: () => handleSave() },
                                            ...((post.media || post.pdfUrl) ? [{ id: 'download', label: 'İndir', icon: <Download size={16} />, closesFullscreen: true, onClick: (e) => handleDownload(e) }] : []),
                                            { id: 'share', label: 'Gönder', icon: <Send size={16} />, closesFullscreen: true, onClick: () => handleShare() },
                                            ...(isAdmin ? [{ id: 'pin', label: post.isPinned ? 'Sabitlemeyi Kaldır' : 'Sabitle', icon: post.isPinned ? <PinOff size={16} /> : <Pin size={16} />, dividerBefore: true, onClick: () => onPin(post._id) }] : []),
                                            ...(isOwnPost ? [
                                                { id: 'archive', label: post.isArchived ? 'Arşivden Çıkar' : 'Arşivle', icon: <Archive size={16} />, dividerBefore: true, onClick: () => handleArchiveToggle() },
                                                { id: 'delete', label: 'Sil', icon: <Trash2 size={16} />, danger: true, closesFullscreen: true, onClick: () => setShowDeleteConfirm(true) },
                                            ] : [
                                                { id: 'report', label: 'Bildir', icon: <Flag size={16} />, danger: true, dividerBefore: true, closesFullscreen: true, onClick: () => handleMenuAction('report') },
                                            ]),
                                        ]}
                                        onAuthorClick={(a) => a?.username && navigate(`/profile/${a.username}`)}
                                    />
                                </>
                            ) : post.mediaType === 'youtube' ? (
                                <YouTubeFacade media={post.media} />
                            ) : (
                                <PostImageGallery
                                    media={post.media}
                                    feedMedia={post.feedMedia}
                                    mediaDimensions={post.mediaDimensions}
                                    isOptimistic={post.isOptimistic}
                                    priority={priorityMount}
                                />
                            )}
                            {post.isOptimistic && (
                                <div className="post-card-upload-overlay" style={{
                                    position: 'absolute',
                                    inset: 0,
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '10px',
                                    background: 'rgba(6, 9, 19, 0.52)',
                                    backdropFilter: 'blur(5px)',
                                    zIndex: 10,
                                    borderRadius: '14px'
                                }}>
                                    <div className="compose-spinner-wrapper" style={{ width: '40px', height: '40px' }}>
                                        <div className="compose-spinner" style={{ width: '40px', height: '40px', border: '3px solid rgba(255, 255, 255, 0.14)', borderTopColor: 'var(--primary-cyan)' }} />
                                        <span className="compose-progress-text" style={{ fontSize: '11px', color: '#fff' }}>
                                            {post.uploadProgress !== undefined ? `${Math.round(post.uploadProgress)}%` : '0%'}
                                        </span>
                                    </div>
                                    {onCancelUpload && (
                                        <button
                                            type="button"
                                            className="post-upload-cancel-btn"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                onCancelUpload(post._id);
                                            }}
                                        >
                                            <X size={13} strokeWidth={2.2} />
                                            <span>Paylaşımı İptal Et</span>
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* Quoted Post */}
                {post.quotedPost && (
                    <QuotedPost quotedPost={post.quotedPost} viewer={user} />
                )}

                {/* Link Preview — always below post content & compact when text/media/files exist */}
                {(() => {
                    if (post.promotedPortal) return null;
                    if (post.mediaType === 'videoUrl' || post.mediaType === 'youtube') return null;
                    if (!firstContentUrl) return null;
                    const isYt = Boolean(extractYouTubeInfo(firstContentUrl));
                    const hasYtEmbed = post.attachments?.some((a) => a.kind === 'youtube');
                    if (isYt && hasYtEmbed) return null;
                    const remainingText = (post.content || '').replace(firstContentUrl, '').trim();
                    const hasMediaOrFiles = Boolean(
                        post.media ||
                        post.pdfUrl ||
                        post.quotedPost ||
                        (Array.isArray(post.attachments) && post.attachments.length > 0)
                    );
                    const isCompact = Boolean(remainingText.length > 0 || hasMediaOrFiles);
                    return <LinkPreview url={firstContentUrl} postId={post._id} compact={isCompact} />;
                })()}

                {/* No Actions displayed below content */}
            </div>

            {/* Delete Modal */}
            {showDeleteConfirm && createPortal(
                <div className="delete-confirm-overlay" onClick={() => setShowDeleteConfirm(false)}
                    role="dialog" aria-label="Gönderi silme onayı" aria-modal="true">
                    <div className="delete-confirm-modal" onClick={(e) => e.stopPropagation()}>
                        <h3>Gönderiyi Sil</h3>
                        <p>Bu gönderi kalıcı olarak silinecek. Emin misin?</p>
                        <div className="confirm-buttons">
                            <button
                                type="button"
                                className="confirm-btn btn-cancel"
                                onClick={() => setShowDeleteConfirm(false)}
                            >
                                İptal
                            </button>
                            <button type="button" className="confirm-btn btn-delete" onClick={handleDelete}>
                                Sil
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {showQuoteModal && (
                <QuotePortalModal
                    portals={user?.portals || user?.joinedPortals || []}
                    onSelect={handlePortalSelect}
                    onClose={() => setShowQuoteModal(false)}
                />
            )}

            {showShareModal && (
                <ShareModal postId={post._id} onClose={() => setShowShareModal(false)} />
            )}

            {showReportModal && (
                <ReportModal
                    targetType="post"
                    targetId={post._id}
                    targetName={post.content ? (post.content.length > 60 ? post.content.substring(0, 60) + '...' : post.content) : 'Görsel / Video Paylaşımı'}
                    onClose={() => setShowReportModal(false)}
                />
            )}

            {showDownloadModal && (
                <VideoDownloadModal
                    isOpen={showDownloadModal}
                    onClose={() => setShowDownloadModal(false)}
                    post={post}
                    onDownload={async (url, label) => {
                        const ext = (url.split('?')[0].split('.').pop() || 'mp4').toLowerCase();
                        const cleanExt = ['mp4', 'webm', 'mov'].includes(ext) ? ext : 'mp4';
                        const tag = label ? label.toLowerCase().replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') : 'video';
                        const postIdShort = (post._id ? post._id.toString().slice(-6) : Date.now().toString().slice(-6));
                        const timeShort = Date.now().toString().slice(-4);
                        const filename = `oxypace-${tag}-${postIdShort}-${timeShort}.${cleanExt}`;
                        await nativeDownloadFile(getImageUrl(url), filename);
                    }}
                />
            )}
        </article>
    );
};

export default memo(PostCard);
