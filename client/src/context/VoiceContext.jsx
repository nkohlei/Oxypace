import { createContext, useContext, useCallback, useRef, useState, useEffect, useMemo } from 'react';
import { useSocket } from './SocketContext';
import { useAuth } from './AuthContext';
import { ConnectionState } from '../utils/voiceConnectionState';
import axios from 'axios';
import { getImageUrl } from '../utils/imageUtils';
import { registerPlugin, Capacitor } from '@capacitor/core';
import { useGlobalStore } from '../store/useGlobalStore';

const CallManager = registerPlugin('CallManager');

const VoiceContext = createContext();
const VoiceRoomMetaContext = createContext({
    activeRoom: null,
    connectionState: null,
    roomStartTime: null,
    hasWatchParty: false,
});

export const useVoice = () => {
    const context = useContext(VoiceContext);
    if (!context) throw new Error('useVoice must be used within VoiceProvider');
    return context;
};

export const useActiveVoiceRoom = () => useContext(VoiceRoomMetaContext);

// Base STUN servers used before /api/voice/token delivers fresh ephemeral HMAC-SHA1 TURN credentials.
// Public free TURN relays are NEVER hardcoded here; Oxypace dedicated Coturn credentials are minted dynamically.
const DEFAULT_ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
];

// Helper to create a 1fps, 16x16 black canvas video track as placeholder
const createPlaceholderVideoTrack = () => {
    try {
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d');
        if (ctx) {
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, 16, 16);
        }
        const stream = canvas.captureStream(1); // 1 Frame Per Second
        const track = stream.getVideoTracks()[0];
        if (track) {
            track.enabled = true;
            track.isPlaceholder = true; // Mark as placeholder
            return track;
        }
    } catch (e) {
        console.error("[WebRTC] Failed to create placeholder video track:", e);
    }
    return null;
};

let sharedSilentAudioCtx = null;
let sharedSilentAudioDest = null;

// Helper to create an in-memory silent audio track as placeholder without touching hardware microphone.
// Using pc.addTrack(placeholderAudioTrack) guarantees W3C WebRTC Unified Plan [[AddTrackMagic]] association
// on both Offerer and Answerer so m=audio is always negotiated as a=sendrecv from join time.
const createPlaceholderAudioTrack = () => {
    try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return null;
        if (!sharedSilentAudioCtx || sharedSilentAudioCtx.state === 'closed') {
            sharedSilentAudioCtx = new AudioContextClass();
            sharedSilentAudioDest = null;
        }
        if (!sharedSilentAudioDest) {
            sharedSilentAudioDest = sharedSilentAudioCtx.createMediaStreamDestination();
            const osc = sharedSilentAudioCtx.createOscillator();
            const gain = sharedSilentAudioCtx.createGain();
            gain.gain.value = 0; // Strictly silent
            osc.connect(gain);
            gain.connect(sharedSilentAudioDest);
            osc.start();
        }
        const baseTrack = sharedSilentAudioDest.stream.getAudioTracks()[0];
        if (baseTrack && baseTrack.readyState === 'live') {
            const track = baseTrack.clone();
            track.enabled = false;
            track.isPlaceholder = true;
            return track;
        }
    } catch (e) {
        console.error("[WebRTC] Failed to create placeholder audio track:", e);
    }
    return null;
};

// Helper to inspect current network speed/saveData hints for low-bandwidth adaptation
const getNetworkProfile = () => {
    try {
        const conn = typeof navigator !== 'undefined'
            ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection)
            : null;
        if (!conn) return { isSlow: false, isVerySlow: false };
        const eff = String(conn.effectiveType || '').toLowerCase();
        const dl = Number(conn.downlink);
        const saveData = Boolean(conn.saveData);
        const isVerySlow = saveData || eff === 'slow-2g' || eff === '2g' || (Number.isFinite(dl) && dl > 0 && dl < 1.2);
        const isSlow = isVerySlow || eff === '3g' || (Number.isFinite(dl) && dl > 0 && dl < 3.0);
        return { isSlow, isVerySlow };
    } catch {
        return { isSlow: false, isVerySlow: false };
    }
};

// Helper to prioritize universally supported H264/VP8 codecs in SDP and enable network-adaptive Opus audio (FEC + DTX)
const prioritizeVideoCodec = (sdp, qualityMode = 'saver') => {
    if (!sdp) return sdp;
    let result = sdp;
    const isHigh = qualityMode === 'high';
    const targetBitrate = isHigh ? 96000 : 36000;
    const targetStereo = isHigh ? 1 : 0;
    // Optimize Opus with in-band FEC & DTX silence suppression so voice stays crystal-clear even on low-bandwidth/lossy networks
    if (result.includes('opus/48000')) {
        const opusMatch = result.match(/a=rtpmap:(\d+)\s+opus\/48000/i);
        const opusPt = opusMatch ? opusMatch[1] : null;
        if (opusPt) {
            const fmtpRegex = new RegExp(`(a=fmtp:${opusPt}\\s+[^\\r\\n]*)`, 'i');
            const applyParam = (fmtp, key, val) => {
                const re = new RegExp(`(?:^|;\\s*)${key}=[^;\\r\\n]*`, 'i');
                if (re.test(fmtp)) {
                    return fmtp.replace(new RegExp(`(${key}=)[^;\\r\\n]*`, 'i'), `$1${val}`);
                }
                return `${fmtp};${key}=${val}`;
            };
            if (fmtpRegex.test(result)) {
                result = result.replace(fmtpRegex, (match) => {
                    let fmtp = match;
                    fmtp = applyParam(fmtp, 'minptime', '10');
                    fmtp = applyParam(fmtp, 'ptime', '20');
                    fmtp = applyParam(fmtp, 'stereo', String(targetStereo));
                    if (isHigh) fmtp = applyParam(fmtp, 'sprop-stereo', '1');
                    fmtp = applyParam(fmtp, 'maxaveragebitrate', String(targetBitrate));
                    fmtp = applyParam(fmtp, 'cbr', '0');
                    fmtp = applyParam(fmtp, 'useinbandfec', '1');
                    fmtp = applyParam(fmtp, 'usedtx', '1');
                    return fmtp;
                });
            } else {
                const stereoPart = isHigh ? 'stereo=1;sprop-stereo=1;' : 'stereo=0;';
                result = result.replace(
                    new RegExp(`(a=rtpmap:${opusPt}\\s+opus\\/48000[^\\r\\n]*)`, 'i'),
                    `$1\r\na=fmtp:${opusPt} minptime=10;ptime=20;${stereoPart}maxaveragebitrate=${targetBitrate};cbr=0;useinbandfec=1;usedtx=1`
                );
            }
        }
    }

    try {
        const lines = result.split('\r\n');
        // Collect video RTPMAP payloads
        const videoCodecs = [];
        for (const line of lines) {
            if (line.startsWith('a=rtpmap:')) {
                const match = line.match(/^a=rtpmap:(\d+)\s+([A-Za-z0-9-]+)\//);
                if (match) {
                    videoCodecs.push({
                        payloadType: match[1],
                        name: match[2].toUpperCase()
                    });
                }
            }
        }

        // Process all m=video lines
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].startsWith('m=video ')) {
                const parts = lines[i].split(' ');
                if (parts.length >= 4) {
                    const media = parts[0];
                    const port = parts[1];
                    const proto = parts[2];
                    const formats = parts.slice(3);

                    // Find preferred formats that actually exist in this m=video line
                    const validPreferred = formats.filter(fmt => {
                        const codec = videoCodecs.find(c => c.payloadType === fmt);
                        return codec && (codec.name === 'H264' || codec.name === 'VP8');
                    });

                    // Sort H264 first, then VP8
                    validPreferred.sort((a, b) => {
                        const nameA = videoCodecs.find(c => c.payloadType === a)?.name;
                        const nameB = videoCodecs.find(c => c.payloadType === b)?.name;
                        if (nameA === 'H264' && nameB !== 'H264') return -1;
                        if (nameA !== 'H264' && nameB === 'H264') return 1;
                        return 0;
                    });

                    if (validPreferred.length > 0) {
                        const otherFormats = formats.filter(f => !validPreferred.includes(f));
                        lines[i] = `${media} ${port} ${proto} ${[...validPreferred, ...otherFormats].join(' ')}`;
                    }
                }
            }
        }
        return lines.join('\r\n');
    } catch (e) {
        console.warn("[WebRTC] prioritizeVideoCodec fallback to original sdp:", e);
        return sdp;
    }
};

