import React, { useState, useEffect, useRef } from 'react';
import { ConnectionState } from '../utils/voiceConnectionState';
import axios from 'axios';
import { useVoice } from '../context/VoiceContext';
import { useSocket } from '../context/SocketContext';
import { useAuth } from '../context/AuthContext';
import VoiceChatSidebar from './VoiceChatSidebar';
import { getImageUrl } from '../utils/imageUtils';
import { Crown, Shield, X, Mic, MicOff, Video, VideoOff, PhoneOff, Settings, Users, MessageCircle, Check, Hand, Volume2, RefreshCw, ChevronUp, ChevronDown, VolumeX, MonitorUp, Link, Clipboard, UserPlus, Radio, Globe, PictureInPicture, Film, Headphones, Ban } from 'lucide-react';
import { useRoomInviteStates } from '../hooks/useRoomInviteStates';
import { makeVoiceStageKey, setVoiceStageVisible } from '../utils/voiceStageVisibility';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Clipboard as CapClipboard } from '@capacitor/clipboard';
import WatchPartyPlayer from './WatchPartyPlayer';
import { HlsTesterModal } from './HlsTesterModal';
import { HlsStreamResolverModalVol2 } from './HlsStreamResolverModalVol2';
import './VoiceChannel.css';

const CallManager = registerPlugin('CallManager');

const VideoRenderer = ({ track, isLocal, className }) => {
    const videoEl = React.useRef(null);
    const rawTrack = track?.track || track?.mediaStreamTrack || (track instanceof MediaStreamTrack ? track : (track instanceof MediaStream ? track.getVideoTracks()[0] : null));
    const trackId = rawTrack?.id || track?.id;

    React.useEffect(() => {
        const el = videoEl.current;
        if (!el || !rawTrack || rawTrack.readyState === 'ended') return;

        const resumePlay = () => {
            if (el && el.srcObject && el.paused) {
                el.play().catch(() => {});
            }
        };

        el.muted = true;
        el.playsInline = true;
        el.autoplay = true;

        const currentTrack = el.srcObject?.getVideoTracks?.()[0];
        if (currentTrack && currentTrack.id === rawTrack.id && el.srcObject?.active) {
            resumePlay();
        } else if (typeof track.attach === 'function') {
            track.attach(el);
        } else if (track instanceof MediaStream) {
            if (el.srcObject !== track) {
                el.srcObject = track;
            }
            resumePlay();
        } else if (rawTrack) {
            el.srcObject = new MediaStream([rawTrack]);
            resumePlay();
        }

        el.addEventListener('loadedmetadata', resumePlay);
        el.addEventListener('canplay', resumePlay);
        rawTrack.addEventListener?.('unmute', resumePlay);

        return () => {
            el.removeEventListener('loadedmetadata', resumePlay);
            el.removeEventListener('canplay', resumePlay);
            rawTrack?.removeEventListener?.('unmute', resumePlay);
            if (typeof track?.detach === 'function') {
                track.detach(el);
            } else if (el) {
                el.srcObject = null;
            }
        };
    }, [trackId, rawTrack?.readyState]);

    return (
        <video 
            ref={videoEl} 
            className={className} 
            autoPlay 
            muted={true} 
            playsInline 
        />
    );
};

const ScreenShareVolumeControl = React.memo(({ identity, volume, onVolumeChange }) => {
    const [isOpen, setIsOpen] = useState(false);
    const prevVolRef = useRef(1.0);
    const closeTimerRef = useRef(null);

    const scheduleAutoClose = (delay = 3000) => {
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => {
            setIsOpen(false);
        }, delay);
    };

    useEffect(() => {
        return () => {
            if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        };
    }, []);

    const currentVol = typeof volume === 'number' ? volume : 1.0;
    const isMuted = currentVol <= 0;

    const handleBtnClick = (e) => {
        e.stopPropagation();
        if (!isOpen) {
            setIsOpen(true);
            scheduleAutoClose(3000);
        } else {
            if (isMuted) {
                const restore = prevVolRef.current > 0 ? prevVolRef.current : 1.0;
                onVolumeChange(identity, restore);
            } else {
                prevVolRef.current = currentVol;
                onVolumeChange(identity, 0);
            }
            scheduleAutoClose(3000);
        }
    };

    const handleSliderChange = (e) => {
        e.stopPropagation();
        const val = parseFloat(e.target.value);
        if (val > 0) prevVolRef.current = val;
        onVolumeChange(identity, val);
        scheduleAutoClose(3000);
    };

    const stopProp = (e) => {
        e.stopPropagation();
        if (isOpen) scheduleAutoClose(3000);
    };

    return (
        <div
            className={`vc-screen-vol-control ${isOpen ? 'open' : ''}`}
            onClick={stopProp}
            onMouseDown={stopProp}
            onTouchStart={stopProp}
            onTouchMove={stopProp}
            onMouseEnter={() => { if (isOpen) scheduleAutoClose(3500); }}
            onMouseLeave={() => { if (isOpen) scheduleAutoClose(1200); }}
        >
            <button
                type="button"
                className={`vc-screen-vol-btn ${isMuted ? 'muted' : ''}`}
                onClick={handleBtnClick}
                title={isOpen ? (isMuted ? 'Ekran Sesini Aç' : 'Ekran Sesini Kapat') : 'Ekran Paylaşımı Sesi'}
                aria-label="Ekran Paylaşımı Sesi"
            >
                {isMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </button>
            {isOpen && (
                <div className="vc-screen-vol-slider-wrap">
                    <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.02"
                        value={currentVol}
                        onChange={handleSliderChange}
                        className="vc-screen-vol-slider"
                    />
                    <span className="vc-screen-vol-pct">{Math.round(currentVol * 100)}%</span>
                </div>
            )}
        </div>
    );
});

const detectMobileLayout = () => {
    if (typeof window === 'undefined') return false;
    const isCoarse = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window;
    return isCoarse ? Math.min(window.innerWidth, window.innerHeight) <= 768 : window.innerWidth <= 768;
};

