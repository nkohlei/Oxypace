import { useEffect, useRef, useState, useCallback } from 'react';
import { Volume2, VolumeX, Check, Maximize, Minimize, Play, Pause, RotateCcw, RotateCw, Film, ArrowLeft, MoreHorizontal } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { StatusBar } from '@capacitor/status-bar';
import { useGlobalStore } from '../store/useGlobalStore';
import { getImageUrl, getAvatarUrl, handleAvatarImageError, DEFAULT_USER_AVATAR } from '../utils/imageUtils';
import { useAuth } from '../context/AuthContext';
import { adsConfig } from '../config/ads';
import { isPerfLiteActive } from '../utils/performanceMode';
import { lockPortrait, lockWatchPartyLandscape, setNativeImmersiveFullscreen } from '../utils/orientationManager';
import audioPlaybackManager from '../utils/audioPlaybackManager';
import UserBadges from './UserBadges';
import TimelineScrubPreview from './TimelineScrubPreview';
import './VideoPlayer.css';

const mountedVideos = new Set();
const videoDimensionsCache = new Map();
let scrollTimeout = null;
let scrollThrottleTimer = null;
let cachedAutoplayOff = typeof window !== 'undefined' && localStorage.getItem('video_autoplay') === 'off';
const isElectron = typeof window !== 'undefined' && (
  !!window.desktopAPI?.isElectron || 
  (window.navigator && window.navigator.userAgent && window.navigator.userAgent.indexOf('Electron') !== -1) ||
  !!window.process?.versions?.electron ||
  !!window.ipcRenderer
);


const loadHls = async () => {
  if (window.Hls) return window.Hls;
  try {
    const mod = await import('hls.js');
    const HlsLib = mod.default || mod;
    if (HlsLib) {
      window.Hls = HlsLib;
      return HlsLib;
    }
  } catch (e) {
    console.warn('Bundled hls.js dynamic import failed, attempting CDN fallback:', e);
  }
  return new Promise((resolve, reject) => {
    if (window.Hls) {
      resolve(window.Hls);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js';
    script.onload = () => {
      if (window.Hls) resolve(window.Hls);
      else reject(new Error('Hls.js failed to load'));
    };
    script.onerror = () => reject(new Error('Hls.js script error'));
    document.head.appendChild(script);
  });
};

const isHls = (url) => {
  if (!url) return false;
  const lowerUrl = url.toLowerCase();
  return lowerUrl.includes('.m3u8') || lowerUrl.includes('/hls/') || lowerUrl.includes('/proxy-hls') || lowerUrl.includes('.txt') || lowerUrl.includes('manifest');
};

const shouldUseAnonymousCors = (url) => {
  if (!url || typeof url !== 'string') return true;
  if (isHls(url)) return false;
  if (!url.startsWith('http://') && !url.startsWith('https://')) return true;
  const lower = url.toLowerCase();
  return (
    lower.includes('pub-094a78010abf4ebf9726834268946cb8.r2.dev') ||
    lower.includes('oxypace.com.tr') ||
    lower.includes('/r2-media/') ||
    lower.includes('/api/media/') ||
    lower.includes('/api/wp-stream/') ||
    lower.includes('/api/proxy') ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1')
  );
};

const findWorkingReferer = async (targetUrl) => {
  let origin = '';
  try {
    origin = new URL(targetUrl).origin;
  } catch(e) {}
  
  const refererList = [
      origin + '/',
      ''
  ];

  for (const ref of refererList) {
    try {
      const response = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          'X-Target-Referer': ref
        }
      });
      if (response.status === 200) {
        const text = await response.text();
        if (text.includes('#EXTM3U') || text.includes('master') || text.includes('playlist')) {
          console.log("🎉 Client found working Referer:", ref);
          return ref;
        }
      }
    } catch (err) {
      // Continue
    }
  }
  return '';
};


// Live call videos (WebRTC camera / screen share) are bound via srcObject = MediaStream.
// They must NEVER be controlled by the feed's single-video autoplay logic, otherwise
// starting one participant's camera pauses every other participant's camera.
const isLiveStreamVideo = (v) => {
  if (!v) return false;
  try {
    if (v.dataset?.watchpartyVideo === 'true') return true;
    if (typeof MediaStream !== 'undefined' && v.srcObject instanceof MediaStream) return true;
    if (v.closest?.('.vc-container, .global-video-pip-window, .conference-container, .watch-party-player-wrapper, .watch-party-custom-videoplayer, [data-live-call]')) return true;
  } catch (e) {}
  return false;
};

const pauseAllOtherVideos = (currentEl) => {
  mountedVideos.forEach((v) => {
    if (!v || !v.isConnected) {
      mountedVideos.delete(v);
      return;
    }
    if (isLiveStreamVideo(v)) return;
    if (v !== currentEl && !v.paused) {
      // Don't pause a sibling video within the SAME player container during quality swaps
      const myContainer = currentEl?.closest?.('.native-player-container');
      const otherContainer = v?.closest?.('.native-player-container');
      if (myContainer && otherContainer && myContainer === otherContainer) {
        return;
      }
      try {
        v.pause();
      } catch (e) {}
    }
  });
};

const isElementVisibleOnScreen = (el, minVisibleRatio = 0.35) => {
  if (!el || typeof window === 'undefined') return false;
  if (!el.isConnected) return false;

  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;

  const isFs = !!document.fullscreenElement;
  const TOP_NAVBAR_OFFSET = isFs ? 0 : 50;
  const winHeight = window.innerHeight || document.documentElement.clientHeight;
  const winWidth = window.innerWidth || document.documentElement.clientWidth;

  const visibleTop = Math.max(rect.top, TOP_NAVBAR_OFFSET);
  const visibleBottom = Math.min(rect.bottom, winHeight);
  const visibleLeft = Math.max(rect.left, 0);
  const visibleRight = Math.min(rect.right, winWidth);

  const visibleHeight = Math.max(0, visibleBottom - visibleTop);
  const visibleWidth = Math.max(0, visibleRight - visibleLeft);

  if (visibleHeight <= 0 || visibleWidth <= 0) return false;

  const visibleArea = visibleHeight * visibleWidth;
  const totalArea = rect.height * rect.width;
  return totalArea > 0 && (visibleArea / totalArea) >= minVisibleRatio;
};

const checkCenterVideo = () => {
  if (typeof document === 'undefined' || mountedVideos.size === 0) return;

  // Prune any detached video nodes cleanly before evaluating visibility
  mountedVideos.forEach(video => {
    if (!video || !video.isConnected) {
      mountedVideos.delete(video);
    }
  });
  if (mountedVideos.size === 0) return;

  // 0. If document/tab is hidden in background, pause ALL playing videos
  if (document.hidden) {
    mountedVideos.forEach(video => {
      if (isLiveStreamVideo(video)) return;
      if (!video.paused) video.pause();
    });
    return;
  }

  // If in fullscreen, only allow fullscreen video to play
  const isFs = !!document.fullscreenElement;
  if (isFs) {
    mountedVideos.forEach(video => {
      if (isLiveStreamVideo(video)) return;
      const amIFs = document.fullscreenElement.contains(video);
      if (!amIFs && !video.paused) video.pause();
    });
    return;
  }

  // 1. Single pass over mountedVideos: pause out-of-view (<20%) videos, track playing / closest-to-center
  const centerY = window.innerHeight / 2;
  let currentlyPlaying = null;
  let closestVideo = null;
  let minDistance = Infinity;

  mountedVideos.forEach(video => {
    if (isLiveStreamVideo(video)) return;
    const isMinVisible = isElementVisibleOnScreen(video, 0.2);
    if (!isMinVisible) {
      if (!video.paused) {
        try {
          video.pause();
        } catch (e) {}
      }
      return;
    }

    const isEligible = isElementVisibleOnScreen(video, 0.25);
    if (!isEligible) return;

    if (!video.paused) {
      currentlyPlaying = video;
    } else {
      const rect = video.getBoundingClientRect();
      const vCenter = rect.top + rect.height / 2;
      const distance = Math.abs(vCenter - centerY);
      if (distance < minDistance) {
        minDistance = distance;
        closestVideo = video;
      }
    }
  });

  // 2. Enforce SINGLE-VIDEO network discipline: only the single focused/playing video may prebuffer ('auto'),
  // while all other mounted videos stay 'none' (with poster) or 'metadata' so multiple MP4s never saturate bandwidth.
  const primaryFocusVideo = currentlyPlaying || closestVideo;
  mountedVideos.forEach(video => {
    if (isLiveStreamVideo(video)) return;
    if (video === primaryFocusVideo) {
      if (video.preload !== 'auto') {
        video.preload = 'auto';
      }
    } else if (video.paused) {
      const idlePreload = 'metadata';
      if (video.preload !== idlePreload) {
        video.preload = idlePreload;
      }
    }
  });

  // If an audio file / voice message is actively playing, never start or keep feed videos playing simultaneously
  if (audioPlaybackManager.isPlaying()) {
    mountedVideos.forEach(video => {
      if (isLiveStreamVideo(video)) return;
      if (!video.paused) {
        try {
          video.pause();
        } catch (_) {}
      }
    });
    return;
  }

  // If any video is actively playing and STILL visible on screen (>= 25%), KEEP it playing
  if (currentlyPlaying) {
    pauseAllOtherVideos(currentlyPlaying);
    return;
  }

  // 3. Autoplay preference check from cached in-memory flag
  const isAutoplayOff = cachedAutoplayOff;

  mountedVideos.forEach(video => {
    if (video === closestVideo) {
      // Feed videos autoplay when autoplay is NOT off and the user hasn't explicitly clicked pause
      if (!isAutoplayOff && video.dataset.userPaused !== 'true' && video.paused) {
        pauseAllOtherVideos(video);
        const playPromise = video.play();
        if (playPromise && playPromise.catch) {
          playPromise.catch((err) => {
            // If browser blocked unmuted autoplay, mute the video and retry play immediately
            if (err && err.name === 'NotAllowedError') {
              video.muted = true;
              try {
                useGlobalStore.getState().setIsMuted(true);
              } catch (_) {}
              const retryPromise = video.play();
              if (retryPromise && retryPromise.catch) {
                retryPromise.catch(() => {
                  try { video.pause(); } catch (_) {}
                });
              }
            } else {
              try { video.pause(); } catch (_) {}
            }
          });
        }
      }
    } else {
      if (!video.paused) video.pause();
    }
  });
};

const handleGlobalScroll = () => {
  if (scrollThrottleTimer) return;
  scrollThrottleTimer = setTimeout(() => {
    scrollThrottleTimer = null;
    if (scrollTimeout) cancelAnimationFrame(scrollTimeout);
    scrollTimeout = requestAnimationFrame(checkCenterVideo);
  }, 150);
};

if (typeof window !== 'undefined') {
  // Capture-phase play listener across entire DOM to guarantee only 1 video can EVER play
  window.addEventListener('play', (e) => {
    const target = e.target;
    if (target && target.tagName === 'VIDEO') {
      // A live call camera starting must not pause other cameras or the watch-party player
      if (isLiveStreamVideo(target)) return;
      pauseAllOtherVideos(target);
    }
  }, true);

  window.addEventListener('scroll', handleGlobalScroll, true);
  window.addEventListener('resize', handleGlobalScroll);
  const onFullscreenChange = (e) => {
    handleGlobalScroll(e);
    if (Capacitor.isNativePlatform()) {
      try {
        const isFs = !!document.fullscreenElement;
        if (isFs) {
          StatusBar.hide().catch(() => {});
        } else {
          StatusBar.show().catch(() => {});
        }
      } catch (err) {
        console.error('StatusBar action failed:', err);
      }
    }
  };
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);

  // Instant response when user toggles video autoplay in Settings
  window.addEventListener('video-autoplay-changed', (e) => {
    cachedAutoplayOff = e.detail === 'off';
    if (e.detail === 'off') {
      mountedVideos.forEach(video => {
        if (!video.paused && !video.closest('.watch-party-container')) {
          video.pause();
        }
      });
    } else if (e.detail === 'on') {
      checkCenterVideo();
    }
  });
}

