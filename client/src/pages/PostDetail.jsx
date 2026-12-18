import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { shouldShowTranslation } from '../utils/languageUtils';
import { useParams, useNavigate, Link } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import Navbar from '../components/Navbar';
import SubHeader from '../components/SubHeader';
import { getImageUrl, DEFAULT_USER_AVATAR } from '../utils/imageUtils';
import UserBadges from '../components/UserBadges';
import Footer from '../components/Footer';
import ShareModal from '../components/ShareModal';
import SEO from '../components/SEO';
import { useSocket } from '../context/SocketContext';
import VideoPlayer from '../components/VideoPlayer';
import { 
    MoreVertical, 
    Share2, 
    Bookmark, 
    Download, 
    Trash2,
    ChevronLeft,
    Globe,
    Copy,
    Check,
    Film
} from 'lucide-react';
import { downloadFile as nativeDownloadFile } from '../utils/downloadHelper';
import { openPortalSafe, isUserMemberOfPortal } from '../utils/portalNavigation';
import { Capacitor } from '@capacitor/core';
import './PostDetail.css';
import { linkifyText, extractFirstUrl } from '../utils/linkify';
import LinkPreview from '../components/LinkPreview';
import QuotedPost from '../components/QuotedPost';
import VideoDownloadModal from '../components/VideoDownloadModal';
import PostImageGallery from '../components/PostImageGallery';
import PostAttachments from '../components/PostAttachments';
import { extractYouTubeInfo } from '../utils/mediaAttachments';
import { getInAppChatReturnTarget } from '../utils/chatReturnContext';

// YouTube video ID'sini URL'den çıkar
const extractYouTubeId = (url) => {
    if (!url) return null;
    const patterns = [
        /youtu\.be\/([a-zA-Z0-9_-]{11})/,
        /youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})/,
        /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/,
        /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/,
    ];
    for (const pattern of patterns) {
        const match = url.match(pattern);
        if (match) return match[1];
    }
    return null;
};

// Post için SEO meta verilerini hesapla
const getPostSeoMeta = (post) => {
    if (!post) return {};
    const mediaUrl = Array.isArray(post.media) ? post.media[0] : post.media;
    
    if (post.mediaType === 'youtube') {
        const ytId = extractYouTubeId(mediaUrl);
        return {
            image: ytId ? `https://img.youtube.com/vi/${ytId}/maxresdefault.jpg` : undefined,
            videoUrl: undefined,
        };
    }
    
    if (post.mediaType === 'video' && mediaUrl) {
        return {
            image: mediaUrl,  // video URL thumbnail olarak
            videoUrl: mediaUrl,
        };
    }
    
    if ((post.mediaType === 'image' || post.mediaType === 'gif') && mediaUrl) {
        return {
            image: getImageUrl(mediaUrl),
            videoUrl: undefined,
        };
    }
    
    return {};
};

