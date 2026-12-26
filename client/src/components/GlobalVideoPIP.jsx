import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useVoice } from '../context/VoiceContext';
import { useAuth } from '../context/AuthContext';
import { getImageUrl } from '../utils/imageUtils';
import { useRoomInviteStates } from '../hooks/useRoomInviteStates';
import { subscribeVoiceStageVisibility } from '../utils/voiceStageVisibility';
import { Mic, MicOff, Video, VideoOff, PhoneOff, Volume2, VolumeX, Shield, Crown, UserPlus, MessageCircle, X, MonitorUp, Search, ChevronUp, ChevronDown, Eye, EyeOff, Film, Tv, Music, Globe } from 'lucide-react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import axios from 'axios';
import './GlobalVideoPIP.css';

const CallManager = registerPlugin('CallManager');

// Standalone VideoRenderer outside main component scope to guarantee zero DOM re-creations / unmounts
const VideoRenderer = React.memo(({ participant, className }) => {
    const videoRef = useRef(null);
    const [isPortraitStream, setIsPortraitStream] = useState(false);
    const rawTrackObj = participant?.screenShareTrack || participant?.videoTrack;
    const rawTrack = rawTrackObj?.mediaStreamTrack || rawTrackObj?.track || (rawTrackObj instanceof MediaStreamTrack ? rawTrackObj : (rawTrackObj instanceof MediaStream ? rawTrackObj.getVideoTracks()[0] : null));

    const checkDimensions = () => {
        const el = videoRef.current;
        if (el && el.videoWidth > 0 && el.videoHeight > 0) {
            setIsPortraitStream(el.videoHeight > el.videoWidth * 1.05);
        }
    };

    useEffect(() => {
        const el = videoRef.current;
        if (!el) return;

        const resumePlay = () => {
            if (el && el.srcObject && el.paused) {
                el.play().catch(() => {});
            }
        };

        if (rawTrack && rawTrack.readyState !== 'ended' && (participant?.isCameraOn || participant?.isScreenSharing)) {
            el.muted = true;
            el.playsInline = true;
            el.autoplay = true;
            const currentStream = el.srcObject;
            if (currentStream && currentStream.getVideoTracks?.()[0]?.id === rawTrack.id && currentStream.active) {
                resumePlay();
            } else if (typeof rawTrackObj?.attach === 'function') {
                rawTrackObj.attach(el);
            } else {
                el.srcObject = new MediaStream([rawTrack]);
                el.play().catch(e => console.warn("[PiP] Video play error:", e));
            }
            el.addEventListener('loadedmetadata', resumePlay);
            el.addEventListener('canplay', resumePlay);
            rawTrack.addEventListener?.('unmute', resumePlay);
        } else {
            if (typeof rawTrackObj?.detach === 'function') {
                rawTrackObj.detach(el);
            } else {
                el.srcObject = null;
            }
        }

        return () => {
            el.removeEventListener('loadedmetadata', resumePlay);
            el.removeEventListener('canplay', resumePlay);
            rawTrack?.removeEventListener?.('unmute', resumePlay);
            if (typeof rawTrackObj?.detach === 'function') {
                rawTrackObj.detach(el);
            } else if (el) {
                el.srcObject = null;
            }
        };
    }, [rawTrack?.id, rawTrack?.readyState, participant?.isCameraOn, participant?.isScreenSharing]);

    if ((participant?.isCameraOn || participant?.isScreenSharing) && rawTrack) {
        const shouldContain = participant?.isScreenSharing || !!participant?.screenShareTrack || isPortraitStream;
        return (
            <video 
                ref={videoRef} 
                className={className}
                style={shouldContain ? { objectFit: 'contain', background: '#0a0a0c' } : undefined}
                autoPlay 
                playsInline 
                muted={true}
                onLoadedMetadata={checkDimensions}
                onResize={checkDimensions}
            />
        );
    }

    return (
        <div className={`${className} pip-avatar-placeholder`}>
            <img 
                src={getImageUrl(participant?.avatar) || `https://ui-avatars.com/api/?name=${encodeURIComponent(participant?.name || '')}&background=1e293b&color=fff`} 
                alt="" 
            />
        </div>
    );
});

const notifyPipMediaSlotChange = () => {
    try {
        window.dispatchEvent(new Event('oxypace:pip-media-slot-change'));
    } catch (_) {}
};

const findActiveWatchPartyVideo = () => {
    if (typeof document === 'undefined') return null;

    // 1. Native HLS / VOD WatchParty <video>
    const primary = document.querySelector('[data-watchparty-native-video="true"]:not(.hidden)');
    if (primary && (primary.currentSrc || primary.src || primary.srcObject)) {
        return primary;
    }

    // 2. Custom Oxypace <VideoPlayer className="watch-party-custom-videoplayer">
    // Ignore ancestor wrapper opacity (e.g. offscreen 0.01 backing box); only check each <video>'s own visibility.
    const customCandidates = Array.from(document.querySelectorAll('.watch-party-custom-videoplayer video')).filter((v) => {
        if (!v || v.dataset?.autopipCarrier === 'true' || v.classList.contains('hidden')) return false;
        if (v.style?.display === 'none' || v.style?.opacity === '0') return false;
        return !!(v.currentSrc || v.src || v.srcObject);
    });
    if (customCandidates.length > 0) {
        return (
            customCandidates.find((v) => v.readyState >= 2 && v.videoWidth > 0) ||
            customCandidates.find((v) => v.readyState >= 1) ||
            customCandidates[0]
        );
    }

    // 3. Fallback: any non-hidden <video> inside .watch-party-player-wrapper
    const candidates = Array.from(document.querySelectorAll('.watch-party-player-wrapper video')).filter((v) => {
        if (!v || v.dataset?.autopipCarrier === 'true' || v.classList.contains('hidden')) return false;
        if (v.style?.display === 'none' || v.style?.opacity === '0') return false;
        return !!(v.currentSrc || v.src || v.srcObject);
    });
    if (candidates.length === 0) return null;
    return candidates.find((v) => v.readyState >= 2 && v.videoWidth > 0) || candidates.find((v) => v.readyState >= 1) || candidates[0];
};

const getMediaSourceMeta = (watchParty) => {
    const rawUrl = String(watchParty?.url || '').toLowerCase();
    const isLiveFlag = Boolean(watchParty?.isLive);

    if (rawUrl.includes('youtube.com') || rawUrl.includes('youtu.be') || rawUrl.includes('youtube-nocookie.com')) {
        return {
            key: 'youtube',
            label: 'YouTube',
            accent: '#ff0033',
            renderIcon: (size = 13) => (
                <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                        d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814Z"
                        fill="#FF0033"
                    />
                    <path d="M9.545 15.568V8.432L15.818 12l-6.273 3.568Z" fill="#FFFFFF" />
                </svg>
            ),
        };
    }

    if (rawUrl.includes('twitch.tv')) {
        return {
            key: 'twitch',
            label: 'Twitch',
            accent: '#9146ff',
            renderIcon: (size = 13) => (
                <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M4.286 2 2 5.714v14.857h5.143V23l2.857-2.429h4L22 12.571V2H4.286Zm15.428 9.714-3.428 3.429h-4.572l-2.857 2.571v-2.571H5.429V4.286h14.285v7.428Z" fill="#9146FF" />
                    <path d="M16.286 7.143h-1.715v4.571h1.715V7.143Zm-4.572 0H10v4.571h1.714V7.143Z" fill="#FFFFFF" />
                </svg>
            ),
        };
    }

    if (rawUrl.includes('kick.com')) {
        return {
            key: 'kick',
            label: 'Kick',
            accent: '#53fc18',
            renderIcon: (size = 13) => (
                <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M4 3h6v5.5h2.5V6H15V3h5v6h-2.5v2.5H15v1h2.5V15H20v6h-5v-3h-2.5v-2.5H10V21H4V3Z" fill="#53FC18" />
                </svg>
            ),
        };
    }

    if (rawUrl.includes('vimeo.com')) {
        return {
            key: 'vimeo',
            label: 'Vimeo',
            accent: '#1ab7ea',
            renderIcon: (size = 13) => (
                <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <rect x="2" y="2" width="20" height="20" rx="5" fill="#1AB7EA" />
                    <path d="M17.8 9.2c-.1 2-1.5 4.8-4.2 8.2-2.8 3.6-5.2 5.4-7.1 5.4-1.2 0-2.2-1.1-3-3.3-.5-1.9-1.1-3.8-1.6-5.7-.6-2.2-1.2-3.3-1.9-3.3-.1 0-.7.3-1.5.9l-.9-1.2c1-.9 1.9-1.7 2.9-2.6 1.3-1.1 2.3-1.7 2.9-1.8 1.5-.1 2.5.9 2.9 3.1.4 2.4.7 3.9.8 4.5.4 2 .9 3 1.4 3 .4 0 1-.6 1.8-1.9.8-1.3 1.2-2.3 1.3-2.9.1-1.1-.3-1.6-1.3-1.6-.5 0-1 .1-1.4.3.9-3 2.7-4.5 5.4-4.4 2 .1 2.9 1.3 2.5 3.3Z" transform="scale(0.68) translate(6 4)" fill="#FFFFFF" />
                </svg>
            ),
        };
    }

    if (rawUrl.includes('tiktok.com')) {
        return {
            key: 'tiktok',
            label: 'TikTok',
            accent: '#ff0050',
            renderIcon: (size = 13) => (
                <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 1 1-1.84-2.48V9.79a5.68 5.68 0 1 0 4.93 5.61V9.01a7.35 7.35 0 0 0 4.3 1.38V7.3a4.28 4.28 0 0 1-3.24-1.48Z" fill="#FF0050" />
                </svg>
            ),
        };
    }

    if (
        rawUrl.includes('soundcloud.com') ||
        rawUrl.includes('spotify.com') ||
        /\.(mp3|wav|ogg|flac|m4a|aac)(\?|$)/i.test(rawUrl)
    ) {
        return {
            key: 'music',
            label: 'Ses / Müzik',
            accent: '#22c55e',
            renderIcon: (size = 13) => <Music size={size} color="#22c55e" />,
        };
    }

    const isDirectMovie =
        /\.(mp4|m4v|webm|mkv|mov)(\?|$)/i.test(rawUrl) ||
        rawUrl.includes('/api/wp-stream/') ||
        rawUrl.includes('r2.dev') ||
        rawUrl.includes('/r2-media/') ||
        ['dailymotion', 'ok.ru', 'vk.com', 'streamtape', 'dood', 'mixdrop', 'fembed', 'vidoza', 'upstream', 'mega.nz', 'drive.google'].some((d) => rawUrl.includes(d));

    if (isDirectMovie) {
        return {
            key: 'film',
            label: 'Film / Video',
            accent: '#818cf8',
            renderIcon: (size = 13) => <Film size={size} color="#818cf8" />,
        };
    }

    if (isLiveFlag || rawUrl.includes('.m3u8') || rawUrl.includes('.mpd') || rawUrl.includes('/hls/') || rawUrl.includes('/api/proxy')) {
        return {
            key: 'live',
            label: 'Canlı Yayın',
            accent: '#f43f5e',
            renderIcon: (size = 13) => <Tv size={size} color="#f43f5e" />,
        };
    }

    return {
        key: 'web',
        label: 'Canlı Medya',
        accent: '#38bdf8',
        renderIcon: (size = 13) => <Globe size={size} color="#38bdf8" />,
    };
};