const ConferenceChannel = ({ portalId, channelId, channelName, onBack, isMember = true, portalPrivacy = 'public', isRequested = false, onJoinPortal }) => {
    const [isJoiningPortal, setIsJoiningPortal] = useState(false);
    const {
        activeRoom,
        connectionState,
        participants,
        errorMsg,
        localState,
        chatMessages,
        connectToChannel,
        disconnectFromChannel,
        toggleMicrophone,
        toggleCamera,
        toggleScreenShare,
        grantSpeak,
        revokeSpeak,
        sendChatMessage,
        availableDevices,
        toggleFacingMode,
        setAudioOutput,
        setAudioInput,
        setVideoInput,
        toggleDeafen,
        selectedAudioInput,
        selectedAudioOutput,
        selectedVideoInput,
        nativeAudioRoute,
        watchParty,
        startWatchParty,
        stopWatchParty,
        userVolume,
        setUserVolume,
        screenVolumes,
        setScreenVolume
    } = useVoice();

    const isActiveRoom = activeRoom?.channelId === channelId;
    const isConnected = isActiveRoom && connectionState === ConnectionState.Connected;
    const isConnecting = isActiveRoom && connectionState === ConnectionState.Connecting;
    const userRole = activeRoom?.userRole || 'member';
    const isAdmin = userRole === 'owner' || userRole === 'admin';

    const handleSendMessage = (text) => {
        if (text.startsWith('/watch ')) {
            const url = text.substring(7).trim();
            if (url === 'stop') {
                stopWatchParty();
            } else if (url) {
                startWatchParty(url);
            }
            return;
        }
        sendChatMessage(text);
    };

    const handleTriggerDocumentPiP = () => {
        window.dispatchEvent(new CustomEvent('triggerDocumentPiP'));
    };

    const [isMicMenuOpen, setIsMicMenuOpen] = useState(false);
    const [isCameraMenuOpen, setIsCameraMenuOpen] = useState(false);
    const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
    const [isVolumeOpen, setIsVolumeOpen] = useState(false);
    const [isChatOpen, setIsChatOpen] = useState(false);
    const [isListenersOpen, setIsListenersOpen] = useState(false);
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [focusedIdentity, setFocusedIdentity] = useState(null);
    const [lobbyCount, setLobbyCount] = useState(null);
    const [callDuration, setCallDuration] = useState(0);
    const [isWatchInputOpen, setIsWatchInputOpen] = useState(false);
    const [isHlsModalOpen, setIsHlsModalOpen] = useState(false);
    const [isHlsVol2ModalOpen, setIsHlsVol2ModalOpen] = useState(false);
    const [watchUrl, setWatchUrl] = useState('');
    const [isLiveWatchInputOpen, setIsLiveWatchInputOpen] = useState(false);
    const [liveWatchUrl, setLiveWatchUrl] = useState('');
    const [isMobile, setIsMobile] = useState(detectMobileLayout);
    const autoJoinedRef = useRef(false);
    const watchUrlInputRef = useRef(null);

    const handlePasteToInput = async (setter, inputRef) => {
        try {
            if (Capacitor.isNativePlatform()) {
                const res = await CapClipboard.read();
                if (res && typeof res.value === 'string' && res.value.trim()) {
                    setter(res.value.trim());
                    return;
                }
            }
        } catch (err) {
            console.warn("[ConferenceChannel] CapClipboard paste warning:", err);
        }
        try {
            if (Capacitor.isNativePlatform() && CallManager?.readClipboard) {
                const nativeRes = await CallManager.readClipboard();
                if (nativeRes && typeof nativeRes.value === 'string' && nativeRes.value.trim()) {
                    setter(nativeRes.value.trim());
                    return;
                }
            }
        } catch (err) {
            console.warn("[ConferenceChannel] Native CallManager clipboard fallback warning:", err);
        }
        try {
            if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
                const text = await navigator.clipboard.readText();
                if (text && typeof text === 'string' && text.trim()) {
                    setter(text.trim());
                    return;
                }
            }
        } catch (err) {
            console.warn("[ConferenceChannel] Web clipboard paste error:", err);
        }
        try {
            const el = inputRef?.current;
            if (el) {
                el.focus();
                document.execCommand('paste');
            }
        } catch (_) {}
    };

    // Call duration timer
    useEffect(() => {
        let interval = null;
        if (isConnected) {
            setCallDuration(0);
            interval = setInterval(() => {
                setCallDuration(prev => prev + 1);
            }, 1000);
        } else {
            setCallDuration(0);
        }
        return () => {
            if (interval) clearInterval(interval);
        };
    }, [isConnected]);

    const formatDuration = (seconds) => {
        const hrs = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        const secs = seconds % 60;
        if (hrs > 0) {
            return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
        }
        return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
    };

    const [isInviteOpen, setIsInviteOpen] = useState(false);
    const [portalMembers, setPortalMembers] = useState([]);
    const [loadingMembers, setLoadingMembers] = useState(false);
    const stageContainerRef = useRef(null);

    // Report live conference stage visibility to GlobalVideoPIP (for Desktop Web auto-floating PiP)
    useEffect(() => {
        if (!isActiveRoom || isConnecting || !portalId || !channelId) return;
        const stageKey = makeVoiceStageKey(portalId, channelId);
        let currentlyReportedVisible = true;
        setVoiceStageVisible(stageKey, true);

        let observer = null;
        const el = stageContainerRef.current;
        if (el && typeof IntersectionObserver !== 'undefined') {
            observer = new IntersectionObserver(
                (entries) => {
                    const entry = entries[0];
                    const nextVisible = Boolean(entry && entry.isIntersecting && entry.intersectionRatio >= 0.12);
                    if (nextVisible !== currentlyReportedVisible) {
                        currentlyReportedVisible = nextVisible;
                        setVoiceStageVisible(stageKey, nextVisible);
                    }
                },
                { threshold: [0, 0.12, 0.25] }
            );
            observer.observe(el);
        }

        return () => {
            if (observer) observer.disconnect();
            if (currentlyReportedVisible) {
                setVoiceStageVisible(stageKey, false);
            }
        };
    }, [isActiveRoom, isConnecting, portalId, channelId]);

    // Room-wide synchronized invite countdowns (30s invite + 10m decline block)
    const { getInviteState, sendInvite: handleSendInvite, inviteNotice } = useRoomInviteStates(
        portalId,
        channelId,
        isInviteOpen
    );

    const { socket } = useSocket();
    const { user } = useAuth();
    const [raisedHands, setRaisedHands] = useState([]);
    const [handRaised, setHandRaised] = useState(false);
    const [canSpeak, setCanSpeak] = useState(false);
    const [isChatRestricted, setIsChatRestricted] = useState(false);

    useEffect(() => {
        if (window.desktopAPI && window.desktopAPI.onVideoSniffed) {
            const handleVideoSniffed = (data) => {
                console.log("Captured sniffed HLS video stream:", data);
                if (data.url) {
                    startWatchParty(data.url, false);
                }
            };
            const cleanup = window.desktopAPI.onVideoSniffed(handleVideoSniffed);
            return () => {
                if (cleanup) cleanup();
            };
        }
    }, [startWatchParty]);

    const [isIdle, setIsIdle] = useState(false);
    const idleTimerRef = useRef(null);
    const hasOpenOverlay = Boolean(
        isChatOpen ||
        isInviteOpen ||
        isVolumeOpen ||
        isListenersOpen ||
        isMoreMenuOpen ||
        isWatchInputOpen ||
        isMicMenuOpen ||
        isCameraMenuOpen ||
        isHlsModalOpen ||
        isHlsVol2ModalOpen
    );

    useEffect(() => {
        if (!isConnected || hasOpenOverlay) {
            setIsIdle(false);
            if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
            return;
        }
        const scheduleHide = () => {
            if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
            idleTimerRef.current = setTimeout(() => setIsIdle(true), 4000);
        };
        const handleActivity = () => {
            setIsIdle(false);
            scheduleHide();
        };
        scheduleHide();
        window.addEventListener('mousemove', handleActivity, { passive: true });
        window.addEventListener('mousedown', handleActivity, { passive: true });
        window.addEventListener('pointerdown', handleActivity, { passive: true });
        window.addEventListener('touchstart', handleActivity, { passive: true });
        window.addEventListener('keydown', handleActivity, { passive: true });
        return () => {
            if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
            window.removeEventListener('mousemove', handleActivity);
            window.removeEventListener('mousedown', handleActivity);
            window.removeEventListener('pointerdown', handleActivity);
            window.removeEventListener('touchstart', handleActivity);
            window.removeEventListener('keydown', handleActivity);
        };
    }, [isConnected, hasOpenOverlay]);

    useEffect(() => {
        const handleResize = () => setIsMobile(detectMobileLayout());
        handleResize();
        window.addEventListener('resize', handleResize);
        window.addEventListener('orientationchange', handleResize);
        return () => {
            window.removeEventListener('resize', handleResize);
            window.removeEventListener('orientationchange', handleResize);
        };
    }, []);

    useEffect(() => {
        if (isActiveRoom && activeRoom) setCanSpeak(isAdmin || activeRoom.roomMode !== 'stage');
    }, [isActiveRoom, activeRoom, isAdmin]);

    useEffect(() => {
        if (!isActiveRoom) { setRaisedHands([]); setHandRaised(false); setCanSpeak(false); }
    }, [isActiveRoom]);

    useEffect(() => {
        if (isActiveRoom || !portalId || !channelId) return;
        let isMounted = true;
        const fetchCount = async () => {
            if (typeof document !== 'undefined' && document.hidden) return;
            try {
                const res = await axios.get(`/api/voice/rooms/${portalId}/${channelId}/participants?t=${Date.now()}`);
                if (isMounted && res.data?.participants) setLobbyCount(res.data.participants.length);
            } catch (err) { if (isMounted) setLobbyCount(0); }
        };
        fetchCount();
        const interval = setInterval(fetchCount, 10000);
        return () => { isMounted = false; clearInterval(interval); };
    }, [isActiveRoom, portalId, channelId]);

    useEffect(() => {
        if (!socket || !isActiveRoom) return;
        const onRaiseHand = (data) => {
            setRaisedHands(prev => data.raised ? (prev.find(h => h.userId === data.userId) ? prev : [...prev, data]) : prev.filter(h => h.userId !== data.userId));
        };
        const onPermissions = ({ userId, canPublish }) => { if (String(userId) === String(user?._id)) setCanSpeak(canPublish); if (canPublish) setRaisedHands(prev => prev.filter(h => String(h.userId) !== String(userId))); };
        const onChatMode = ({ restricted }) => setIsChatRestricted(restricted);
        socket.on('voice:raise-hand', onRaiseHand);
        socket.on('voice:permissions-updated', onPermissions);
        socket.on('voice:chat-mode', onChatMode);
        return () => { socket.off('voice:raise-hand', onRaiseHand); socket.off('voice:permissions-updated', onPermissions); socket.off('voice:chat-mode', onChatMode); };
    }, [socket, user, isActiveRoom]);

    const canJoinRoom = Boolean(isMember || user?.isAdmin);

    const handleJoin = async () => {
        if (!canJoinRoom) {
            if (!onJoinPortal || isJoiningPortal) return;
            setIsJoiningPortal(true);
            try {
                const status = await onJoinPortal();
                if (status === 'joined') {
                    connectToChannel(portalId, channelId);
                }
            } finally {
                setIsJoiningPortal(false);
            }
            return;
        }
        connectToChannel(portalId, channelId);
    };
    const handleLeave = () => {
        sessionStorage.removeItem('pending_auto_join_voice');
        try {
            const currentUrl = new URL(window.location.href);
            if (currentUrl.searchParams.has('joinVoice')) {
                currentUrl.searchParams.delete('joinVoice');
                window.history.replaceState(null, '', currentUrl.pathname + (currentUrl.search ? currentUrl.search : ''));
            }
        } catch (e) {}
        disconnectFromChannel();
    };
    const handleSendMessageChat = (text) => { if (isChatRestricted && !isAdmin) return; handleSendMessage(text); };
    const handleRaiseHand = () => {
        const newState = !handRaised; setHandRaised(newState);
        if (socket && activeRoom) socket.emit('voice:raise-hand', { roomName: activeRoom.roomName, userId: user?._id, username: user?.username, avatar: user?.profile?.avatar || '', raised: newState });
    };
    const handleGrant = async (id) => { try { await grantSpeak(id); setRaisedHands(prev => prev.filter(h => String(h.userId) !== String(id))); } catch (e) { console.error(e); } };
    const handleRevoke = async (id) => { try { await revokeSpeak(id); setRaisedHands(prev => prev.filter(h => String(h.userId) !== String(id))); } catch (e) { console.error(e); } };

    useEffect(() => {
        const queryParams = new URLSearchParams(window.location.search);
        const shouldJoinFromUrl = queryParams.get('joinVoice') === 'true';
        const pendingAutoJoin = sessionStorage.getItem('pending_auto_join_voice');

        if ((shouldJoinFromUrl || pendingAutoJoin) && canJoinRoom && portalId && channelId && !isConnected && !isConnecting && !autoJoinedRef.current) {
            autoJoinedRef.current = true;
            sessionStorage.removeItem('pending_auto_join_voice');
            try {
                const currentUrl = new URL(window.location.href);
                if (currentUrl.searchParams.has('joinVoice')) {
                    currentUrl.searchParams.delete('joinVoice');
                    window.history.replaceState(null, '', currentUrl.pathname + (currentUrl.search ? currentUrl.search : ''));
                }
            } catch (e) {}
            connectToChannel(portalId, channelId);
        }
    }, [portalId, channelId, isConnected, isConnecting, connectToChannel]);

    useEffect(() => {
        const handleNativeJoin = (e) => {
            console.log("📞 Native join voice event received in ConferenceChannel:", e?.detail);
            if (portalId && channelId && !isConnected && !isConnecting) {
                connectToChannel(portalId, channelId);
            }
        };
        window.addEventListener('oxypace:join_voice', handleNativeJoin);
        return () => {
            window.removeEventListener('oxypace:join_voice', handleNativeJoin);
        };
    }, [portalId, channelId, isConnected, isConnecting, connectToChannel]);

    useEffect(() => {
        if (isInviteOpen && portalId) {
            setLoadingMembers(true);
            axios.get(`/api/portals/${portalId}`)
                .then(res => {
                    if (res.data && res.data.members) {
                        setPortalMembers(res.data.members.filter(m => m._id.toString() !== user?._id?.toString()));
                    }
                })
                .catch(err => console.error("Error fetching portal members for invite:", err))
                .finally(() => setLoadingMembers(false));
        }
    }, [isInviteOpen, portalId, user]);

    const renderSpeakerCard = (p, isFocused = false) => {
        const isShowingScreen = !!(p.isScreenSharing || p.screenShareTrack || String(p.identity).endsWith('-screen'));
        const baseId = String(p.identity).replace(/-screen$/, '');
        const screenVol = screenVolumes?.[p.identity] ?? screenVolumes?.[baseId] ?? 1.0;
        const trackToRender = p.screenShareTrack ? p.screenShareTrack : (p.isCameraOn ? p.videoTrack : null);
        return (
            <div key={`${p.identity}-speaker`} className={`vc-card role-grid ${p.isSpeaking ? 'speaking' : ''} ${isFocused ? 'focused' : ''}`} onClick={() => setFocusedIdentity(isFocused ? null : p.identity)}>
                <div className="vc-card-video-area">
                    {trackToRender ? (
                        <VideoRenderer className="vc-card-video" track={trackToRender} isLocal={p.isLocal} />
                    ) : (
                        <div className="vc-card-avatar-area" style={getCardBackground(p.identity)}>
                            <img className="vc-card-avatar" src={getImageUrl(p.avatar) || `https://ui-avatars.com/api/?name=${encodeURIComponent(p.name || 'Kullanıcı')}&background=transparent&color=fff&size=120`} alt="" />
                        </div>
                    )}
                </div>
                {isShowingScreen && (
                    <ScreenShareVolumeControl
                        identity={p.identity}
                        volume={screenVol}
                        onVolumeChange={setScreenVolume}
                    />
                )}
                <div className="vc-card-info">
                    <span className="vc-card-name">{p.name} {p.isLocal && '(Sen)'}</span>
                    {!isShowingScreen && (
                        p.isMuted
                            ? <div className="vc-indicator muted" title="Mikrofon Kapalı"><MicOff size={13} /></div>
                            : <div className="vc-indicator unmuted" title="Mikrofon Açık"><Mic size={13} /></div>
                    )}
                    <span className="vc-card-role">
                        {p.role === 'owner' ? <Crown size={14} color="#fbbf24" /> : p.role === 'admin' ? <Shield size={14} color="#60a5fa" /> : ''}
                    </span>
                </div>
            </div>
        );
    };

    const getCardBackground = (id) => {
        const safeId = String(id || 'user');
        let hash = 0;
        for (let i = 0; i < safeId.length; i++) hash = safeId.charCodeAt(i) + ((hash << 5) - hash);
        const h1 = Math.abs(hash) % 360;
        const h2 = Math.abs(hash * 13) % 360;
        return { background: `linear-gradient(135deg, hsl(${h1}, 50%, 20%), hsl(${h2}, 40%, 15%))` };
    };

    if (!isActiveRoom) {
        return (
            <div className="vc-container glass-container lobby-bg">
                <div className="vc-lobby-card">
                    {/* Live Status Badge */}
                    <div className="vc-lobby-status-pill">
                        <span className={`vc-status-dot ${lobbyCount > 0 ? 'online' : 'idle'}`} />
                        <span className="vc-status-text">
                            {lobbyCount > 0 ? `${lobbyCount} Çevrimiçi` : 'Sahne Boş'}
                        </span>
                    </div>

                    {/* Minimalist Silver Users Icon */}
                    <div className="vc-lobby-icon">
                        <Users size={28} />
                    </div>

                    {/* Room Title */}
                    <h2 className="vc-lobby-title">{channelName || 'Seminer Odası'}</h2>

                    {!canJoinRoom && (
                        <p style={{ color: 'rgba(255,255,255,0.72)', fontSize: '13px', margin: '6px 0 4px', textAlign: 'center', maxWidth: '280px', lineHeight: 1.45 }}>
                            {portalPrivacy === 'public'
                                ? 'Bu konferans odasına katılmak için önce portala üye olmalısınız.'
                                : 'Bu konferans odasına katılmak için portal üyeliği gereklidir.'}
                        </p>
                    )}

                    {errorMsg && canJoinRoom && (
                        <p style={{ color: '#ef4444', fontSize: '13px', margin: '8px 0', textAlign: 'center' }}>
                            {errorMsg}
                        </p>
                    )}

                    {/* Minimalist Silver Dark Join CTA */}
                    <button
                        className="vc-lobby-join-btn"
                        onClick={handleJoin}
                        disabled={isConnecting || isJoiningPortal || (!canJoinRoom && portalPrivacy !== 'public' && isRequested)}
                    >
                        <span>
                            {isJoiningPortal
                                ? 'Portala Katılınıyor...'
                                : isConnecting
                                    ? 'Bağlanılıyor...'
                                    : !canJoinRoom
                                        ? (portalPrivacy === 'public'
                                            ? 'Portala Katıl ve Salona Gir'
                                            : (isRequested ? 'Katılma İsteği Gönderildi' : 'Katılma İsteği Gönder'))
                                        : 'Salona Geçiş Yap'}
                        </span>
                    </button>
                </div>
            </div>
        );
    }

    if (isConnecting) return <div className="vc-container glass-container"><div className="vc-lobby glass-panel"><div className="vc-connecting-spinner loader" /><h2 className="vc-lobby-title">Bağlanılıyor...</h2></div></div>;

    if (connectionState === ConnectionState.Disconnected && errorMsg) {
        return (
            <div className="vc-container glass-container">
                <div className="vc-lobby glass-panel">
                    <h2 className="vc-lobby-title" style={{ color: '#ef4444' }}>Hata</h2>
                    <p>{errorMsg}</p>
                    <button className="vc-join-btn action-btn-large" onClick={handleJoin}>Tekrar Dene</button>
                </div>
            </div>
        );
    }

    const localUserObject = { identity: user?._id, name: user?.profile?.displayName || user?.username, avatar: user?.profile?.avatar || '', isLocal: true, role: userRole, isMuted: localState.isMuted, isCameraOn: localState.isCameraOn, isSpeaking: participants.find(p => p.isLocal && !p.isScreenSharing)?.isSpeaking, videoTrack: participants.find(p => p.isLocal && !p.isScreenSharing)?.videoTrack };
    const adminSpeakers = participants.filter(p => !p.isLocal && !p.isScreenSharing && !String(p.identity).endsWith('-screen') && (p.role === 'owner' || p.role === 'admin'));
    if (isAdmin) adminSpeakers.unshift(localUserObject);
    const guestSpeakers = participants.filter(p => (!p.isLocal || p.isScreenSharing) && p.role !== 'owner' && p.role !== 'admin' && (!p.isMuted || p.isCameraOn || p.isScreenSharing));
    if (!isAdmin && canSpeak) guestSpeakers.unshift(localUserObject);
    const listenerParticipants = participants.filter(p => !p.isLocal && !p.isScreenSharing && !String(p.identity).endsWith('-screen') && p.role !== 'owner' && p.role !== 'admin' && p.isMuted && !p.isCameraOn);
    const screenSharer = participants.find(p => p.screenShareTrack);
    const activeFocusIdentity = screenSharer ? screenSharer.identity : focusedIdentity;

    return (
        <div
            ref={stageContainerRef}
            data-voice-stage-key={makeVoiceStageKey(portalId, channelId)}
            data-voice-stage-channel={String(channelId || '')}
            className={`vc-container glass-container ${watchParty?.url ? 'vc-has-watchparty' : ''}`.trim()}
        >
            <div className={`vc-top-right-controls ${isIdle && !hasOpenOverlay ? 'vc-controls-idle' : ''}`}>
                {isAdmin && (
                    <button type="button" className={`vc-ctrl-btn ${isListenersOpen ? 'active' : ''}`} onClick={() => { setIsListenersOpen(!isListenersOpen); setIsChatOpen(false); setIsInviteOpen(false); setIsVolumeOpen(false); }} title="Dinleyiciler">
                        <Users size={18} />
                        {raisedHands.length > 0 && <span className="vc-unread-dot">{raisedHands.length}</span>}
                    </button>
                )}
                <button type="button" className={`vc-ctrl-btn ${isInviteOpen ? 'active' : ''}`} onClick={() => { setIsInviteOpen(!isInviteOpen); setIsChatOpen(false); setIsListenersOpen(false); setIsVolumeOpen(false); }} title="Davet Et"><UserPlus size={18} /></button>
                <button type="button" className={`vc-ctrl-btn ${isChatOpen ? 'active' : ''}`} onClick={() => { setIsChatOpen(!isChatOpen); setIsListenersOpen(false); setIsInviteOpen(false); setIsVolumeOpen(false); }} title="Sohbet"><MessageCircle size={18} /></button>

                {/* Minimal Volume & Audio Output Dropdown */}
                <div style={{ position: 'relative' }}>
                    <button type="button" className={`vc-ctrl-btn ${isVolumeOpen ? 'active' : ''}`} onClick={() => { setIsVolumeOpen(!isVolumeOpen); setIsChatOpen(false); setIsInviteOpen(false); setIsListenersOpen(false); }} title="Ses ve Çıkış">
                        {userVolume <= 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
                    </button>
                    {isVolumeOpen && (
                        <div className="vc-volume-dropdown-container">
                            <div className="vc-vol-section">
                                <div className="vc-vol-header">
                                    <span>Ses Düzeyi</span>
                                    <span className="vc-vol-pct">{Math.round((userVolume ?? 1) * 100)}%</span>
                                </div>
                                <input
                                    type="range"
                                    min="0"
                                    max="1"
                                    step="0.05"
                                    value={userVolume ?? 1}
                                    onChange={(e) => setUserVolume && setUserVolume(parseFloat(e.target.value))}
                                    className="vc-volume-slider-input"
                                    aria-label="Ses Düzeyi"
                                />
                            </div>
                            {Capacitor.isNativePlatform() ? (
                                <div className="vc-audio-out-section">
                                    <div className="vc-menu-label">SES ÇIKIŞI</div>
                                    <button type="button" className={`vc-more-option ${nativeAudioRoute?.currentRoute === 'speaker' ? 'active' : ''}`} onClick={() => { setAudioOutput('speaker'); setIsVolumeOpen(false); }}>
                                        <Volume2 size={14} />
                                        <span className="vc-opt-text">Hoparlör</span>
                                        {nativeAudioRoute?.currentRoute === 'speaker' && <Check size={13} />}
                                    </button>
                                    {nativeAudioRoute?.hasHeadset && (
                                        <button type="button" className={`vc-more-option ${nativeAudioRoute?.currentRoute === 'headset' ? 'active' : ''}`} onClick={() => { setAudioOutput('headset'); setIsVolumeOpen(false); }}>
                                            <Headphones size={14} />
                                            <span className="vc-opt-text">{nativeAudioRoute.headsetName || 'Kulaklık'}</span>
                                            {nativeAudioRoute?.currentRoute === 'headset' && <Check size={13} />}
                                        </button>
                                    )}
                                </div>
                            ) : (
                                Array.isArray(availableDevices?.audioOutputs) && availableDevices.audioOutputs.length > 0 && (
                                    <div className="vc-audio-out-section">
                                        <div className="vc-menu-label">SES ÇIKIŞI</div>
                                        {availableDevices.audioOutputs.map((d) => {
                                            const lowerLabel = (d.label || '').toLowerCase();
                                            const isHeadset = lowerLabel.includes('headphone') || lowerLabel.includes('kulaklık') || lowerLabel.includes('headset') || lowerLabel.includes('airpods');
                                            const isSelected = selectedAudioOutput === d.deviceId || (!selectedAudioOutput && d.deviceId === 'default');
                                            return (
                                                <button key={d.deviceId} type="button" className={`vc-more-option ${isSelected ? 'active' : ''}`} onClick={() => { setAudioOutput(d.deviceId); setIsVolumeOpen(false); }}>
                                                    {isHeadset ? <Headphones size={14} /> : <Volume2 size={14} />}
                                                    <span className="vc-opt-text">{d.label || 'Hoparlör'}</span>
                                                    {isSelected && <Check size={13} />}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )
                            )}
                        </div>
                    )}
                </div>

                {/* Picture-in-Picture Button */}
                <button type="button" className="vc-ctrl-btn" onClick={handleTriggerDocumentPiP} title="Yüzen Pencere (PiP)">
                    <PictureInPicture size={18} />
                </button>
            </div>

            <div className="vc-viewport layout-spotlight" style={{ padding: '80px 24px 100px 24px' }}>
                {watchParty && watchParty.url ? (
                    <>
                        <div className="vc-carousel custom-scrollbar">
                            {[...adminSpeakers, ...guestSpeakers].map(p => renderSpeakerCard(p))}
                        </div>
                        <div className="vc-hero" style={{ maxWidth: '800px' }}>
                            <div id="watch-party-portal-placeholder" className="watch-party-target-hero" style={{ width: '100%', height: '100%' }}></div>
                        </div>
                    </>
                ) : (
                    <>
                        {guestSpeakers.length > 0 && (
                            <div className="vc-carousel custom-scrollbar">
                                {guestSpeakers.map(p => (p.identity === activeFocusIdentity && !p.screenShareTrack) ? null : renderSpeakerCard(p))}
                            </div>
                        )}
                        <div className="vc-hero">
                            <div className="vc-grid grid-1" style={{ maxWidth: activeFocusIdentity ? '800px' : '600px' }}>
                                {activeFocusIdentity ? [...adminSpeakers, ...guestSpeakers].map(p => p.identity === activeFocusIdentity ? renderSpeakerCard(p, true) : null) : adminSpeakers.map(p => renderSpeakerCard(p))}
                            </div>
                        </div>
                    </>
                )}
            </div>

            <div style={{ position: 'absolute', right: '24px', top: '84px', bottom: '96px', display: 'flex', gap: '16px', zIndex: 100, pointerEvents: 'none' }}>
                {isListenersOpen && (
                    <div className="voice-chat-sidebar glass-panel" style={{ width: '280px', pointerEvents: 'auto' }}>
                        <div className="chat-header"><h3>Dinleyiciler ({listenerParticipants.length + (!isAdmin && !canSpeak ? 1 : 0)})</h3><button className="icon-btn" onClick={() => setIsListenersOpen(false)}><X size={20} /></button></div>
                        <div className="chat-messages custom-scrollbar">
                            {!isAdmin && !canSpeak && <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px', background: 'rgba(255,255,255,0.05)', borderRadius: '12px' }}><span>{localUserObject.name} (Sen)</span>{handRaised && <span>✋</span>}</div>}
                            {listenerParticipants.map(p => {
                                const hasRaised = raisedHands.some(h => h.userId === p.identity);
                                return (
                                    <div key={p.identity} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px', background: hasRaised ? 'rgba(99, 102, 241, 0.2)' : 'rgba(255,255,255,0.02)', borderRadius: '12px' }}>
                                        <span>{p.name}</span>
                                        {isAdmin && hasRaised && (
                                            <div style={{ display: 'flex', gap: '8px' }}>
                                                <button onClick={() => handleGrant(p.identity)} style={{ color: '#23a559' }}><Check size={14} /></button>
                                                <button onClick={() => handleRevoke(p.identity)} style={{ color: '#f23f43' }}><X size={14} /></button>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}
                {isInviteOpen && (
                    <div className="voice-chat-sidebar glass-panel" style={{ width: '280px', pointerEvents: 'auto' }}>
                        <div className="chat-header">
                            <h3>Davet Et</h3>
                            <button className="icon-btn" onClick={() => setIsInviteOpen(false)}><X size={20} /></button>
                        </div>
                        <div className="chat-messages custom-scrollbar" style={{ padding: '14px 12px' }}>
                            <div className="vc-invite-hint">
                                Kullanıcılara dokunarak davet gönderebilirsiniz.
                            </div>
                            {inviteNotice && (
                                <div className="vc-invite-notice">{inviteNotice}</div>
                            )}
                            {loadingMembers ? (
                                <div style={{ textAlign: 'center', padding: '20px' }}>Yükleniyor...</div>
                            ) : portalMembers.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>Davet edilebilecek üye bulunamadı.</div>
                            ) : (
                                <div className="vc-invite-grid">
                                    {portalMembers.map(m => {
                                        const invState = getInviteState(m._id);
                                        const isBlocked = invState.active;
                                        const isDeclined = invState.type === 'declined';
                                        const displayName = m.profile?.displayName || m.username;
                                        const avatarSrc = getImageUrl(m.profile?.avatar) || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}`;
                                        const cardTitle = isBlocked
                                            ? isDeclined
                                                ? `${displayName} daveti reddetti (${invState.formattedTimer} boyunca davet edilemez)`
                                                : `${invState.invitedByName ? `${invState.invitedByName} tarafından davet edildi • ` : ''}${invState.formattedTimer} sonra tekrar davet edilebilir`
                                            : `${displayName} davet et`;

                                        return (
                                            <button 
                                                key={m._id}
                                                type="button"
                                                disabled={isBlocked}
                                                onClick={() => handleSendInvite(m._id)}
                                                className={`vc-invite-user-card ${isBlocked ? (isDeclined ? 'declined' : 'invited') : ''}`}
                                                title={cardTitle}
                                            >
                                                <div className="vc-invite-avatar-wrapper">
                                                    <img 
                                                        src={avatarSrc} 
                                                        alt={displayName} 
                                                        className="vc-invite-avatar" 
                                                    />
                                                    {isBlocked && (
                                                        <div className={`vc-invite-badge ${isDeclined ? 'declined' : ''}`}>
                                                            {isDeclined ? <Ban size={13} strokeWidth={2.5} /> : <Check size={14} strokeWidth={3} />}
                                                            <span className="vc-invite-timer">{invState.formattedTimer}</span>
                                                        </div>
                                                    )}
                                                </div>
                                                <span className="vc-invite-username">
                                                    {displayName}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>
                )}
                {isChatOpen && <div style={{ width: '300px', pointerEvents: 'auto', height: '100%' }}><VoiceChatSidebar messages={chatMessages} onSendMessage={handleSendMessageChat} onClose={() => setIsChatOpen(false)} isRestricted={isChatRestricted} isAdmin={isAdmin} /></div>}
            </div>

            {isConnected && (
                <div className={`vc-controls glass-controls ${isIdle && !hasOpenOverlay ? 'vc-controls-idle' : ''}`}>
                    {canSpeak ? (
                        <>
                            <div className="vc-ctrl-group">
                                <button className={`vc-ctrl-btn ${localState.isMuted ? 'danger' : 'active'}`} onClick={toggleMicrophone}>{localState.isMuted ? <MicOff size={22} /> : <Mic size={22} />}</button>
                                {Array.isArray(availableDevices?.audioInputs) && availableDevices.audioInputs.length > 1 && (
                                    <button className={`vc-device-arrow ${isMicMenuOpen ? 'active' : ''}`} onClick={() => setIsMicMenuOpen(!isMicMenuOpen)}><ChevronUp size={14} /></button>
                                )}
                                {isMicMenuOpen && (
                                    <div className="vc-settings-dropdown glass-panel" style={{ position: 'absolute', bottom: '100%', left: '0', marginBottom: '12px', padding: '8px', minWidth: '200px' }}>
                                        <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginBottom: '6px', padding: '0 4px', textTransform: 'uppercase' }}>MİKROFON</div>
                                        {Array.isArray(availableDevices?.audioInputs) && availableDevices.audioInputs.map((d, idx) => {
                                            const isSelected = selectedAudioInput === d.deviceId || (!selectedAudioInput && (d.deviceId === 'default' || idx === 0));
                                            return (
                                                <div key={d.deviceId} className={`vc-device-option ${isSelected ? 'active' : ''}`} onClick={() => { setAudioInput(d.deviceId); setIsMicMenuOpen(false); }}>
                                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.label || 'Mikrofon'}</span>
                                                    {isSelected && <Check size={12} />}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                            <div className="vc-ctrl-group">
                                <button className={`vc-ctrl-btn ${localState.isCameraOn ? 'active' : 'danger'}`} onClick={toggleCamera}>{localState.isCameraOn ? <Video size={22} /> : <VideoOff size={22} />}</button>
                                {localState.isCameraOn && (
                                    <button 
                                        className="vc-ctrl-btn vc-quick-flip-btn" 
                                        onClick={toggleFacingMode} 
                                        title="Kamerayı Çevir"
                                        aria-label="Kamerayı Çevir"
                                        style={{ marginLeft: '4px' }}
                                    >
                                        <RefreshCw size={18} />
                                    </button>
                                )}
                                {Array.isArray(availableDevices?.videoInputs) && availableDevices.videoInputs.length > 1 && (
                                    <button className={`vc-device-arrow ${isCameraMenuOpen ? 'active' : ''}`} onClick={() => setIsCameraMenuOpen(!isCameraMenuOpen)}><ChevronUp size={14} /></button>
                                )}
                                {isCameraMenuOpen && (
                                    <div className="vc-settings-dropdown glass-panel" style={{ position: 'absolute', bottom: '100%', left: '0', marginBottom: '12px', padding: '8px', minWidth: '200px' }}>
                                        {Array.isArray(availableDevices?.videoInputs) && availableDevices.videoInputs.map(d => (
                                            <div key={d.deviceId} className={`vc-device-option ${selectedVideoInput === d.deviceId ? 'active' : ''}`} onClick={() => { setVideoInput(d.deviceId); setIsCameraMenuOpen(false); }}><span>{d.label || 'Kamera'}</span>{selectedVideoInput === d.deviceId && <Check size={12} />}</div>
                                        ))}
                                        <div style={{ height: '1px', background: 'rgba(255,255,255,0.05)', margin: '8px 0' }} />
                                        <button className="vc-more-option" onClick={() => { toggleFacingMode(); setIsCameraMenuOpen(false); }}><RefreshCw size={14} /> <span>Kamerayı Çevir</span></button>
                                    </div>
                                )}
                            </div>

                            {/* Unified Media & Live Stream Watch Party Button */}
                            <div className="vc-ctrl-group" style={{ position: 'relative' }}>
                                <button type="button" className={`vc-ctrl-btn ${watchParty?.url ? 'active' : ''}`} onClick={() => { setIsWatchInputOpen(!isWatchInputOpen); setIsVolumeOpen(false); }} title="Birlikte İzle (Video / Canlı Yayın)">
                                    <Link size={20} />
                                </button>
                            </div>

                            <HlsTesterModal
                                isOpen={isHlsModalOpen}
                                onClose={() => setIsHlsModalOpen(false)}
                                onStartWatchParty={(streamUrl) => {
                                    startWatchParty(streamUrl, false);
                                }}
                            />

                            <HlsStreamResolverModalVol2
                                isOpen={isHlsVol2ModalOpen}
                                onClose={() => setIsHlsVol2ModalOpen(false)}
                                onStartWatchParty={(streamUrl, isLive = false, subtitles = [], title = '', extraMeta = {}) => {
                                    startWatchParty(streamUrl, !!isLive, subtitles || [], title || '', extraMeta);
                                }}
                            />

                            {/* Desktop Specific for Conference */}
                            {!isMobile && (
                                <>
                                    <button className={`vc-ctrl-btn ${localState.isScreenSharing ? 'active' : 'danger'}`} onClick={toggleScreenShare} title="Ekran Paylaş"><MonitorUp size={22} /></button>
                                    <button className={`vc-ctrl-btn ${localState.isDeafened ? 'danger' : 'active'}`} onClick={toggleDeafen}>{localState.isDeafened ? <VolumeX size={22} /> : <Volume2 size={22} />}</button>
                                </>
                            )}
                        </>
                    ) : (
                        <button className={`vc-ctrl-btn ${handRaised ? 'active' : ''}`} onClick={handleRaiseHand} style={{ background: handRaised ? 'rgba(99, 102, 241, 0.5)' : undefined }}><Hand size={22} /></button>
                    )}
                    <button className="vc-ctrl-btn danger leave" onClick={handleLeave}><PhoneOff size={22} /></button>
                </div>
            )}

            {isConnected && canSpeak && isWatchInputOpen && (
                <div className="vc-watch-popover" onClick={(e) => e.stopPropagation()}>
                    <div className="vc-watch-popover-header">
                        <div className="vc-watch-popover-title">
                            <Link size={14} />
                            <span>Birlikte İzle</span>
                        </div>
                        <button type="button" className="vc-watch-close-btn" onClick={() => setIsWatchInputOpen(false)} title="Kapat" aria-label="Kapat">
                            <X size={14} />
                        </button>
                    </div>
                    <div className="vc-watch-input-row">
                        <input
                            ref={watchUrlInputRef}
                            type="text"
                            className="vc-watch-url-input"
                            placeholder="Video veya canlı yayın URL..."
                            value={watchUrl}
                            onChange={(e) => setWatchUrl(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && watchUrl.trim()) {
                                    startWatchParty(watchUrl.trim());
                                    setIsWatchInputOpen(false);
                                }
                            }}
                        />
                        {watchUrl && (
                            <button type="button" className="vc-watch-clear-btn" onClick={() => setWatchUrl('')} title="Temizle" aria-label="Temizle">
                                <X size={13} />
                            </button>
                        )}
                        <button
                            type="button"
                            className="vc-watch-paste-btn"
                            onClick={() => handlePasteToInput(setWatchUrl, watchUrlInputRef)}
                            title="Panodan Yapıştır"
                        >
                            <Clipboard size={12} />
                            <span>Yapıştır</span>
                        </button>
                    </div>
                    <div className="vc-watch-actions">
                        <button
                            type="button"
                            className="vc-watch-start-btn"
                            disabled={!watchUrl.trim()}
                            onClick={() => {
                                if (watchUrl.trim()) {
                                    startWatchParty(watchUrl.trim());
                                    setIsWatchInputOpen(false);
                                }
                            }}
                        >
                            Başlat
                        </button>
                        <button
                            type="button"
                            className="vc-watch-film-btn"
                            onClick={() => {
                                setIsHlsVol2ModalOpen(true);
                                setIsWatchInputOpen(false);
                            }}
                            title="Film Oynatıcı"
                        >
                            <Film size={13} />
                            <span>Film</span>
                        </button>
                        {!!window.desktopAPI && (
                            <button
                                type="button"
                                className="vc-watch-film-btn"
                                onClick={() => {
                                    const urlVal = watchUrl.trim();
                                    const isStream = urlVal.toLowerCase().includes('.txt') || urlVal.toLowerCase().includes('.m3u8') || urlVal.toLowerCase().includes('/hls/') || urlVal.toLowerCase().includes('manifest');
                                    window.desktopAPI.openFilmBrowser((!urlVal || isStream) ? 'https://www.google.com/' : urlVal);
                                    setIsWatchInputOpen(false);
                                }}
                                title="Tarayıcıda Aç"
                            >
                                <Globe size={13} />
                                <span>Aç</span>
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default ConferenceChannel;