const PostDetail = () => {
    const { postId } = useParams();
    const navigate = useNavigate();
    const { user, token: authContextToken } = useAuth();
    const { socket, connected } = useSocket();
    
    const [post, setPost] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saved, setSaved] = useState(false);
    
    // Menu State
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
    const menuBtnRef = useRef(null);
    const menuRef = useRef(null);

    const handleMenuToggle = (e) => {
        e.stopPropagation();
        setIsMenuOpen(prev => {
            if (!prev && menuBtnRef.current) {
                const rect = menuBtnRef.current.getBoundingClientRect();
                const menuWidth = window.innerWidth <= 768 ? 140 : 165;
                setMenuPosition({
                    top: rect.bottom + 6,
                    left: Math.max(10, rect.right - menuWidth),
                });
            }
            return !prev;
        });
    };

    // Menu Click outside & scroll/resize listener
    useEffect(() => {
        if (!isMenuOpen) return;

        const updatePosition = () => {
            if (menuBtnRef.current) {
                const rect = menuBtnRef.current.getBoundingClientRect();
                
                // If post has scrolled behind top header or off-screen, auto-close
                if (rect.bottom < 80 || rect.top > window.innerHeight - 20) {
                    setIsMenuOpen(false);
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
            const clickedMenu = event.target.closest('.pd-dropdown-menu');
            const clickedBtn = menuBtnRef.current && menuBtnRef.current.contains(event.target);
            if (!clickedMenu && !clickedBtn) {
                setIsMenuOpen(false);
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
    }, [isMenuOpen]);

    // Translation State
    const [isTranslated, setIsTranslated] = useState(false);
    const [translatedText, setTranslatedText] = useState('');
    const [isTranslating, setIsTranslating] = useState(false);

    const [showShareModal, setShowShareModal] = useState(false);
    const [showDownloadModal, setShowDownloadModal] = useState(false);
    const [errorStatus, setErrorStatus] = useState(null);
    const [copiedVideoId, setCopiedVideoId] = useState(false);

    const handleCopyVideoId = (e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        if (post && post._id) {
            navigator.clipboard.writeText(post._id);
            setCopiedVideoId(true);
            setTimeout(() => setCopiedVideoId(false), 2000);
        }
    };

    useEffect(() => {
        fetchPost();
        
        // Socket listener for real-time updates
        if (socket && connected) {
            const handleUpdatePost = (updatedPost) => {
                if (String(updatedPost._id) === String(postId)) {
                    console.log('✅ PostDetail real-time update accepted');
                    setPost(updatedPost);
                }
            };
            socket.on('post:updated', handleUpdatePost);
            
            return () => {
                socket.off('post:updated', handleUpdatePost);
            };
        }
    }, [postId, socket, connected]);

    const fetchPost = async () => {
        try {
            const activeToken = authContextToken || localStorage.getItem('token');
            const config = activeToken ? { headers: { Authorization: `Bearer ${activeToken}` } } : {};
            const response = await axios.get(`/api/posts/${postId}`, config);
            setPost(response.data);
            setErrorStatus(null);
            // Check if user has saved this post (if user exists)
            // This usually requires a separate check or part of user object, 
            // but for now we rely on the handleSave toggle logic
        } catch (error) {
            const status = error.response?.status || 0;
            console.error('Failed to fetch post:', status, error.response?.data || error.message);
            setErrorStatus(status);
        } finally {
            setLoading(false);
        }
    };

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
            const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=tr&dt=t&q=${encodeURIComponent(post.content)}`;
            const response = await fetch(url);
            const data = await response.json();
            if (data && data[0]) {
                const translated = data[0].map((segment) => segment[0]).join('');
                setTranslatedText(translated);
                setIsTranslated(true);
            }
        } catch (error) {
            console.error('Translation failed:', error);
        } finally {
            setIsTranslating(false);
        }
    };

    const handleSave = async () => {
        if (!user) {
            navigate('/login');
            return;
        }
        try {
            const response = await axios.post(`/api/users/me/save/${postId}`);
            setSaved(response.data.saved);
            setIsMenuOpen(false);
        } catch (error) {
            console.error('Save error:', error);
        }
    };

    const handleShare = () => {
        setShowShareModal(true);
        setIsMenuOpen(false);
    };

    const handleDelete = async () => {
        if (window.confirm('Bu gönderiyi silmek istediğinizden emin misiniz?')) {
            try {
                const activeToken = authContextToken || localStorage.getItem('token');
                const config = activeToken ? { headers: { Authorization: `Bearer ${activeToken}` } } : {};
                await axios.delete(`/api/posts/${postId}`, config);
                navigate(-1);
            } catch (err) {
                console.error('Delete error:', err);
                alert('Gönderi silinemedi.');
            }
        }
    };

    const getDownloadUrlForQuality = (post, prefQuality, prefFormat = 'mp4') => {
        const qualities = post.videoQualities || {};
        const url720  = post.video720  || qualities.video720  || qualities.p720  || qualities['720p'];
        const url360  = post.video360  || qualities.video360  || qualities.p360  || qualities['360p'];
        const url144  = post.video144  || qualities.video144  || qualities.p144  || qualities['144p'];
        const url1080 = post.video1080 || qualities.video1080 || qualities.p1080 || qualities['1080p'];
        const url2160 = post.video2160 || qualities.video2160 || qualities.p2160 || qualities['2160p'];
        const rawMedia = Array.isArray(post.media) ? post.media[0] : (post.media || post.videoUrl);

        if (prefFormat === 'mp4') {
            // Evrensel MP4: Galeri uyumlu H.264 transcode akışlarını önceliklendir
            if (prefQuality === '2160' && url2160) return url2160;
            if (prefQuality === '1080' && url1080) return url1080;
            if (prefQuality === '720' && url720) return url720;
            if (prefQuality === '360' && url360) return url360;
            if (prefQuality === '144' && url144) return url144;

            if (url2160 && prefQuality === '2160') return url2160;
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
        if (e && e.stopPropagation) e.stopPropagation();
        if (post.pdfUrl) {
            const url = getImageUrl(post.pdfUrl);
            const filename = post.pdfName || 'Doküman.pdf';
            await nativeDownloadFile(url, filename);
            setIsMenuOpen(false);
            return;
        }
        if (!post.media || post.media.length === 0) return;

        if (post.mediaType === 'video') {
            const downloadPref = user?.settings?.video?.downloadQuality || 'ask';
            const formatPref = user?.settings?.video?.downloadFormat || 'ask';
            if (downloadPref === 'ask' || formatPref === 'ask') {
                setShowDownloadModal(true);
                setIsMenuOpen(false);
                return;
            }

            const targetUrl = getDownloadUrlForQuality(post, downloadPref, formatPref);
            const ext = (targetUrl.split('?')[0].split('.').pop() || 'mp4').toLowerCase();
            const cleanExt = ['mp4', 'webm', 'mov'].includes(ext) ? ext : 'mp4';
            const postIdShort = (postId ? postId.toString().slice(-6) : Date.now().toString().slice(-6));
            const timeShort = Date.now().toString().slice(-4);
            const filename = `oxypace-video-${downloadPref || 'hd'}-${formatPref}-${postIdShort}-${timeShort}.${cleanExt}`;
            await nativeDownloadFile(getImageUrl(targetUrl), filename);
            setIsMenuOpen(false);
            return;
        } else if (Array.isArray(post.media)) {
            for (let i = 0; i < post.media.length; i++) {
                const img = post.media[i];
                if (img) {
                    const url = getImageUrl(img);
                    const filename = url.split('/').pop() || `oxypace_post_${postId}_${i + 1}.jpg`;
                    await nativeDownloadFile(url, filename);
                }
            }
        } else {
            const url = getImageUrl(post.media);
            const filename = url.split('/').pop() || `oxypace_post_${postId}`;
            await nativeDownloadFile(url, filename);
        }
        setIsMenuOpen(false);
    };

    const handleGoBack = () => {
        try {
            const hasReturnCtx = !!sessionStorage.getItem('oxypace_return_feed_context');
            const chatReturnTarget = getInAppChatReturnTarget(user?._id);
            const hasRouterHistory =
                typeof window !== 'undefined' &&
                (window.history.state?.idx > 0 || ((hasReturnCtx || chatReturnTarget) && window.history.length > 1));
            if (hasRouterHistory) {
                navigate(-1);
                return;
            }
            if (chatReturnTarget?.partnerId) {
                navigate(`/messages/${chatReturnTarget.partnerId}`, { replace: true });
                return;
            }
        } catch (_) {}

        if (post?.portal) {
            const targetPortalObj = typeof post.portal === 'object' ? post.portal : null;
            const targetPortalId = targetPortalObj ? targetPortalObj._id : post.portal;
            const targetChannelId = post.channel ? (typeof post.channel === 'object' ? post.channel._id : post.channel) : null;
            const isPrivateLocked =
                targetPortalObj?.privacy === 'private' && !isUserMemberOfPortal(user, targetPortalId, targetPortalObj);
            if (targetPortalId && !isPrivateLocked) {
                navigate(
                    `/portal/${targetPortalId}${targetChannelId ? `?channel=${targetChannelId}&post=${post._id}` : `?post=${post._id}`}`,
                    { replace: true }
                );
                return;
            }
        }
        navigate('/messages', { replace: true });
    };

    const formatDate = (date) => {
        return new Date(date).toLocaleString('tr-TR', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    };

    if (loading) return (
        <div className="pd-loading-screen">
            <div className="pd-spinner"></div>
        </div>
    );

    if (!post) return (
        <div className="pd-empty-screen">
            <Navbar />
            <div className="pd-empty-content">
                {errorStatus === 403 ? (
                    <>
                        <h2>Bu gönderiye erişim izniniz yok</h2>
                        <p style={{ color: 'var(--text-tertiary)', fontSize: '14px', marginBottom: '16px' }}>
                            Bu gönderi özel bir portala ait. Erişmek için üye olmanız gerekiyor.
                        </p>
                    </>
                ) : errorStatus === 401 ? (
                    <>
                        <h2>Giriş yapmanız gerekiyor</h2>
                        <p style={{ color: 'var(--text-tertiary)', fontSize: '14px', marginBottom: '16px' }}>
                            Bu gönderiyi görüntülemek için oturum açın.
                        </p>
                    </>
                ) : (
                    <h2>Gönderi bulunamadı</h2>
                )}
                <button onClick={handleGoBack}>Geri Dön</button>
            </div>
        </div>
    );

    const isOwner = user?._id === post.author?._id;
    const seoMeta = getPostSeoMeta(post);
    const authorName = post.author?.profile?.displayName || post.author?.username || 'Oxypace';

    return (
        <div className="pd-page-root">
            <SEO
                title={`${authorName} bir şey paylaştı`}
                description={post.content?.substring(0, 160) || 'Oxypace\'te paylaşılan bir gönderi.'}
                image={seoMeta.image}
                videoUrl={seoMeta.videoUrl}
                type={seoMeta.videoUrl ? 'video.other' : 'article'}
                url={`https://oxypace.com.tr/post/${postId}`}
                article={{
                    publishedTime: post.createdAt,
                    author: authorName,
                }}
            />

            <Navbar />

            <main className="pd-main-content">
                <div className="pd-card-container">
                    {/* Back Nav */}
                    <button className="pd-back-pill" onClick={handleGoBack}>
                        <ChevronLeft size={18} />
                        <span>Geri</span>
                    </button>

                    <article className="pd-modern-card">
                        <header className="pd-card-header">
                            <Link to={`/profile/${post.author?.username}`} className="pd-author-area">
                                <img
                                    src={getImageUrl(post.author?.profile?.avatar) || DEFAULT_USER_AVATAR}
                                    alt=""
                                    className="pd-avatar"
                                    onError={(e) => {
                                        if (!e.currentTarget.src.endsWith(DEFAULT_USER_AVATAR)) {
                                            e.currentTarget.src = DEFAULT_USER_AVATAR;
                                        }
                                    }}
                                />
                                <div className="pd-author-meta">
                                    <span className="pd-display-name">
                                        {post.author?.profile?.displayName || post.author?.username}
                                        <UserBadges user={post.author} size={18} />
                                    </span>
                                    <span className="pd-username">@{post.author?.username}</span>
                                </div>
                            </Link>

                            <div className="pd-actions-wrapper">
                                <button 
                                    ref={menuBtnRef}
                                    className={`pd-menu-trigger ${isMenuOpen ? 'active' : ''}`}
                                    onClick={handleMenuToggle}
                                >
                                    <MoreVertical size={20} />
                                </button>

                                {isMenuOpen && createPortal(
                                    <div
                                        ref={menuRef}
                                        className="pd-dropdown-menu"
                                        style={{
                                            position: 'fixed',
                                            top: menuPosition.top,
                                            left: menuPosition.left,
                                            zIndex: 25,
                                        }}
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        <div
                                            className="pd-menu-item"
                                            onClick={() => {
                                                setIsMenuOpen(false);
                                                handleShare();
                                            }}
                                        >
                                            <div className="pd-menu-item-icon">
                                                <Share2 size={17} />
                                            </div>
                                            <span className="pd-menu-item-label">Gönder</span>
                                        </div>
                                        <div
                                            className="pd-menu-item"
                                            onClick={() => {
                                                setIsMenuOpen(false);
                                                handleSave();
                                            }}
                                        >
                                            <div className="pd-menu-item-icon">
                                                <Bookmark size={17} fill={saved ? 'currentColor' : 'none'} />
                                            </div>
                                            <span className="pd-menu-item-label">{saved ? 'Kaydı Kaldır' : 'Kaydet'}</span>
                                        </div>
                                        {((post.media && post.media.length > 0) || post.pdfUrl) && (
                                            <div
                                                className="pd-menu-item"
                                                onClick={(e) => {
                                                    setIsMenuOpen(false);
                                                    handleDownload(e);
                                                }}
                                            >
                                                <div className="pd-menu-item-icon">
                                                    <Download size={17} />
                                                </div>
                                                <span className="pd-menu-item-label">İndir</span>
                                            </div>
                                        )}
                                        {isOwner && (
                                            <>
                                                <div className="pd-menu-divider" />
                                                <div
                                                    onClick={() => {
                                                        setIsMenuOpen(false);
                                                        handleDelete();
                                                    }}
                                                    className="pd-menu-item pd-delete-action"
                                                >
                                                    <div className="pd-menu-item-icon">
                                                        <Trash2 size={17} />
                                                    </div>
                                                    <span className="pd-menu-item-label">Sil</span>
                                                </div>
                                            </>
                                        )}
                                    </div>,
                                    document.body
                                )}
                            </div>
                        </header>

                        <div className="pd-card-body">
                            {post.content && (
                                <div className="pd-content-text">
                                    {(() => {
                                        const firstUrl = extractFirstUrl(post.content);
                                        const contentToShow = isTranslated ? translatedText : post.content;
                                        return <p>{linkifyText(contentToShow, firstUrl)}</p>;
                                    })()}
                                    
                                    {shouldShowTranslation(post.content) && (
                                        <span
                                            role="button"
                                            tabIndex={0}
                                            className={`pd-translate-btn ${isTranslated ? 'translated' : ''}`}
                                            onClick={handleTranslate}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' || e.key === ' ') {
                                                    e.preventDefault();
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

                            {(() => {
                                const useRichAttachments = Array.isArray(post.attachments) && post.attachments.length > 0 && (
                                    post.mediaType === 'mixed' ||
                                    ['audio', 'file', 'folder'].includes(post.mediaType) ||
                                    post.attachments.some((a) => ['audio', 'file', 'folder'].includes(a.kind))
                                );
                                if (!useRichAttachments) return null;
                                return (
                                    <PostAttachments
                                        post={post}
                                        showVideoIdBadge={true}
                                        onCopyVideoId={handleCopyVideoId}
                                        copiedVideoId={copiedVideoId}
                                        postAuthor={post.author}
                                        postCaption={(isTranslated && translatedText) ? translatedText : (post.content || '')}
                                        postMenuItems={[
                                            { id: 'share', label: 'Gönder', icon: <Share2 size={16} />, closesFullscreen: true, onClick: () => handleShare() },
                                            { id: 'save', label: saved ? 'Kaydı Kaldır' : 'Kaydet', icon: <Bookmark size={16} fill={saved ? 'currentColor' : 'none'} />, onClick: () => handleSave() },
                                            ...(((post.media && post.media.length > 0) || post.pdfUrl) ? [{ id: 'download', label: 'İndir', icon: <Download size={16} />, closesFullscreen: true, onClick: (e) => handleDownload(e) }] : []),
                                            ...(isOwner ? [{ id: 'delete', label: 'Sil', icon: <Trash2 size={16} />, danger: true, dividerBefore: true, closesFullscreen: true, onClick: () => handleDelete() }] : []),
                                        ]}
                                        onAuthorClick={(a) => a?.username && navigate(`/profile/${a.username}`)}
                                    />
                                );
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

                            {post.quotedPost && (
                                <QuotedPost quotedPost={post.quotedPost} viewer={user} />
                            )}

                            {!(Array.isArray(post.attachments) && post.attachments.length > 0 && (post.mediaType === 'mixed' || ['audio', 'file', 'folder'].includes(post.mediaType) || post.attachments.some((a) => ['audio', 'file', 'folder'].includes(a.kind)))) && post.media && (
                                <div className="pd-media-showcase">
                                    {post.mediaType === 'youtube' ? (
                                        <PostAttachments post={{ ...post, attachments: [{ kind: 'youtube', url: post.media }] }} showVideoIdBadge={false} />
                                    ) : post.mediaType === 'video' || post.mediaType === 'videoUrl' ? (
                                        <div className="pd-media-item">
                                            <VideoPlayer 
                                                src={post.mediaType === 'videoUrl' ? post.media : getImageUrl(post.media)} 
                                                poster={post.videoThumbnail ? getImageUrl(post.videoThumbnail) : null}
                                                qualities={post.videoQualities} 
                                                videoUrl={post.mediaType === 'videoUrl' ? post.media : getImageUrl(post.videoUrl)} 
                                                lowVideoUrl={post.mediaType === 'videoUrl' ? post.media : getImageUrl(post.lowVideoUrl)} 
                                                initialWidth={post.videoWidth || 0}
                                                initialHeight={post.videoHeight || 0}
                                                video144={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video144)} 
                                                video360={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video360)} 
                                                video720={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video720)} 
                                                video1080={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video1080)} 
                                                video1440={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video1440)} 
                                                video2160={post.mediaType === 'videoUrl' ? '' : getImageUrl(post.video2160)} 
                                                originalHeight={post.videoOriginalHeight}
                                                isProcessing={Boolean(post.mediaType === 'video' && post.isProcessing)} 
                                                processingProgress={post.processingProgress} 
                                                processingStage={post.processingStage}
                                                estimatedTime={post.estimatedTime} 
                                                postAuthor={post.author}
                                                postCaption={(isTranslated && translatedText) ? translatedText : (post.content || '')}
                                                postMenuItems={[
                                                    { id: 'share', label: 'Gönder', icon: <Share2 size={16} />, closesFullscreen: true, onClick: () => handleShare() },
                                                    { id: 'save', label: saved ? 'Kaydı Kaldır' : 'Kaydet', icon: <Bookmark size={16} fill={saved ? 'currentColor' : 'none'} />, onClick: () => handleSave() },
                                                    ...(((post.media && post.media.length > 0) || post.pdfUrl) ? [{ id: 'download', label: 'İndir', icon: <Download size={16} />, closesFullscreen: true, onClick: (e) => handleDownload(e) }] : []),
                                                    ...(isOwner ? [{ id: 'delete', label: 'Sil', icon: <Trash2 size={16} />, danger: true, dividerBefore: true, closesFullscreen: true, onClick: () => handleDelete() }] : []),
                                                ]}
                                                onAuthorClick={(a) => a?.username && navigate(`/profile/${a.username}`)}
                                            />
                                            <div className="post-video-id-wrapper">
                                                <span
                                                    className="post-video-id-badge"
                                                    onClick={handleCopyVideoId}
                                                    title="Birlikte İzle için Video ID'sini Kopyala"
                                                >
                                                    <Film size={12} className="video-id-icon" />
                                                    <span className="video-id-label">Video ID:</span>
                                                    <code className="video-id-val">{post._id}</code>
                                                    {copiedVideoId ? <Check size={12} color="#10b981" /> : <Copy size={12} className="copy-icon" />}
                                                </span>
                                            </div>
                                        </div>
                                    ) : (
                                        <PostImageGallery
                                            media={post.media}
                                            feedMedia={post.feedMedia}
                                            mediaDimensions={post.mediaDimensions}
                                            priority
                                        />
                                    )}
                                </div>
                            )}

                            {/* Link Preview — always below post content & compact when text/media/files exist */}
                            {(() => {
                                if (post.mediaType === 'youtube' || post.mediaType === 'videoUrl') return null;
                                const firstUrl = extractFirstUrl(post.content);
                                if (!firstUrl) return null;
                                const isYt = Boolean(extractYouTubeInfo(firstUrl));
                                const hasYtEmbed = post.attachments?.some((a) => a.kind === 'youtube');
                                if (isYt && hasYtEmbed) return null;
                                const remainingText = (post.content || '').replace(firstUrl, '').trim();
                                const hasMediaOrFiles = Boolean(
                                    post.media ||
                                    post.pdfUrl ||
                                    post.quotedPost ||
                                    (Array.isArray(post.attachments) && post.attachments.length > 0)
                                );
                                const isCompact = Boolean(remainingText.length > 0 || hasMediaOrFiles);
                                return <LinkPreview url={firstUrl} postId={post._id} compact={isCompact} />;
                            })()}
                        </div>

                        <footer className="pd-card-footer">
                            <span className="pd-timestamp">{formatDate(post.createdAt)}</span>
                        </footer>
                    </article>
                </div>
                
                {showShareModal && (
                    <ShareModal postId={postId} onClose={() => setShowShareModal(false)} />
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
                            const postIdShort = (postId ? postId.toString().slice(-6) : Date.now().toString().slice(-6));
                            const timeShort = Date.now().toString().slice(-4);
                            const filename = `oxypace-${tag}-${postIdShort}-${timeShort}.${cleanExt}`;
                            await nativeDownloadFile(getImageUrl(url), filename);
                        }}
                    />
                )}
            </main>
        </div>
    );
};

export default PostDetail;