const extractPipYouTubeId = (url) => {
    if (!url || typeof url !== 'string') return null;
    const trimmed = url.trim();
    const patterns = [
        /(?:youtube(?:-nocookie|education)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|v\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i,
        /[?&]v=([A-Za-z0-9_-]{11})/i,
    ];
    for (const re of patterns) {
        const m = trimmed.match(re);
        if (m && m[1]) return m[1];
    }
    return null;
};

// Desktop Web Live Room Media Card rendered inside the floating PiP window.
// NEVER unmounts the main WatchPartyPlayer:
// - Document PiP + YouTube: renders a muted visual mirror via same-origin /yt-pip-frame.html
//   synced continuously via the visible Document PiP timer (zero autoplay block, zero reload, zero double audio).
// - Document PiP + Native/HLS/Oxypace Video: mirrors live video tracks via captureStream() directly attached
//   inside pipWin (zero hidden-window requestAnimationFrame freeze!), with automatic muted <video> mirror
//   fallback for cross-origin non-CORS MP4s or minimized-window decoder stalls.
// - In-Page Floating PiP: docks the single WatchPartyPlayer directly over #pip-watch-party-slot.
const PipWatchPartyMediaCard = React.memo(({
    watchParty,
    sourceMeta,
    isDocumentPiPActive,
    isMuted,
    mediaVolume,
    onToggleMute,
    onChangeVolume,
    onHide,
    isPopoverOpen,
}) => {
    const mirrorVideoRef = useRef(null);
    const directMirrorVideoRef = useRef(null);
    const capturedStreamRef = useRef(null);
    const capturedSourceElRef = useRef(null);
    const ytMirrorIframeRef = useRef(null);
    const ytMirrorSrcRef = useRef({ key: null, src: '' });
    const volumeWrapRef = useRef(null);
    const volumeTrackRef = useRef(null);
    const isDraggingVolRef = useRef(false);
    const volumeCloseTimerRef = useRef(null);
    const [renderMode, setRenderMode] = useState(isDocumentPiPActive ? 'checking' : 'inpage');
    const [mirrorStreamVersion, setMirrorStreamVersion] = useState(0);
    const [directMirrorSrc, setDirectMirrorSrc] = useState('');
    const [isVolumeSliderOpen, setIsVolumeSliderOpen] = useState(false);

    const ytVideoId = React.useMemo(() => extractPipYouTubeId(watchParty?.url), [watchParty?.url]);

    const getPipTimerHost = () => {
        if (typeof window === 'undefined') return null;
        const docPipWin = window.documentPictureInPicture?.window;
        if (docPipWin && !docPipWin.closed) return docPipWin;
        return window;
    };

    const scheduleVolumeClose = useCallback(() => {
        if (volumeCloseTimerRef.current) clearTimeout(volumeCloseTimerRef.current);
        volumeCloseTimerRef.current = setTimeout(() => {
            if (!isDraggingVolRef.current) {
                setIsVolumeSliderOpen(false);
            }
            volumeCloseTimerRef.current = null;
        }, 3800);
    }, []);

    const updateVolumeFromClientX = useCallback((clientX) => {
        const track = volumeTrackRef.current;
        if (!track) return;
        const rect = track.getBoundingClientRect();
        if (rect.width <= 0) return;
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        onChangeVolume(Math.round(ratio * 50) / 50);
    }, [onChangeVolume]);

    useEffect(() => {
        return () => {
            if (volumeCloseTimerRef.current) clearTimeout(volumeCloseTimerRef.current);
        };
    }, []);

    useEffect(() => {
        if (!isVolumeSliderOpen) return undefined;
        const ownerDoc = volumeWrapRef.current?.ownerDocument || document;
        const handleOutside = (e) => {
            if (volumeWrapRef.current && !volumeWrapRef.current.contains(e.target)) {
                setIsVolumeSliderOpen(false);
            }
        };
        ownerDoc.addEventListener('mousedown', handleOutside);
        return () => ownerDoc.removeEventListener('mousedown', handleOutside);
    }, [isVolumeSliderOpen]);

    // Synchronously bind captured MediaStream to <video ref={mirrorVideoRef}> whenever mounted or updated.
    // NEVER uses hidden main-window requestAnimationFrame (which Chrome suspends when minimized/backgrounded!).
    const bindCapturedStreamToMirrorEl = useCallback((el) => {
        mirrorVideoRef.current = el;
        const stream = capturedStreamRef.current;
        if (!el || !stream) return;
        try {
            if (el.srcObject !== stream) {
                el.srcObject = stream;
            }
            el.muted = true;
            el.playsInline = true;
            el.play().catch(() => {});
        } catch (_) {}
    }, []);

    useEffect(() => {
        if (renderMode === 'mirror' && mirrorVideoRef.current && capturedStreamRef.current) {
            bindCapturedStreamToMirrorEl(mirrorVideoRef.current);
        }
    }, [renderMode, mirrorStreamVersion, bindCapturedStreamToMirrorEl]);

    useEffect(() => {
        if (!watchParty?.url) return undefined;

        if (!isDocumentPiPActive) {
            setRenderMode('inpage');
            setDirectMirrorSrc('');
            if (window.__oxypaceDocPipMediaMirrorActive) {
                window.__oxypaceDocPipMediaMirrorActive = false;
                notifyPipMediaSlotChange();
            }
            return undefined;
        }

        // Immediately keep GlobalWatchPartyWrapper warm & visible to compositor during Document PiP
        window.__oxypaceDocPipMediaMirrorActive = true;
        notifyPipMediaSlotChange();

        // Case 1: YouTube in Document PiP -> lightweight muted visual mirror via /yt-pip-frame.html
        if (ytVideoId) {
            setDirectMirrorSrc('');
            setRenderMode('yt-mirror');
            return () => {
                window.__oxypaceDocPipMediaMirrorActive = false;
                notifyPipMediaSlotChange();
            };
        }

        // Case 2: Native / HLS / Oxypace VideoPlayer -> resilient captureStream() + direct muted <video> fallback
        let cancelled = false;
        let currentMode = 'checking';
        let activeDirectSrc = '';
        let mirrorAttachedAt = 0;
        let lastFrameCount = -1;
        let lastFrameProgressAt = Date.now();
        let lastSrcTimeSeen = -1;
        let noVideoTicks = 0;

        const stopCapturedStream = () => {
            if (mirrorVideoRef.current) {
                try { mirrorVideoRef.current.srcObject = null; } catch (_) {}
            }
            if (capturedStreamRef.current) {
                try {
                    capturedStreamRef.current.getTracks().forEach((t) => t.stop());
                } catch (_) {}
                capturedStreamRef.current = null;
            }
            capturedSourceElRef.current = null;
        };

        const getDirectPlayableSrc = (srcVideo) => {
            const candidate = srcVideo?.currentSrc || srcVideo?.src || '';
            if (!candidate || candidate.startsWith('blob:') || candidate.startsWith('mediastream:')) return '';
            const lower = candidate.toLowerCase();
            if (lower.includes('.m3u8') || lower.includes('.mpd') || lower.includes('/hls/') || lower.includes('/api/proxy')) {
                return '';
            }
            return candidate;
        };

        const switchToDirectMirror = (srcVideo) => {
            const directSrc = getDirectPlayableSrc(srcVideo);
            if (!directSrc) return false;
            stopCapturedStream();
            currentMode = 'direct-video-mirror';
            activeDirectSrc = directSrc;
            setDirectMirrorSrc(directSrc);
            setRenderMode('direct-video-mirror');
            return true;
        };

        const tryAttachCaptureStream = (srcVideo) => {
            if (cancelled || !srcVideo) return false;
            if (srcVideo.readyState < 2 || srcVideo.videoWidth <= 0) return false;
            const captureFn = srcVideo.captureStream || srcVideo.mozCaptureStream;
            if (typeof captureFn !== 'function') {
                return switchToDirectMirror(srcVideo);
            }

            try {
                const raw = captureFn.call(srcVideo);
                const vTracks = (raw?.getVideoTracks?.() || []).filter((t) => t.readyState !== 'ended');
                if (vTracks.length === 0) {
                    return false;
                }

                stopCapturedStream();
                const stream = new MediaStream(vTracks);
                capturedStreamRef.current = stream;
                capturedSourceElRef.current = srcVideo;
                mirrorAttachedAt = Date.now();
                lastFrameCount = -1;
                lastFrameProgressAt = Date.now();
                lastSrcTimeSeen = srcVideo.currentTime || 0;
                currentMode = 'mirror';
                setDirectMirrorSrc('');
                setRenderMode('mirror');
                setMirrorStreamVersion((v) => v + 1);
                if (mirrorVideoRef.current) {
                    bindCapturedStreamToMirrorEl(mirrorVideoRef.current);
                }
                return true;
            } catch (_) {
                // SecurityError (cross-origin non-CORS MP4) -> seamless muted direct <video> mirror inside pipWin
                return switchToDirectMirror(srcVideo);
            }
        };

        const tickWatchdog = () => {
            if (cancelled) return;
            const srcVideo = findActiveWatchPartyVideo();

            if (!srcVideo) {
                noVideoTicks += 1;
                if (noVideoTicks >= 3 && currentMode === 'checking') {
                    currentMode = 'audio-only';
                    setRenderMode('audio-only');
                }
                return;
            }
            noVideoTicks = 0;

            // If currently in direct-video-mirror mode, keep muted mirror tightly synced to the live main player
            if (currentMode === 'direct-video-mirror') {
                const dm = directMirrorVideoRef.current;
                if (dm) {
                    const targetSrc = getDirectPlayableSrc(srcVideo);
                    if (targetSrc && targetSrc !== activeDirectSrc) {
                        activeDirectSrc = targetSrc;
                        setDirectMirrorSrc(targetSrc);
                    }
                    const srcTime = srcVideo.currentTime || 0;
                    const dmTime = dm.currentTime || 0;
                    if (dm.readyState >= 1 && Math.abs(dmTime - srcTime) > 0.75) {
                        try {
                            const maxT = Number.isFinite(dm.duration) && dm.duration > 0.2 ? dm.duration - 0.1 : srcTime;
                            dm.currentTime = Math.max(0, Math.min(maxT, srcTime));
                        } catch (_) {}
                    }
                    if (!srcVideo.paused && !srcVideo.ended && dm.paused) {
                        dm.muted = true;
                        dm.play().catch(() => {});
                    } else if ((srcVideo.paused || srcVideo.ended) && !dm.paused) {
                        dm.pause();
                    }
                }
                return;
            }

            // If in mirror mode, verify stream health & detect minimized-tab captureStream stalls
            if (currentMode === 'mirror') {
                const liveTracks = capturedStreamRef.current?.getVideoTracks?.() || [];
                const streamAlive = liveTracks.some((t) => t.readyState === 'live');
                const sourceSwapped = capturedSourceElRef.current !== srcVideo;

                if (sourceSwapped || !streamAlive) {
                    if (!tryAttachCaptureStream(srcVideo)) {
                        switchToDirectMirror(srcVideo);
                    }
                    return;
                }

                const mv = mirrorVideoRef.current;
                if (mv) {
                    if (mv.srcObject !== capturedStreamRef.current) {
                        bindCapturedStreamToMirrorEl(mv);
                    }
                    if (mv.paused && !srcVideo.paused && !srcVideo.ended) {
                        mv.play().catch(() => {});
                    }

                    // Check if Chromium's minimized-tab occlusion froze captureStream frames while main video is playing
                    const now = Date.now();
                    const srcAdvancing = !srcVideo.paused && !srcVideo.ended && Math.abs((srcVideo.currentTime || 0) - lastSrcTimeSeen) > 0.15;
                    lastSrcTimeSeen = srcVideo.currentTime || 0;
                    const decodedFrames = mv.getVideoPlaybackQuality?.()?.totalVideoFrames ?? mv.webkitDecodedFrameCount ?? -1;

                    if (mv.videoWidth > 0 && (decodedFrames === -1 || decodedFrames > lastFrameCount)) {
                        lastFrameCount = decodedFrames;
                        lastFrameProgressAt = now;
                    } else if (srcAdvancing && (now - Math.max(mirrorAttachedAt, lastFrameProgressAt)) > 1600) {
                        // Prefer direct muted <video> inside visible pipWin for direct MP4s (60fps even when Chrome minimized!)
                        if (!switchToDirectMirror(srcVideo)) {
                            // For HLS/MSE blobs, re-capture cleanly to wake compositor
                            tryAttachCaptureStream(srcVideo);
                        }
                    }
                }
                return;
            }

            // Still checking or audio-only: try attaching captureStream (or direct mirror) every tick until ready!
            if (!tryAttachCaptureStream(srcVideo)) {
                if (srcVideo.readyState >= 1 && getDirectPlayableSrc(srcVideo) && (Date.now() - lastFrameProgressAt) > 1200) {
                    switchToDirectMirror(srcVideo);
                } else if (currentMode === 'checking' && (Date.now() - lastFrameProgressAt) > 2500) {
                    currentMode = 'audio-only';
                    setRenderMode('audio-only');
                }
            }
        };

        tickWatchdog();

        // Run watchdog on the VISIBLE Document PiP window so Chrome NEVER throttles it when minimized/backgrounded!
        const timerHost = getPipTimerHost() || window;
        const watchdogId = timerHost.setInterval(tickWatchdog, 600);

        return () => {
            cancelled = true;
            try { timerHost.clearInterval(watchdogId); } catch (_) {}
            stopCapturedStream();
            window.__oxypaceDocPipMediaMirrorActive = false;
            notifyPipMediaSlotChange();
        };
    }, [watchParty?.url, ytVideoId, isDocumentPiPActive, bindCapturedStreamToMirrorEl]);

    // Keep Document PiP's muted YouTube visual mirror synchronized to main window's live playback clock
    useEffect(() => {
        if (!isDocumentPiPActive || renderMode !== 'yt-mirror' || !ytVideoId) return undefined;

        const sendMirrorCmd = (func, args = []) => {
            const win = ytMirrorIframeRef.current?.contentWindow;
            if (!win) return;
            try {
                win.postMessage({ source: 'oxypace-pip-yt', func, args }, '*');
            } catch (_) {}
        };

        sendMirrorCmd(watchParty?.isPlaying ? 'playVideo' : 'pauseVideo', []);

        const timerHost = getPipTimerHost() || window;
        const syncInterval = timerHost.setInterval(() => {
            const liveClock = window.__oxypaceWpLiveClock;
            if (liveClock && liveClock.url === watchParty?.url && typeof liveClock.time === 'number') {
                if (liveClock.ended) {
                    sendMirrorCmd('pauseVideo', []);
                    return;
                }
                const ageSec = Math.max(0, (Date.now() - (liveClock.capturedAt || 0)) / 1000);
                let liveTarget = liveClock.time + (liveClock.isPlaying ? ageSec : 0);
                if (liveClock.duration > 1) {
                    liveTarget = Math.min(liveClock.duration - 0.3, liveTarget);
                }
                sendMirrorCmd('seekTo', [liveTarget]);
                sendMirrorCmd(liveClock.isPlaying ? 'playVideo' : 'pauseVideo', []);
            }
        }, 1200);

        return () => {
            try { timerHost.clearInterval(syncInterval); } catch (_) {}
        };
    }, [isDocumentPiPActive, renderMode, ytVideoId, watchParty?.url, watchParty?.isPlaying]);

    const mediaTitle = watchParty?.title || sourceMeta?.label || 'Canlı Medya';
    const effectiveVolume = isMuted ? 0 : mediaVolume;

    let ytMirrorSrc = '';
    if (isDocumentPiPActive && renderMode === 'yt-mirror' && ytVideoId) {
        const key = `${ytVideoId}-docpip`;
        if (ytMirrorSrcRef.current.key !== key) {
            const liveClock = typeof window !== 'undefined' ? window.__oxypaceWpLiveClock : null;
            let startSec = 0;
            if (liveClock && liveClock.url === watchParty?.url && typeof liveClock.time === 'number') {
                const ageSec = Math.max(0, (Date.now() - (liveClock.capturedAt || 0)) / 1000);
                startSec = Math.floor(liveClock.time + (liveClock.isPlaying ? ageSec : 0));
                if (liveClock.duration > 1) {
                    startSec = Math.min(Math.floor(liveClock.duration - 1), startSec);
                }
            } else if (typeof watchParty?.currentTime === 'number') {
                startSec = Math.floor(watchParty.currentTime);
            }
            const bridgeParams = new URLSearchParams({
                v: ytVideoId,
                autoplay: watchParty?.isPlaying ? '1' : '0',
                mute: '1',
            });
            if (startSec > 1) bridgeParams.set('start', String(startSec));
            const origin = (typeof window !== 'undefined' && window.location?.origin?.startsWith('http'))
                ? window.location.origin
                : 'https://oxypace.com.tr';
            ytMirrorSrcRef.current = {
                key,
                src: `${origin}/yt-pip-frame.html?${bridgeParams.toString()}`,
            };
        }
        ytMirrorSrc = ytMirrorSrcRef.current.src;
    }

    return (
        <div
            className="pip-media-card"
            onMouseDown={(e) => e.stopPropagation()}
        >
            <div className="pip-media-viewport">
                {isDocumentPiPActive ? (
                    <>
                        {renderMode === 'yt-mirror' && ytMirrorSrc && (
                            <iframe
                                ref={ytMirrorIframeRef}
                                key={`pip-yt-mirror-${ytVideoId}`}
                                src={ytMirrorSrc}
                                className="pip-media-mirror-video"
                                style={{ border: 0, width: '100%', height: '100%', pointerEvents: 'none', display: 'block', background: '#000' }}
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                referrerPolicy="strict-origin-when-cross-origin"
                                title={mediaTitle}
                            />
                        )}
                        {renderMode === 'mirror' && (
                            <video
                                ref={bindCapturedStreamToMirrorEl}
                                className="pip-media-mirror-video"
                                autoPlay
                                playsInline
                                muted
                            />
                        )}
                        {renderMode === 'direct-video-mirror' && directMirrorSrc && (
                            <video
                                ref={directMirrorVideoRef}
                                src={directMirrorSrc}
                                className="pip-media-mirror-video"
                                autoPlay
                                playsInline
                                muted
                                onLoadedMetadata={(e) => {
                                    const dm = e.currentTarget;
                                    const srcVideo = findActiveWatchPartyVideo();
                                    if (srcVideo && Number.isFinite(srcVideo.currentTime)) {
                                        try {
                                            const maxT = Number.isFinite(dm.duration) && dm.duration > 0.2 ? dm.duration - 0.1 : srcVideo.currentTime;
                                            dm.currentTime = Math.max(0, Math.min(maxT, srcVideo.currentTime));
                                        } catch (_) {}
                                    }
                                    if (srcVideo && !srcVideo.paused && !srcVideo.ended) {
                                        dm.play().catch(() => {});
                                    }
                                }}
                            />
                        )}
                        {renderMode === 'audio-only' && (
                            <div className="pip-media-loading">
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                    {sourceMeta?.renderIcon?.(15)}
                                    <span>Canlı Medya Oynatılıyor</span>
                                </span>
                            </div>
                        )}
                        {renderMode === 'checking' && (
                            <div className="pip-media-loading">Medya bağlanıyor...</div>
                        )}
                    </>
                ) : (
                    <div
                        id="pip-watch-party-slot"
                        className="pip-media-slot"
                        data-obscured={isPopoverOpen ? 'true' : 'false'}
                    />
                )}
            </div>

            <div className="pip-media-card-bar">
                <div className="pip-media-title-wrap" title={`${sourceMeta?.label || 'Medya'} • ${mediaTitle}`}>
                    <span className="pip-media-source-logo" title={sourceMeta?.label || 'Canlı Medya'}>
                        {sourceMeta?.renderIcon?.(13)}
                    </span>
                    <span className="pip-media-title-text">{mediaTitle}</span>
                </div>
                <div className="pip-media-bar-actions">
                    <div
                        ref={volumeWrapRef}
                        className={`pip-media-volume-inline ${isVolumeSliderOpen ? 'open' : ''}`}
                        onMouseEnter={() => {
                            if (isVolumeSliderOpen && volumeCloseTimerRef.current) {
                                clearTimeout(volumeCloseTimerRef.current);
                            }
                        }}
                        onMouseLeave={() => {
                            if (isVolumeSliderOpen) scheduleVolumeClose();
                        }}
                    >
                        {isVolumeSliderOpen && (
                            <div
                                ref={volumeTrackRef}
                                className="pip-media-vol-hitarea"
                                role="slider"
                                aria-label="Medya Ses Düzeyi"
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={Math.round(effectiveVolume * 100)}
                                onClick={(e) => e.stopPropagation()}
                                onPointerDown={(e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    isDraggingVolRef.current = true;
                                    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
                                    updateVolumeFromClientX(e.clientX);
                                    if (volumeCloseTimerRef.current) clearTimeout(volumeCloseTimerRef.current);
                                }}
                                onPointerMove={(e) => {
                                    if (!isDraggingVolRef.current) return;
                                    e.stopPropagation();
                                    updateVolumeFromClientX(e.clientX);
                                }}
                                onPointerUp={(e) => {
                                    if (!isDraggingVolRef.current) return;
                                    e.stopPropagation();
                                    isDraggingVolRef.current = false;
                                    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) {}
                                    scheduleVolumeClose();
                                }}
                                onPointerCancel={() => {
                                    isDraggingVolRef.current = false;
                                    scheduleVolumeClose();
                                }}
                            >
                                <div className="pip-media-vol-line">
                                    <div
                                        className="pip-media-vol-fill"
                                        style={{ width: `${Math.round(effectiveVolume * 100)}%` }}
                                    />
                                    <div
                                        className="pip-media-vol-dot"
                                        style={{ left: `${Math.round(effectiveVolume * 100)}%` }}
                                    />
                                </div>
                            </div>
                        )}
                        <button
                            type="button"
                            className={`pip-media-action-btn ${isMuted || effectiveVolume === 0 ? 'is-muted' : ''} ${isVolumeSliderOpen ? 'is-open' : ''}`}
                            onClick={(e) => {
                                e.stopPropagation();
                                if (!isVolumeSliderOpen) {
                                    setIsVolumeSliderOpen(true);
                                    scheduleVolumeClose();
                                } else {
                                    onToggleMute();
                                    scheduleVolumeClose();
                                }
                            }}
                            title={
                                !isVolumeSliderOpen
                                    ? 'Medya Ses Düzeyi'
                                    : (isMuted || effectiveVolume === 0)
                                        ? 'Medya Sesini Aç'
                                        : 'Medyayı Sustur'
                            }
                        >
                            {isMuted || effectiveVolume === 0 ? <VolumeX size={12} /> : <Volume2 size={12} />}
                        </button>
                    </div>
                    <button
                        type="button"
                        className="pip-media-action-btn"
                        onClick={(e) => {
                            e.stopPropagation();
                            setIsVolumeSliderOpen(false);
                            onHide();
                        }}
                        title="Medyayı Gizle"
                    >
                        <EyeOff size={12} />
                    </button>
                </div>
            </div>
        </div>
    );
});

