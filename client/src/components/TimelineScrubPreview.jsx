import { useCallback, useEffect, useRef, useState } from 'react';
import { isPerfLiteActive } from '../utils/performanceMode';
import './TimelineScrubPreview.css';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

const defaultFormatTime = (sec) => {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const total = Math.floor(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
};

const TimelineScrubPreview = ({
    currentTime = 0,
    duration = 0,
    bufferedPct = 0,
    previewSrc = '',
    containerRef = null,
    fillRef = null,
    thumbRef = null,
    isLive = false,
    disabled = false,
    formatTime = defaultFormatTime,
    onScrubStart,
    onScrubMove,
    onCommitSeek,
    onScrubEnd,
    className = '',
}) => {
    const trackRef = useRef(null);
    const localFillRef = useRef(null);
    const popoverRef = useRef(null);
    const timeTextRef = useRef(null);
    const canvasRef = useRef(null);
    const probeVideoRef = useRef(null);
    const hlsRef = useRef(null);
    const probeReadyRef = useRef(false);
    const pendingSeekRef = useRef(null);
    const isSeekingRef = useRef(false);
    const loadedSrcRef = useRef('');
    const dragActiveRef = useRef(false);
    const dragMetricsRef = useRef({ left: 0, width: 320, cardHalf: 34 });
    const rafIdRef = useRef(null);
    const latestDragPointRef = useRef({ ratio: 0, time: 0 });
    const lastProbeSeekAtRef = useRef(0);
    const lastNotifiedSecRef = useRef(-1);

    // Live sync with "Performans ve Akıcılık" profile (no second decoder / canvas under perf-lite)
    const [perfLite, setPerfLite] = useState(() => isPerfLiteActive());

    useEffect(() => {
        const handlePerfChange = (ev) => {
            const nextLite = typeof ev?.detail?.isLite === 'boolean' ? ev.detail.isLite : isPerfLiteActive();
            setPerfLite(nextLite);
        };
        window.addEventListener('oxypace:perf_mode_changed', handlePerfChange);
        return () => window.removeEventListener('oxypace:perf_mode_changed', handlePerfChange);
    }, []);

    const [playerBox, setPlayerBox] = useState({ width: 380, height: 220 });
    const [trackWidth, setTrackWidth] = useState(320);
    const [videoAspect, setVideoAspect] = useState(16 / 9);
    const [isDraggingUI, setIsDraggingUI] = useState(false);
    const [popoverVisible, setPopoverVisible] = useState(false);
    const [hasActivatedProbe, setHasActivatedProbe] = useState(false);
    const [frameReady, setFrameReady] = useState(false);
    const [frameBlocked, setFrameBlocked] = useState(false);

    const allowFramePreview = !perfLite && Boolean(previewSrc) && !isLive && !frameBlocked;

    // Bind both external fillRef (used by VideoPlayer RAF loop) and internal ref
    const setFillElement = useCallback((node) => {
        localFillRef.current = node;
        if (fillRef && typeof fillRef === 'object') {
            fillRef.current = node;
        }
    }, [fillRef]);

    // Measure player & track dimensions ONCE on interaction start (never during pointermove!)
    const measureOnce = useCallback(() => {
        let nextTrackW = dragMetricsRef.current.width || 320;
        let nextTrackLeft = dragMetricsRef.current.left || 0;
        const tRect = trackRef.current?.getBoundingClientRect();
        if (tRect && tRect.width > 0) {
            nextTrackW = tRect.width;
            nextTrackLeft = tRect.left;
            setTrackWidth((prev) => (Math.abs(prev - tRect.width) > 1 ? tRect.width : prev));
        }
        let boxW = playerBox.width;
        let boxH = playerBox.height;
        const measureEl = containerRef?.current || trackRef.current?.parentElement;
        if (measureEl) {
            const rect = measureEl.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                boxW = rect.width;
                boxH = rect.height;
                setPlayerBox((prev) =>
                    Math.abs(prev.width - rect.width) > 2 || Math.abs(prev.height - rect.height) > 2
                        ? { width: rect.width, height: rect.height }
                        : prev
                );
            }
        }
        const rawCardW = clamp(boxW * 0.23, 80, 250);
        const halfEst = allowFramePreview ? rawCardW / 2 : 34;
        dragMetricsRef.current = {
            left: nextTrackLeft,
            width: nextTrackW,
            cardHalf: halfEst,
        };
        return dragMetricsRef.current;
    }, [containerRef, playerBox.width, playerBox.height, allowFramePreview]);

    // Reset probe state when media source changes or when perf-lite activates
    useEffect(() => {
        probeReadyRef.current = false;
        pendingSeekRef.current = null;
        isSeekingRef.current = false;
        setFrameReady(false);
        setFrameBlocked(false);

        if (hlsRef.current) {
            try {
                hlsRef.current.destroy();
            } catch (_) {}
            hlsRef.current = null;
        }
        loadedSrcRef.current = '';
        if (probeVideoRef.current) {
            try {
                probeVideoRef.current.removeAttribute('src');
                probeVideoRef.current.load();
            } catch (_) {}
        }
    }, [previewSrc, perfLite]);

    useEffect(() => {
        return () => {
            if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
            if (hlsRef.current) {
                try {
                    hlsRef.current.destroy();
                } catch (_) {}
                hlsRef.current = null;
            }
        };
    }, []);

    // Lazily attach hidden muted probe video ONLY in Full Effects mode (never under perf-lite)
    useEffect(() => {
        if (perfLite || !hasActivatedProbe || !previewSrc || isLive || frameBlocked) return;
        const vid = probeVideoRef.current;
        if (!vid || loadedSrcRef.current === previewSrc) return;

        loadedSrcRef.current = previewSrc;
        probeReadyRef.current = false;
        let cancelled = false;
        const lower = previewSrc.toLowerCase();
        const isHls = lower.includes('.m3u8');

        const handleLoadedMetadata = () => {
            probeReadyRef.current = true;
            if (vid.videoWidth > 0 && vid.videoHeight > 0) {
                setVideoAspect(clamp(vid.videoWidth / vid.videoHeight, 9 / 16, 21 / 9));
            }
            if (pendingSeekRef.current !== null) {
                const target = pendingSeekRef.current;
                pendingSeekRef.current = null;
                triggerSeek(target);
            }
        };

        const handleSeeked = () => {
            isSeekingRef.current = false;
            drawCurrentFrame();
            if (pendingSeekRef.current !== null) {
                const next = pendingSeekRef.current;
                pendingSeekRef.current = null;
                triggerSeek(next);
            }
        };

        const handleError = () => {
            setFrameBlocked(true);
            setFrameReady(false);
        };

        vid.addEventListener('loadedmetadata', handleLoadedMetadata);
        vid.addEventListener('seeked', handleSeeked);
        vid.addEventListener('error', handleError);

        if (isHls) {
            (async () => {
                try {
                    const mod = await import('hls.js');
                    const HlsLib = mod.default || mod;
                    if (cancelled || !HlsLib || !HlsLib.isSupported?.()) {
                        if (!cancelled) setFrameBlocked(true);
                        return;
                    }
                    const hls = new HlsLib({
                        autoStartLoad: true,
                        maxBufferLength: 6,
                        maxMaxBufferLength: 10,
                        startLevel: 0,
                        capLevelToPlayerSize: true,
                        enableWorker: false,
                    });
                    hlsRef.current = hls;
                    hls.loadSource(previewSrc);
                    hls.attachMedia(vid);
                    hls.on(HlsLib.Events.ERROR, (_, data) => {
                        if (data?.fatal) {
                            setFrameBlocked(true);
                        }
                    });
                } catch (_) {
                    if (!cancelled) setFrameBlocked(true);
                }
            })();
        } else {
            vid.src = previewSrc;
            try {
                vid.load();
            } catch (_) {}
        }

        return () => {
            cancelled = true;
            vid.removeEventListener('loadedmetadata', handleLoadedMetadata);
            vid.removeEventListener('seeked', handleSeeked);
            vid.removeEventListener('error', handleError);
            if (hlsRef.current) {
                try {
                    hlsRef.current.destroy();
                } catch (_) {}
                hlsRef.current = null;
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [perfLite, hasActivatedProbe, previewSrc, isLive, frameBlocked]);

    const drawCurrentFrame = () => {
        const vid = probeVideoRef.current;
        const canvas = canvasRef.current;
        if (!vid || !canvas || vid.readyState < 2 || !vid.videoWidth || !vid.videoHeight) return;
        try {
            const targetW = 240;
            const targetH = Math.max(72, Math.round(targetW / (vid.videoWidth / vid.videoHeight)));
            if (canvas.width !== targetW) canvas.width = targetW;
            if (canvas.height !== targetH) canvas.height = targetH;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.drawImage(vid, 0, 0, targetW, targetH);
            setFrameReady(true);
        } catch {
            setFrameBlocked(true);
            setFrameReady(false);
        }
    };

    const triggerSeek = (targetSeconds) => {
        if (perfLite) return;
        const vid = probeVideoRef.current;
        if (!vid || !probeReadyRef.current || frameBlocked) {
            pendingSeekRef.current = targetSeconds;
            return;
        }
        const now = performance.now();
        if (now - lastProbeSeekAtRef.current < 75) {
            pendingSeekRef.current = targetSeconds;
            return;
        }
        if (isSeekingRef.current) {
            pendingSeekRef.current = targetSeconds;
            return;
        }
        const safeDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : duration;
        const clamped = clamp(targetSeconds, 0, Math.max(0.05, safeDur - 0.05));
        if (Math.abs((vid.currentTime || 0) - clamped) < 0.12) {
            drawCurrentFrame();
            return;
        }
        lastProbeSeekAtRef.current = now;
        isSeekingRef.current = true;
        try {
            vid.currentTime = clamped;
        } catch {
            isSeekingRef.current = false;
        }
    };

    // Imperative 120fps DOM update — zero React state updates during drag!
    const paintImperativeFrame = useCallback((ratio, time, updateFill) => {
        const pct = clamp(ratio * 100, 0, 100);
        if (updateFill && localFillRef.current) {
            localFillRef.current.style.width = `${pct}%`;
        }
        const metrics = dragMetricsRef.current;
        const w = metrics.width || trackWidth || 320;
        const half = metrics.cardHalf || 34;
        const minLeft = half + 6;
        const maxLeft = Math.max(minLeft, w - half - 6);
        const centerPx = clamp(ratio * w, minLeft, maxLeft);

        if (popoverRef.current) {
            popoverRef.current.style.left = `${centerPx}px`;
        }
        if (timeTextRef.current) {
            timeTextRef.current.textContent = formatTime(time);
        }
    }, [formatTime, trackWidth]);

    const computeFromCachedRect = (clientX) => {
        const { left, width } = dragMetricsRef.current;
        if (!width || duration <= 0) return { ratio: 0, time: 0 };
        const ratio = clamp((clientX - left) / width, 0, 1);
        return { ratio, time: ratio * duration };
    };

    const scheduleImperativePaint = (clientX, dragging) => {
        const { ratio, time } = computeFromCachedRect(clientX);
        latestDragPointRef.current = { ratio, time };

        if (!rafIdRef.current) {
            rafIdRef.current = requestAnimationFrame(() => {
                rafIdRef.current = null;
                const pt = latestDragPointRef.current;
                paintImperativeFrame(pt.ratio, pt.time, dragging);
                if (allowFramePreview) {
                    triggerSeek(pt.time);
                }
                if (dragging && onScrubMove) {
                    const sec = Math.floor(pt.time);
                    if (sec !== lastNotifiedSecRef.current) {
                        lastNotifiedSecRef.current = sec;
                        onScrubMove(pt.time, pt.ratio);
                    }
                }
            });
        }
        return time;
    };

    const handlePointerDown = (e) => {
        if (disabled || isLive || duration <= 0) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();

        dragActiveRef.current = true;
        lastNotifiedSecRef.current = -1;
        measureOnce();
        if (!perfLite && !hasActivatedProbe && previewSrc) {
            setHasActivatedProbe(true);
        }

        const initial = computeFromCachedRect(e.clientX);
        latestDragPointRef.current = initial;
        setIsDraggingUI(true);
        setPopoverVisible(true);
        onScrubStart?.(initial.time, initial.ratio);

        // Paint immediately on frame 0 (and again right after popover mounts)
        paintImperativeFrame(initial.ratio, initial.time, true);
        requestAnimationFrame(() => {
            const pt = latestDragPointRef.current;
            paintImperativeFrame(pt.ratio, pt.time, true);
        });
        if (allowFramePreview) {
            triggerSeek(initial.time);
        }

        let lastTime = initial.time;

        const handleMove = (ev) => {
            if (!dragActiveRef.current) return;
            lastTime = scheduleImperativePaint(ev.clientX, true);
        };

        const finishDrag = (ev, commit) => {
            if (!dragActiveRef.current) return;
            dragActiveRef.current = false;
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
            window.removeEventListener('pointercancel', handleCancel);

            if (rafIdRef.current) {
                cancelAnimationFrame(rafIdRef.current);
                rafIdRef.current = null;
            }

            const finalPt =
                ev && typeof ev.clientX === 'number'
                    ? computeFromCachedRect(ev.clientX)
                    : latestDragPointRef.current;
            const finalTime = Number.isFinite(finalPt.time) ? finalPt.time : (lastTime || 0);

            if (commit) {
                paintImperativeFrame(finalPt.ratio, finalTime, true);
                onCommitSeek?.(finalTime);
            }
            onScrubEnd?.();
            setIsDraggingUI(false);
            setPopoverVisible(false);
        };

        const handleUp = (ev) => finishDrag(ev, true);
        const handleCancel = (ev) => finishDrag(ev, false);

        window.addEventListener('pointermove', handleMove, { passive: true });
        window.addEventListener('pointerup', handleUp);
        window.addEventListener('pointercancel', handleCancel);
    };

    const handlePointerEnterHover = (e) => {
        if (dragActiveRef.current || e.pointerType !== 'mouse' || isLive || duration <= 0 || disabled) return;
        measureOnce();
        if (!perfLite && !hasActivatedProbe && previewSrc) {
            setHasActivatedProbe(true);
        }
        const pt = computeFromCachedRect(e.clientX);
        latestDragPointRef.current = pt;
        setPopoverVisible(true);
        requestAnimationFrame(() => {
            paintImperativeFrame(latestDragPointRef.current.ratio, latestDragPointRef.current.time, false);
        });
    };

    const handlePointerMoveHover = (e) => {
        if (dragActiveRef.current || e.pointerType !== 'mouse' || isLive || duration <= 0 || disabled) return;
        if (!popoverVisible) {
            measureOnce();
            setPopoverVisible(true);
        }
        scheduleImperativePaint(e.clientX, false);
    };

    const handlePointerLeaveHover = () => {
        if (dragActiveRef.current) return;
        setPopoverVisible(false);
    };

    // Proportional card size (only used when frame preview is enabled in Full Effects mode)
    const rawCardW = playerBox.width * 0.23;
    const unclampedW = clamp(rawCardW, 80, 240);
    const maxCardH = Math.max(46, playerBox.height * 0.34);
    let cardWidth = unclampedW;
    let cardHeight = Math.round(cardWidth / videoAspect);
    if (cardHeight > maxCardH) {
        cardHeight = Math.round(maxCardH);
        cardWidth = Math.round(clamp(cardHeight * videoAspect, 72, 240));
    }

    const timeFontSize = allowFramePreview ? clamp(Math.round(cardWidth * 0.092), 11, 14) : 12;
    const activeRatio = isDraggingUI
        ? latestDragPointRef.current.ratio
        : duration > 0
            ? clamp(currentTime / duration, 0, 1)
            : 0;
    const activePct = activeRatio * 100;

    return (
        <div
            ref={trackRef}
            className={`native-progress-area tsp-progress-area ${isDraggingUI ? 'is-scrubbing' : ''} ${className}`.trim()}
            onPointerDown={handlePointerDown}
            onPointerEnter={handlePointerEnterHover}
            onPointerMove={handlePointerMoveHover}
            onPointerLeave={handlePointerLeaveHover}
            onClick={(e) => e.stopPropagation()}
        >
            {/* Hidden lightweight frame extractor — strictly omitted under perf-lite */}
            {!perfLite && hasActivatedProbe && previewSrc && !isLive && !frameBlocked && (
                <video
                    ref={probeVideoRef}
                    className="tsp-probe-video"
                    muted
                    playsInline
                    preload="metadata"
                    crossOrigin={previewSrc.startsWith('http') && !previewSrc.includes('pub-094a78010abf4ebf9726834268946cb8.r2.dev') ? undefined : 'anonymous'}
                />
            )}

            {/* Floating scrub preview / crisp timestamp pill (imperatively positioned at 120fps) */}
            {popoverVisible && !isLive && duration > 0 && (
                <div
                    ref={popoverRef}
                    className={`tsp-preview-popover ${perfLite ? 'is-lite' : ''}`}
                    style={{ left: `${clamp(latestDragPointRef.current.ratio * trackWidth, 38, Math.max(38, trackWidth - 38))}px` }}
                >
                    {allowFramePreview && (
                        <div
                            className={`tsp-preview-frame ${frameReady ? 'is-ready' : 'is-loading'}`}
                            style={{
                                width: `${cardWidth}px`,
                                height: `${cardHeight}px`,
                            }}
                        >
                            <canvas ref={canvasRef} className="tsp-preview-canvas" />
                        </div>
                    )}
                    <div
                        ref={timeTextRef}
                        className="tsp-preview-time"
                        style={{ fontSize: `${timeFontSize}px` }}
                    >
                        {formatTime(latestDragPointRef.current.time)}
                    </div>
                </div>
            )}

            <div className="native-progress-track tsp-track">
                {bufferedPct > 0 && (
                    <div
                        className="native-buffered-fill"
                        style={{ width: `${clamp(bufferedPct, 0, 100)}%` }}
                    />
                )}
                <div
                    ref={setFillElement}
                    className="native-progress-fill"
                    style={{ width: `${activePct}%` }}
                />
                <div
                    ref={thumbRef}
                    className="native-progress-thumb"
                    style={{ left: `clamp(5px, ${activePct}%, calc(100% - 5px))` }}
                />
            </div>
        </div>
    );
};

export default TimelineScrubPreview;
