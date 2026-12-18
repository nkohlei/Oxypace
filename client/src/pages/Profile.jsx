import { useState, useEffect, useRef, useCallback, Fragment, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { getImageUrl, getAvatarUrl, handleAvatarImageError, DEFAULT_USER_AVATAR, DEFAULT_PORTAL_AVATAR, isDefaultUserAvatar } from '../utils/imageUtils';
import { filterProfileLocations } from '../utils/locations';
import { consumeInflightRequest, prefetchPortal, prefetchProfile } from '../utils/bootPrefetch';
import { preloadImage } from '../utils/preloadUtils';
import { getCached, setCached } from '../utils/memoryCache';
import { uploadFile } from '../utils/uploadUtils';
import { normalizeImageFileForBrowser, normalizeImageFilesForBrowser } from '../utils/heicHelper';
import { useVideoTranscoder } from '../hooks/useVideoTranscoder';
import { useUploadStore } from '../store/useUploadStore';

import { useParams, useNavigate, Link } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import Navbar from '../components/Navbar';
// SubHeader removed
import Badge from '../components/Badge';
import UserBadges from '../components/UserBadges';
import PortalBadges from '../components/PortalBadges';
import { openPortalSafe } from '../utils/portalNavigation';
import ImageCropper from '../components/ImageCropper';
import ProfileImageModal from '../components/ProfileImageModal';
import SEO from '../components/SEO';
import { linkifyText, truncateAndLinkifyText } from '../utils/linkify';
import VideoPlayer from '../components/VideoPlayer';
import PostCard from '../components/PostCard';
import LinkPreview from '../components/LinkPreview';
import { extractFirstUrl } from '../utils/linkify';
import PostImageGallery from '../components/PostImageGallery';
import PostAttachments from '../components/PostAttachments';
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
import CameraCaptureModal from '../components/CameraCaptureModal';
import AudioRecorderPopover from '../components/AudioRecorderPopover';
import FileFolderPickerModal from '../components/FileFolderPickerModal';
import ComposerAttachmentTray from '../components/ComposerAttachmentTray';
import ReportModal from '../components/ReportModal';
import UserAvatar from '../components/UserAvatar';
import PortalInfoModal from '../components/PortalInfoModal';
import FadeTruncateText from '../components/FadeTruncateText';
import { useSocket } from '../context/SocketContext';
import { User, FileText, Globe, Users, Lock, X, Check, Shield, AlertCircle, CheckCircle2, AtSign, Info, ChevronDown, Search, Download, Image, Camera, Mic, FolderOpen, ClipboardPaste, UserCheck, MoreHorizontal, MapPin, Link2, Calendar, Copy, Flag, UserMinus, Settings as SettingsIcon, ExternalLink, Trash2 } from 'lucide-react';
import { downloadFile as nativeDownloadFile } from '../utils/downloadHelper';
import { validateProfileFields } from '../utils/profanityFilter';
import { getInAppChatReturnTarget } from '../utils/chatReturnContext';
import './Profile.css';


const Profile = () => {
    const { username } = useParams();
    const navigate = useNavigate();
    const { user: currentUser, updateUser, syncPortalMembership } = useAuth();
    const isOwnProfile = !username || (currentUser && currentUser.username === username);
    const { socket, connected } = useSocket();
    const [profileUser, setProfileUser] = useState(() => {
        if (isOwnProfile && currentUser) {
            return currentUser;
        }
        if (username) {
            const cached = getCached(`oxypace_cached_profile_${username}`, { checkLocal: false });
            if (cached) return cached;
        }
        return null;
    });
    const profileUserRef = useRef(profileUser);
    profileUserRef.current = profileUser;
    const [editing, setEditing] = useState(false);

    useEffect(() => {
        if (socket && connected) {
            const handleCreatePost = (newPost) => {
                if (!newPost?._id) return;
                const targetProfileId = profileUserRef.current?._id || (isOwnProfile ? currentUser?._id : null);
                const postAuthorId = newPost.author?._id || newPost.author?.id || newPost.author;
                if (!targetProfileId || !postAuthorId || String(postAuthorId) !== String(targetProfileId)) return;
                setUserPosts((prev) => {
                    if (prev.some((p) => String(p._id) === String(newPost._id))) return prev;
                    return [newPost, ...prev];
                });
            };
            const handleUpdatePost = (updatedPost) => {
                setUserPosts((prev) => prev.map(p => p._id === updatedPost._id ? updatedPost : p));
            };
            socket.on('post:created', handleCreatePost);
            socket.on('newPost', handleCreatePost);
            socket.on('post:updated', handleUpdatePost);
            return () => {
                socket.off('post:created', handleCreatePost);
                socket.off('newPost', handleCreatePost);
                socket.off('post:updated', handleUpdatePost);
            };
        }
    }, [socket, connected, isOwnProfile, currentUser?._id]);

    // Sync own profile state when currentUser updates (avatar/cover/bio/portals)
    useEffect(() => {
        if (isOwnProfile && currentUser) {
            setProfileUser((prev) => prev ? {
                ...prev,
                username: currentUser.username,
                profile: { ...(prev.profile || {}), ...(currentUser.profile || {}) },
                joinedPortals: currentUser.joinedPortals || prev.joinedPortals,
                portals: currentUser.portals || prev.portals,
            } : currentUser);
        }
    }, [isOwnProfile, currentUser]);

    // Real-time user & portal profile updates from socket bridge
    useEffect(() => {
        const handleUserUpdated = (e) => {
            const detail = e.detail;
            if (!detail?._id) return;
            const targetIdStr = String(detail._id);

            setProfileUser((prev) => {
                const currentPid = prev?._id || (isOwnProfile ? currentUser?._id : null);
                if (!prev || !currentPid || String(currentPid) !== targetIdStr) return prev;
                return {
                    ...prev,
                    ...(detail.username ? { username: detail.username } : {}),
                    profile: {
                        ...(prev.profile || {}),
                        ...(detail.profile || {}),
                    }
                };
            });

            setUserPosts((prev) => prev.map((p) => {
                const authorId = p.author?._id || p.author?.id || p.author;
                if (String(authorId) === targetIdStr && typeof p.author === 'object' && p.author !== null) {
                    return {
                        ...p,
                        author: {
                            ...p.author,
                            ...(detail.username ? { username: detail.username } : {}),
                            profile: {
                                ...(p.author.profile || {}),
                                ...(detail.profile || {}),
                            }
                        }
                    };
                }
                return p;
            }));
        };

        const handlePortalUpdated = (e) => {
            const portalPayload = e.detail;
            if (!portalPayload?._id) return;
            const pidStr = String(portalPayload._id);
            setProfileUser((prev) => {
                if (!prev) return prev;
                const patchList = (list) => Array.isArray(list)
                    ? list.map((p) => ((p?._id || p)?.toString() === pidStr && typeof p === 'object' ? { ...p, ...portalPayload } : p))
                    : list;
                return {
                    ...prev,
                    portals: patchList(prev.portals),
                    joinedPortals: patchList(prev.joinedPortals),
                    mutualPortals: patchList(prev.mutualPortals),
                };
            });
        };

        window.addEventListener('oxypace:user_updated', handleUserUpdated);
        window.addEventListener('oxypace:portal_updated', handlePortalUpdated);
        return () => {
            window.removeEventListener('oxypace:user_updated', handleUserUpdated);
            window.removeEventListener('oxypace:portal_updated', handlePortalUpdated);
        };
    }, [isOwnProfile, currentUser?._id]);
    const [showReportModal, setShowReportModal] = useState(false);
    const [showBannerMenu, setShowBannerMenu] = useState(false);
    const [showAboutModal, setShowAboutModal] = useState(false);
    const [bannerCopyFeedback, setBannerCopyFeedback] = useState('');
    const bannerMenuRef = useRef(null);
    const [selectedPortalForInfo, setSelectedPortalForInfo] = useState(null);
    const [formData, setFormData] = useState(() => ({
        username: (isOwnProfile ? currentUser?.username : profileUser?.username) || '',
        displayName: (isOwnProfile ? currentUser?.profile?.displayName : profileUser?.profile?.displayName) || '',
        bio: (isOwnProfile ? currentUser?.profile?.bio : profileUser?.profile?.bio) || '',
        location: (isOwnProfile ? currentUser?.profile?.location : profileUser?.profile?.location) || '',
        website: (isOwnProfile ? currentUser?.profile?.website : profileUser?.profile?.website) || '',
        portalVisibility: 'public', // Default
    }));

    useEffect(() => {
        if (!showBannerMenu) return undefined;
        const handleClickOutside = (e) => {
            if (bannerMenuRef.current && !bannerMenuRef.current.contains(e.target)) {
                setShowBannerMenu(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('touchstart', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
        };
    }, [showBannerMenu]);

    const [loading, setLoading] = useState(false);
    const [success, setSuccess] = useState('');
    const [error, setError] = useState('');
    const [activeTab, setActiveTab] = useState('posts'); // Default tab - Posts first
    const tabsContainerRef = useRef(null);
    const [tabIndicatorStyle, setTabIndicatorStyle] = useState({ left: 0, width: 0, opacity: 0 });

    const updateTabIndicator = useCallback(() => {
        if (!tabsContainerRef.current) return;
        const activeEl = tabsContainerRef.current.querySelector('.profile-tab-item.active');
        if (activeEl) {
            const left = activeEl.offsetLeft;
            const width = activeEl.offsetWidth * 0.6; // exact 60% width matching original design
            setTabIndicatorStyle({ left, width, opacity: 1 });
        }
    }, []);

    useEffect(() => {
        updateTabIndicator();
        window.addEventListener('resize', updateTabIndicator);
        return () => window.removeEventListener('resize', updateTabIndicator);
    }, [activeTab, updateTabIndicator]);

    const [showUsernameGuide, setShowUsernameGuide] = useState(false);
    const [visibilityDropdownOpen, setVisibilityDropdownOpen] = useState(false);
    const [locationSearch, setLocationSearch] = useState('');
    const [locationDropdownOpen, setLocationDropdownOpen] = useState(false);
    const locationPickerRef = useRef(null);
    const [initialFormData, setInitialFormData] = useState(null);
    const [showConfirmClose, setShowConfirmClose] = useState(false);

    const filteredLocationOptions = useMemo(
        () => filterProfileLocations(locationSearch),
        [locationSearch]
    );

    useEffect(() => {
        if (!locationDropdownOpen) return undefined;
        const handleOutside = (e) => {
            if (locationPickerRef.current && !locationPickerRef.current.contains(e.target)) {
                setLocationDropdownOpen(false);
                setLocationSearch(formData.location || '');
            }
        };
        document.addEventListener('mousedown', handleOutside);
        document.addEventListener('touchstart', handleOutside);
        return () => {
            document.removeEventListener('mousedown', handleOutside);
            document.removeEventListener('touchstart', handleOutside);
        };
    }, [locationDropdownOpen, formData.location]);

    // Lightly warm the first visible portal & friend thumbnails using canonical `-thumbnail.webp` (never cold `-lowres.webp`)
    useEffect(() => {
        if (!profileUser) return;
        const portalsToPreload = [
            ...(profileUser.portals || []).slice(0, 10),
            ...(profileUser.mutualPortals || []).slice(0, 6),
        ];
        portalsToPreload.forEach((p) => {
            const src = p?.avatar;
            if (src && !src.startsWith('/defaults/')) {
                preloadImage(src, /\.gif($|\?)/i.test(src) ? 'original' : 'thumbnail');
            }
        });
        const friendsToPreload = [
            ...(profileUser.friends || []).slice(0, 10),
            ...(profileUser.mutualFriends || []).slice(0, 6),
        ];
        friendsToPreload.forEach((f) => {
            const src = f?.profile?.avatar;
            if (src && !src.startsWith('/defaults/')) {
                preloadImage(src, /\.gif($|\?)/i.test(src) ? 'original' : 'thumbnail');
            }
        });
    }, [profileUser?._id, profileUser?.portals?.length, profileUser?.friends?.length]);

    // Friend & Portal Action Modals
    const [confirmRemoveFriend, setConfirmRemoveFriend] = useState(null);
    const [confirmLeavePortal, setConfirmLeavePortal] = useState(null);
    const [actionLoading, setActionLoading] = useState(false);

    // Search filters for Friends and Memberships
    const [friendSearchQuery, setFriendSearchQuery] = useState('');
    const [portalSearchQuery, setPortalSearchQuery] = useState('');

    const filteredFriends = useMemo(() => {
        const list = profileUser?.friends || [];
        const q = friendSearchQuery.trim().toLocaleLowerCase('tr-TR');
        if (!q) return list;
        return list.filter((friend) => {
            const u = (friend.username || '').toLocaleLowerCase('tr-TR');
            const d = (friend.profile?.displayName || '').toLocaleLowerCase('tr-TR');
            return u.includes(q) || d.includes(q);
        });
    }, [profileUser?.friends, friendSearchQuery]);

    const filteredMutualFriends = useMemo(() => {
        const list = profileUser?.mutualFriends || [];
        const q = friendSearchQuery.trim().toLocaleLowerCase('tr-TR');
        if (!q) return list;
        return list.filter((friend) => {
            const u = (friend.username || '').toLocaleLowerCase('tr-TR');
            const d = (friend.profile?.displayName || '').toLocaleLowerCase('tr-TR');
            return u.includes(q) || d.includes(q);
        });
    }, [profileUser?.mutualFriends, friendSearchQuery]);

    const filteredPortals = useMemo(() => {
        const list = profileUser?.portals || [];
        const q = portalSearchQuery.trim().toLocaleLowerCase('tr-TR');
        if (!q) return list;
        return list.filter((p) => {
            const name = (p.name || '').toLocaleLowerCase('tr-TR');
            const desc = (p.description || '').toLocaleLowerCase('tr-TR');
            return name.includes(q) || desc.includes(q);
        });
    }, [profileUser?.portals, portalSearchQuery]);

    const isPortalOwner = useCallback((portal) => {
        if (!portal || !currentUser) return false;
        const ownerId = portal.owner?._id || portal.owner;
        if (ownerId && String(ownerId) === String(currentUser._id)) return true;
        if (currentUser.ownedPortals && currentUser.ownedPortals.some(op => (op._id || op).toString() === portal._id?.toString())) {
            return true;
        }
        return false;
    }, [currentUser]);

    const canLeavePortal = useCallback((portal) => {
        if (!portal || !currentUser) return false;
        if (isPortalOwner(portal)) return false; // Kurucusu olduğumuz portallarda bu buton gözükmesin
        if (isOwnProfile) return true;
        const userPortals = currentUser.joinedPortals || currentUser.portals || [];
        return userPortals.some((p) => (p._id || p).toString() === portal._id?.toString());
    }, [currentUser, isPortalOwner, isOwnProfile]);

    const canRemoveFriend = useCallback((friend) => {
        if (!friend || !currentUser) return false;
        if (String(friend._id || friend) === String(currentUser._id)) return false;
        if (isOwnProfile) return true;
        const myFriends = currentUser.friends || currentUser.following || [];
        return myFriends.some((f) => (f._id || f).toString() === (friend._id || friend).toString());
    }, [currentUser, isOwnProfile]);

    const handleExecuteRemoveFriend = async () => {
        if (!confirmRemoveFriend) return;
        setActionLoading(true);
        try {
            const friendId = confirmRemoveFriend._id;
            const isRemovingViewedProfile = Boolean(profileUser && String(profileUser._id) === String(friendId));
            await axios.post(`/api/users/friends/remove/${friendId}`);

            setProfileUser((prev) => {
                if (!prev) return prev;
                const updatedFriends = (prev.friends || []).filter(
                    (f) => (f._id || f).toString() !== friendId.toString()
                );
                const updatedMutual = (prev.mutualFriends || []).filter(
                    (f) => (f._id || f).toString() !== friendId.toString()
                );
                return {
                    ...prev,
                    ...(isRemovingViewedProfile ? { isFriend: false, isFollowing: false, hasRequested: false } : {}),
                    friends: updatedFriends,
                    mutualFriends: updatedMutual,
                    friendCount: Math.max(0, (prev.friendCount || updatedFriends.length + 1) - 1),
                };
            });

            if (currentUser) {
                const updatedFollowing = (currentUser.following || []).filter(
                    (f) => (f._id || f).toString() !== friendId.toString()
                );
                const updatedFriends = (currentUser.friends || []).filter(
                    (f) => (f._id || f).toString() !== friendId.toString()
                );
                updateUser({
                    ...currentUser,
                    following: updatedFollowing,
                    friends: updatedFriends,
                    followingCount: Math.max(0, (currentUser.followingCount || 1) - 1),
                });
            }

            setConfirmRemoveFriend(null);
            if (isRemovingViewedProfile && profileUser?.username) {
                fetchUserProfile(profileUser.username);
            }
        } catch (err) {
            console.error('Arkadaş çıkarma hatası:', err);
            alert(err.response?.data?.message || 'Arkadaş çıkarılırken bir hata oluştu.');
        } finally {
            setActionLoading(false);
        }
    };

    const handleExecuteLeavePortal = async () => {
        if (!confirmLeavePortal) return;
        setActionLoading(true);
        try {
            const portalId = confirmLeavePortal._id;
            await axios.post(`/api/portals/${portalId}/leave`);

            setProfileUser((prev) => {
                if (!prev) return prev;
                const updatedPortals = (prev.portals || []).filter(
                    (p) => (p._id || p).toString() !== portalId.toString()
                );
                const updatedMutual = (prev.mutualPortals || []).filter(
                    (p) => (p._id || p).toString() !== portalId.toString()
                );
                return {
                    ...prev,
                    portals: updatedPortals,
                    mutualPortals: updatedMutual,
                };
            });

            if (currentUser) {
                syncPortalMembership?.(portalId, 'left');
            }

            setConfirmLeavePortal(null);
        } catch (err) {
            console.error('Portaldan ayrılma hatası:', err);
            alert(err.response?.data?.message || 'Portaldan ayrılırken bir hata oluştu.');
        } finally {
            setActionLoading(false);
        }
    };

    const isProfileDirty = () => {
        if (!initialFormData) return false;
        return (
            (formData.username || '') !== (initialFormData.username || '') ||
            (formData.displayName || '') !== (initialFormData.displayName || '') ||
            (formData.bio || '') !== (initialFormData.bio || '') ||
            (formData.location || '') !== (initialFormData.location || '') ||
            (formData.website || '') !== (initialFormData.website || '') ||
            (formData.portalVisibility || 'public') !== (initialFormData.portalVisibility || 'public')
        );
    };

    const handleCloseProfileModal = () => {
        if (isProfileDirty()) {
            setShowConfirmClose(true);
        } else {
            setEditing(false);
            setShowConfirmClose(false);
            setShowUsernameGuide(false);
            setVisibilityDropdownOpen(false);
        }
    };

    const handleConfirmDiscardProfile = () => {
        setShowConfirmClose(false);
        setEditing(false);
        setShowUsernameGuide(false);
        setVisibilityDropdownOpen(false);
        if (initialFormData) {
            setFormData(initialFormData);
        }
    };

    // Posts State (RAM-first cache)
    const [userPosts, setUserPosts] = useState(() => {
        const cacheKey = username ? `oxypace_profile_posts_${username}` : (currentUser?._id ? `oxypace_profile_posts_${currentUser._id}` : null);
        if (cacheKey) {
            const cached = getCached(cacheKey);
            if (Array.isArray(cached)) return cached;
        }
        return [];
    });
    const [postsLoading, setPostsLoading] = useState(false);
    const [postsError, setPostsError] = useState('');
    const [postsPage, setPostsPage] = useState(1);
    const [hasMorePosts, setHasMorePosts] = useState(false);
    const [loadingMorePosts, setLoadingMorePosts] = useState(false);
    const [postsFilter, setPostsFilter] = useState('all'); // 'all' | 'personal'
    const [showPostsFilterMenu, setShowPostsFilterMenu] = useState(false);
    const [postsFilterMenuPos, setPostsFilterMenuPos] = useState({ top: 0, left: 0 });
    const postsTabRef = useRef(null);
    const postsFilterBtnRef = useRef(null);
    const postsFilterMenuRef = useRef(null);
    const loadMorePostsRef = useRef(null);
    const [savedPosts, setSavedPosts] = useState([]);
    const [savedLoading, setSavedLoading] = useState(false);
    const [archivedPosts, setArchivedPosts] = useState([]);
    const [archivedLoading, setArchivedLoading] = useState(false);
    const [selectedArchivedPortalId, setSelectedArchivedPortalId] = useState(null);

    const displayedUserPosts = useMemo(() => {
        if (postsFilter === 'personal') {
            return userPosts.filter((p) => !p.portal);
        }
        return userPosts;
    }, [userPosts, postsFilter]);

    // Profile Compose State
    const [composeText, setComposeText] = useState('');
    const [composeAttachments, setComposeAttachments] = useState([]);
    const [showComposeCamera, setShowComposeCamera] = useState(false);
    const [showComposeAudio, setShowComposeAudio] = useState(false);
    const [showComposeFilePicker, setShowComposeFilePicker] = useState(false);
    const [composeLoading, setComposeLoading] = useState(false);
    const [uploadPercentage, setUploadPercentage] = useState(0);
    const [composeFocused, setComposeFocused] = useState(false);
    const composeGalleryInputRef = useRef(null);
    const composeBoxRef = useRef(null);
    const composeDetectedYouTube = useMemo(() => extractYouTubeInfo(composeText), [composeText]);

    // Video transcoder hook (WASM, lazy-loaded)
    const { transcodeAndUpload } = useVideoTranscoder();
    const activeUploads = useUploadStore((state) => state.activeUploads);
    const activeUpload = activeUploads[`profile-${currentUser?._id}`];

    useEffect(() => {
        if (activeUpload && activeUpload.status === 'uploading') {
            setUserPosts((current) =>
                current.map((p) => (p.isOptimistic && (p.mediaType === 'video' || p.mediaType === 'mixed')) ? { ...p, uploadProgress: activeUpload.progress } : p)
            );
        }
    }, [activeUpload?.progress, activeUpload?.status]);

    // Cropping State
    const [cropperImage, setCropperImage] = useState(null);
    const [cropperMode, setCropperMode] = useState(null); // 'avatar' or 'cover'
    const [selectedFile, setSelectedFile] = useState(null);

    // Image Modal State
    const [showImageModal, setShowImageModal] = useState(false);

    const avatarInputRef = useRef(null);
    const coverInputRef = useRef(null);

    useEffect(() => {
        setPostsFilter('all');
        setShowPostsFilterMenu(false);
        setPostsPage(1);
        setHasMorePosts(false);
        if (isOwnProfile) {
            if (currentUser) setProfileUser(currentUser);
            const cachedOwnPosts = currentUser?._id ? getCached(`oxypace_profile_posts_${currentUser._id}`) : null;
            if (Array.isArray(cachedOwnPosts)) setUserPosts(cachedOwnPosts);
            fetchMyProfile();
            setActiveTab('posts'); // Reset to posts for own profile
        } else {
            const cachedOther = username ? getCached(`oxypace_cached_profile_${username}`) : null;
            if (cachedOther) {
                setProfileUser(cachedOther);
            }
            const cachedOtherPosts = username ? getCached(`oxypace_profile_posts_${username}`) : null;
            if (Array.isArray(cachedOtherPosts)) {
                setUserPosts(cachedOtherPosts);
            } else {
                setUserPosts([]);
            }
            fetchUserProfile(username);
            setActiveTab('posts'); // Reset for others
        }
    }, [username, isOwnProfile]);

    // Close posts filter dropdown on outside click or scroll
    useEffect(() => {
        if (!showPostsFilterMenu) return;
        const handleOutside = (e) => {
            if (
                postsFilterMenuRef.current &&
                !postsFilterMenuRef.current.contains(e.target) &&
                postsFilterBtnRef.current &&
                !postsFilterBtnRef.current.contains(e.target)
            ) {
                setShowPostsFilterMenu(false);
            }
        };
        const handleRepositionOrClose = () => {
            if (postsTabRef.current) {
                const rect = postsTabRef.current.getBoundingClientRect();
                setPostsFilterMenuPos({
                    top: rect.bottom + 6,
                    left: Math.max(8, Math.min(rect.left, window.innerWidth - 190))
                });
            }
        };
        document.addEventListener('mousedown', handleOutside);
        document.addEventListener('touchstart', handleOutside);
        window.addEventListener('resize', handleRepositionOrClose);
        return () => {
            document.removeEventListener('mousedown', handleOutside);
            document.removeEventListener('touchstart', handleOutside);
            window.removeEventListener('resize', handleRepositionOrClose);
        };
    }, [showPostsFilterMenu]);

    // Click outside compose box to close (ignored when sub-modals are open)
    useEffect(() => {
        if (!composeFocused || showComposeCamera || showComposeAudio || showComposeFilePicker) return;
        const handleClickOutside = (e) => {
            if (composeBoxRef.current && !composeBoxRef.current.contains(e.target)) {
                // Only collapse if there's no text or attachments
                if (!composeText.trim() && composeAttachments.length === 0) {
                    setComposeFocused(false);
                }
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [composeFocused, composeText, composeAttachments, showComposeCamera, showComposeAudio, showComposeFilePicker]);

    const fetchMyProfile = async () => {
        try {
            const response = await axios.get('/api/users/me');
            setProfileUser(response.data);
            if (response.data?.avatar) preloadImage(response.data.avatar, 'original');
            if (response.data?.coverImage) preloadImage(response.data.coverImage, 'original');
            if (response.data?.customBadge?.url) preloadImage(response.data.customBadge.url, 'original');
            const initData = {
                username: response.data.username || '',
                displayName: response.data.profile?.displayName || '',
                bio: response.data.profile?.bio || '',
                portalVisibility: response.data.settings?.privacy?.portalVisibility || 'public',
            };
            setFormData(initData);
            setInitialFormData(initData);
        } catch (err) {
            console.error('Failed to fetch my profile:', err);
        }
    };

    // Fetch user posts with pagination & optional personal filter
    const fetchUserPosts = useCallback(async (userId, options = {}) => {
        if (!userId) return;
        const page = options.page || 1;
        const filter = options.filter || 'all';
        const append = Boolean(options.append);

        if (append) {
            setLoadingMorePosts(true);
        } else {
            setPostsError('');
        }

        try {
            const params = new URLSearchParams({
                page: String(page),
                limit: '15'
            });
            if (filter === 'personal') {
                params.set('filter', 'personal');
            }
            const res = await axios.get(`/api/posts/user/${userId}?${params.toString()}`);
            // Handle both {posts: [...]} and direct array response formats
            const postsData = Array.isArray(res.data) ? res.data : (res.data?.posts || []);
            const totalPages = res.data?.totalPages ?? 1;

            if (append) {
                setUserPosts((prev) => {
                    const existingIds = new Set(prev.map((p) => p._id));
                    const nextItems = postsData.filter((p) => p && !existingIds.has(p._id));
                    return [...prev, ...nextItems];
                });
            } else {
                setUserPosts(postsData);
                if (filter === 'all') {
                    const cacheKey = username ? `oxypace_profile_posts_${username}` : `oxypace_profile_posts_${userId}`;
                    setCached(cacheKey, postsData.slice(0, 15), {
                        session: true,
                        local: true,
                        localValue: postsData.slice(0, 15),
                        fallbackValue: postsData.slice(0, 10),
                    });
                }
            }

            setPostsPage(page);
            setHasMorePosts(page < totalPages && postsData.length > 0);
        } catch (err) {
            console.error('Failed to fetch user posts:', err);
            if (!append) {
                if (err.response?.status === 404) {
                    setPostsError('not_found');
                } else {
                    setPostsError('error');
                }
            }
        } finally {
            setPostsLoading(false);
            setLoadingMorePosts(false);
        }
    }, [username]);

    // Fetch posts when profile user is loaded, tab switches to posts, or filter changes
    useEffect(() => {
        updateTabIndicator();
        if (profileUser?._id && activeTab === 'posts') {
            fetchUserPosts(profileUser._id, { page: 1, filter: postsFilter, append: false });
        }
        if (activeTab === 'saved' && isOwnProfile) {
            fetchSavedPosts();
        }
        if (activeTab === 'archived' && isOwnProfile) {
            fetchArchivedPosts();
            setSelectedArchivedPortalId(null);
        }
    }, [profileUser?._id, activeTab, postsFilter, fetchUserPosts, isOwnProfile]);

    // Infinite scroll observer to load all remaining posts on profile
    useEffect(() => {
        const sentinel = loadMorePostsRef.current;
        if (!sentinel || activeTab !== 'posts' || !hasMorePosts || loadingMorePosts || postsLoading || !profileUser?._id) {
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0]?.isIntersecting && hasMorePosts && !loadingMorePosts && !postsLoading) {
                    fetchUserPosts(profileUser._id, {
                        page: postsPage + 1,
                        filter: postsFilter,
                        append: true
                    });
                }
            },
            { root: null, rootMargin: '400px' }
        );
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [activeTab, hasMorePosts, loadingMorePosts, postsLoading, postsPage, postsFilter, profileUser?._id, fetchUserPosts]);

    const fetchSavedPosts = async () => {
        setSavedLoading(true);
        try {
            const response = await axios.get('/api/users/me/saved');
            setSavedPosts(response.data.filter((post) => post !== null).reverse());
        } catch (error) {
            console.error('Failed to fetch saved posts:', error);
        } finally {
            setSavedLoading(false);
        }
    };

    const fetchArchivedPosts = async () => {
        setArchivedLoading(true);
        try {
            const response = await axios.get('/api/posts/archived');
            setArchivedPosts(response.data.filter((post) => post !== null));
        } catch (error) {
            console.error('Failed to fetch archived posts:', error);
        } finally {
            setArchivedLoading(false);
        }
    };

    const handleUnsave = useCallback((postId) => {
        setSavedPosts(prev => prev.filter(p => p._id !== postId));
        // Also update user context if needed, but the save button in PostCard already does that.
        // If we are using a custom post card here, we might need to handle it.
        // Actually, I'll use PostCard for the saved tab for consistency.
    }, [setSavedPosts]);

    const handleArchiveFromProfile = useCallback((postId, isArchived) => {
        setUserPosts(prev => prev.filter(p => p._id !== postId));
        setArchivedPosts(prev => {
            if (isArchived) {
                if (!prev.some(p => p._id === postId)) {
                    const postToArchive = userPosts.find(p => p._id === postId);
                    if (postToArchive) {
                        return [{ ...postToArchive, isArchived: true }, ...prev];
                    }
                }
                return prev;
            } else {
                return prev.filter(p => p._id !== postId);
            }
        });
    }, [userPosts]);

    const groupedArchivedPosts = useMemo(() => {
        const groups = {};
        archivedPosts.forEach(post => {
            const portal = post.portal;
            const key = portal ? (portal._id || portal) : 'personal';
            if (!groups[key]) {
                groups[key] = {
                    portal: portal ? {
                        _id: portal._id || portal,
                        name: portal.name || 'Portal',
                        avatar: portal.avatar || null
                    } : null,
                    posts: []
                };
            }
            groups[key].posts.push(post);
        });
        return groups;
    }, [archivedPosts]);

    useEffect(() => {
        if (selectedArchivedPortalId && (!groupedArchivedPosts[selectedArchivedPortalId] || groupedArchivedPosts[selectedArchivedPortalId].posts.length === 0)) {
            setSelectedArchivedPortalId(null);
        }
    }, [groupedArchivedPosts, selectedArchivedPortalId]);

    // Handle profile compose post
    const handleProfilePost = async () => {
        if (!composeText.trim() && composeAttachments.length === 0) return;
        setComposeLoading(true);
        setUploadPercentage(0);
        const currentText = composeText;
        const currentDrafts = [...composeAttachments];
        const currentYt = composeDetectedYouTube;

        try {
            const prepared = await prepareAndUploadPostAttachments({
                drafts: currentDrafts,
                uploadFileFn: uploadFile,
                targetId: currentUser._id,
                hasAutoYouTube: Boolean(currentYt),
                onProgress: (progress) => setUploadPercentage(progress),
            });

            if (prepared.mode === 'video') {
                const tempId = `temp-${Date.now()}`;
                const optimisticVisual = buildOptimisticPostMedia(currentDrafts, currentYt);
                const optimisticPost = {
                    _id: tempId,
                    content: currentText,
                    media: optimisticVisual.media,
                    mediaType: optimisticVisual.mediaType || 'video',
                    attachments: optimisticVisual.attachments || [],
                    author: {
                        _id: currentUser._id,
                        username: currentUser.username,
                        profile: currentUser.profile,
                        verificationBadge: currentUser.verificationBadge,
                    },
                    isOptimistic: true,
                    createdAt: new Date().toISOString(),
                    likes: [],
                    likeCount: 0,
                };

                setUserPosts((prev) => [optimisticPost, ...prev]);

                useUploadStore.getState().startVideoUpload({
                    file: prepared.primaryVideoFile,
                    portalId: null,
                    content: currentText,
                    authorId: currentUser._id,
                    extraAttachments: prepared.extraAttachments,
                    onFinish: (err, createdPost) => {
                        currentDrafts.forEach(revokeAttachmentDraft);
                        if (err) {
                            setUserPosts((currentPosts) => currentPosts.filter((p) => String(p._id) !== String(tempId)));
                        } else if (createdPost) {
                            const tempStrId = String(tempId);
                            setUserPosts((currentPosts) => {
                                const responseId = String(createdPost._id);
                                const alreadyExists = currentPosts.some((p) => String(p._id) === responseId);
                                if (alreadyExists) {
                                    return currentPosts.filter((p) => String(p._id) !== tempStrId);
                                }
                                return currentPosts.map((p) => (String(p._id) === tempStrId ? createdPost : p));
                            });
                        }
                    },
                });

                setComposeText('');
                setComposeAttachments([]);
                setComposeFocused(false);
                setComposeLoading(false);
                return;
            }

            const postData = {
                content: currentText,
                ...prepared.payloadFields,
            };

            const res = await axios.post('/api/posts', postData);
            currentDrafts.forEach(revokeAttachmentDraft);

            setUserPosts((prev) => [{
                ...res.data,
                author: {
                    _id: currentUser._id,
                    username: currentUser.username,
                    profile: currentUser.profile,
                    verificationBadge: currentUser.verificationBadge,
                },
                isOptimistic: false,
            }, ...prev]);
            setComposeText('');
            setComposeAttachments([]);
            setComposeFocused(false);
        } catch (err) {
            console.error('Profile post failed:', err);
            setError(err?.response?.data?.message || 'Gönderi paylaşılamadı');
        } finally {
            setComposeLoading(false);
            setUploadPercentage(0);
        }
    };

    const appendComposeFiles = useCallback((files, extra = {}) => {
        if (!files || files.length === 0) return;
        setComposeAttachments((prev) => {
            const { nextDrafts, warnings } = appendAttachmentDrafts(prev, files, { extra });
            if (warnings.length > 0) setError(warnings[0]);
            else setError('');
            return nextDrafts;
        });
    }, []);

    const handleComposeGallerySelect = async (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        if (files.length > 0) {
            try {
                const normalized = await normalizeImageFilesForBrowser(files);
                appendComposeFiles(normalized);
            } catch (err) {
                setError(err?.message || 'HEIC görseli dönüştürülemedi.');
            }
        }
    };

    const handleComposeCameraCapture = (file) => {
        if (file) appendComposeFiles([file]);
    };

    const handleComposeAudioAttach = (file, meta = {}) => {
        if (file) appendComposeFiles([file], meta);
    };

    const handleComposePickerFiles = (files) => {
        if (files && files.length > 0) appendComposeFiles(files);
    };

    const handleComposeFolderPackaged = (packaged) => {
        try {
            const draft = createFolderDraftFromPackage(packaged);
            if (!draft) return;
            setComposeAttachments((prev) => {
                if (prev.length >= 15) {
                    revokeAttachmentDraft(draft);
                    setError('Bir gönderiye en fazla 15 dosya veya içerik eklenebilir.');
                    return prev;
                }
                return [...prev, draft];
            });
        } catch (err) {
            setError(err?.message || 'Klasör eklenemedi.');
        }
    };

    const handleRemoveComposeAttachment = (draftId) => {
        setComposeAttachments((prev) => {
            const target = prev.find((d) => d.id === draftId);
            if (target) revokeAttachmentDraft(target);
            return prev.filter((d) => d.id !== draftId);
        });
    };

    const handleUpdateComposeAttachment = (draftId, nextFile) => {
        if (!nextFile) return;
        setComposeAttachments((prev) =>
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

    const handleClearComposeAttachments = () => {
        setComposeAttachments((prev) => {
            prev.forEach(revokeAttachmentDraft);
            return [];
        });
        setError('');
    };

    const handleComposePaste = useCallback((e) => {
        if (!isOwnProfile || composeLoading || e.defaultPrevented) return;
        const files = extractClipboardImageFiles(e.clipboardData);
        if (files.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            setComposeFocused(true);
            appendComposeFiles(files);
        }
    }, [appendComposeFiles, composeLoading, isOwnProfile]);

    useEffect(() => {
        if (!isOwnProfile || activeTab !== 'posts') return undefined;
        const onWindowPaste = (e) => {
            if (e.defaultPrevented) return;
            const active = document.activeElement;
            if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) {
                if (!composeBoxRef.current?.contains(active)) return;
            }
            handleComposePaste(e);
        };
        window.addEventListener('paste', onWindowPaste);
        return () => window.removeEventListener('paste', onWindowPaste);
    }, [activeTab, handleComposePaste, isOwnProfile]);

    const handleManualComposeClipboardPaste = async (e) => {
        e?.stopPropagation?.();
        if (composeLoading) return;
        const { files, error: clipErr } = await readClipboardImageFiles();
        if (files.length > 0) {
            setComposeFocused(true);
            appendComposeFiles(files);
        } else if (clipErr) {
            setComposeFocused(true);
            setError(clipErr);
        }
    };

    // Format date helper for posts
    const formatPostDate = (date) => {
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

    const fetchUserProfile = async (username) => {
        try {
            const inflight = consumeInflightRequest(`profile:${username}`);
            const response = (inflight ? await inflight : null) || await axios.get(`/api/users/${username}`);
            setProfileUser(response.data);
            setCached(`oxypace_cached_profile_${username}`, response.data);
            const avatarUrl = response.data?.profile?.avatar || response.data?.avatar;
            const coverUrl = response.data?.profile?.coverImage || response.data?.coverImage;
            if (avatarUrl) preloadImage(avatarUrl, 'medium');
            if (coverUrl) preloadImage(coverUrl, 'original');
            if (response.data?.customBadge?.url) preloadImage(response.data.customBadge.url, 'original');
        } catch (err) {
            console.error('Failed to fetch user profile:', err);
            setError('Kullanıcı bulunamadı');
        }
    };

    const handleChange = (e) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const uploadImage = async (fileOrBlob, mode) => {
        const endpoint = mode === 'avatar' ? '/api/users/me/avatar' : '/api/users/me/cover';

        try {
            setLoading(true);

            // Direct upload to R2
            const mediaKey = await uploadFile(fileOrBlob, mode === 'avatar' ? 'avatar' : 'cover', currentUser._id);

            const response = await axios.post(endpoint, { mediaKey });


            // Deep copy to ensure React detects the state change
            const updatedUser = {
                ...currentUser,
                profile: { ...currentUser.profile },
            };
            if (mode === 'avatar') {
                updatedUser.profile.avatar = response.data.avatar;
                setProfileUser((prev) => ({
                    ...prev,
                    profile: { ...prev.profile, avatar: response.data.avatar },
                }));
                setSuccess('Profil fotoğrafı güncellendi!');
            } else {
                updatedUser.profile.coverImage = response.data.coverImage;
                setProfileUser((prev) => ({
                    ...prev,
                    profile: { ...prev.profile, coverImage: response.data.coverImage },
                }));
                setSuccess('Kapak resmi güncellendi!');
            }
            updateUser(updatedUser);
        } catch (err) {
            console.error('Upload error:', err);
            const errMsg = err.response?.data?.message || err.message || 'Bilinmeyen hata';
            setError(`Resim yüklenemedi: ${errMsg}`);
            alert(`Hata: ${errMsg}`);
        } finally {
            setLoading(false);
        }
    };

    const handleAvatarSelect = async (e) => {
        const rawFile = e.target.files[0];
        e.target.value = ''; // Reset input
        if (!rawFile) return;

        if (rawFile.size > 10 * 1024 * 1024) {
            setError("Dosya boyutu 10MB'dan küçük olmalıdır.");
            return;
        }

        let file = rawFile;
        try {
            file = await normalizeImageFileForBrowser(rawFile);
        } catch (err) {
            setError(err?.message || 'HEIC görseli dönüştürülemedi.');
            return;
        }

        setSelectedFile(file);
        const reader = new FileReader();
        reader.onload = () => {
            setCropperImage(reader.result);
            setCropperMode('avatar');
        };
        reader.readAsDataURL(file);
    };

    const handleCoverSelect = async (e) => {
        const rawFile = e.target.files[0];
        e.target.value = ''; // Reset input
        if (!rawFile) return;

        if (rawFile.size > 15 * 1024 * 1024) {
            setError("Kapak resmi 15MB'dan küçük olmalıdır.");
            return;
        }

        let file = rawFile;
        try {
            file = await normalizeImageFileForBrowser(rawFile);
        } catch (err) {
            setError(err?.message || 'HEIC görseli dönüştürülemedi.');
            return;
        }

        setSelectedFile(file);
        const reader = new FileReader();
        reader.onload = () => {
            setCropperImage(reader.result);
            setCropperMode('cover');
        };
        reader.readAsDataURL(file);
    };

    const handleCropComplete = async (result) => {
        const mode = cropperMode;
        setCropperImage(null);
        setCropperMode(null);
        setSelectedFile(null);

        if (!result) return;

        if (typeof result === 'string') {
            const endpoint = mode === 'avatar' ? '/api/users/me/avatar' : '/api/users/me/cover';
            try {
                setLoading(true);
                const response = await axios.post(endpoint, { mediaKey: result });
                const updatedUser = {
                    ...currentUser,
                    profile: { ...currentUser.profile },
                };
                if (mode === 'avatar') {
                    updatedUser.profile.avatar = response.data.avatar;
                    setProfileUser((prev) => ({
                        ...prev,
                        profile: { ...prev.profile, avatar: response.data.avatar },
                    }));
                    setSuccess('Profil fotoğrafı güncellendi!');
                } else {
                    updatedUser.profile.coverImage = response.data.coverImage;
                    setProfileUser((prev) => ({
                        ...prev,
                        profile: { ...prev.profile, coverImage: response.data.coverImage },
                    }));
                    setSuccess('Kapak resmi güncellendi!');
                }
                updateUser(updatedUser);
            } catch (err) {
                console.error('Error saving processed GIF:', err);
                setError('GIF kaydedilemedi');
            } finally {
                setLoading(false);
            }
        } else {
            await uploadImage(result, mode);
        }
    };

    const handleCropCancel = () => {
        setCropperImage(null);
        setCropperMode(null);
        setSelectedFile(null);
    };

    const handleRemoveAvatar = async () => {
        if (!isOwnProfile || loading) return;
        try {
            setLoading(true);
            setError('');
            const response = await axios.delete('/api/users/me/avatar');
            const nextAvatar = response.data?.avatar || DEFAULT_USER_AVATAR;
            const updatedUser = {
                ...currentUser,
                profile: {
                    ...(currentUser?.profile || {}),
                    avatar: nextAvatar,
                    lowResAvatar: '',
                },
            };
            setProfileUser((prev) => prev ? {
                ...prev,
                profile: {
                    ...(prev.profile || {}),
                    avatar: nextAvatar,
                    lowResAvatar: '',
                },
            } : prev);
            updateUser(updatedUser);
            setSuccess('Profil fotoğrafı kaldırıldı.');
            setShowBannerMenu(false);
        } catch (err) {
            console.error('Remove avatar error:', err);
            setError(err.response?.data?.message || 'Profil fotoğrafı kaldırılamadı');
        } finally {
            setLoading(false);
        }
    };

    const handleRemoveCover = async () => {
        if (!isOwnProfile || loading) return;
        try {
            setLoading(true);
            setError('');
            await axios.delete('/api/users/me/cover');
            const updatedUser = {
                ...currentUser,
                profile: {
                    ...(currentUser?.profile || {}),
                    coverImage: '',
                },
            };
            setProfileUser((prev) => prev ? {
                ...prev,
                profile: {
                    ...(prev.profile || {}),
                    coverImage: '',
                },
            } : prev);
            updateUser(updatedUser);
            setSuccess('Kapak fotoğrafı kaldırıldı.');
            setShowBannerMenu(false);
        } catch (err) {
            console.error('Remove cover error:', err);
            setError(err.response?.data?.message || 'Kapak fotoğrafı kaldırılamadı');
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setSuccess('');

        // 1. Check for profanity, insult, or sexual terms in all fields
        const profanityResult = validateProfileFields({
            username: formData.username,
            displayName: formData.displayName,
            bio: formData.bio,
        });
        if (profanityResult.hasProfanity) {
            setError(profanityResult.message);
            return;
        }

        // 2. Validate username format
        const cleanUsername = (formData.username || '').trim().toLowerCase();
        const isVerifiedOrAdmin = Boolean(
            currentUser?.isAdmin ||
            currentUser?.isVerified ||
            (currentUser?.verificationBadge && currentUser.verificationBadge !== 'none')
        );
        const maxUsernameLen = isVerifiedOrAdmin ? 35 : 30;
        if (!new RegExp(`^[a-zA-Z0-9_]{3,${maxUsernameLen}}$`).test(cleanUsername)) {
            setError(`Kullanıcı adı 3-${maxUsernameLen} karakter arasında olmalı ve yalnızca harf, rakam ile alt çizgi (_) içerebilir.`);
            return;
        }

        setLoading(true);
        try {
            // Update profile info
            const profileResponse = await axios.put('/api/users/me', {
                username: cleanUsername,
                displayName: formData.displayName,
                bio: formData.bio,
                location: (formData.location || '').trim(),
                website: (formData.website || '').trim(),
            });

            // Update settings (for privacy)
            const settingsResponse = await axios.put('/api/users/settings', {
                privacy: { portalVisibility: formData.portalVisibility },
            });

            const savedProfile = profileResponse.data?.user?.profile || {};

            // Deep copy to ensure React detects the state change
            const updatedUser = {
                ...currentUser,
                username: cleanUsername,
                profile: {
                    ...(currentUser.profile || {}),
                    displayName: savedProfile.displayName ?? formData.displayName,
                    bio: savedProfile.bio ?? formData.bio,
                    location: savedProfile.location ?? (formData.location || '').trim(),
                    website: savedProfile.website ?? (formData.website || '').trim(),
                },
                settings: {
                    ...(currentUser.settings || {}),
                    privacy: { ...(currentUser.settings?.privacy || {}) },
                },
            };
            updatedUser.username = cleanUsername;
            updatedUser.settings.privacy.portalVisibility = formData.portalVisibility;

            updateUser(updatedUser);

            // Update local state
            setProfileUser((prev) => ({
                ...prev,
                username: cleanUsername,
                profile: {
                    ...prev.profile,
                    displayName: updatedUser.profile.displayName,
                    bio: updatedUser.profile.bio,
                    location: updatedUser.profile.location,
                    website: updatedUser.profile.website,
                },
                settings: settingsResponse.data.settings,
            }));

            setSuccess('Profil güncellendi!');
            setEditing(false);

            // If username changed and currently on user profile URL, navigate to new username
            if (username && username !== cleanUsername) {
                navigate(`/profile/${cleanUsername}`, { replace: true });
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Profil güncellenemedi');
        } finally {
            setLoading(false);
        }
    };

    const handleFollow = async () => {
        if (!profileUser || isOwnProfile) return;
        try {
            const response = await axios.post(`/api/users/follow/${profileUser._id}`);
            const newIsFriend = response.data.isFriend !== undefined
                ? response.data.isFriend
                : (response.data.isFollowing && !response.data.hasRequested);
            setProfileUser((prev) => ({
                ...prev,
                isFollowing: response.data.isFollowing,
                hasRequested: response.data.hasRequested,
                isFriend: newIsFriend,
                friendCount: response.data.friendCount !== undefined
                    ? response.data.friendCount
                    : (newIsFriend && !prev.isFriend ? (prev.friendCount || 0) + 1 : (!newIsFriend && prev.isFriend ? Math.max(0, (prev.friendCount || 1) - 1) : prev.friendCount)),
            }));
            // Refresh profile silently to sync friends list if connected/disconnected
            fetchUserProfile(profileUser.username);
        } catch (err) {
            console.error('Follow action failed:', err);
        }
    };

    const handleMessage = () => {
        if (!profileUser || isOwnProfile || profileUser.canMessage === false) return;
        navigate(`/inbox?user=${profileUser.username}`);
    };

    const openProfileEditModal = () => {
        const initData = {
            username: profileUser?.username || currentUser?.username || '',
            displayName: profileUser?.profile?.displayName || '',
            bio: profileUser?.profile?.bio || '',
            location: profileUser?.profile?.location || '',
            website: profileUser?.profile?.website || '',
            portalVisibility: profileUser?.settings?.privacy?.portalVisibility || 'public',
        };
        setFormData(initData);
        setInitialFormData(initData);
        setLocationSearch(initData.location || '');
        setLocationDropdownOpen(false);
        setError('');
        setSuccess('');
        setShowUsernameGuide(false);
        setVisibilityDropdownOpen(false);
        setShowConfirmClose(false);
        setEditing(true);
    };

    const handleCopyProfileText = async (text, label) => {
        try {
            await navigator.clipboard.writeText(text);
            setBannerCopyFeedback(label);
            setTimeout(() => setBannerCopyFeedback(''), 1800);
        } catch {
            window.prompt('Kopyalayın:', text);
        }
        setShowBannerMenu(false);
    };

    const formatWebsiteLabel = (rawUrl) => {
        if (!rawUrl) return '';
        return String(rawUrl).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '');
    };

    // Helper for button text
    const getFollowButton = () => {
        if (profileUser.isFriend) {
            return (
                <button
                    type="button"
                    className="profile-action-btn friend-check-btn icon-only"
                    onClick={() => setConfirmRemoveFriend(profileUser)}
                    title="Arkadaşsınız — Çıkarmak için tıklayın"
                    aria-label="Arkadaşlıktan çıkar"
                >
                    <Check size={17} strokeWidth={2.4} />
                </button>
            );
        } else if (profileUser.hasRequested) {
            return (
                <button
                    type="button"
                    className="profile-action-btn pending-btn icon-only"
                    onClick={handleFollow}
                    title="İstek Gönderildi"
                    aria-label="İstek Gönderildi"
                >
                    <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                    >
                        <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
                        <circle cx="8.5" cy="7" r="4"></circle>
                        <line x1="23" y1="11" x2="17" y2="11"></line>
                    </svg>
                </button>
            );
        } else {
            return (
                <button
                    type="button"
                    className="profile-action-btn connect-btn"
                    onClick={handleFollow}
                >
                    Tanış
                </button>
            );
        }
    };

    if (!profileUser) {
        return (
            <div className="app-wrapper">
                <Navbar />
                <main className="app-content">
                    <div
                        className="spinner-container"
                        style={{ display: 'flex', justifyContent: 'center', paddingTop: '50px' }}
                    >
                        <div className="spinner"></div>
                    </div>
                </main>
            </div>
        );
    }

    return (
        <div
            className="app-wrapper full-height profile-page-wrapper"
            style={{ backgroundColor: 'transparent', color: '#dbdee1' }}
        >
            {profileUser && (
                <SEO
                    title={`${profileUser.profile?.displayName || profileUser.username} (@${profileUser.username})`}
                    description={profileUser.profile?.bio || `${profileUser.username} kullanıcısının profili.`}
                    image={getImageUrl(profileUser.profile?.avatar)}
                    type="profile"
                    schema={{
                        "@context": "https://schema.org",
                        "@type": "Person",
                        "name": profileUser.profile?.displayName || profileUser.username,
                        "alternateName": profileUser.username,
                        "description": profileUser.profile?.bio,
                        "image": getImageUrl(profileUser.profile?.avatar),
                        "url": window.location.href
                    }}
                />
            )}
            <Navbar />
            <main className="app-content profile-page-content">
                {/* Wide Profile Card */}
                <div className="profile-card profile-card-horizontal">
                    <button
                        className="profile-card-back-btn"
                        onClick={() => {
                            if (typeof window !== 'undefined' && window.history.state?.idx > 0) {
                                navigate(-1);
                                return;
                            }
                            const chatReturn = getInAppChatReturnTarget(currentUser?._id);
                            if (chatReturn?.partnerId) {
                                navigate(`/messages/${chatReturn.partnerId}`, { replace: true });
                                return;
                            }
                            navigate(-1);
                        }}
                        title="Geri"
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
                    <div className="profile-horizontal-layout">
                        {/* LEFT SECTION: Banner + User Info */}
                        <aside className="profile-left-column">
                            {/* Banner INSIDE left column only */}
                            <div className="profile-banner">
                                {profileUser?.profile?.coverImage ? (
                                    <img
                                        src={getImageUrl(profileUser.profile.coverImage)}
                                        alt="Banner"
                                        loading="eager"
                                        fetchPriority="high"
                                        decoding="async"
                                        width="600"
                                        height="200"
                                    />
                                ) : (
                                    <div
                                        className="banner-placeholder"
                                        style={{
                                            backgroundColor: profileUser?.profile?.bannerColor || '#1e1f22',
                                        }}
                                    ></div>
                                )}

                                {isOwnProfile && (
                                    <input
                                        type="file"
                                        ref={coverInputRef}
                                        onChange={handleCoverSelect}
                                        style={{ display: 'none' }}
                                        accept="image/*,.heic,.heif,image/heic,image/heif"
                                    />
                                )}
                            </div>

                            {/* Top-Right Banner Controls (Outside overflow:hidden so menu never clips) */}
                            <div className="profile-banner-top-actions" ref={bannerMenuRef}>
                                {isOwnProfile && (
                                    <button
                                        type="button"
                                        className="profile-banner-circle-btn edit-banner-btn-inline"
                                        onClick={() => coverInputRef.current?.click()}
                                        title="Kapak fotoğrafını değiştir"
                                        aria-label="Kapak fotoğrafını değiştir"
                                    >
                                        <Camera size={17} strokeWidth={2.1} />
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="profile-banner-circle-btn profile-banner-more-btn"
                                    onClick={() => setShowBannerMenu((prev) => !prev)}
                                    title="Daha fazla seçenek"
                                    aria-label="Daha fazla seçenek"
                                    aria-expanded={showBannerMenu}
                                >
                                    <MoreHorizontal size={18} strokeWidth={2.2} />
                                </button>

                                {bannerCopyFeedback && (
                                    <div className="profile-banner-copy-toast">
                                        {bannerCopyFeedback}
                                    </div>
                                )}

                                {showBannerMenu && (
                                    <div className="profile-banner-dropdown" role="menu">
                                        <button
                                            type="button"
                                            className="profile-banner-dropdown-item"
                                            onClick={() => handleCopyProfileText(`${window.location.origin}/profile/${profileUser.username}`, 'Bağlantı kopyalandı')}
                                        >
                                            <Link2 size={15} />
                                            <span>Profil bağlantısını kopyala</span>
                                        </button>
                                        <button
                                            type="button"
                                            className="profile-banner-dropdown-item"
                                            onClick={() => handleCopyProfileText(`@${profileUser.username}`, 'Kullanıcı adı kopyalandı')}
                                        >
                                            <Copy size={15} />
                                            <span>Kullanıcı adını kopyala</span>
                                        </button>
                                        <button
                                            type="button"
                                            className="profile-banner-dropdown-item"
                                            onClick={() => {
                                                setShowBannerMenu(false);
                                                setShowAboutModal(true);
                                            }}
                                        >
                                            <Info size={15} />
                                            <span>Bu hesap hakkında</span>
                                        </button>

                                        {isOwnProfile && (
                                            <>
                                                <div className="profile-banner-dropdown-divider" />
                                                <button
                                                    type="button"
                                                    className="profile-banner-dropdown-item"
                                                    onClick={() => {
                                                        setShowBannerMenu(false);
                                                        openProfileEditModal();
                                                    }}
                                                >
                                                    <User size={15} />
                                                    <span>Profili düzenle</span>
                                                </button>
                                                {!isDefaultUserAvatar(profileUser?.profile?.avatar) && (
                                                    <button
                                                        type="button"
                                                        className="profile-banner-dropdown-item danger"
                                                        onClick={handleRemoveAvatar}
                                                        disabled={loading}
                                                    >
                                                        <Trash2 size={15} />
                                                        <span>Profil fotoğrafını kaldır</span>
                                                    </button>
                                                )}
                                                {profileUser?.profile?.coverImage && (
                                                    <button
                                                        type="button"
                                                        className="profile-banner-dropdown-item danger"
                                                        onClick={handleRemoveCover}
                                                        disabled={loading}
                                                    >
                                                        <Trash2 size={15} />
                                                        <span>Kapak fotoğrafını kaldır</span>
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    className="profile-banner-dropdown-item"
                                                    onClick={() => {
                                                        setShowBannerMenu(false);
                                                        navigate('/settings');
                                                    }}
                                                >
                                                    <SettingsIcon size={15} />
                                                    <span>Hesap ayarları</span>
                                                </button>
                                            </>
                                        )}

                                        {!isOwnProfile && !profileUser?.isSystemAccount && (
                                            <>
                                                <div className="profile-banner-dropdown-divider" />
                                                {profileUser.isFriend && (
                                                    <button
                                                        type="button"
                                                        className="profile-banner-dropdown-item"
                                                        onClick={() => {
                                                            setShowBannerMenu(false);
                                                            setConfirmRemoveFriend(profileUser);
                                                        }}
                                                    >
                                                        <UserMinus size={15} />
                                                        <span>Arkadaşlıktan çıkar</span>
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    className="profile-banner-dropdown-item danger"
                                                    onClick={() => {
                                                        setShowBannerMenu(false);
                                                        setShowReportModal(true);
                                                    }}
                                                >
                                                    <Flag size={15} />
                                                    <span>@{profileUser.username} hesabını bildir</span>
                                                </button>
                                            </>
                                        )}
                                    </div>
                                )}
                            </div>
                            <div className="profile-avatar-wrapper">
                                <div
                                    className="profile-avatar-container"
                                    style={{ cursor: 'pointer' }}
                                    onClick={() => setShowImageModal(true)}
                                >
                                    <UserAvatar
                                        src={profileUser?.profile?.avatar}
                                        alt={profileUser.username}
                                        style={{ width: '100%', height: '100%' }}
                                        isDeleted={profileUser?.isDeleted}
                                        sizeType="medium"
                                    />
                                    {/* Edit button removed from here, now in modal */}
                                </div>
                                <input
                                    type="file"
                                    ref={avatarInputRef}
                                    onChange={handleAvatarSelect}
                                    style={{ display: 'none' }}
                                    accept="image/*,.heic,.heif,image/heic,image/heif"
                                />

                                <div className="profile-top-right-actions">
                                    {/* Action Buttons: Tanış/Mesaj for other profiles, Düzenle for own */}
                                    {!isOwnProfile && !profileUser?.isSystemAccount && (
                                        <div className="profile-header-actions">
                                            <div className="action-row">
                                                {getFollowButton()}
                                                <button
                                                    type="button"
                                                    className={`profile-action-btn message-btn ${profileUser.isFriend ? 'primary-pill' : 'secondary-pill'}`}
                                                    onClick={handleMessage}
                                                    disabled={profileUser?.canMessage === false}
                                                    title={
                                                        profileUser?.canMessage === false
                                                            ? (profileUser?.dmBlockReason || 'Bu kullanıcı yalnızca arkadaşlarından mesaj kabul ediyor.')
                                                            : 'Mesaj Gönder'
                                                    }
                                                >
                                                    {profileUser?.canMessage === false && <Lock size={13} />}
                                                    <span>Mesaj</span>
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                    {isOwnProfile && (
                                        <button
                                            type="button"
                                            className="profile-edit-trigger-btn"
                                            onClick={openProfileEditModal}
                                        >
                                            <svg
                                                width="14"
                                                height="14"
                                                viewBox="0 0 24 24"
                                                fill="none"
                                                stroke="currentColor"
                                                strokeWidth="2.5"
                                            >
                                                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                                            </svg>
                                            Düzenle
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="user-details-info">
                                <div className="user-main-title">
                                    <div className="title-row">
                                        <h1>
                                            {profileUser?.profile?.displayName ||
                                                profileUser?.username}
                                        </h1>
                                        {profileUser?.isDeleted && (
                                            <span className="deleted-user-badge" style={{
                                                marginLeft: '8px',
                                                padding: '3px 8px',
                                                fontSize: '11px',
                                                fontWeight: 'bold',
                                                borderRadius: '4px',
                                                background: 'rgba(239, 68, 68, 0.15)',
                                                color: '#f87171',
                                                border: '1px solid rgba(239, 68, 68, 0.3)',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                height: '22px'
                                            }}>
                                                Silinmiş Kullanıcı
                                            </span>
                                        )}
                                        <div className="badge-alignment-container">
                                            <UserBadges user={profileUser} size={20} interactive />
                                        </div>
                                    </div>
                                    <span className="profile-username-tag">
                                        @{profileUser?.username}
                                    </span>
                                </div>

                                {profileUser?.profile?.bio && (
                                    <div className="profile-bio-text">
                                        {profileUser.profile.bio}
                                    </div>
                                )}

                                {/* Profile Metadata Row: Konum, Web Sitesi, Katılım Tarihi */}
                                <div className="profile-meta-row">
                                    {profileUser?.profile?.location && (
                                        <span className="profile-meta-item">
                                            <MapPin size={14} strokeWidth={2} />
                                            <span>{profileUser.profile.location}</span>
                                        </span>
                                    )}
                                    {profileUser?.profile?.website && (
                                        <a
                                            href={/^https?:\/\//i.test(profileUser.profile.website) ? profileUser.profile.website : `https://${profileUser.profile.website}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="profile-meta-item profile-meta-link"
                                        >
                                            <Link2 size={14} strokeWidth={2} />
                                            <span>{formatWebsiteLabel(profileUser.profile.website)}</span>
                                        </a>
                                    )}
                                    <span className="profile-meta-item">
                                        <Calendar size={14} strokeWidth={2} />
                                        <span>
                                            {new Date(
                                                profileUser.createdAt || Date.now()
                                            ).toLocaleDateString('tr-TR', {
                                                year: 'numeric',
                                                month: 'long',
                                            })}{' '}
                                            tarihinde katıldı
                                        </span>
                                    </span>
                                </div>

                                {/* Profile Counters Row: Paylaşım, Arkadaş, Üyelik */}
                                <div className="profile-stats-row">
                                    {(!profileUser.contentLocked || isOwnProfile) && (
                                        <button
                                            type="button"
                                            className="profile-stat-pill"
                                            onClick={() => setActiveTab('posts')}
                                        >
                                            <strong className="profile-stat-num">
                                                {(profileUser.postCount ?? userPosts.length ?? 0).toLocaleString('tr-TR')}
                                            </strong>
                                            <span className="profile-stat-label">Gönderi</span>
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="profile-stat-pill"
                                        onClick={() => (!profileUser.contentLocked || isOwnProfile) && setActiveTab('friends')}
                                    >
                                        <strong className="profile-stat-num">
                                            {(profileUser.friendCount ?? profileUser.friends?.length ?? 0).toLocaleString('tr-TR')}
                                        </strong>
                                        <span className="profile-stat-label">Arkadaş</span>
                                    </button>
                                    {!profileUser.portalsHidden && (!profileUser.contentLocked || isOwnProfile) && (
                                        <button
                                            type="button"
                                            className="profile-stat-pill"
                                            onClick={() => setActiveTab('memberships')}
                                        >
                                            <strong className="profile-stat-num">
                                                {(profileUser.portals?.length ?? 0).toLocaleString('tr-TR')}
                                            </strong>
                                            <span className="profile-stat-label">Portal</span>
                                        </button>
                                    )}
                                </div>

                                {activeTab === 'profile_actions_legacy_removed' && (
                                    /* Legancy Actions were here */
                                    <div />
                                )}
                            </div>
                        </aside>

                        {/* RIGHT SECTION: Content Area */}
                        <section className="profile-right-column">
                            {/* ── PRIVATE ACCOUNT LOCKED STATE ──────────────────── */}
                            {profileUser.contentLocked && !isOwnProfile ? (
                                <div className="private-account-locked">
                                    <svg
                                        width="52" height="52"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="1.5"
                                        style={{ opacity: 0.5, marginBottom: '16px' }}
                                    >
                                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                                        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                                    </svg>
                                    <h3 style={{ margin: '0 0 8px', fontWeight: 600, fontSize: '18px' }}>
                                        Bu hesap gizlidir
                                    </h3>
                                    <p style={{ margin: '0 0 20px', opacity: 0.5, fontSize: '14px' }}>
                                        Gönderileri ve üyelikleri görmek için arkadaş olmanız gerekir.
                                    </p>
                                    <div className="private-stats-row">
                                        <span className="private-stat">
                                            <strong>{profileUser.friendCount || 0}</strong> arkadaş
                                        </span>
                                    </div>
                                </div>
                            ) : (
                                <>
                                    <div className="profile-tabs" ref={tabsContainerRef}>
                                        <div
                                            ref={postsTabRef}
                                            className={`profile-tab-item profile-tab-item-with-dropdown ${activeTab === 'posts' ? 'active' : ''}`}
                                            onClick={() => {
                                                if (activeTab !== 'posts') {
                                                    setActiveTab('posts');
                                                } else if (postsFilter === 'personal') {
                                                    setPostsFilter('all');
                                                    setShowPostsFilterMenu(false);
                                                }
                                            }}
                                        >
                                            <span className="profile-tab-label">
                                                Gönderiler
                                                {postsFilter === 'personal' && (
                                                    <span className="profile-tab-filter-pill">Özel</span>
                                                )}
                                            </span>
                                            <button
                                                type="button"
                                                ref={postsFilterBtnRef}
                                                className={`profile-tab-dropdown-arrow ${showPostsFilterMenu ? 'open' : ''} ${postsFilter === 'personal' ? 'filtered' : ''}`}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (activeTab !== 'posts') {
                                                        setActiveTab('posts');
                                                    }
                                                    if (!showPostsFilterMenu && postsTabRef.current) {
                                                        const rect = postsTabRef.current.getBoundingClientRect();
                                                        setPostsFilterMenuPos({
                                                            top: rect.bottom + 6,
                                                            left: Math.max(8, Math.min(rect.left, window.innerWidth - 190))
                                                        });
                                                    }
                                                    setShowPostsFilterMenu((prev) => !prev);
                                                }}
                                                aria-label="Özel Gönderiler Filtresi"
                                                title="Özel Gönderiler"
                                            >
                                                <ChevronDown size={14} />
                                            </button>
                                        </div>
                                        {showPostsFilterMenu && createPortal(
                                            <div
                                                ref={postsFilterMenuRef}
                                                className="profile-posts-filter-dropdown"
                                                style={{
                                                    top: `${postsFilterMenuPos.top}px`,
                                                    left: `${postsFilterMenuPos.left}px`
                                                }}
                                            >
                                                <button
                                                    type="button"
                                                    className={`profile-posts-filter-btn ${postsFilter === 'personal' ? 'active' : ''}`}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setActiveTab('posts');
                                                        setPostsFilter((prev) => (prev === 'personal' ? 'all' : 'personal'));
                                                        setShowPostsFilterMenu(false);
                                                    }}
                                                >
                                                    <User size={14} />
                                                    <span>Özel Gönderiler</span>
                                                    {postsFilter === 'personal' && <Check size={14} className="filter-check-icon" />}
                                                </button>
                                            </div>,
                                            document.body
                                        )}
                                        <div
                                            className={`profile-tab-item ${activeTab === 'memberships' ? 'active' : ''}`}
                                            onClick={() => setActiveTab('memberships')}
                                        >
                                            Üyelikler
                                        </div>
                                        <div
                                            className={`profile-tab-item ${activeTab === 'friends' ? 'active' : ''}`}
                                            onClick={() => setActiveTab('friends')}
                                        >
                                            Arkadaşlar
                                        </div>
                                        {isOwnProfile ? (
                                            <div
                                                className={`profile-tab-item ${activeTab === 'wishlist' ? 'active' : ''}`}
                                                onClick={() => setActiveTab('wishlist')}
                                            >
                                                İstek Listesi
                                            </div>
                                        ) : (
                                            <div
                                                className={`profile-tab-item ${activeTab === 'mutual_portals' ? 'active' : ''}`}
                                                onClick={() => setActiveTab('mutual_portals')}
                                            >
                                                Ortak Sunucular
                                            </div>
                                        )}
                                        {isOwnProfile && (
                                            <div
                                                className={`profile-tab-item ${activeTab === 'saved' ? 'active' : ''}`}
                                                onClick={() => setActiveTab('saved')}
                                            >
                                                Kaydedilenler
                                            </div>
                                        )}
                                        {isOwnProfile && (
                                            <div
                                                className={`profile-tab-item ${activeTab === 'archived' ? 'active' : ''}`}
                                                onClick={() => {
                                                    setActiveTab('archived');
                                                    setSelectedArchivedPortalId(null);
                                                }}
                                            >
                                                Arşivlenenler
                                            </div>
                                        )}
                                        <span
                                            className="profile-tab-active-indicator"
                                            style={{
                                                transform: `translateX(${tabIndicatorStyle.left}px)`,
                                                width: `${tabIndicatorStyle.width}px`,
                                                opacity: tabIndicatorStyle.opacity
                                            }}
                                        />
                                    </div>

                                    <div className="profile-tab-view">
                                        {/* POSTS TAB */}
                                        {activeTab === 'posts' && (
                                            <div className="tab-content fade-in">
                                                {/* Compose Box — own profile only */}
                                                {isOwnProfile && (
                                                    <div
                                                        ref={composeBoxRef}
                                                        className={`profile-compose-box ${composeFocused ? 'focused' : ''}`}
                                                        onClick={() => { if (!composeFocused) setComposeFocused(true); }}
                                                    >
                                                        <div className="compose-avatar">
                                                            <UserAvatar
                                                                src={currentUser?.profile?.avatar}
                                                                alt="Avatar"
                                                                size={40}
                                                            />
                                                        </div>
                                                        <div className="compose-input-area">
                                                            {!composeFocused ? (
                                                                <div className="compose-placeholder-trigger">
                                                                    Ne düşünüyorsun?
                                                                </div>
                                                            ) : (
                                                                <>
                                                                    <textarea
                                                                        placeholder="Ne düşünüyorsun?"
                                                                        value={composeText}
                                                                        onChange={(e) => setComposeText(e.target.value)}
                                                                        onPaste={handleComposePaste}
                                                                        autoFocus
                                                                        rows={3}
                                                                        className="compose-textarea"
                                                                    />
                                                                    <ComposerAttachmentTray
                                                                        attachments={composeAttachments}
                                                                        detectedYouTube={composeDetectedYouTube}
                                                                        onRemoveAttachment={handleRemoveComposeAttachment}
                                                                        onUpdateAttachment={handleUpdateComposeAttachment}
                                                                        onClearAll={handleClearComposeAttachments}
                                                                    />
                                                                    {error && (
                                                                        <div className="profile-edit-alert error" style={{ marginTop: '8px' }}>
                                                                            <AlertCircle size={15} className="profile-edit-alert-icon" />
                                                                            <span>{error}</span>
                                                                        </div>
                                                                    )}
                                                                    <div className="compose-actions">
                                                                        <div className="compose-tools">
                                                                            <button type="button" className="compose-tool-btn" onClick={() => composeGalleryInputRef.current?.click()} title="Galeri (Görsel / Video / GIF)">
                                                                                <Image size={18} strokeWidth={1.8} />
                                                                            </button>
                                                                            <button type="button" className="compose-tool-btn" onClick={() => setShowComposeCamera(true)} title="Kamera">
                                                                                <Camera size={18} strokeWidth={1.8} />
                                                                            </button>
                                                                            <button type="button" className="compose-tool-btn" onClick={() => setShowComposeAudio(true)} title="Ses Kaydı / Ses Dosyası">
                                                                                <Mic size={18} strokeWidth={1.8} />
                                                                            </button>
                                                                            <button type="button" className="compose-tool-btn" onClick={() => setShowComposeFilePicker(true)} title="Dosya / Klasör">
                                                                                <FolderOpen size={18} strokeWidth={1.8} />
                                                                            </button>
                                                                            <button type="button" className="compose-tool-btn" onClick={handleManualComposeClipboardPaste} title="Panodaki Görseli Yapıştır (Ctrl+V)">
                                                                                <ClipboardPaste size={18} strokeWidth={1.8} />
                                                                            </button>
                                                                            <button type="button" className="compose-tool-btn" onClick={() => {
                                                                                const ta = composeBoxRef.current?.querySelector('.compose-textarea');
                                                                                if (ta) {
                                                                                    const start = ta.selectionStart;
                                                                                    const end = ta.selectionEnd;
                                                                                    const text = composeText;
                                                                                    setComposeText(text.substring(0, start) + '😀' + text.substring(end));
                                                                                } else {
                                                                                    setComposeText(prev => prev + '😀');
                                                                                }
                                                                            }} title="Emoji">
                                                                                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5">
                                                                                    <circle cx="12" cy="12" r="10" />
                                                                                    <path d="M8 14s1.5 2 4 2 4-2 4-2" />
                                                                                    <line x1="9" y1="9" x2="9.01" y2="9" />
                                                                                    <line x1="15" y1="9" x2="15.01" y2="9" />
                                                                                </svg>
                                                                            </button>
                                                                            <input
                                                                                ref={composeGalleryInputRef}
                                                                                type="file"
                                                                                accept="image/*,video/*,.gif,.heic,.heif,image/heic,image/heif"
                                                                                multiple
                                                                                onChange={handleComposeGallerySelect}
                                                                                style={{ display: 'none' }}
                                                                            />
                                                                        </div>
                                                                        <div className="compose-right-actions">
                                                                            <span className="compose-char-count" style={{ opacity: composeText.length > 200 ? 1 : 0 }}>
                                                                                {composeText.length}/500
                                                                            </span>
                                                                            <button
                                                                                className="compose-submit-btn"
                                                                                onClick={handleProfilePost}
                                                                                disabled={composeLoading || (!composeText.trim() && composeAttachments.length === 0)}
                                                                            >
                                                                                {composeLoading ? (
                                                                                    <div className="compose-spinner-wrapper">
                                                                                        <div className="compose-spinner" />
                                                                                        <span className="compose-progress-text">
                                                                                            {uploadPercentage}%
                                                                                        </span>
                                                                                    </div>
                                                                                ) : (
                                                                                    <>
                                                                                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" style={{ marginRight: '4px' }}>
                                                                                            <line x1="22" y1="2" x2="11" y2="13" />
                                                                                            <polygon points="22 2 15 22 11 13 2 9 22 2" />
                                                                                        </svg>
                                                                                        Paylaş
                                                                                    </>
                                                                                )}
                                                                            </button>
                                                                        </div>
                                                                    </div>
                                                                </>
                                                            )}
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Posts Feed */}
                                                {postsLoading ? (
                                                    <div className="profile-posts-loading">
                                                        <div className="spinner" />
                                                    </div>
                                                ) : postsError === 'not_found' ? (
                                                    <div className="empty-tab">
                                                        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" style={{ marginBottom: '12px', opacity: 0.3 }}>
                                                            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                                                        </svg>
                                                        <p>Henüz gönderi yok.</p>
                                                    </div>
                                                ) : postsError ? (
                                                    <div className="empty-tab">
                                                        Gönderiler yüklenemedi.
                                                    </div>
                                                ) : displayedUserPosts.length === 0 ? (
                                                    <div className="empty-tab">
                                                        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" style={{ marginBottom: '12px', opacity: 0.3 }}>
                                                            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                                                        </svg>
                                                        <p>{postsFilter === 'personal' ? 'Henüz özel gönderi paylaşılmamış.' : 'Henüz gönderi paylaşılmamış.'}</p>
                                                    </div>
                                                ) : (
                                                    <div className="profile-posts-feed">
                                                        {displayedUserPosts.map((post, index) => (
                                                            <Fragment key={post._id}>
                                                                <article key={post._id} className="profile-post-card">
                                                                    {/* Portal/Channel Badge */}
                                                                    {post.portal && (
                                                                        <div
                                                                            className="post-portal-badge"
                                                                            onClick={() => navigate(`/portal/${post.portal._id || post.portal}`)}
                                                                        >
                                                                            <div className="badge-portal-avatar">
                                                                                <img
                                                                                    src={getAvatarUrl(post.portal.avatar, DEFAULT_PORTAL_AVATAR)}
                                                                                    alt=""
                                                                                    loading="lazy"
                                                                                    decoding="async"
                                                                                    width="24"
                                                                                    height="24"
                                                                                    onError={(e) => handleAvatarImageError(e, post.portal.avatar, DEFAULT_PORTAL_AVATAR)}
                                                                                />
                                                                            </div>
                                                                            <span className="badge-portal-name">{post.portal.name || 'Portal'}</span>
                                                                            <PortalBadges portal={post.portal} size={14} />
                                                                            {post.channel && (
                                                                                <>
                                                                                    <svg className="badge-separator" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                                                                                        <polyline points="9 18 15 12 9 6" />
                                                                                    </svg>
                                                                                    <span className="badge-channel-name">#{post.channel.name || 'kanal'}</span>
                                                                                </>
                                                                            )}
                                                                        </div>
                                                                    )}
                                                                    {!post.portal && (
                                                                        <div className="post-portal-badge personal-badge">
                                                                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                                                                                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                                                                <circle cx="12" cy="7" r="4" />
                                                                            </svg>
                                                                            <span className="badge-portal-name">Kişisel Paylaşım</span>
                                                                        </div>
                                                                    )}

                                                                    {/* Post Content */}
                                                                    <div className="profile-post-body">
                                                                        <div className="profile-post-header">
                                                                            <Link to={`/profile/${post.author?.username || profileUser?.username || 'deleted'}`} className="post-author-link">
                                                                                <span className="post-author-name">
                                                                                    {post.author?.profile?.displayName || post.author?.username || profileUser?.profile?.displayName || profileUser?.username || 'Silinmiş Kullanıcı'}
                                                                                </span>
                                                                                <UserBadges user={post.author || profileUser} size={14} />
                                                                                <span className="post-author-username">@{post.author?.username || profileUser?.username || 'deleted'}</span>
                                                                            </Link>
                                                                            <span className="post-time-stamp">· {formatPostDate(post.createdAt)}</span>
                                                                            <div className="profile-post-actions-header" style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                                                                {isOwnProfile && (
                                                                                    <button
                                                                                        className="archive-post-btn"
                                                                                        onClick={async (e) => {
                                                                                            e.stopPropagation();
                                                                                            try {
                                                                                                await axios.put(`/api/posts/${post._id}/archive`);
                                                                                                setUserPosts(prev => prev.filter(p => p._id !== post._id));
                                                                                            } catch (err) {
                                                                                                console.error('Failed to archive post:', err);
                                                                                            }
                                                                                        }}
                                                                                        title="Arşivle"
                                                                                        style={{
                                                                                            background: 'none',
                                                                                            border: 'none',
                                                                                            color: 'var(--text-muted, #8a8d91)',
                                                                                            cursor: 'pointer',
                                                                                            padding: '4px',
                                                                                            display: 'flex',
                                                                                            alignItems: 'center',
                                                                                            justifyContent: 'center',
                                                                                            transition: 'color 0.2s',
                                                                                        }}
                                                                                    >
                                                                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                                            <polyline points="21 8 21 21 3 21 3 8"></polyline>
                                                                                            <rect x="1" y="3" width="22" height="5"></rect>
                                                                                            <line x1="10" y1="12" x2="14" y2="12"></line>
                                                                                        </svg>
                                                                                    </button>
                                                                                )}
                                                                                <button
                                                                                    className="go-to-post-btn"
                                                                                    onClick={() => navigate(`/post/${post._id}`)}
                                                                                    title="Gönderiye Git"
                                                                                >
                                                                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                                        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                                                                                        <polyline points="15 3 21 3 21 9"></polyline>
                                                                                        <line x1="10" y1="14" x2="21" y2="3"></line>
                                                                                    </svg>
                                                                                </button>
                                                                            </div>
                                                                        </div>

                                                                        {post.content && (
                                                                            <div className="profile-post-text">
                                                                                <p style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                                                                                    {(() => {
                                                                                        const firstUrl = extractFirstUrl(post.content);
                                                                                        if (post.content.length > 280) {
                                                                                            return (
                                                                                                <>
                                                                                                    {linkifyText(post.content.slice(0, 280), firstUrl)}...
                                                                                                    <Link to={`/post/${post._id}`} className="read-more-link">devamını gör</Link>
                                                                                                </>
                                                                                            );
                                                                                        }
                                                                                        return linkifyText(post.content, firstUrl);
                                                                                    })()}
                                                                                </p>
                                                                            </div>
                                                                        )}

                                                                        {/* Structured Rich / Mixed Attachments */}
                                                                        {Array.isArray(post.attachments) && post.attachments.length > 0 && (
                                                                            post.mediaType === 'mixed' ||
                                                                            ['audio', 'file', 'folder'].includes(post.mediaType) ||
                                                                            post.attachments.some((a) => ['audio', 'file', 'folder'].includes(a.kind))
                                                                        ) && (
                                                                            <PostAttachments
                                                                                post={post}
                                                                                showVideoIdBadge={false}
                                                                                postAuthor={post.author || profileUser}
                                                                                postCaption={post.content || ''}
                                                                                postMenuItems={[
                                                                                    { id: 'open', label: 'Gönderiye Git', icon: <ExternalLink size={16} />, closesFullscreen: true, onClick: () => navigate(`/post/${post._id}`) },
                                                                                    { id: 'copy', label: 'Bağlantıyı Kopyala', icon: <Copy size={16} />, onClick: () => navigator.clipboard?.writeText(`${window.location.origin}/post/${post._id}`).catch(() => {}) },
                                                                                ]}
                                                                                onAuthorClick={(a) => a?.username && navigate(`/profile/${a.username}`)}
                                                                            />
                                                                        )}

                                                                        {/* PDF Document Card */}
                                                                        {!(Array.isArray(post.attachments) && post.attachments.length > 0 && (post.mediaType === 'mixed' || ['audio', 'file', 'folder'].includes(post.mediaType) || post.attachments.some((a) => ['audio', 'file', 'folder'].includes(a.kind)))) && (post.pdfUrl || (post.media && (post.mediaType === 'pdf' || (typeof post.media === 'string' && post.media.toLowerCase().endsWith('.pdf'))))) && (() => {
                                                                            const pdfUrl = post.pdfUrl || post.media;
                                                                            return (
                                                                                <div className="post-pdf-container" onClick={(e) => e.stopPropagation()}>
                                                                                    <div
                                                                                        className="pdf-glass-card"
                                                                                        onClick={(e) => {
                                                                                            e.preventDefault();
                                                                                            window.open(getImageUrl(pdfUrl), '_blank', 'noopener,noreferrer');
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
                                                                                                <FileText size={24} style={{ color: '#f87171' }} />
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
                                                                                            type="button"
                                                                                            className="pdf-download-btn"
                                                                                            onClick={async (e) => {
                                                                                                e.stopPropagation();
                                                                                                const url = getImageUrl(pdfUrl);
                                                                                                const filename = post.pdfName || 'Doküman.pdf';
                                                                                                await nativeDownloadFile(url, filename);
                                                                                            }}
                                                                                            aria-label="PDF İndir"
                                                                                            title="İndir"
                                                                                        >
                                                                                            <Download size={16} />
                                                                                        </button>
                                                                                    </div>
                                                                                </div>
                                                                            );
                                                                        })()}

                                                                        {/* Media */}
                                                                        {!(Array.isArray(post.attachments) && post.attachments.length > 0 && (post.mediaType === 'mixed' || ['audio', 'file', 'folder'].includes(post.mediaType) || post.attachments.some((a) => ['audio', 'file', 'folder'].includes(a.kind)))) && post.media && post.mediaType !== 'pdf' && !post.pdfUrl && !(typeof post.media === 'string' && post.media.toLowerCase().endsWith('.pdf')) && (
                                                                            <div className="profile-post-media">
                                                                                {post.mediaType === 'video' ? (
                                                                                    <VideoPlayer
                                                                                        src={getImageUrl(post.media)}
                                                                                        poster={post.videoThumbnail ? getImageUrl(post.videoThumbnail) : null}
                                                                                        qualities={post.videoQualities}
                                                                                        videoUrl={getImageUrl(post.videoUrl)}
                                                                                        lowVideoUrl={getImageUrl(post.lowVideoUrl)}
                                                                                        video144={getImageUrl(post.video144)}
                                                                                        video360={getImageUrl(post.video360)}
                                                                                        video720={getImageUrl(post.video720)}
                                                                                        video1080={getImageUrl(post.video1080)}
                                                                                        video1440={getImageUrl(post.video1440)}
                                                                                        video2160={getImageUrl(post.video2160)}
                                                                                        originalHeight={post.videoOriginalHeight}
                                                                                        className="post-video-player"
                                                                                        isProcessing={post.isProcessing}
                                                                                        processingProgress={post.processingProgress}
                                                                                        processingStage={post.processingStage}
                                                                                        estimatedTime={post.estimatedTime}
                                                                                        postAuthor={post.author || profileUser}
                                                                                        postCaption={post.content || ''}
                                                                                        postMenuItems={[
                                                                                            { id: 'open', label: 'Gönderiye Git', icon: <ExternalLink size={16} />, closesFullscreen: true, onClick: () => navigate(`/post/${post._id}`) },
                                                                                            { id: 'download', label: 'İndir', icon: <Download size={16} />, onClick: () => nativeDownloadFile(getImageUrl(post.videoUrl || post.media), `oxypace-video-${post._id}.mp4`) },
                                                                                            { id: 'copy', label: 'Bağlantıyı Kopyala', icon: <Copy size={16} />, onClick: () => navigator.clipboard?.writeText(`${window.location.origin}/post/${post._id}`).catch(() => {}) },
                                                                                        ]}
                                                                                        onAuthorClick={(a) => a?.username && navigate(`/profile/${a.username}`)}
                                                                                    />
                                                                                ) : post.mediaType === 'youtube' ? (
                                                                                    <div className="profile-post-youtube">
                                                                                        <img
                                                                                            src={`https://img.youtube.com/vi/${(() => {
                                                                                                const match = post.media.match(/(?:youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*)/);
                                                                                                return match ? match[1] : '';
                                                                                            })()}/hqdefault.jpg`}
                                                                                            alt="YouTube"
                                                                                            loading="lazy"
                                                                                            decoding="async"
                                                                                            width="480"
                                                                                            height="270"
                                                                                        />
                                                                                        <div className="youtube-play-overlay">
                                                                                            <svg viewBox="0 0 68 48" width="48" height="34">
                                                                                                <path d="M66.52 7.74c-.78-2.93-2.49-5.41-5.42-6.19C55.79.13 34 0 34 0S12.21.13 6.9 1.55C3.97 2.33 2.27 4.81 1.48 7.74.06 13.05 0 24 0 24s.06 10.95 1.48 16.26c.78 2.93 2.49 5.41 5.42 6.19C12.21 47.87 34 48 34 48s21.79-.13 27.1-1.55c2.93-.78 4.64-3.26 5.42-6.19C67.94 34.95 68 24 68 24s-.06-10.95-1.48-16.26z" fill="red" />
                                                                                                <path d="M45 24L27 14v20" fill="white" />
                                                                                            </svg>
                                                                                        </div>
                                                                                    </div>
                                                                                ) : (
                                                                                    <PostImageGallery media={post.media} />
                                                                                )}
                                                                            </div>
                                                                        )}

                                                                        {/* URL Box View (Link Preview) — always below post content & compact when other content exists */}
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
                                                                                (Array.isArray(post.attachments) && post.attachments.length > 0)
                                                                            );
                                                                            const isCompact = Boolean(remainingText.length > 0 || hasMediaOrFiles);
                                                                            return (
                                                                                <div style={{ marginTop: '8px' }}>
                                                                                    <LinkPreview url={firstUrl} postId={post._id} compact={isCompact} />
                                                                                </div>
                                                                            );
                                                                        })()}

                                                                        {/* Post Stats */}
                                                                        <div className="profile-post-stats">
                                                                            {post.likeCount > 0 && (
                                                                                <span className="stat-item">
                                                                                    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" stroke="none">
                                                                                        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                                                                                    </svg>
                                                                                    {post.likeCount}
                                                                                </span>
                                                                            )}
                                                                            {post.commentCount > 0 && (
                                                                                <span className="stat-item">
                                                                                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                                                                                        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                                                                                    </svg>
                                                                                    {post.commentCount}
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                </article>
                                                                {index < displayedUserPosts.length - 1 && <div className="post-separator" />}
                                                            </Fragment>
                                                        ))}
                                                        <div ref={loadMorePostsRef} style={{ height: '16px', width: '100%' }} />
                                                        {loadingMorePosts && (
                                                            <div className="profile-posts-loading" style={{ padding: '16px 0' }}>
                                                                <div className="spinner" />
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {activeTab === 'memberships' && (
                                            <div className="tab-content fade-in">
                                                <div className="section-header-row">
                                                    <h4 className="section-header">
                                                        ÜYELİKLER ({profileUser.portals?.length || 0})
                                                    </h4>
                                                    {!profileUser.portalsHidden && ((profileUser.portals || []).length > 0 || portalSearchQuery) && (
                                                        <div className="profile-minimal-search">
                                                            <Search size={13} className="minimal-search-icon" />
                                                            <input
                                                                type="text"
                                                                value={portalSearchQuery}
                                                                onChange={(e) => setPortalSearchQuery(e.target.value)}
                                                                placeholder="Portal ara..."
                                                                className="minimal-search-input"
                                                            />
                                                            {portalSearchQuery && (
                                                                <button
                                                                    type="button"
                                                                    className="minimal-search-clear"
                                                                    onClick={() => setPortalSearchQuery('')}
                                                                    title="Temizle"
                                                                >
                                                                    <X size={12} />
                                                                </button>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                                {profileUser.portalsHidden ? (
                                                    <div className="locked-portals">
                                                        <svg
                                                            width="40"
                                                            height="40"
                                                            viewBox="0 0 24 24"
                                                            fill="none"
                                                            stroke="currentColor"
                                                            strokeWidth="1.5"
                                                            style={{ marginBottom: '12px', opacity: 0.5 }}
                                                        >
                                                            <rect
                                                                x="3"
                                                                y="11"
                                                                width="18"
                                                                height="11"
                                                                rx="2"
                                                                ry="2"
                                                            ></rect>
                                                            <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                                                        </svg>
                                                        <p>Bu kullanıcının üyelikleri gizli.</p>
                                                    </div>
                                                ) : (
                                                    <div className="portals-grid">
                                                        {filteredPortals.length > 0 ? (
                                                            filteredPortals.map((p) => {
                                                                const isFounder = isPortalOwner(p);
                                                                const isJoinedMember = !isFounder && canLeavePortal(p);
                                                                return (
                                                                    <div
                                                                        key={p._id}
                                                                        className={`portal-item-card ${isFounder ? 'portal-item-card--founder' : ''}`}
                                                                        onMouseEnter={() => prefetchPortal(p._id)}
                                                                        onPointerDown={() => prefetchPortal(p._id)}
                                                                        onClick={() =>
                                                                            setSelectedPortalForInfo(p)
                                                                        }
                                                                    >
                                                                        <div className="portal-item-left">
                                                                            <div className="p-avatar">
                                                                                <img
                                                                                    src={getAvatarUrl(p.avatar, DEFAULT_PORTAL_AVATAR)}
                                                                                    alt=""
                                                                                    loading="eager"
                                                                                    decoding="async"
                                                                                    width="38"
                                                                                    height="38"
                                                                                    onError={(e) => handleAvatarImageError(e, p.avatar, DEFAULT_PORTAL_AVATAR)}
                                                                                />
                                                                            </div>
                                                                            <div className="portal-item-info">
                                                                                <FadeTruncateText className="p-name">
                                                                                    {p.name}
                                                                                </FadeTruncateText>
                                                                                <PortalBadges portal={p} size={15} />
                                                                            </div>
                                                                        </div>
                                                                        {(isFounder || isJoinedMember) && (
                                                                            <div className="portal-item-actions">
                                                                                {isFounder ? (
                                                                                    <span className="portal-founder-crown" title="Kurucusu Olduğunuz Portal" aria-label="Kurucusu Olduğunuz Portal">
                                                                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                                                                            <path d="M3.2 17.6L4.6 8.6L9.1 12.2L12 5.4L14.9 12.2L19.4 8.6L20.8 17.6H3.2Z" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
                                                                                            <path d="M4.2 20H19.8" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                                                                                            <circle cx="12" cy="4.2" r="1.2" fill="currentColor" />
                                                                                            <circle cx="4.4" cy="7.4" r="1" fill="currentColor" />
                                                                                            <circle cx="19.6" cy="7.4" r="1" fill="currentColor" />
                                                                                        </svg>
                                                                                    </span>
                                                                                ) : (
                                                                                    <span className="portal-member-status-icon" title="Üyesiniz" aria-label="Üyesiniz">
                                                                                        <UserCheck size={16} strokeWidth={2.4} />
                                                                                    </span>
                                                                                )}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                );
                                                            })
                                                        ) : (
                                                            <div className="empty-tab">
                                                                {portalSearchQuery.trim() ? 'Aramanızla eşleşen portal bulunamadı.' : 'Henüz bir portala üye olunmamış.'}
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {activeTab === 'friends' && (
                                            <div className="tab-content fade-in">
                                                {!isOwnProfile && (profileUser.mutualFriends || []).length > 0 && (!friendSearchQuery.trim() || filteredMutualFriends.length > 0) && (
                                                    <div style={{ marginBottom: '24px' }}>
                                                        <h4 className="section-header">
                                                            ORTAK ARKADAŞLAR ({filteredMutualFriends.length})
                                                        </h4>
                                                        <div className="friends-grid">
                                                            {filteredMutualFriends.map((friend) => (
                                                                <div
                                                                    key={friend._id}
                                                                    className="friend-item-card"
                                                                    onMouseEnter={() => prefetchProfile(friend.username)}
                                                                    onPointerDown={() => prefetchProfile(friend.username)}
                                                                    onClick={() =>
                                                                        navigate(`/profile/${friend.username}`)
                                                                    }
                                                                >
                                                                    <div className="friend-item-left">
                                                                        <img
                                                                            className="friend-avatar-img"
                                                                            src={getAvatarUrl(friend.profile?.avatar, DEFAULT_USER_AVATAR)}
                                                                            alt=""
                                                                            loading="eager"
                                                                            decoding="async"
                                                                            width="38"
                                                                            height="38"
                                                                            onError={(e) => handleAvatarImageError(e, friend.profile?.avatar, DEFAULT_USER_AVATAR)}
                                                                        />
                                                                        <div className="friend-card-info" style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
                                                                            <div className="friend-name-row" style={{ display: 'flex', alignItems: 'center', gap: '3px', minWidth: 0 }}>
                                                                                <FadeTruncateText className="f-name">
                                                                                    {friend.profile?.displayName || friend.username}
                                                                                </FadeTruncateText>
                                                                                <UserBadges user={friend} size={15} />
                                                                            </div>
                                                                            {friend.profile?.displayName && friend.profile?.displayName !== friend.username && (
                                                                                <FadeTruncateText className="f-username">
                                                                                    @{friend.username}
                                                                                </FadeTruncateText>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}

                                                <div className="section-header-row">
                                                    <h4 className="section-header">
                                                        {isOwnProfile
                                                            ? `ARKADAŞLAR (${profileUser.friends?.length || 0})`
                                                            : (!isOwnProfile && (profileUser.mutualFriends || []).length > 0
                                                                ? `TÜM ARKADAŞLAR (${profileUser.friends?.length || 0})`
                                                                : `ARKADAŞLAR (${profileUser.friends?.length || 0})`)}
                                                    </h4>
                                                    {((profileUser.friends || []).length > 0 || friendSearchQuery) && (
                                                        <div className="profile-minimal-search">
                                                            <Search size={13} className="minimal-search-icon" />
                                                            <input
                                                                type="text"
                                                                value={friendSearchQuery}
                                                                onChange={(e) => setFriendSearchQuery(e.target.value)}
                                                                placeholder="Arkadaş ara..."
                                                                className="minimal-search-input"
                                                            />
                                                            {friendSearchQuery && (
                                                                <button
                                                                    type="button"
                                                                    className="minimal-search-clear"
                                                                    onClick={() => setFriendSearchQuery('')}
                                                                    title="Temizle"
                                                                >
                                                                    <X size={12} />
                                                                </button>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="friends-grid">
                                                    {filteredFriends.length > 0 ? (
                                                        filteredFriends.map((friend) => (
                                                            <div
                                                                key={friend._id}
                                                                className="friend-item-card"
                                                                onMouseEnter={() => prefetchProfile(friend.username)}
                                                                onPointerDown={() => prefetchProfile(friend.username)}
                                                                onClick={() =>
                                                                    navigate(`/profile/${friend.username}`)
                                                                }
                                                            >
                                                                <div className="friend-item-left">
                                                                    <img
                                                                        className="friend-avatar-img"
                                                                        src={getAvatarUrl(friend.profile?.avatar, DEFAULT_USER_AVATAR)}
                                                                        alt=""
                                                                        loading="eager"
                                                                        decoding="async"
                                                                        width="38"
                                                                        height="38"
                                                                        onError={(e) => handleAvatarImageError(e, friend.profile?.avatar, DEFAULT_USER_AVATAR)}
                                                                    />
                                                                    <div className="friend-card-info" style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
                                                                        <div className="friend-name-row" style={{ display: 'flex', alignItems: 'center', gap: '3px', minWidth: 0 }}>
                                                                            <FadeTruncateText className="f-name">
                                                                                {friend.profile?.displayName || friend.username}
                                                                            </FadeTruncateText>
                                                                            <UserBadges user={friend} size={15} />
                                                                        </div>
                                                                        {friend.profile?.displayName && friend.profile?.displayName !== friend.username && (
                                                                            <FadeTruncateText className="f-username">
                                                                                @{friend.username}
                                                                            </FadeTruncateText>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        ))
                                                    ) : (
                                                        <div className="empty-tab">
                                                            {friendSearchQuery.trim() ? 'Aramanızla eşleşen arkadaş bulunamadı.' : 'Henüz ekli arkadaş yok.'}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        )}

                                        {activeTab === 'wishlist' && (
                                            <div className="tab-content fade-in wishlist-split-view">
                                                <div className="wishlist-column">
                                                    <h4 className="section-header">
                                                        PORTAL İSTEKLERİ (ONAY BEKLEYEN)
                                                    </h4>
                                                    <div className="portals-grid compact-grid">
                                                        {currentUser?.outgoingPortalRequests?.length > 0 ? (
                                                            currentUser.outgoingPortalRequests.map((p) => (
                                                                <div
                                                                    key={p._id}
                                                                    className="portal-item-card pending compact"
                                                                >
                                                                    <div className="p-avatar small">
                                                                        <img
                                                                            src={getAvatarUrl(p.avatar, DEFAULT_PORTAL_AVATAR)}
                                                                            alt=""
                                                                            loading="eager"
                                                                            decoding="async"
                                                                            width="32"
                                                                            height="32"
                                                                            onError={(e) => handleAvatarImageError(e, p.avatar, DEFAULT_PORTAL_AVATAR)}
                                                                        />
                                                                    </div>
                                                                    <div className="portal-item-info">
                                                                        <FadeTruncateText className="p-name">{p.name}</FadeTruncateText>
                                                                        <PortalBadges portal={p} size={14} />
                                                                    </div>
                                                                    <div
                                                                        className="p-status-dot"
                                                                        title="Beklemede"
                                                                    ></div>
                                                                </div>
                                                            ))
                                                        ) : (
                                                            <div className="empty-tab">
                                                                Bekleyen portal isteği yok.
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>

                                                <div className="wishlist-column">
                                                    <h4 className="section-header">
                                                        TANIŞMA İSTEKLERİ (GÖNDERİLEN)
                                                    </h4>
                                                    <div className="friends-grid compact-grid">
                                                        {currentUser?.outgoingUserRequests?.length > 0 ? (
                                                            currentUser.outgoingUserRequests.map((u) => (
                                                                <div
                                                                    key={u._id}
                                                                    className="friend-item-card pending compact"
                                                                >
                                                                    <img
                                                                        className="friend-avatar-img"
                                                                        src={getAvatarUrl(u.profile?.avatar, DEFAULT_USER_AVATAR)}
                                                                        alt=""
                                                                        loading="eager"
                                                                        decoding="async"
                                                                        width="36"
                                                                        height="36"
                                                                        onError={(e) => handleAvatarImageError(e, u.profile?.avatar, DEFAULT_USER_AVATAR)}
                                                                    />
                                                                    <div className="friend-name-row" style={{ display: 'flex', alignItems: 'center', gap: '2.5px', minWidth: 0, flex: 1 }}>
                                                                        <FadeTruncateText className="f-name">
                                                                            {u.profile?.displayName || u.username}
                                                                        </FadeTruncateText>
                                                                        <UserBadges user={u} size={14} />
                                                                    </div>
                                                                    <div
                                                                        className="f-status-dot"
                                                                        title="İstek Gönderildi"
                                                                    ></div>
                                                                </div>
                                                            ))
                                                        ) : (
                                                            <div className="empty-tab">
                                                                Bekleyen arkadaş isteği yok.
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        )}

                                        {activeTab === 'mutual_portals' && (
                                            <div className="tab-content fade-in">
                                                <h4 className="section-header">ORTAK SUNUCULAR</h4>
                                                <div className="portals-grid">
                                                    {profileUser.mutualPortals?.length > 0 ? (
                                                        profileUser.mutualPortals.map((p) => {
                                                            const isFounder = isPortalOwner(p);
                                                            const isJoinedMember = !isFounder && canLeavePortal(p);
                                                            return (
                                                                <div
                                                                    key={p._id}
                                                                    className={`portal-item-card ${isFounder ? 'portal-item-card--founder' : ''}`}
                                                                    onMouseEnter={() => prefetchPortal(p._id)}
                                                                    onPointerDown={() => prefetchPortal(p._id)}
                                                                    onClick={() =>
                                                                        openPortalSafe({
                                                                            portal: p,
                                                                            portalId: p._id,
                                                                            route: `/portal/${p._id}`,
                                                                            user: currentUser,
                                                                            navigate,
                                                                        })
                                                                    }
                                                                >
                                                                    <div className="portal-item-left">
                                                                        <div className="p-avatar">
                                                                            <img
                                                                                src={getAvatarUrl(p.avatar, DEFAULT_PORTAL_AVATAR)}
                                                                                alt=""
                                                                                loading="eager"
                                                                                decoding="async"
                                                                                width="38"
                                                                                height="38"
                                                                                onError={(e) => handleAvatarImageError(e, p.avatar, DEFAULT_PORTAL_AVATAR)}
                                                                            />
                                                                        </div>
                                                                        <div className="portal-item-info">
                                                                            <FadeTruncateText className="p-name">{p.name}</FadeTruncateText>
                                                                            <PortalBadges portal={p} size={15} />
                                                                        </div>
                                                                    </div>
                                                                    {(isFounder || isJoinedMember) && (
                                                                        <div className="portal-item-actions">
                                                                            {isFounder ? (
                                                                                <span className="portal-founder-crown" title="Kurucusu Olduğunuz Portal" aria-label="Kurucusu Olduğunuz Portal">
                                                                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                                                                        <path d="M3.2 17.6L4.6 8.6L9.1 12.2L12 5.4L14.9 12.2L19.4 8.6L20.8 17.6H3.2Z" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
                                                                                        <path d="M4.2 20H19.8" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                                                                                        <circle cx="12" cy="4.2" r="1.2" fill="currentColor" />
                                                                                        <circle cx="4.4" cy="7.4" r="1" fill="currentColor" />
                                                                                        <circle cx="19.6" cy="7.4" r="1" fill="currentColor" />
                                                                                    </svg>
                                                                                </span>
                                                                            ) : (
                                                                                <span className="portal-member-status-icon" title="Üyesiniz" aria-label="Üyesiniz">
                                                                                    <UserCheck size={16} strokeWidth={2.4} />
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            );
                                                        })
                                                    ) : (
                                                        <div className="empty-tab">
                                                            Ortak sunucu bulunamadı.
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        )}

                                        {activeTab === 'saved' && (
                                            <div className="tab-content fade-in">
                                                <h4 className="section-header">KAYDEDİLEN GÖNDERİLER</h4>
                                                {savedLoading ? (
                                                    <div className="profile-posts-loading">
                                                        <div className="spinner" />
                                                    </div>
                                                ) : savedPosts.length === 0 ? (
                                                    <div className="empty-tab">
                                                        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" style={{ marginBottom: '12px', opacity: 0.3 }}>
                                                            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                                                        </svg>
                                                        <p>Henüz bir gönderi kaydetmedin.</p>
                                                    </div>
                                                ) : (
                                                    <div className="profile-posts-feed">
                                                        {savedPosts.map((post, index) => (
                                                            <Fragment key={post._id}>
                                                                <PostCard
                                                                    key={post._id}
                                                                    post={post}
                                                                    onUnsave={() => handleUnsave(post._id)}
                                                                />
                                                                {index < savedPosts.length - 1 && <div className="post-separator" />}
                                                            </Fragment>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {activeTab === 'archived' && isOwnProfile && (
                                            <div className="tab-content fade-in">
                                                {selectedArchivedPortalId ? (
                                                    <>
                                                        <div className="archived-detail-header">
                                                            <button 
                                                                className="archived-back-btn"
                                                                onClick={() => setSelectedArchivedPortalId(null)}
                                                                title="Geri"
                                                            >
                                                                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                    <line x1="19" y1="12" x2="5" y2="12"></line>
                                                                    <polyline points="12 19 5 12 12 5"></polyline>
                                                                </svg>
                                                            </button>
                                                            <h4 className="section-header" style={{ margin: 0 }}>
                                                                {selectedArchivedPortalId === 'personal' 
                                                                    ? 'KİŞİSEL GÖNDERİLER' 
                                                                    : (groupedArchivedPosts[selectedArchivedPortalId]?.portal?.name?.toUpperCase() || 'PORTAL GÖNDERİLERİ')}
                                                            </h4>
                                                        </div>
                                                        <div className="profile-posts-feed">
                                                            {groupedArchivedPosts[selectedArchivedPortalId]?.posts.map((post, index) => (
                                                                <Fragment key={post._id}>
                                                                    <PostCard
                                                                        key={post._id}
                                                                        post={post}
                                                                        onArchive={handleArchiveFromProfile}
                                                                    />
                                                                    {index < groupedArchivedPosts[selectedArchivedPortalId].posts.length - 1 && <div className="post-separator" />}
                                                                </Fragment>
                                                            ))}
                                                        </div>
                                                    </>
                                                ) : (
                                                    <>
                                                        <h4 className="section-header">ARŞİVLENEN GÖNDERİLER</h4>
                                                        {archivedLoading ? (
                                                            <div className="profile-posts-loading">
                                                                <div className="spinner" />
                                                            </div>
                                                        ) : archivedPosts.length === 0 ? (
                                                            <div className="empty-tab">
                                                                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" style={{ marginBottom: '12px', opacity: 0.3 }}>
                                                                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                                                                    <line x1="9" y1="9" x2="15" y2="9" />
                                                                    <line x1="9" y1="13" x2="15" y2="13" />
                                                                    <line x1="9" y1="17" x2="15" y2="17" />
                                                                </svg>
                                                                <p>Arşivlenmiş gönderiniz bulunmuyor.</p>
                                                            </div>
                                                        ) : (
                                                            <div className="archived-portals-grid">
                                                                {Object.keys(groupedArchivedPosts).map((key) => {
                                                                    const group = groupedArchivedPosts[key];
                                                                    const isPersonal = key === 'personal';
                                                                    return (
                                                                        <div 
                                                                            key={key} 
                                                                            className="archived-portal-card"
                                                                            onClick={() => setSelectedArchivedPortalId(key)}
                                                                        >
                                                                            <div className="archived-portal-avatar">
                                                                                {isPersonal ? (
                                                                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                                                                        <circle cx="12" cy="7" r="4" />
                                                                                    </svg>
                                                                                ) : (
                                                                                    <img
                                                                                        src={getAvatarUrl(group.portal?.avatar, DEFAULT_PORTAL_AVATAR)}
                                                                                        alt=""
                                                                                        onError={(e) => handleAvatarImageError(e, group.portal?.avatar, DEFAULT_PORTAL_AVATAR)}
                                                                                    />
                                                                                )}
                                                                            </div>
                                                                            <div className="archived-portal-info">
                                                                                <span className="archived-portal-name">
                                                                                    {isPersonal ? 'Kişisel Gönderiler' : group.portal?.name}
                                                                                </span>
                                                                                <span className="archived-portal-count">
                                                                                    {group.posts.length} gönderi
                                                                                </span>
                                                                            </div>
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </>
                            )}
                        </section>
                    </div>
                </div>
            </main>

            {/* Modern Edit Profile Modal - Outside <main> to prevent stacking context & backdrop-filter clipping */}
            {editing && (
                <div className="profile-edit-modal-overlay" onClick={handleCloseProfileModal}>
                    <div className="profile-edit-modal-dialog" onClick={(e) => e.stopPropagation()}>
                        <div className="profile-edit-modal-header">
                            <div className="profile-edit-header-title-block">
                                <span className="profile-edit-tag">[ HESAP &amp; PROFİL ]</span>
                                <h2 className="profile-edit-title">Profili Düzenle</h2>
                            </div>
                            <button
                                type="button"
                                className="profile-edit-close-btn"
                                onClick={handleCloseProfileModal}
                                aria-label="Kapat"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <form onSubmit={handleSubmit} className="profile-edit-form">
                            <div className="profile-edit-modal-body">
                                {/* Avatar & Banner Quick Controls */}
                                <div className="profile-edit-media-row">
                                    <div className="profile-edit-media-card">
                                        <div className="profile-edit-media-preview avatar">
                                            <img
                                                src={getImageUrl(profileUser?.profile?.avatar, 'small') || DEFAULT_USER_AVATAR}
                                                alt="Avatar"
                                                onError={(e) => {
                                                    if (!e.currentTarget.src.endsWith(DEFAULT_USER_AVATAR)) {
                                                        e.currentTarget.src = DEFAULT_USER_AVATAR;
                                                    }
                                                }}
                                            />
                                        </div>
                                        <div className="profile-edit-media-info">
                                            <span className="profile-edit-media-label">Profil Fotoğrafı</span>
                                            <div className="profile-edit-media-actions">
                                                <button
                                                    type="button"
                                                    className="profile-edit-media-btn"
                                                    onClick={() => avatarInputRef.current?.click()}
                                                    disabled={loading}
                                                >
                                                    Değiştir
                                                </button>
                                                {!isDefaultUserAvatar(profileUser?.profile?.avatar) && (
                                                    <button
                                                        type="button"
                                                        className="profile-edit-media-btn danger"
                                                        onClick={handleRemoveAvatar}
                                                        disabled={loading}
                                                    >
                                                        Kaldır
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="profile-edit-media-card">
                                        <div className="profile-edit-media-preview banner">
                                            {profileUser?.profile?.coverImage ? (
                                                <img
                                                    src={getImageUrl(profileUser.profile.coverImage)}
                                                    alt="Kapak"
                                                />
                                            ) : (
                                                <div
                                                    className="profile-edit-banner-empty"
                                                    style={{ backgroundColor: profileUser?.profile?.bannerColor || '#1e1f22' }}
                                                />
                                            )}
                                        </div>
                                        <div className="profile-edit-media-info">
                                            <span className="profile-edit-media-label">Kapak Fotoğrafı</span>
                                            <div className="profile-edit-media-actions">
                                                <button
                                                    type="button"
                                                    className="profile-edit-media-btn"
                                                    onClick={() => coverInputRef.current?.click()}
                                                    disabled={loading}
                                                >
                                                    Değiştir
                                                </button>
                                                {profileUser?.profile?.coverImage && (
                                                    <button
                                                        type="button"
                                                        className="profile-edit-media-btn danger"
                                                        onClick={handleRemoveCover}
                                                        disabled={loading}
                                                    >
                                                        Kaldır
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Username Field */}
                                <div className="profile-edit-field-group relative-anchor">
                                    <div className="profile-edit-field-header">
                                        <label htmlFor="input-username" className="profile-edit-field-label">
                                            <AtSign size={14} className="profile-edit-field-icon" />
                                            <span>Kullanıcı Adı</span>
                                        </label>
                                        <button
                                            type="button"
                                            className={`profile-edit-info-btn ${showUsernameGuide ? 'active' : ''}`}
                                            onClick={() => setShowUsernameGuide(prev => !prev)}
                                            title="Kullanıcı adı ayarlama kılavuzu"
                                        >
                                            <Info size={13} />
                                            <span>Kılavuz</span>
                                        </button>
                                    </div>

                                    {/* Floating Username Guide Popover (above window content) */}
                                    {showUsernameGuide && (
                                        <div className="profile-username-guide-popover">
                                            <div className="guide-popover-header">
                                                <div className="guide-popover-title">
                                                    <Info size={14} />
                                                    <span>KULLANICI ADI AYARLAMA KILAVUZU</span>
                                                </div>
                                                <button
                                                    type="button"
                                                    className="guide-popover-close"
                                                    onClick={() => setShowUsernameGuide(false)}
                                                    title="Kapat"
                                                >
                                                    <X size={13} />
                                                </button>
                                            </div>
                                            <ul className="guide-popover-list">
                                                <li><strong>3 - {(currentUser?.isAdmin || currentUser?.isVerified || (currentUser?.verificationBadge && currentUser.verificationBadge !== 'none')) ? 35 : 30} karakter</strong> aralığında olmalıdır.</li>
                                                <li>Yalnızca <strong>küçük harf (a-z)</strong>, <strong>rakam (0-9)</strong> ve <strong>alt çizgi (_)</strong> içerebilir.</li>
                                                <li>Boşluk ve özel karakterler (@, #, !, ?, ., vb.) kullanılamaz.</li>
                                                <li>Platform genelinde <strong>benzersiz</strong> olmalıdır.</li>
                                                <li>Küfür, hakaret ve müstehcen ifadeler kesinlikle yasaktır.</li>
                                            </ul>
                                        </div>
                                    )}

                                    <div className="profile-edit-input-wrapper with-prefix">
                                        <span className="profile-edit-input-prefix">@</span>
                                        <input
                                            id="input-username"
                                            type="text"
                                            name="username"
                                            value={formData.username}
                                            onChange={(e) => {
                                                const val = e.target.value.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
                                                setFormData(prev => ({ ...prev, username: val }));
                                            }}
                                            maxLength={(currentUser?.isAdmin || currentUser?.isVerified || (currentUser?.verificationBadge && currentUser.verificationBadge !== 'none')) ? 35 : 30}
                                            placeholder="kullanici_adi"
                                            className="profile-edit-input prefix-padding"
                                            autoComplete="off"
                                        />
                                    </div>
                                </div>

                                {/* Display Name */}
                                <div className="profile-edit-field-group">
                                    <div className="profile-edit-field-header">
                                        <label htmlFor="input-displayName" className="profile-edit-field-label">
                                            <User size={14} className="profile-edit-field-icon" />
                                            <span>Görünen İsim</span>
                                        </label>
                                        <span className="profile-edit-counter">
                                            {(formData.displayName || '').length}/50
                                        </span>
                                    </div>
                                    <div className="profile-edit-input-wrapper">
                                        <input
                                            id="input-displayName"
                                            type="text"
                                            name="displayName"
                                            value={formData.displayName}
                                            onChange={handleChange}
                                            maxLength={50}
                                            placeholder="Görünen adınızı yazın..."
                                            className="profile-edit-input"
                                            autoComplete="off"
                                        />
                                    </div>
                                </div>

                                {/* Bio */}
                                <div className="profile-edit-field-group">
                                    <div className="profile-edit-field-header">
                                        <label htmlFor="input-bio" className="profile-edit-field-label">
                                            <FileText size={14} className="profile-edit-field-icon" />
                                            <span>Biyografi</span>
                                        </label>
                                        <span className="profile-edit-counter">
                                            {(formData.bio || '').length}/200
                                        </span>
                                    </div>
                                    <div className="profile-edit-input-wrapper">
                                        <textarea
                                            id="input-bio"
                                            name="bio"
                                            value={formData.bio}
                                            onChange={handleChange}
                                            maxLength={200}
                                            placeholder="Kendinizden, ilgi alanlarınızdan bahsedin..."
                                            className="profile-edit-textarea"
                                            rows={2}
                                        />
                                    </div>
                                </div>

                                {/* Konum & Web Sitesi */}
                                <div className="profile-edit-two-col">
                                    <div className="profile-edit-field-group" ref={locationPickerRef}>
                                        <div className="profile-edit-field-header">
                                            <label htmlFor="input-location-search" className="profile-edit-field-label">
                                                <MapPin size={14} className="profile-edit-field-icon" />
                                                <span>Konum</span>
                                            </label>
                                            {formData.location && (
                                                <button
                                                    type="button"
                                                    className="profile-location-clear-link"
                                                    onClick={() => {
                                                        setFormData((prev) => ({ ...prev, location: '' }));
                                                        setLocationSearch('');
                                                        setLocationDropdownOpen(false);
                                                    }}
                                                >
                                                    Kaldır
                                                </button>
                                            )}
                                        </div>
                                        <div className="profile-location-picker">
                                            <div className="profile-edit-input-wrapper profile-location-input-wrap">
                                                <input
                                                    id="input-location-search"
                                                    type="text"
                                                    value={locationDropdownOpen ? locationSearch : (formData.location || '')}
                                                    onFocus={() => {
                                                        setLocationSearch(formData.location || '');
                                                        setLocationDropdownOpen(true);
                                                    }}
                                                    onChange={(e) => {
                                                        setLocationSearch(e.target.value);
                                                        if (!locationDropdownOpen) setLocationDropdownOpen(true);
                                                    }}
                                                    placeholder="Listeden konum ara ve seç..."
                                                    className="profile-edit-input profile-location-input"
                                                    autoComplete="off"
                                                />
                                                {(locationDropdownOpen ? locationSearch : formData.location) ? (
                                                    <button
                                                        type="button"
                                                        className="profile-location-icon-btn"
                                                        onClick={() => {
                                                            setFormData((prev) => ({ ...prev, location: '' }));
                                                            setLocationSearch('');
                                                            setLocationDropdownOpen(false);
                                                        }}
                                                        title="Konumu kaldır"
                                                        aria-label="Konumu kaldır"
                                                    >
                                                        <X size={14} />
                                                    </button>
                                                ) : (
                                                    <ChevronDown size={15} className={`profile-location-chevron ${locationDropdownOpen ? 'open' : ''}`} />
                                                )}
                                            </div>
                                            {locationDropdownOpen && (
                                                <div className="profile-location-dropdown" role="listbox">
                                                    {filteredLocationOptions.length > 0 ? (
                                                        filteredLocationOptions.map((loc) => {
                                                            const isSelected = formData.location === loc;
                                                            return (
                                                                <button
                                                                    key={loc}
                                                                    type="button"
                                                                    role="option"
                                                                    aria-selected={isSelected}
                                                                    className={`profile-location-option ${isSelected ? 'selected' : ''}`}
                                                                    onMouseDown={(e) => e.preventDefault()}
                                                                    onClick={() => {
                                                                        setFormData((prev) => ({ ...prev, location: loc }));
                                                                        setLocationSearch(loc);
                                                                        setLocationDropdownOpen(false);
                                                                    }}
                                                                >
                                                                    <MapPin size={13} className="profile-location-option-icon" />
                                                                    <span>{loc}</span>
                                                                    {isSelected && <Check size={14} className="profile-location-option-check" />}
                                                                </button>
                                                            );
                                                        })
                                                    ) : (
                                                        <div className="profile-location-empty">
                                                            Eşleşen konum bulunamadı
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    <div className="profile-edit-field-group">
                                        <div className="profile-edit-field-header">
                                            <label htmlFor="input-website" className="profile-edit-field-label">
                                                <Link2 size={14} className="profile-edit-field-icon" />
                                                <span>Web Sitesi</span>
                                            </label>
                                        </div>
                                        <div className="profile-edit-input-wrapper">
                                            <input
                                                id="input-website"
                                                type="text"
                                                name="website"
                                                value={formData.website || ''}
                                                onChange={handleChange}
                                                maxLength={120}
                                                placeholder="https://oxypace.com.tr"
                                                className="profile-edit-input"
                                                autoComplete="off"
                                            />
                                        </div>
                                    </div>
                                </div>

                                {/* Compact Portal Visibility Dropdown */}
                                <div className="profile-edit-field-group">
                                    <div className="profile-edit-field-header">
                                        <label className="profile-edit-field-label">
                                            <Shield size={14} className="profile-edit-field-icon" />
                                            <span>Portal Görünürlüğü</span>
                                        </label>
                                    </div>

                                    <div className="profile-visibility-dropdown-container">
                                        <button
                                            type="button"
                                            className={`profile-visibility-trigger ${visibilityDropdownOpen ? 'open' : ''}`}
                                            onClick={() => setVisibilityDropdownOpen(prev => !prev)}
                                        >
                                            <div className="vis-trigger-left">
                                                <div className="vis-trigger-icon">
                                                    {formData.portalVisibility === 'public' && <Globe size={15} />}
                                                    {formData.portalVisibility === 'friends' && <Users size={15} />}
                                                    {formData.portalVisibility === 'private' && <Lock size={15} />}
                                                </div>
                                                <div className="vis-trigger-text">
                                                    <span className="vis-trigger-title">
                                                        {formData.portalVisibility === 'public' && 'Herkese Açık'}
                                                        {formData.portalVisibility === 'friends' && 'Sadece Arkadaşlar'}
                                                        {formData.portalVisibility === 'private' && 'Gizli Portal'}
                                                    </span>
                                                    <span className="vis-trigger-sub">
                                                        {formData.portalVisibility === 'public' && 'Profil tüm kullanıcılara açıktır'}
                                                        {formData.portalVisibility === 'friends' && 'Yalnızca arkadaşlar görebilir'}
                                                        {formData.portalVisibility === 'private' && 'Yalnızca onaylı kişiler görebilir'}
                                                    </span>
                                                </div>
                                            </div>
                                            <ChevronDown size={16} className={`vis-trigger-chevron ${visibilityDropdownOpen ? 'rotated' : ''}`} />
                                        </button>

                                        {visibilityDropdownOpen && (
                                            <div className="profile-visibility-dropdown-menu">
                                                <div
                                                    className={`vis-menu-item ${formData.portalVisibility === 'public' ? 'active' : ''}`}
                                                    onClick={() => {
                                                        setFormData(prev => ({ ...prev, portalVisibility: 'public' }));
                                                        setVisibilityDropdownOpen(false);
                                                    }}
                                                >
                                                    <div className="vis-menu-left">
                                                        <Globe size={16} className="vis-menu-icon" />
                                                        <div className="vis-menu-text">
                                                            <div className="vis-menu-title">Herkese Açık</div>
                                                            <div className="vis-menu-desc">Profiliniz ve paylaşımlarınız tüm kullanıcılara açıktır.</div>
                                                        </div>
                                                    </div>
                                                    {formData.portalVisibility === 'public' && <Check size={14} strokeWidth={2.5} />}
                                                </div>

                                                <div
                                                    className={`vis-menu-item ${formData.portalVisibility === 'friends' ? 'active' : ''}`}
                                                    onClick={() => {
                                                        setFormData(prev => ({ ...prev, portalVisibility: 'friends' }));
                                                        setVisibilityDropdownOpen(false);
                                                    }}
                                                >
                                                    <div className="vis-menu-left">
                                                        <Users size={16} className="vis-menu-icon" />
                                                        <div className="vis-menu-text">
                                                            <div className="vis-menu-title">Sadece Arkadaşlar</div>
                                                            <div className="vis-menu-desc">Yalnızca arkadaş listenizdekiler profilinizi tam görebilir.</div>
                                                        </div>
                                                    </div>
                                                    {formData.portalVisibility === 'friends' && <Check size={14} strokeWidth={2.5} />}
                                                </div>

                                                <div
                                                    className={`vis-menu-item ${formData.portalVisibility === 'private' ? 'active' : ''}`}
                                                    onClick={() => {
                                                        setFormData(prev => ({ ...prev, portalVisibility: 'private' }));
                                                        setVisibilityDropdownOpen(false);
                                                    }}
                                                >
                                                    <div className="vis-menu-left">
                                                        <Lock size={16} className="vis-menu-icon" />
                                                        <div className="vis-menu-text">
                                                            <div className="vis-menu-title">Gizli Portal</div>
                                                            <div className="vis-menu-desc">Profil kilitlidir, yalnızca onaylanan kişiler görebilir.</div>
                                                        </div>
                                                    </div>
                                                    {formData.portalVisibility === 'private' && <Check size={14} strokeWidth={2.5} />}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Alerts */}
                                {error && (
                                    <div className="profile-edit-alert error">
                                        <AlertCircle size={16} className="profile-edit-alert-icon" />
                                        <span>{error}</span>
                                    </div>
                                )}
                                {success && (
                                    <div className="profile-edit-alert success">
                                        <CheckCircle2 size={16} className="profile-edit-alert-icon" />
                                        <span>{success}</span>
                                    </div>
                                )}
                            </div>

                            <div className="profile-edit-modal-footer">
                                <button
                                    type="submit"
                                    className="profile-edit-btn-save"
                                    disabled={loading}
                                >
                                    {loading ? (
                                        <span className="profile-edit-btn-loading">
                                            <span className="profile-edit-spinner" />
                                            Kaydediliyor...
                                        </span>
                                    ) : (
                                        'Değişiklikleri Kaydet'
                                    )}
                                </button>
                            </div>
                        </form>

                        {/* Unsaved Changes Confirmation Dialog */}
                        {showConfirmClose && (
                            <div className="profile-confirm-overlay" onClick={() => setShowConfirmClose(false)}>
                                <div className="profile-confirm-dialog" onClick={(e) => e.stopPropagation()}>
                                    <span className="profile-confirm-tag">[ UYARI ]</span>
                                    <h3 className="profile-confirm-title">Düzenlemeler Kaybolacak</h3>
                                    <p className="profile-confirm-desc">
                                        Yaptığınız değişiklikler henüz kaydedilmedi. Pencereyi kapatırsanız tüm düzenlemeleriniz kaybolacak. Kapatmak istediğinizden emin misiniz?
                                    </p>
                                    <div className="profile-confirm-actions">
                                        <button
                                            type="button"
                                            className="profile-confirm-btn-stay"
                                            onClick={() => setShowConfirmClose(false)}
                                        >
                                            Düzenlemeye Devam Et
                                        </button>
                                        <button
                                            type="button"
                                            className="profile-confirm-btn-discard"
                                            onClick={handleConfirmDiscardProfile}
                                        >
                                            Değişiklikleri Sil ve Kapat
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}


            {/* Profile Image View Modal */}
            <ProfileImageModal
                isOpen={showImageModal}
                onClose={() => setShowImageModal(false)}
                imageSrc={
                    profileUser?.profile?.avatar ? getImageUrl(profileUser.profile.avatar) : DEFAULT_USER_AVATAR
                }
                isOwnProfile={isOwnProfile}
                onEdit={() => avatarInputRef.current?.click()}
                onRemove={handleRemoveAvatar}
                canRemove={!isDefaultUserAvatar(profileUser?.profile?.avatar)}
                username={profileUser?.username}
            />

            {/* Image Cropper Modal */}
            {cropperImage && (
                <ImageCropper
                    image={cropperImage}
                    file={selectedFile}
                    portalId={currentUser?._id}
                    mode={cropperMode}
                    onComplete={handleCropComplete}
                    onCancel={handleCropCancel}
                    title={cropperMode === 'avatar' ? 'Profil Fotoğrafı' : 'Kapak Resmi'}
                />
            )}

            {showReportModal && profileUser && (
                <ReportModal
                    targetType="user"
                    targetId={profileUser._id}
                    targetName={profileUser.profile?.displayName || profileUser.username}
                    onClose={() => setShowReportModal(false)}
                />
            )}

            {selectedPortalForInfo && (
                <PortalInfoModal
                    portal={selectedPortalForInfo}
                    onClose={() => setSelectedPortalForInfo(null)}
                    isMobile={window.innerWidth <= 768}
                    onLeave={(leftPortalId) => {
                        if (isOwnProfile) {
                            setProfileUser((prev) => ({
                                ...prev,
                                portals: (prev?.portals || []).filter(
                                    (item) => (item._id || item) !== leftPortalId
                                ),
                            }));
                        }
                    }}
                />
            )}

            {/* About This Account Modal (Bu Hesap Hakkında) */}
            {showAboutModal && profileUser && (
                <div
                    className="profile-page-confirm-overlay"
                    onClick={() => setShowAboutModal(false)}
                >
                    <div
                        className="profile-confirm-dialog profile-about-dialog"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="profile-about-header">
                            <span className="profile-about-eyebrow">BU HESAP HAKKINDA</span>
                            <button
                                type="button"
                                className="profile-about-close-btn"
                                onClick={() => setShowAboutModal(false)}
                                aria-label="Kapat"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div className="profile-about-identity">
                            <div className="profile-about-avatar">
                                <UserAvatar
                                    src={profileUser?.profile?.avatar}
                                    alt={profileUser.username}
                                    style={{ width: '100%', height: '100%' }}
                                    isDeleted={profileUser?.isDeleted}
                                    sizeType="small"
                                />
                            </div>
                            <div className="profile-about-identity-text">
                                <div className="profile-about-name-row">
                                    <strong>{profileUser.profile?.displayName || profileUser.username}</strong>
                                    <UserBadges user={profileUser} size={16} />
                                </div>
                                <span>@{profileUser.username}</span>
                            </div>
                        </div>

                        <div className="profile-about-list">
                            <div className="profile-about-row">
                                <span className="profile-about-label"><Calendar size={14} /> Katılma Tarihi</span>
                                <span className="profile-about-val">
                                    {new Date(profileUser.createdAt || Date.now()).toLocaleDateString('tr-TR', {
                                        year: 'numeric',
                                        month: 'long',
                                        day: 'numeric',
                                    })}
                                </span>
                            </div>
                            <div className="profile-about-row">
                                <span className="profile-about-label"><Shield size={14} /> Hesap Türü</span>
                                <span className="profile-about-val">
                                    {profileUser.isBot
                                        ? 'Otomatik Bot Hesabı'
                                        : profileUser.isAdmin
                                            ? 'Oxypace Yönetici'
                                            : (profileUser.verificationBadge && profileUser.verificationBadge !== 'none')
                                                ? 'Onaylı Hesap'
                                                : 'Standart Hesap'}
                                </span>
                            </div>
                            {profileUser?.profile?.location && (
                                <div className="profile-about-row">
                                    <span className="profile-about-label"><MapPin size={14} /> Konum</span>
                                    <span className="profile-about-val">{profileUser.profile.location}</span>
                                </div>
                            )}
                            {profileUser?.profile?.website && (
                                <div className="profile-about-row">
                                    <span className="profile-about-label"><Link2 size={14} /> Web Sitesi</span>
                                    <a
                                        href={/^https?:\/\//i.test(profileUser.profile.website) ? profileUser.profile.website : `https://${profileUser.profile.website}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="profile-about-val profile-about-link"
                                    >
                                        <span>{formatWebsiteLabel(profileUser.profile.website)}</span>
                                        <ExternalLink size={12} />
                                    </a>
                                </div>
                            )}
                            <div className="profile-about-stats-grid">
                                <div className="profile-about-stat-cell">
                                    <strong>{(!profileUser.contentLocked || isOwnProfile) ? (profileUser.postCount ?? userPosts.length ?? 0).toLocaleString('tr-TR') : 'Gizli'}</strong>
                                    <span>Gönderi</span>
                                </div>
                                <div className="profile-about-stat-cell">
                                    <strong>{(profileUser.friendCount ?? profileUser.friends?.length ?? 0).toLocaleString('tr-TR')}</strong>
                                    <span>Arkadaş</span>
                                </div>
                                <div className="profile-about-stat-cell">
                                    <strong>{(!profileUser.portalsHidden && (!profileUser.contentLocked || isOwnProfile)) ? (profileUser.portals?.length ?? 0).toLocaleString('tr-TR') : 'Gizli'}</strong>
                                    <span>Portal</span>
                                </div>
                            </div>
                        </div>

                        <div className="profile-confirm-actions" style={{ marginTop: '14px' }}>
                            <button
                                type="button"
                                className="profile-confirm-btn-stay"
                                style={{ width: '100%' }}
                                onClick={() => setShowAboutModal(false)}
                            >
                                Kapat
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Friend Removal Confirmation Modal */}
            {confirmRemoveFriend && (
                <div
                    className="profile-page-confirm-overlay"
                    onClick={() => !actionLoading && setConfirmRemoveFriend(null)}
                >
                    <div
                        className="profile-confirm-dialog"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <span className="profile-confirm-tag">[ ARKADAŞI ÇIKAR ]</span>
                        <h3 className="profile-confirm-title">
                            {confirmRemoveFriend.profile?.displayName || confirmRemoveFriend.username}
                        </h3>
                        <p className="profile-confirm-desc">
                            Bu kullanıcıyı arkadaş listenizden çıkarmak istediğinizden emin misiniz?
                        </p>
                        <div className="profile-confirm-actions">
                            <button
                                type="button"
                                className="profile-confirm-btn-stay"
                                disabled={actionLoading}
                                onClick={() => setConfirmRemoveFriend(null)}
                            >
                                Vazgeç
                            </button>
                            <button
                                type="button"
                                className="profile-confirm-btn-discard"
                                disabled={actionLoading}
                                onClick={handleExecuteRemoveFriend}
                            >
                                {actionLoading ? 'Çıkarılıyor...' : 'Arkadaşı Çıkar'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Portal Leave Confirmation Modal */}
            {confirmLeavePortal && (
                <div
                    className="profile-page-confirm-overlay"
                    onClick={() => !actionLoading && setConfirmLeavePortal(null)}
                >
                    <div
                        className="profile-confirm-dialog"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <span className="profile-confirm-tag">[ PORTALDAN AYRIL ]</span>
                        <h3 className="profile-confirm-title">
                            {confirmLeavePortal.name}
                        </h3>
                        <p className="profile-confirm-desc">
                            Bu portaldan ayrılmak istediğinizden emin misiniz? Portal üyelik listenizden kaldırılacaktır.
                        </p>
                        <div className="profile-confirm-actions">
                            <button
                                type="button"
                                className="profile-confirm-btn-stay"
                                disabled={actionLoading}
                                onClick={() => setConfirmLeavePortal(null)}
                            >
                                Vazgeç
                            </button>
                            <button
                                type="button"
                                className="profile-confirm-btn-discard"
                                disabled={actionLoading}
                                onClick={handleExecuteLeavePortal}
                            >
                                {actionLoading ? 'Ayrılınıyor...' : 'Portaldan Ayrıl'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {showComposeCamera && createPortal(
                <CameraCaptureModal
                    isOpen={showComposeCamera}
                    onClose={() => setShowComposeCamera(false)}
                    onCapture={handleComposeCameraCapture}
                />,
                document.body
            )}
            {showComposeAudio && createPortal(
                <AudioRecorderPopover
                    isOpen={showComposeAudio}
                    onClose={() => setShowComposeAudio(false)}
                    onAttach={handleComposeAudioAttach}
                />,
                document.body
            )}
            {showComposeFilePicker && createPortal(
                <FileFolderPickerModal
                    isOpen={showComposeFilePicker}
                    onClose={() => setShowComposeFilePicker(false)}
                    onFilesSelected={handleComposePickerFiles}
                    onFolderPackaged={handleComposeFolderPackaged}
                />,
                document.body
            )}
        </div>
    );
};

export default Profile;