const DEFAULT_PIP_WIDTH = 280;
const MAX_AUTO_VISIBLE_FRAMES = 4;

const getMaxPipInnerHeight = (isInPageFloating = false) => {
    if (typeof window === 'undefined') return 760;
    if (isInPageFloating) {
        return Math.max(220, window.innerHeight - 40);
    }
    const screenAvail = window.screen?.availHeight || window.innerHeight || 900;
    return Math.max(240, screenAvail - 48);
};

const computePipCardHeight = (innerWidth) => {
    return Math.round(Math.max(152, Math.min(420, 42 + 0.42 * innerWidth)));
};

const computePipMediaCardHeight = (innerWidth) => {
    const viewportH = Math.round(Math.max(146, Math.min(440, 24 + 0.48 * innerWidth)));
    return viewportH + 30; // 28px media bar + 2px border
};

const computePipTargetHeight = ({
    width = DEFAULT_PIP_WIDTH,
    cardCount = 1,
    hasVisibleMedia = false,
    isInPageFloating = false,
}) => {
    const innerWidth = Math.max(220, width - 20);
    const totalRequestedFrames = Math.max(0, cardCount) + (hasVisibleMedia ? 1 : 0);
    const cappedTotalFrames = Math.min(totalRequestedFrames, MAX_AUTO_VISIBLE_FRAMES);
    const safeCards = hasVisibleMedia
        ? Math.max(0, cappedTotalFrames - 1)
        : cappedTotalFrames;

    const topPad = isInPageFloating && hasVisibleMedia ? 44 : 10;
    const bottomPad = 10;
    const gap = 8;
    const cardH = computePipCardHeight(innerWidth);
    const mediaH = hasVisibleMedia ? computePipMediaCardHeight(innerWidth) : 0;

    let contentH = 0;
    if (hasVisibleMedia) {
        contentH += mediaH;
        if (safeCards > 0) contentH += gap;
    }
    if (safeCards > 0) {
        contentH += safeCards * cardH + Math.max(0, safeCards - 1) * gap;
    } else if (!hasVisibleMedia) {
        contentH += 152;
    }

    const rawHeight = topPad + contentH + bottomPad + 4;
    const maxAvail = getMaxPipInnerHeight(isInPageFloating);

    return Math.max(176, Math.min(rawHeight, maxAvail));
};