export const VoiceProvider = ({ children }) => {
    const { socket } = useSocket();
    const { user } = useAuth();
    const userRef = useRef(user);
    useEffect(() => {
        userRef.current = user;
    }, [user]);

    // Core states
    const [activeRoom, setActiveRoom] = useState(null); // { portalId, channelId, roomName, channelName, roomMode, userRole }
    const activeRoomRef = useRef(null); // Ref to always hold latest activeRoom (avoids stale closures in WebRTC callbacks)
    const [connectionState, setConnectionState] = useState(ConnectionState.Disconnected);
    const [errorMsg, setErrorMsg] = useState('');

    // Device persistence state
    const [selectedAudioInput, setSelectedAudioInput] = useState(null);
    const [selectedAudioOutput, setSelectedAudioOutput] = useState(null);
    const [selectedVideoInput, setSelectedVideoInput] = useState(null);
    const [nativeAudioRoute, setNativeAudioRoute] = useState({
        currentRoute: 'speaker',
        hasHeadset: false,
        headsetName: 'Kulaklık'
    });

    // Derived UI states
    const [participants, setParticipants] = useState([]);
    const [localState, setLocalStateRaw] = useState({ isMuted: true, isCameraOn: false, isScreenSharing: false, isDeafened: false });
    const localStateRef = useRef(localState);
    const setLocalState = useCallback((updater) => {
        setLocalStateRaw(prev => {
            const next = typeof updater === 'function' ? updater(prev) : updater;
            localStateRef.current = next;
            return next;
        });
    }, []);
    const [pinnedParticipant, setPinnedParticipant] = useState(null);

    // Device management
    const [availableDevices, setAvailableDevices] = useState({ audioInputs: [], audioOutputs: [], videoInputs: [] });
    const [facingMode, setFacingMode] = useState('user'); // 'user' or 'environment'

    const [roomStartTime, setRoomStartTime] = useState(null);
    // roomDuration removed from context — it caused VoiceProvider to re-render every second.
    // RoomTimer.jsx now calculates elapsed time locally from roomStartTime.

    // Ref to roomStartTime so connectToChannel closure always reads the latest value
    const roomStartTimeRef = useRef(null);
    const _setRoomStartTime = (val) => {
        roomStartTimeRef.current = val;
        setRoomStartTime(val);
    };

    // Helper to keep activeRoomRef and activeRoom state in sync
    const _setActiveRoom = (val) => {
        activeRoomRef.current = val;
        setActiveRoom(val);
        const isLive = !!val;
        useGlobalStore.getState().setIsVoiceActive(isLive);
        if (typeof window !== 'undefined') {
            window.__isOxypaceVoiceActive = isLive;
        }
    };

    // roomDuration interval removed — was triggering full VoiceContext re-render every second.
    // RoomTimer calculates elapsed time independently from roomStartTime.

    // Chat states
    const [chatMessages, setChatMessages] = useState([]);
    const [isChatOpen, setIsChatOpen] = useState(false);
    const [unreadCount, setUnreadCount] = useState(0);
    const isChatOpenRef = useRef(isChatOpen);

    useEffect(() => {
        isChatOpenRef.current = isChatOpen;
        if (isChatOpen) {
            setUnreadCount(0);
        }
    }, [isChatOpen]);

    // Watch Party State
    const [watchParty, setWatchParty] = useState(null);
    const [watchStopVoteStatus, setWatchStopVoteStatus] = useState(null);

    // Switch native Android audio routing:
    // Always enforce media mode (MODE_NORMAL + full stereo stream) for crystal clear voices and full-fidelity video/music sound.
    // Completely eliminates the muffled, deep telephone-call (hat araması) narrowband voice filtering.
    useEffect(() => {
        if (Capacitor.isNativePlatform()) {
            if (activeRoom || (watchParty && watchParty.url)) {
                CallManager.setAudioMode({ mode: 'media' }).catch(() => {});
            }
            CallManager.getAudioRouting().then(res => {
                if (res) {
                    setNativeAudioRoute({
                        currentRoute: res.currentRoute || 'speaker',
                        hasHeadset: !!res.hasHeadset,
                        headsetName: res.headsetName || 'Kulaklık'
                    });
                }
            }).catch(() => {});
        }
    }, [watchParty?.url, activeRoom]);

    const [userVolume, setUserVolume] = useState(() => {
        const saved = localStorage.getItem('voiceUserVolume');
        return saved !== null ? parseFloat(saved) : 1.0;
    });

    const [screenVolumes, setScreenVolumes] = useState({});
    const setScreenVolume = useCallback((identity, vol) => {
        if (!identity) return;
        const baseId = String(identity).replace(/-screen$/, '');
        const numeric = Number(vol);
        const clamped = Number.isFinite(numeric) ? Math.max(0, Math.min(1, numeric)) : 1.0;
        setScreenVolumes(prev => ({
            ...prev,
            [baseId]: clamped,
            [`${baseId}-screen`]: clamped
        }));
    }, []);

    useEffect(() => {
        localStorage.setItem('voiceUserVolume', userVolume.toString());
    }, [userVolume]);

    // Data Saver vs High Quality Call Mode (Default: 'saver' for all users)
    const [callQualityMode, setCallQualityModeState] = useState(() => {
        return localStorage.getItem('oxypace_call_quality') || 'saver';
    });
    const callQualityModeRef = useRef(callQualityMode);
    useEffect(() => {
        callQualityModeRef.current = callQualityMode;
    }, [callQualityMode]);

    const congestionTierRef = useRef(0);
    const updateSendersQuality = useCallback((mode, tierOverride = null) => {
        const isSaver = mode === 'saver';
        const net = getNetworkProfile();
        const tier = typeof tierOverride === 'number' ? tierOverride : congestionTierRef.current;
        const peerCount = peerConnectionsRef.current.size;
        const peerFactor = Math.max(1, Math.min(4, peerCount));

        peerConnectionsRef.current.forEach(pc => {
            const senders = pc.getSenders();
            senders.forEach(sender => {
                if (!sender.track) return;
                const isVideo = sender.track.kind === 'video';
                const isAudio = sender.track.kind === 'audio';
                const screenTrack = screenStreamRef.current?.getVideoTracks()[0];
                const isScreen = isVideo && (sender.track === screenTrack || sender.track.label?.toLowerCase().includes('screen'));

                try {
                    if (isVideo) {
                        sender.degradationPreference = isScreen
                            ? 'maintain-resolution'
                            : (tier >= 1 || net.isSlow ? 'maintain-framerate' : 'balanced');
                    }
                    const params = sender.getParameters();
                    if (!params.encodings || params.encodings.length === 0) {
                        params.encodings = [{}];
                    }
                    params.encodings.forEach(enc => {
                        if (isScreen) {
                            const baseScreenBr = isSaver ? 800000 : 2800000;
                            const stepBr = tier >= 2 || net.isVerySlow ? 450000 : (tier === 1 || net.isSlow ? 650000 : baseScreenBr);
                            enc.maxBitrate = Math.round(stepBr / (peerFactor > 2 ? 1.35 : 1));
                            enc.maxFramerate = tier >= 2 || net.isVerySlow ? 12 : (isSaver || tier === 1 ? 20 : 30);
                            if (tier >= 2 || net.isVerySlow) enc.scaleResolutionDownBy = 1.5;
                            else delete enc.scaleResolutionDownBy;
                        } else if (isVideo) {
                            const rawBase = isSaver ? 450000 : 1500000;
                            let targetBr = rawBase;
                            let targetFps = isSaver ? 24 : 30;
                            let scaleDown = 1.0;
                            if (tier >= 2 || net.isVerySlow) {
                                targetBr = 110000;
                                targetFps = 12;
                                scaleDown = 2.0;
                            } else if (tier === 1 || net.isSlow) {
                                targetBr = 220000;
                                targetFps = 15;
                                scaleDown = 1.5;
                            }
                            enc.maxBitrate = Math.max(85000, Math.round(targetBr / peerFactor));
                            enc.maxFramerate = targetFps;
                            if (scaleDown > 1.0) enc.scaleResolutionDownBy = scaleDown;
                            else delete enc.scaleResolutionDownBy;
                        } else if (isAudio) {
                            enc.maxBitrate = net.isVerySlow ? 24000 : (isSaver ? 36000 : 96000);
                            enc.priority = 'high';
                            enc.networkPriority = 'high';
                        }
                    });
                    sender.setParameters(params).catch(() => {});
                } catch (_) {}
            });
        });
    }, []);

    const setCallQualityMode = useCallback((mode) => {
        const validMode = mode === 'high' ? 'high' : 'saver';
        setCallQualityModeState(validMode);
        localStorage.setItem('oxypace_call_quality', validMode);
        updateSendersQuality(validMode);
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('oxypace:call_quality_changed', { detail: { mode: validMode } }));
        }
    }, [updateSendersQuality]);

    // Prompt "Siteden çıkılsın mı?" browser confirmation modal if user attempts to close tab/window or reload during active live room call
    useEffect(() => {
        const handleBeforeUnload = (e) => {
            const isLiveCallActive = activeRoomRef.current || activeRoom || connectionState === ConnectionState.Connected || connectionState === ConnectionState.Connecting;
            if (isLiveCallActive) {
                e.preventDefault();
                e.returnValue = ''; // Triggers Chrome/Edge/Safari/Firefox native "Siteden çıkılsın mı?" confirmation modal
                return '';
            }
        };

        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload);
        };
    }, [activeRoom, connectionState]);

    // Sync active live call state globally so background/foreground presence respects voice
    useEffect(() => {
        const isLiveCallActive = !!(activeRoomRef.current || activeRoom || connectionState === ConnectionState.Connected || connectionState === ConnectionState.Connecting);
        useGlobalStore.getState().setIsVoiceActive(isLiveCallActive);
        if (typeof window !== 'undefined') {
            window.__isOxypaceVoiceActive = isLiveCallActive;
        }

        // If the call ends while the app is in the background, mark user offline immediately
        if (!isLiveCallActive && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            if (socket && socket.connected) {
                console.log('[Voice] Call ended while in background — sending app_background');
                socket.emit('app_background');
                if (Capacitor.isNativePlatform()) {
                    socket.disconnect();
                }
            }
        }
    }, [activeRoom, connectionState, socket]);

    // WebRTC connection references
    const localStreamRef = useRef(null);
    const screenStreamRef = useRef(null);
    const screenCanvasRef = useRef(null);
    const screenImageRef = useRef(null);
    const screenAudioCtxRef = useRef(null);
    const pendingRenegotiateRef = useRef(new Set());
    const peerConnectionsRef = useRef(new Map()); // userId -> RTCPeerConnection
    const watchDataChannelsRef = useRef(new Map()); // userId -> RTCDataChannel ('watch-sync')
    const processedWatchCmdIdsRef = useRef(new Set()); // deduplicate P2P + Socket watch commands
    const remoteTracksRef = useRef(new Map()); // userId -> { audio: Track, video: Track, screen: Track }
    const remoteStatesRef = useRef(new Map()); // userId -> { isMuted, isCameraOn, isScreenSharing }
    const rawParticipantsRef = useRef([]); // list of current participants in socket room
    
    // ICE candidate queue to prevent early candidate addition error before setRemoteDescription completes
    const candidateQueuesRef = useRef(new Map()); // userId -> [RTCIceCandidate]
    const iceRestartTimersRef = useRef(new Map()); // userId -> timeoutId
    const lastIceRestartAtRef = useRef(new Map()); // userId -> timestamp ms
    // Dynamic ICE servers & W3C Perfect Negotiation per-peer state machine
    const iceServersRef = useRef(DEFAULT_ICE_SERVERS);
    const iceServersExpiresAtRef = useRef(0);
    const peerMetaRef = useRef(new Map()); // userId -> { makingOffer, ignoreOffer, isSettingRemoteAnswerPending, iceRestartAttempts, connectedOnce, stuckTimer }
    const rosterReceivedRef = useRef(false);
    const rosterWatchdogRef = useRef(null);
    const getOrCreatePCRef = useRef(null);
    const renegotiatePeerRef = useRef(null);

    const getPeerMeta = useCallback((uid) => {
        const key = String(uid || '');
        if (!peerMetaRef.current.has(key)) {
            peerMetaRef.current.set(key, {
                makingOffer: false,
                ignoreOffer: false,
                isSettingRemoteAnswerPending: false,
                iceRestartAttempts: 0,
                connectedOnce: false,
                stuckTimer: null,
            });
        }
        return peerMetaRef.current.get(key);
    }, []);

    const cleanupPeerConnection = useCallback((uid, { preserveState = false } = {}) => {
        const key = String(uid || '');
        const iceTimer = iceRestartTimersRef.current.get(key);
        if (iceTimer) {
            clearTimeout(iceTimer);
            iceRestartTimersRef.current.delete(key);
        }
        const meta = peerMetaRef.current.get(key);
        if (meta?.stuckTimer) {
            clearTimeout(meta.stuckTimer);
            meta.stuckTimer = null;
        }
        peerMetaRef.current.delete(key);
        pendingRenegotiateRef.current.delete(key);
        lastIceRestartAtRef.current.delete(key);

        const existingPc = peerConnectionsRef.current.get(key);
        if (existingPc) {
            try {
                existingPc.onnegotiationneeded = null;
                existingPc.oniceconnectionstatechange = null;
                existingPc.onconnectionstatechange = null;
                existingPc.onicecandidate = null;
                existingPc.ontrack = null;
                existingPc.ondatachannel = null;
                existingPc.close();
            } catch (_) {}
            peerConnectionsRef.current.delete(key);
        }
        const dc = watchDataChannelsRef.current.get(key);
        if (dc) {
            try { dc.close(); } catch (_) {}
            watchDataChannelsRef.current.delete(key);
        }
        remoteTracksRef.current.delete(key);
        candidateQueuesRef.current.delete(key);
        if (!preserveState) {
            remoteStatesRef.current.delete(key);
        }
    }, []);

    const refreshIceServers = useCallback(async (force = false) => {
        const now = Date.now();
        const hasTurn = Array.isArray(iceServersRef.current) && iceServersRef.current.some((s) => {
            const urls = Array.isArray(s?.urls) ? s.urls.join(',') : String(s?.urls || '');
            return urls.includes('turn:') || urls.includes('turns:');
        });
        if (!force && hasTurn && iceServersExpiresAtRef.current > now + 10 * 60 * 1000) {
            return iceServersRef.current;
        }
        try {
            const res = await axios.get('/api/voice/ice-servers', { timeout: 6000 });
            if (Array.isArray(res.data?.iceServers) && res.data.iceServers.length > 0) {
                iceServersRef.current = res.data.iceServers;
                iceServersExpiresAtRef.current = Number(res.data.expiresAt) || (now + 11 * 60 * 60 * 1000);
            }
        } catch (err) {
            console.warn('[WebRTC] ICE server refresh fallback to existing list:', err?.message || err);
        }
        return iceServersRef.current;
    }, []);

    // NTP Server Clock Offset Ref (ms)
    const serverOffsetRef = useRef(0);
    const bestRttRef = useRef(Infinity);

    const syncServerTime = useCallback(() => {
        if (!socket || !socket.connected) return;
        const t0 = Date.now();
        socket.emit('voice:time-ping', t0, (res) => {
            if (res && res.serverTime) {
                const t1 = Date.now();
                const rtt = Math.max(0, t1 - res.clientSendTime);
                const offset = (res.serverTime + rtt / 2) - t1;
                if (rtt <= bestRttRef.current || Math.abs(offset - serverOffsetRef.current) > 2000) {
                    bestRttRef.current = Math.min(bestRttRef.current, rtt + 15);
                    serverOffsetRef.current = offset;
                } else {
                    // Exponential moving average favoring low-jitter samples
                    serverOffsetRef.current = serverOffsetRef.current * 0.7 + offset * 0.3;
                }
            }
        });
    }, [socket]);

    useEffect(() => {
        // Rapid multi-sample NTP calibration on room entry, then periodic refresh
        if (!socket || !activeRoom) return;
        bestRttRef.current = Infinity;
        syncServerTime();
        const t1 = setTimeout(syncServerTime, 350);
        const t2 = setTimeout(syncServerTime, 1100);
        const interval = setInterval(syncServerTime, 8000);
        return () => {
            clearTimeout(t1);
            clearTimeout(t2);
            clearInterval(interval);
        };
    }, [socket, activeRoom, syncServerTime]);

    const getServerNow = useCallback(() => {
        return Date.now() + (serverOffsetRef.current || 0);
    }, []);

    // Zero-latency imperative Watch Party dispatcher (fires synchronously before React re-renders)
    const dispatchWatchImperative = useCallback((actionType, payload) => {
        if (!payload) return false;
        const { cmdId } = payload;
        if (cmdId) {
            if (processedWatchCmdIdsRef.current.has(cmdId)) return false;
            processedWatchCmdIdsRef.current.add(cmdId);
            if (processedWatchCmdIdsRef.current.size > 300) {
                const firstKey = processedWatchCmdIdsRef.current.values().next().value;
                processedWatchCmdIdsRef.current.delete(firstKey);
            }
        }
        const canonicalTs = (typeof payload.serverTimestamp === 'number' && payload.serverTimestamp > 0)
            ? payload.serverTimestamp
            : getServerNow();
        const detail = {
            type: actionType,
            time: typeof payload.time === 'number' ? payload.time : payload.currentTime,
            serverTimestamp: canonicalTs,
            senderId: payload.senderId,
            isPlaying: payload.isPlaying,
            isLive: payload.isLive,
            cmdId: cmdId || ''
        };
        try {
            window.dispatchEvent(new CustomEvent('watchparty:imperative-sync', { detail }));
        } catch (_) {}
        return detail;
    }, [getServerNow]);

    const broadcastWatchDataChannel = useCallback((msgObj) => {
        const raw = JSON.stringify(msgObj);
        watchDataChannelsRef.current.forEach((dc) => {
            if (dc && dc.readyState === 'open') {
                try { dc.send(raw); } catch (_) {}
            }
        });
    }, []);

    // Local Sound Helper with anti-overlap debouncing
    const lastSoundTimesRef = useRef({ join: 0, leave: 0, message: 0, general: 0 });

    const playInteractionSound = useCallback((type) => {
        try {
            const now = Date.now();
            const lastTypeTime = lastSoundTimesRef.current[type] || 0;
            const lastGeneralTime = lastSoundTimesRef.current.general || 0;

            // Anti-overlap: Prevent duplicate sound effects within 1.2s and audio collision within 600ms
            if (now - lastTypeTime < 1200 || now - lastGeneralTime < 600) {
                return;
            }

            lastSoundTimesRef.current[type] = now;
            lastSoundTimesRef.current.general = now;

            const soundFile = `/sounds/${type}.mp3`;
            const audio = new Audio(soundFile);
            audio.volume = type === 'message' ? 0.2 : 0.4;
            audio.play().catch((err) => {
                console.warn(`Audio play blocked: ${soundFile}`, err);
            });
        } catch (e) {
            console.error("Sound play error", e);
        }
    }, []);

    // Safe Socket Emit with try-catch and connection checks
    const safeEmit = useCallback((eventName, data) => {
        if (socket && socket.connected) {
            try {
                socket.emit(eventName, data);
            } catch (err) {
                console.error(`[WebRTC Socket error] Failed to emit ${eventName}:`, err);
            }
        } else {
            console.warn(`[WebRTC Socket warning] Socket not connected or missing. Postponed ${eventName}`);
        }
    }, [socket]);

    // Create custom wrapper for tracks to expose attach/detach functions for UI compatibility
    const makeTrackObject = (track) => {
        if (!track) return null;
        return {
            track,
            id: track.id,
            kind: track.kind,
            mediaStreamTrack: track,
            attach: (el) => {
                if (el) {
                    const currentTrack = el.srcObject?.getVideoTracks()[0] || el.srcObject?.getAudioTracks()[0];
                    if (currentTrack && currentTrack.id === track.id && el.srcObject.active) {
                        if (el.paused) el.play().catch(() => {});
                        return;
                    }
                    el.srcObject = new MediaStream([track]);
                    el.autoplay = true;
                    el.playsInline = true;
                    if (track.kind === 'video') {
                        el.muted = true; // Video elements are only for visual rendering, audio is handled by GlobalAudioRenderer
                    }
                    el.play().catch(e => console.warn("[WebRTC] Autoplay prevented on element, but it is muted:", e));
                    console.log(`[WebRTC] Attached track ${track.id} (${track.kind}) to element.`);
                }
            },
            detach: (el) => {
                if (el && el.srcObject) {
                    const currentTrack = el.srcObject?.getVideoTracks()[0] || el.srcObject?.getAudioTracks()[0];
                    if (!currentTrack || currentTrack.id === track.id) {
                        el.srcObject = null;
                        console.log(`[WebRTC] Detached track ${track.id} from element`);
                    }
                }
            }
        };
    };

    // Voice Activity Detection (VAD) state & references
    const speakingMapRef = useRef(new Map()); // identity -> boolean
    const audioContextRef = useRef(null);
    const audioAnalysersRef = useRef(new Map()); // identity -> { analyser, dataArray, source, cleanup }
    const vadIntervalRef = useRef(null);

    // Helper to start/stop VAD analysis for a track
    const attachVAD = useCallback((identity, track) => {
        if (!track || track.kind !== 'audio') return;

        // Keep existing analyser if bound to the exact same track
        if (audioAnalysersRef.current.has(identity)) {
            const old = audioAnalysersRef.current.get(identity);
            if (old?.track === track) {
                if (audioContextRef.current?.state === 'suspended') {
                    audioContextRef.current.resume().catch(() => {});
                }
                return;
            }
            try {
                if (old?.cleanup) old.cleanup();
            } catch (e) {}
            audioAnalysersRef.current.delete(identity);
        }

        try {
            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            if (!AudioContextClass) return;

            if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
                audioContextRef.current = new AudioContextClass();
            }
            const ctx = audioContextRef.current;
            if (ctx.state === 'suspended') {
                ctx.resume().catch(() => {});
            }

            const stream = new MediaStream([track]);
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.4;
            source.connect(analyser);

            const dataArray = new Uint8Array(analyser.frequencyBinCount);

            audioAnalysersRef.current.set(identity, {
                track,
                analyser,
                dataArray,
                source,
                cleanup: () => {
                    try {
                        source.disconnect();
                        analyser.disconnect();
                    } catch (e) {}
                }
            });
        } catch (err) {
            console.warn(`[VAD] Failed to attach audio analyser for ${identity}:`, err);
        }
    }, []);

    const detachVAD = useCallback((identity) => {
        if (audioAnalysersRef.current.has(identity)) {
            try {
                const item = audioAnalysersRef.current.get(identity);
                if (item?.cleanup) item.cleanup();
            } catch (e) {}
            audioAnalysersRef.current.delete(identity);
        }
        speakingMapRef.current.delete(identity);
    }, []);

    // Periodic VAD evaluation loop (runs every 100ms for lightweight, snappy speaking detection)
    useEffect(() => {
        vadIntervalRef.current = setInterval(() => {
            if (audioAnalysersRef.current.size === 0) return;

            let stateChanged = false;
            audioAnalysersRef.current.forEach(({ analyser, dataArray }, identity) => {
                analyser.getByteFrequencyData(dataArray);
                let sum = 0;
                for (let i = 0; i < dataArray.length; i++) {
                    sum += dataArray[i];
                }
                const averageVolume = sum / dataArray.length;
                // Threshold of 14 captures natural speaking voice without triggering on faint background hum
                const isNowSpeaking = averageVolume > 14;
                const wasSpeaking = speakingMapRef.current.get(identity) || false;

                if (isNowSpeaking !== wasSpeaking) {
                    speakingMapRef.current.set(identity, isNowSpeaking);
                    stateChanged = true;
                }
            });

            if (stateChanged) {
                setParticipants(prev => prev.map(p => {
                    const active = speakingMapRef.current.get(p.identity) || false;
                    return p.isSpeaking !== active ? { ...p, isSpeaking: active } : p;
                }));
            }
        }, 100);

        return () => {
            if (vadIntervalRef.current) clearInterval(vadIntervalRef.current);
            audioAnalysersRef.current.forEach(item => {
                try { if (item?.cleanup) item.cleanup(); } catch (e) {}
            });
            audioAnalysersRef.current.clear();
            if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
                audioContextRef.current.close().catch(() => {});
            }
        };
    }, []);

    // Update derived participants array for React components
    // Always reads from refs (localStateRef, activeRoomRef, localStreamRef) so socket callbacks,
    // watch-party transitions, and new-user joins NEVER overwrite active mic/camera state with stale closures.
    const updateParticipantList = useCallback(() => {
        const list = [];
        const localUserId = user?._id?.toString();
        const curLocal = localStateRef.current || { isMuted: true, isCameraOn: false, isScreenSharing: false, isDeafened: false };
        const curRoom = activeRoomRef.current;

        // 1. Add Local Participant
        if (localUserId) {
            let localVideoTrack = null;
            let localAudioTrack = null;
            let localScreenTrack = null;

            if (localStreamRef.current) {
                localVideoTrack = localStreamRef.current.getVideoTracks().find(t => !t.isPlaceholder && t.readyState === 'live') || null;
                localAudioTrack = localStreamRef.current.getAudioTracks().find(t => !t.isPlaceholder && t.readyState === 'live') || null;
            }
            if (screenStreamRef.current) {
                localScreenTrack = screenStreamRef.current.getVideoTracks().find(t => t.readyState === 'live') || null;
            }

            // Reconcile hardware track truth with localState so active live camera/mic never appears falsely off
            const hasLiveEnabledCamera = Boolean(localVideoTrack && localVideoTrack.enabled && localVideoTrack.readyState === 'live');
            const hasLiveEnabledMic = Boolean(localAudioTrack && localAudioTrack.enabled && localAudioTrack.readyState === 'live');
            const effectiveCameraOn = Boolean(curLocal.isCameraOn || hasLiveEnabledCamera);
            const effectiveMuted = curLocal.isMuted && !hasLiveEnabledMic;
            const effectiveScreenSharing = Boolean(curLocal.isScreenSharing || localScreenTrack);

            // Auto-heal localState if React state drifted behind live hardware tracks
            if (effectiveCameraOn !== curLocal.isCameraOn || effectiveMuted !== curLocal.isMuted) {
                const healed = {
                    ...curLocal,
                    isCameraOn: effectiveCameraOn,
                    isMuted: effectiveMuted,
                };
                localStateRef.current = healed;
                setLocalStateRaw(healed);
            }

            if (localAudioTrack && !effectiveMuted) {
                attachVAD(localUserId, localAudioTrack);
            } else {
                detachVAD(localUserId);
            }

            // Camera/Avatar card
            list.push({
                identity: localUserId,
                name: user?.profile?.displayName || user?.username || 'Sen',
                avatar: user?.profile?.avatar || '',
                role: curRoom?.userRole || 'member',
                isLocal: true,
                isMuted: effectiveMuted,
                isCameraOn: effectiveCameraOn,
                isScreenSharing: false,
                isSpeaking: speakingMapRef.current.get(localUserId) || false,
                videoTrack: (effectiveCameraOn && localVideoTrack) ? makeTrackObject(localVideoTrack) : null,
                audioTrack: makeTrackObject(localAudioTrack),
                screenShareTrack: null,
            });

            // Independent screenshare card
            if (effectiveScreenSharing && localScreenTrack) {
                const localScreenAudioTrack = screenStreamRef.current?.getAudioTracks()[0] || null;
                list.push({
                    identity: `${localUserId}-screen`,
                    name: `${user?.profile?.displayName || user?.username || 'Sen'} (Ekran)`,
                    avatar: user?.profile?.avatar || '',
                    role: curRoom?.userRole || 'member',
                    isLocal: true,
                    isMuted: true,
                    isCameraOn: true,
                    isScreenSharing: true,
                    isSpeaking: false,
                    videoTrack: null,
                    audioTrack: localScreenAudioTrack ? makeTrackObject(localScreenAudioTrack) : null,
                    screenShareTrack: makeTrackObject(localScreenTrack),
                });
            }
        }

        // 2. Add Remote Participants
        rawParticipantsRef.current.forEach(p => {
            if (p.userId === localUserId) return;

            const rState = remoteStatesRef.current.get(p.userId) || { isMuted: true, isCameraOn: false, isScreenSharing: false };
            const rTracks = remoteTracksRef.current.get(p.userId) || {};

            // Recover live video track from peer connection transceivers if rTracks.video is missing or ended
            let remoteVideo = rTracks.video;
            if (!remoteVideo || remoteVideo.readyState === 'ended') {
                const pc = peerConnectionsRef.current.get(p.userId);
                if (pc) {
                    const videoTransceiver = pc.getTransceivers?.().find(t => 
                        t.receiver?.track?.kind === 'video' && 
                        t.receiver.track.readyState !== 'ended' &&
                        t.receiver.track !== rTracks.screen
                    );
                    if (videoTransceiver?.receiver?.track) {
                        remoteVideo = videoTransceiver.receiver.track;
                        if (!remoteTracksRef.current.has(p.userId)) {
                            remoteTracksRef.current.set(p.userId, {});
                        }
                        remoteTracksRef.current.get(p.userId).video = remoteVideo;
                    }
                }
            }

            // Recover live audio track from peer connection transceivers if rTracks.audio is missing or ended
            let remoteAudio = rTracks.audio;
            if (!remoteAudio || remoteAudio.readyState === 'ended') {
                const pc = peerConnectionsRef.current.get(p.userId);
                if (pc) {
                    const audioTransceiver = pc.getTransceivers?.().find(t => 
                        t.receiver?.track?.kind === 'audio' && 
                        t.receiver.track.readyState !== 'ended' &&
                        t.receiver.track !== rTracks.screenAudio
                    );
                    if (audioTransceiver?.receiver?.track) {
                        remoteAudio = audioTransceiver.receiver.track;
                        if (!remoteTracksRef.current.has(p.userId)) {
                            remoteTracksRef.current.set(p.userId, {});
                        }
                        remoteTracksRef.current.get(p.userId).audio = remoteAudio;
                    }
                }
            }

            if (remoteAudio && !rState.isMuted) {
                attachVAD(p.userId, remoteAudio);
            } else {
                detachVAD(p.userId);
            }

            // Valid active camera track for remote user
            const activeVideoTrack = (rState.isCameraOn && remoteVideo && remoteVideo.readyState !== 'ended') 
                ? remoteVideo 
                : null;

            // Camera/Avatar card
            list.push({
                identity: p.userId,
                name: p.username,
                avatar: p.avatar,
                role: 'member',
                isLocal: false,
                isMuted: rState.isMuted,
                isCameraOn: rState.isCameraOn,
                isScreenSharing: false,
                isSpeaking: speakingMapRef.current.get(p.userId) || false,
                videoTrack: makeTrackObject(activeVideoTrack),
                audioTrack: makeTrackObject(remoteAudio),
                screenShareTrack: null,
            });

            // Independent screenshare card
            const effectiveScreenTrack = rTracks.screen || (rState.isScreenSharing && !rState.isCameraOn ? rTracks.video : null);
            if ((rState.isScreenSharing || rTracks.screen) && effectiveScreenTrack && effectiveScreenTrack.readyState !== 'ended') {
                let remoteScreenAudio = rTracks.screenAudio;
                if (!remoteScreenAudio || remoteScreenAudio.readyState === 'ended') {
                    const pc = peerConnectionsRef.current.get(p.userId);
                    if (pc) {
                        const screenAudioTransceiver = pc.getTransceivers?.().find(t =>
                            t.receiver?.track?.kind === 'audio' &&
                            t.receiver.track.readyState !== 'ended' &&
                            t.receiver.track !== remoteAudio
                        );
                        if (screenAudioTransceiver?.receiver?.track) {
                            remoteScreenAudio = screenAudioTransceiver.receiver.track;
                            if (!remoteTracksRef.current.has(p.userId)) {
                                remoteTracksRef.current.set(p.userId, {});
                            }
                            remoteTracksRef.current.get(p.userId).screenAudio = remoteScreenAudio;
                        }
                    }
                }
                list.push({
                    identity: `${p.userId}-screen`,
                    name: `${p.username} (Ekran)`,
                    avatar: p.avatar,
                    role: 'member',
                    isLocal: false,
                    isMuted: true,
                    isCameraOn: true,
                    isScreenSharing: true,
                    isSpeaking: false,
                    videoTrack: null,
                    audioTrack: remoteScreenAudio ? makeTrackObject(remoteScreenAudio) : null,
                    screenShareTrack: makeTrackObject(effectiveScreenTrack),
                });
            }
        });

        setParticipants(list);
    }, [user, attachVAD, detachVAD]);

    // Keep participant cards synced whenever localState or watchParty changes
    useEffect(() => {
        if (activeRoomRef.current) {
            updateParticipantList();
        }
    }, [localState, watchParty?.url, updateParticipantList]);

    // Enumerate devices
    const enumerateDevices = useCallback(async () => {
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const audioInputs = devices.filter(d => d.kind === 'audioinput').map((d, idx) => ({
                deviceId: d.deviceId,
                label: d.label || (idx === 0 ? 'Varsayılan Mikrofon' : `Mikrofon ${idx + 1}`)
            }));
            const audioOutputs = devices.filter(d => d.kind === 'audiooutput').map((d, idx) => ({
                deviceId: d.deviceId,
                label: d.label || (idx === 0 ? 'Varsayılan Hoparlör' : `Hoparlör ${idx + 1}`)
            }));
            const videoInputs = devices.filter(d => d.kind === 'videoinput').map((d, idx) => ({
                deviceId: d.deviceId,
                label: d.label || (idx === 0 ? 'Ön Kamera' : `Kamera ${idx + 1}`)
            }));
            setAvailableDevices({ audioInputs, audioOutputs, videoInputs });
        } catch (err) {
            console.error("Failed to enumerate devices", err);
        }
    }, []);

    // Initialize device listener only while inside an active voice room so Bluetooth A2DP is never disturbed on startup
    useEffect(() => {
        if (!activeRoom) return;
        enumerateDevices();
        navigator.mediaDevices?.addEventListener('devicechange', enumerateDevices);
        return () => {
            navigator.mediaDevices?.removeEventListener('devicechange', enumerateDevices);
        };
    }, [activeRoom, enumerateDevices]);

    // Handle Native Android Headset & Speaker Route Change Events
    useEffect(() => {
        const handleNativeAudioRouteChanged = (e) => {
            const detail = e.detail;
            if (detail) {
                console.log("[Native Audio Route Changed]", detail);
                setNativeAudioRoute({
                    currentRoute: detail.currentRoute || 'speaker',
                    hasHeadset: !!detail.hasHeadset,
                    headsetName: detail.headsetName || 'Kulaklık'
                });
                if (detail.hasHeadset) {
                    enumerateDevices();
                }
            }
        };
        window.addEventListener('oxypace:audio_route_changed', handleNativeAudioRouteChanged);
        return () => {
            window.removeEventListener('oxypace:audio_route_changed', handleNativeAudioRouteChanged);
        };
    }, [enumerateDevices]);

    // Renegotiate a specific WebRTC peer connection using W3C Perfect Negotiation makingOffer lock
    const renegotiatePeer = useCallback(async (targetUserId, options = {}) => {
        const key = String(targetUserId || '');
        const pc = peerConnectionsRef.current.get(key);
        if (!pc || pc.signalingState === 'closed' || pc.connectionState === 'closed') return;
        const meta = getPeerMeta(key);
        if (meta.makingOffer || pc.signalingState !== 'stable') {
            pendingRenegotiateRef.current.add(key);
            console.log(`[WebRTC] renegotiatePeer queued for ${key} (makingOffer=${meta.makingOffer}, state=${pc.signalingState})`);
            return;
        }
        pendingRenegotiateRef.current.delete(key);
        meta.makingOffer = true;
        try {
            console.log(`[WebRTC] Starting renegotiation for peer ${key}${options.iceRestart ? ' (iceRestart)' : ''}`);
            const offer = await pc.createOffer(options.iceRestart ? { iceRestart: true } : undefined);
            if (pc.signalingState !== 'stable') {
                pendingRenegotiateRef.current.add(key);
                return;
            }
            const prioritizedOffer = prioritizeVideoCodec(offer.sdp, callQualityModeRef.current);
            await pc.setLocalDescription({ type: 'offer', sdp: prioritizedOffer });
            const currentRoom = activeRoomRef.current;
            if (currentRoom) {
                safeEmit('voice:video-offer', {
                    roomName: currentRoom.roomName,
                    targetUserId: key,
                    sdp: prioritizedOffer
                });
                console.log(`[Socket] video-offer gönderildi to ${key}`);
            }
        } catch (err) {
            console.error(`Renegotiation failed for ${key}:`, err);
        } finally {
            meta.makingOffer = false;
        }
    }, [safeEmit, getPeerMeta]);

    useEffect(() => {
        renegotiatePeerRef.current = renegotiatePeer;
    }, [renegotiatePeer]);

    // Stage-2 Self-Healing: Cleanly tear down a permanently stalled/failed RTCPeerConnection and rebuild fresh
    const rebuildPeerConnection = useCallback(async (targetUserId, { notifyPeer = true } = {}) => {
        const cleanTarget = String(targetUserId || '');
        const curRoom = activeRoomRef.current;
        if (!cleanTarget || !curRoom) return;

        const isStillInRoom = rawParticipantsRef.current.some((p) => String(p.userId) === cleanTarget);
        if (!isStillInRoom) return;

        console.log(`[WebRTC Self-Heal] Hard rebuilding RTCPeerConnection for ${cleanTarget} (notifyPeer=${notifyPeer})`);
        cleanupPeerConnection(cleanTarget, { preserveState: true });

        if (notifyPeer) {
            safeEmit('voice:ice-restart-request', {
                roomName: curRoom.roomName,
                targetUserId: cleanTarget,
                hard: true,
            });
        }

        await refreshIceServers(false);
        if (!activeRoomRef.current || activeRoomRef.current.roomName !== curRoom.roomName) return;

        const localUid = String(userRef.current?._id || '');
        const isOfferer = localUid ? localUid.localeCompare(cleanTarget) < 0 : true;
        if (typeof getOrCreatePCRef.current === 'function') {
            getOrCreatePCRef.current(cleanTarget, isOfferer);
            if (isOfferer && typeof renegotiatePeerRef.current === 'function') {
                setTimeout(() => {
                    if (activeRoomRef.current && peerConnectionsRef.current.has(cleanTarget)) {
                        renegotiatePeerRef.current(cleanTarget);
                    }
                }, 150);
            }
        }
        updateParticipantList();
    }, [cleanupPeerConnection, safeEmit, refreshIceServers, updateParticipantList]);

    const triggerIceRestart = useCallback((targetUserId) => {
        const cleanTarget = String(targetUserId || '');
        const pc = peerConnectionsRef.current.get(cleanTarget);
        const curRoom = activeRoomRef.current;
        if (!pc || !curRoom || pc.signalingState === 'closed' || pc.connectionState === 'closed') return;

        const now = Date.now();
        const lastAt = lastIceRestartAtRef.current.get(cleanTarget) || 0;
        if (now - lastAt < 3500) return;
        lastIceRestartAtRef.current.set(cleanTarget, now);

        const meta = getPeerMeta(cleanTarget);
        meta.iceRestartAttempts = (meta.iceRestartAttempts || 0) + 1;

        // Escalate to Stage-2 Hard Rebuild if soft ICE restarts failed or signaling is wedged
        if (meta.iceRestartAttempts >= 3 || pc.signalingState !== 'stable') {
            rebuildPeerConnection(cleanTarget, { notifyPeer: true });
            return;
        }

        const localUid = String(userRef.current?._id || '');
        const isOfferer = localUid ? localUid.localeCompare(cleanTarget) < 0 : true;
        if (isOfferer && pc.signalingState === 'stable') {
            console.log(`[WebRTC ICE Restart] Initiating iceRestart offer #${meta.iceRestartAttempts} for ${cleanTarget}`);
            renegotiatePeer(cleanTarget, { iceRestart: true });
        } else {
            console.log(`[WebRTC ICE Restart] Requesting peer ${cleanTarget} to run iceRestart #${meta.iceRestartAttempts}`);
            safeEmit('voice:ice-restart-request', {
                roomName: curRoom.roomName,
                targetUserId: cleanTarget,
                hard: false,
            });
        }
    }, [renegotiatePeer, safeEmit, getPeerMeta, rebuildPeerConnection]);

    // Renegotiate all WebRTC connections (e.g. after adding screen share or camera)
    const renegotiateAll = useCallback(async () => {
        for (const targetUserId of peerConnectionsRef.current.keys()) {
            await renegotiatePeer(targetUserId);
        }
    }, [renegotiatePeer]);

    // Helper to process queued candidates for a peer
    const processQueuedCandidates = async (userId, pc) => {
        const queue = candidateQueuesRef.current.get(userId);
        if (queue && queue.length > 0) {
            console.log(`[WebRTC] Processing ${queue.length} queued ICE candidates for ${userId}`);
            while (queue.length > 0) {
                const candidate = queue.shift();
                try {
                    await pc.addIceCandidate(new RTCIceCandidate(candidate));
                } catch (err) {
                    console.error(`[WebRTC] Error adding queued ice candidate for ${userId}:`, err);
                }
            }
        }
    };

    // WebRTC connection builder
    const getOrCreatePC = useCallback((targetUserId, isOfferCreator) => {
        const cleanTarget = String(targetUserId || '');
        if (peerConnectionsRef.current.has(cleanTarget)) {
            return peerConnectionsRef.current.get(cleanTarget);
        }

        const activeIceServers = (Array.isArray(iceServersRef.current) && iceServersRef.current.length > 0)
            ? iceServersRef.current
            : DEFAULT_ICE_SERVERS;
        console.log(`[WebRTC] Creating new RTCPeerConnection for user ${cleanTarget}. IsOfferCreator: ${isOfferCreator} (iceServers: ${activeIceServers.length})`);
        const pc = new RTCPeerConnection({
            iceServers: activeIceServers,
            iceCandidatePoolSize: 6,
            bundlePolicy: 'max-bundle',
            rtcpMuxPolicy: 'require'
        });
        peerConnectionsRef.current.set(cleanTarget, pc);
        const meta = getPeerMeta(cleanTarget);

        // Initial connection watchdog: if ICE never reaches connected within 11s, self-heal automatically
        if (meta.stuckTimer) clearTimeout(meta.stuckTimer);
        meta.stuckTimer = setTimeout(() => {
            meta.stuckTimer = null;
            const livePc = peerConnectionsRef.current.get(cleanTarget);
            if (!livePc || livePc !== pc || !activeRoomRef.current) return;
            const iceSt = livePc.iceConnectionState;
            const connSt = livePc.connectionState;
            if (iceSt !== 'connected' && iceSt !== 'completed' && connSt !== 'connected') {
                console.warn(`[WebRTC Watchdog] Peer ${cleanTarget} stalled (ice=${iceSt}, conn=${connSt}, sig=${livePc.signalingState}) — triggering recovery`);
                triggerIceRestart(cleanTarget);
            }
        }, 11000);

        // Bind ultra-low-latency P2P DataChannel ('watch-sync') for instant (<15ms) Watch Party pause/play/seek
        const bindWatchDataChannel = (dc) => {
            if (!dc) return;
            dc.onopen = () => {
                watchDataChannelsRef.current.set(targetUserId, dc);
            };
            dc.onclose = () => {
                if (watchDataChannelsRef.current.get(targetUserId) === dc) {
                    watchDataChannelsRef.current.delete(targetUserId);
                }
            };
            dc.onmessage = (evt) => {
                try {
                    const data = JSON.parse(evt.data);
                    if (!data || !data.type) return;
                    const applied = dispatchWatchImperative(data.type, data);
                    if (!applied) return;
                    if (data.type === 'watch-play') {
                        setWatchParty(prev => prev ? {
                            ...prev,
                            isPlaying: true,
                            currentTime: applied.time,
                            lastUpdated: applied.serverTimestamp,
                            serverTimestamp: applied.serverTimestamp,
                            lastActionBy: applied.senderId
                        } : null);
                    } else if (data.type === 'watch-pause') {
                        setWatchParty(prev => prev ? {
                            ...prev,
                            isPlaying: false,
                            currentTime: applied.time,
                            lastUpdated: applied.serverTimestamp,
                            serverTimestamp: applied.serverTimestamp,
                            lastActionBy: applied.senderId
                        } : null);
                    } else if (data.type === 'watch-seek') {
                        setWatchParty(prev => prev ? {
                            ...prev,
                            currentTime: applied.time,
                            lastUpdated: applied.serverTimestamp,
                            serverTimestamp: applied.serverTimestamp,
                            lastActionBy: applied.senderId
                        } : null);
                    }
                } catch (_) {}
            };
        };

        if (isOfferCreator) {
            try {
                const dc = pc.createDataChannel('watch-sync', { ordered: true });
                bindWatchDataChannel(dc);
            } catch (dcErr) {
                console.warn('[WebRTC] createDataChannel warning:', dcErr);
            }
        }
        pc.ondatachannel = (event) => {
            if (event.channel && event.channel.label === 'watch-sync') {
                bindWatchDataChannel(event.channel);
            }
        };

        // Add local camera/mic stream tracks in deterministic order (1. video, 2. audio)
        // Using pc.addTrack() with placeholder or live tracks guarantees W3C [[AddTrackMagic]] association on both Offerer & Answerer
        if (!localStreamRef.current) {
            localStreamRef.current = new MediaStream();
        }
        if (localStreamRef.current) {
            if (localStreamRef.current.getVideoTracks().length === 0) {
                const pVideo = createPlaceholderVideoTrack();
                if (pVideo) {
                    localStreamRef.current.addTrack(pVideo);
                }
            }
            if (localStreamRef.current.getAudioTracks().length === 0) {
                const pAudio = createPlaceholderAudioTrack();
                if (pAudio) {
                    localStreamRef.current.addTrack(pAudio);
                }
            }
            const primaryVideo = localStreamRef.current.getVideoTracks().find(t => !t.isPlaceholder && t.readyState === 'live') || localStreamRef.current.getVideoTracks()[0];
            const primaryAudio = localStreamRef.current.getAudioTracks().find(t => !t.isPlaceholder && t.readyState === 'live') || localStreamRef.current.getAudioTracks()[0];

            if (primaryVideo) {
                try {
                    pc.addTrack(primaryVideo, localStreamRef.current);
                    console.log(`[WebRTC] Added local video track (${primaryVideo.id}, placeholder=${!!primaryVideo.isPlaceholder}) to peer connection for ${targetUserId}`);
                } catch (addErr) {
                    console.warn(`[WebRTC] addTrack video warning for ${targetUserId}:`, addErr);
                }
            }
            if (primaryAudio) {
                try {
                    pc.addTrack(primaryAudio, localStreamRef.current);
                    console.log(`[WebRTC] Added local audio track (${primaryAudio.id}, placeholder=${!!primaryAudio.isPlaceholder}) to peer connection for ${targetUserId}`);
                } catch (addErr) {
                    console.warn(`[WebRTC] addTrack audio warning for ${targetUserId}:`, addErr);
                }
            }
        }

        // Fallback: Only if Offerer and addTrack could not create an audio transceiver (e.g. no WebAudio support)
        if (isOfferCreator && !pc.getTransceivers().some(t => t.receiver?.track?.kind === 'audio' || t.sender?.track?.kind === 'audio')) {
            try {
                pc.addTransceiver('audio', { direction: 'sendrecv' });
            } catch (e) {
                console.warn("[WebRTC] addTransceiver audio warning:", e);
            }
        }

        // Add local screen share track if currently screen sharing or active stream exists
        const hasLiveScreen = screenStreamRef.current && 
            screenStreamRef.current.getVideoTracks().some(t => t.readyState === 'live');
        if (hasLiveScreen || (localStateRef.current?.isScreenSharing && screenStreamRef.current)) {
            const screenTrack = screenStreamRef.current.getVideoTracks()[0];
            const screenAudioTrack = screenStreamRef.current.getAudioTracks()[0];
            if (screenTrack) {
                try {
                    screenTrack.contentHint = 'detail';
                } catch (e) {}
                const sender = pc.addTrack(screenTrack, screenStreamRef.current);
                if (sender) {
                    try {
                        sender.degradationPreference = 'maintain-resolution';
                    } catch (e) {
                        console.warn("[WebRTC] Failed to set degradationPreference:", e);
                    }
                    try {
                        const params = sender.getParameters();
                        if (!params.encodings) {
                            params.encodings = [{}];
                        }
                        const isSaver = callQualityModeRef.current === 'saver';
                        params.encodings.forEach(enc => {
                            enc.maxBitrate = isSaver ? 950000 : 2500000;
                            enc.maxFramerate = isSaver ? 20 : 30;
                            enc.priority = 'high';
                            enc.networkPriority = 'high';
                        });
                        sender.setParameters(params);
                    } catch (e) {
                        console.warn("[WebRTC] Failed to set sender parameters:", e);
                    }
                }
                console.log(`[WebRTC] Added independent screen track to peer connection for ${targetUserId}`);
            }
            if (screenAudioTrack) {
                pc.addTrack(screenAudioTrack, screenStreamRef.current);
                console.log(`[WebRTC] Added independent screen audio track to peer connection for ${targetUserId}`);
            }
        }

        // Bind onnegotiationneeded through W3C Perfect Negotiation makingOffer lock (prevents double-offer glare)
        pc.onnegotiationneeded = async () => {
            try {
                const peerMeta = getPeerMeta(targetUserId);
                if (peerMeta.makingOffer || pc.signalingState !== 'stable') {
                    console.log(`[WebRTC] onnegotiationneeded deferred for ${targetUserId} (makingOffer=${peerMeta.makingOffer}, state=${pc.signalingState})`);
                    return;
                }
                const isScreenLive = screenStreamRef.current?.getVideoTracks().some(t => t.readyState === 'live');
                const isCameraLive = localStreamRef.current?.getVideoTracks().some(t => !t.isPlaceholder && t.readyState === 'live');
                const isMicLive = localStreamRef.current?.getAudioTracks().some(t => !t.isPlaceholder && t.readyState === 'live');
                if (!isOfferCreator && !peerMeta.connectedOnce && !isScreenLive && !isCameraLive && !isMicLive) {
                    console.log(`[WebRTC] onnegotiationneeded ignored for initial non-offerer ${targetUserId}`);
                    return;
                }
                if (typeof renegotiatePeerRef.current === 'function') {
                    await renegotiatePeerRef.current(targetUserId);
                }
            } catch (err) {
                console.error(`[WebRTC] Negotiation offer generation failed for user ${targetUserId}:`, err);
            }
        };

        const clearIceTimer = () => {
            const t = iceRestartTimersRef.current.get(targetUserId);
            if (t) {
                clearTimeout(t);
                iceRestartTimersRef.current.delete(targetUserId);
            }
        };

        const markPeerConnected = () => {
            clearIceTimer();
            const peerMeta = getPeerMeta(targetUserId);
            peerMeta.connectedOnce = true;
            peerMeta.iceRestartAttempts = 0;
            if (peerMeta.stuckTimer) {
                clearTimeout(peerMeta.stuckTimer);
                peerMeta.stuckTimer = null;
            }
        };

        // Monitor ICE & Connection State Changes with 2-stage automatic ICE restart + hard rebuild recovery
        pc.oniceconnectionstatechange = () => {
            const state = pc.iceConnectionState;
            console.log(`[WebRTC Log] ICE Connection State changed for ${targetUserId}: ${state}`);
            if (state === 'connected' || state === 'completed') {
                markPeerConnected();
            } else if (state === 'disconnected') {
                clearIceTimer();
                const tid = setTimeout(() => {
                    iceRestartTimersRef.current.delete(targetUserId);
                    const livePc = peerConnectionsRef.current.get(targetUserId);
                    if (livePc && (livePc.iceConnectionState === 'disconnected' || livePc.iceConnectionState === 'failed')) {
                        triggerIceRestart(targetUserId);
                    }
                }, 2500);
                iceRestartTimersRef.current.set(targetUserId, tid);
            } else if (state === 'failed') {
                clearIceTimer();
                triggerIceRestart(targetUserId);
            }
        };

        pc.onconnectionstatechange = () => {
            console.log(`[WebRTC Log] Peer connection state for ${targetUserId}: ${pc.connectionState}`);
            if (pc.connectionState === 'closed') {
                clearIceTimer();
                remoteTracksRef.current.delete(targetUserId);
                updateParticipantList();
            } else if (pc.connectionState === 'failed') {
                clearIceTimer();
                triggerIceRestart(targetUserId);
            } else if (pc.connectionState === 'connected') {
                markPeerConnected();
                updateParticipantList();
            }
        };

        // ICE candidate handler
        // Uses activeRoomRef.current to avoid stale closure — always reads the latest activeRoom value
        pc.onicecandidate = (event) => {
            if (event.candidate) {
                console.log(`[WebRTC Log] onicecandidate event triggered for user ${targetUserId}: candidate gathered`);
                const currentRoom = activeRoomRef.current;
                if (currentRoom) {
                    safeEmit('voice:new-ice-candidate', {
                        roomName: currentRoom.roomName,
                        targetUserId,
                        candidate: event.candidate
                    });
                } else {
                    console.warn(`[WebRTC] onicecandidate: activeRoom is null, dropping candidate for ${targetUserId}`);
                }
            } else {
                console.log(`[WebRTC Log] onicecandidate gathering completed for user ${targetUserId}`);
            }
        };

        // Incoming track handler
        pc.ontrack = (event) => {
            // Minimize receiver jitter buffer delay (~20ms) for real-time voice & video responsiveness
            try {
                if (event.receiver && 'playoutDelayHint' in event.receiver) {
                    event.receiver.playoutDelayHint = 0.02;
                }
            } catch (_) {}
            const stream = event.streams[0] || new MediaStream([event.track]);
            console.log(`[WebRTC] Received remote track ${event.track.kind} (${event.track.id}) from ${targetUserId}`);
            
            if (!remoteTracksRef.current.has(targetUserId)) {
                remoteTracksRef.current.set(targetUserId, {});
            }
            const tracks = remoteTracksRef.current.get(targetUserId);
            const rState = remoteStatesRef.current.get(targetUserId);

            // Track lifecycle listeners to immediately reflect frame delivery or track changes
            event.track.onended = () => {
                console.log(`[WebRTC] Remote track ended: ${event.track.id} (${event.track.kind}) for ${targetUserId}`);
                if (tracks.screen === event.track) {
                    tracks.screen = null;
                }
                if (tracks.screenAudio === event.track) {
                    tracks.screenAudio = null;
                }
                updateParticipantList();
            };
            event.track.onunmute = () => {
                console.log(`[WebRTC] Remote track unmuted: ${event.track.id} (${event.track.kind}) for ${targetUserId}`);
                updateParticipantList();
            };

            if (event.track.kind === 'audio') {
                const audioTransceivers = (pc.getTransceivers?.() || []).filter(t => t.receiver?.track?.kind === 'audio');
                const isSecondAudioTransceiver = audioTransceivers.length > 1 && event.transceiver && event.transceiver !== audioTransceivers[0];
                const isExplicitScreenAudio = 
                    isSecondAudioTransceiver ||
                    Boolean(stream.id && stream.id.toLowerCase().includes('screen')) || 
                    Boolean(event.track.label && event.track.label.toLowerCase().includes('screen')) ||
                    Boolean(rState?.screenStreamId && stream.id === rState.screenStreamId) ||
                    Boolean(tracks.screenStreamId && stream.id === tracks.screenStreamId);
                
                // If the user already has a voice audio track AND is actively screen sharing,
                // a subsequent audio track from them is treated as screen audio.
                // Otherwise, any incoming audio track is fundamentally their voice microphone track.
                const isScreenAudio = isExplicitScreenAudio || 
                    (Boolean(tracks.audio) && tracks.audio !== event.track && Boolean(rState?.isScreenSharing));
                
                if (isScreenAudio) {
                    tracks.screenAudio = event.track;
                    console.log(`[WebRTC] remote screenAudioTrack set for user ${targetUserId} (track ID: ${event.track.id})`);
                } else {
                    tracks.audio = event.track;
                    console.log(`[WebRTC] remote audioTrack set for user ${targetUserId} (track ID: ${event.track.id})`);
                }
            } else if (event.track.kind === 'video') {
                const videoTransceivers = (pc.getTransceivers?.() || []).filter(t => t.receiver?.track?.kind === 'video');
                const isFirstVideoTransceiver = Boolean(event.transceiver && videoTransceivers[0] === event.transceiver);
                const isSecondVideoTransceiver = videoTransceivers.length > 1 && event.transceiver && event.transceiver !== videoTransceivers[0];

                // Deterministic Unified Plan classification:
                // Transceiver #0 is ALWAYS reserved for primary camera/placeholder video on both peers.
                // Any 2nd+ video transceiver or explicitly tagged screen stream is classified as screen share.
                const isExplicitScreen = event.track.contentHint === 'text' || 
                                         event.track.contentHint === 'detail' ||
                                         (rState?.screenStreamId && stream.id === rState.screenStreamId) ||
                                         (stream.id && stream.id.toLowerCase().includes('screen')) || 
                                         (event.track.label && event.track.label.toLowerCase().includes('screen'));
                
                const isScreen = isExplicitScreen ||
                                 isSecondVideoTransceiver ||
                                 (!isFirstVideoTransceiver && Boolean(rState?.isScreenSharing) && !rState?.isCameraOn && !tracks.screen);

                if (isScreen) {
                    tracks.screen = event.track;
                    tracks.screenStreamId = stream.id;
                    console.log(`[WebRTC] remote screenShareTrack set for user ${targetUserId} (track ID: ${event.track.id}, stream ID: ${stream.id})`);
                } else {
                    if (!tracks.initialCamStreamId && stream.id) {
                        tracks.initialCamStreamId = stream.id;
                    }
                    if (!tracks.initialCamTrackId) {
                        tracks.initialCamTrackId = event.track.id;
                    }
                    tracks.camStreamId = stream.id;
                    tracks.video = event.track;
                    console.log(`[WebRTC] remote videoTrack set for user ${targetUserId} (track ID: ${event.track.id}, stream ID: ${stream.id})`);
                }
            }

            updateParticipantList();
        };

        return pc;
    }, [updateParticipantList, safeEmit, triggerIceRestart, getPeerMeta]); // activeRoom & localState intentionally read via refs to avoid socket teardown on toggles

    useEffect(() => {
        getOrCreatePCRef.current = getOrCreatePC;
    }, [getOrCreatePC]);

    // Handle joining room and configuring media
    const connectToChannel = useCallback(async (portalId, channelId) => {
        if (connectionState === ConnectionState.Connected && activeRoomRef.current?.channelId === channelId) {
            return;
        }

        setConnectionState(ConnectionState.Connecting);
        setErrorMsg('');
        setChatMessages([]);
        _setRoomStartTime(null);


        try {
            // Do NOT eagerly capture the microphone hardware while the user is muted!
            // Eagerly capturing microphone causes Android to enter recording state, stealing audio focus and muting background music (Spotify).
            // We initialize a clean MediaStream and dynamically capture microphone only when the user taps 'Mikrofonu Aç'.
            const localStream = new MediaStream();
            localStreamRef.current = localStream;
            enumerateDevices();

            // Always add placeholder video & audio tracks to ensure both transceivers are pre-negotiated via pc.addTrack() at join.
            const placeholderTrack = createPlaceholderVideoTrack();
            if (placeholderTrack) {
                localStream.addTrack(placeholderTrack);
                console.log('[WebRTC] Placeholder video track added to localStream');
            }
            const placeholderAudio = createPlaceholderAudioTrack();
            if (placeholderAudio) {
                localStream.addTrack(placeholderAudio);
                console.log('[WebRTC] Placeholder audio track added to localStream');
            }

            // Fetch Token details + dynamic ephemeral HMAC-SHA1 TURN/STUN ICE servers
            const response = await axios.post('/api/voice/token', { portalId, channelId });
            const {
                roomName,
                channelName,
                roomMode,
                userRole: returnRole,
                startedAt,
                serverNow,
                consensusRule,
                portalId: retPortalId,
                iceServers: tokenIceServers,
                iceServersExpiresAt,
            } = response.data;

            if (Array.isArray(tokenIceServers) && tokenIceServers.length > 0) {
                iceServersRef.current = tokenIceServers;
                iceServersExpiresAtRef.current = Number(iceServersExpiresAt) || (Date.now() + 11 * 60 * 60 * 1000);
            } else {
                await refreshIceServers(true);
            }

            if (startedAt && serverNow) {
                const localNow = Date.now();
                const offset = serverNow - localNow;
                _setRoomStartTime(startedAt - offset);
            }

            // CRITICAL ZERO-RACE ORDERING:
            // Set activeRoomRef & localState BEFORE emitting voice:join so the persistent
            // voice:participants listener never drops fast (<15ms) server roster responses!
            rosterReceivedRef.current = false;
            _setActiveRoom({ 
                portalId: retPortalId || portalId, 
                channelId, 
                roomName, 
                channelName, 
                roomMode, 
                userRole: returnRole,
                consensusRule: consensusRule || 'all'
            });
            setConnectionState(ConnectionState.Connected);
            setLocalState({ isMuted: true, isCameraOn: false, isScreenSharing: false, isDeafened: false });

            console.log(`[Socket] Joining signaling room: ${roomName} as user: ${user?._id}`);
            safeEmit('voice:join', {
                roomName,
                userId: user?._id?.toString(),
                username: user?.username || 'Unknown',
                avatar: user?.profile?.avatar || '',
            });

            safeEmit('voice:state-update', {
                roomName,
                userId: user?._id?.toString(),
                isMuted: true,
                isCameraOn: false,
                isScreenSharing: false
            });

            // Roster self-heal watchdog: if no voice:participants arrives within 2.5s, request fresh roster once
            if (rosterWatchdogRef.current) clearTimeout(rosterWatchdogRef.current);
            rosterWatchdogRef.current = setTimeout(() => {
                rosterWatchdogRef.current = null;
                if (!rosterReceivedRef.current && activeRoomRef.current?.roomName === roomName) {
                    console.warn(`[Socket Watchdog] No voice:participants received for ${roomName} within 2.5s — requesting roster`);
                    safeEmit('voice:request-roster', { roomName });
                }
            }, 2500);

            if (Capacitor.isNativePlatform()) {
                const joinRoute = `/portal/${portalId}?channel=${channelId}&joinVoice=true`;
                // roomStartTime is already corrected for server<->client clock offset (set a few lines above).
                // We pass it to the Android foreground service so its MM:SS counter matches the JS RoomTimer exactly.
                const nativeStartedAt = roomStartTimeRef.current ?? Date.now();
                
                // Extract WebRTC parameters for native LiveKit client fallback in background
                const livekitToken = response.data.token;
                const livekitServerUrl = response.data.serverUrl;
                
                CallManager.setInCall({
                    isInCall: true,
                    channelName: channelName || 'Görüntülü Sohbet',
                    route: joinRoute,
                    startedAt: nativeStartedAt,
                    token: livekitToken,
                    serverUrl: livekitServerUrl,
                    userId: user?._id?.toString() || '',
                }).catch(err => console.warn('[CallManager] setInCall error:', err));
            }


        } catch (err) {
            console.error('Failed to connect via WebRTC:', err);
            const serverMsg = err?.response?.data?.message;
            setErrorMsg(serverMsg || err?.message || 'Bağlantı kurulamadı.');
            setConnectionState(ConnectionState.Disconnected);
        }
    }, [user, connectionState, safeEmit]);

    const disconnectFromChannel = useCallback(async () => {
        console.log("[WebRTC] Disconnecting from channel...");
        // Stop local streams
        if (localStreamRef.current) {
            localStreamRef.current.getTracks().forEach(t => t.stop());
            localStreamRef.current = null;
        }
        if (screenStreamRef.current) {
            screenStreamRef.current.getTracks().forEach(t => t.stop());
            screenStreamRef.current = null;
        }

        // Close peer connections and timers cleanly
        if (rosterWatchdogRef.current) {
            clearTimeout(rosterWatchdogRef.current);
            rosterWatchdogRef.current = null;
        }
        rosterReceivedRef.current = false;
        for (const uid of Array.from(peerConnectionsRef.current.keys())) {
            cleanupPeerConnection(uid);
        }
        iceRestartTimersRef.current.forEach(t => clearTimeout(t));
        iceRestartTimersRef.current.clear();
        peerMetaRef.current.forEach((m) => { if (m?.stuckTimer) clearTimeout(m.stuckTimer); });
        peerMetaRef.current.clear();
        lastIceRestartAtRef.current.clear();
        pendingRenegotiateRef.current.clear();
        peerConnectionsRef.current.clear();
        watchDataChannelsRef.current.clear();
        remoteTracksRef.current.clear();
        remoteStatesRef.current.clear();
        candidateQueuesRef.current.clear();
        rawParticipantsRef.current = [];

        // Notify socket
        const leaveRoom = activeRoomRef.current || activeRoom;
        if (leaveRoom) {
            safeEmit('voice:leave', {
                roomName: leaveRoom.roomName,
                userId: user?._id?.toString()
            });
        }

        _setActiveRoom(null);
        setParticipants([]);
        setChatMessages([]);
        setPinnedParticipant(null);
        setWatchParty(null);
        setWatchStopVoteStatus(null);
        setIsChatOpen(false);
        setUnreadCount(0);
        setErrorMsg('');
        setLocalState({ isMuted: true, isCameraOn: false, isScreenSharing: false, isDeafened: false });
        setConnectionState(ConnectionState.Disconnected);

        if (Capacitor.isNativePlatform()) {
            CallManager.setInCall({ isInCall: false }).catch(err => console.warn(err));
        }

        try {
            window.dispatchEvent(new CustomEvent('oxypace:call_ended'));
        } catch (ignored) {}
    }, [activeRoom, user, safeEmit]);

    // Guarantee native call notification is immediately dismissed whenever room ends or disconnects
    const wasInCallRef = useRef(false);
    useEffect(() => {
        if (activeRoom) {
            wasInCallRef.current = true;
        } else if (wasInCallRef.current) {
            wasInCallRef.current = false;
            if (Capacitor.isNativePlatform()) {
                CallManager.setInCall({ isInCall: false }).catch(() => {});
            }
        }
    }, [activeRoom]);

    // Handle WebSocket Room & Watch-Party Events
    // Registered persistently on [socket] (reading activeRoomRef.current) so listeners are NEVER
    // torn down mid-call and NEVER miss fast voice:participants replies right after voice:join.
    useEffect(() => {
        if (!socket) return;

        const handleParticipants = async (data) => {
            const curRoom = activeRoomRef.current;
            if (!curRoom) return;
            if (data?.roomName && data.roomName !== curRoom.roomName) return;

            rosterReceivedRef.current = true;
            if (rosterWatchdogRef.current) {
                clearTimeout(rosterWatchdogRef.current);
                rosterWatchdogRef.current = null;
            }
            console.log(`[Socket] Received voice:participants. Count: ${data.participants?.length}`);
            if (data.startedAt) {
                if (data.serverNow) {
                    const localNow = Date.now();
                    const offset = data.serverNow - localNow;
                    if (bestRttRef.current === Infinity) {
                        serverOffsetRef.current = offset;
                    }
                    _setRoomStartTime(data.startedAt - offset);
                } else {
                    _setRoomStartTime(data.startedAt);
                }
            }

            const incomingParticipants = (data.participants || []).map(p => ({
                ...p,
                userId: String(p.userId)
            }));
            rawParticipantsRef.current = incomingParticipants;

            // Prune stale peer connections, tracks and states of users who left
            const activeUserIds = new Set(incomingParticipants.map(p => p.userId));
            const localUserId = userRef.current?._id?.toString();
            for (const uid of Array.from(peerConnectionsRef.current.keys())) {
                if (!activeUserIds.has(uid) && uid !== localUserId) {
                    cleanupPeerConnection(uid);
                }
            }
            for (const uid of Array.from(remoteStatesRef.current.keys())) {
                if (!activeUserIds.has(uid) && uid !== localUserId) {
                    remoteStatesRef.current.delete(uid);
                }
            }
            for (const uid of Array.from(remoteTracksRef.current.keys())) {
                if (!activeUserIds.has(uid) && uid !== localUserId) {
                    remoteTracksRef.current.delete(uid);
                }
            }
            
            if (data.watchParty && data.watchParty.url) {
                const apiBase = (import.meta.env.VITE_API_BASE_URL || 'https://api.oxypace.com.tr').replace(/\/$/, '');
                const normalizeUrl = (u) => {
                    if (!u || typeof u !== 'string') return u;
                    const t = u.trim();
                    if (t.startsWith('/api/')) return `${apiBase}${t}`;
                    if (t.startsWith('api/')) return `${apiBase}/${t}`;
                    return t;
                };
                const normalizedIncomingUrl = normalizeUrl(data.watchParty.url);
                const incomingTs = data.watchParty.serverTimestamp || data.serverNow || getServerNow();
                setWatchParty(prev => {
                    if (prev && prev.url === normalizedIncomingUrl) {
                        return {
                            ...prev,
                            title: prev.title || data.watchParty.title,
                            alternatives: (Array.isArray(prev.alternatives) && prev.alternatives.length > 0) ? prev.alternatives : data.watchParty.alternatives,
                            subtitles: (Array.isArray(prev.subtitles) && prev.subtitles.length > 0) ? prev.subtitles : data.watchParty.subtitles,
                            sharedSubtitles: (Array.isArray(prev.sharedSubtitles) && prev.sharedSubtitles.length > 0) ? prev.sharedSubtitles : data.watchParty.sharedSubtitles,
                            activeSubtitle: prev.activeSubtitle || data.watchParty.activeSubtitle,
                        };
                    }
                    return {
                        ...data.watchParty,
                        url: normalizedIncomingUrl,
                        serverTimestamp: incomingTs
                    };
                });
            } else {
                setWatchParty(null);
            }
            
            // Map initial states for remote users
            rawParticipantsRef.current.forEach(p => {
                if (p.userId !== localUserId) {
                    const prevSt = remoteStatesRef.current.get(p.userId) || {};
                    remoteStatesRef.current.set(p.userId, {
                        isMuted: p.isMuted === true,
                        isCameraOn: p.isCameraOn === true,
                        isScreenSharing: !!p.isScreenSharing,
                        screenStreamId: prevSt.screenStreamId || null,
                    });
                }
            });
            
            // Initiate WebRTC offers deterministically via Perfect Negotiation lock (zero double-offer glare)
            rawParticipantsRef.current.forEach((p) => {
                if (p.userId !== localUserId && !peerConnectionsRef.current.has(p.userId)) {
                    const isOfferCreator = localUserId.localeCompare(p.userId) < 0;
                    getOrCreatePC(p.userId, isOfferCreator);
                    if (isOfferCreator) {
                        // Defer slightly so onnegotiationneeded (if fired by addTrack) and explicit offer coalesce via makingOffer lock
                        setTimeout(() => {
                            const pc = peerConnectionsRef.current.get(p.userId);
                            const meta = getPeerMeta(p.userId);
                            if (pc && !meta.makingOffer && pc.signalingState === 'stable' && !pc.localDescription) {
                                renegotiatePeer(p.userId);
                            }
                        }, 30);
                    } else {
                        console.log(`[WebRTC] Prepared peer connection as answerer for user ${p.userId}, waiting for offer.`);
                    }
                }
            });

            // If local user has active mic, camera, or screen share, announce state so all peers stay in sync
            const hasLiveScreen = screenStreamRef.current && 
                screenStreamRef.current.getVideoTracks().some(t => t.readyState === 'live');
            if (hasLiveScreen || localStateRef.current?.isScreenSharing || localStateRef.current?.isCameraOn || localStateRef.current?.isMuted === false) {
                const liveRoom = activeRoomRef.current;
                if (liveRoom && localUserId) {
                    safeEmit('voice:state-update', {
                        roomName: liveRoom.roomName,
                        userId: localUserId,
                        isMuted: localStateRef.current?.isMuted ?? true,
                        isCameraOn: localStateRef.current?.isCameraOn ?? false,
                        isScreenSharing: !!(hasLiveScreen || localStateRef.current?.isScreenSharing),
                        ...(hasLiveScreen && screenStreamRef.current?.id ? { screenStreamId: screenStreamRef.current.id } : {}),
                    });
                }
            }

            updateParticipantList();
        };

        const handleUserJoined = (data) => {
            if (!activeRoomRef.current) return;
            console.log(`[Socket] voice:user-joined: ${data.username} (${data.userId})`);
            if (String(data.userId) !== userRef.current?._id?.toString()) {
                playInteractionSound('join');
                // Re-broadcast local state (mic, camera, and screen share) to ensure new peer has full state immediately
                const hasLiveScreen = screenStreamRef.current && 
                    screenStreamRef.current.getVideoTracks().some(t => t.readyState === 'live');
                if (hasLiveScreen || localStateRef.current?.isScreenSharing || localStateRef.current?.isCameraOn || localStateRef.current?.isMuted === false) {
                    const curRoom = activeRoomRef.current;
                    if (curRoom) {
                        safeEmit('voice:state-update', {
                            roomName: curRoom.roomName,
                            userId: userRef.current?._id?.toString(),
                            isMuted: localStateRef.current?.isMuted ?? true,
                            isCameraOn: localStateRef.current?.isCameraOn ?? false,
                            isScreenSharing: !!(hasLiveScreen || localStateRef.current?.isScreenSharing),
                            ...(hasLiveScreen && screenStreamRef.current?.id ? { screenStreamId: screenStreamRef.current.id } : {}),
                        });
                    }
                }
            }
        };

        const handleUserLeft = (data) => {
            if (!activeRoomRef.current) return;
            const targetId = String(data.userId);
            console.log(`[Socket] voice:user-left: (${targetId})`);
            if (targetId !== userRef.current?._id?.toString()) {
                playInteractionSound('leave');
                cleanupPeerConnection(targetId);
                rawParticipantsRef.current = rawParticipantsRef.current.filter(p => String(p.userId) !== targetId);
                updateParticipantList();
            }
        };

        const handleStateUpdate = ({ userId, isMuted, isCameraOn, isScreenSharing, screenStreamId }) => {
            console.log(`[Socket] voice:state-update received for user ${userId}: Mute=${isMuted}, Camera=${isCameraOn}, Screen=${isScreenSharing}, screenStreamId=${screenStreamId || ''}`);
            const prevState = remoteStatesRef.current.get(userId) || {};
            remoteStatesRef.current.set(userId, {
                isMuted,
                isCameraOn,
                isScreenSharing,
                screenStreamId: screenStreamId || prevState.screenStreamId || null
            });

            const rTracks = remoteTracksRef.current.get(userId);
            const pc = peerConnectionsRef.current.get(userId);
            if (rTracks) {
                if (isScreenSharing && !rTracks.screen) {
                    // Check if peer connection has multiple video transceivers (1st = camera/placeholder, 2nd = screen)
                    const videoTransceivers = (pc?.getTransceivers?.() || []).filter(
                        t => t.receiver?.track?.kind === 'video' && t.receiver.track.readyState !== 'ended'
                    );
                    if (videoTransceivers.length > 1) {
                        const camTrack = videoTransceivers[0].receiver.track;
                        const scrTrack = videoTransceivers[videoTransceivers.length - 1].receiver.track;
                        if (scrTrack && scrTrack !== camTrack) {
                            rTracks.video = camTrack;
                            rTracks.screen = scrTrack;
                        }
                    } else if (rTracks.video && !isCameraOn) {
                        // Track was initially classified as video track because camera was off
                        rTracks.screen = rTracks.video;
                        rTracks.video = null;
                    }
                } else if (!isScreenSharing && rTracks.screen) {
                    // If remote user is NOT screen sharing, but camera is ON, recover the track if video slot is empty
                    if (isCameraOn && (!rTracks.video || rTracks.video.readyState === 'ended')) {
                        rTracks.video = rTracks.screen;
                    }
                    rTracks.screen = null;
                }
            }

            if (isCameraOn && pc) {
                const videoTransceiver = pc.getTransceivers?.().find(t => 
                    t.receiver?.track?.kind === 'video' && 
                    t.receiver.track.readyState !== 'ended' &&
                    t.receiver.track !== rTracks?.screen
                );
                if (videoTransceiver?.receiver?.track) {
                    if (!remoteTracksRef.current.has(userId)) {
                        remoteTracksRef.current.set(userId, {});
                    }
                    remoteTracksRef.current.get(userId).video = videoTransceiver.receiver.track;
                }
            }

            if (!isMuted && pc) {
                const audioTransceiver = pc.getTransceivers?.().find(t => 
                    t.receiver?.track?.kind === 'audio' && 
                    t.receiver.track.readyState !== 'ended' &&
                    t.receiver.track !== rTracks?.screenAudio
                );
                if (audioTransceiver?.receiver?.track) {
                    if (!remoteTracksRef.current.has(userId)) {
                        remoteTracksRef.current.set(userId, {});
                    }
                    remoteTracksRef.current.get(userId).audio = audioTransceiver.receiver.track;
                }
            }

            updateParticipantList();
        };

        const normalizeWpUrl = (u) => {
            if (!u || typeof u !== 'string') return u;
            const apiBase = (import.meta.env.VITE_API_BASE_URL || 'https://api.oxypace.com.tr').replace(/\/$/, '');
            const t = u.trim();
            if (t.startsWith('/api/')) return `${apiBase}${t}`;
            if (t.startsWith('api/')) return `${apiBase}/${t}`;
            return t;
        };

        const handleWatchState = (wp) => {
            if (wp && wp.url) {
                setWatchParty({
                    ...wp,
                    url: normalizeWpUrl(wp.url),
                    serverTimestamp: wp.serverTimestamp || getServerNow()
                });
            } else {
                setWatchParty(null);
            }
        };

        const handleWatchPlay = (payload) => {
            const applied = dispatchWatchImperative('watch-play', payload);
            if (!applied) return;
            setWatchParty(prev => prev ? { 
                ...prev, 
                isPlaying: true, 
                currentTime: applied.time, 
                lastUpdated: applied.serverTimestamp,
                serverTimestamp: applied.serverTimestamp,
                lastActionBy: applied.senderId
            } : null);
        };

        const handleWatchPause = (payload) => {
            const applied = dispatchWatchImperative('watch-pause', payload);
            if (!applied) return;
            setWatchParty(prev => prev ? { 
                ...prev, 
                isPlaying: false, 
                currentTime: applied.time, 
                lastUpdated: applied.serverTimestamp,
                serverTimestamp: applied.serverTimestamp,
                lastActionBy: applied.senderId
            } : null);
        };

        const handleWatchSeek = (payload) => {
            const applied = dispatchWatchImperative('watch-seek', payload);
            if (!applied) return;
            setWatchParty(prev => {
                if (!prev) return null;
                return { 
                    ...prev, 
                    currentTime: applied.time, 
                    lastUpdated: applied.serverTimestamp,
                    serverTimestamp: applied.serverTimestamp,
                    lastActionBy: applied.senderId
                };
            });
        };

        const handleWatchSync = (payload) => {
            const { currentTime, isPlaying, isLive, serverTimestamp, url } = payload || {};
            const canonicalTs = (typeof serverTimestamp === 'number' && serverTimestamp > 0) ? serverTimestamp : getServerNow();
            dispatchWatchImperative('watch-sync', {
                time: currentTime,
                isPlaying,
                isLive,
                serverTimestamp: canonicalTs
            });
            setWatchParty(prev => {
                if (!prev) return null;
                const nextUrl = url ? normalizeWpUrl(url) : prev.url;
                if (prev.url === nextUrl && prev.serverTimestamp && canonicalTs < prev.serverTimestamp - 500) {
                    return prev;
                }
                return {
                    ...prev,
                    url: nextUrl,
                    currentTime: typeof currentTime === 'number' ? currentTime : prev.currentTime,
                    isPlaying: typeof isPlaying === 'boolean' ? isPlaying : prev.isPlaying,
                    isLive: typeof isLive === 'boolean' ? isLive : prev.isLive,
                    lastUpdated: canonicalTs,
                    serverTimestamp: canonicalTs
                };
            });
        };

        const handleWatchStop = () => {
            setWatchParty(null);
            setWatchStopVoteStatus(null);
        };

        const handleWatchStopVoteStatus = (status) => {
            setWatchStopVoteStatus(status);
        };

        const handleWatchStopVoteClear = () => {
            setWatchStopVoteStatus(null);
        };

        const handleConsensusRuleUpdated = ({ portalId, consensusRule: newRule }) => {
            _setActiveRoom(prev => (prev && (!portalId || prev.portalId === portalId) ? { ...prev, consensusRule: newRule } : prev));
        };

        const handleWatchSubtitle = ({ subtitle, senderId, senderName }) => {
            console.log(`[VoiceContext] handleWatchSubtitle event received: "${subtitle?.label}" from "${senderName}"`);
            setWatchParty(prev => {
                if (!prev) {
                    console.warn('[VoiceContext] handleWatchSubtitle: watchParty state is currently null');
                    return null;
                }
                const sharedList = Array.isArray(prev.sharedSubtitles) ? [...prev.sharedSubtitles] : [];
                if (subtitle && subtitle.type !== 'off' && subtitle.label) {
                    const existingIdx = sharedList.findIndex(s => s.label === subtitle.label);
                    if (existingIdx >= 0) {
                        sharedList[existingIdx] = subtitle;
                    } else {
                        sharedList.push(subtitle);
                    }
                }
                return {
                    ...prev,
                    activeSubtitle: subtitle,
                    sharedSubtitles: sharedList,
                    lastSubActionBy: senderId,
                    lastSubActionName: senderName
                };
            });
        };

        socket.on('voice:participants', handleParticipants);
        socket.on('voice:user-joined', handleUserJoined);
        socket.on('voice:user-left', handleUserLeft);
        socket.on('voice:state-update', handleStateUpdate);
        socket.on('voice:watch-state', handleWatchState);
        socket.on('voice:watch-play', handleWatchPlay);
        socket.on('voice:watch-pause', handleWatchPause);
        socket.on('voice:watch-seek', handleWatchSeek);
        socket.on('voice:watch-sync', handleWatchSync);
        socket.on('voice:watch-subtitle', handleWatchSubtitle);
        socket.on('voice:watch-stop', handleWatchStop);
        socket.on('voice:watch-stop-vote-status', handleWatchStopVoteStatus);
        socket.on('voice:watch-stop-vote-clear', handleWatchStopVoteClear);
        socket.on('voice:consensus-rule-updated', handleConsensusRuleUpdated);

        return () => {
            socket.off('voice:participants', handleParticipants);
            socket.off('voice:user-joined', handleUserJoined);
            socket.off('voice:user-left', handleUserLeft);
            socket.off('voice:state-update', handleStateUpdate);
            socket.off('voice:watch-state', handleWatchState);
            socket.off('voice:watch-play', handleWatchPlay);
            socket.off('voice:watch-pause', handleWatchPause);
            socket.off('voice:watch-seek', handleWatchSeek);
            socket.off('voice:watch-sync', handleWatchSync);
            socket.off('voice:watch-subtitle', handleWatchSubtitle);
            socket.off('voice:watch-stop', handleWatchStop);
            socket.off('voice:watch-stop-vote-status', handleWatchStopVoteStatus);
            socket.off('voice:watch-stop-vote-clear', handleWatchStopVoteClear);
            socket.off('voice:consensus-rule-updated', handleConsensusRuleUpdated);
        };
    }, [socket, getOrCreatePC, playInteractionSound, updateParticipantList, safeEmit, cleanupPeerConnection, getPeerMeta, renegotiatePeer, getServerNow, dispatchWatchImperative]);

    // ─── Persistent WebRTC Signaling Effect (Full W3C Perfect Negotiation) ───
    // Registered independently of activeRoom so that offer/answer/ice signals are NEVER dropped.
    // Uses activeRoomRef.current (not closed-over activeRoom) for room name lookups.
    useEffect(() => {
        if (!socket) return;

        const handleVideoOffer = async ({ senderId, sdp }) => {
            const cleanSender = String(senderId || '');
            if (!cleanSender || !activeRoomRef.current) return;
            console.log(`[Socket] video-offer alındı from user: ${cleanSender}`);
            const pc = getOrCreatePC(cleanSender, false);
            const meta = getPeerMeta(cleanSender);
            try {
                const localUserId = userRef.current?._id?.toString() || '';
                const isPolite = localUserId ? (localUserId.localeCompare(cleanSender) > 0) : true;
                const readyForOffer = !meta.makingOffer && (pc.signalingState === 'stable' || meta.isSettingRemoteAnswerPending);
                const offerCollision = !readyForOffer;

                meta.ignoreOffer = !isPolite && offerCollision;
                if (meta.ignoreOffer) {
                    console.log(`[WebRTC Perfect Negotiation] Impolite peer ignoring colliding offer from ${cleanSender}`);
                    return;
                }

                if (offerCollision) {
                    console.log(`[WebRTC Perfect Negotiation] Polite peer rolling back colliding local offer for ${cleanSender}`);
                    try {
                        await pc.setLocalDescription({ type: 'rollback' });
                    } catch (rollbackErr) {
                        console.warn("[WebRTC Perfect Negotiation] Rollback warning:", rollbackErr);
                    }
                }

                await pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp }));
                console.log(`[WebRTC] setRemoteDescription completed for offer from ${cleanSender}`);

                // Ensure associated audio transceiver has direction='sendrecv' and local audio track attached BEFORE createAnswer()
                // so the generated Answer SDP always negotiates a=sendrecv (never a=recvonly)
                try {
                    const localAudio = localStreamRef.current?.getAudioTracks().find(t => !t.isPlaceholder && t.readyState === 'live') ||
                                       localStreamRef.current?.getAudioTracks()[0];
                    const audioTransceiver = pc.getTransceivers?.().find(t =>
                        t.mid !== null && (t.receiver?.track?.kind === 'audio' || t.sender?.track?.kind === 'audio')
                    );
                    if (audioTransceiver) {
                        if (audioTransceiver.direction !== 'sendrecv') {
                            audioTransceiver.direction = 'sendrecv';
                        }
                        if (localAudio && audioTransceiver.sender && audioTransceiver.sender.track !== localAudio) {
                            await audioTransceiver.sender.replaceTrack(localAudio);
                        }
                    }
                } catch (transErr) {
                    console.warn("[WebRTC] Audio transceiver pre-answer sync warning:", transErr);
                }

                // Process any ICE candidates that arrived early
                await processQueuedCandidates(cleanSender, pc);

                const answer = await pc.createAnswer();
                const prioritizedAnswer = prioritizeVideoCodec(answer.sdp, callQualityModeRef.current);
                await pc.setLocalDescription({ type: 'answer', sdp: prioritizedAnswer });
                const currentRoom = activeRoomRef.current;
                if (currentRoom) {
                    safeEmit('voice:video-answer', {
                        roomName: currentRoom.roomName,
                        targetUserId: cleanSender,
                        sdp: prioritizedAnswer
                    });
                    console.log(`[Socket] video-answer gönderildi to ${cleanSender}`);
                    updateParticipantList();
                } else {
                    console.error(`[WebRTC] handleVideoOffer: activeRoom is null, cannot send answer to ${cleanSender}`);
                }

                if (offerCollision) {
                    // Polite peer rolled back its own offer to answer remote offer.
                    // Now that remote offer is resolved and answered, re-trigger renegotiation to push local tracks.
                    pendingRenegotiateRef.current.delete(cleanSender);
                    setTimeout(() => {
                        const currentPc = peerConnectionsRef.current.get(cleanSender);
                        if (currentPc && currentPc.signalingState === 'stable') {
                            renegotiatePeer(cleanSender);
                        }
                    }, 250);
                } else if (pendingRenegotiateRef.current.has(cleanSender)) {
                    pendingRenegotiateRef.current.delete(cleanSender);
                    setTimeout(() => {
                        const currentPc = peerConnectionsRef.current.get(cleanSender);
                        if (currentPc && currentPc.signalingState === 'stable') {
                            renegotiatePeer(cleanSender);
                        }
                    }, 120);
                }
            } catch (err) {
                console.error("Error setting video offer from remote:", err);
            }
        };

        const handleVideoAnswer = async ({ senderId, sdp }) => {
            const cleanSender = String(senderId || '');
            console.log(`[Socket] video-answer alındı from user: ${cleanSender}`);
            const pc = peerConnectionsRef.current.get(cleanSender);
            if (pc) {
                const meta = getPeerMeta(cleanSender);
                try {
                    if (pc.signalingState !== 'have-local-offer') {
                        console.warn(`[WebRTC] Ignoring video answer from ${cleanSender} because signalingState is ${pc.signalingState}`);
                        return;
                    }
                    meta.isSettingRemoteAnswerPending = true;
                    try {
                        await pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp }));
                    } finally {
                        meta.isSettingRemoteAnswerPending = false;
                    }
                    console.log(`[WebRTC] Successfully set remote answer for peer ${cleanSender}`);

                    // Process any ICE candidates that arrived early
                    await processQueuedCandidates(cleanSender, pc);
                    updateParticipantList();
                    if (pendingRenegotiateRef.current.has(cleanSender) && pc.signalingState === 'stable') {
                        pendingRenegotiateRef.current.delete(cleanSender);
                        setTimeout(() => {
                            const currentPc = peerConnectionsRef.current.get(cleanSender);
                            if (currentPc && currentPc.signalingState === 'stable') {
                                renegotiatePeer(cleanSender);
                            }
                        }, 120);
                    }
                } catch (err) {
                    meta.isSettingRemoteAnswerPending = false;
                    console.error("Error setting video answer from remote:", err);
                }
            }
        };

        const handleNewIceCandidate = async ({ senderId, candidate }) => {
            const cleanSender = String(senderId || '');
            if (!cleanSender || !activeRoomRef.current) return;
            const meta = getPeerMeta(cleanSender);
            if (meta.ignoreOffer) return;
            const pc = getOrCreatePC(cleanSender, false);
            if (pc) {
                try {
                    if (pc.remoteDescription && pc.remoteDescription.type) {
                        await pc.addIceCandidate(new RTCIceCandidate(candidate));
                    } else {
                        if (!candidateQueuesRef.current.has(cleanSender)) {
                            candidateQueuesRef.current.set(cleanSender, []);
                        }
                        candidateQueuesRef.current.get(cleanSender).push(candidate);
                    }
                } catch (err) {
                    if (!meta.ignoreOffer) {
                        console.error("Error adding ice candidate:", err);
                    }
                }
            }
        };

        const handleIceRestartRequest = ({ senderId, hard }) => {
            const targetId = String(senderId || '');
            if (!targetId || !activeRoomRef.current) return;
            const now = Date.now();
            const lastAt = lastIceRestartAtRef.current.get(targetId) || 0;
            if (!hard && now - lastAt < 3500) return;
            lastIceRestartAtRef.current.set(targetId, now);

            if (hard) {
                console.log(`[WebRTC Self-Heal] Received HARD rebuild request from ${targetId}`);
                rebuildPeerConnection(targetId, { notifyPeer: false });
                return;
            }
            const pc = peerConnectionsRef.current.get(targetId);
            if (!pc) return;
            console.log(`[WebRTC ICE Restart] Received request from ${targetId}, running iceRestart offer`);
            renegotiatePeer(targetId, { iceRestart: true });
        };

        socket.on('voice:video-offer', handleVideoOffer);
        socket.on('voice:video-answer', handleVideoAnswer);
        socket.on('voice:new-ice-candidate', handleNewIceCandidate);
        socket.on('voice:ice-restart-request', handleIceRestartRequest);

        return () => {
            socket.off('voice:video-offer', handleVideoOffer);
            socket.off('voice:video-answer', handleVideoAnswer);
            socket.off('voice:new-ice-candidate', handleNewIceCandidate);
            socket.off('voice:ice-restart-request', handleIceRestartRequest);
        };
    }, [socket, getOrCreatePC, safeEmit, renegotiatePeer, updateParticipantList, getPeerMeta, rebuildPeerConnection]);

    // Lightweight 3.5s WebRTC stats congestion monitor: adapts video/screen bitrate cleanly under packet loss or high RTT
    useEffect(() => {
        if (!activeRoom) {
            congestionTierRef.current = 0;
            return;
        }
        let cleanStreak = 0;
        const interval = setInterval(async () => {
            if (peerConnectionsRef.current.size === 0) return;
            let worstLoss = 0;
            let worstRtt = 0;
            for (const pc of peerConnectionsRef.current.values()) {
                if (pc.connectionState !== 'connected' && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
                    continue;
                }
                try {
                    const stats = await pc.getStats();
                    stats.forEach((report) => {
                        if (report.type === 'remote-inbound-rtp') {
                            if (typeof report.fractionLost === 'number') {
                                worstLoss = Math.max(worstLoss, report.fractionLost);
                            }
                            if (typeof report.roundTripTime === 'number') {
                                worstRtt = Math.max(worstRtt, report.roundTripTime);
                            }
                        } else if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated) {
                            if (typeof report.currentRoundTripTime === 'number') {
                                worstRtt = Math.max(worstRtt, report.currentRoundTripTime);
                            }
                        }
                    });
                } catch (_) {}
            }

            let nextTier = congestionTierRef.current;
            if (worstLoss > 0.12 || worstRtt > 0.5) {
                nextTier = 2;
                cleanStreak = 0;
            } else if (worstLoss > 0.05 || worstRtt > 0.28) {
                nextTier = Math.max(nextTier, 1);
                cleanStreak = 0;
            } else {
                cleanStreak += 1;
                if (cleanStreak >= 2 && nextTier > 0) {
                    nextTier = Math.max(0, nextTier - 1);
                    cleanStreak = 0;
                }
            }

            if (nextTier !== congestionTierRef.current) {
                congestionTierRef.current = nextTier;
                console.log(`[WebRTC ABR] Congestion tier -> ${nextTier} (loss=${(worstLoss * 100).toFixed(1)}%, rtt=${Math.round(worstRtt * 1000)}ms)`);
                updateSendersQuality(callQualityModeRef.current, nextTier);
            }
        }, 3500);
        return () => clearInterval(interval);
    }, [activeRoom, updateSendersQuality]);

    // Non-destructive Socket reconnect & Network handoff (Wi-Fi <-> 4G/5G) self-healing
    useEffect(() => {
        if (!socket) return;
        const handleConnect = () => {
            const curRoom = activeRoomRef.current;
            if (!curRoom) return;
            console.log("[WebRTC Reconnect] Restoring signaling presence without dropping healthy media:", curRoom.roomName);

            // Preserve already-connected PeerConnections; only clean up broken/failed peers
            for (const [uid, pc] of Array.from(peerConnectionsRef.current.entries())) {
                const healthy = pc.connectionState === 'connected' &&
                    (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed');
                if (!healthy) {
                    cleanupPeerConnection(uid, { preserveState: true });
                }
            }

            safeEmit('voice:join', {
                roomName: curRoom.roomName,
                userId: userRef.current?._id?.toString(),
                username: userRef.current?.username || 'Unknown',
                avatar: userRef.current?.profile?.avatar || '',
            });
            safeEmit('voice:state-update', {
                roomName: curRoom.roomName,
                userId: userRef.current?._id?.toString(),
                isMuted: localStateRef.current.isMuted,
                isCameraOn: localStateRef.current.isCameraOn,
                isScreenSharing: localStateRef.current.isScreenSharing
            });
        };

        const handleNetworkOnline = () => {
            if (!activeRoomRef.current) return;
            console.log("[WebRTC Network] Interface came online — refreshing TURN credentials & triggering ICE restart");
            refreshIceServers(false).then(() => {
                for (const uid of peerConnectionsRef.current.keys()) {
                    triggerIceRestart(uid);
                }
            }).catch(() => {});
        };

        socket.on('connect', handleConnect);
        window.addEventListener('online', handleNetworkOnline);
        return () => {
            socket.off('connect', handleConnect);
            window.removeEventListener('online', handleNetworkOnline);
        };
    }, [socket, safeEmit, cleanupPeerConnection, refreshIceServers, triggerIceRestart]);

    // Media toggle functions
    const toggleMicrophone = useCallback(async () => {
        if (!localStreamRef.current) {
            localStreamRef.current = new MediaStream();
        }
        const willMute = !localStateRef.current.isMuted;
        const screenAudioTrack = screenStreamRef.current?.getAudioTracks()[0];
        const isScreenAudioSender = (s) => Boolean(screenAudioTrack && s?.track === screenAudioTrack);

        if (willMute) {
            // MUTING:
            // 1. Create a silent placeholder audio track so the transceiver & SSRC stay active
            const placeholderAudio = createPlaceholderAudioTrack();
            if (placeholderAudio) {
                localStreamRef.current.addTrack(placeholderAudio);
            }

            // 2. Swap live mic track with placeholder track on all active peer connections FIRST
            for (const pc of peerConnectionsRef.current.values()) {
                const transceivers = pc.getTransceivers?.() || [];
                const audioTransceiver = transceivers.find(t =>
                    t.mid !== null &&
                    (t.sender?.track?.kind === 'audio' || t.receiver?.track?.kind === 'audio') &&
                    !isScreenAudioSender(t.sender)
                ) || transceivers.find(t =>
                    (t.sender?.track?.kind === 'audio' || t.receiver?.track?.kind === 'audio') &&
                    !isScreenAudioSender(t.sender)
                );
                const senders = pc.getSenders?.() || [];
                const audioSender = audioTransceiver?.sender ||
                    senders.find(s => s.track && s.track.kind === 'audio' && !isScreenAudioSender(s));

                if (audioSender) {
                    try {
                        await audioSender.replaceTrack(placeholderAudio || null);
                    } catch (e) {
                        console.warn("[WebRTC] audio replaceTrack error (MUTE):", e);
                    }
                }
            }

            // 3. ONLY AFTER replaceTrack completes, stop & remove the real hardware mic tracks
            const liveMicTracks = localStreamRef.current.getAudioTracks().filter(t => !t.isPlaceholder);
            liveMicTracks.forEach(t => {
                try {
                    t.enabled = false;
                    t.stop();
                    localStreamRef.current.removeTrack(t);
                } catch (e) {}
            });

            if (Capacitor.isNativePlatform()) {
                CallManager.setAudioMode({ mode: 'media' }).catch(() => {});
            }
        } else {
            // UNMUTING: Request fresh microphone with proper echoCancellation, noiseSuppression, autoGainControl
            try {
                console.log("[WebRTC] Requesting local audio track dynamically with AEC & noise suppression...");
                let audioStream;
                try {
                    audioStream = await navigator.mediaDevices.getUserMedia({
                        audio: {
                            deviceId: selectedAudioInput && selectedAudioInput !== 'default' ? { ideal: selectedAudioInput } : undefined,
                            echoCancellation: true,
                            noiseSuppression: true,
                            autoGainControl: true,
                            channelCount: 1,
                            sampleRate: 48000
                        }
                    });
                } catch (strictErr) {
                    console.warn("[WebRTC] Strict audio constraints failed, retrying with basic audio fallback:", strictErr);
                    audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
                }

                const newAudioTrack = audioStream.getAudioTracks()[0];
                if (newAudioTrack) {
                    newAudioTrack.enabled = true;

                    // Remove any existing placeholder audio tracks from localStream before adding live mic track
                    const placeholders = localStreamRef.current.getAudioTracks().filter(t => t.isPlaceholder);
                    placeholders.forEach(p => {
                        try { localStreamRef.current.removeTrack(p); } catch (e) {}
                    });

                    localStreamRef.current.addTrack(newAudioTrack);

                    const isSaver = callQualityModeRef.current === 'saver';
                    let needsRenegotiate = false;

                    for (const pc of peerConnectionsRef.current.values()) {
                        const transceivers = pc.getTransceivers?.() || [];
                        const audioTransceiver = transceivers.find(t =>
                            t.mid !== null &&
                            (t.sender?.track?.kind === 'audio' || t.receiver?.track?.kind === 'audio') &&
                            !isScreenAudioSender(t.sender)
                        ) || transceivers.find(t =>
                            (t.sender?.track?.kind === 'audio' || t.receiver?.track?.kind === 'audio') &&
                            !isScreenAudioSender(t.sender)
                        );
                        const senders = pc.getSenders?.() || [];
                        const audioSender = audioTransceiver?.sender ||
                            senders.find(s => s.track && s.track.kind === 'audio' && !isScreenAudioSender(s));

                        if (audioTransceiver) {
                            if (audioTransceiver.direction !== 'sendrecv') {
                                try { audioTransceiver.direction = 'sendrecv'; } catch (_) {}
                            }
                            if (audioTransceiver.currentDirection && audioTransceiver.currentDirection !== 'sendrecv' && audioTransceiver.currentDirection !== 'sendonly') {
                                needsRenegotiate = true;
                            }
                        }

                        if (audioSender) {
                            try {
                                await audioSender.replaceTrack(newAudioTrack);
                                const params = audioSender.getParameters();
                                if (!params.encodings) params.encodings = [{}];
                                const net = getNetworkProfile();
                                params.encodings.forEach(enc => {
                                    enc.priority = 'high';
                                    enc.networkPriority = 'high';
                                    enc.maxBitrate = net.isVerySlow ? 24000 : (isSaver ? 36000 : 96000);
                                    enc.active = true;
                                });
                                audioSender.setParameters(params).catch(() => {});
                            } catch (e) {
                                console.warn("[WebRTC] audio replaceTrack error (UNMUTE):", e);
                            }
                        } else {
                            try {
                                pc.addTrack(newAudioTrack, localStreamRef.current);
                                needsRenegotiate = true;
                            } catch (e) {
                                console.warn("[WebRTC] audio addTrack error (UNMUTE):", e);
                            }
                        }
                    }

                    // Safely stop detached placeholder clones after replaceTrack completes
                    placeholders.forEach(p => {
                        try { p.stop(); } catch (e) {}
                    });

                    if (needsRenegotiate) {
                        await renegotiateAll();
                    }

                    if (user?._id) {
                        attachVAD(user._id.toString(), newAudioTrack);
                    }
                    const newDevId = newAudioTrack.getSettings()?.deviceId;
                    if (newDevId) {
                        setSelectedAudioInput(newDevId);
                    }
                    enumerateDevices();

                    if (Capacitor.isNativePlatform()) {
                        CallManager.setAudioMode({ mode: 'call' }).catch(() => {});
                    }
                }
            } catch (permErr) {
                console.warn("[WebRTC] Failed to acquire audio stream dynamically:", permErr);
                return;
            }
        }

        setLocalState(prev => {
            const next = { ...prev, isMuted: willMute };
            const curRoom = activeRoomRef.current || activeRoom;
            if (curRoom) {
                safeEmit('voice:state-update', {
                    roomName: curRoom.roomName,
                    userId: user?._id?.toString(),
                    isMuted: next.isMuted,
                    isCameraOn: next.isCameraOn,
                    isScreenSharing: next.isScreenSharing
                });
            }
            return next;
        });

        updateParticipantList();
    }, [localState, activeRoom, user, safeEmit, enumerateDevices, selectedAudioInput, renegotiateAll, updateParticipantList, attachVAD]);

    const toggleCamera = useCallback(async () => {
        if (!localStreamRef.current) {
            localStreamRef.current = new MediaStream();
        }
        
        // Find the active camera track (any live video track that is not the placeholder)
        let cameraTrack = localStreamRef.current.getVideoTracks().find(t => !t.isPlaceholder && t.readyState === 'live');
        const willCameraOn = !localStateRef.current.isCameraOn;

        if (willCameraOn) {
            if (!cameraTrack) {
                try {
                    console.log("[WebRTC] Requesting local camera stream...");
                    let videoStream;
                    try {
                        const isSaver = callQualityModeRef.current === 'saver';
                        const net = getNetworkProfile();
                        const videoConstraints = net.isVerySlow
                            ? { width: { ideal: 320, max: 480 }, height: { ideal: 240, max: 360 }, frameRate: { ideal: 15, max: 15 } }
                            : (isSaver || net.isSlow
                                ? { width: { ideal: 640, max: 854 }, height: { ideal: 480, max: 480 }, frameRate: { ideal: 24, max: 24 } }
                                : { width: { ideal: 1280, max: 1280 }, height: { ideal: 720, max: 720 }, frameRate: { ideal: 30, max: 30 } });
                        videoStream = await navigator.mediaDevices.getUserMedia({
                            video: {
                                facingMode: { ideal: facingMode || 'user' },
                                ...videoConstraints
                            }
                        });
                    } catch (e1) {
                        console.warn("[WebRTC] Strict camera constraints failed, attempting basic fallback:", e1);
                        videoStream = await navigator.mediaDevices.getUserMedia({ video: true });
                    }
                    const videoTrack = videoStream.getVideoTracks()[0];
                    if (videoTrack) {
                        localStreamRef.current.addTrack(videoTrack);
                        cameraTrack = videoTrack;
                    }
                } catch (err) {
                    console.error('Failed to start camera dynamically:', err);
                    return;
                }
            }

            if (cameraTrack) {
                cameraTrack.enabled = true;
                
                // Remove any existing placeholder track from local stream WITHOUT stopping it
                // Stopping an active placeholder kills the remote peer receiver track in WebRTC
                const placeholder = localStreamRef.current.getVideoTracks().find(t => t.isPlaceholder);
                if (placeholder) {
                    try { localStreamRef.current.removeTrack(placeholder); } catch (e) {}
                }

                const screenTrack = screenStreamRef.current?.getVideoTracks()[0];
                const isScreenSender = (s) => (screenTrack && s.track === screenTrack) || (s.track?.label?.toLowerCase().includes('screen'));

                // Swap placeholder track with real camera track on all active peer connections
                let needsRenegotiate = false;
                for (const pc of peerConnectionsRef.current.values()) {
                    const senders = pc.getSenders();
                    const videoSender = senders.find(s => s.track && s.track.kind === 'video' && !isScreenSender(s)) ||
                                        pc.getTransceivers().find(t => (t.sender?.track?.kind === 'video' || t.receiver?.track?.kind === 'video') && !isScreenSender(t.sender))?.sender;
                    if (videoSender) {
                        try {
                            await videoSender.replaceTrack(cameraTrack);
                        } catch (e) {
                            console.warn("[WebRTC] replaceTrack error (ON):", e);
                        }
                    } else {
                        try {
                            pc.addTrack(cameraTrack, localStreamRef.current);
                            needsRenegotiate = true;
                        } catch (addErr) {
                            console.warn("[WebRTC] addTrack error (ON):", addErr);
                        }
                    }
                }
                if (needsRenegotiate) {
                    await renegotiateAll();
                }
                updateSendersQuality(callQualityModeRef.current);
            }
        } else {
            // Turning camera OFF
            // 1. Create a new placeholder track so the transceiver remains active
            const placeholderTrack = createPlaceholderVideoTrack();
            if (placeholderTrack) {
                localStreamRef.current.addTrack(placeholderTrack);
                
                const screenTrack = screenStreamRef.current?.getVideoTracks()[0];
                const isScreenSender = (s) => (screenTrack && s.track === screenTrack) || (s.track?.label?.toLowerCase().includes('screen'));

                // 2. Swap camera track with placeholder track on all active peer connections FIRST
                for (const pc of peerConnectionsRef.current.values()) {
                    const senders = pc.getSenders();
                    const videoSender = senders.find(s => s.track && s.track.kind === 'video' && !isScreenSender(s)) ||
                                        pc.getTransceivers().find(t => (t.sender?.track?.kind === 'video' || t.receiver?.track?.kind === 'video') && !isScreenSender(t.sender))?.sender;
                    if (videoSender) {
                        try {
                            await videoSender.replaceTrack(placeholderTrack);
                        } catch (e) {
                            console.warn("[WebRTC] replaceTrack error (OFF):", e);
                        }
                    }
                }
            }

            // 3. ONLY AFTER replaceTrack completes, safely stop cameraTrack to turn off the physical camera hardware/LED
            if (cameraTrack) {
                cameraTrack.enabled = false;
                try { cameraTrack.stop(); } catch (e) {}
                try { localStreamRef.current.removeTrack(cameraTrack); } catch (e) {}
            }
        }

        setLocalState(prev => {
            const next = { ...prev, isCameraOn: willCameraOn };
            const curRoom = activeRoomRef.current || activeRoom;
            if (curRoom) {
                safeEmit('voice:state-update', {
                    roomName: curRoom.roomName,
                    userId: user?._id?.toString(),
                    isMuted: next.isMuted,
                    isCameraOn: next.isCameraOn,
                    isScreenSharing: next.isScreenSharing
                });
            }
            return next;
        });

        updateParticipantList();
    }, [localState, activeRoom, user, safeEmit, facingMode, renegotiateAll, updateParticipantList]);

    const stopScreenShareAndRevert = useCallback(() => {
        window.onNativeScreenFrame = null;
        window.onNativeScreenAudio = null;
        if (screenAudioCtxRef.current) {
            try { screenAudioCtxRef.current.close(); } catch (_) {}
            screenAudioCtxRef.current = null;
        }
        if (Capacitor.isNativePlatform()) {
            CallManager.stopScreenCapture().catch(() => {});
        }

        if (screenStreamRef.current) {
            screenStreamRef.current.getTracks().forEach(t => t.stop());
            screenStreamRef.current = null;
        }

        const localCamVideoTrack = localStreamRef.current?.getVideoTracks()[0];
        const localMicAudioTrack = localStreamRef.current?.getAudioTracks()[0];

        peerConnectionsRef.current.forEach(pc => {
            const senders = pc.getSenders();
            senders.forEach(s => {
                if (s.track && s.track !== localCamVideoTrack && s.track !== localMicAudioTrack) {
                    pc.removeTrack(s);
                    console.log(`[WebRTC] Removed independent screenshare track (${s.track.kind}) from peer connection`);
                }
            });
        });

        renegotiateAll();

        setLocalState(prev => {
            const next = { ...prev, isScreenSharing: false };
            if (activeRoom) {
                safeEmit('voice:state-update', {
                    roomName: activeRoom.roomName,
                    userId: user?._id?.toString(),
                    isMuted: next.isMuted,
                    isCameraOn: next.isCameraOn,
                    isScreenSharing: false
                });
            }
            return next;
        });
    }, [activeRoom, user, safeEmit, renegotiateAll]);

    const toggleScreenShare = useCallback(async () => {
        if (localState.isScreenSharing) {
            stopScreenShareAndRevert();
        } else {
            try {
                let screenStream = null;

                // 1. Mobile Native Real Screen Capture via MediaProjection
                if (Capacitor.isNativePlatform()) {
                    try {
                        const captureResult = await CallManager.startScreenCapture();
                        if (!captureResult || captureResult.success === false) {
                            console.log("[ScreenShare] User cancelled native screen capture prompt.");
                            return;
                        }

                        const initW = (captureResult.width && captureResult.width > 0) ? captureResult.width : 540;
                        const initH = (captureResult.height && captureResult.height > 0) ? captureResult.height : 1200;
                        const canvas = screenCanvasRef.current || document.createElement('canvas');
                        screenCanvasRef.current = canvas;
                        canvas.width = initW;
                        canvas.height = initH;
                        const ctx = canvas.getContext('2d');
                        ctx.fillStyle = '#0a0d14';
                        ctx.fillRect(0, 0, initW, initH);

                        let isDecoding = false;
                        let pendingBase64 = null;

                        const screenImg = screenImageRef.current || new Image();
                        screenImageRef.current = screenImg;

                        screenImg.onload = () => {
                            try {
                                const iw = screenImg.naturalWidth || canvas.width;
                                const ih = screenImg.naturalHeight || canvas.height;
                                if (iw > 0 && ih > 0) {
                                    const isImgPortrait = ih >= iw;
                                    const isCanvasPortrait = canvas.height >= canvas.width;
                                    if (isImgPortrait !== isCanvasPortrait) {
                                        canvas.width = iw;
                                        canvas.height = ih;
                                    }
                                    const cw = canvas.width;
                                    const ch = canvas.height;
                                    ctx.fillStyle = '#0a0d14';
                                    ctx.fillRect(0, 0, cw, ch);
                                    const scale = Math.min(cw / iw, ch / ih);
                                    const dw = Math.round(iw * scale);
                                    const dh = Math.round(ih * scale);
                                    const dx = Math.round((cw - dw) / 2);
                                    const dy = Math.round((ch - dh) / 2);
                                    ctx.drawImage(screenImg, dx, dy, dw, dh);
                                }
                            } catch (drawErr) {}
                            isDecoding = false;
                            if (pendingBase64) {
                                const next = pendingBase64;
                                pendingBase64 = null;
                                isDecoding = true;
                                screenImg.src = "data:image/jpeg;base64," + next;
                            }
                        };
                        screenImg.onerror = () => {
                            isDecoding = false;
                        };

                        window.onNativeScreenFrame = (base64) => {
                            if (isDecoding) {
                                pendingBase64 = base64;
                                return;
                            }
                            isDecoding = true;
                            screenImg.src = "data:image/jpeg;base64," + base64;
                        };

                        if (typeof canvas.captureStream === 'function') {
                            screenStream = canvas.captureStream(25);
                            try {
                                const AudioCtx = window.AudioContext || window.webkitAudioContext;
                                if (AudioCtx) {
                                    if (screenAudioCtxRef.current) {
                                        try { screenAudioCtxRef.current.close(); } catch (_) {}
                                    }
                                    const actx = new AudioCtx({ sampleRate: 24000 });
                                    screenAudioCtxRef.current = actx;
                                    const dest = actx.createMediaStreamDestination();
                                    const nativeAudioTrack = dest.stream.getAudioTracks()[0];
                                    if (nativeAudioTrack) {
                                        screenStream.addTrack(nativeAudioTrack);
                                    }
                                    if (actx.state === 'suspended') {
                                        actx.resume().catch(() => {});
                                    }
                                    let nextPlayTime = 0;
                                    window.onNativeScreenAudio = (base64Pcm, sr = 24000) => {
                                        try {
                                            if (!screenAudioCtxRef.current) return;
                                            if (actx.state === 'suspended') {
                                                actx.resume().catch(() => {});
                                            }
                                            const binStr = atob(base64Pcm);
                                            const len = binStr.length;
                                            if (len < 2) return;
                                            const bytes = new Uint8Array(len);
                                            for (let i = 0; i < len; i++) {
                                                bytes[i] = binStr.charCodeAt(i);
                                            }
                                            const sampleCount = Math.floor(len / 2);
                                            const pcm16 = new Int16Array(bytes.buffer, 0, sampleCount);
                                            const audioBuf = actx.createBuffer(1, sampleCount, sr || 24000);
                                            const ch = audioBuf.getChannelData(0);
                                            for (let i = 0; i < sampleCount; i++) {
                                                ch[i] = pcm16[i] / 32768;
                                            }
                                            const srcNode = actx.createBufferSource();
                                            srcNode.buffer = audioBuf;
                                            srcNode.connect(dest);
                                            const now = actx.currentTime;
                                            if (nextPlayTime < now || nextPlayTime - now > 0.18) {
                                                nextPlayTime = now + 0.02;
                                            }
                                            srcNode.start(nextPlayTime);
                                            nextPlayTime += audioBuf.duration;
                                        } catch (_) {}
                                    };
                                }
                            } catch (audioBridgeErr) {
                                console.warn("[ScreenShare] Native audio bridge error:", audioBridgeErr);
                            }

                            const vTrack = screenStream.getVideoTracks()[0];
                            if (vTrack) {
                                try {
                                    vTrack.contentHint = 'detail';
                                } catch (e) {}
                                const origStop = vTrack.stop.bind(vTrack);
                                vTrack.stop = () => {
                                    window.onNativeScreenFrame = null;
                                    window.onNativeScreenAudio = null;
                                    if (screenAudioCtxRef.current) {
                                        try { screenAudioCtxRef.current.close(); } catch (_) {}
                                        screenAudioCtxRef.current = null;
                                    }
                                    CallManager.stopScreenCapture().catch(() => {});
                                    origStop();
                                };
                            }
                        }
                    } catch (nativeErr) {
                        console.warn("[ScreenShare] Native screen capture start error:", nativeErr);
                        return;
                    }
                }

                // 2. Try standard getDisplayMedia if available in desktop browser
                if (!screenStream && navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
                    // Actively disarm Auto-PiP (both Document PiP handlers and carrier autoPictureInPicture)
                    // while Chrome's Screen Share picker is open AND for 3.5s after selection so Chrome
                    // switching focus to the shared tab/window never triggers a PiP flash or aborts capture.
                    window.__oxypaceScreenSharePicking = true;
                    window.__oxypaceSuppressAutoPiPUntil = Date.now() + 60000;
                    try {
                        window.dispatchEvent(new CustomEvent('oxypace:suppress-autopip', { detail: { active: true } }));
                    } catch (_) {}

                    try {
                        try {
                            screenStream = await navigator.mediaDevices.getDisplayMedia({
                                video: {
                                    width: { ideal: 1920 },
                                    height: { ideal: 1080 },
                                    frameRate: { ideal: 30, max: 60 }
                                },
                                audio: true,
                                systemAudio: 'include',
                                surfaceSwitching: 'include',
                                selfBrowserSurface: 'exclude'
                            });
                        } catch (primaryErr) {
                            const errName = primaryErr?.name || '';
                            if (
                                errName === 'NotAllowedError' ||
                                errName === 'PermissionDeniedError' ||
                                errName === 'AbortError' ||
                                errName === 'InvalidStateError'
                            ) {
                                console.log("[ScreenShare] User cancelled or dismissed screen share prompt.");
                                return;
                            }
                            // Only retry with minimal constraints if the browser rejected option syntax (TypeError / OverconstrainedError)
                            if (errName === 'TypeError' || errName === 'OverconstrainedError') {
                                console.warn("[ScreenShare] Retrying getDisplayMedia with basic video constraint:", primaryErr);
                                try {
                                    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
                                } catch (fallbackErr) {
                                    if (fallbackErr?.name === 'NotAllowedError' || fallbackErr?.name === 'PermissionDeniedError') {
                                        console.log("[ScreenShare] User cancelled screen share prompt.");
                                        return;
                                    }
                                    console.warn("[ScreenShare] Native getDisplayMedia fallback error:", fallbackErr);
                                }
                            } else {
                                console.warn("[ScreenShare] Native getDisplayMedia error:", primaryErr);
                            }
                        }
                    } finally {
                        window.__oxypaceScreenSharePicking = false;
                        window.__oxypaceSuppressAutoPiPUntil = Date.now() + 3500;
                        try {
                            window.dispatchEvent(new CustomEvent('oxypace:suppress-autopip', { detail: { active: false, graceMs: 3500 } }));
                        } catch (_) {}
                    }
                }

                if (!screenStream) {
                    console.warn("[ScreenShare] Unable to initialize screen stream");
                    return;
                }

                screenStreamRef.current = screenStream;
                const videoTrack = screenStream.getVideoTracks()[0];
                const audioTrack = screenStream.getAudioTracks()[0];

                // Announce screen share state & stream ID BEFORE adding track and renegotiating
                // so remote peers immediately classify the incoming track as tracks.screen
                setLocalState(prev => {
                    const next = { ...prev, isScreenSharing: true };
                    if (activeRoom) {
                        safeEmit('voice:state-update', {
                            roomName: activeRoom.roomName,
                            userId: user?._id?.toString(),
                            isMuted: next.isMuted,
                            isCameraOn: next.isCameraOn,
                            isScreenSharing: true,
                            screenStreamId: screenStream.id
                        });
                    }
                    return next;
                });

                if (videoTrack) {
                    videoTrack.contentHint = 'text';

                    peerConnectionsRef.current.forEach(pc => {
                        const sender = pc.addTrack(videoTrack, screenStream);
                        if (sender) {
                            try {
                                sender.degradationPreference = 'maintain-resolution';
                            } catch (e) {
                                console.warn("[WebRTC] Failed to set degradationPreference:", e);
                            }
                            try {
                                const params = sender.getParameters();
                                if (!params.encodings) {
                                    params.encodings = [{}];
                                }
                                params.encodings.forEach(enc => {
                                    const isSaver = callQualityModeRef.current === 'saver';
                                    enc.maxBitrate = isSaver ? 950000 : 3500000;
                                    enc.maxFramerate = isSaver ? 20 : 30;
                                    enc.priority = 'high';
                                    enc.networkPriority = 'high';
                                });
                                sender.setParameters(params);
                            } catch (e) {
                                console.warn("[WebRTC] Failed to set sender parameters:", e);
                            }
                        }

                        if (audioTrack) {
                            pc.addTrack(audioTrack, screenStream);
                            console.log(`[WebRTC] Added independent screen audio track to peer connection`);
                        }
                    });

                    renegotiateAll();

                    videoTrack.onended = () => {
                        stopScreenShareAndRevert();
                    };
                }
            } catch (err) {
                if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
                    console.log("[ScreenShare] Screen share permission was denied or dismissed.");
                } else {
                    console.warn("Screen sharing failed:", err);
                }
            }
        }
    }, [localState, activeRoom, user, safeEmit, stopScreenShareAndRevert, renegotiateAll]);

    const toggleDeafen = useCallback(() => {
        setLocalState(prev => ({ ...prev, isDeafened: !prev.isDeafened }));
    }, []);

    const toggleFacingMode = useCallback(async () => {
        const newMode = facingMode === 'user' ? 'environment' : 'user';
        setFacingMode(newMode);
        console.log(`[WebRTC] toggleFacingMode called, switching to: ${newMode}`);

        if (localState.isCameraOn && localStreamRef.current) {
            try {
                // 1. Release existing camera sensor lock FIRST (critical for Android Camera2 HAL)
                const oldTracks = localStreamRef.current.getVideoTracks().filter(t => !t.isPlaceholder);
                oldTracks.forEach(t => {
                    try { t.stop(); } catch (e) {}
                    try { localStreamRef.current.removeTrack(t); } catch (e) {}
                });

                // 2. Request new video stream with the new facingMode (network & quality aware)
                let newStream = null;
                try {
                    const isSaver = callQualityModeRef.current === 'saver';
                    const net = getNetworkProfile();
                    const flipConstraints = net.isVerySlow
                        ? { width: { ideal: 320, max: 480 }, height: { ideal: 240, max: 360 }, frameRate: { ideal: 15, max: 15 } }
                        : (isSaver || net.isSlow
                            ? { width: { ideal: 640, max: 854 }, height: { ideal: 480, max: 480 }, frameRate: { ideal: 24, max: 24 } }
                            : { width: { ideal: 1280, max: 1280 }, height: { ideal: 720, max: 720 }, frameRate: { ideal: 30, max: 30 } });
                    newStream = await navigator.mediaDevices.getUserMedia({
                        video: {
                            facingMode: { ideal: newMode },
                            ...flipConstraints
                        }
                    });
                } catch (idealErr) {
                    try {
                        newStream = await navigator.mediaDevices.getUserMedia({
                            video: { facingMode: newMode }
                        });
                    } catch (secErr) {
                        const altDevice = availableDevices?.videoInputs?.find(d => 
                            newMode === 'environment' 
                                ? (d.label?.toLowerCase().includes('back') || d.label?.toLowerCase().includes('arka') || d.label?.toLowerCase().includes('environment') || d.label?.toLowerCase().includes('0'))
                                : (d.label?.toLowerCase().includes('front') || d.label?.toLowerCase().includes('ön') || d.label?.toLowerCase().includes('user') || d.label?.toLowerCase().includes('1'))
                        );
                        if (altDevice && altDevice.deviceId) {
                            newStream = await navigator.mediaDevices.getUserMedia({
                                video: { deviceId: { exact: altDevice.deviceId } }
                            });
                        } else {
                            newStream = await navigator.mediaDevices.getUserMedia({ video: true });
                        }
                    }
                }

                const newVideoTrack = newStream?.getVideoTracks()[0];
                if (!newVideoTrack) return;

                newVideoTrack.enabled = true;
                localStreamRef.current.addTrack(newVideoTrack);

                // 3. Replace track on all active peer connections
                for (const pc of peerConnectionsRef.current.values()) {
                    const senders = pc.getSenders();
                    const videoSender = senders.find(s => s.track && s.track.kind === 'video' && !s.track.label?.includes('screen')) ||
                                        pc.getTransceivers().find(t => t.sender && t.sender.track && t.sender.track.kind === 'video')?.sender ||
                                        pc.getTransceivers().find(t => t.receiver && t.receiver.track && t.receiver.track.kind === 'video')?.sender;
                    if (videoSender) {
                        try {
                            await videoSender.replaceTrack(newVideoTrack);
                        } catch (e) {
                            console.warn("[WebRTC] replaceTrack error in toggleFacingMode:", e);
                        }
                    }
                }

                // 4. Update React participant list so local camera card immediately shows the switched camera
                updateSendersQuality(callQualityModeRef.current);
                updateParticipantList();
            } catch (err) {
                console.error("[WebRTC] Failed to switch camera facingMode:", err);
            }
        }
    }, [facingMode, localState.isCameraOn, availableDevices, updateParticipantList, updateSendersQuality]);

    const setAudioOutput = useCallback(async (deviceIdOrRoute) => {
        if (Capacitor.isNativePlatform()) {
            const targetRoute = (deviceIdOrRoute === 'headset' || deviceIdOrRoute === 'speaker')
                ? deviceIdOrRoute
                : (String(deviceIdOrRoute).toLowerCase().includes('headset') || String(deviceIdOrRoute).toLowerCase().includes('kulaklık') ? 'headset' : 'speaker');
            try {
                await CallManager.setAudioOutputRoute({ route: targetRoute });
                setNativeAudioRoute(prev => ({ ...prev, currentRoute: targetRoute }));
            } catch (err) {
                console.warn("[CallManager] setAudioOutputRoute failed:", err);
            }
        } else {
            setSelectedAudioOutput(deviceIdOrRoute);
            // Apply sinkId immediately to all live audio & watch-party video elements
            try {
                if (typeof document !== 'undefined') {
                    const mediaEls = document.querySelectorAll('audio, video');
                    mediaEls.forEach((el) => {
                        if (typeof el.setSinkId === 'function') {
                            el.setSinkId(deviceIdOrRoute).catch(() => {});
                        }
                    });
                }
            } catch (_) {}
        }
    }, []);

    const setAudioInput = useCallback(async (deviceId) => {
        setSelectedAudioInput(deviceId);
        if (!activeRoom || localState.isMuted || !localStreamRef.current) return;
        try {
            console.log(`[WebRTC] Switching microphone input device to: ${deviceId}`);
            let newStream;
            try {
                newStream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        deviceId: deviceId && deviceId !== 'default' ? { ideal: deviceId } : undefined,
                        echoCancellation: true,
                        noiseSuppression: true,
                        autoGainControl: true,
                        channelCount: callQualityModeRef.current === 'high' ? 2 : 1,
                        sampleRate: 48000
                    }
                });
            } catch (strictErr) {
                console.warn("[WebRTC] Strict microphone constraints failed, retrying with fallback:", strictErr);
                newStream = await navigator.mediaDevices.getUserMedia({
                    audio: true
                });
            }

            const newAudioTrack = newStream.getAudioTracks()[0];
            if (!newAudioTrack) return;

            const oldAudioTracks = localStreamRef.current.getAudioTracks().filter(t => !t.isPlaceholder);
            const placeholders = localStreamRef.current.getAudioTracks().filter(t => t.isPlaceholder);
            placeholders.forEach(p => {
                try { localStreamRef.current.removeTrack(p); } catch (e) {}
            });

            newAudioTrack.enabled = true;
            localStreamRef.current.addTrack(newAudioTrack);

            // Re-attach VAD so voice activity and speaking indicators continue working on new microphone!
            const localUserId = user?._id?.toString();
            if (localUserId) {
                attachVAD(localUserId, newAudioTrack);
            }

            const screenAudioTrack = screenStreamRef.current?.getAudioTracks()[0];
            const isScreenAudioSender = (s) => screenAudioTrack && s?.track === screenAudioTrack;

            // Replace track on all active peer connections FIRST
            for (const pc of peerConnectionsRef.current.values()) {
                const audioTransceiver = pc.getTransceivers().find(t =>
                    t.mid !== null &&
                    (t.receiver?.track?.kind === 'audio' || t.sender?.track?.kind === 'audio') &&
                    !isScreenAudioSender(t.sender)
                ) || pc.getTransceivers().find(t =>
                    (t.receiver?.track?.kind === 'audio' || t.sender?.track?.kind === 'audio') &&
                    !isScreenAudioSender(t.sender)
                );
                const audioSender = audioTransceiver?.sender || pc.getSenders().find(s => s.track && s.track.kind === 'audio' && !isScreenAudioSender(s));
                if (audioSender) {
                    try {
                        await audioSender.replaceTrack(newAudioTrack);
                    } catch (err) {
                        console.warn("[WebRTC] Error replacing audio track on peer connection:", err);
                    }
                }
            }

            // Stop old real tracks AFTER replaceTrack completes
            oldAudioTracks.forEach(t => {
                try { t.stop(); } catch (e) {}
                try { localStreamRef.current.removeTrack(t); } catch (e) {}
            });

            updateParticipantList();
        } catch (err) {
            console.error("Failed to switch audio input device:", err);
        }
    }, [activeRoom, localState.isMuted, updateParticipantList, user, attachVAD]);

    const setVideoInput = useCallback(async (deviceId) => {
        setSelectedVideoInput(deviceId);
        if (!activeRoom || !localState.isCameraOn || !localStreamRef.current) return;
        try {
            console.log(`[WebRTC] Switching camera video input device to: ${deviceId}`);
            const isSaver = callQualityModeRef.current === 'saver';
            const net = getNetworkProfile();
            const newStream = await navigator.mediaDevices.getUserMedia({
                video: {
                    deviceId: deviceId ? { exact: deviceId } : undefined,
                    width: net.isVerySlow ? 320 : (isSaver || net.isSlow ? 640 : 1280),
                    height: net.isVerySlow ? 240 : (isSaver || net.isSlow ? 480 : 720),
                    frameRate: net.isVerySlow ? 15 : (isSaver || net.isSlow ? 24 : 30)
                }
            });
            const newVideoTrack = newStream.getVideoTracks()[0];
            if (!newVideoTrack) return;

            newVideoTrack.enabled = true;
            localStreamRef.current.addTrack(newVideoTrack);

            // Replace track on all active peer connections FIRST
            for (const pc of peerConnectionsRef.current.values()) {
                const senders = pc.getSenders();
                const videoSender = senders.find(s => s.track && s.track.kind === 'video' && !s.track.label?.includes('screen')) ||
                                    pc.getTransceivers().find(t => t.sender && t.sender.track && t.sender.track.kind === 'video')?.sender;
                if (videoSender) {
                    try {
                        await videoSender.replaceTrack(newVideoTrack);
                    } catch (err) {
                        console.warn("[WebRTC] Error replacing video track on peer connection:", err);
                    }
                }
            }

            // ONLY AFTER replaceTrack completes, stop old camera track
            const oldVideoTracks = localStreamRef.current.getVideoTracks().filter(t => !t.isPlaceholder && t.id !== newVideoTrack.id);
            oldVideoTracks.forEach(oldVideoTrack => {
                try { oldVideoTrack.stop(); } catch (e) {}
                try { localStreamRef.current.removeTrack(oldVideoTrack); } catch (e) {}
            });

            updateSendersQuality(callQualityModeRef.current);
            updateParticipantList();
        } catch (err) {
            console.error("Failed to switch video input device:", err);
        }
    }, [activeRoom, localState.isCameraOn, updateParticipantList, updateSendersQuality]);

    // Chat messaging with rapid multi-click debounce
    const lastSentMsgRef = useRef({ text: '', time: 0 });
    const sendChatMessage = useCallback(async (text) => {
        const trimmed = text?.trim();
        if (!trimmed || !activeRoom) return;

        const now = Date.now();
        if (lastSentMsgRef.current.text === trimmed && (now - lastSentMsgRef.current.time) < 800) {
            console.log('[VoiceChat] Ignored duplicate rapid message send:', trimmed);
            return;
        }
        lastSentMsgRef.current = { text: trimmed, time: now };

        const msgId = `${now}-${Math.random().toString(36).substring(2, 9)}`;
        const timestamp = new Date().toISOString();

        safeEmit('voice:chat-message', {
            id: msgId,
            roomName: activeRoom.roomName,
            text: trimmed,
            senderName: user?.profile?.displayName || user?.username || 'Sen',
            senderId: user?._id?.toString(),
            timestamp,
        });
    }, [activeRoom, user, safeEmit]);

    // Handle incoming chat messages and history via socket (Single Source of Truth)
    useEffect(() => {
        if (!socket) return;

        const handleChatMessage = (msgObj) => {
            const isLocal = String(msgObj.senderId) === String(user?._id);
            const msgId = msgObj.id || `${msgObj.senderId}-${msgObj.timestamp || Date.now()}-${msgObj.text}`;
            
            setChatMessages(prev => {
                const isDuplicate = prev.some(m => 
                    m.id === msgId || 
                    (String(m.senderId) === String(msgObj.senderId) && m.text === msgObj.text && Math.abs(new Date(m.timestamp).getTime() - new Date(msgObj.timestamp || Date.now()).getTime()) < 1000)
                );
                if (isDuplicate) {
                    return prev;
                }
                return [...prev, {
                    id: msgId,
                    senderName: msgObj.senderName,
                    senderId: msgObj.senderId,
                    text: msgObj.text,
                    timestamp: msgObj.timestamp || new Date().toISOString(),
                    isLocal
                }];
            });
            if (!isChatOpenRef.current && !isLocal) {
                setUnreadCount(prev => prev + 1);
            }
            if (!isLocal) {
                playInteractionSound('message');
            }
        };

        const handleChatHistory = (history) => {
            if (Array.isArray(history)) {
                setChatMessages(() => {
                    const uniqueMap = new Map();
                    history.forEach(msg => {
                        const id = msg.id || `${msg.senderId}-${msg.timestamp}-${msg.text}`;
                        if (!uniqueMap.has(id)) {
                            uniqueMap.set(id, {
                                id,
                                senderName: msg.senderName,
                                senderId: msg.senderId,
                                text: msg.text,
                                timestamp: msg.timestamp || new Date().toISOString(),
                                isLocal: String(msg.senderId) === String(user?._id)
                            });
                        }
                    });
                    return Array.from(uniqueMap.values());
                });
                if (!isChatOpenRef.current) {
                    const unread = history.filter(msg => String(msg.senderId) !== String(user?._id)).length;
                    setUnreadCount(unread);
                }
            }
        };

        socket.on('voice:chat-message', handleChatMessage);
        socket.on('voice:chat-history', handleChatHistory);
        return () => {
            socket.off('voice:chat-message', handleChatMessage);
            socket.off('voice:chat-history', handleChatHistory);
        };
    }, [socket, user, playInteractionSound]);

    const grantSpeak = useCallback((targetUserId) => {
        if (activeRoom) {
            safeEmit('voice:grant-speak', { roomName: activeRoom.roomName, targetUserId });
        }
    }, [activeRoom, safeEmit]);

    const revokeSpeak = useCallback((targetUserId) => {
        if (activeRoom) {
            safeEmit('voice:revoke-speak', { roomName: activeRoom.roomName, targetUserId });
        }
    }, [activeRoom, safeEmit]);

    const startWatchParty = useCallback(async (url, isLive = undefined, subtitles = [], title = '', extraMeta = {}) => {
        const curRoom = activeRoomRef.current || activeRoom;
        if (curRoom && url) {
            const trimmedUrl = String(url).trim();
            const lowerUrl = trimmedUrl.toLowerCase();
            const cleanUrl = lowerUrl.split('?')[0].split('#')[0];
            const isStaticVideo = /\.(mp4|m4v|webm|mov|mkv|ogg|avi)$/.test(cleanUrl);
            const isYouTube = lowerUrl.includes('youtube.com') || lowerUrl.includes('youtu.be') || lowerUrl.includes('youtube-nocookie.com');
            const autoDetectedLive = !isStaticVideo && !isYouTube && (
                /\.(m3u8|mpd)$/.test(cleanUrl) ||
                lowerUrl.includes('.m3u8') ||
                lowerUrl.includes('.mpd') ||
                lowerUrl.includes('/live/') ||
                lowerUrl.includes('twitch.tv/') ||
                lowerUrl.includes('kick.com/') ||
                lowerUrl.includes('chunklist') ||
                lowerUrl.startsWith('rtmp://')
            );
            const resolvedLiveHint = typeof isLive === 'boolean' ? isLive : autoDetectedLive;
            const cleanMeta = {
                alternatives: Array.isArray(extraMeta?.alternatives) ? extraMeta.alternatives : undefined,
                activeSourceToken: typeof extraMeta?.activeSourceToken === 'string' ? extraMeta.activeSourceToken : undefined,
                startTime: typeof extraMeta?.startTime === 'number' ? extraMeta.startTime : undefined,
                autoPlay: typeof extraMeta?.autoPlay === 'boolean' ? extraMeta.autoPlay : undefined,
            };
            try {
                console.log(`[WatchParty] Requesting stream validation for: ${trimmedUrl} (isLiveHint: ${resolvedLiveHint})`);
                const response = await axios.post('/api/media/validate-stream', { 
                    url: trimmedUrl, 
                    portalId: curRoom?.portalId,
                    isLiveHint: resolvedLiveHint
                });
                const validatedLive = response.data.isLive;
                let streamUrl = response.data.streamUrl || trimmedUrl;
                if (streamUrl && !streamUrl.startsWith('http') && !streamUrl.startsWith('blob:') && !streamUrl.startsWith('/api/proxy') && !streamUrl.startsWith('/api/wp-stream/')) {
                    streamUrl = getImageUrl(streamUrl);
                }
                console.log(`[WatchParty] URL validated by server. Final Stream: ${streamUrl}, isLive: ${validatedLive}`);
                safeEmit('voice:watch-start', { roomName: curRoom.roomName, url: streamUrl, isLive: validatedLive, subtitles, title, ...cleanMeta });
            } catch (err) {
                if (err.response?.status === 403 || err.response?.data?.isForbidden) {
                    const msg = err.response?.data?.message || 'Gizli bir portalda paylaşılan video izlenemez.';
                    alert(msg);
                    return;
                }
                console.warn('[WatchParty] Validation failed, falling back to local detection:', err);
                const detectedLive = !isStaticVideo && resolvedLiveHint === true;
                safeEmit('voice:watch-start', { roomName: curRoom.roomName, url: trimmedUrl, isLive: detectedLive, subtitles, title, ...cleanMeta });
            }
        }
    }, [activeRoom, safeEmit]);

    const stopWatchParty = useCallback(() => {
        const roomName = activeRoom?.roomName || activeRoomRef.current?.roomName || watchParty?.roomName;
        if (roomName) {
            safeEmit('voice:watch-stop', { roomName });
        }
    }, [activeRoom, watchParty, safeEmit]);

    const sendWatchPlay = useCallback((time) => {
        if (activeRoom) {
            const exactTime = Number(Number(time || 0).toFixed(4));
            const now = getServerNow();
            const senderId = user?._id?.toString() || '';
            const cmdId = `${senderId || 'u'}-play-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const packet = { type: 'watch-play', roomName: activeRoom.roomName, time: exactTime, serverTimestamp: now, senderId, cmdId };
            // 1. P2P DataChannel broadcast (~10ms direct peer-to-peer)
            broadcastWatchDataChannel(packet);
            // 2. Socket.IO broadcast (0ms server relay + Redis persistence)
            safeEmit('voice:watch-play', packet);
            // 3. Immediate local imperative & state update
            dispatchWatchImperative('watch-play', packet);
            setWatchParty(prev => prev ? { ...prev, isPlaying: true, currentTime: exactTime, lastUpdated: now, serverTimestamp: now, lastActionBy: senderId } : null);
        }
    }, [activeRoom, safeEmit, getServerNow, user, broadcastWatchDataChannel, dispatchWatchImperative]);

    const sendWatchPause = useCallback((time) => {
        if (activeRoom) {
            const exactTime = Number(Number(time || 0).toFixed(4));
            const now = getServerNow();
            const senderId = user?._id?.toString() || '';
            const cmdId = `${senderId || 'u'}-pause-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const packet = { type: 'watch-pause', roomName: activeRoom.roomName, time: exactTime, serverTimestamp: now, senderId, cmdId };
            // 1. P2P DataChannel broadcast (~10ms direct peer-to-peer)
            broadcastWatchDataChannel(packet);
            // 2. Socket.IO broadcast (0ms server relay + Redis persistence)
            safeEmit('voice:watch-pause', packet);
            // 3. Immediate local imperative & state update
            dispatchWatchImperative('watch-pause', packet);
            setWatchParty(prev => prev ? { ...prev, isPlaying: false, currentTime: exactTime, lastUpdated: now, serverTimestamp: now, lastActionBy: senderId } : null);
        }
    }, [activeRoom, safeEmit, getServerNow, user, broadcastWatchDataChannel, dispatchWatchImperative]);

    const sendWatchSeek = useCallback((time) => {
        if (activeRoom) {
            const exactTime = Number(Number(time || 0).toFixed(4));
            const now = getServerNow();
            const senderId = user?._id?.toString() || '';
            const cmdId = `${senderId || 'u'}-seek-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const packet = { type: 'watch-seek', roomName: activeRoom.roomName, time: exactTime, serverTimestamp: now, senderId, cmdId };
            broadcastWatchDataChannel(packet);
            safeEmit('voice:watch-seek', packet);
            dispatchWatchImperative('watch-seek', packet);
            setWatchParty(prev => prev ? { ...prev, currentTime: exactTime, lastUpdated: now, serverTimestamp: now, lastActionBy: senderId } : null);
        }
    }, [activeRoom, safeEmit, getServerNow, user, broadcastWatchDataChannel, dispatchWatchImperative]);

    const requestWatchSync = useCallback(() => {
        const roomName = activeRoomRef.current?.roomName || activeRoom?.roomName;
        if (roomName) {
            safeEmit('voice:watch-request-sync', { roomName });
        }
    }, [activeRoom, safeEmit]);

    const sendWatchSubtitle = useCallback((subtitle) => {
        const roomName = activeRoom?.roomName || activeRoomRef.current?.roomName || watchParty?.roomName;
        if (!subtitle) return;

        // Subtitle off is strictly individual / local per-user. Never broadcast 'off' to other users!
        if (subtitle.type === 'off') {
            setWatchParty(prev => prev ? { ...prev, activeSubtitle: { type: 'off', label: 'Kapalı' } } : null);
            return;
        }

        if (roomName && subtitle.rawContent) {
            const subPayload = {
                type: subtitle.type || 'custom',
                label: subtitle.label || 'Altyazı',
                rawContent: subtitle.rawContent || '',
                lang: subtitle.lang || 'tr',
                file: subtitle.file || ''
            };
            console.log(`[VoiceContext] Emitting voice:watch-subtitle to ${roomName}:`, subPayload.label);
            safeEmit('voice:watch-subtitle', { 
                roomName, 
                subtitle: subPayload
            });
            setWatchParty(prev => {
                if (!prev) return null;
                const sharedList = Array.isArray(prev.sharedSubtitles) ? [...prev.sharedSubtitles] : [];
                if (subPayload.label) {
                    const existingIdx = sharedList.findIndex(s => s.label === subPayload.label);
                    if (existingIdx >= 0) {
                        sharedList[existingIdx] = subPayload;
                    } else {
                        sharedList.push(subPayload);
                    }
                }
                return {
                    ...prev,
                    activeSubtitle: subPayload,
                    sharedSubtitles: sharedList,
                    lastSubActionBy: user?._id || user?.id,
                    lastSubActionName: user?.username || 'Siz'
                };
            });
        } else {
            console.warn('[VoiceContext] sendWatchSubtitle skipped: missing roomName or rawContent', { roomName, subtitle });
        }
    }, [activeRoom, watchParty, safeEmit, user]);

    const sendWatchStopVote = useCallback(() => {
        const roomName = activeRoom?.roomName || activeRoomRef.current?.roomName || watchParty?.roomName;
        if (roomName) {
            const uId = user?._id?.toString() || user?.id?.toString();
            const uName = user?.profile?.displayName || user?.username || 'Kullanıcı';
            safeEmit('voice:watch-stop-vote', { roomName, userId: uId, username: uName });
        }
    }, [activeRoom, watchParty, safeEmit, user]);

    const sendWatchStopCancel = useCallback(() => {
        const roomName = activeRoom?.roomName || activeRoomRef.current?.roomName || watchParty?.roomName;
        if (roomName) {
            safeEmit('voice:watch-stop-cancel', { roomName });
            setWatchStopVoteStatus(null);
        }
    }, [activeRoom, watchParty, safeEmit]);

    // Trigger update on state change
    useEffect(() => {
        updateParticipantList();
    }, [localState, updateParticipantList]);

    // Sync participants and overlay state to Electron standalone overlay window
    useEffect(() => {
        if (window.desktopAPI) {
            const isConnected = !!activeRoom;
            window.desktopAPI.toggleOverlay(isConnected);

            if (isConnected) {
                const simpleParticipants = participants.map(p => ({
                    identity: p.identity,
                    name: p.name,
                    avatar: p.avatar,
                    isSpeaking: p.isSpeaking,
                    isMuted: p.isMuted,
                    isCameraOn: p.isCameraOn
                }));
                // Send as object with channelName and localState so overlay.html can display it
                window.desktopAPI.updateOverlayParticipants({
                    participants: simpleParticipants,
                    channelName: activeRoom?.channelName || 'Ses Odası',
                    localState: localState
                });
            }
        }
    }, [participants, activeRoom, localState]);

    // Handle overlay IPC control actions (mic/cam/screen/leave toggles)
    useEffect(() => {
        if (window.desktopAPI && window.desktopAPI.onOverlayControlAction) {
            const removeListener = window.desktopAPI.onOverlayControlAction((action) => {
                switch(action) {
                    case 'toggle-mic':
                        toggleMicrophone();
                        break;
                    case 'toggle-camera':
                        toggleCamera();
                        break;
                    case 'toggle-screen':
                        toggleScreenShare();
                        break;
                    case 'leave':
                        disconnectFromChannel();
                        break;
                    default:
                        break;
                }
            });
            return removeListener;
        }
    }, [activeRoom, toggleMicrophone, toggleCamera, toggleScreenShare, disconnectFromChannel]);

    // Sync local call state (mic, camera, screenshare) to Android native PiP & notification bar
    useEffect(() => {
        if (Capacitor.isNativePlatform() && activeRoom) {
            CallManager.updateCallState({
                isMuted: localState.isMuted,
                isCameraOn: localState.isCameraOn,
                isScreenSharing: localState.isScreenSharing
            }).catch(() => {});
        }
    }, [activeRoom, localState.isMuted, localState.isCameraOn, localState.isScreenSharing]);

    // Handle Android Native Notification Bar and PiP RemoteAction Events
    useEffect(() => {
        const handleRemoteLeave = () => {
            console.log("[Native Action] oxypace:leave_call triggered");
            disconnectFromChannel();
        };
        const handleRemoteToggleMic = () => {
            console.log("[Native Action] oxypace:toggle_mic triggered");
            toggleMicrophone();
        };
        const handleRemoteToggleCamera = () => {
            console.log("[Native Action] oxypace:toggle_camera triggered");
            toggleCamera();
        };
        const handleRemoteToggleScreen = () => {
            console.log("[Native Action] oxypace:toggle_screenshare triggered");
            toggleScreenShare();
        };
        const handleRemoteScreenshareStopped = () => {
            console.log("[Native Action] oxypace:screenshare_stopped triggered");
            stopScreenShareAndRevert();
        };

        window.addEventListener('oxypace:leave_call', handleRemoteLeave);
        window.addEventListener('oxypace:toggle_mic', handleRemoteToggleMic);
        window.addEventListener('oxypace:toggle_camera', handleRemoteToggleCamera);
        window.addEventListener('oxypace:toggle_screenshare', handleRemoteToggleScreen);
        window.addEventListener('oxypace:screenshare_stopped', handleRemoteScreenshareStopped);

        return () => {
            window.removeEventListener('oxypace:leave_call', handleRemoteLeave);
            window.removeEventListener('oxypace:toggle_mic', handleRemoteToggleMic);
            window.removeEventListener('oxypace:toggle_camera', handleRemoteToggleCamera);
            window.removeEventListener('oxypace:toggle_screenshare', handleRemoteToggleScreen);
            window.removeEventListener('oxypace:screenshare_stopped', handleRemoteScreenshareStopped);
        };
    }, [disconnectFromChannel, toggleMicrophone, toggleCamera, toggleScreenShare, stopScreenShareAndRevert]);

    const hasWatchParty = Boolean(watchParty && watchParty.url);

    const roomMetaValue = useMemo(() => ({
        activeRoom,
        connectionState,
        roomStartTime,
        hasWatchParty,
    }), [activeRoom, connectionState, roomStartTime, hasWatchParty]);

    const userIdString = user?._id?.toString();
    const consensusRuleValue = activeRoom?.consensusRule || watchStopVoteStatus?.rule || 'all';

    const value = useMemo(() => ({
        room: { localParticipant: { identity: userIdString } },
        activeRoom,
        connectionState,
        participants,
        roomStartTime,
        errorMsg,
        localState,
        chatMessages,
        connectToChannel,
        disconnectFromChannel,
        toggleMicrophone,
        toggleCamera,
        toggleScreenShare,
        sendChatMessage,
        grantSpeak,
        revokeSpeak,
        pinnedParticipant,
        setPinnedParticipant,
        availableDevices,
        facingMode,
        toggleFacingMode,
        setAudioOutput,
        setAudioInput,
        setVideoInput,
        toggleDeafen,
        enumerateDevices,
        selectedAudioInput,
        selectedAudioOutput,
        selectedVideoInput,
        nativeAudioRoute,
        watchParty,
        startWatchParty,
        stopWatchParty,
        watchStopVoteStatus,
        sendWatchStopVote,
        sendWatchStopCancel,
        sendWatchPlay,
        sendWatchPause,
        sendWatchSeek,
        requestWatchSync,
        sendWatchSubtitle,
        getServerNow,
        serverOffsetRef,
        isChatOpen,
        setIsChatOpen,
        unreadCount,
        setUnreadCount,
        userVolume,
        setUserVolume,
        screenVolumes,
        setScreenVolume,
        callQualityMode,
        setCallQualityMode,
        consensusRule: consensusRuleValue,
        socket
    }), [
        userIdString,
        activeRoom,
        connectionState,
        participants,
        roomStartTime,
        errorMsg,
        localState,
        chatMessages,
        connectToChannel,
        disconnectFromChannel,
        toggleMicrophone,
        toggleCamera,
        toggleScreenShare,
        sendChatMessage,
        grantSpeak,
        revokeSpeak,
        pinnedParticipant,
        setPinnedParticipant,
        availableDevices,
        facingMode,
        toggleFacingMode,
        setAudioOutput,
        setAudioInput,
        setVideoInput,
        toggleDeafen,
        enumerateDevices,
        selectedAudioInput,
        selectedAudioOutput,
        selectedVideoInput,
        nativeAudioRoute,
        watchParty,
        startWatchParty,
        stopWatchParty,
        watchStopVoteStatus,
        sendWatchStopVote,
        sendWatchStopCancel,
        sendWatchPlay,
        sendWatchPause,
        sendWatchSeek,
        requestWatchSync,
        sendWatchSubtitle,
        getServerNow,
        isChatOpen,
        setIsChatOpen,
        unreadCount,
        setUnreadCount,
        userVolume,
        setUserVolume,
        screenVolumes,
        setScreenVolume,
        callQualityMode,
        setCallQualityMode,
        consensusRuleValue,
        socket
    ]);

    return (
        <VoiceContext.Provider value={value}>
            <VoiceRoomMetaContext.Provider value={roomMetaValue}>
                {children}
                <GlobalAudioRenderer 
                    participants={participants} 
                    isDeafened={localState.isDeafened} 
                    userVolume={userVolume} 
                    screenVolumes={screenVolumes}
                    audioOutputId={selectedAudioOutput}
                />
            </VoiceRoomMetaContext.Provider>
        </VoiceContext.Provider>
    );
};

// Global Audio Component for cross-navigation persistence with screen audio and output sink support
const GlobalAudioRenderer = ({ participants, isDeafened, userVolume, screenVolumes, audioOutputId }) => {
    return (
        <div style={{ position: 'absolute', width: '1px', height: '1px', opacity: 0, overflow: 'hidden', pointerEvents: 'none' }}>
            {participants.filter(p => !p.isLocal && p.audioTrack?.track).map(p => {
                const isScreenCard = !!(p.isScreenSharing || String(p.identity).endsWith('-screen'));
                const baseId = String(p.identity).replace(/-screen$/, '');
                const screenVol = screenVolumes?.[p.identity] ?? screenVolumes?.[baseId] ?? 1.0;
                const effectiveVol = isScreenCard ? screenVol : userVolume;
                const isScreenMuted = isScreenCard && effectiveVol <= 0;
                return (
                    <AudioTrackPlayer 
                        key={`global-audio-${p.identity}`} 
                        track={p.audioTrack.track} 
                        muted={isDeafened || isScreenMuted} 
                        isRemoteMuted={p.isMuted}
                        isScreenAudio={isScreenCard}
                        volume={effectiveVol} 
                        audioOutputId={audioOutputId}
                    />
                );
            })}
        </div>
    );
};

const AudioTrackPlayer = ({ track, muted, isRemoteMuted, isScreenAudio, volume, audioOutputId }) => {
    const audioEl = useRef(null);

    useEffect(() => {
        const el = audioEl.current;
        if (!el || !track) return;

        try {
            track.enabled = true;
        } catch (_) {}

        const stream = new MediaStream([track]);
        el.srcObject = stream;
        el.muted = Boolean(muted);
        el.volume = Math.max(0, Math.min(1, volume ?? 1.0));

        if (audioOutputId && typeof el.setSinkId === 'function') {
            el.setSinkId(audioOutputId).catch(() => {});
        }

        let unlockCleanup = null;
        const removeUnlockListeners = () => {
            if (unlockCleanup) {
                unlockCleanup();
                unlockCleanup = null;
            }
        };

        const tryPlay = () => {
            if (!el) return;
            const playPromise = el.play();
            if (playPromise !== undefined) {
                playPromise.catch(err => {
                    console.warn('[WebRTC] Audio autoplay blocked or interrupted, unlocking on next gesture:', err);
                    removeUnlockListeners();
                    const unlock = () => {
                        removeUnlockListeners();
                        if (el) {
                            el.play().catch(() => {});
                        }
                    };
                    unlockCleanup = () => {
                        window.removeEventListener('click', unlock);
                        window.removeEventListener('touchstart', unlock);
                        window.removeEventListener('keydown', unlock);
                    };
                    window.addEventListener('click', unlock, { once: true });
                    window.addEventListener('touchstart', unlock, { once: true });
                    window.addEventListener('keydown', unlock, { once: true });
                });
            }
        };

        tryPlay();

        const handleUnmute = () => {
            console.log(`[WebRTC] Audio track unmuted for track ${track.id}, initiating playback`);
            tryPlay();
        };
        track.addEventListener('unmute', handleUnmute);

        return () => {
            track.removeEventListener('unmute', handleUnmute);
            removeUnlockListeners();
            try {
                el.pause();
                el.srcObject = null;
            } catch (_) {}
        };
    }, [track]);

    // Switch audio output device smoothly without tearing down the MediaStream
    useEffect(() => {
        const el = audioEl.current;
        if (!el || !audioOutputId || typeof el.setSinkId !== 'function') return;
        el.setSinkId(audioOutputId).catch(() => {});
    }, [audioOutputId]);

    // When remote user unmutes via replaceTrack(), the RTCRtpReceiver.track reference stays identical,
    // so ensure the <audio> element is actively playing whenever isRemoteMuted transitions to false.
    useEffect(() => {
        const el = audioEl.current;
        if (!el || !track || (isRemoteMuted && !isScreenAudio)) return;
        try {
            track.enabled = true;
        } catch (_) {}
        if (el.paused) {
            el.play().catch(() => {});
        }
    }, [isRemoteMuted, isScreenAudio, track]);

    useEffect(() => {
        const el = audioEl.current;
        if (!el) return;
        el.muted = Boolean(muted);
        el.volume = Math.max(0, Math.min(1, volume ?? 1.0));
    }, [muted, volume]);

    return <audio ref={audioEl} autoPlay playsInline />;
};