const VideoPlayer = ({ src, qualities, videoUrl, lowVideoUrl, video144, video360, video720, video1080, video1440, video2160, videoOriginal, originalHeight, initialWidth = 0, initialHeight = 0, poster, className, isProcessing = false, processingProgress = 0, processingStage = 'Kaliteler ayrıştırılıyor...', estimatedTime = 'Hesaplanıyor...', watchParty, disableWatchSync = false, serverNow: serverNowProp, onReady, onPlay, onPause, onSeek, volume: propVolume, muted: propMuted, onVolumeChange, onMuteChange, postAuthor = null, postCaption = '', postMenuItems = null, onAuthorClick = null }) => {
  const { user } = useAuth();
  const videoRefA = useRef(null);
  const videoRefB = useRef(null);
  const initializedPrefRef = useRef(false);
  const hlsInstanceRef = useRef(null);

  // Live sync with Settings -> "Performans ve Akıcılık"
  const [perfLite, setPerfLite] = useState(() => isPerfLiteActive());
  useEffect(() => {
    const onPerfChanged = (ev) => {
      const next = typeof ev?.detail?.isLite === 'boolean' ? ev.detail.isLite : isPerfLiteActive();
      setPerfLite(next);
    };
    window.addEventListener('oxypace:perf_mode_changed', onPerfChanged);
    return () => window.removeEventListener('oxypace:perf_mode_changed', onPerfChanged);
  }, []);

  // Which video is currently displayed to the user
  // In WatchParty single-source mode, avoid mounting an unused second <video> decoder so PiP mirroring stays deterministic.
  const hasMultipleQualities = Boolean(qualities || video144 || video360 || video720 || video1080 || video1440 || video2160 || lowVideoUrl);
  const useSingleVideoMode = (watchParty && !hasMultipleQualities) || (!watchParty && perfLite);
  const activeVideoRef = useRef('A'); // 'A' | 'B' — ref not state to avoid re-render races
  const [activeVideo, setActiveVideo] = useState('A'); // only for styling

  // Pending swap guard & cleanup — prevents race conditions and lockups
  const swapPendingRef = useRef(false);
  const swapIdRef = useRef(0);
  const cleanupSwapRef = useRef(null);
  const lastManualQualityChangeRef = useRef(0);

  const globalMuted = useGlobalStore(state => state.isMuted);
  const setIsMuted = useGlobalStore(state => state.setIsMuted);
  const isMuted = propMuted !== undefined ? propMuted : globalMuted;
  const volume = propVolume !== undefined ? propVolume : 0.5;
  const [, setProgress] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const progressFillRef = useRef(null);
  const progressThumbRef = useRef(null);
  const durationRef = useRef(0);
  const lastWholeSecRef = useRef(-1);
  const showControlsRef = useRef(true);
  const [isPaused, setIsPaused] = useState(true);
  const [hasStartedPlayback, setHasStartedPlayback] = useState(false);
  const [isAutoplayOff, setIsAutoplayOff] = useState(() => {
    if (typeof window === 'undefined') return false;
    const local = localStorage.getItem('video_autoplay');
    if (local !== null) return local === 'off';
    return user?.settings?.video?.autoplay === 'off';
  });
  const [derivedPoster, setDerivedPoster] = useState(null);
  const [isWaiting, setIsWaiting] = useState(false);
  const [naturalDimensions, setNaturalDimensions] = useState(() => {
    const w = Number(initialWidth) || 0;
    const h = Number(initialHeight) || 0;
    if (w > 0 && h > 0) return { width: w, height: h };
    const key = videoUrl || src || '';
    if (key && videoDimensionsCache.has(key)) return videoDimensionsCache.get(key);
    return null;
  });
  const [probedOriginalHeight, setProbedOriginalHeight] = useState(0);

  const containerRef = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isFsTransitioning, setIsFsTransitioning] = useState(false);
  const fsTransitionTimerRef = useRef(null);
  const fsLandscapeLockPendingRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const [isPostMenuOpen, setIsPostMenuOpen] = useState(false);

  // Keep video Play/Pause state in sync when an audio file starts playing externally
  useEffect(() => {
    const handleExternalAudioStart = () => {
      const el = getActiveEl();
      if (el && !el.srcObject) {
        if (!el.paused) {
          try { el.pause(); } catch (_) {}
        }
        setIsPaused(true);
      }
    };
    window.addEventListener('oxypace:audio_started', handleExternalAudioStart);
    return () => window.removeEventListener('oxypace:audio_started', handleExternalAudioStart);
  }, [activeVideo]);

  // Synchronize fullscreen state across native, webkit, and modern browsers
  useEffect(() => {
    const handleFsChange = () => {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;
      const isFs = !!(fsEl && (fsEl === containerRef.current || containerRef.current?.contains(fsEl)));
      setIsFullscreen(isFs);
      if (!isFs) {
        setIsQualityMenuOpen(false);
        setIsSettingsOpen(false);
        setIsPostMenuOpen(false);
        fsLandscapeLockPendingRef.current = false;
        // Brief transition guard while Android rotates back to portrait so feed never flashes warped controls
        if (fsTransitionTimerRef.current) clearTimeout(fsTransitionTimerRef.current);
        setIsFsTransitioning(true);
        fsTransitionTimerRef.current = setTimeout(() => {
          fsTransitionTimerRef.current = null;
          setIsFsTransitioning(false);
        }, 180);
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
      if (fsTransitionTimerRef.current) clearTimeout(fsTransitionTimerRef.current);
    };
  }, []);

  // Sync autoplay preference reactively from settings and user profile
  useEffect(() => {
    const handleAutoplayChange = (e) => {
      setIsAutoplayOff(e.detail === 'off');
    };
    window.addEventListener('video-autoplay-changed', handleAutoplayChange);
    return () => window.removeEventListener('video-autoplay-changed', handleAutoplayChange);
  }, []);

  useEffect(() => {
    const serverAutoplay = user?.settings?.video?.autoplay;
    const local = localStorage.getItem('video_autoplay');
    if (serverAutoplay === 'on' || serverAutoplay === 'off') {
      if (local !== serverAutoplay) {
        localStorage.setItem('video_autoplay', serverAutoplay);
      }
      cachedAutoplayOff = serverAutoplay === 'off';
      setIsAutoplayOff(serverAutoplay === 'off');
    } else if (local === 'on' || local === 'off') {
      cachedAutoplayOff = local === 'off';
      setIsAutoplayOff(local === 'off');
    }
  }, [user?.settings?.video?.autoplay]);

  // If autoplay is off and user has not started playback, enforce paused state (never in WatchParty mode)
  useEffect(() => {
    if (watchParty) return;
    if (isAutoplayOff && !hasStartedPlayback) {
      const el = getActiveEl();
      if (el && !el.paused) {
        el.pause();
      }
    }
  }, [watchParty, isAutoplayOff, hasStartedPlayback, activeVideo]);

  // Reset playback status when source changes
  useEffect(() => {
    setHasStartedPlayback(false);
  }, [src, videoUrl]);

  // Dynamic fallback frame extraction if poster is not provided by backend/props
  const handleCaptureFrame = useCallback((videoEl) => {
    if (poster || derivedPoster || !videoEl || isPerfLiteActive()) return;
    try {
      const width = videoEl.videoWidth;
      const height = videoEl.videoHeight;
      if (!width || !height) return;
      const canvas = document.createElement('canvas');
      const maxDim = 854;
      const scale = Math.min(1, maxDim / Math.max(width, height));
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', 0.85);
      if (url && url.length > 100) {
        setDerivedPoster(url);
      }
    } catch (_) {}
  }, [poster, derivedPoster]);

  const effectivePoster = poster || derivedPoster;

  const [volumeSliderOpen, setVolumeSliderOpen] = useState(false);
  const [qualityMode, setQualityMode] = useState('auto');
  const [isQualityMenuOpen, setIsQualityMenuOpen] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const controlsTimeoutRef = useRef(null);
  const waitingTimerRef = useRef(null);
  const [isAdPlaying, setIsAdPlaying] = useState(adsConfig.enableAds && !watchParty);
  const [canSkipAd, setCanSkipAd] = useState(false);
  const [adCountdown, setAdCountdown] = useState(5);
  const [showProcessingInfo, setShowProcessingInfo] = useState(false);
  const processingInfoTimeoutRef = useRef(null);

  // Full overlay displayed over video while backend transcoding pipeline is running
  const isProcessingOverlayVisible = isProcessing && processingProgress < 100 && !watchParty;

  // Center play button: ONLY at the beginning, ONLY if autoplay is OFF, NEVER during pauses mid-video
  const showCenterPlayBtn = isAutoplayOff && !hasStartedPlayback && !watchParty && !isAdPlaying;

  // Close quality/speed/post menus when clicking outside
  useEffect(() => {
    if (!isQualityMenuOpen && !isSettingsOpen && !isPostMenuOpen) return;
    const handleOutsideClick = (e) => {
      if (
        e.target.closest &&
        (e.target.closest('.native-quality-menu') ||
          e.target.closest('.native-speed-menu') ||
          e.target.closest('.native-quality-btn') ||
          e.target.closest('.native-speed-text-btn') ||
          e.target.closest('.native-fs-pill-btn') ||
          e.target.closest('.native-fs-more-btn') ||
          e.target.closest('.native-fs-more-menu'))
      ) {
        return;
      }
      setIsQualityMenuOpen(false);
      setIsSettingsOpen(false);
      setIsPostMenuOpen(false);
    };
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
  }, [isQualityMenuOpen, isSettingsOpen, isPostMenuOpen]);

  const toggleProcessingInfo = (e) => {
    e.stopPropagation();
    setShowProcessingInfo(prev => {
      const next = !prev;
      if (next) {
        if (processingInfoTimeoutRef.current) clearTimeout(processingInfoTimeoutRef.current);
        processingInfoTimeoutRef.current = setTimeout(() => {
          setShowProcessingInfo(false);
        }, 1500);
      }
      return next;
    });
  };

  const handleInfoMouseEnter = () => {
    if (processingInfoTimeoutRef.current) clearTimeout(processingInfoTimeoutRef.current);
    setShowProcessingInfo(true);
  };

  const handleInfoMouseLeave = () => {
    if (processingInfoTimeoutRef.current) clearTimeout(processingInfoTimeoutRef.current);
    setShowProcessingInfo(false);
  };

  const lastProgrammaticSeekTimeRef = useRef(null);
  const isSyncingRef = useRef(false);
  const userActionCooldownRef = useRef(0);
  const lastSyncSeekAtRef = useRef(0);
  const watchPartyRef = useRef(watchParty);
  watchPartyRef.current = watchParty;

  // Zero-latency imperative peer sync for WatchParty custom VideoPlayer (instant play/pause/seek without audio hiccups)
  useEffect(() => {
    if (!watchParty || disableWatchSync) return;
    const serverNowFn = serverNowProp || (() => Date.now());
    const localUid = String(user?._id || user?.id || '');

    const handleImperativeSync = (evt) => {
      const detail = evt?.detail;
      if (!detail || !detail.type) return;
      if (detail.senderId && localUid && String(detail.senderId) === localUid) return;

      const el = getActiveEl();
      if (!el) return;

      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      const clampTime = (t) => {
        const safe = Math.max(0, Number(t) || 0);
        return dur > 0.5 ? Math.min(dur - 0.25, safe) : safe;
      };

      const baseTime = Number(detail.time || 0);
      const refTs = typeof detail.serverTimestamp === 'number' && detail.serverTimestamp > 0
        ? detail.serverTimestamp
        : serverNowFn();

      if (detail.type === 'watch-pause') {
        userActionCooldownRef.current = Date.now() + 800;
        isSyncingRef.current = true;
        el.pause();
        el.playbackRate = 1.0;
        setIsPaused(true);
        const safeBase = clampTime(baseTime);
        if (Math.abs((el.currentTime || 0) - safeBase) > 0.15) {
          lastProgrammaticSeekTimeRef.current = safeBase;
          el.currentTime = safeBase;
        }
        setCurrentTime(safeBase);
        setTimeout(() => { isSyncingRef.current = false; }, 200);
      } else if (detail.type === 'watch-play') {
        userActionCooldownRef.current = Date.now() + 800;
        isSyncingRef.current = true;
        const transitSec = Math.max(0, Math.min(2.0, (serverNowFn() - refTs) / 1000));
        const liveTarget = clampTime(baseTime + transitSec);
        if (Math.abs((el.currentTime || 0) - liveTarget) > 0.6) {
          lastProgrammaticSeekTimeRef.current = liveTarget;
          el.currentTime = liveTarget;
        }
        el.playbackRate = 1.0;
        el.play().catch(() => {});
        setIsPaused(false);
        setHasStartedPlayback(true);
        setTimeout(() => { isSyncingRef.current = false; }, 250);
      } else if (detail.type === 'watch-seek') {
        userActionCooldownRef.current = Date.now() + 800;
        isSyncingRef.current = true;
        const isPlayingNow = !!watchPartyRef.current?.isPlaying;
        const transitSec = isPlayingNow ? Math.max(0, Math.min(2.0, (serverNowFn() - refTs) / 1000)) : 0;
        const liveTarget = clampTime(baseTime + transitSec);
        lastProgrammaticSeekTimeRef.current = liveTarget;
        el.currentTime = liveTarget;
        setCurrentTime(liveTarget);
        setTimeout(() => { isSyncingRef.current = false; }, 250);
      }
    };

    window.addEventListener('watchparty:imperative-sync', handleImperativeSync);
    return () => window.removeEventListener('watchparty:imperative-sync', handleImperativeSync);
  }, [Boolean(watchParty), disableWatchSync, serverNowProp, user?._id, user?.id, activeVideo]);

  useEffect(() => {
    // disableWatchSync: WatchPartyPlayer kendi sync engine'ini yönetirken bu motoru devre dışı bırak.
    // Çifte senkronizasyon çatışmasını önler (seek loop, playbackRate çakışması).
    if (!watchParty || disableWatchSync) return;
    const activeEl = getActiveEl();
    if (!activeEl) return;

    // serverNowFn: clock-corrected zaman. WatchPartyPlayer'dan getServerNow() geçirilirse
    // NTP düzeltmesi uygulanır. Geçirilmezse Date.now() kullanılır.
    const serverNowFn = serverNowProp || (() => Date.now());

    let syncInterval = null;
    let playTransitionGuardActive = false;
    let playTransitionGuardTimer = null;
    let lastPlayAttemptAt = 0;

    const alignVideo = (isInitialPass = false) => {
      const el = getActiveEl();
      const wp = watchPartyRef.current;
      if (!el || !wp) return;
      if (Date.now() < userActionCooldownRef.current) return;
      if (el.seeking) return;

      const serverNow = serverNowFn();
      const reference = wp.serverTimestamp || wp.lastUpdated || serverNow;
      const elapsed = wp.isPlaying ? Math.max(0, (serverNow - reference) / 1000) : 0;
      const rawTargetTime = (typeof wp.currentTime === 'number' ? wp.currentTime : 0) + elapsed;
      const dur = Number.isFinite(el.duration) && el.duration > 0.5 ? el.duration : 0;
      const isPastEnd = dur > 0 && rawTargetTime >= dur - 0.25;
      const targetTime = dur > 0 ? Math.max(0, Math.min(dur - 0.15, rawTargetTime)) : Math.max(0, rawTargetTime);
      const localTime = el.currentTime || 0;
      const drift = targetTime - localTime;
      const absDrift = Math.abs(drift);

      // 0. End-of-media guard: once the room clock has reached the end of the video,
      // stay cleanly paused at the end — NEVER seek past duration or restart from 0:00!
      if (wp.isPlaying && isPastEnd) {
        if (el.ended || localTime >= dur - 0.6) {
          if (!el.paused) {
            isSyncingRef.current = true;
            el.pause();
            setIsPaused(true);
            setTimeout(() => { isSyncingRef.current = false; }, 200);
          }
          return;
        }
        // Still approaching the end naturally; let it finish smoothly without seeking
        return;
      }

      // 1. Play / Pause state synchronization
      if (wp.isPlaying && el.paused) {
        if (el.ended && isPastEnd) return;
        if (Date.now() - lastPlayAttemptAt < 700) return;
        lastPlayAttemptAt = Date.now();
        isSyncingRef.current = true;
        playTransitionGuardActive = true;
        if (playTransitionGuardTimer) clearTimeout(playTransitionGuardTimer);
        playTransitionGuardTimer = setTimeout(() => {
          playTransitionGuardActive = false;
        }, 1800);
        if (absDrift > 1.8 && el.readyState >= 1) {
          lastProgrammaticSeekTimeRef.current = targetTime;
          lastSyncSeekAtRef.current = Date.now();
          el.currentTime = targetTime;
        }
        el.play().catch(() => {});
        setIsPaused(false);
        setHasStartedPlayback(true);
        setTimeout(() => { isSyncingRef.current = false; }, 300);
        return;
      } else if (!wp.isPlaying && !el.paused) {
        isSyncingRef.current = true;
        playTransitionGuardActive = false;
        if (playTransitionGuardTimer) clearTimeout(playTransitionGuardTimer);
        el.pause();
        setIsPaused(true);
        setTimeout(() => { isSyncingRef.current = false; }, 300);
      }

      // 2. When Paused: Keep aligned without redundant seeks
      if (!wp.isPlaying) {
        el.playbackRate = 1.0;
        if (absDrift > 0.35 && el.readyState >= 1) {
          isSyncingRef.current = true;
          lastProgrammaticSeekTimeRef.current = targetTime;
          el.currentTime = targetTime;
          setTimeout(() => { isSyncingRef.current = false; }, 300);
        }
        return;
      }

      // 3. When Playing: NEVER seek on tiny drifts (prevents audio cutouts / decoder flushes!).
      // Only correct real drift (> 1.8s on initial align, > 3.2s during steady playback) with a cooldown.
      const seekThreshold = isInitialPass ? 1.8 : 3.2;
      const canSeekNow = el.readyState >= 2 && (Date.now() - lastSyncSeekAtRef.current > 2500);
      if (!playTransitionGuardActive && absDrift > seekThreshold && canSeekNow) {
        isSyncingRef.current = true;
        lastProgrammaticSeekTimeRef.current = targetTime;
        lastSyncSeekAtRef.current = Date.now();
        el.currentTime = targetTime;
        el.playbackRate = 1.0;
        setTimeout(() => { isSyncingRef.current = false; }, 400);
      } else if (el.playbackRate !== 1.0) {
        el.playbackRate = 1.0;
      }
    };

    alignVideo(true);

    syncInterval = setInterval(() => {
      alignVideo(false);
    }, 1500);

    return () => {
      if (syncInterval) clearInterval(syncInterval);
      if (playTransitionGuardTimer) clearTimeout(playTransitionGuardTimer);
      const el = getActiveEl();
      if (el) el.playbackRate = 1.0;
    };
  }, [watchParty?.url, watchParty?.currentTime, watchParty?.isPlaying, watchParty?.serverTimestamp, watchParty?.lastUpdated, activeVideo, disableWatchSync, serverNowProp]);

  // --- URL resolution helper using imageUtils to enforce Edge CDN / r2-media / api/media correctly ---
  const resolveVideoUrl = (url) => {
    if (!url) return '';
    return getImageUrl(url);
  };

  // Safe parse for qualities if stringified
  const parsedQualities = typeof qualities === 'string'
    ? (() => { try { return JSON.parse(qualities); } catch(e) { return {}; } })()
    : (qualities || {});

  // --- URL resolution & natural dimension analysis ---
  const srcOriginal = resolveVideoUrl(parsedQualities?.original || videoOriginal || parsedQualities?.high || videoUrl || src);
  const rawBase = srcOriginal;

  const raw2160 = resolveVideoUrl(video2160 || parsedQualities?.video2160 || parsedQualities?.p2160 || parsedQualities?.['2160p']);
  const raw1440 = resolveVideoUrl(video1440 || parsedQualities?.video1440 || parsedQualities?.p1440 || parsedQualities?.['1440p']);
  const raw1080 = resolveVideoUrl(video1080 || parsedQualities?.video1080 || parsedQualities?.p1080 || parsedQualities?.['1080p']);
  const raw720  = resolveVideoUrl(video720  || parsedQualities?.video720  || parsedQualities?.p720  || parsedQualities?.['720p']);
  const raw360  = resolveVideoUrl(video360  || parsedQualities?.video360  || parsedQualities?.p360  || parsedQualities?.['360p']);
  const raw144  = resolveVideoUrl(video144  || parsedQualities?.video144  || parsedQualities?.p144  || parsedQualities?.['144p'] || parsedQualities?.low || lowVideoUrl);

  const natH = naturalDimensions?.height || 0;
  const natW = naturalDimensions?.width || 0;
  const natShortSide = (natH && natW) ? Math.min(natH, natW) : (natH || natW || 0);

  const knownOriginalHeight = Number(originalHeight) || 0;

  // 2160p (4K): explicitly present
  const has2160 = !!raw2160;
  const src2160 = raw2160 || '';

  // 1440p (2K): explicitly present
  const has1440 = !!raw1440;
  const src1440 = raw1440 || '';

  // 1080p:
  const has1080 = !!raw1080;
  const src1080 = raw1080 || '';

  // 720p:
  const has720 = !!raw720;
  const src720 = raw720 || '';

  // 360p:
  const has360 = !!raw360;
  const src360 = raw360 || '';

  // 144p:
  const has144 = !!raw144;
  const src144 = raw144 || '';

  // Standard transcoded tiers below/alongside original
  const isSlowConnection = () => {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn) {
      if (conn.effectiveType && ['slow-2g', '2g', '3g'].includes(conn.effectiveType)) return true;
      if (conn.downlink && conn.downlink < 2) return true;
    }
    return false;
  };

  const isSameVideoUrl = (a, b) => {
    if (!a || !b) return false;
    if (a === b) return true;
    try {
      return new URL(a, window.location.href).href === new URL(b, window.location.href).href;
    } catch (_) {
      return false;
    }
  };

  // Detect whether 720p/1080p are genuinely VBV-transcoded faststart files vs raw uncapped camera originals
  const hasTranscoded720 = Boolean(src720 && (!srcOriginal || !isSameVideoUrl(src720, srcOriginal)));
  const hasTranscoded1080 = Boolean(src1080 && (!srcOriginal || !isSameVideoUrl(src1080, srcOriginal)));

  const getBestSrc = useCallback(() => {
    const isMobile = Capacitor.isNativePlatform() || (typeof window !== 'undefined' && window.innerWidth <= 768);
    if (isSlowConnection() && (src144 || src360)) return src360 || src144;

    // On Android / low-end devices (perf-lite), start at VBV-capped 360p (or transcoded 720p) for instant startup & zero mid-video stalls
    if (isPerfLiteActive()) {
      if (src360) return src360;
      if (hasTranscoded720) return src720;
      if (src144) return src144;
      if (src720) return src720;
      if (src1080) return src1080;
      return srcOriginal || src1440 || src2160;
    }

    // Mobile web hardware decoder optimization: prefer VBV-transcoded 720p / 360p over bloated raw camera uploads
    if (isMobile) {
      if (hasTranscoded720) return src720;
      if (src360) return src360;
      if (src720) return src720;
      if (hasTranscoded1080) return src1080;
      if (src144) return src144;
      return src1080 || srcOriginal || src1440 || src2160;
    }

    // Desktop feed optimization: 1080p / 720p faststart streams start 2-4x faster than 1440p/4K raw files
    if (src1080) return src1080;
    if (src720) return src720;
    if (src1440) return src1440;
    if (src360) return src360;
    if (src2160) return src2160;
    if (src144) return src144;
    return srcOriginal;
  }, [src144, src360, src720, src1080, src1440, src2160, srcOriginal, hasTranscoded720, hasTranscoded1080]);

  const getPreferredSrc = useCallback(() => {
    const pref = user?.settings?.video?.playbackQuality || localStorage.getItem('video_playback_quality') || 'auto';
    const isMobile = Capacitor.isNativePlatform() || (typeof window !== 'undefined' && window.innerWidth <= 768);

    if (pref === 'performance') {
      // On mobile / perf-lite, avoid auto-picking 60MB 4K or uncapped 30MB raw camera files in feed;
      // prefer crisp VBV-transcoded HD (720p/1080p) while keeping 'Orijinal' / '2160p' selectable in the quality menu.
      if (isPerfLiteActive()) {
        if (hasTranscoded720) return src720;
        if (hasTranscoded1080) return src1080;
        if (src360) return src360;
        if (src720) return src720;
        if (src1080) return src1080;
        return srcOriginal || src1440 || src2160;
      }
      if (isMobile) {
        if (hasTranscoded1080) return src1080;
        if (hasTranscoded720) return src720;
        if (src720) return src720;
        if (src1080) return src1080;
        if (src360) return src360;
        return srcOriginal || src1440 || src2160;
      }
      if (src1440) return src1440;
      if (src1080) return src1080;
      if (src2160) return src2160;
      if (src720) return src720;
      if (srcOriginal) return srcOriginal;
      return src360 || src144;
    } else if (pref === 'saver') {
      if (isPerfLiteActive()) {
        if (src360) return src360;
        if (hasTranscoded720) return src720;
        if (src144) return src144;
        if (src720) return src720;
        return src1080 || srcOriginal;
      }
      if (hasTranscoded720) return src720;
      if (src360) return src360;
      if (src720) return src720;
      if (src144) return src144;
      if (src1080) return src1080;
      if (src1440) return src1440;
      return src2160 || srcOriginal;
    } else if (pref === 'lowest') {
      if (src144) return src144;
      if (src360) return src360;
      if (src720) return src720;
      if (src1080) return src1080;
      if (src1440) return src1440;
      return src2160 || srcOriginal;
    }
    return getBestSrc();
  }, [user?.settings?.video?.playbackQuality, src2160, src1440, src1080, src720, src360, src144, srcOriginal, hasTranscoded720, hasTranscoded1080, getBestSrc]);

  const standardTiers = [
    { value: '2160', label: '2160p', height: 2160, has: has2160, src: src2160 },
    { value: '1440', label: '1440p', height: 1440, has: has1440, src: src1440 },
    { value: '1080', label: '1080p', height: 1080, has: has1080, src: src1080 },
    { value: '720',  label: '720p',  height: 720,  has: has720,  src: src720  },
    { value: '360',  label: '360p',  height: 360,  has: has360,  src: src360  },
    { value: '144',  label: '144p',  height: 144,  has: has144,  src: src144  },
  ].filter(t => t.has && t.src);

  // Only treat naturalDimensions as the ORIGINAL height if original is actually playing or no transcoded tiers exist.
  // Otherwise (e.g. mobile auto-playing 720p), natShortSide reflects the transcoded tier and must never hide higher qualities.
  const trueOriginalHeight =
    knownOriginalHeight ||
    probedOriginalHeight ||
    ((qualityMode === 'original' || standardTiers.length === 0) ? natShortSide : 0);

  const effectiveOriginalHeight = trueOriginalHeight || 0;

  let maxResolution = effectiveOriginalHeight ? `${effectiveOriginalHeight}p` : '1080p';
  if (!effectiveOriginalHeight) {
    if (has2160) maxResolution = '2160p';
    else if (has1440) maxResolution = '1440p';
    else if (has1080) maxResolution = '1080p';
    else if (has720) maxResolution = '720p';
    else if (has360) maxResolution = '360p';
    else if (has144) maxResolution = '144p';
  }

  const availableQualities = [{ value: 'auto', label: 'Oto' }];

  if (srcOriginal) {
    const topLabel = effectiveOriginalHeight ? `${effectiveOriginalHeight}p` : 'Orijinal';
    availableQualities.push({
      value: 'original',
      label: topLabel,
      src: srcOriginal
    });
  }

  standardTiers
    .filter(t => {
      // Don't duplicate if pointing to identical file as original
      if (srcOriginal && isSameVideoUrl(t.src, srcOriginal)) return false;
      // Only hide standard rungs at or above the TRUE original height (avoid hiding higher rungs when mobile plays 720p)
      if (effectiveOriginalHeight && t.height >= effectiveOriginalHeight) return false;
      return true;
    })
    .forEach(t => {
      availableQualities.push({ value: t.value, label: t.label, src: t.src });
    });

  // Probe original metadata lazily only when user actually opens the quality menu
  useEffect(() => {
    if (!isQualityMenuOpen || knownOriginalHeight || probedOriginalHeight || !srcOriginal) return;
    let cancelled = false;
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    const cleanup = () => {
      probe.removeAttribute('src');
      try { probe.load(); } catch (_) {}
    };
    probe.onloadedmetadata = () => {
      if (!cancelled && probe.videoWidth && probe.videoHeight) {
        setProbedOriginalHeight(Math.min(probe.videoWidth, probe.videoHeight));
      }
      cleanup();
    };
    probe.onerror = cleanup;
    probe.src = srcOriginal;
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [isQualityMenuOpen, knownOriginalHeight, probedOriginalHeight, srcOriginal]);

  // --- Helpers ---
  const getActiveEl  = () => (activeVideoRef.current === 'A' ? videoRefA : videoRefB).current;
  const getInactiveEl = () => (activeVideoRef.current === 'A' ? videoRefB : videoRefA).current;
  const getInactiveId = () => (activeVideoRef.current === 'A' ? 'B' : 'A');

  const getHlsProxyUrl = useCallback((url) => {
    if (!url) return '';
    const isNative = typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.();
    const baseUrl = (isNative || import.meta.env.DEV ? (import.meta.env.VITE_API_BASE_URL || 'https://api.oxypace.com.tr') : '').replace(/\/$/, '');

    if (url.includes('/api/proxy') || url.includes('/api/media/proxy-hls')) {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        return url;
      }
      const cleanPath = url.startsWith('/') ? url : `/${url}`;
      return `${baseUrl}${cleanPath}`;
    }

    if (url.startsWith('/api/proxy') || url.startsWith('api/proxy')) {
      const cleanPath = url.startsWith('/') ? url : `/${url}`;
      return `${baseUrl}${cleanPath}`;
    }

    if (url.includes('/proxy-hls') || url.startsWith('/api/media/proxy-hls') || url.startsWith('http://localhost') || url.startsWith('https://oxypac3.vercel.app')) {
      return url;
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return `${baseUrl}/api/media/proxy-hls?url=${encodeURIComponent(url)}`;
    }
    return url;
  }, []);

  const initHls = useCallback((videoEl, url) => {
    if (hlsInstanceRef.current) {
      hlsInstanceRef.current.destroy();
      hlsInstanceRef.current = null;
    }

    if (!videoEl || !url) return;

    const targetUrl = isElectron ? url : getHlsProxyUrl(url);

    const startPlayer = (workingReferer = '') => {
      loadHls().then((HlsLib) => {
        const canUseHlsJs = HlsLib && HlsLib.isSupported();

        if (!canUseHlsJs && videoEl.canPlayType('application/vnd.apple.mpegurl')) {
          videoEl.src = targetUrl;
          videoEl.load();
          
          const handleNativeError = () => {
            if (videoEl.src !== url) {
              console.warn("Native HLS proxy failed, falling back to original url:", url);
              videoEl.removeEventListener('error', handleNativeError);
              videoEl.src = url;
              videoEl.load();
            }
          };
          videoEl.addEventListener('error', handleNativeError);
          return;
        }

        if (!canUseHlsJs) {
          videoEl.src = targetUrl;
          videoEl.load();
          return;
        }

        const hls = new HlsLib({
            enableWorker: true,
            lowLatencyMode: true,
            xhrSetup: (xhr, requestUrl) => {
              if (workingReferer) {
                xhr.setRequestHeader('X-Target-Referer', workingReferer);
              }
            }
          });
          hls.on(HlsLib.Events.MANIFEST_PARSED, () => {
            const pref = user?.settings?.video?.playbackQuality || localStorage.getItem('video_playback_quality') || 'auto';
            if (pref === 'lowest') {
              let lowestIdx = 0;
              let lowestHeight = Infinity;
              hls.levels.forEach((level, idx) => {
                if (level.height && level.height < lowestHeight) {
                  lowestHeight = level.height;
                  lowestIdx = idx;
                }
              });
              hls.currentLevel = lowestIdx;
            } else if (pref === 'saver') {
              let targetIdx = -1;
              let bestHeight = 0;
              hls.levels.forEach((level, idx) => {
                if (level.height && level.height <= 720 && level.height > bestHeight) {
                  bestHeight = level.height;
                  targetIdx = idx;
                }
              });
              if (targetIdx !== -1) {
                hls.currentLevel = targetIdx;
              }
            } else if (pref === 'performance') {
              let highestIdx = 0;
              let highestHeight = 0;
              hls.levels.forEach((level, idx) => {
                if (level.height && level.height > highestHeight) {
                  highestHeight = level.height;
                  highestIdx = idx;
                }
              });
              hls.currentLevel = highestIdx;
            } else {
              hls.currentLevel = -1;
            }
          });
          
          // Robust Hls.js network error handling to fall back to the original URL
          hls.on(HlsLib.Events.ERROR, (event, data) => {
            if (data.fatal) {
              switch (data.type) {
                case HlsLib.ErrorTypes.NETWORK_ERROR:
                  if (data.details === 'manifestLoadError' && hls.url !== url) {
                    console.warn("HLS Proxy manifest load failed, falling back to original URL:", url);
                    hls.loadSource(url);
                    hls.startLoad();
                  } else {
                    hls.destroy();
                  }
                  break;
                default:
                  hls.destroy();
                  break;
              }
            }
          });

          hls.loadSource(targetUrl);
          hls.attachMedia(videoEl);
          hlsInstanceRef.current = hls;
        }).catch(err => {
          console.error('Failed to load Hls.js, falling back to native src:', err);
          videoEl.src = targetUrl;
          videoEl.load();
        });
    };

    if (isElectron) {
      findWorkingReferer(targetUrl).then(ref => {
        startPlayer(ref);
      });
    } else {
      startPlayer();
    }
  }, [user, getHlsProxyUrl]);

  const setVideoSource = useCallback((el, url) => {
    if (!el) return;
    if (isHls(url)) {
      initHls(el, url);
    } else {
      if (hlsInstanceRef.current) {
        hlsInstanceRef.current.destroy();
        hlsInstanceRef.current = null;
      }
      if (el.src !== url) {
        el.src = url;
        el.load();
      }
    }
  }, [initHls]);

  // Clean up HLS instance, video decoders, and pending swap on unmount
  useEffect(() => {
    return () => {
      if (cleanupSwapRef.current) {
        cleanupSwapRef.current();
        cleanupSwapRef.current = null;
      }
      if (hlsInstanceRef.current) {
        try {
          hlsInstanceRef.current.destroy();
        } catch (_) {}
      }
      try {
        if (videoRefA.current) {
          videoRefA.current.pause();
          videoRefA.current.removeAttribute('src');
          videoRefA.current.load();
        }
      } catch (_) {}
      try {
        if (videoRefB.current) {
          videoRefB.current.pause();
          videoRefB.current.removeAttribute('src');
          videoRefB.current.load();
        }
      } catch (_) {}
    };
  }, []);

  // Single unified source initializer & settings sync (prevents double el.load() race on mount)
  useEffect(() => {
    setIsAdPlaying(false);
    const targetSrc = getPreferredSrc();
    if (!targetSrc) return;

    const pref = user?.settings?.video?.playbackQuality || localStorage.getItem('video_playback_quality') || 'auto';
    let nextMode = 'auto';
    if (pref !== 'auto') {
      if (src144 && isSameVideoUrl(targetSrc, src144)) nextMode = '144';
      else if (src360 && isSameVideoUrl(targetSrc, src360)) nextMode = '360';
      else if (src720 && isSameVideoUrl(targetSrc, src720) && (!srcOriginal || !isSameVideoUrl(src720, srcOriginal))) nextMode = '720';
      else if (src1080 && isSameVideoUrl(targetSrc, src1080) && (!srcOriginal || !isSameVideoUrl(src1080, srcOriginal))) nextMode = '1080';
      else if (src1440 && isSameVideoUrl(targetSrc, src1440)) nextMode = '1440';
      else if (src2160 && isSameVideoUrl(targetSrc, src2160)) nextMode = '2160';
      else if (srcOriginal && isSameVideoUrl(targetSrc, srcOriginal)) nextMode = 'original';
    }
    setQualityMode(nextMode);

    // Don't interrupt an active manual quality selection
    if (Date.now() - lastManualQualityChangeRef.current < 8000) return;

    const activeEl = getActiveEl() || videoRefA.current;
    if (activeEl && !isSameVideoUrl(activeEl.currentSrc || activeEl.src, targetSrc)) {
      setVideoSource(activeEl, targetSrc);
    }
  }, [src, videoUrl, user?.settings?.video?.playbackQuality, getPreferredSrc, setVideoSource, src144, src360, src720, src1080, src1440, src2160, srcOriginal]);

  // Sync mute & playbackRate to both elements imperatively
  useEffect(() => {
    if (videoRefA.current) videoRefA.current.muted = isMuted;
    if (videoRefB.current) videoRefB.current.muted = isMuted;
  }, [isMuted]);

  // Sync volume to both elements
  useEffect(() => {
    if (videoRefA.current) videoRefA.current.volume = volume;
    if (videoRefB.current) videoRefB.current.volume = volume;
  }, [volume]);

  useEffect(() => {
    if (videoRefA.current) videoRefA.current.playbackRate = playbackRate;
    if (videoRefB.current) videoRefB.current.playbackRate = playbackRate;
  }, [playbackRate]);

  // ─────────────────────────────────────────────────────────────────────────
  // THE CORE: Ultra-fast, zero time-drift quality swap using dual-buffer strategy
  // Active video keeps playing smoothly while inactive video prepares in background.
  // Kept strictly muted during prep to eliminate audio-pipeline contention.
  // Swapped instantly upon frame availability (seeked/canplay) with exact live timestamp
  // synchronization to completely eliminate backwards drift.
  // ─────────────────────────────────────────────────────────────────────────
  const initiateQualitySwap = useCallback((newSrc, { isManual = false } = {}) => {
    const activeEl   = getActiveEl();
    const inactiveEl = getInactiveEl();
    if (!activeEl || !newSrc) return;

    // Already playing this src → nothing to do
    let isAlreadyPlaying = false;
    try {
      const activeUrl = new URL(activeEl.currentSrc || activeEl.src, window.location.href).href;
      const targetUrl = new URL(newSrc, window.location.href).href;
      if (activeUrl === targetUrl) isAlreadyPlaying = true;
    } catch (_) {
      if (activeEl.src === newSrc || activeEl.currentSrc === newSrc) isAlreadyPlaying = true;
    }
    if (isAlreadyPlaying) return;

    // In single-video mode (mobile / perf-lite), NEVER destroy the active buffer for automatic swaps!
    // Resetting el.src mid-playback throws away all buffered bytes and causes multi-second rebuffering.
    if ((!inactiveEl || useSingleVideoMode) && !isManual) {
      return;
    }

    // Cancel any previous swap in flight so latest choice applies immediately
    if (cleanupSwapRef.current) {
      cleanupSwapRef.current();
      cleanupSwapRef.current = null;
    }

    const swapId = ++swapIdRef.current;
    swapPendingRef.current = true;

    const wasPlaying = !activeEl.paused;
    console.log(`[VideoPlayer] Fast swap to ${newSrc} (swap #${swapId}, wasPlaying=${wasPlaying}, manual=${isManual})`);

    let isCleanedUp = false;
    let safetyTimeout = null;

    const cleanup = () => {
      if (isCleanedUp) return;
      isCleanedUp = true;
      if (safetyTimeout) {
        clearTimeout(safetyTimeout);
        safetyTimeout = null;
      }
      if (inactiveEl) {
        inactiveEl.removeEventListener('loadedmetadata', onMeta);
        inactiveEl.removeEventListener('seeked', onReady);
        inactiveEl.removeEventListener('canplay', onReady);
        inactiveEl.removeEventListener('loadeddata', onReady);
        inactiveEl.removeEventListener('error', onError);
      }
      if (cleanupSwapRef.current === cleanup) {
        cleanupSwapRef.current = null;
      }
      swapPendingRef.current = false;
    };
    cleanupSwapRef.current = cleanup;

    // Direct fallback (used ONLY when user explicitly picked a quality in single-video mode or manual fallback)
    const applyDirectFallback = () => {
      cleanup();
      const el = getActiveEl();
      if (!el || !newSrc) return;
      const liveTime = el.currentTime;
      const isPlay = !el.paused;
      setVideoSource(el, newSrc);
      const onDirectMeta = () => {
        try {
          el.currentTime = liveTime;
        } catch (_) {}
        if (isPlay) {
          el.play().catch(() => {});
        }
      };
      if (el.readyState >= 1) {
        onDirectMeta();
      } else {
        el.addEventListener('loadedmetadata', onDirectMeta, { once: true });
      }
      el.addEventListener('canplay', () => setIsWaiting(false), { once: true });
      el.addEventListener('playing', () => setIsWaiting(false), { once: true });
    };

    if (!inactiveEl || useSingleVideoMode) {
      applyDirectFallback();
      return;
    }

    const executeSwap = () => {
      if (isCleanedUp || swapIdRef.current !== swapId) return;
      cleanup();

      const oldId = activeVideoRef.current;
      const newId = getInactiveId();
      const liveNow = activeEl.currentTime;
      const drift = liveNow - inactiveEl.currentTime;

      // Ensure zero drift: synchronize inactiveEl to the exact live time of activeEl
      if (Math.abs(drift) > 0.03) {
        try {
          inactiveEl.currentTime = liveNow;
        } catch (e) {
          console.warn('[VideoPlayer] Error syncing currentTime on swap:', e);
        }
      }

      inactiveEl.muted = isMuted;
      inactiveEl.volume = volume;
      inactiveEl.playbackRate = activeEl.playbackRate || playbackRate;

      if (wasPlaying && !activeEl.paused) {
        inactiveEl.play().catch(() => {});
      }

      // Immediate swap of active element
      activeVideoRef.current = newId;
      setActiveVideo(newId);

      // Pause, mute, and release hardware buffer on the old element after swap settles
      activeEl.pause();
      activeEl.muted = true;
      setTimeout(() => {
        if (activeVideoRef.current !== oldId && activeEl) {
          try {
            activeEl.removeAttribute('src');
            activeEl.load();
          } catch (_) {}
        }
      }, 250);

      // Register new active element with scroll-center manager
      mountedVideos.delete(activeEl);
      mountedVideos.add(inactiveEl);

      setIsWaiting(false);
      console.log(`[VideoPlayer] Fast swap complete → ${newId} at ${liveNow.toFixed(3)}s (corrected drift: ${drift.toFixed(3)}s)`);
    };

    const onReady = () => {
      if (isCleanedUp || swapIdRef.current !== swapId) return;
      executeSwap();
    };

    const onMeta = () => {
      if (isCleanedUp || swapIdRef.current !== swapId) return;
      inactiveEl.removeEventListener('loadedmetadata', onMeta);

      const liveTime = activeEl.currentTime;

      if (liveTime < 0.05) {
        // At video beginning: no seek required
        if (inactiveEl.readyState >= 2) {
          executeSwap();
        } else {
          inactiveEl.addEventListener('canplay', onReady, { once: true });
          inactiveEl.addEventListener('loadeddata', onReady, { once: true });
          inactiveEl.addEventListener('playing', onReady, { once: true });
        }
      } else {
        inactiveEl.addEventListener('seeked', onReady, { once: true });
        inactiveEl.addEventListener('canplay', onReady, { once: true });
        inactiveEl.addEventListener('loadeddata', onReady, { once: true });
        try {
          inactiveEl.currentTime = liveTime;
        } catch (e) {
          console.warn('[VideoPlayer] Error seeking inactive to live time:', e);
          executeSwap();
        }
      }
    };

    const onError = (err) => {
      if (isCleanedUp || swapIdRef.current !== swapId) return;
      console.warn('[VideoPlayer] Quality swap inactive element error:', err);
      if (isManual) {
        applyDirectFallback();
      } else {
        cleanup();
        try {
          inactiveEl.removeAttribute('src');
          inactiveEl.load();
        } catch (_) {}
      }
    };

    // Prepare inactive element: keep muted during background preparation
    inactiveEl.muted = true;
    inactiveEl.volume = volume;
    inactiveEl.playbackRate = activeEl.playbackRate || playbackRate;
    inactiveEl.loop = true;
    inactiveEl.preload = 'auto';
    inactiveEl.setAttribute('playsinline', '');

    // Attach listeners before loading source
    inactiveEl.addEventListener('error', onError, { once: true });

    if (inactiveEl.readyState >= 1 && (inactiveEl.src === newSrc || inactiveEl.currentSrc === newSrc)) {
      onMeta();
    } else {
      inactiveEl.addEventListener('loadedmetadata', onMeta, { once: true });
      setVideoSource(inactiveEl, newSrc);
    }

    // Safety timeout: never interrupt activeEl on automatic background swaps
    safetyTimeout = setTimeout(() => {
      if (isCleanedUp || swapIdRef.current !== swapId) return;
      if (inactiveEl.readyState >= 2) {
        executeSwap();
      } else if (isManual) {
        applyDirectFallback();
      } else {
        cleanup();
        try {
          inactiveEl.pause();
          inactiveEl.removeAttribute('src');
          inactiveEl.load();
        } catch (_) {}
      }
    }, 5000);
  }, [isMuted, volume, playbackRate, setVideoSource, useSingleVideoMode]);

  const autoDowngradeTimerRef = useRef(null);

  // ─── Auto-quality stall handling ────────────────────────────────────────
  const handleWaiting = useCallback(() => {
    if (waitingTimerRef.current) clearTimeout(waitingTimerRef.current);
    waitingTimerRef.current = setTimeout(() => {
      const activeEl = getActiveEl();
      if (activeEl && !activeEl.paused && activeEl.readyState < 3) {
        setIsWaiting(true);
      }
    }, 550);

    // Only attempt dual-buffer background downgrade on desktop after sustained 3.5s stall
    if (useSingleVideoMode || qualityMode !== 'auto') return;
    if (autoDowngradeTimerRef.current) clearTimeout(autoDowngradeTimerRef.current);
    autoDowngradeTimerRef.current = setTimeout(() => {
      const activeEl = getActiveEl();
      if (!activeEl || activeEl.paused || activeEl.readyState >= 3) return;
      if (Date.now() - lastManualQualityChangeRef.current < 8000) return;

      const lowestSrc = src360 || src144 || src;
      if (lowestSrc && !isSameVideoUrl(activeEl.currentSrc || activeEl.src, lowestSrc)) {
        initiateQualitySwap(lowestSrc, { isManual: false });
      }
    }, 3500);
  }, [qualityMode, useSingleVideoMode, src144, src360, src, initiateQualitySwap]);

  const handleCanPlay = useCallback(() => {
    if (waitingTimerRef.current) { 
      clearTimeout(waitingTimerRef.current); 
      waitingTimerRef.current = null; 
    }
    if (autoDowngradeTimerRef.current) {
      clearTimeout(autoDowngradeTimerRef.current);
      autoDowngradeTimerRef.current = null;
    }
    setIsWaiting(false);
    if (!watchParty) handleGlobalScroll();
  }, [watchParty]);

  const handlePlaying = useCallback(() => {
    const el = getActiveEl();
    if (!watchParty && audioPlaybackManager.isPlaying()) {
      // Guard against an in-flight autoplay video.play() resolving after an audio track started
      if (el && !el.paused) {
        try { el.pause(); } catch (_) {}
      }
      setIsPaused(true);
      return;
    }
    if (watchParty) {
      audioPlaybackManager.pauseAllAudio();
    }
    if (waitingTimerRef.current) { 
      clearTimeout(waitingTimerRef.current); 
      waitingTimerRef.current = null; 
    }
    if (autoDowngradeTimerRef.current) {
      clearTimeout(autoDowngradeTimerRef.current);
      autoDowngradeTimerRef.current = null;
    }
    setIsWaiting(false);
    setIsPaused(false);
    setHasStartedPlayback(true);
  }, [watchParty]);

  // ─── Manual quality selector ──────────────────────────────────────────
  const handleQualityChange = useCallback((mode) => {
    lastManualQualityChangeRef.current = Date.now();
    setQualityMode(mode);
    setIsQualityMenuOpen(false);

    let targetSrc = '';
    if      (mode === 'original') targetSrc = srcOriginal;
    else if (mode === '2160')     targetSrc = src2160;
    else if (mode === '1440')     targetSrc = src1440;
    else if (mode === '1080')     targetSrc = src1080;
    else if (mode === '720')      targetSrc = src720;
    else if (mode === '360')      targetSrc = src360;
    else if (mode === '144')      targetSrc = src144;
    else                          targetSrc = getBestSrc();

    if (targetSrc) initiateQualitySwap(targetSrc, { isManual: true });
  }, [srcOriginal, src144, src360, src720, src1080, src1440, src2160, getBestSrc, initiateQualitySwap]);

  // ─── Network change listeners ─────────────────────────────────────────
  useEffect(() => {
    if (qualityMode !== 'auto' || useSingleVideoMode) return;
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!conn) return;
    const onChange = () => {
      if (Date.now() - lastManualQualityChangeRef.current < 8000) return;
      const next = getBestSrc();
      const activeEl = getActiveEl();
      if (activeEl && !isSameVideoUrl(activeEl.currentSrc || activeEl.src, next)) {
        initiateQualitySwap(next, { isManual: false });
      }
    };
    conn.addEventListener('change', onChange);
    return () => conn.removeEventListener('change', onChange);
  }, [qualityMode, useSingleVideoMode, getBestSrc, initiateQualitySwap]);

  // ─── Periodic upgrade check (desktop dual-buffer active playback only) ───
  useEffect(() => {
    if (qualityMode !== 'auto' || isPaused || useSingleVideoMode || isPerfLiteActive()) return;
    const id = setInterval(() => {
      if (Date.now() - lastManualQualityChangeRef.current < 12000) return;
      if (isSlowConnection()) return;
      const next = getBestSrc();
      const activeEl = getActiveEl();
      if (activeEl && !activeEl.paused && activeEl.readyState >= 4 && !isSameVideoUrl(activeEl.currentSrc || activeEl.src, next)) {
        initiateQualitySwap(next, { isManual: false });
      }
    }, 15000);
    return () => clearInterval(id);
  }, [qualityMode, isPaused, useSingleVideoMode, getBestSrc, initiateQualitySwap]);

  // ─── Progress stall detector (desktop dual-buffer only; handles loop wrap-around) ───
  useEffect(() => {
    if (qualityMode !== 'auto' || isPaused || useSingleVideoMode) return;
    let lastTime = 0;
    let lastCheck = Date.now();
    let stalledCount = 0;
    const id = setInterval(() => {
      if (Date.now() - lastManualQualityChangeRef.current < 8000) return;
      const video = getActiveEl();
      if (!video || video.paused || video.ended) {
        stalledCount = 0;
        lastCheck = Date.now();
        lastTime = video?.currentTime ?? 0;
        return;
      }
      // Loop wrap-around or backward seek: never treat negative diff as a stall!
      if (video.currentTime < lastTime) {
        stalledCount = 0;
        lastTime = video.currentTime;
        lastCheck = Date.now();
        return;
      }
      const now = Date.now();
      const elapsed = (now - lastCheck) / 1000;
      const diff = video.currentTime - lastTime;
      if (elapsed > 0.9 && diff < 0.08) {
        stalledCount++;
        if (stalledCount >= 3) {
          stalledCount = 0;
          const lowestSrc = src360 || src144;
          if (lowestSrc && !isSameVideoUrl(video.currentSrc || video.src, lowestSrc)) {
            initiateQualitySwap(lowestSrc, { isManual: false });
          }
        }
      } else {
        stalledCount = 0;
      }
      lastTime = video.currentTime;
      lastCheck = now;
    }, 1000);
    return () => clearInterval(id);
  }, [qualityMode, isPaused, useSingleVideoMode, src144, src360, initiateQualitySwap]);

  // ─── Register active video with scroll manager & Intersection Observer (Feed videos ONLY — NEVER WatchParty!) ───
  useEffect(() => {
    if (watchParty) return undefined;
    const el = getActiveEl();
    if (!el) return undefined;
    mountedVideos.add(el);
    handleGlobalScroll();
    const mountTimer = setTimeout(handleGlobalScroll, 250);

    // Pause immediately if tab/window visibility changes to hidden
    const handleVisibilityChange = () => {
      if (document.hidden && !el.paused) {
        el.pause();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // IntersectionObserver to handle out-of-view pause immediately and check center
    const container = el.closest('.native-player-container');
    let observer = null;
    if (container && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.2) {
            // Pauses immediately when it goes out of view or below 20% visible
            const containerVideos = container.querySelectorAll('video');
            containerVideos.forEach(v => {
              if (!v.paused) {
                try {
                  v.pause();
                } catch (e) {}
              }
            });
          } else {
            handleGlobalScroll();
          }
        });
      }, { rootMargin: '120px 0px', threshold: [0.0, 0.2, 0.35] });
      observer.observe(container);
    }

    return () => {
      clearTimeout(mountTimer);
      mountedVideos.delete(el);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (observer) {
        observer.disconnect();
      }
    };
  }, [activeVideo, Boolean(watchParty)]);

  // ─── Sync isPaused state with active element ──────────────────────────
  useEffect(() => {
    const el = getActiveEl();
    if (!el) return;
    const onPlay  = () => setIsPaused(false);
    const onPause = () => setIsPaused(true);
    el.addEventListener('play',  onPlay);
    el.addEventListener('pause', onPause);
    setIsPaused(el.paused);
    return () => { el.removeEventListener('play', onPlay); el.removeEventListener('pause', onPause); };
  }, [activeVideo]);

  useEffect(() => () => {
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    if (waitingTimerRef.current)    clearTimeout(waitingTimerRef.current);
    if (autoDowngradeTimerRef.current) clearTimeout(autoDowngradeTimerRef.current);
  }, []);

  // ─── Controls auto-hide (YouTube standard 4s timeout while playing; stays visible while paused) ───
  const startControlsTimeout = useCallback((ms = 4000) => {
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    if (isSettingsOpen || isQualityMenuOpen || isPostMenuOpen || isScrubbingRef.current) return;
    const el = getActiveEl();
    if (el && el.paused) return;
    controlsTimeoutRef.current = setTimeout(() => {
      showControlsRef.current = false;
      setShowControls(false);
    }, ms);
  }, [isSettingsOpen, isQualityMenuOpen, isPostMenuOpen]);

  useEffect(() => {
    setShowControls(true);
    if (isPaused) {
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    } else {
      startControlsTimeout(4000);
    }
  }, [isPaused, startControlsTimeout]);

  // ─── Ad control functions ─────────────────────────────────────────────
  const skipAd = useCallback(() => {
    setIsAdPlaying(false);
    setCanSkipAd(false);
    const el = getActiveEl();
    if (el) {
      const bestSrc = getBestSrc();
      if (bestSrc) {
        setVideoSource(el, bestSrc);
        el.currentTime = 0;
        el.play().catch(() => {});
      }
    }
  }, [getBestSrc, setVideoSource, activeVideo]);

  const handleVideoEnded = useCallback(() => {
    if (isAdPlaying) {
      skipAd();
      return;
    }
    if (watchParty) {
      setIsPaused(true);
      showControlsRef.current = true;
      setShowControls(true);
    }
  }, [isAdPlaying, skipAd, watchParty]);

  const handleVideoError = useCallback(() => {
    if (isAdPlaying) {
      console.warn("Pre-roll ad video failed to load, bypassing ad.");
      skipAd();
      return;
    }
    const el = getActiveEl();
    if (!el) return;
    const current = el.currentSrc || el.src || '';
    const fallbacks = [src360, src720, src144, srcOriginal].filter(Boolean);
    const nextFallback = fallbacks.find((candidate) => !isSameVideoUrl(current, candidate));
    if (nextFallback) {
      console.warn('[VideoPlayer] Active stream error, recovering via fallback tier:', nextFallback);
      setVideoSource(el, nextFallback);
    }
  }, [isAdPlaying, skipAd, src360, src720, src144, srcOriginal, setVideoSource]);

  showControlsRef.current = showControls;

  // ─── Event handlers (Imperative progress bar + 1Hz throttled time text = 0 playback re-render jank) ───
  const applyImperativeProgress = useCallback((cur, tot) => {
    if (!tot || tot <= 0) return;
    const pct = Math.max(0, Math.min(100, (cur / tot) * 100));
    if (progressFillRef.current) {
      progressFillRef.current.style.width = `${pct}%`;
    }
    if (progressThumbRef.current) {
      progressThumbRef.current.style.left = `clamp(5px, ${pct}%, calc(100% - 5px))`;
    }
  }, []);

  const handleTimeUpdate = useCallback(() => {
    const el = getActiveEl(); if (!el) return;
    const cur = el.currentTime || 0;
    const tot = el.duration || 0;

    if (tot > 0) {
      if (!isScrubbingRef.current) {
        applyImperativeProgress(cur, tot);
      }
      if (Math.abs(tot - durationRef.current) > 0.25) {
        durationRef.current = tot;
        setDuration(tot);
      }
    }

    const wholeSec = Math.floor(cur);
    if (!isScrubbingRef.current && (showControlsRef.current || isAdPlaying) && wholeSec !== lastWholeSecRef.current) {
      lastWholeSecRef.current = wholeSec;
      setCurrentTime(cur);
    }

    if (isAdPlaying) {
      if (cur >= 5) {
        setCanSkipAd(true);
        setAdCountdown(0);
      } else {
        setAdCountdown(Math.ceil(5 - cur));
      }
    }
  }, [activeVideo, isAdPlaying, applyImperativeProgress]);

  const handleLoadedMetadataActive = useCallback(() => {
    const el = getActiveEl(); if (!el) return;
    setIsWaiting(false);
    if (el.videoWidth && el.videoHeight) {
      const cacheKey = videoUrl || src || '';
      if (cacheKey) {
        if (videoDimensionsCache.size > 400) {
          videoDimensionsCache.delete(videoDimensionsCache.keys().next().value);
        }
        videoDimensionsCache.set(cacheKey, { width: el.videoWidth, height: el.videoHeight });
      }
      if (!naturalDimensions || naturalDimensions.width !== el.videoWidth || naturalDimensions.height !== el.videoHeight) {
        setNaturalDimensions({ width: el.videoWidth, height: el.videoHeight });
      }
    }
    handleCaptureFrame(el);
    handleTimeUpdate();
    if (!watchParty) handleGlobalScroll();
    if (watchParty && onReady) {
      onReady();
    }
  }, [activeVideo, naturalDimensions, handleTimeUpdate, watchParty, onReady, handleCaptureFrame]);

  const handleCommitSeek = useCallback((targetTime) => {
    if (isAdPlaying) return; // Lock scrubbing during ad
    const el = getActiveEl(); if (!el || !duration) return;
    const safeTarget = Math.max(0, Math.min(duration, Number(targetTime) || 0));
    if (watchParty) {
      userActionCooldownRef.current = Date.now() + 900;
      lastProgrammaticSeekTimeRef.current = safeTarget;
      el.currentTime = safeTarget;
      setCurrentTime(safeTarget);
      applyImperativeProgress(safeTarget, duration);
      if (onSeek) onSeek(safeTarget);
      return;
    }
    el.currentTime = safeTarget;
    setCurrentTime(safeTarget);
    setProgress((safeTarget / duration) * 100);
  }, [duration, activeVideo, isAdPlaying, watchParty, onSeek, applyImperativeProgress]);

  const handleSeekOffset = useCallback((offset, e) => {
    if (e?.stopPropagation) e.stopPropagation();
    const el = getActiveEl();
    if (!el || !duration) return;
    const targetTime = Math.max(0, Math.min(duration, el.currentTime + offset));
    if (watchParty) {
      userActionCooldownRef.current = Date.now() + 900;
      lastProgrammaticSeekTimeRef.current = targetTime;
      el.currentTime = targetTime;
      setCurrentTime(targetTime);
      applyImperativeProgress(targetTime, duration);
      if (onSeek) onSeek(targetTime);
      return;
    }
    el.currentTime = targetTime;
    setProgress((targetTime / duration) * 100);
  }, [duration, activeVideo, watchParty, onSeek, applyImperativeProgress]);

  // ─── Prominent Center Play Button Click Handler ───────────────────────
  const handleCenterPlayClick = useCallback((e) => {
    e.stopPropagation();
    const el = getActiveEl();
    if (!el) return;
    audioPlaybackManager.pauseAllAudio();
    pauseAllOtherVideos(el);
    el.dataset.userPaused = 'false';
    el.play().catch(() => {});
    setIsPaused(false);
    setHasStartedPlayback(true);
    setShowControls(true);
    startControlsTimeout(4000);
    if (onPlay) onPlay(el.currentTime);
  }, [activeVideo, onPlay, startControlsTimeout]);

  const [isMobileDevice] = useState(() =>
    Capacitor.isNativePlatform() ||
    (typeof window !== 'undefined' &&
      (window.innerWidth <= 768 ||
        (window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches)))
  );

  // Double-tap seek state & refs (0ms instant single-tap controls toggle + seamless double-tap seek)
  const [doubleTapFeedback, setDoubleTapFeedback] = useState(null); // { side: 'left'|'right', seconds: number, id: number }
  const lastTapInfoRef = useRef({ time: 0, side: null, prevControls: false });
  const doubleTapAccumRef = useRef({ side: null, seconds: 0 });
  const doubleTapClearTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (doubleTapClearTimerRef.current) clearTimeout(doubleTapClearTimerRef.current);
    };
  }, []);

  const executeSingleVideoTap = useCallback(() => {
    // Instant 0ms YouTube/X-style tap: toggles controls immediately
    if (!showControlsRef.current) {
      const el = getActiveEl();
      if (el && Number.isFinite(el.currentTime)) {
        lastWholeSecRef.current = Math.floor(el.currentTime);
        setCurrentTime(el.currentTime);
        if (el.duration > 0) applyImperativeProgress(el.currentTime, el.duration);
      }
      showControlsRef.current = true;
      setShowControls(true);
      if (el && !el.paused) {
        startControlsTimeout(4000);
      } else if (controlsTimeoutRef.current) {
        clearTimeout(controlsTimeoutRef.current);
      }
      return;
    }

    // Controls are visible -> hide controls immediately
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    showControlsRef.current = false;
    setShowControls(false);
  }, [activeVideo, applyImperativeProgress, startControlsTimeout]);

  // ─── Dedicated Play/Pause Button Click (Direct toggle) ─────────────────
  const handlePlayPauseBtnClick = useCallback((e) => {
    if (e?.stopPropagation) e.stopPropagation();
    if (isSettingsOpen || isQualityMenuOpen || isPostMenuOpen) {
      setIsSettingsOpen(false);
      setIsQualityMenuOpen(false);
      setIsPostMenuOpen(false);
    }

    const el = getActiveEl();
    if (!el) return;

    if (watchParty) {
      userActionCooldownRef.current = Date.now() + 900;
      const isAtEnd = el.ended || (Number.isFinite(el.duration) && el.duration > 1 && el.currentTime >= el.duration - 0.35);
      if (el.paused || isAtEnd) {
        audioPlaybackManager.pauseAllAudio();
        pauseAllOtherVideos(el);
        const playFrom = isAtEnd ? 0 : (el.currentTime || 0);
        if (isAtEnd) {
          el.currentTime = 0;
          setCurrentTime(0);
          if (el.duration > 0) applyImperativeProgress(0, el.duration);
        }
        el.play().catch(() => {});
        setIsPaused(false);
        setHasStartedPlayback(true);
        if (onPlay) onPlay(playFrom);
        startControlsTimeout(4000);
      } else {
        el.pause();
        setIsPaused(true);
        if (onPause) onPause(el.currentTime);
        showControlsRef.current = true;
        setShowControls(true);
        if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
      }
      return;
    }

    if (el.paused) {
      audioPlaybackManager.pauseAllAudio();
      pauseAllOtherVideos(el);
      el.dataset.userPaused = 'false';
      el.play().catch(() => {});
      setIsPaused(false);
      setHasStartedPlayback(true);
      startControlsTimeout(4000);
    } else {
      el.dataset.userPaused = 'true';
      el.pause();
      setIsPaused(true);
      showControlsRef.current = true;
      setShowControls(true);
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    }
  }, [isSettingsOpen, isQualityMenuOpen, isPostMenuOpen, activeVideo, startControlsTimeout, watchParty, onPlay, onPause]);

  // ─── Video Area Click: Desktop ignores clicks outside center button; Mobile toggles controls & double-tap seeks ───
  const handleVideoAreaClick = useCallback((e) => {
    e.stopPropagation();
    if (isSettingsOpen || isQualityMenuOpen || isPostMenuOpen) {
      setIsSettingsOpen(false);
      setIsQualityMenuOpen(false);
      setIsPostMenuOpen(false);
      return;
    }

    // Desktop (PC): hover/cursor controls visibility; clicking anywhere outside the center play/pause button does nothing
    if (!isMobileDevice) {
      return;
    }

    // Mobile: if cover center play button is showing, start playback
    if (showCenterPlayBtn) {
      handleCenterPlayClick(e);
      return;
    }

    // Mobile: instant 0ms single-tap controls toggle + double-tap left/right -10s/+10s seek
    const rect = containerRef.current?.getBoundingClientRect();
    if (!isAdPlaying && rect && rect.width > 0 && typeof e.clientX === 'number') {
      const relX = (e.clientX - rect.left) / rect.width;
      const tapZone = relX < 0.34 ? 'left' : (relX > 0.66 ? 'right' : 'center');
      const now = Date.now();
      const prevTap = lastTapInfoRef.current;

      if (tapZone !== 'center' && prevTap.side === tapZone && (now - prevTap.time) < 280) {
        // Double tap confirmed -> restore pre-first-tap controls visibility and seek -10s / +10s
        lastTapInfoRef.current = { time: now, side: tapZone, prevControls: prevTap.prevControls };

        if (showControlsRef.current !== prevTap.prevControls) {
          showControlsRef.current = prevTap.prevControls;
          setShowControls(prevTap.prevControls);
          if (prevTap.prevControls) {
            startControlsTimeout(4000);
          } else if (controlsTimeoutRef.current) {
            clearTimeout(controlsTimeoutRef.current);
          }
        }

        const delta = tapZone === 'left' ? -10 : 10;
        handleSeekOffset(delta);

        const prevAccum = doubleTapAccumRef.current;
        const nextSeconds = prevAccum.side === tapZone ? prevAccum.seconds + 10 : 10;
        doubleTapAccumRef.current = { side: tapZone, seconds: nextSeconds };
        setDoubleTapFeedback({ side: tapZone, seconds: nextSeconds, id: now });

        if (doubleTapClearTimerRef.current) clearTimeout(doubleTapClearTimerRef.current);
        doubleTapClearTimerRef.current = setTimeout(() => {
          doubleTapAccumRef.current = { side: null, seconds: 0 };
          setDoubleTapFeedback(null);
        }, 600);
        return;
      }

      lastTapInfoRef.current = { time: now, side: tapZone, prevControls: showControlsRef.current };
    }

    executeSingleVideoTap();
  }, [showCenterPlayBtn, handleCenterPlayClick, isSettingsOpen, isQualityMenuOpen, isPostMenuOpen, isMobileDevice, isAdPlaying, handleSeekOffset, executeSingleVideoTap, startControlsTimeout]);

  const handleVideoClick = handleVideoAreaClick;

  const toggleMute = useCallback((e) => {
    e.stopPropagation();
    const nextMuted = !isMuted;
    if (!nextMuted) {
      // Unmuting video -> pause any playing audio file so audio and video never overlap
      const el = getActiveEl();
      if (el && !el.paused) {
        audioPlaybackManager.pauseAllAudio();
      }
    }
    if (onMuteChange) {
      onMuteChange(nextMuted);
    } else {
      setIsMuted(nextMuted);
    }
    if (showControlsRef.current) {
      startControlsTimeout(4000);
    }
  }, [isMuted, onMuteChange, setIsMuted, startControlsTimeout, activeVideo]);

  const formatTime = (s) => {
    if (!s || isNaN(s)) return '0:00';
    const m = Math.floor(s / 60); const sec = Math.floor(s % 60);
    return `${m}:${sec < 10 ? '0' : ''}${sec}`;
  };

  const changePlaybackRate = useCallback((rate) => { setPlaybackRate(rate); setIsSettingsOpen(false); }, []);

  const exitFullscreenSync = useCallback(() => {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;
    if (fsEl) {
      setIsFsTransitioning(true);
      const exit = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
      if (exit) {
        exit.call(document).catch(() => {});
      }
    }
  }, []);

  const toggleFullscreen = useCallback((e) => {
    if (e?.stopPropagation) e.stopPropagation();
    const container = containerRef.current;
    if (!container) return;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;
    if (!fsEl) {
      setIsQualityMenuOpen(false);
      setIsSettingsOpen(false);
      setIsPostMenuOpen(false);
      setIsFsTransitioning(true);
      if (fsTransitionTimerRef.current) clearTimeout(fsTransitionTimerRef.current);

      if (isMobileDevice) {
        // Pre-lock target layout & kick off native landscape rotation simultaneously with requestFullscreen
        // so Portrait Dock never flashes before Landscape Dock settles.
        fsLandscapeLockPendingRef.current = true;
        setIsFullscreenLandscape(true);
        if (Capacitor.isNativePlatform()) {
          setNativeImmersiveFullscreen(true).catch(() => {});
        }
        lockWatchPartyLandscape().catch(() => {});
      } else {
        setIsFullscreenLandscape(true);
      }

      const req = container.requestFullscreen || container.webkitRequestFullscreen || container.mozRequestFullScreen || container.msRequestFullscreen;
      if (req) {
        req.call(container).catch(() => {
          fsLandscapeLockPendingRef.current = false;
          setIsFsTransitioning(false);
        });
      }

      // Reveal settled controls smoothly once rotation/fullscreen transition completes
      fsTransitionTimerRef.current = setTimeout(() => {
        fsTransitionTimerRef.current = null;
        fsLandscapeLockPendingRef.current = false;
        setIsFsTransitioning(false);
        showControlsRef.current = true;
        setShowControls(true);
        startControlsTimeout(4000);
      }, isMobileDevice ? 280 : 120);
    } else {
      exitFullscreenSync();
    }
  }, [isMobileDevice, startControlsTimeout, exitFullscreenSync]);

  // Track live viewport orientation while in fullscreen (Portrait vs Landscape X-style layout)
  const [isFullscreenLandscape, setIsFullscreenLandscape] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : false
  );

  useEffect(() => {
    if (!isFullscreen || typeof window === 'undefined') return undefined;
    const syncOrient = () => {
      const wide = window.innerWidth > window.innerHeight;
      // Ignore transient portrait dimensions while initial mobile landscape rotation is still animating
      if (fsLandscapeLockPendingRef.current && !wide) return;
      setIsFullscreenLandscape(wide);
      if (wide && fsLandscapeLockPendingRef.current) {
        fsLandscapeLockPendingRef.current = false;
        if (fsTransitionTimerRef.current) {
          clearTimeout(fsTransitionTimerRef.current);
          fsTransitionTimerRef.current = setTimeout(() => {
            fsTransitionTimerRef.current = null;
            setIsFsTransitioning(false);
            showControlsRef.current = true;
            setShowControls(true);
            startControlsTimeout(4000);
          }, 50);
        }
      }
    };
    syncOrient();
    window.addEventListener('resize', syncOrient);
    window.addEventListener('orientationchange', syncOrient);
    return () => {
      window.removeEventListener('resize', syncOrient);
      window.removeEventListener('orientationchange', syncOrient);
    };
  }, [isFullscreen, startControlsTimeout]);

  // Auto-rotate to landscape on fullscreen entry without bouncing back to portrait.
  // Only allow physical sensor switch back to portrait AFTER the phone has actually been
  // held sideways in landscape (a deliberate physical twist from landscape -> portrait).
  const fsOrientationStateRef = useRef('landscape');
  const wasFullscreenRef = useRef(false);

  useEffect(() => {
    if (!isFullscreen) {
      if (wasFullscreenRef.current) {
        wasFullscreenRef.current = false;
        fsOrientationStateRef.current = 'portrait';
        lockPortrait().catch(() => {});
        setNativeImmersiveFullscreen(false).catch(() => {});
      }
      return undefined;
    }

    wasFullscreenRef.current = true;
    if (!isMobileDevice) return undefined;

    let cancelled = false;
    let sensorStartTimer = null;
    let tiltHoldTimer = null;
    let pendingTiltTarget = null;
    let sawPhysicalLandscape = false;

    fsOrientationStateRef.current = 'landscape';
    setIsFullscreenLandscape(true);
    lockWatchPartyLandscape().catch(() => {});
    if (Capacitor.isNativePlatform()) {
      setNativeImmersiveFullscreen(true).catch(() => {});
    }

    const handleDeviceOrientation = (ev) => {
      if (cancelled || typeof ev.beta !== 'number' || typeof ev.gamma !== 'number') return;
      const absBeta = Math.abs(ev.beta);
      const absGamma = Math.abs(ev.gamma);
      // Ignore flat-on-table readings
      if (absBeta < 18 && absGamma < 18) return;

      const isPhysicallyLandscape = absGamma >= 45 && absBeta <= 35;
      const isPhysicallyPortrait = absBeta >= 62 && absBeta <= 118 && absGamma <= 22;

      if (isPhysicallyLandscape) {
        sawPhysicalLandscape = true;
      }

      let desired = null;
      if (isPhysicallyPortrait && sawPhysicalLandscape) {
        // User physically rotated from landscape back to upright portrait -> honor portrait fullscreen
        desired = 'portrait';
      } else if (isPhysicallyLandscape) {
        desired = 'landscape';
      }

      if (!desired || desired === fsOrientationStateRef.current) {
        if (tiltHoldTimer && pendingTiltTarget !== desired) {
          clearTimeout(tiltHoldTimer);
          tiltHoldTimer = null;
          pendingTiltTarget = null;
        }
        return;
      }

      if (pendingTiltTarget !== desired) {
        if (tiltHoldTimer) clearTimeout(tiltHoldTimer);
        pendingTiltTarget = desired;
        tiltHoldTimer = setTimeout(() => {
          if (cancelled) return;
          fsOrientationStateRef.current = desired;
          pendingTiltTarget = null;
          tiltHoldTimer = null;
          if (desired === 'portrait') {
            lockPortrait().catch(() => {});
            setIsFullscreenLandscape(false);
          } else {
            lockWatchPartyLandscape().catch(() => {});
            setIsFullscreenLandscape(true);
          }
        }, 650);
      }
    };

    if (typeof window !== 'undefined') {
      sensorStartTimer = setTimeout(() => {
        if (!cancelled) {
          window.addEventListener('deviceorientation', handleDeviceOrientation, { passive: true });
        }
      }, 1000);
    }

    return () => {
      cancelled = true;
      if (sensorStartTimer) clearTimeout(sensorStartTimer);
      if (tiltHoldTimer) clearTimeout(tiltHoldTimer);
      if (typeof window !== 'undefined') {
        window.removeEventListener('deviceorientation', handleDeviceOrientation);
      }
    };
  }, [isFullscreen, isMobileDevice]);

  // Clean up orientation lock on unmount ONLY if this player was the one holding fullscreen
  useEffect(() => {
    return () => {
      if (wasFullscreenRef.current) {
        wasFullscreenRef.current = false;
        lockPortrait().catch(() => {});
        setNativeImmersiveFullscreen(false).catch(() => {});
      }
    };
  }, []);

  const handlePointerMove = useCallback((e) => {
    // Strictly ignore touch/pen events so mobile taps never pre-open controls before click
    if (isMobileDevice || (e && e.pointerType && e.pointerType !== 'mouse')) return;
    if (isSettingsOpen || isQualityMenuOpen || isPostMenuOpen) {
      if (!showControlsRef.current) {
        showControlsRef.current = true;
        setShowControls(true);
      }
      return;
    }
    const isFs = !!document.fullscreenElement;
    if (isFs) {
      const t = 10;
      if (e.clientX <= t || e.clientX >= window.innerWidth - t || e.clientY <= t || e.clientY >= window.innerHeight - t) {
        if (showControlsRef.current) {
          showControlsRef.current = false;
          setShowControls(false);
        }
        if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
        return;
      }
    }
    if (!showControlsRef.current) {
      showControlsRef.current = true;
      setShowControls(true);
    }
    startControlsTimeout(4000);
  }, [isMobileDevice, isSettingsOpen, isQualityMenuOpen, isPostMenuOpen, startControlsTimeout]);

  const handlePointerEnter = useCallback((e) => {
    // Strictly ignore touch/pen events so mobile taps never pre-open controls before click
    if (isMobileDevice || (e && e.pointerType && e.pointerType !== 'mouse')) return;
    if (!showControlsRef.current) {
      showControlsRef.current = true;
      setShowControls(true);
    }
    startControlsTimeout(4000);
  }, [isMobileDevice, startControlsTimeout]);

  const handlePointerLeave = useCallback((e) => {
    // Desktop cursor-sensitive behavior: hide controls cleanly when mouse leaves while playing
    if (isMobileDevice || (e && e.pointerType && e.pointerType !== 'mouse')) return;
    if (isSettingsOpen || isQualityMenuOpen || isPostMenuOpen || isScrubbingRef.current) return;
    const el = getActiveEl();
    if (el && el.paused) return;
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    showControlsRef.current = false;
    setShowControls(false);
  }, [isMobileDevice, isSettingsOpen, isQualityMenuOpen, isPostMenuOpen, activeVideo]);

  // ─────────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────────
  // Calculate aspect ratio and styles based on natural dimensions
  const hasDimensions = naturalDimensions && naturalDimensions.width && naturalDimensions.height;
  const isTweet = className && className.includes('quoted-player');

  const richVideoBg = 'radial-gradient(circle at 50% 50%, rgba(30, 41, 59, 0.5) 0%, rgba(10, 15, 26, 0.95) 100%), #0a0e17';

  let containerStyle = {};
  let orientationClass = '';
  if (isFullscreen) {
    containerStyle = {
      width: '100vw',
      height: '100vh',
      maxWidth: '100vw',
      maxHeight: '100vh',
      aspectRatio: 'unset',
      background: '#000000',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      margin: 0,
      padding: 0,
      borderRadius: 0,
      position: 'fixed',
      inset: 0,
      zIndex: 999999,
    };
  } else if (watchParty) {
    containerStyle = {
      width: '100%',
      height: '100%',
      background: '#0a0e17',
    };
  } else if (isTweet) {
    containerStyle = {
      aspectRatio: '16/9',
      width: '100%',
      background: richVideoBg,
    };
  } else if (hasDimensions) {
    const { width, height } = naturalDimensions;
    const ratio = width / height;

    if (ratio < 0.85) {
      // Portrait / Vertical video: strict bounded frame, video cleanly centered inside
      orientationClass = 'media-orient-portrait';
      containerStyle = {
        width: '100%',
        background: richVideoBg,
      };
    } else if (ratio <= 1.08) {
      // Square / near-square video: keeps its natural aspect ratio within max-height bounds
      orientationClass = 'media-orient-square';
      containerStyle = {
        aspectRatio: `${width}/${height}`,
        width: '100%',
        background: richVideoBg,
      };
    } else {
      // Landscape video: unconstrained natural aspect ratio unless ultra-thin (> 2.65)
      orientationClass = 'media-orient-landscape';
      const clampedLandscape = Math.min(ratio, 2.65);
      containerStyle = {
        aspectRatio: `${clampedLandscape}`,
        width: '100%',
        background: ratio > 2.65 ? richVideoBg : '#0a0e17',
      };
    }
  } else {
    orientationClass = 'media-orient-landscape';
    containerStyle = {
      aspectRatio: '16 / 9',
      background: richVideoBg,
      width: '100%',
    };
  }

  const videoStyle = (id) => {
    const isActive = activeVideo === id;
    if (isFullscreen) {
      return {
        display: 'block',
        width: '100%',
        height: '100%',
        maxWidth: '100%',
        maxHeight: '100%',
        objectFit: 'contain',
        position: 'absolute',
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%) translateZ(0)',
        opacity: isActive ? 1 : 0,
        pointerEvents: isActive ? 'auto' : 'none',
        zIndex: isActive ? 1 : 0,
        transition: 'opacity 0.08s linear',
        willChange: 'transform',
        backfaceVisibility: 'hidden',
      };
    }
    const forceAbsolute = hasDimensions || isTweet || watchParty;
    return {
      display: 'block',
      width: '100%',
      height: forceAbsolute ? '100%' : 'auto',
      objectFit: 'contain',
      position: forceAbsolute ? 'absolute' : (isActive ? 'relative' : 'absolute'),
      top: 0, left: 0,
      opacity: isActive ? 1 : 0,
      pointerEvents: isActive ? 'auto' : 'none',
      zIndex: isActive ? 1 : 0,
      transition: 'opacity 0.08s linear',
      transform: 'translateZ(0)',
      willChange: 'transform',
      backfaceVisibility: 'hidden',
    };
  };

  const handleFsAuthorClick = useCallback((e) => {
    e.stopPropagation();
    if (!postAuthor || !onAuthorClick) return;
    exitFullscreenSync();
    setTimeout(() => {
      onAuthorClick(postAuthor);
    }, 140);
  }, [postAuthor, onAuthorClick, exitFullscreenSync]);

  const handleFsMenuItemClick = useCallback((item, e) => {
    e.stopPropagation();
    setIsPostMenuOpen(false);
    if (!item || typeof item.onClick !== 'function') return;
    if (item.closesFullscreen) {
      exitFullscreenSync();
      setTimeout(() => {
        item.onClick(e);
      }, 150);
    } else {
      item.onClick(e);
      startControlsTimeout(4000);
    }
  }, [exitFullscreenSync, startControlsTimeout]);

  const trimmedCaption = typeof postCaption === 'string' ? postCaption.trim() : '';
  const hasFsPostMenu = Array.isArray(postMenuItems) && postMenuItems.length > 0;

  const renderFsAuthorMeta = () => {
    if (!postAuthor) return null;
    const displayName = postAuthor.profile?.displayName || postAuthor.displayName || postAuthor.username || 'Kullanıcı';
    const rawAvatar = postAuthor.profile?.avatar || postAuthor.avatar || '';
    const avatarSrc = getAvatarUrl(rawAvatar, DEFAULT_USER_AVATAR);

    return (
      <div
        className={`native-fs-meta ${isFullscreenLandscape ? 'is-landscape' : 'is-portrait'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="native-fs-author-row"
          onClick={handleFsAuthorClick}
          disabled={!onAuthorClick}
        >
          <img
            src={avatarSrc}
            alt=""
            className="native-fs-author-avatar"
            onError={(e) => handleAvatarImageError(e, rawAvatar, DEFAULT_USER_AVATAR)}
          />
          <div className="native-fs-author-names">
            <span className="native-fs-author-display">
              <span className="native-fs-author-display-text">{displayName}</span>
              <UserBadges user={postAuthor} size={14} interactive={false} />
            </span>
            {postAuthor.username && (
              <span className="native-fs-author-handle">@{postAuthor.username}</span>
            )}
          </div>
        </button>
        {trimmedCaption && (
          <p className="native-fs-caption">{trimmedCaption}</p>
        )}
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      className={`native-player-container left-aligned v16-scale ${orientationClass} ${className || ''} ${isFullscreen ? 'is-fullscreen' : ''} ${isFsTransitioning ? 'is-fs-transitioning' : ''} ${isQualityMenuOpen || isSettingsOpen || isPostMenuOpen ? 'has-open-menu' : ''}`}
      style={containerStyle}
      onClick={handleVideoAreaClick}
      onPointerMove={handlePointerMove}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      {isProcessingOverlayVisible && (
        <div className="native-video-transcoding-overlay" onClick={(e) => e.stopPropagation()}>
          <div className="native-transcoding-card">
            <div className="native-transcoding-header">
              <div className="native-transcoding-spinner" />
              <span className="native-transcoding-title">Kaliteler Ayrıştırılıyor</span>
            </div>
            <div className="native-transcoding-stage">
              {processingStage || 'Alt çözünürlükler işleniyor...'}
            </div>
            <div className="native-transcoding-bar-track">
              <div 
                className="native-transcoding-bar-fill" 
                style={{ width: `${Math.max(5, Math.min(100, processingProgress))}%` }} 
              />
            </div>
            <div className="native-transcoding-footer">
              <span>%{processingProgress} Tamamlandı</span>
              <span>Kalan: {estimatedTime || 'Hesaplanıyor...'}</span>
            </div>
          </div>
        </div>
      )}

      {!watchParty && isWaiting && (
        <div className="native-loader-overlay">
          <div className="pro-spinner" />
        </div>
      )}

      {/* YouTube / WatchParty Style Double Tap Seek Overlay */}
      {doubleTapFeedback && (
        <div
          key={doubleTapFeedback.id}
          className={`yt-double-tap-feedback ${doubleTapFeedback.side}`}
          aria-hidden="true"
        >
          <div className="yt-double-tap-ripple">
            <div className="yt-double-tap-arrows">
              {doubleTapFeedback.side === 'left' ? (
                <>
                  <RotateCcw size={28} />
                  <span>-{doubleTapFeedback.seconds} sn</span>
                </>
              ) : (
                <>
                  <RotateCw size={28} />
                  <span>+{doubleTapFeedback.seconds} sn</span>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Ambient backdrop skipped under perf-lite to eliminate 36px Gaussian blur GPU cost */}
      {!useSingleVideoMode && (
        <div
          className="native-player-backdrop"
          style={effectivePoster ? { backgroundImage: `url(${effectivePoster})` } : undefined}
          aria-hidden="true"
        />
      )}

      {/* Mandatory Cover Poster: stays locked until playback actively starts */}
      {!hasStartedPlayback && (
        <div
          className={`native-cover-poster ${!effectivePoster ? 'native-fallback-cover' : ''}`}
          style={effectivePoster ? { backgroundImage: `url(${effectivePoster})` } : undefined}
          aria-hidden="true"
        >
          {!effectivePoster && (
            <div className="native-fallback-cover-content">
              <Film className="native-fallback-icon" />
              <span className="native-fallback-label">Oxypace Video</span>
            </div>
          )}
        </div>
      )}

      {/* Glassmorphic Center Play Button Overlay on Video Cover (Only clicking the button itself starts playback) */}
      {showCenterPlayBtn && (
        <div
          className="native-center-play-overlay"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="native-center-play-btn"
            onClick={handleCenterPlayClick}
            aria-label="Videoyu Oynat"
          >
            <Play className="native-center-play-icon" />
          </button>
        </div>
      )}

      {/* VIDEO A */}
      <video
        ref={videoRefA}
        data-watchparty-video={watchParty ? 'true' : undefined}
        poster={effectivePoster || undefined}
        className="native-video-element"
        style={videoStyle('A')}
        playsInline loop={!isAdPlaying && !watchParty}
        preload={activeVideo === 'A' ? (watchParty ? "auto" : "metadata") : "none"}
        muted={isMuted}
        crossOrigin={shouldUseAnonymousCors(src) ? "anonymous" : undefined}
        onClick={handleVideoAreaClick}
        onTimeUpdate={activeVideo === 'A' ? handleTimeUpdate : undefined}
        onLoadedMetadata={activeVideo === 'A' ? handleLoadedMetadataActive : undefined}
        onWaiting={activeVideo === 'A' ? handleWaiting : undefined}
        onStalled={activeVideo === 'A' ? handleWaiting : undefined}
        onPlaying={activeVideo === 'A' ? handlePlaying : undefined}
        onCanPlay={activeVideo === 'A' ? handleCanPlay : undefined}
        onEnded={activeVideo === 'A' ? handleVideoEnded : undefined}
        onError={activeVideo === 'A' ? handleVideoError : undefined}
      />

      {/* VIDEO B (Desktop dual-buffer only; omitted on native/low-end to halve hardware decoder count) */}
      {!useSingleVideoMode && (
        <video
          ref={videoRefB}
          data-watchparty-video={watchParty ? 'true' : undefined}
          poster={effectivePoster || undefined}
          className="native-video-element"
          style={videoStyle('B')}
          playsInline loop={!isAdPlaying && !watchParty}
          preload={activeVideo === 'B' ? (watchParty ? "auto" : "metadata") : "none"}
          muted={isMuted}
          crossOrigin={shouldUseAnonymousCors(src) ? "anonymous" : undefined}
          onClick={handleVideoAreaClick}
          onTimeUpdate={activeVideo === 'B' ? handleTimeUpdate : undefined}
          onLoadedMetadata={activeVideo === 'B' ? handleLoadedMetadataActive : undefined}
          onWaiting={activeVideo === 'B' ? handleWaiting : undefined}
          onStalled={activeVideo === 'B' ? handleWaiting : undefined}
          onPlaying={activeVideo === 'B' ? handlePlaying : undefined}
          onCanPlay={activeVideo === 'B' ? handleCanPlay : undefined}
          onEnded={activeVideo === 'B' ? handleVideoEnded : undefined}
          onError={activeVideo === 'B' ? handleVideoError : undefined}
        />
      )}

      {isAdPlaying && (
        <div className="ad-overlay-container">
          <div className="ad-badge-top-left">Sponsorlu Reklam</div>
          {canSkipAd ? (
            <button className="ad-skip-btn" onClick={skipAd}>
              Reklamı Geç
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginLeft: '4px' }}>
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>
          ) : (
            <div className="ad-skip-timer">
              Reklamı Geçmek İçin Son {adCountdown} saniye...
            </div>
          )}
        </div>
      )}

      {!showCenterPlayBtn && !watchParty && !isFullscreen && (
        <button className={`native-mute-toggle ${!showControls ? 'controls-hidden' : ''}`} onClick={toggleMute} aria-label="Sesi Kapat / Aç">
          {isMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>
      )}

      {/* Unified Center Play / Pause Button (Same on Mobile & Desktop Web) */}
      {!showCenterPlayBtn && !isFullscreen && !isAdPlaying && !isWaiting && (
        <button
          type="button"
          className={`native-center-toggle-btn ${!showControls ? 'controls-hidden' : ''}`}
          onClick={handlePlayPauseBtnClick}
          aria-label={isPaused ? 'Oynat' : 'Duraklat'}
        >
          {isPaused ? (
            <Play size={22} fill="currentColor" style={{ marginLeft: '2px' }} />
          ) : (
            <Pause size={22} fill="currentColor" />
          )}
        </button>
      )}

      {/* Fullscreen Top Bar — Back button on left; Landscape Pill + Standalone Three-Dot Menu on right */}
      {isFullscreen && !showCenterPlayBtn && (
        <div className={`native-fs-topbar ${!showControls ? 'controls-hidden' : ''}`}>
          <button
            type="button"
            className="native-fs-back-btn"
            onClick={toggleFullscreen}
            aria-label="Tam Ekrandan Çık"
            title="Tam Ekrandan Çık"
          >
            <ArrowLeft size={20} strokeWidth={2.2} />
          </button>

          <div className="native-fs-top-right-group" onClick={(e) => e.stopPropagation()}>
            {isFullscreenLandscape && (
              <div className="native-fs-pill">
                {!isAdPlaying && (
                  <>
                    <button
                      type="button"
                      className={`native-fs-pill-btn ${isQualityMenuOpen ? 'active' : ''}`}
                      onClick={(e) => { e.stopPropagation(); setIsQualityMenuOpen((v) => !v); setIsSettingsOpen(false); setIsPostMenuOpen(false); }}
                      title="Video Kalitesi"
                    >
                      {qualityMode === 'auto' ? 'Oto' : (qualityMode === 'original' ? (effectiveOriginalHeight ? `${effectiveOriginalHeight}p` : 'Orijinal') : `${qualityMode}p`)}
                    </button>
                    <button
                      type="button"
                      className={`native-fs-pill-btn ${isSettingsOpen ? 'active' : ''}`}
                      onClick={(e) => { e.stopPropagation(); setIsSettingsOpen((v) => !v); setIsQualityMenuOpen(false); setIsPostMenuOpen(false); }}
                      title="Oynatma Hızı"
                    >
                      {playbackRate === 1 ? '1x' : `${playbackRate}x`}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="native-fs-pill-btn icon-only"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Sesi Aç' : 'Sesi Kapat'}
                  title={isMuted ? 'Sesi Aç' : 'Sesi Kapat'}
                >
                  {isMuted ? <VolumeX size={19} /> : <Volume2 size={19} />}
                </button>
                <button
                  type="button"
                  className="native-fs-pill-btn icon-only"
                  onClick={toggleFullscreen}
                  aria-label="Tam Ekrandan Çık"
                  title="Tam Ekrandan Çık"
                >
                  <Minimize size={19} />
                </button>

                {isQualityMenuOpen && (
                  <div className="native-quality-menu native-fs-dropdown-down" onClick={(e) => e.stopPropagation()}>
                    {availableQualities.map((item) => (
                      <div key={item.value} className={`quality-item ${qualityMode === item.value ? 'active' : ''}`} onClick={() => handleQualityChange(item.value)}>
                        <span>{item.label}</span>
                        {qualityMode === item.value && <Check size={14} />}
                      </div>
                    ))}
                  </div>
                )}

                {isSettingsOpen && (
                  <div className="native-speed-menu native-fs-dropdown-down" onClick={(e) => e.stopPropagation()}>
                    {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                      <div key={rate} className={`speed-item ${playbackRate === rate ? 'active' : ''}`} onClick={() => changePlaybackRate(rate)}>
                        <span>{rate === 1 ? 'Normal' : `${rate}x`}</span>
                        {playbackRate === rate && <Check size={14} />}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {hasFsPostMenu && (
              <div className="native-fs-more-wrap">
                <button
                  type="button"
                  className={`native-fs-more-btn ${isPostMenuOpen ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsPostMenuOpen((v) => !v);
                    setIsQualityMenuOpen(false);
                    setIsSettingsOpen(false);
                  }}
                  aria-label="Gönderi seçenekleri"
                  aria-haspopup="true"
                  aria-expanded={isPostMenuOpen}
                  title="Daha Fazla"
                >
                  <MoreHorizontal size={20} />
                </button>

                {isPostMenuOpen && (
                  <div className="native-fs-more-menu" onClick={(e) => e.stopPropagation()}>
                    {postMenuItems.map((item) => (
                      <div key={item.id}>
                        {item.dividerBefore && <div className="native-fs-more-divider" />}
                        <button
                          type="button"
                          className={`native-fs-more-item ${item.danger ? 'is-danger' : ''}`}
                          onClick={(e) => handleFsMenuItemClick(item, e)}
                        >
                          {item.icon && <span className="native-fs-more-icon">{item.icon}</span>}
                          <span className="native-fs-more-label">{item.label}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {!showCenterPlayBtn && (
        <div
          className={`native-controls-ui is-always-visible ${!showControls ? 'controls-hidden' : ''} ${(hasStartedPlayback || currentTime > 0) ? 'has-started' : ''} ${isFullscreen ? (isFullscreenLandscape ? 'fs-landscape-dock' : 'fs-portrait-dock') : ''}`}
        >
          <div className="native-controls-gradient" aria-hidden="true" />

          {isFullscreen && isFullscreenLandscape ? (
            /* Landscape Fullscreen Bottom Dock (X-style): Author/Caption above [Play/Pause] [Flat Timeline] [Time] */
            <div className="native-fs-landscape-dock-inner">
              {renderFsAuthorMeta()}
              <div className="native-fs-landscape-bar">
                <button
                  type="button"
                  className="native-fs-play-btn"
                  onClick={handlePlayPauseBtnClick}
                  aria-label={isPaused ? 'Oynat' : 'Duraklat'}
                >
                  {isPaused ? <Play size={22} fill="currentColor" /> : <Pause size={22} fill="currentColor" />}
                </button>

                <div className="native-fs-landscape-timeline-slot">
                  <TimelineScrubPreview
                    currentTime={currentTime}
                    duration={duration}
                    previewSrc={src360 || src144 || srcOriginal || resolveVideoUrl(src)}
                    containerRef={containerRef}
                    fillRef={progressFillRef}
                    thumbRef={progressThumbRef}
                    disabled={isAdPlaying}
                    formatTime={formatTime}
                    onScrubStart={(t) => {
                      isScrubbingRef.current = true;
                      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
                      showControlsRef.current = true;
                      setShowControls(true);
                      if (Number.isFinite(t)) setCurrentTime(t);
                    }}
                    onScrubMove={(t) => {
                      if (Number.isFinite(t)) setCurrentTime(t);
                    }}
                    onScrubEnd={() => {
                      isScrubbingRef.current = false;
                      const el = getActiveEl();
                      if (el && !el.paused) startControlsTimeout(4000);
                    }}
                    onCommitSeek={handleCommitSeek}
                    className={`native-yt-timeline fs-flat-timeline ${isAdPlaying ? 'ad-locked' : ''}`}
                  />
                </div>

                <div className="native-time-display native-fs-time">
                  <span>{formatTime(currentTime)}</span>
                  <span className="native-time-sep">/</span>
                  <span>{formatTime(duration)}</span>
                </div>
              </div>
            </div>
          ) : isFullscreen ? (
            /* Portrait Fullscreen Bottom Dock (X-style): Author/Caption -> Flat Timeline -> Controls Row */
            <div className="native-fs-portrait-dock-inner">
              {renderFsAuthorMeta()}
              <TimelineScrubPreview
                currentTime={currentTime}
                duration={duration}
                previewSrc={src360 || src144 || srcOriginal || resolveVideoUrl(src)}
                containerRef={containerRef}
                fillRef={progressFillRef}
                thumbRef={progressThumbRef}
                disabled={isAdPlaying}
                formatTime={formatTime}
                onScrubStart={(t) => {
                  isScrubbingRef.current = true;
                  if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
                  showControlsRef.current = true;
                  setShowControls(true);
                  if (Number.isFinite(t)) setCurrentTime(t);
                }}
                onScrubMove={(t) => {
                  if (Number.isFinite(t)) setCurrentTime(t);
                }}
                onScrubEnd={() => {
                  isScrubbingRef.current = false;
                  const el = getActiveEl();
                  if (el && !el.paused) startControlsTimeout(4000);
                }}
                onCommitSeek={handleCommitSeek}
                className={`native-yt-timeline fs-flat-timeline ${isAdPlaying ? 'ad-locked' : ''}`}
              />

              <div className="native-bottom-row native-fs-portrait-row">
                <div className="native-left-controls">
                  <button
                    type="button"
                    className="native-fs-play-btn"
                    onClick={handlePlayPauseBtnClick}
                    aria-label={isPaused ? 'Oynat' : 'Duraklat'}
                  >
                    {isPaused ? <Play size={21} fill="currentColor" /> : <Pause size={21} fill="currentColor" />}
                  </button>
                  <div className="native-time-display native-fs-time">
                    <span>{formatTime(currentTime)}</span>
                    <span className="native-time-sep">/</span>
                    <span>{formatTime(duration)}</span>
                  </div>
                </div>

                <div className="native-right-controls">
                  {!isAdPlaying && (
                    <>
                      <button
                        type="button"
                        className={`native-quality-btn ${isQualityMenuOpen ? 'active' : ''}`}
                        onClick={(e) => { e.stopPropagation(); setIsQualityMenuOpen((v) => !v); setIsSettingsOpen(false); setIsPostMenuOpen(false); }}
                        title="Video Kalitesi"
                      >
                        {qualityMode === 'auto' ? 'Oto' : (qualityMode === 'original' ? (effectiveOriginalHeight ? `${effectiveOriginalHeight}p` : 'Orijinal') : `${qualityMode}p`)}
                      </button>
                      <button
                        type="button"
                        className={`native-speed-text-btn ${isSettingsOpen ? 'active' : ''}`}
                        onClick={(e) => { e.stopPropagation(); setIsSettingsOpen((v) => !v); setIsQualityMenuOpen(false); setIsPostMenuOpen(false); }}
                        title="Oynatma Hızı"
                      >
                        {playbackRate === 1 ? '1x' : `${playbackRate}x`}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="native-fullscreen-btn"
                    onClick={toggleMute}
                    aria-label={isMuted ? 'Sesi Aç' : 'Sesi Kapat'}
                    title={isMuted ? 'Sesi Aç' : 'Sesi Kapat'}
                  >
                    {isMuted ? <VolumeX size={20} /> : <Volume2 size={20} />}
                  </button>
                  <button
                    type="button"
                    className="native-fullscreen-btn"
                    onClick={toggleFullscreen}
                    title="Tam Ekrandan Çık"
                    aria-label="Tam Ekrandan Çık"
                  >
                    <Minimize size={20} />
                  </button>

                  {isQualityMenuOpen && (
                    <div className="native-quality-menu" onClick={(e) => e.stopPropagation()}>
                      {availableQualities.map((item) => (
                        <div key={item.value} className={`quality-item ${qualityMode === item.value ? 'active' : ''}`} onClick={() => handleQualityChange(item.value)}>
                          <span>{item.label}</span>
                          {qualityMode === item.value && <Check size={14} />}
                        </div>
                      ))}
                    </div>
                  )}

                  {isSettingsOpen && (
                    <div className="native-speed-menu" onClick={(e) => e.stopPropagation()}>
                      {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                        <div key={rate} className={`speed-item ${playbackRate === rate ? 'active' : ''}`} onClick={() => changePlaybackRate(rate)}>
                          <span>{rate === 1 ? 'Normal' : `${rate}x`}</span>
                          {playbackRate === rate && <Check size={14} />}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* Unified Mobile & Web Feed Mode: Clean bottom-row directly above flat bottom-edge timeline */
            <>
              <div className="native-bottom-row">
                <div className="native-left-controls">
                  <div className="native-time-display">
                    <span>{formatTime(currentTime)}</span>
                    <span className="native-time-sep">/</span>
                    <span>{formatTime(duration)}</span>
                  </div>

                  {!isAdPlaying && !isMobileDevice && watchParty && (
                    <>
                      <button className="native-skip-btn" onClick={(e) => handleSeekOffset(-10, e)} title="10 Saniye Geri">
                        <RotateCcw size={16} />
                      </button>
                      <button type="button" className="native-skip-btn" onClick={(e) => handleSeekOffset(10, e)} title="10 Saniye İleri" aria-label="10 Saniye İleri">
                        <RotateCw size={16} />
                      </button>
                    </>
                  )}

                  {watchParty && (
                    <div className="native-volume-inline" onMouseLeave={() => setVolumeSliderOpen(false)}>
                      <button 
                        type="button"
                        className="native-volume-inline-btn" 
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!volumeSliderOpen) {
                            setVolumeSliderOpen(true);
                          } else {
                            toggleMute(e);
                          }
                        }} 
                        title={isMuted ? "Sesi Aç" : "Sesi Kapat"}
                        aria-label={isMuted ? "Sesi Aç" : "Sesi Kapat"}
                      >
                        {isMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                      </button>
                      <input
                        type="range"
                        aria-label="Ses düzeyi"
                        min="0"
                        max="1"
                        step="0.05"
                        value={isMuted ? 0 : volume}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          if (onVolumeChange) onVolumeChange(val);
                          if (val > 0) {
                            if (onMuteChange) onMuteChange(false);
                          } else {
                            if (onMuteChange) onMuteChange(true);
                          }
                        }}
                        className={`native-volume-inline-slider ${!volumeSliderOpen ? 'collapsed' : ''}`}
                      />
                    </div>
                  )}
                </div>

                <div className="native-right-controls">
                  {!isAdPlaying && (
                    <>
                      <button
                        className={`native-quality-btn ${isQualityMenuOpen ? 'active' : ''}`}
                        onClick={e => { e.stopPropagation(); setIsQualityMenuOpen(v => !v); setIsSettingsOpen(false); }}
                        title="Video Kalitesi"
                      >
                        {qualityMode === 'auto' ? 'Oto' : (qualityMode === 'original' ? (effectiveOriginalHeight ? `${effectiveOriginalHeight}p` : 'Orijinal') : `${qualityMode}p`)}
                      </button>

                      <button
                        className={`native-speed-text-btn ${isSettingsOpen ? 'active' : ''}`}
                        onClick={e => { e.stopPropagation(); setIsSettingsOpen(v => !v); setIsQualityMenuOpen(false); }}
                        title="Oynatma Hızı"
                      >
                        {playbackRate === 1 ? '1x' : `${playbackRate}x`}
                      </button>
                    </>
                  )}

                  <button
                    className="native-fullscreen-btn"
                    onClick={toggleFullscreen}
                    title="Tam Ekran"
                    aria-label="Tam Ekran"
                  >
                    <Maximize size={18} />
                  </button>

                  {isQualityMenuOpen && (
                    <div className="native-quality-menu" onClick={e => e.stopPropagation()}>
                      {availableQualities.map(item => (
                        <div key={item.value} className={`quality-item ${qualityMode === item.value ? 'active' : ''}`} onClick={() => handleQualityChange(item.value)}>
                          <span>{item.label}</span>
                          {qualityMode === item.value && <Check size={14} />}
                        </div>
                      ))}
                    </div>
                  )}

                  {isSettingsOpen && (
                    <div className="native-speed-menu" onClick={e => e.stopPropagation()}>
                      {[0.5, 0.75, 1, 1.25, 1.5, 2].map(rate => (
                        <div key={rate} className={`speed-item ${playbackRate === rate ? 'active' : ''}`} onClick={() => changePlaybackRate(rate)}>
                          <span>{rate === 1 ? 'Normal' : `${rate}x`}</span>
                          {playbackRate === rate && <Check size={14} />}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <TimelineScrubPreview
                currentTime={currentTime}
                duration={duration}
                previewSrc={src360 || src144 || srcOriginal || resolveVideoUrl(src)}
                containerRef={containerRef}
                fillRef={progressFillRef}
                thumbRef={progressThumbRef}
                disabled={isAdPlaying || !showControls}
                formatTime={formatTime}
                onScrubStart={(t) => {
                  isScrubbingRef.current = true;
                  if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
                  showControlsRef.current = true;
                  setShowControls(true);
                  if (Number.isFinite(t)) setCurrentTime(t);
                }}
                onScrubMove={(t) => {
                  if (Number.isFinite(t)) setCurrentTime(t);
                }}
                onScrubEnd={() => {
                  isScrubbingRef.current = false;
                  const el = getActiveEl();
                  if (el && !el.paused) startControlsTimeout(4000);
                }}
                onCommitSeek={handleCommitSeek}
                className={`native-yt-timeline feed-edge-timeline ${isAdPlaying ? 'ad-locked' : ''}`}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default VideoPlayer;