const GlobalVideoPIP = () => {
    const { user } = useAuth();
    const {
        activeRoom,
        connectionState,
        participants,
        localState,
        watchParty,
        watchStopVoteStatus,
        sendWatchStopVote,
        sendWatchStopCancel,
        socket,
        toggleMicrophone,
        toggleCamera,
        toggleScreenShare,
        disconnectFromChannel,
        toggleDeafen,
        chatMessages,
        sendChatMessage,
        userVolume,
        setUserVolume
    } = useVoice();

    const location = useLocation();
    const navigate = useNavigate();

    const [isMinimized, setIsMinimized] = useState(false);
    const [manualFocusId, setManualFocusId] = useState(null);
    const [floatingSize, setFloatingSize] = useState(() => ({
        width: DEFAULT_PIP_WIDTH,
        height: 176,
    }));
    const [isResizingFloating, setIsResizingFloating] = useState(false);
    const [pendingDocPipExpand, setPendingDocPipExpand] = useState(null);
    const [isApprovingWatchStop, setIsApprovingWatchStop] = useState(false);

    useEffect(() => {
        if (!watchStopVoteStatus) {
            setIsApprovingWatchStop(false);
        }
    }, [watchStopVoteStatus]);
    const [position, setPosition] = useState(() => {
        if (typeof window !== 'undefined' && window.innerWidth > 768) {
            return { x: Math.max(20, window.innerWidth - (DEFAULT_PIP_WIDTH + 24)), y: 84 };
        }
        return { x: 20, y: 80 };
    });
    const [showControls, setShowControls] = useState(true);
    const [isInNativePiP, setIsInNativePiP] = useState(false);
    const [pipContainer, setPipContainer] = useState(null);
    const [isDocumentPiPActive, setIsDocumentPiPActive] = useState(false);
    const [isFloatingActive, setIsFloatingActive] = useState(false);
    const [isDesktopViewport, setIsDesktopViewport] = useState(() =>
        typeof window !== 'undefined' ? window.innerWidth > 768 : false
    );
    const [isStageVisible, setIsStageVisible] = useState(true);

    // Popover states for right-top buttons in PiP
    const [isPipInviteOpen, setIsPipInviteOpen] = useState(false);
    const [isPipChatOpen, setIsPipChatOpen] = useState(false);
    const [isPipVolumeOpen, setIsPipVolumeOpen] = useState(false);
    const [chatInputText, setChatInputText] = useState('');
    const [hideSelfView, setHideSelfView] = useState(() => {
        try {
            return localStorage.getItem('pip_hide_self_view') === 'true';
        } catch (_) {
            return false;
        }
    });

    const toggleHideSelfView = () => {
        setHideSelfView((prev) => {
            const next = !prev;
            try {
                localStorage.setItem('pip_hide_self_view', String(next));
            } catch (_) {}
            return next;
        });
    };

    // Desktop Web live room Watch Party media visibility, volume & mute sync inside PiP
    const hasActiveWatchParty = Boolean(watchParty && watchParty.url);
    const mediaSourceMeta = React.useMemo(() => getMediaSourceMeta(watchParty), [watchParty?.url, watchParty?.isLive]);
    const [isPipMediaHidden, setIsPipMediaHidden] = useState(false);
    const [isWatchPartyMuted, setIsWatchPartyMuted] = useState(() => {
        try {
            return localStorage.getItem('watchPartyMuted') === 'true';
        } catch (_) {
            return false;
        }
    });
    const [watchPartyVolume, setWatchPartyVolume] = useState(() => {
        try {
            const saved = parseFloat(localStorage.getItem('watchPartyVolume'));
            return Number.isFinite(saved) ? Math.max(0, Math.min(1, saved)) : 0.5;
        } catch (_) {
            return 0.5;
        }
    });
    const lastNonZeroMediaVolRef = useRef(0.5);

    useEffect(() => {
        if (watchPartyVolume > 0) {
            lastNonZeroMediaVolRef.current = watchPartyVolume;
        }
    }, [watchPartyVolume]);

    useEffect(() => {
        if (!hasActiveWatchParty) {
            setIsPipMediaHidden(false);
        }
    }, [hasActiveWatchParty]);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const handleMutedChanged = (e) => {
            if (typeof e?.detail?.muted === 'boolean') {
                setIsWatchPartyMuted(e.detail.muted);
            }
            if (typeof e?.detail?.volume === 'number' && Number.isFinite(e.detail.volume)) {
                setWatchPartyVolume(Math.max(0, Math.min(1, e.detail.volume)));
            }
        };
        window.addEventListener('watchparty:muted-changed', handleMutedChanged);
        return () => window.removeEventListener('watchparty:muted-changed', handleMutedChanged);
    }, []);

    const handleChangeWatchPartyVolume = useCallback((nextVol) => {
        const clamped = Math.max(0, Math.min(1, nextVol));
        const nextMuted = clamped <= 0;
        setWatchPartyVolume(clamped);
        setIsWatchPartyMuted(nextMuted);
        try {
            window.dispatchEvent(new CustomEvent('watchparty:set-volume', {
                detail: { volume: clamped, muted: nextMuted }
            }));
        } catch (_) {}
    }, []);

    const toggleWatchPartyMute = useCallback(() => {
        setIsWatchPartyMuted((prevMuted) => {
            const nextMuted = !prevMuted;
            if (!nextMuted && watchPartyVolume <= 0) {
                const restoreVol = lastNonZeroMediaVolRef.current > 0 ? lastNonZeroMediaVolRef.current : 0.5;
                setWatchPartyVolume(restoreVol);
                try {
                    window.dispatchEvent(new CustomEvent('watchparty:set-volume', {
                        detail: { volume: restoreVol, muted: false }
                    }));
                } catch (_) {}
            } else {
                try {
                    window.dispatchEvent(new CustomEvent('watchparty:set-muted', { detail: { muted: nextMuted } }));
                } catch (_) {}
            }
            return nextMuted;
        });
    }, [watchPartyVolume]);

    const togglePipMediaHidden = useCallback(() => {
        setIsPipMediaHidden((prev) => !prev);
    }, []);

    // Custom participant reordering state
    const [customOrder, setCustomOrder] = useState([]);

    const moveParticipant = (identity, direction) => {
        const currentIdentities = orderedParticipants.map(p => p.identity);
        const index = currentIdentities.indexOf(identity);
        if (index === -1) return;

        const targetIndex = direction === 'up' ? index - 1 : index + 1;
        if (targetIndex < 0 || targetIndex >= currentIdentities.length) return;

        const newOrder = [...currentIdentities];
        const [movedItem] = newOrder.splice(index, 1);
        newOrder.splice(targetIndex, 0, movedItem);
        setCustomOrder(newOrder);
    };

    const isNative = Capacitor.isNativePlatform();
    const isDesktopWeb = !isNative && isDesktopViewport;
    const activeChannelId = activeRoom?.channelId ? String(activeRoom.channelId) : '';
    const activeChannelName = activeRoom?.channelName || 'Oxypace Canlı Oda';
    const currentLocationKey = `${location.pathname}${location.search}`;

    const autoOpenedFloatingRef = useRef(false);
    const autoOpenedDocPiPRef = useRef(false);
    const autoOpenedHtmlVideoPiPRef = useRef(false);
    const isOpeningDocPiPRef = useRef(false);
    const dismissedLocationRef = useRef(null);
    const currentLocationKeyRef = useRef(currentLocationKey);
    currentLocationKeyRef.current = currentLocationKey;
    const isStageVisibleRef = useRef(true);
    const wasDraggedRef = useRef(false);
    const tabReturnCloseTimerRef = useRef(null);
    const autoPipCarrierVideoRef = useRef(null);

    // Total real human participants in the room (for accurate header subtitle even when self-view is hidden)
    const totalRoomParticipantCount = React.useMemo(() => {
        return (participants || []).filter((p) => p && !String(p.identity || '').endsWith('-screen')).length;
    }, [participants]);

    // Mobile: hide self camera. Desktop web: honor user's `hideSelfView` preference (still preserving screen-share cards).
    const orderedParticipants = React.useMemo(() => {
        const list = (participants || []).filter((p) => {
            if (!p) return false;
            const isScreenCard = !!(p.isScreenSharing && String(p.identity || '').endsWith('-screen'));
            if (isNative && p.isLocal && !isScreenCard) return false;
            if (!isNative && hideSelfView && p.isLocal && !isScreenCard) return false;
            return true;
        });
        if (!customOrder || customOrder.length === 0) return list;
        const copy = [...list];
        return copy.sort((a, b) => {
            const indexA = customOrder.indexOf(a.identity);
            const indexB = customOrder.indexOf(b.identity);
            if (indexA !== -1 && indexB !== -1) return indexA - indexB;
            if (indexA !== -1) return -1;
            if (indexB !== -1) return 1;
            return 0;
        });
    }, [participants, customOrder, isNative, hideSelfView]);

    // Member invite & search states
    const [portalMembers, setPortalMembers] = useState([]);
    const [inviteSearchQuery, setInviteSearchQuery] = useState('');
    const [loadingMembers, setLoadingMembers] = useState(false);

    // Room-wide synchronized invite countdowns (30s invite + 10m decline block)
    const { getInviteState, sendInvite: handleSendDirectInvite, inviteNotice } = useRoomInviteStates(
        activeRoom?.portalId,
        activeRoom?.channelId,
        isPipInviteOpen
    );

    const isDragging = useRef(false);
    const isResizingRef = useRef(false);
    const userManuallyResizedRef = useRef(false);
    const pendingAutoResizeRef = useRef(false);
    const programmaticResizeUntilRef = useRef(0);
    const lastProgrammaticDocSizeRef = useRef({ width: DEFAULT_PIP_WIDTH, height: 176 });
    const resizeStartRef = useRef({ x: 0, y: 0, width: DEFAULT_PIP_WIDTH, height: 176 });
    const dragStart = useRef({ x: 0, y: 0 });
    const startPosition = useRef({ x: 0, y: 0 });
    const startTime = useRef(0);
    const controlsTimeout = useRef(null);
    const pipWindowRef = useRef(null);
    const floatingSizeRef = useRef(floatingSize);
    floatingSizeRef.current = floatingSize;
    const hasVisibleMediaRef = useRef(false);
    hasVisibleMediaRef.current = !isNative && hasActiveWatchParty && !isPipMediaHidden;
    const initialCardCountRef = useRef(1);
    initialCardCountRef.current = orderedParticipants.length;

    const isConnected = !!activeRoom;

    // Fetch portal members for direct invitation when invite popover opens
    useEffect(() => {
        if (isPipInviteOpen && activeRoom?.portalId) {
            setLoadingMembers(true);
            axios.get(`/api/portals/${activeRoom.portalId}`)
                .then(res => {
                    const rawMembers = res.data?.members || res.data?.portal?.members || [];
                    const currentUserId = user?._id?.toString();
                    // Handle both populated user objects and raw member objects
                    const extracted = rawMembers.map(m => m.user || m).filter(u => u && (u._id?.toString() !== currentUserId && u.id?.toString() !== currentUserId));
                    setPortalMembers(extracted);
                })
                .catch(err => console.error("[PiP Invite] Fetch members error:", err))
                .finally(() => setLoadingMembers(false));
        }
    }, [isPipInviteOpen, activeRoom?.portalId, user]);

    const copyStylesToDocument = (targetDoc) => {
        [...document.styleSheets].forEach((styleSheet) => {
            try {
                if (styleSheet.cssRules) {
                    const newStyle = targetDoc.createElement('style');
                    const cssRules = [...styleSheet.cssRules].map((rule) => rule.cssText).join('');
                    newStyle.textContent = cssRules;
                    targetDoc.head.appendChild(newStyle);
                }
            } catch (e) {
                if (styleSheet.href) {
                    const link = targetDoc.createElement('link');
                    link.rel = 'stylesheet';
                    link.href = styleSheet.href;
                    targetDoc.head.appendChild(link);
                }
            }
        });
    };

    const getLiveDocPiPWindow = () => {
        if (typeof window === 'undefined') return null;
        const win = window.documentPictureInPicture?.window || pipWindowRef.current;
        if (win && !win.closed) return win;
        return null;
    };

    const cleanupDocPiPState = useCallback(() => {
        pipWindowRef.current = null;
        isOpeningDocPiPRef.current = false;
        autoOpenedDocPiPRef.current = false;
        userManuallyResizedRef.current = false;
        pendingAutoResizeRef.current = false;
        setPendingDocPipExpand(null);
        if (typeof window !== 'undefined') {
            window.__oxypaceDocPipMediaSlot = null;
            window.__oxypaceDocPipMediaMirrorActive = false;
            notifyPipMediaSlotChange();
        }
        setPipContainer(null);
        setIsDocumentPiPActive(false);
    }, []);

    // Attempts to resize an open Document PiP window vertically to fit up to MAX_AUTO_VISIBLE_CARDS.
    // Note: Chromium requires a user gesture inside pipWin for resizeTo(); when triggered by a remote
    // participant joining over WebSocket (no gesture), we surface a compact 1-click expand pill.
    const applyDocPipTargetResize = useCallback(({ cardCount, hasVisibleMedia, fromUserGesture = false }) => {
        const pipWin = getLiveDocPiPWindow();
        if (!pipWin) {
            setPendingDocPipExpand(null);
            return false;
        }
        if (userManuallyResizedRef.current && !fromUserGesture) {
            setPendingDocPipExpand(null);
            return false;
        }

        const currentInnerW = Math.max(240, pipWin.innerWidth || DEFAULT_PIP_WIDTH);
        const currentInnerH = pipWin.innerHeight || 0;
        const targetInnerH = computePipTargetHeight({
            width: currentInnerW,
            cardCount,
            hasVisibleMedia,
            isInPageFloating: false,
        });

        if (Math.abs(currentInnerH - targetInnerH) <= 10) {
            pendingAutoResizeRef.current = false;
            setPendingDocPipExpand(null);
            return true;
        }

        const chromeW = Math.max(0, (pipWin.outerWidth || currentInnerW) - currentInnerW);
        const chromeH = Math.max(0, (pipWin.outerHeight || currentInnerH) - currentInnerH);
        programmaticResizeUntilRef.current = Date.now() + 650;
        lastProgrammaticDocSizeRef.current = { width: currentInnerW, height: targetInnerH };

        let threw = false;
        try {
            pipWin.resizeTo(
                Math.round(currentInnerW + chromeW),
                Math.round(targetInnerH + chromeH)
            );
        } catch (_) {
            threw = true;
        }

        const checkAfter = () => {
            if (pipWin.closed) return;
            const afterH = pipWin.innerHeight || 0;
            if (!threw && Math.abs(afterH - targetInnerH) <= 22) {
                lastProgrammaticDocSizeRef.current = { width: pipWin.innerWidth || currentInnerW, height: afterH };
                pendingAutoResizeRef.current = false;
                setPendingDocPipExpand(null);
                return;
            }
            // Chrome blocked silent resizeTo() without a user gesture:
            // mark pending so the next real click inside pipWin applies the target height immediately,
            // and if new participants are clipped below, surface a 1-click expand pill.
            pendingAutoResizeRef.current = true;
            if (targetInnerH > afterH + 24) {
                const innerW = Math.max(220, currentInnerW - 20);
                const totalFrames = Math.min(cardCount + (hasVisibleMedia ? 1 : 0), MAX_AUTO_VISIBLE_FRAMES);
                const cardH = computePipCardHeight(innerW);
                const mediaH = hasVisibleMedia ? computePipMediaCardHeight(innerW) + 8 : 0;
                const fitCards = Math.max(0, Math.floor((afterH - 20 - mediaH + 8) / (cardH + 8)));
                const targetCards = hasVisibleMedia ? Math.max(0, totalFrames - 1) : totalFrames;
                const hiddenCount = Math.max(1, targetCards - fitCards);
                setPendingDocPipExpand({ targetHeight: targetInnerH, hiddenCount });
            } else {
                setPendingDocPipExpand(null);
            }
        };

        setTimeout(checkAfter, 80);
        return !threw;
    }, []);

    const openDocumentPiPWindow = useCallback(async ({ autoOpened = false } = {}) => {
        if (typeof window === 'undefined' || !('documentPictureInPicture' in window)) return false;
        if (isOpeningDocPiPRef.current) return true;

        const existingWin = getLiveDocPiPWindow();
        if (existingWin) {
            pipWindowRef.current = existingWin;
            return true;
        }

        isOpeningDocPiPRef.current = true;
        try {
            const initWidth = DEFAULT_PIP_WIDTH;
            const initHeight = computePipTargetHeight({
                width: initWidth,
                cardCount: initialCardCountRef.current,
                hasVisibleMedia: hasVisibleMediaRef.current,
                isInPageFloating: false,
            });
            userManuallyResizedRef.current = false;
            programmaticResizeUntilRef.current = Date.now() + 700;
            lastProgrammaticDocSizeRef.current = { width: initWidth, height: initHeight };

            const pipWin = await window.documentPictureInPicture.requestWindow({
                width: initWidth,
                height: initHeight,
                preferInitialWindowPlacement: true,
            });

            pipWindowRef.current = pipWin;
            autoOpenedDocPiPRef.current = Boolean(autoOpened);
            const activeTheme = document.documentElement.getAttribute('data-theme');
            if (activeTheme) {
                pipWin.document.documentElement.setAttribute('data-theme', activeTheme);
            }
            copyStylesToDocument(pipWin.document);

            setTimeout(() => {
                if (!pipWin.closed) {
                    lastProgrammaticDocSizeRef.current = {
                        width: pipWin.innerWidth || initWidth,
                        height: pipWin.innerHeight || initHeight,
                    };
                }
            }, 220);

            const handleDocPipResize = () => {
                if (pipWin.closed) return;
                const w = pipWin.innerWidth || 0;
                const h = pipWin.innerHeight || 0;
                if (Date.now() < programmaticResizeUntilRef.current) {
                    lastProgrammaticDocSizeRef.current = { width: w, height: h };
                    return;
                }
                const prev = lastProgrammaticDocSizeRef.current;
                if (Math.abs(w - prev.width) > 10 || Math.abs(h - prev.height) > 10) {
                    userManuallyResizedRef.current = true;
                    pendingAutoResizeRef.current = false;
                    setPendingDocPipExpand(null);
                }
            };
            pipWin.addEventListener('resize', handleDocPipResize);

            // On any genuine user click inside Document PiP while a resize is pending,
            // seamlessly apply the target vertical height using Chrome's real user activation.
            const handleDocPipTrustedClick = (ev) => {
                if (!ev?.isTrusted) return;
                if (!pendingAutoResizeRef.current || userManuallyResizedRef.current) return;
                pendingAutoResizeRef.current = false;
                applyDocPipTargetResize({
                    cardCount: initialCardCountRef.current,
                    hasVisibleMedia: hasVisibleMediaRef.current,
                    fromUserGesture: true,
                });
            };
            pipWin.document.addEventListener('click', handleDocPipTrustedClick, true);

            pipWin.addEventListener(
                'pagehide',
                () => {
                    pipWin.removeEventListener('resize', handleDocPipResize);
                    try { pipWin.document.removeEventListener('click', handleDocPipTrustedClick, true); } catch (_) {}
                    cleanupDocPiPState();
                },
                { once: true }
            );

            const container = pipWin.document.createElement('div');
            container.id = 'pip-portal-root';
            container.style.width = '100%';
            container.style.height = '100%';
            pipWin.document.body.appendChild(container);
            pipWin.document.body.style.margin = '0';
            pipWin.document.body.style.overflow = 'hidden';
            pipWin.document.body.style.backgroundColor = '#070a12';

            setPipContainer(container);
            setIsDocumentPiPActive(true);
            return true;
        } catch (err) {
            if (!autoOpened) {
                console.error('[DocumentPiP] Failed to open window:', err);
            }
            return false;
        } finally {
            isOpeningDocPiPRef.current = false;
        }
    }, [cleanupDocPiPState, applyDocPipTargetResize]);

    // Fallback for desktop browsers without Document PiP (e.g. Safari/Firefox)
    const openHtmlVideoPiPFallback = useCallback(async () => {
        if (typeof document === 'undefined' || !document.pictureInPictureEnabled || document.pictureInPictureElement) {
            return false;
        }
        try {
            const videos = Array.from(document.querySelectorAll('video')).filter((v) => {
                if (!v || v.disablePictureInPicture || v.dataset.autopipCarrier === 'true') return false;
                const stream = v.srcObject;
                const hasLiveVideo =
                    stream && typeof stream.getVideoTracks === 'function'
                        ? stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled)
                        : v.readyState >= 2 && v.videoWidth > 0;
                return hasLiveVideo && v.videoWidth > 0 && v.videoHeight > 0;
            });
            const best = videos.find((v) => v.closest('.vc-card.speaking, .pip-participant-card.speaking')) || videos[0];
            if (!best) return false;
            await best.requestPictureInPicture();
            autoOpenedHtmlVideoPiPRef.current = true;
            return true;
        } catch (_) {
            return false;
        }
    }, []);

    // Track desktop viewport width & keep floating PiP clamped inside viewport on resize
    useEffect(() => {
        if (isNative || typeof window === 'undefined') return;
        const handleResize = () => {
            const desktop = window.innerWidth > 768;
            setIsDesktopViewport(desktop);
            setPosition((prev) => ({
                x: Math.max(10, Math.min(window.innerWidth - 290, prev.x)),
                y: Math.max(10, Math.min(window.innerHeight - 120, prev.y)),
            }));
        };
        window.addEventListener('resize', handleResize, { passive: true });
        return () => window.removeEventListener('resize', handleResize);
    }, [isNative]);

    // Self-healing DOM-authoritative live room stage visibility check.
    // Never trusts stale ref-counts when the stage element is not actually in the DOM.
    const computeStageVisibleNow = useCallback((channelIdStr) => {
        if (!channelIdStr || typeof document === 'undefined') return true;
        const stageEl = document.querySelector(`[data-voice-stage-channel="${channelIdStr}"]`);
        if (!stageEl) return false;
        const style = window.getComputedStyle(stageEl);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
            return false;
        }
        const rect = stageEl.getBoundingClientRect();
        return (
            rect.width > 40 &&
            rect.height > 40 &&
            rect.bottom > 20 &&
            rect.top < window.innerHeight - 20 &&
            rect.right > 20 &&
            rect.left < window.innerWidth - 20
        );
    }, []);

    // Subscribe to live room stage visibility (mount/unmount + IntersectionObserver + route changes + periodic DOM check)
    useEffect(() => {
        if (!isConnected || !activeChannelId) {
            setIsStageVisible(true);
            isStageVisibleRef.current = true;
            return;
        }
        const syncStage = () => {
            const vis = computeStageVisibleNow(activeChannelId);
            setIsStageVisible(vis);
            isStageVisibleRef.current = vis;
        };

        syncStage();
        const rafId = requestAnimationFrame(syncStage);
        const settleTimer = setTimeout(syncStage, 120);
        const pollTimer = isDesktopWeb ? setInterval(syncStage, 400) : null;
        const unsub = subscribeVoiceStageVisibility(syncStage);

        return () => {
            cancelAnimationFrame(rafId);
            clearTimeout(settleTimer);
            if (pollTimer) clearInterval(pollTimer);
            unsub();
        };
    }, [isDesktopWeb, isConnected, activeChannelId, currentLocationKey, computeStageVisibleNow]);

    // Desktop Web Auto-PiP Media Session Carrier:
    // Keeps a lightweight 240x140 1fps canvas video + sub-audible 20Hz audio track playing
    // inside a hidden top-level <video> element while connected to ANY live room (even alone
    // or with mic/camera off) so Chrome's Auto-PiP engine recognizes the room as continuously eligible.
    useEffect(() => {
        if (!isDesktopWeb || !isConnected || !activeChannelId || typeof document === 'undefined') return;

        let cancelled = false;
        let audioCtx = null;
        let osc = null;
        let drawTimer = null;
        let videoTrack = null;
        let audioTrack = null;
        let carrierVideo = null;

        try {
            const canvas = document.createElement('canvas');
            canvas.width = 240;
            canvas.height = 140;
            const ctx = canvas.getContext('2d');
            let frameTick = 0;
            const drawFrame = () => {
                if (!ctx) return;
                frameTick = (frameTick + 1) % 2;
                ctx.fillStyle = frameTick === 0 ? '#070a12' : '#080b14';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
            };
            drawFrame();
            drawTimer = setInterval(drawFrame, 1000);

            const canvasStream = canvas.captureStream(1);
            videoTrack = canvasStream.getVideoTracks()[0] || null;

            const tracks = [];
            if (videoTrack) tracks.push(videoTrack);

            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
                audioCtx = new AudioCtx();
                if (audioCtx.state === 'suspended') {
                    audioCtx.resume().catch(() => {});
                }
                const dest = audioCtx.createMediaStreamDestination();
                osc = audioCtx.createOscillator();
                const gain = audioCtx.createGain();
                // 18Hz infrasonic carrier at -56 dB: completely inaudible to human ears & speakers,
                // while staying above Chromium's -65 dB WasRecentlyAudible threshold for Auto-PiP.
                osc.type = 'sine';
                osc.frequency.value = 18;
                gain.gain.value = 0.0015;
                osc.connect(gain);
                gain.connect(dest);
                osc.start();
                audioTrack = dest.stream.getAudioTracks()[0] || null;
                if (audioTrack) tracks.push(audioTrack);
            }

            carrierVideo = document.createElement('video');
            carrierVideo.dataset.autopipCarrier = 'true';
            carrierVideo.autoplay = true;
            carrierVideo.playsInline = true;
            carrierVideo.autoPictureInPicture = true;
            carrierVideo.muted = false;
            carrierVideo.volume = 1.0;
            carrierVideo.style.cssText =
                'position:fixed;bottom:0;right:0;width:240px;height:140px;opacity:0.001;pointer-events:none;z-index:-1;';
            carrierVideo.srcObject = new MediaStream(tracks);
            document.body.appendChild(carrierVideo);
            autoPipCarrierVideoRef.current = carrierVideo;

            const tryPlayCarrier = () => {
                if (cancelled || !carrierVideo) return;
                if (audioCtx && audioCtx.state === 'suspended') {
                    audioCtx.resume().catch(() => {});
                }
                carrierVideo.play().catch(() => {});
            };
            tryPlayCarrier();

            const unlockOnGesture = () => tryPlayCarrier();
            window.addEventListener('pointerdown', unlockOnGesture, { passive: true });
            window.addEventListener('keydown', unlockOnGesture, { passive: true });

            return () => {
                cancelled = true;
                window.removeEventListener('pointerdown', unlockOnGesture);
                window.removeEventListener('keydown', unlockOnGesture);
                if (drawTimer) clearInterval(drawTimer);
                try { osc?.stop(); } catch (_) {}
                try { audioCtx?.close(); } catch (_) {}
                try { videoTrack?.stop(); } catch (_) {}
                try { audioTrack?.stop(); } catch (_) {}
                try {
                    if (carrierVideo) {
                        carrierVideo.pause();
                        carrierVideo.srcObject = null;
                        carrierVideo.remove();
                    }
                } catch (_) {}
                autoPipCarrierVideoRef.current = null;
            };
        } catch (_) {
            return undefined;
        }
    }, [isDesktopWeb, isConnected, activeChannelId]);

    // Desktop Web Auto-Float on In-Site Navigation / Channel Switch / Stage Obscured
    // Works regardless of participant count (1 or more) and regardless of mic/camera state.
    useEffect(() => {
        if (!isDesktopWeb || !isConnected || !activeChannelId) return;

        if (isStageVisible) {
            dismissedLocationRef.current = null;
            if (autoOpenedFloatingRef.current) {
                autoOpenedFloatingRef.current = false;
                setIsFloatingActive(false);
                setIsMinimized(false);
            }
            if (
                autoOpenedDocPiPRef.current &&
                typeof document !== 'undefined' &&
                document.visibilityState === 'visible'
            ) {
                const liveWin = getLiveDocPiPWindow();
                if (liveWin) {
                    try { liveWin.close(); } catch (_) {}
                }
                cleanupDocPiPState();
            }
            return;
        }

        // Stage is NOT visible (navigated to another page, channel, portal, or obscured)
        if (dismissedLocationRef.current === currentLocationKey) return;
        if (isDocumentPiPActive || getLiveDocPiPWindow()) return;

        // First: try opening the EXACT SAME OS-level Document PiP window synchronously
        // while the navigation click's transient user activation is active!
        const tryOpenForAwayPage = async () => {
            if (
                computeStageVisibleNow(activeChannelId) ||
                dismissedLocationRef.current === currentLocationKeyRef.current ||
                getLiveDocPiPWindow()
            ) {
                return;
            }

            if (
                'documentPictureInPicture' in window &&
                typeof navigator !== 'undefined' &&
                navigator.userActivation?.isActive
            ) {
                const openedDoc = await openDocumentPiPWindow({ autoOpened: true });
                if (openedDoc) return;
            }

            // Fallback when Document PiP is unsupported or navigation had no click gesture (e.g. Back button)
            const initW = DEFAULT_PIP_WIDTH;
            const initH = computePipTargetHeight({
                width: initW,
                cardCount: initialCardCountRef.current,
                hasVisibleMedia: hasVisibleMediaRef.current,
                isInPageFloating: true,
            });
            autoOpenedFloatingRef.current = true;
            setIsMinimized(false);
            setFloatingSize({ width: initW, height: initH });
            setPosition((prev) => ({
                x: Math.max(16, Math.min(window.innerWidth - (initW + 24), prev.x)),
                y: Math.max(72, Math.min(window.innerHeight - (initH + 24), prev.y)),
            }));
            setIsFloatingActive(true);
        };

        // Run immediately if user clicked to navigate away (preserves user activation for Document PiP),
        // with a quick 40ms fallback check for async route transitions.
        if (typeof navigator !== 'undefined' && navigator.userActivation?.isActive) {
            tryOpenForAwayPage();
            return undefined;
        }

        const timer = setTimeout(() => {
            tryOpenForAwayPage();
        }, 40);

        return () => clearTimeout(timer);
    }, [
        isDesktopWeb,
        isConnected,
        activeChannelId,
        isStageVisible,
        isDocumentPiPActive,
        currentLocationKey,
        computeStageVisibleNow,
        cleanupDocPiPState,
        openDocumentPiPWindow,
    ]);

    // Desktop Web Auto Picture-in-Picture on Browser Tab Switch / Chrome Minimize / App Switch
    // Works regardless of participant count (1 or more) and regardless of mic/camera state.
    useEffect(() => {
        if (!isDesktopWeb || !isConnected || !activeChannelId) return;

        const isAutoPiPSuppressed = () => {
            if (typeof window === 'undefined') return false;
            if (window.__oxypaceScreenSharePicking) return true;
            if (window.__oxypaceSuppressAutoPiPUntil && Date.now() < window.__oxypaceSuppressAutoPiPUntil) {
                return true;
            }
            return false;
        };

        const armMediaSessionAutoPiP = () => {
            if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return false;
            try {
                if (typeof window.MediaMetadata === 'function') {
                    navigator.mediaSession.metadata = new window.MediaMetadata({
                        title: activeChannelName,
                        artist: 'Oxypace Görüntülü Sohbet',
                    });
                }
                navigator.mediaSession.playbackState = 'playing';
                navigator.mediaSession.setActionHandler('enterpictureinpicture', async () => {
                    if (isAutoPiPSuppressed()) return;
                    if (tabReturnCloseTimerRef.current) {
                        clearTimeout(tabReturnCloseTimerRef.current);
                        tabReturnCloseTimerRef.current = null;
                    }
                    const openedDoc = await openDocumentPiPWindow({ autoOpened: true });
                    if (!openedDoc) {
                        await openHtmlVideoPiPFallback();
                    }
                });
                return true;
            } catch (_) {
                return false;
            }
        };

        const mediaSessionRegistered = armMediaSessionAutoPiP();

        const triggerBackgroundPiPIfActiveGesture = () => {
            if (isAutoPiPSuppressed()) return;
            if (getLiveDocPiPWindow() || isOpeningDocPiPRef.current) return;
            // When user minimizes Chrome or switches to another OS app shortly after interacting
            // with Oxypace (without switching tabs), open Document PiP immediately using active gesture.
            if (
                'documentPictureInPicture' in window &&
                typeof navigator !== 'undefined' &&
                navigator.userActivation?.isActive
            ) {
                openDocumentPiPWindow({ autoOpened: true });
            }
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'hidden') {
                if (tabReturnCloseTimerRef.current) {
                    clearTimeout(tabReturnCloseTimerRef.current);
                    tabReturnCloseTimerRef.current = null;
                }
                triggerBackgroundPiPIfActiveGesture();
                return;
            }

            if (document.visibilityState === 'visible') {
                if (!isAutoPiPSuppressed()) {
                    armMediaSessionAutoPiP();
                }

                if (tabReturnCloseTimerRef.current) clearTimeout(tabReturnCloseTimerRef.current);
                tabReturnCloseTimerRef.current = setTimeout(() => {
                    tabReturnCloseTimerRef.current = null;
                    if (document.visibilityState !== 'visible') return;

                    const liveWin = getLiveDocPiPWindow();
                    if (autoOpenedDocPiPRef.current && liveWin) {
                        if (computeStageVisibleNow(activeChannelId)) {
                            try {
                                liveWin.close();
                            } catch (_) {}
                            cleanupDocPiPState();
                        }
                    }

                    if (autoOpenedHtmlVideoPiPRef.current && document.pictureInPictureElement) {
                        autoOpenedHtmlVideoPiPRef.current = false;
                        document.exitPictureInPicture().catch(() => {});
                    }
                }, 250);
            }
        };

        // Direct Chrome-to-background (Alt+Tab / clicking desktop or another app without switching tabs)
        const handleWindowBlur = () => {
            if (isAutoPiPSuppressed()) return;
            // Defer 120ms to ensure focus did not simply move into an already-open Document PiP window,
            // an embedded iframe (e.g. YouTube player click), or Chrome's Screen Share picker dialog.
            setTimeout(() => {
                if (isAutoPiPSuppressed()) return;
                if (document.hasFocus()) return;
                if (document.activeElement && document.activeElement.tagName === 'IFRAME') return;
                if (getLiveDocPiPWindow()) return;
                triggerBackgroundPiPIfActiveGesture();
            }, 120);
        };

        const handleWindowFocus = () => {
            if (!isAutoPiPSuppressed()) {
                armMediaSessionAutoPiP();
            }
            if (tabReturnCloseTimerRef.current) clearTimeout(tabReturnCloseTimerRef.current);
            tabReturnCloseTimerRef.current = setTimeout(() => {
                tabReturnCloseTimerRef.current = null;
                if (!document.hasFocus() || document.visibilityState !== 'visible') return;
                const liveWin = getLiveDocPiPWindow();
                if (autoOpenedDocPiPRef.current && liveWin && computeStageVisibleNow(activeChannelId)) {
                    try {
                        liveWin.close();
                    } catch (_) {}
                    cleanupDocPiPState();
                }
            }, 250);
        };

        let suppressRearmTimer = null;

        const disarmAutoPiP = () => {
            if (autoPipCarrierVideoRef.current) {
                try { autoPipCarrierVideoRef.current.autoPictureInPicture = false; } catch (_) {}
            }
            if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
                try { navigator.mediaSession.setActionHandler('enterpictureinpicture', null); } catch (_) {}
            }
        };

        const rearmAutoPiP = () => {
            if (isAutoPiPSuppressed()) return;
            if (autoPipCarrierVideoRef.current) {
                try { autoPipCarrierVideoRef.current.autoPictureInPicture = true; } catch (_) {}
            }
            armMediaSessionAutoPiP();
        };

        const handleSuppressAutoPiPEvent = (e) => {
            const detail = e?.detail || {};
            if (suppressRearmTimer) {
                clearTimeout(suppressRearmTimer);
                suppressRearmTimer = null;
            }
            if (detail.active) {
                disarmAutoPiP();
            } else {
                const waitMs = typeof detail.graceMs === 'number' ? Math.max(0, detail.graceMs) : 2000;
                suppressRearmTimer = setTimeout(() => {
                    suppressRearmTimer = null;
                    rearmAutoPiP();
                }, waitMs);
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('blur', handleWindowBlur);
        window.addEventListener('focus', handleWindowFocus);
        window.addEventListener('oxypace:suppress-autopip', handleSuppressAutoPiPEvent);

        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener('blur', handleWindowBlur);
            window.removeEventListener('focus', handleWindowFocus);
            window.removeEventListener('oxypace:suppress-autopip', handleSuppressAutoPiPEvent);
            if (suppressRearmTimer) clearTimeout(suppressRearmTimer);
            if (tabReturnCloseTimerRef.current) {
                clearTimeout(tabReturnCloseTimerRef.current);
                tabReturnCloseTimerRef.current = null;
            }
            if (mediaSessionRegistered && 'mediaSession' in navigator) {
                try {
                    navigator.mediaSession.setActionHandler('enterpictureinpicture', null);
                    navigator.mediaSession.playbackState = 'none';
                } catch (_) {}
            }
        };
    }, [
        isDesktopWeb,
        isConnected,
        activeChannelId,
        activeChannelName,
        openDocumentPiPWindow,
        openHtmlVideoPiPFallback,
        cleanupDocPiPState,
        computeStageVisibleNow,
    ]);

    // Desktop Web Auto Vertical Expansion / Contraction:
    // Automatically shapes the floating PiP window vertically as participants join/leave
    // or live media is shown/hidden (up to MAX_AUTO_VISIBLE_CARDS = 5), while respecting manual resize.
    useEffect(() => {
        if (isNative || !isDesktopViewport) return;

        if (!isDocumentPiPActive && !isFloatingActive) {
            userManuallyResizedRef.current = false;
            setPendingDocPipExpand(null);
            return;
        }

        if (userManuallyResizedRef.current) return;

        const visibleMediaNow = Boolean(hasActiveWatchParty && !isPipMediaHidden);
        const visibleCardsNow = orderedParticipants.length;

        if (isDocumentPiPActive) {
            applyDocPipTargetResize({
                cardCount: visibleCardsNow,
                hasVisibleMedia: visibleMediaNow,
                fromUserGesture: false,
            });
            return;
        }

        if (isFloatingActive && !isMinimized) {
            const currentW = Math.max(240, floatingSizeRef.current.width || DEFAULT_PIP_WIDTH);
            const targetH = computePipTargetHeight({
                width: currentW,
                cardCount: visibleCardsNow,
                hasVisibleMedia: visibleMediaNow,
                isInPageFloating: true,
            });
            setFloatingSize((prev) => (prev.height === targetH ? prev : { ...prev, height: targetH }));
            setPosition((prev) => {
                const maxY = Math.max(10, window.innerHeight - targetH - 16);
                return prev.y > maxY ? { ...prev, y: maxY } : prev;
            });
        }
    }, [
        isNative,
        isDesktopViewport,
        isDocumentPiPActive,
        isFloatingActive,
        isMinimized,
        orderedParticipants.length,
        hasActiveWatchParty,
        isPipMediaHidden,
        applyDocPipTargetResize,
    ]);

    useEffect(() => {
        const handleManualPipTrigger = () => {
            dismissedLocationRef.current = null;
            autoOpenedFloatingRef.current = false;
            if ('documentPictureInPicture' in window) {
                openDocumentPiPWindow({ autoOpened: false });
            } else if (Capacitor.isNativePlatform()) {
                CallManager.enterPiP().catch(err => console.warn('[CallManager] enterPiP error:', err));
                setIsFloatingActive(prev => !prev);
            } else {
                setIsFloatingActive((prev) => {
                    if (!prev) {
                        const initW = DEFAULT_PIP_WIDTH;
                        const initH = computePipTargetHeight({
                            width: initW,
                            cardCount: initialCardCountRef.current,
                            hasVisibleMedia: hasVisibleMediaRef.current,
                            isInPageFloating: true,
                        });
                        setFloatingSize({ width: initW, height: initH });
                    }
                    return !prev;
                });
            }
        };

        window.addEventListener('triggerDocumentPiP', handleManualPipTrigger);
        return () => {
            window.removeEventListener('triggerDocumentPiP', handleManualPipTrigger);
        };
    }, [openDocumentPiPWindow]);

    useEffect(() => {
        if (!isConnected || !activeRoom) {
            const liveWin = getLiveDocPiPWindow();
            if (liveWin) {
                try { liveWin.close(); } catch (_) {}
            }
            cleanupDocPiPState();
            if (autoOpenedHtmlVideoPiPRef.current && typeof document !== 'undefined' && document.pictureInPictureElement) {
                document.exitPictureInPicture().catch(() => {});
            }
            autoOpenedFloatingRef.current = false;
            autoOpenedHtmlVideoPiPRef.current = false;
            dismissedLocationRef.current = null;
            setIsFloatingActive(false);
            setIsInNativePiP(false);
        }
    }, [isConnected, activeRoom, cleanupDocPiPState]);

    useEffect(() => {
        const handleCallEnded = () => {
            setIsFloatingActive(false);
            setIsInNativePiP(false);
            if (pipWindowRef.current) {
                pipWindowRef.current.close();
                pipWindowRef.current = null;
            }
        };
        window.addEventListener('oxypace:call_ended', handleCallEnded);
        window.addEventListener('oxypace:leave_call', handleCallEnded);
        return () => {
            window.removeEventListener('oxypace:call_ended', handleCallEnded);
            window.removeEventListener('oxypace:leave_call', handleCallEnded);
        };
    }, []);

    useEffect(() => {
        const handlePipChange = (e) => {
            if (e.detail && typeof e.detail.isInPiP !== 'undefined') {
                setIsInNativePiP(e.detail.isInPiP);
                if (e.detail.isInPiP) {
                    setIsMinimized(false);
                }
            }
        };
        window.addEventListener('pipModeChanged', handlePipChange);
        return () => window.removeEventListener('pipModeChanged', handlePipChange);
    }, []);

    const triggerControlsShow = () => {
        if (isInNativePiP) return;
        setShowControls(true);
        if (controlsTimeout.current) {
            clearTimeout(controlsTimeout.current);
        }
        controlsTimeout.current = setTimeout(() => {
            if (!isPipInviteOpen && !isPipChatOpen && !isPipVolumeOpen) {
                setShowControls(false);
            }
        }, 3000);
    };

    useEffect(() => {
        return () => {
            if (controlsTimeout.current) clearTimeout(controlsTimeout.current);
        };
    }, []);

    const shouldShow = isConnected && (
        (Capacitor.isNativePlatform() && isInNativePiP) || 
        isDocumentPiPActive ||
        isFloatingActive
    );

    if (!shouldShow) return null;

    const mainUser = orderedParticipants.find(p => p.isSpeaking) || orderedParticipants[0];

    const constrainPosition = (x, y) => {
        const activeW = isMinimized ? 80 : (!isNative && isDesktopViewport ? floatingSizeRef.current.width : 280);
        const activeH = isMinimized ? 80 : (!isNative && isDesktopViewport ? floatingSizeRef.current.height : 440);
        const minX = 10;
        const maxX = Math.max(minX, window.innerWidth - activeW - 10);
        const minY = 10;
        const maxY = Math.max(minY, window.innerHeight - activeH - 10);
        return {
            x: Math.max(minX, Math.min(maxX, x)),
            y: Math.max(minY, Math.min(maxY, y))
        };
    };

    const handleResizePointerDown = (e) => {
        if (isInNativePiP || isDocumentPiPActive || isMinimized || isNative) return;
        e.stopPropagation();
        e.preventDefault();
        isResizingRef.current = true;
        setIsResizingFloating(true);
        resizeStartRef.current = {
            x: e.clientX,
            y: e.clientY,
            width: floatingSizeRef.current.width,
            height: floatingSizeRef.current.height,
        };

        const handleResizeMove = (moveEvent) => {
            if (!isResizingRef.current) return;
            const dx = moveEvent.clientX - resizeStartRef.current.x;
            const dy = moveEvent.clientY - resizeStartRef.current.y;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                userManuallyResizedRef.current = true;
            }
            const maxW = Math.max(260, window.innerWidth - position.x - 16);
            const maxH = Math.max(176, window.innerHeight - position.y - 16);
            const nextW = Math.round(Math.max(240, Math.min(maxW, resizeStartRef.current.width + dx)));
            const nextH = Math.round(Math.max(168, Math.min(maxH, resizeStartRef.current.height + dy)));
            setFloatingSize({ width: nextW, height: nextH });
        };

        const handleResizeUp = () => {
            isResizingRef.current = false;
            setIsResizingFloating(false);
            document.removeEventListener('pointermove', handleResizeMove);
            document.removeEventListener('pointerup', handleResizeUp);
            document.removeEventListener('pointercancel', handleResizeUp);
        };

        document.addEventListener('pointermove', handleResizeMove);
        document.addEventListener('pointerup', handleResizeUp);
        document.addEventListener('pointercancel', handleResizeUp);
    };

    const handleMouseDown = (e) => {
        if (isInNativePiP || isDocumentPiPActive || isResizingRef.current) return;
        if (e.target.closest('.pip-controls') || e.target.closest('.pip-header-actions') || e.target.closest('.pip-popover') || e.target.closest('.pip-resize-handle')) return;
        isDragging.current = true;
        wasDraggedRef.current = false;
        startTime.current = Date.now();
        startPosition.current = { x: e.clientX, y: e.clientY };
        dragStart.current = { x: e.clientX - position.x, y: e.clientY - position.y };
        
        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);
    };

    const handleMouseMove = (e) => {
        if (!isDragging.current) return;
        if (Math.hypot(e.clientX - startPosition.current.x, e.clientY - startPosition.current.y) > 4) {
            wasDraggedRef.current = true;
        }
        const newX = e.clientX - dragStart.current.x;
        const newY = e.clientY - dragStart.current.y;
        setPosition(constrainPosition(newX, newY));
    };

    const handleMouseUp = () => {
        isDragging.current = false;
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
    };

    const handleTouchStart = (e) => {
        if (isInNativePiP) return;
        if (e.target.closest('.pip-controls') || e.target.closest('.pip-header-actions') || e.target.closest('.pip-popover')) return;
        isDragging.current = true;
        startTime.current = Date.now();
        const touch = e.touches[0];
        startPosition.current = { x: touch.clientX, y: touch.clientY };
        dragStart.current = { x: touch.clientX - position.x, y: touch.clientY - position.y };
        
        document.addEventListener('touchmove', handleTouchMove, { passive: false });
        document.addEventListener('touchend', handleTouchEnd);
    };

    const handleTouchMove = (e) => {
        if (!isDragging.current) return;
        e.preventDefault();
        const touch = e.touches[0];
        const newX = touch.clientX - dragStart.current.x;
        const newY = touch.clientY - dragStart.current.y;
        setPosition(constrainPosition(newX, newY));
    };

    const handleTouchEnd = () => {
        isDragging.current = false;
        document.removeEventListener('touchmove', handleTouchMove);
        document.removeEventListener('touchend', handleTouchEnd);
    };

    const windowStyle = (isInNativePiP || isDocumentPiPActive) ? {
        position: 'fixed',
        left: 0,
        top: 0,
        width: '100%',
        height: '100%',
        borderRadius: 0,
        border: 'none',
        background: '#070a12',
        zIndex: 99999
    } : (!isNative && isDesktopViewport && !isMinimized) ? {
        left: `${position.x}px`,
        top: `${position.y}px`,
        width: `${floatingSize.width}px`,
        height: `${floatingSize.height}px`,
    } : { left: `${position.x}px`, top: `${position.y}px` };

    const showOverlayControls = showControls;

    const handleDisconnectAction = (e) => {
        if (e) {
            e.stopPropagation();
            if (e.preventDefault) e.preventDefault();
        }
        setIsFloatingActive(false);
        setIsInNativePiP(false);
        if (pipWindowRef.current) {
            pipWindowRef.current.close();
            pipWindowRef.current = null;
        }
        disconnectFromChannel();
    };

    const handleSendChatSubmit = (e) => {
        e.preventDefault();
        if (chatInputText.trim()) {
            sendChatMessage(chatInputText.trim());
            setChatInputText('');
        }
    };

    const searchedMembers = portalMembers.filter(m => {
        const query = inviteSearchQuery.toLowerCase().trim();
        if (!query) return true;
        const name = (m.profile?.displayName || m.username || '').toLowerCase();
        return name.includes(query);
    });

    const handleReturnToRoom = () => {
        if (!activeRoom?.portalId || !activeRoom?.channelId) return;
        const targetRoute = `/portal/${activeRoom.portalId}?channel=${activeRoom.channelId}`;
        const liveWin = getLiveDocPiPWindow();
        if (liveWin) {
            try {
                window.focus();
                liveWin.close();
            } catch (_) {}
            cleanupDocPiPState();
        }
        autoOpenedFloatingRef.current = false;
        dismissedLocationRef.current = null;
        setIsFloatingActive(false);
        setIsMinimized(false);
        navigate(targetRoute);
    };

    const handleCloseFloating = () => {
        if (!isStageVisibleRef.current) {
            dismissedLocationRef.current = currentLocationKey;
        }
        autoOpenedFloatingRef.current = false;
        setIsFloatingActive(false);
        setIsMinimized(false);
    };

    const showDesktopPipMedia = !isNative && hasActiveWatchParty && !isInNativePiP;
    const hasDesktopStopVote = !isNative && !isInNativePiP && Boolean(watchStopVoteStatus);
    const isAnyPipPopoverOpen = isPipInviteOpen || isPipChatOpen || isPipVolumeOpen || hasDesktopStopVote;

    const content = (
        <div 
            className={`global-video-pip-window vertical-mode ${isMinimized ? 'minimized' : ''} ${showOverlayControls ? 'show-controls' : ''} ${isInNativePiP ? 'native-pip' : ''} ${isDocumentPiPActive ? 'document-pip' : ''} ${isNative ? 'is-mobile-pip' : ''} ${showDesktopPipMedia && !isPipMediaHidden ? 'has-pip-media' : ''} ${isResizingFloating ? 'is-resizing' : ''}`}
            style={windowStyle}
            onMouseDown={handleMouseDown}
            onTouchStart={handleTouchStart}
            onMouseMove={triggerControlsShow}
        >
            {isMinimized ? (
                <div
                    className="pip-bubble"
                    onClick={() => {
                        if (!wasDraggedRef.current) setIsMinimized(false);
                    }}
                    title="Yüzen Pencereyi Genişlet"
                >
                    <div className="pip-bubble-avatar-wrapper">
                        <img 
                            src={getImageUrl(mainUser?.avatar) || `https://ui-avatars.com/api/?name=${encodeURIComponent(mainUser?.name || 'Group')}&background=1e293b&color=fff`} 
                            alt="" 
                            className={`pip-bubble-avatar ${mainUser?.isSpeaking ? 'speaking' : ''}`} 
                        />
                        {orderedParticipants.length > 1 && (
                            <span className="pip-badge-count">{orderedParticipants.length}</span>
                        )}
                    </div>
                </div>
            ) : (
                <div className="pip-full-content vertical-pip-content">
                    {!isInNativePiP && (
                        <div className="pip-header">
                            <div
                                className="pip-header-info pip-header-clickable"
                                onClick={handleReturnToRoom}
                                title="Canlı Odaya Dön"
                            >
                                <span className="pip-title">{activeRoom?.channelName || 'Canlı Oda'}</span>
                                <span className="pip-subtitle">{totalRoomParticipantCount} katılımcı</span>
                            </div>
                            
                            <div className="pip-header-actions">
                                {showDesktopPipMedia && isPipMediaHidden && (
                                    <button
                                        className="pip-header-btn pip-media-restore-pulse"
                                        onClick={togglePipMediaHidden}
                                        title={`${mediaSourceMeta.label} medyasını göster`}
                                    >
                                        {mediaSourceMeta.renderIcon(14)}
                                    </button>
                                )}
                                {!isNative && (
                                    <button
                                        className={`pip-header-btn ${hideSelfView ? 'active' : ''}`}
                                        onClick={toggleHideSelfView}
                                        title={hideSelfView ? 'Kendi Görüntümü Göster' : 'Kendi Görüntümü Gizle'}
                                    >
                                        {hideSelfView ? <EyeOff size={14} /> : <Eye size={14} />}
                                    </button>
                                )}
                                <button 
                                    className={`pip-header-btn ${isPipInviteOpen ? 'active' : ''}`} 
                                    onClick={() => { setIsPipInviteOpen(!isPipInviteOpen); setIsPipChatOpen(false); setIsPipVolumeOpen(false); }} 
                                    title="Davet Et"
                                >
                                    <UserPlus size={14} />
                                </button>
                                <button 
                                    className={`pip-header-btn ${isPipChatOpen ? 'active' : ''}`} 
                                    onClick={() => { setIsPipChatOpen(!isPipChatOpen); setIsPipInviteOpen(false); setIsPipVolumeOpen(false); }} 
                                    title="Sohbet"
                                >
                                    <MessageCircle size={14} />
                                </button>
                                <button 
                                    className={`pip-header-btn ${isPipVolumeOpen ? 'active' : ''}`} 
                                    onClick={() => { setIsPipVolumeOpen(!isPipVolumeOpen); setIsPipChatOpen(false); setIsPipInviteOpen(false); }} 
                                    title="Ses Düzeyi"
                                >
                                    <Volume2 size={14} />
                                </button>
                                {isFloatingActive && (
                                    <button 
                                        className="pip-header-btn" 
                                        onClick={handleCloseFloating} 
                                        title="Yüzen Pencereyi Kapat"
                                    >
                                        <X size={14} />
                                    </button>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Davet Popover */}
                    {isPipInviteOpen && (
                        <div className="pip-popover invite-popover">
                            <div className="pip-popover-header">
                                <span>Kullanıcı Davet Et</span>
                                <button onClick={() => setIsPipInviteOpen(false)}><X size={12} /></button>
                            </div>
                            <div className="pip-search-box">
                                <Search size={12} color="#94a3b8" />
                                <input 
                                    type="text" 
                                    placeholder="Kullanıcı ara..." 
                                    value={inviteSearchQuery} 
                                    onChange={(e) => setInviteSearchQuery(e.target.value)} 
                                />
                                {inviteSearchQuery && (
                                    <button onClick={() => setInviteSearchQuery('')} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 0 }}>
                                        <X size={10} />
                                    </button>
                                )}
                            </div>
                            <div className="pip-member-list custom-scrollbar">
                                {inviteNotice && (
                                    <div className="pip-invite-notice">{inviteNotice}</div>
                                )}
                                {loadingMembers ? (
                                    <div className="pip-popover-status">Yükleniyor...</div>
                                ) : searchedMembers.length === 0 ? (
                                    <div className="pip-popover-status">Üye bulunamadı.</div>
                                ) : (
                                    searchedMembers.map(m => {
                                        const invState = getInviteState(m._id);
                                        const isBlocked = invState.active;
                                        const isDeclined = invState.type === 'declined';
                                        const name = m.profile?.displayName || m.username;
                                        return (
                                            <div key={m._id} className="pip-member-item">
                                                <div className="pip-member-info">
                                                    <img src={getImageUrl(m.profile?.avatar) || `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}`} alt="" />
                                                    <span>{name}</span>
                                                </div>
                                                <button 
                                                    disabled={isBlocked}
                                                    onClick={() => handleSendDirectInvite(m._id)}
                                                    className={`pip-invite-btn ${isBlocked ? (isDeclined ? 'declined' : 'invited') : ''}`}
                                                    title={
                                                        isBlocked
                                                            ? isDeclined
                                                                ? `Reddetti (${invState.formattedTimer} davet engelli)`
                                                                : `${invState.formattedTimer} sonra tekrar davet edilebilir`
                                                            : `${name} davet et`
                                                    }
                                                >
                                                    {isBlocked
                                                        ? isDeclined
                                                            ? `Reddetti (${invState.formattedTimer})`
                                                            : invState.formattedTimer
                                                        : 'Davet Et'}
                                                </button>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        </div>
                    )}

                    {/* Chat Popover */}
                    {isPipChatOpen && (
                        <div className="pip-popover chat-popover">
                            <div className="pip-popover-header">
                                <span>Canlı Sohbet</span>
                                <button onClick={() => setIsPipChatOpen(false)}><X size={12} /></button>
                            </div>
                            <div className="pip-chat-messages custom-scrollbar">
                                {chatMessages && chatMessages.length > 0 ? (
                                    chatMessages.map((m, idx) => (
                                        <div key={m.id || idx} className="pip-chat-msg">
                                            <strong>{m.senderName}: </strong>
                                            <span>{m.text}</span>
                                        </div>
                                    ))
                                ) : (
                                    <div style={{ fontSize: '11px', color: '#64748b', textAlign: 'center', padding: '10px' }}>Henüz mesaj yok</div>
                                )}
                            </div>
                            <form onSubmit={handleSendChatSubmit} className="pip-chat-input-row">
                                <input 
                                    type="text" 
                                    placeholder="Mesaj yazın..." 
                                    value={chatInputText} 
                                    onChange={(e) => setChatInputText(e.target.value)} 
                                />
                                <button type="submit">Gönder</button>
                            </form>
                        </div>
                    )}

                    {/* Ses Seviyesi Popover */}
                    {isPipVolumeOpen && (
                        <div className="pip-popover volume-popover">
                            <div className="pip-popover-header">
                                <span>Kullanıcı Ses Düzeyi</span>
                                <button onClick={() => setIsPipVolumeOpen(false)}><X size={12} /></button>
                            </div>
                            <div className="pip-popover-body" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <Volume2 size={14} color="#94a3b8" />
                                <input 
                                    type="range" 
                                    min="0" 
                                    max="1" 
                                    step="0.05" 
                                    value={userVolume} 
                                    onChange={(e) => {
                                        const vol = parseFloat(e.target.value);
                                        setUserVolume(vol);
                                    }} 
                                    style={{ flex: 1 }}
                                />
                                <span style={{ fontSize: '10px', color: 'white', minWidth: '28px', textAlign: 'right' }}>{Math.round(userVolume * 100)}%</span>
                            </div>
                        </div>
                    )}

                    <div className="pip-vertical-participants-container custom-scrollbar">
                        {showDesktopPipMedia && !isPipMediaHidden && (
                            <PipWatchPartyMediaCard
                                watchParty={watchParty}
                                sourceMeta={mediaSourceMeta}
                                isDocumentPiPActive={isDocumentPiPActive}
                                isMuted={isWatchPartyMuted}
                                mediaVolume={watchPartyVolume}
                                onToggleMute={toggleWatchPartyMute}
                                onChangeVolume={handleChangeWatchPartyVolume}
                                onHide={togglePipMediaHidden}
                                isPopoverOpen={isAnyPipPopoverOpen}
                            />
                        )}
                        {orderedParticipants.length > 0 ? (
                            orderedParticipants.map((p, idx) => {
                                const isScreenTile = Boolean(p.isScreenSharing || String(p.identity || '').endsWith('-screen'));
                                return (
                                <div 
                                    key={p.identity} 
                                    className={`pip-participant-card ${p.isSpeaking ? 'speaking' : ''} ${isScreenTile ? 'is-screen-card' : ''}`}
                                >
                                    <VideoRenderer participant={p} className="pip-participant-video" />
                                    
                                    <div className="pip-order-controls">
                                        {!isNative && p.isLocal && !String(p.identity || '').endsWith('-screen') && (
                                            <button
                                                className="pip-order-btn"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    toggleHideSelfView();
                                                }}
                                                title="Kendi Görüntümü Gizle"
                                            >
                                                <EyeOff size={10} />
                                            </button>
                                        )}
                                        {idx > 0 && (
                                            <button className="pip-order-btn" onClick={() => moveParticipant(p.identity, 'up')} title="Yukarı Taşı">
                                                <ChevronUp size={10} />
                                            </button>
                                        )}
                                        {idx < orderedParticipants.length - 1 && (
                                            <button className="pip-order-btn" onClick={() => moveParticipant(p.identity, 'down')} title="Aşağı Taşı">
                                                <ChevronDown size={10} />
                                            </button>
                                        )}
                                    </div>

                                    <div className="pip-participant-minimal-badge">
                                        <span className="pip-participant-name-text">
                                            {p.name} {!isNative && p.isLocal && '(Sen)'}
                                        </span>
                                        {p.role === 'owner' && <Crown size={10} className="role-icon owner" />}
                                        {p.role === 'admin' && <Shield size={10} className="role-icon admin" />}
                                        {p.isMuted ? <MicOff size={10} className="status-icon muted" /> : <Mic size={10} className="status-icon active" />}
                                    </div>
                                </div>
                                );
                            })
                        ) : !(showDesktopPipMedia && !isPipMediaHidden) ? (
                            <div className="pip-empty">
                                {!isNative && hideSelfView ? (
                                    <div className="pip-empty-self-hidden">
                                        <span>Kendi görüntün gizli</span>
                                        <button
                                            type="button"
                                            className="pip-restore-self-btn"
                                            onClick={toggleHideSelfView}
                                        >
                                            <Eye size={12} /> Göster
                                        </button>
                                    </div>
                                ) : isNative ? (
                                    'Oda boş (Diğer katılımcılar bekleniyor)'
                                ) : (
                                    'Oda boş'
                                )}
                            </div>
                        ) : null}
                    </div>

                    {hasDesktopStopVote && (() => {
                        const currentUserId = user?._id?.toString() || user?.id?.toString();
                        const currentSocketId = socket?.id;
                        const votersList = Array.isArray(watchStopVoteStatus.voters)
                            ? watchStopVoteStatus.voters.map((v) => String(v).trim())
                            : [];
                        const reqId = watchStopVoteStatus.requesterId
                            ? String(watchStopVoteStatus.requesterId).trim()
                            : null;

                        const isRequester = !!(
                            (reqId && (reqId === currentUserId || (currentSocketId && reqId === currentSocketId))) ||
                            (watchStopVoteStatus.requesterName && (
                                watchStopVoteStatus.requesterName === user?.profile?.displayName ||
                                watchStopVoteStatus.requesterName === user?.username
                            ))
                        );

                        const hasCurrentVoted = !!(
                            isApprovingWatchStop ||
                            isRequester ||
                            votersList.some((v) => v === currentUserId || (currentSocketId && v === currentSocketId))
                        );

                        const currentApprovals = Math.max(votersList.length, reqId ? 1 : 0);
                        const requiredApprovals = Math.max(watchStopVoteStatus.required || 1, 1);
                        const isConsensusReached = currentApprovals >= requiredApprovals || isApprovingWatchStop;
                        const displayApprovals = Math.min(
                            requiredApprovals,
                            isApprovingWatchStop ? Math.max(currentApprovals, requiredApprovals) : currentApprovals
                        );

                        const handleApprove = (e) => {
                            e.stopPropagation();
                            setIsApprovingWatchStop(true);
                            sendWatchStopVote();
                        };

                        const handleRejectOrCancel = (e) => {
                            e.stopPropagation();
                            setIsApprovingWatchStop(false);
                            sendWatchStopCancel();
                        };

                        return (
                            <div
                                className="pip-stop-vote-overlay"
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <div className="pip-stop-vote-card">
                                    <div className="pip-stop-vote-header">
                                        <div className="pip-stop-vote-title">
                                            <span className="pip-media-source-logo">
                                                {mediaSourceMeta?.renderIcon?.(13)}
                                            </span>
                                            <span>Kapatma Onayı</span>
                                        </div>
                                        <span className="pip-stop-vote-badge">
                                            {displayApprovals}/{requiredApprovals}
                                        </span>
                                    </div>
                                    <div className="pip-stop-vote-body">
                                        {isRequester ? (
                                            <p>
                                                {requiredApprovals > currentApprovals
                                                    ? `Onayın alındı. Kapatmak için ${requiredApprovals - currentApprovals} kişi daha bekleniyor...`
                                                    : 'Birlikte izleme sonlandırılıyor...'}
                                            </p>
                                        ) : isApprovingWatchStop || (hasCurrentVoted && isConsensusReached) ? (
                                            <p>Onayın iletildi, medya kapatılıyor...</p>
                                        ) : hasCurrentVoted ? (
                                            <p>Onayın alındı. Diğer katılımcılar bekleniyor...</p>
                                        ) : (
                                            <p>
                                                <strong>{watchStopVoteStatus.requesterName || 'Bir kullanıcı'}</strong>{' '}
                                                oynatılan medyayı kapatmak istiyor.
                                            </p>
                                        )}
                                    </div>
                                    <div className="pip-stop-vote-actions">
                                        {isRequester || hasCurrentVoted ? (
                                            <button
                                                type="button"
                                                className="pip-stop-vote-btn secondary"
                                                onClick={handleRejectOrCancel}
                                                disabled={isApprovingWatchStop}
                                            >
                                                {isApprovingWatchStop ? 'Kapatılıyor...' : 'İsteği İptal Et'}
                                            </button>
                                        ) : (
                                            <>
                                                <button
                                                    type="button"
                                                    className="pip-stop-vote-btn secondary"
                                                    onClick={handleRejectOrCancel}
                                                    disabled={isApprovingWatchStop}
                                                >
                                                    Reddet
                                                </button>
                                                <button
                                                    type="button"
                                                    className="pip-stop-vote-btn danger"
                                                    onClick={handleApprove}
                                                    disabled={isApprovingWatchStop}
                                                >
                                                    Onayla ({Math.min(requiredApprovals, currentApprovals + 1)}/{requiredApprovals})
                                                </button>
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })()}

                    {isDocumentPiPActive && pendingDocPipExpand && (
                        <button
                            type="button"
                            className="pip-auto-expand-pill"
                            onClick={(e) => {
                                e.stopPropagation();
                                userManuallyResizedRef.current = false;
                                applyDocPipTargetResize({
                                    cardCount: orderedParticipants.length,
                                    hasVisibleMedia: Boolean(hasActiveWatchParty && !isPipMediaHidden),
                                    fromUserGesture: true,
                                });
                            }}
                            title="Yeni katılımcıları görmek için pencereyi genişlet"
                        >
                            <span>+{pendingDocPipExpand.hiddenCount} katılımcı</span>
                            <ChevronDown size={12} />
                        </button>
                    )}

                    {!isNative && !isDocumentPiPActive && !isInNativePiP && !isMinimized && (
                        <div
                            className="pip-resize-handle"
                            onPointerDown={handleResizePointerDown}
                            title="Boyutlandırmak için sürükleyin"
                        />
                    )}

                    {!isInNativePiP && (
                        isNative ? (
                            <div 
                                className="pip-controls vertical-controls pip-three-buttons-only"
                                onTouchStart={(e) => e.stopPropagation()}
                                onMouseDown={(e) => e.stopPropagation()}
                            >
                                <button 
                                    className={`pip-control-btn ${localState.isMuted ? 'danger' : ''}`} 
                                    onTouchStart={(e) => e.stopPropagation()}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        toggleMicrophone();
                                    }}
                                    title={localState.isMuted ? "Sesi Aç" : "Sesi Kapat"}
                                >
                                    {localState.isMuted ? <MicOff size={16} /> : <Mic size={16} />}
                                </button>
                                <button 
                                    className={`pip-control-btn ${!localState.isCameraOn ? 'danger' : ''}`} 
                                    onTouchStart={(e) => e.stopPropagation()}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        toggleCamera();
                                    }}
                                    title={localState.isCameraOn ? "Kamerayı Kapat" : "Kamerayı Aç"}
                                >
                                    {localState.isCameraOn ? <Video size={16} /> : <VideoOff size={16} />}
                                </button>
                                <button 
                                    className="pip-control-btn danger disconnect-btn" 
                                    onTouchStart={(e) => e.stopPropagation()}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={handleDisconnectAction}
                                    title="Aramayı Sonlandır"
                                >
                                    <PhoneOff size={16} />
                                </button>
                            </div>
                        ) : (
                            <div className={`pip-controls vertical-controls ${isInNativePiP ? 'in-native-pip-controls' : ''}`}>
                                <button 
                                    className={`pip-control-btn ${localState.isMuted ? 'danger' : ''}`} 
                                    onClick={toggleMicrophone}
                                    title={localState.isMuted ? "Sesi Aç" : "Sesi Kapat"}
                                >
                                    {localState.isMuted ? <MicOff size={14} /> : <Mic size={14} />}
                                </button>
                                <button 
                                    className={`pip-control-btn ${!localState.isCameraOn ? 'danger' : ''}`} 
                                    onClick={toggleCamera}
                                    title={localState.isCameraOn ? "Kamerayı Kapat" : "Kamerayı Aç"}
                                >
                                    {localState.isCameraOn ? <Video size={14} /> : <VideoOff size={14} />}
                                </button>
                                <button 
                                    className={`pip-control-btn ${localState.isDeafened ? 'danger' : ''}`} 
                                    onClick={toggleDeafen}
                                    title={localState.isDeafened ? "Kulaklık Sesini Aç" : "Kulaklığı Sustur"}
                                >
                                    {localState.isDeafened ? <VolumeX size={14} /> : <Volume2 size={14} />}
                                </button>
                                <button 
                                    className={`pip-control-btn ${localState.isScreenSharing ? 'active-share' : ''}`} 
                                    onClick={toggleScreenShare}
                                    title={localState.isScreenSharing ? "Ekran Paylaşımını Durdur" : "Ekranı Paylaş"}
                                >
                                    <MonitorUp size={14} />
                                </button>
                                <button 
                                    className="pip-control-btn danger disconnect-btn" 
                                    onClick={handleDisconnectAction}
                                    title="Aramayı Sonlandır"
                                >
                                    <PhoneOff size={14} />
                                </button>
                            </div>
                        )
                    )}
                </div>
            )}
        </div>
    );

    if (isDocumentPiPActive && pipContainer) {
        return createPortal(content, pipContainer);
    }

    if (isInNativePiP || isFloatingActive) {
        return content;
    }

    return null;
};

export default GlobalVideoPIP;
