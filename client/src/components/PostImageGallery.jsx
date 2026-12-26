import React, { useState, useRef, useEffect, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { ChevronLeft, ChevronRight, ZoomIn, Image, Sparkles, CheckCircle2 } from 'lucide-react';
import { getImageUrl } from '../utils/imageUtils';
import { registerBackHandler } from '../utils/nativeBackHandler';
import './PostImageGallery.css';

export const PostImageGallery = ({ media, feedMedia = null, mediaDimensions = null, isOptimistic = false, priority = false }) => {
    // Normalise original media into an array of string URLs (always used for Lightbox Ultra HD)
    let images = [];
    if (Array.isArray(media)) {
        images = media.filter(Boolean);
    } else if (typeof media === 'string' && media.trim()) {
        images = [media];
    }

    // Normalise lightweight WebP feed variants (when available) for instant feed loading
    let feedImages = [];
    if (Array.isArray(feedMedia)) {
        feedImages = feedMedia;
    } else if (typeof feedMedia === 'string' && feedMedia.trim()) {
        feedImages = [feedMedia];
    }

    const getFeedSrcForIndex = (idx) => feedImages[idx] || images[idx];
    const dimsArray = Array.isArray(mediaDimensions) ? mediaDimensions : [];

    const [currentIndex, setCurrentIndex] = useState(0);
    const [lightboxOpen, setLightboxOpen] = useState(false);
    const [lightboxIndex, setLightboxIndex] = useState(0);
    const [slideMetas, setSlideMetas] = useState(() => {
        const init = {};
        images.forEach((u, idx) => {
            const feedSrc = getFeedSrcForIndex(idx);
            const resolved = getImageUrl(feedSrc, 'feed');
            const cached = resolved ? imageMetaCache.get(resolved) : null;
            if (cached) {
                init[idx] = cached;
            } else if (dimsArray[idx]?.width > 0 && dimsArray[idx]?.height > 0) {
                init[idx] = classifyImageOrientation(dimsArray[idx].width, dimsArray[idx].height);
            }
        });
        return init;
    });
    const scrollContainerRef = useRef(null);

    const isMultiple = images.length > 1;

    const handleSlideMeta = useCallback((idx, meta) => {
        if (!meta) return;
        setSlideMetas((prev) => {
            const cur = prev[idx];
            if (cur && cur.orientation === meta.orientation && cur.cssRatio === meta.cssRatio) {
                return prev;
            }
            return { ...prev, [idx]: meta };
        });
    }, []);

    // Preload next slide in carousel so swiping feels instantaneous
    useEffect(() => {
        if (!isMultiple) return;
        const nextIdx = currentIndex + 1;
        if (nextIdx < images.length) {
            const nextUrl = getImageUrl(feedImages[nextIdx] || images[nextIdx], 'feed');
            if (nextUrl && !imageLoadedSet.has(nextUrl)) {
                const preloadImg = new window.Image();
                preloadImg.decoding = 'async';
                preloadImg.onload = () => {
                    const meta = rememberImageDimensions(nextUrl, preloadImg.naturalWidth, preloadImg.naturalHeight);
                    if (meta) handleSlideMeta(nextIdx, meta);
                };
                preloadImg.src = nextUrl;
            }
        }
    }, [currentIndex, isMultiple, images, feedImages, handleSlideMeta]);

    // Handle scroll snap events to sync currentIndex
    const handleScroll = () => {
        if (!scrollContainerRef.current) return;
        const container = scrollContainerRef.current;
        const scrollLeft = container.scrollLeft;
        const width = container.clientWidth;
        if (width > 0) {
            const index = Math.round(scrollLeft / width);
            if (index >= 0 && index < images.length && index !== currentIndex) {
                setCurrentIndex(index);
            }
        }
    };

    const scrollToIndex = (index) => {
        if (!scrollContainerRef.current) return;
        const clamped = Math.max(0, Math.min(index, images.length - 1));
        const width = scrollContainerRef.current.clientWidth;
        scrollContainerRef.current.scrollTo({
            left: clamped * width,
            behavior: 'smooth',
        });
        setCurrentIndex(clamped);
    };

    const handlePrev = (e) => {
        e.stopPropagation();
        scrollToIndex(currentIndex - 1);
    };

    const handleNext = (e) => {
        e.stopPropagation();
        scrollToIndex(currentIndex + 1);
    };

    const openLightbox = (index, e) => {
        if (e) e.stopPropagation();
        setLightboxIndex(index);
        setLightboxOpen(true);
    };

    const closeLightbox = (e) => {
        if (e) e.stopPropagation();
        setLightboxOpen(false);
    };

    const nextLightbox = useCallback((e) => {
        if (e) e.stopPropagation();
        setLightboxIndex((prev) => (prev + 1) % images.length);
    }, [images.length]);

    const prevLightbox = useCallback((e) => {
        if (e) e.stopPropagation();
        setLightboxIndex((prev) => (prev - 1 + images.length) % images.length);
    }, [images.length]);

    // Keyboard navigation inside lightbox
    useEffect(() => {
        if (!lightboxOpen) return;

        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                setLightboxOpen(false);
            } else if (e.key === 'ArrowRight') {
                setLightboxIndex((prev) => (prev + 1) % images.length);
            } else if (e.key === 'ArrowLeft') {
                setLightboxIndex((prev) => (prev - 1 + images.length) % images.length);
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [lightboxOpen, images.length]);

    if (images.length === 0) return null;

    // ── Single Image View ──────────────────────────────────────────
    if (!isMultiple) {
        return (
            <>
                <SinglePostImage
                    imgUrl={images[0]}
                    feedUrl={feedImages[0] || ''}
                    initialDim={dimsArray[0] || null}
                    onOpenLightbox={openLightbox}
                    priority={priority}
                />

                {lightboxOpen && (
                    <LightboxModal
                        images={images}
                        currentIndex={lightboxIndex}
                        onClose={closeLightbox}
                        onPrev={prevLightbox}
                        onNext={nextLightbox}
                        onSelectIndex={setLightboxIndex}
                    />
                )}
            </>
        );
    }

    // ── Multi Image Carousel View (Max 10) ──────────────────────────
    const activeSlideMeta = slideMetas[currentIndex] || slideMetas[0] || { orientation: 'landscape', cssRatio: '16 / 10' };
    const carouselStyle = activeSlideMeta.cssRatio ? { aspectRatio: activeSlideMeta.cssRatio } : undefined;

    return (
        <div
            className={`post-gallery-carousel-wrapper media-orient-${activeSlideMeta.orientation}`}
            style={carouselStyle}
            onClick={(e) => e.stopPropagation()}
        >
            <div
                ref={scrollContainerRef}
                className="post-gallery-scroll-container"
                onScroll={handleScroll}
            >
                {images.map((imgUrl, index) => (
                    <CarouselSlide
                        key={index}
                        imgUrl={imgUrl}
                        feedUrl={feedImages[index] || ''}
                        index={index}
                        isActive={index === currentIndex}
                        priority={priority && index === 0}
                        onSlideMeta={handleSlideMeta}
                        onOpenLightbox={openLightbox}
                    />
                ))}
            </div>

            {/* Left/Right Arrow Buttons (Desktop & Touch accessible) */}
            {currentIndex > 0 && (
                <button
                    type="button"
                    className="gallery-nav-btn prev-btn"
                    onClick={handlePrev}
                    aria-label="Önceki Görsel"
                >
                    <ChevronLeft size={22} />
                </button>
            )}
            {currentIndex < images.length - 1 && (
                <button
                    type="button"
                    className="gallery-nav-btn next-btn"
                    onClick={handleNext}
                    aria-label="Sonraki Görsel"
                >
                    <ChevronRight size={22} />
                </button>
            )}

            {/* Badge Counter (e.g. 1/4) */}
            <div className="gallery-counter-badge">
                {currentIndex + 1} / {images.length}
            </div>

            {/* Bottom Pagination Dots */}
            <div className="gallery-dots-indicator">
                {images.map((_, dotIdx) => (
                    <button
                        key={dotIdx}
                        type="button"
                        className={`gallery-dot ${dotIdx === currentIndex ? 'active' : ''}`}
                        onClick={(e) => {
                            e.stopPropagation();
                            scrollToIndex(dotIdx);
                        }}
                        aria-label={`Görsele git ${dotIdx + 1}`}
                    />
                ))}
            </div>

            {/* Lightbox Modal when clicked */}
            {lightboxOpen && (
                <LightboxModal
                    images={images}
                    currentIndex={lightboxIndex}
                    onClose={closeLightbox}
                    onPrev={prevLightbox}
                    onNext={nextLightbox}
                    onSelectIndex={setLightboxIndex}
                />
            )}
        </div>
    );
};

// In-memory cache of resolved image dimensions & loaded state to eliminate layout jumps on scroll/re-mount
const imageMetaCache = new Map();
const imageLoadedSet = new Set();

const classifyImageOrientation = (naturalWidth, naturalHeight) => {
    const ratio = naturalWidth / naturalHeight;
    if (!Number.isFinite(ratio) || ratio <= 0) {
        return { ratio: 16 / 9, orientation: 'landscape', cssRatio: '16 / 9' };
    }
    if (ratio < 0.85) {
        // Portrait / vertical image: constrained inside visible vertical-limit frame, centered cleanly
        return { ratio, orientation: 'portrait', cssRatio: null };
    }
    if (ratio <= 1.08) {
        // Square or near-square: keep natural proportions
        return { ratio, orientation: 'square', cssRatio: `${naturalWidth} / ${naturalHeight}` };
    }
    // Landscape: unconstrained natural ratio unless ultra-thin (> 2.65)
    const clampedLandscape = Math.min(ratio, 2.65);
    return {
        ratio,
        orientation: ratio > 2.65 ? 'ultrawide' : 'landscape',
        cssRatio: `${clampedLandscape}`,
    };
};

const rememberImageDimensions = (url, naturalWidth, naturalHeight) => {
    if (!url || !naturalWidth || !naturalHeight) return null;
    const meta = classifyImageOrientation(naturalWidth, naturalHeight);
    if (imageMetaCache.size > 500) {
        const oldestKey = imageMetaCache.keys().next().value;
        imageMetaCache.delete(oldestKey);
        imageLoadedSet.delete(oldestKey);
    }
    imageMetaCache.set(url, meta);
    imageLoadedSet.add(url);
    return meta;
};

/**
 * Single image display with natural proportional framing:
 * - Landscape & square images display in their natural aspect ratio
 * - Vertical/portrait images sit cleanly centered inside a stricter desktop/mobile max-height frame
 */
const SinglePostImage = ({ imgUrl, feedUrl = '', initialDim = null, onOpenLightbox, priority = false }) => {
    const preferredRaw = feedUrl || imgUrl;
    const resolvedUrl = getImageUrl(preferredRaw, 'feed');
    const cachedMeta = imageMetaCache.get(resolvedUrl);
    const [isLoaded, setIsLoaded] = useState(() => imageLoadedSet.has(resolvedUrl));
    const [imgMeta, setImgMeta] = useState(() => {
        if (cachedMeta) return cachedMeta;
        if (initialDim?.width > 0 && initialDim?.height > 0) {
            return classifyImageOrientation(initialDim.width, initialDim.height);
        }
        return { orientation: 'landscape', cssRatio: '16 / 9' };
    });
    const imgRef = useRef(null);

    useEffect(() => {
        const nextCached = imageMetaCache.get(resolvedUrl);
        if (nextCached) {
            setImgMeta(nextCached);
        } else if (initialDim?.width > 0 && initialDim?.height > 0) {
            setImgMeta(classifyImageOrientation(initialDim.width, initialDim.height));
        }
        if (imageLoadedSet.has(resolvedUrl)) {
            setIsLoaded(true);
            return;
        }
        if (imgRef.current?.complete && imgRef.current?.naturalWidth > 0) {
            setIsLoaded(true);
            const meta = rememberImageDimensions(
                resolvedUrl,
                imgRef.current.naturalWidth,
                imgRef.current.naturalHeight
            );
            if (meta) setImgMeta(meta);
        }
    }, [resolvedUrl, initialDim?.width, initialDim?.height]);

    const handleLoad = (e) => {
        setIsLoaded(true);
        const { naturalWidth, naturalHeight } = e.target;
        const meta = rememberImageDimensions(resolvedUrl, naturalWidth, naturalHeight);
        if (meta) setImgMeta(meta);
    };

    const handleError = (e) => {
        const fallback = getImageUrl(imgUrl, 'original');
        if (fallback && e.currentTarget.src !== fallback && !e.currentTarget.dataset.fallbackTried) {
            e.currentTarget.dataset.fallbackTried = '1';
            e.currentTarget.src = fallback;
            return;
        }
        setIsLoaded(true);
    };

    const wrapperStyle = imgMeta.cssRatio ? { aspectRatio: imgMeta.cssRatio } : undefined;

    return (
        <div
            className={`gallery-single-image-wrapper media-orient-${imgMeta.orientation} ${isLoaded ? 'is-loaded' : 'is-loading'}`}
            style={wrapperStyle}
            onClick={(e) => isLoaded && onOpenLightbox(0, e)}
            title={isLoaded ? 'Görseli büyüt' : undefined}
        >
            <img
                ref={imgRef}
                src={resolvedUrl}
                alt="Gönderi görseli"
                loading={priority ? 'eager' : 'lazy'}
                fetchPriority={priority ? 'high' : 'auto'}
                decoding="async"
                onLoad={handleLoad}
                onError={handleError}
                className={`gallery-image single-img ${isLoaded ? 'loaded' : 'is-loading-fade'}`}
            />
            {isLoaded && (
                <div className="gallery-zoom-hint">
                    <ZoomIn size={16} />
                </div>
            )}
        </div>
    );
};

/**
 * Multi image carousel slide with dynamic dimension reporting & instant cached rendering
 */
const CarouselSlide = ({ imgUrl, feedUrl = '', index, isActive = false, priority = false, onSlideMeta, onOpenLightbox }) => {
    const preferredRaw = feedUrl || imgUrl;
    const resolvedUrl = getImageUrl(preferredRaw, 'feed');
    const [isLoaded, setIsLoaded] = useState(() => imageLoadedSet.has(resolvedUrl));
    const imgRef = useRef(null);

    useEffect(() => {
        const cached = imageMetaCache.get(resolvedUrl);
        if (cached && onSlideMeta) {
            onSlideMeta(index, cached);
        }
        if (imageLoadedSet.has(resolvedUrl)) {
            setIsLoaded(true);
            return;
        }
        if (imgRef.current?.complete && imgRef.current?.naturalWidth > 0) {
            const meta = rememberImageDimensions(
                resolvedUrl,
                imgRef.current.naturalWidth,
                imgRef.current.naturalHeight
            );
            if (meta && onSlideMeta) onSlideMeta(index, meta);
            setIsLoaded(true);
        }
    }, [resolvedUrl, index, onSlideMeta]);

    return (
        <div
            className={`post-gallery-slide ${isLoaded ? 'is-loaded' : 'is-loading'}`}
            onClick={(e) => isLoaded && onOpenLightbox(index, e)}
            title={isLoaded ? 'Görseli büyütmek için tıkla' : undefined}
        >
            <img
                ref={imgRef}
                src={resolvedUrl}
                alt={`Görsel ${index + 1}`}
                loading={priority || isActive ? 'eager' : 'lazy'}
                fetchPriority={priority ? 'high' : 'auto'}
                decoding="async"
                onLoad={(e) => {
                    const meta = rememberImageDimensions(
                        resolvedUrl,
                        e.target.naturalWidth,
                        e.target.naturalHeight
                    );
                    if (meta && onSlideMeta) onSlideMeta(index, meta);
                    setIsLoaded(true);
                }}
                onError={(e) => {
                    const fallback = getImageUrl(imgUrl, 'original');
                    if (fallback && e.currentTarget.src !== fallback && !e.currentTarget.dataset.fallbackTried) {
                        e.currentTarget.dataset.fallbackTried = '1';
                        e.currentTarget.src = fallback;
                        return;
                    }
                    setIsLoaded(true);
                }}
                className={`gallery-image slide-img ${isLoaded ? 'loaded' : 'is-loading-blur'}`}
            />
        </div>
    );
};

/**
 * Fullscreen Lightbox Modal Portal with Wheel & Pinch Zoom (No extra buttons)
 */
const LightboxModal = ({
    images,
    currentIndex,
    onClose,
    onPrev,
    onNext,
    onSelectIndex,
}) => {
    const isMultiple = images.length > 1;

    const [scale, setScale] = useState(1);
    const [position, setPosition] = useState({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const [isHighResLoaded, setIsHighResLoaded] = useState(false);
    const [highResLoading, setHighResLoading] = useState(true);

    const imgRef = useRef(null);
    const containerRef = useRef(null);
    const dragStartRef = useRef({ x: 0, y: 0 });
    const startPosRef = useRef({ x: 0, y: 0 });
    const isPinchingRef = useRef(false);
    const initialPinchDistRef = useRef(0);
    const initialPinchScaleRef = useRef(1);
    const pinchEndAtRef = useRef(0);
    const lastTapRef = useRef(0);
    const lastTouchAtRef = useRef(0);
    const swipeStartRef = useRef(null);
    const hasDraggedRef = useRef(false);
    const onCloseRef = useRef(onClose);
    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    // Intercept Android hardware back button / gesture with top priority (100)
    // so pressing Back closes ONLY this fullscreen image viewer instead of leaving the post/channel.
    useEffect(() => {
        return registerBackHandler(() => {
            onCloseRef.current?.();
            return true;
        }, 100);
    }, []);

    // Derive stable string URL so parent re-renders (creating a new `images` array reference)
    // NEVER reset the user's active zoom or pan!
    const currentImageRaw = images[currentIndex];
    const currentSrc = getImageUrl(currentImageRaw);
    const prevSrcRef = useRef(currentSrc);

    // Reset zoom & prefetch high-res ONLY when the actual active image index or URL changes
    useEffect(() => {
        const imageChanged = prevSrcRef.current !== currentSrc;
        prevSrcRef.current = currentSrc;
        if (imageChanged) {
            setScale(1);
            setPosition({ x: 0, y: 0 });
            setIsDragging(false);
            hasDraggedRef.current = false;
        }

        let isMounted = true;
        setIsHighResLoaded(false);
        setHighResLoading(true);

        if (!currentSrc) {
            setHighResLoading(false);
            return;
        }

        const preloader = new window.Image();
        preloader.decoding = 'async';
        preloader.src = currentSrc;

        if (preloader.complete && preloader.naturalWidth > 0) {
            setIsHighResLoaded(true);
            setHighResLoading(false);
        } else {
            preloader.onload = () => {
                if (isMounted) {
                    setIsHighResLoaded(true);
                    setHighResLoading(false);
                }
            };
            preloader.onerror = () => {
                if (isMounted) {
                    setHighResLoading(false);
                }
            };
        }

        // Prefetch adjacent images for instant next/prev sliding (0ms delay)
        if (images.length > 1) {
            const nextIdx = (currentIndex + 1) % images.length;
            const prevIdx = (currentIndex - 1 + images.length) % images.length;
            const nextImg = new window.Image();
            nextImg.src = getImageUrl(images[nextIdx]);
            if (nextIdx !== prevIdx) {
                const prevImg = new window.Image();
                prevImg.src = getImageUrl(images[prevIdx]);
            }
        }

        return () => {
            isMounted = false;
        };
    }, [currentIndex, currentSrc]);

    // Handle mouse wheel zoom centered on cursor
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const handleWheel = (e) => {
            e.preventDefault();
            e.stopPropagation();

            const zoomFactor = e.deltaY < 0 ? 1.25 : 0.8;

            setScale((prevScale) => {
                const targetScale = Math.min(Math.max(prevScale * zoomFactor, 1), 6);
                if (targetScale <= 1.01) {
                    setPosition({ x: 0, y: 0 });
                    return 1;
                }

                // Smooth zoom toward cursor position
                const rect = container.getBoundingClientRect();
                const mouseX = e.clientX - (rect.left + rect.width / 2);
                const mouseY = e.clientY - (rect.top + rect.height / 2);

                setPosition((prevPos) => {
                    const ratio = targetScale / prevScale;
                    return {
                        x: mouseX - (mouseX - prevPos.x) * ratio,
                        y: mouseY - (mouseY - prevPos.y) * ratio,
                    };
                });

                return targetScale;
            });
        };

        container.addEventListener('wheel', handleWheel, { passive: false });
        return () => {
            container.removeEventListener('wheel', handleWheel);
        };
    }, []);

    // Mouse drag / pan handlers
    const handleMouseDown = (e) => {
        if (e.button !== 0) return;
        hasDraggedRef.current = false;
        if (scale <= 1) return;
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(true);
        dragStartRef.current = { x: e.clientX, y: e.clientY };
        startPosRef.current = { ...position };
    };

    const handleMouseMove = (e) => {
        if (!isDragging || scale <= 1) return;
        e.preventDefault();
        const deltaX = e.clientX - dragStartRef.current.x;
        const deltaY = e.clientY - dragStartRef.current.y;
        if (Math.hypot(deltaX, deltaY) > 5) {
            hasDraggedRef.current = true;
        }
        setPosition({
            x: startPosRef.current.x + deltaX,
            y: startPosRef.current.y + deltaY,
        });
    };

    const handleMouseUp = () => {
        setIsDragging(false);
        if (hasDraggedRef.current) {
            setTimeout(() => {
                hasDraggedRef.current = false;
            }, 100);
        }
    };

    // Double click / Double tap to toggle zoom
    const handleDoubleClick = (e, fromTouch = false) => {
        if (!fromTouch && Date.now() - lastTouchAtRef.current < 500) {
            return; // Ignore synthetic mouse dblclick fired right after a touch double-tap
        }
        e?.stopPropagation?.();
        if (scale > 1) {
            setScale(1);
            setPosition({ x: 0, y: 0 });
        } else {
            const rect = containerRef.current?.getBoundingClientRect();
            if (rect) {
                const clientX = e?.clientX ?? (rect.left + rect.width / 2);
                const clientY = e?.clientY ?? (rect.top + rect.height / 2);
                const mouseX = clientX - (rect.left + rect.width / 2);
                const mouseY = clientY - (rect.top + rect.height / 2);
                setScale(2.5);
                setPosition({
                    x: -mouseX * 1.5,
                    y: -mouseY * 1.5,
                });
            } else {
                setScale(2.5);
                setPosition({ x: 0, y: 0 });
            }
        }
    };

    // Mobile Touch Handlers: Pinch-to-zoom, Pan, and 1x Swipe Navigation
    const handleTouchStart = (e) => {
        lastTouchAtRef.current = Date.now();
        if (e.touches.length === 2) {
            // Two fingers: Pinch to zoom
            isPinchingRef.current = true;
            hasDraggedRef.current = true;
            swipeStartRef.current = null;
            setIsDragging(false);
            const dist = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
            );
            initialPinchDistRef.current = dist;
            initialPinchScaleRef.current = scale;
        } else if (e.touches.length === 1) {
            hasDraggedRef.current = false;
            // Ignore double-tap detection right after lifting one finger from a pinch
            const now = Date.now();
            if (now - pinchEndAtRef.current > 380 && now - lastTapRef.current < 280) {
                handleDoubleClick(e.touches[0], true);
                lastTapRef.current = 0;
                swipeStartRef.current = null;
                return;
            }
            lastTapRef.current = now;

            if (scale > 1) {
                setIsDragging(true);
                dragStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                startPosRef.current = { ...position };
                swipeStartRef.current = null;
            } else if (isMultiple) {
                swipeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            }
        }
    };

    const handleTouchMove = (e) => {
        if (isPinchingRef.current && e.touches.length === 2) {
            hasDraggedRef.current = true;
            e.preventDefault();
            const dist = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
            );
            if (initialPinchDistRef.current > 0) {
                const factor = dist / initialPinchDistRef.current;
                const newScale = Math.min(Math.max(initialPinchScaleRef.current * factor, 1), 6);
                setScale(newScale);
                if (newScale <= 1.05) {
                    setPosition({ x: 0, y: 0 });
                }
            }
        } else if (isDragging && e.touches.length === 1 && scale > 1) {
            const deltaX = e.touches[0].clientX - dragStartRef.current.x;
            const deltaY = e.touches[0].clientY - dragStartRef.current.y;
            if (Math.hypot(deltaX, deltaY) > 5) {
                hasDraggedRef.current = true;
            }
            e.preventDefault();
            setPosition({
                x: startPosRef.current.x + deltaX,
                y: startPosRef.current.y + deltaY,
            });
        }
    };

    const handleTouchEnd = (e) => {
        lastTouchAtRef.current = Date.now();
        if (isPinchingRef.current && e.touches.length < 2) {
            isPinchingRef.current = false;
            pinchEndAtRef.current = Date.now();
            lastTapRef.current = 0;
        }
        if (e.touches.length === 0) {
            // Horizontal swipe navigation between gallery photos on mobile when not zoomed
            if (swipeStartRef.current && isMultiple && scale <= 1.05 && e.changedTouches?.[0]) {
                const dx = e.changedTouches[0].clientX - swipeStartRef.current.x;
                const dy = e.changedTouches[0].clientY - swipeStartRef.current.y;
                if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                    hasDraggedRef.current = true;
                    if (dx < 0) onNext?.(e);
                    else onPrev?.(e);
                }
            }
            swipeStartRef.current = null;
            setIsDragging(false);
            if (hasDraggedRef.current) {
                setTimeout(() => {
                    hasDraggedRef.current = false;
                }, 150);
            }
            if (scale <= 1.05) {
                setScale(1);
                setPosition({ x: 0, y: 0 });
            }
        }
    };

    // Close lightbox modal when tapping/clicking on empty space outside the image
    const handleBackdropClick = (e) => {
        // If a drag/pinch just finished, ignore the synthetic click
        if (hasDraggedRef.current) {
            hasDraggedRef.current = false;
            return;
        }

        // If clicked on the image itself, do not close
        if (imgRef.current && (e.target === imgRef.current || imgRef.current.contains(e.target))) {
            return;
        }

        // If clicked on navigation or footer controls, do not close
        if (e.target.closest && (e.target.closest('.oxypace-lightbox-nav-btn') || e.target.closest('.oxypace-lightbox-footer'))) {
            return;
        }

        e.stopPropagation();
        onClose(e);
    };

    return ReactDOM.createPortal(
        <div
            className="oxypace-lightbox-backdrop"
            onClick={handleBackdropClick}
        >
            {/* Top HD Status Pill Indicator */}
            {highResLoading ? (
                <div className="oxypace-lightbox-hd-badge loading">
                    <Sparkles size={13} className="oxypace-hd-spin" />
                    <span>Ultra HD • Yükleniyor...</span>
                </div>
            ) : isHighResLoaded ? (
                <div className="oxypace-lightbox-hd-badge ready">
                    <CheckCircle2 size={13} />
                    <span>Ultra HD • Orijinal Netlik</span>
                </div>
            ) : null}

            <div className="oxypace-lightbox-content" onClick={handleBackdropClick}>
                {/* Main Enlarge Image Display with Wheel & Touch Zoom */}
                <div
                    ref={containerRef}
                    className={`oxypace-lightbox-main ${scale > 1 ? 'is-zoomed' : ''}`}
                    onClick={handleBackdropClick}
                    onMouseDown={handleMouseDown}
                    onMouseMove={handleMouseMove}
                    onMouseUp={handleMouseUp}
                    onMouseLeave={handleMouseUp}
                    onDoubleClick={handleDoubleClick}
                    onTouchStart={handleTouchStart}
                    onTouchMove={handleTouchMove}
                    onTouchEnd={handleTouchEnd}
                    onTouchCancel={handleTouchEnd}
                    style={{
                        touchAction: 'none',
                    }}
                >
                    <img
                        ref={imgRef}
                        src={getImageUrl(images[currentIndex])}
                        alt={`Büyütülmüş Görsel ${currentIndex + 1}`}
                        className={`oxypace-lightbox-img ${isHighResLoaded ? 'hd-ready' : 'hd-loading'}`}
                        draggable={false}
                        onClick={(e) => {
                            // Tapping or clicking on the image itself must never close the modal
                            e.stopPropagation();
                        }}
                        style={{
                            transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
                            transition: isDragging || isPinchingRef.current ? 'none' : 'transform 0.15s cubic-bezier(0.16, 1, 0.3, 1), filter 0.25s ease',
                            transformOrigin: 'center center',
                            willChange: 'transform',
                            cursor: scale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in',
                            imageRendering: isHighResLoaded ? 'high-quality' : 'auto',
                        }}
                    />
                </div>

                {/* Nav Arrows */}
                {isMultiple && (
                    <>
                        <button
                            type="button"
                            className="oxypace-lightbox-nav-btn prev"
                            onClick={(e) => {
                                e.stopPropagation();
                                setScale(1);
                                setPosition({ x: 0, y: 0 });
                                onPrev(e);
                            }}
                            title="Önceki (Sol Ok)"
                        >
                            <ChevronLeft size={32} />
                        </button>
                        <button
                            type="button"
                            className="oxypace-lightbox-nav-btn next"
                            onClick={(e) => {
                                e.stopPropagation();
                                setScale(1);
                                setPosition({ x: 0, y: 0 });
                                onNext(e);
                            }}
                            title="Sonraki (Sağ Ok)"
                        >
                            <ChevronRight size={32} />
                        </button>

                        {/* Top/Bottom Counter and Thumbs */}
                        <div className="oxypace-lightbox-footer" onClick={(e) => e.stopPropagation()}>
                            <span className="oxypace-lightbox-counter">
                                {currentIndex + 1} / {images.length}
                            </span>
                            <div className="oxypace-lightbox-thumbs">
                                {images.map((img, idx) => (
                                    <button
                                        key={idx}
                                        type="button"
                                        className={`oxypace-lightbox-thumb-btn ${idx === currentIndex ? 'active' : ''}`}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setScale(1);
                                            setPosition({ x: 0, y: 0 });
                                            onSelectIndex(idx);
                                        }}
                                    >
                                        <img src={getImageUrl(img)} alt="" />
                                    </button>
                                ))}
                            </div>
                        </div>
                    </>
                )}
            </div>
        </div>,
        document.body
    );
};

export default PostImageGallery;
