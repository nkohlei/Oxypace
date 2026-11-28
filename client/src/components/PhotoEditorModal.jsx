import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
    X,
    Check,
    Undo2,
    Redo2,
    RotateCcw,
    RotateCw,
    FlipHorizontal2,
    FlipVertical2,
    Crop,
    PenTool,
    Highlighter,
    MoveUpRight,
    Square,
    Circle,
    EyeOff,
    Type,
    SlidersHorizontal,
    Sun,
    Contrast,
    Droplets,
    Trash2,
    Plus,
    RefreshCw,
    Pipette,
    Palette,
} from 'lucide-react';
import './PhotoEditorModal.css';

const FILTER_PRESETS = [
    { id: 'original', label: 'Orijinal', css: '' },
    { id: 'bw', label: 'S/B', css: 'grayscale(100%) contrast(108%)' },
    { id: 'contrast', label: 'Net', css: 'contrast(122%) saturate(108%)' },
    { id: 'matte', label: 'Mat', css: 'contrast(90%) brightness(106%) saturate(85%)' },
    { id: 'warm', label: 'Sıcak', css: 'sepia(22%) saturate(118%) brightness(102%)' },
    { id: 'cool', label: 'Soğuk', css: 'hue-rotate(-10deg) saturate(110%) contrast(104%)' },
    { id: 'vivid', label: 'Canlı', css: 'saturate(138%) contrast(108%)' },
];

const ASPECT_PRESETS = [
    { id: 'free', label: 'Serbest', ratio: null },
    { id: '1:1', label: '1:1', ratio: 1 },
    { id: '4:5', label: '4:5', ratio: 4 / 5 },
    { id: '4:3', label: '4:3', ratio: 4 / 3 },
    { id: '16:9', label: '16:9', ratio: 16 / 9 },
];

const DRAW_COLORS = [
    '#ffffff',
    '#09090b',
    '#ef4444',
    '#f59e0b',
    '#22c55e',
    '#06b6d4',
    '#ec4899',
];

const STROKE_SIZES = [
    { id: 'sm', value: 0.005, dot: 6 },
    { id: 'md', value: 0.011, dot: 10 },
    { id: 'lg', value: 0.02, dot: 14 },
];

const INITIAL_STATE = {
    rotation: 0,
    fineAngle: 0,
    flipH: false,
    flipV: false,
    crop: { x: 0, y: 0, w: 1, h: 1 },
    preset: 'original',
    adjust: { brightness: 100, contrast: 100, saturate: 100 },
    annotations: [],
};

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

const isVeryDarkColor = (hex = '#ffffff') => {
    const clean = String(hex).replace('#', '');
    if (clean.length !== 6) return false;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    return luma < 52;
};

const rgbToHex = (r, g, b) =>
    `#${[r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')}`;

const buildCssFilter = (presetId, adjust) => {
    const parts = [];
    if (adjust.brightness !== 100) parts.push(`brightness(${adjust.brightness}%)`);
    if (adjust.contrast !== 100) parts.push(`contrast(${adjust.contrast}%)`);
    if (adjust.saturate !== 100) parts.push(`saturate(${adjust.saturate}%)`);
    const presetObj = FILTER_PRESETS.find((p) => p.id === presetId);
    if (presetObj?.css) parts.push(presetObj.css);
    return parts.length > 0 ? parts.join(' ') : 'none';
};

const getOrientedDims = (img, rotation, maxEdge = 2048) => {
    const rawW = img.naturalWidth || img.width || 1;
    const rawH = img.naturalHeight || img.height || 1;
    const swap = rotation % 180 !== 0;
    const baseW = swap ? rawH : rawW;
    const baseH = swap ? rawW : rawH;
    const scale = Math.min(1, maxEdge / Math.max(baseW, baseH));
    return {
        width: Math.max(1, Math.round(baseW * scale)),
        height: Math.max(1, Math.round(baseH * scale)),
    };
};

// Renders the oriented raw image WITHOUT filter so annotations can be composited BEFORE effects/crop
const renderOrientedRawCanvas = (img, state, maxEdge) => {
    const { width, height } = getOrientedDims(img, state.rotation, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;

    ctx.save();
    ctx.translate(width / 2, height / 2);

    const totalRad = ((state.rotation + state.fineAngle) * Math.PI) / 180;
    let fineScale = 1;
    if (Math.abs(state.fineAngle) > 0.1) {
        const rad = (Math.abs(state.fineAngle) * Math.PI) / 180;
        fineScale = Math.cos(rad) + Math.sin(rad) * Math.max(width / height, height / width);
    }

    ctx.scale(
        (state.flipH ? -1 : 1) * fineScale,
        (state.flipV ? -1 : 1) * fineScale
    );
    ctx.rotate(totalRad);

    const swap = state.rotation % 180 !== 0;
    const drawW = swap ? height : width;
    const drawH = swap ? width : height;
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
    return canvas;
};

const drawArrowHead = (ctx, x1, y1, x2, y2, headLen) => {
    const angle = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(
        x2 - headLen * Math.cos(angle - Math.PI / 6),
        y2 - headLen * Math.sin(angle - Math.PI / 6)
    );
    ctx.moveTo(x2, y2);
    ctx.lineTo(
        x2 - headLen * Math.cos(angle + Math.PI / 6),
        y2 - headLen * Math.sin(angle + Math.PI / 6)
    );
    ctx.stroke();
};

const drawMosaicRect = (ctx, sourceCanvas, rx, ry, rw, rh, canvasW, canvasH) => {
    const x = Math.round(clamp(Math.min(rx, rx + rw), 0, canvasW));
    const y = Math.round(clamp(Math.min(ry, ry + rh), 0, canvasH));
    const w = Math.round(clamp(Math.abs(rw), 1, canvasW - x));
    const h = Math.round(clamp(Math.abs(rh), 1, canvasH - y));
    if (w < 4 || h < 4) return;

    const pixelSize = Math.max(8, Math.round(Math.min(canvasW, canvasH) * 0.022));
    const smallW = Math.max(2, Math.round(w / pixelSize));
    const smallH = Math.max(2, Math.round(h / pixelSize));

    const tmp = document.createElement('canvas');
    tmp.width = smallW;
    tmp.height = smallH;
    const tctx = tmp.getContext('2d');
    if (!tctx) return;

    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(sourceCanvas, x, y, w, h, 0, 0, smallW, smallH);

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, smallW, smallH, x, y, w, h);
    ctx.restore();
};

const renderAnnotations = (ctx, annotations, visRect, canvasW, canvasH, baseSourceCanvas) => {
    const mapX = (nx) => ((nx - visRect.x) / visRect.w) * canvasW;
    const mapY = (ny) => ((ny - visRect.y) / visRect.h) * canvasH;
    const unitScale = Math.min(canvasW / visRect.w, canvasH / visRect.h);

    for (const item of annotations) {
        ctx.save();
        if (item.type === 'pen' || item.type === 'highlighter') {
            if (!item.points || item.points.length < 2) {
                ctx.restore();
                continue;
            }
            ctx.strokeStyle = item.color || '#ffffff';
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.lineWidth = Math.max(2, (item.width || 0.011) * unitScale * (item.type === 'highlighter' ? 2.4 : 1));
            if (item.type === 'highlighter') {
                ctx.globalAlpha = 0.42;
            }
            ctx.beginPath();
            ctx.moveTo(mapX(item.points[0].x), mapY(item.points[0].y));
            for (let i = 1; i < item.points.length; i += 1) {
                ctx.lineTo(mapX(item.points[i].x), mapY(item.points[i].y));
            }
            ctx.stroke();
        } else if (item.type === 'arrow') {
            const x1 = mapX(item.x1);
            const y1 = mapY(item.y1);
            const x2 = mapX(item.x2);
            const y2 = mapY(item.y2);
            const lw = Math.max(2, (item.width || 0.011) * unitScale);
            ctx.strokeStyle = item.color || '#ffffff';
            ctx.lineWidth = lw;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
            drawArrowHead(ctx, x1, y1, x2, y2, Math.max(12, lw * 3.8));
        } else if (item.type === 'rect') {
            const x1 = mapX(item.x1);
            const y1 = mapY(item.y1);
            const x2 = mapX(item.x2);
            const y2 = mapY(item.y2);
            ctx.strokeStyle = item.color || '#ffffff';
            ctx.lineWidth = Math.max(2, (item.width || 0.011) * unitScale);
            ctx.lineJoin = 'round';
            ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
        } else if (item.type === 'circle') {
            const x1 = mapX(item.x1);
            const y1 = mapY(item.y1);
            const x2 = mapX(item.x2);
            const y2 = mapY(item.y2);
            const cx = (x1 + x2) / 2;
            const cy = (y1 + y2) / 2;
            const rx = Math.max(2, Math.abs(x2 - x1) / 2);
            const ry = Math.max(2, Math.abs(y2 - y1) / 2);
            ctx.strokeStyle = item.color || '#ffffff';
            ctx.lineWidth = Math.max(2, (item.width || 0.011) * unitScale);
            ctx.beginPath();
            ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
            ctx.stroke();
        } else if (item.type === 'blur') {
            const x1 = mapX(item.x1);
            const y1 = mapY(item.y1);
            const x2 = mapX(item.x2);
            const y2 = mapY(item.y2);
            if (baseSourceCanvas) {
                drawMosaicRect(ctx, baseSourceCanvas, x1, y1, x2 - x1, y2 - y1, canvasW, canvasH);
            }
        } else if (item.type === 'text' && item.text) {
            const tx = mapX(item.x);
            const ty = mapY(item.y);
            const fontSize = Math.max(14, Math.round((item.size || 0.052) * unitScale));
            ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const metrics = ctx.measureText(item.text);
            const padX = fontSize * 0.45;
            const padY = fontSize * 0.28;
            const boxW = metrics.width + padX * 2;
            const boxH = fontSize + padY * 2;

            if (item.bg) {
                ctx.fillStyle = isVeryDarkColor(item.color) ? 'rgba(255,255,255,0.92)' : 'rgba(9,9,11,0.82)';
                const r = Math.min(10, boxH * 0.25);
                const bx = tx - boxW / 2;
                const by = ty - boxH / 2;
                ctx.beginPath();
                ctx.roundRect ? ctx.roundRect(bx, by, boxW, boxH, r) : ctx.rect(bx, by, boxW, boxH);
                ctx.fill();
            } else {
                ctx.shadowColor = 'rgba(0,0,0,0.85)';
                ctx.shadowBlur = Math.max(4, fontSize * 0.16);
                ctx.shadowOffsetY = 1;
            }
            ctx.fillStyle = item.color || '#ffffff';
            ctx.fillText(item.text, tx, ty);
        }
        ctx.restore();
    }
};

const drawTextSelectionOverlay = (ctx, annotations, visRect, canvasW, canvasH, selectedTextId, pendingTextPos) => {
    const mapX = (nx) => ((nx - visRect.x) / visRect.w) * canvasW;
    const mapY = (ny) => ((ny - visRect.y) / visRect.h) * canvasH;
    const unitScale = Math.min(canvasW / visRect.w, canvasH / visRect.h);

    if (selectedTextId) {
        const item = annotations.find((a) => a.type === 'text' && a.id === selectedTextId);
        if (item && item.text) {
            ctx.save();
            const tx = mapX(item.x);
            const ty = mapY(item.y);
            const fontSize = Math.max(14, Math.round((item.size || 0.052) * unitScale));
            ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
            const metrics = ctx.measureText(item.text);
            const boxW = metrics.width + fontSize * 0.9;
            const boxH = fontSize + fontSize * 0.56;
            ctx.strokeStyle = 'rgba(255,255,255,0.9)';
            ctx.lineWidth = Math.max(1.5, canvasW * 0.002);
            ctx.setLineDash([6, 4]);
            ctx.strokeRect(tx - boxW / 2 - 5, ty - boxH / 2 - 5, boxW + 10, boxH + 10);
            ctx.restore();
        }
    }

    if (pendingTextPos) {
        ctx.save();
        const px = mapX(pendingTextPos.x);
        const py = mapY(pendingTextPos.y);
        const r = Math.max(8, canvasW * 0.012);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
};

const PhotoEditorModal = ({ file, imageUrl, onSave, onCancel }) => {
    const [imgEl, setImgEl] = useState(null);
    const [saving, setSaving] = useState(false);

    // Editor state + undo/redo stacks
    const [state, setState] = useState(INITIAL_STATE);
    const [undoStack, setUndoStack] = useState([]);
    const [redoStack, setRedoStack] = useState([]);
    const [confirmResetOpen, setConfirmResetOpen] = useState(false);

    // Active tool UI state
    const [activeTab, setActiveTab] = useState('crop'); // 'crop' | 'transform' | 'draw' | 'text' | 'adjust'
    const [aspectPreset, setAspectPreset] = useState('free');
    const [drawTool, setDrawTool] = useState('pen'); // 'pen' | 'highlighter' | 'arrow' | 'rect' | 'circle' | 'blur'
    const [drawColor, setDrawColor] = useState('#ffffff');
    const [strokeWidth, setStrokeWidth] = useState(STROKE_SIZES[1].value);
    const [activeAdjustProp, setActiveAdjustProp] = useState('brightness');

    // Eyedropper & custom color picker state
    const [eyedropperActive, setEyedropperActive] = useState(false);
    const [loupe, setLoupe] = useState(null); // { clientX, clientY, hex }
    const colorInputRef = useRef(null);

    // Text overlay state
    const [selectedTextId, setSelectedTextId] = useState(null);
    const [pendingTextPos, setPendingTextPos] = useState(null);
    const [textInputOpen, setTextInputOpen] = useState(false);
    const [textDraft, setTextDraft] = useState('');
    const [textBg, setTextBg] = useState(true);
    const [textSize, setTextSize] = useState(0.052);
    const textInputRef = useRef(null);

    // Live interactive refs
    const stageRef = useRef(null);
    const canvasRef = useRef(null);
    const orientedCacheRef = useRef({ key: '', canvas: null });
    const activeAnnotationRef = useRef(null);
    const draggingCropRef = useRef(null);
    const draggingTextRef = useRef(null);
    const activePointersRef = useRef(new Map());
    const pinchTextRef = useRef(null);
    const stateRef = useRef(state);
    stateRef.current = state;

    const [canvasLayout, setCanvasLayout] = useState({ width: 0, height: 0 });
    const [draftTick, setDraftTick] = useState(0);

    // Load source image
    useEffect(() => {
        let localBlobUrl = '';
        const src = imageUrl || (file ? (localBlobUrl = URL.createObjectURL(file)) : '');
        if (!src) return undefined;

        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => setImgEl(img);
        img.onerror = () => setImgEl(null);
        img.src = src;

        return () => {
            if (localBlobUrl) {
                try { URL.revokeObjectURL(localBlobUrl); } catch (_) {}
            }
        };
    }, [file, imageUrl]);

    // Lock body scroll while editor is open
    useEffect(() => {
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.body.style.overflow = prev;
        };
    }, []);

    const commitState = useCallback((updater) => {
        setState((prev) => {
            const next = typeof updater === 'function' ? updater(prev) : updater;
            if (next === prev) return prev;
            setUndoStack((stack) => [...stack.slice(-24), prev]);
            setRedoStack([]);
            return next;
        });
    }, []);

    const handleUndo = useCallback(() => {
        setUndoStack((stack) => {
            if (stack.length === 0) return stack;
            const previous = stack[stack.length - 1];
            setState((curr) => {
                setRedoStack((r) => [...r.slice(-24), curr]);
                return previous;
            });
            return stack.slice(0, -1);
        });
    }, []);

    const handleRedo = useCallback(() => {
        setRedoStack((stack) => {
            if (stack.length === 0) return stack;
            const next = stack[stack.length - 1];
            setState((curr) => {
                setUndoStack((u) => [...u.slice(-24), curr]);
                return next;
            });
            return stack.slice(0, -1);
        });
    }, []);

    const handleConfirmReset = useCallback(() => {
        commitState(INITIAL_STATE);
        setAspectPreset('free');
        setSelectedTextId(null);
        setPendingTextPos(null);
        setTextInputOpen(false);
        setEyedropperActive(false);
        setConfirmResetOpen(false);
    }, [commitState]);

    const isDirty = useMemo(() => {
        return (
            state.rotation !== 0 ||
            state.fineAngle !== 0 ||
            state.flipH ||
            state.flipV ||
            state.crop.x !== 0 ||
            state.crop.y !== 0 ||
            state.crop.w !== 1 ||
            state.crop.h !== 1 ||
            state.preset !== 'original' ||
            state.adjust.brightness !== 100 ||
            state.adjust.contrast !== 100 ||
            state.adjust.saturate !== 100 ||
            state.annotations.length > 0
        );
    }, [state]);

    // Visible rect: full oriented image in crop mode, cropped slice in all other modes
    const visRect = useMemo(() => {
        return activeTab === 'crop' ? { x: 0, y: 0, w: 1, h: 1 } : state.crop;
    }, [activeTab, state.crop]);

    // Render live canvas: Raw photo + Annotations FIRST, then Effects/Filters + Crop ON TOP!
    const renderPreview = useCallback(() => {
        const canvas = canvasRef.current;
        const stage = stageRef.current;
        if (!canvas || !stage || !imgEl) return;

        const cacheKey = `${state.rotation}|${state.fineAngle}|${state.flipH}|${state.flipV}`;
        let orientedRaw = orientedCacheRef.current.canvas;
        if (!orientedRaw || orientedCacheRef.current.key !== cacheKey) {
            orientedRaw = renderOrientedRawCanvas(imgEl, state, 1440);
            orientedCacheRef.current = { key: cacheKey, canvas: orientedRaw };
        }

        const stageRect = stage.getBoundingClientRect();
        const pad = activeTab === 'crop' ? 40 : 24;
        const availW = Math.max(120, stageRect.width - pad);
        const availH = Math.max(120, stageRect.height - pad);

        const srcW = Math.max(1, orientedRaw.width * visRect.w);
        const srcH = Math.max(1, orientedRaw.height * visRect.h);
        const fitScale = Math.min(availW / srcW, availH / srcH);
        const cssW = Math.max(40, Math.round(srcW * fitScale));
        const cssH = Math.max(40, Math.round(srcH * fitScale));

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetW = Math.round(cssW * dpr);
        const targetH = Math.round(cssH * dpr);

        if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
        }
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;

        setCanvasLayout((prev) =>
            prev.width === cssW && prev.height === cssH ? prev : { width: cssW, height: cssH }
        );

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        // 1. Composite raw photo slice + all annotations onto an unfiltered working canvas
        const sx = orientedRaw.width * visRect.x;
        const sy = orientedRaw.height * visRect.y;
        const sw = orientedRaw.width * visRect.w;
        const sh = orientedRaw.height * visRect.h;

        const baseSlice = document.createElement('canvas');
        baseSlice.width = targetW;
        baseSlice.height = targetH;
        const bctx = baseSlice.getContext('2d');
        if (bctx) {
            bctx.drawImage(orientedRaw, sx, sy, sw, sh, 0, 0, targetW, targetH);
        }

        const composed = document.createElement('canvas');
        composed.width = targetW;
        composed.height = targetH;
        const cctx = composed.getContext('2d');
        if (cctx) {
            cctx.drawImage(baseSlice, 0, 0);
            const allAnnotations = activeAnnotationRef.current
                ? [...state.annotations, activeAnnotationRef.current]
                : state.annotations;
            renderAnnotations(cctx, allAnnotations, visRect, targetW, targetH, baseSlice);
        }

        // 2. Apply CSS filter/effects onto the unified (photo + drawings + text) image
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.save();
        ctx.filter = buildCssFilter(state.preset, state.adjust);
        ctx.drawImage(composed, 0, 0);
        ctx.restore();

        // 3. Draw crisp non-exported UI guides (selected text box / pending tap pin)
        if (activeTab === 'text') {
            drawTextSelectionOverlay(
                ctx,
                state.annotations,
                visRect,
                targetW,
                targetH,
                selectedTextId,
                textInputOpen ? pendingTextPos : null
            );
        }
    }, [imgEl, state, visRect, activeTab, selectedTextId, pendingTextPos, textInputOpen, draftTick]);

    useEffect(() => {
        renderPreview();
    }, [renderPreview]);

    useEffect(() => {
        const handleResize = () => renderPreview();
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, [renderPreview]);

    // Convert pointer client coords -> normalized oriented image coords
    const clientToNormalized = useCallback(
        (clientX, clientY) => {
            const canvas = canvasRef.current;
            if (!canvas) return { x: 0.5, y: 0.5 };
            const rect = canvas.getBoundingClientRect();
            const relX = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
            const relY = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
            return {
                x: visRect.x + relX * visRect.w,
                y: visRect.y + relY * visRect.h,
            };
        },
        [visRect]
    );

    // Sample pixel color directly from the displayed canvas for on-image eyedropper
    const sampleColorAtClient = useCallback((clientX, clientY) => {
        const canvas = canvasRef.current;
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        const relX = clamp((clientX - rect.left) / rect.width, 0, 0.9999);
        const relY = clamp((clientY - rect.top) / rect.height, 0, 0.9999);
        const px = Math.floor(relX * canvas.width);
        const py = Math.floor(relY * canvas.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return null;
        try {
            const data = ctx.getImageData(px, py, 1, 1).data;
            return rgbToHex(data[0], data[1], data[2]);
        } catch (_) {
            return null;
        }
    }, []);

    const applyPickedColor = useCallback(
        (hex) => {
            if (!hex) return;
            setDrawColor(hex);
            if (activeTab === 'text' && selectedTextId) {
                commitState((prev) => ({
                    ...prev,
                    annotations: prev.annotations.map((a) =>
                        a.id === selectedTextId ? { ...a, color: hex } : a
                    ),
                }));
            }
        },
        [activeTab, selectedTextId, commitState]
    );

    // Apply aspect ratio preset to crop box
    const applyAspectPreset = useCallback(
        (presetObj) => {
            setAspectPreset(presetObj.id);
            if (!presetObj.ratio || !imgEl) return;

            const { width, height } = getOrientedDims(imgEl, state.rotation, 1440);
            const imgAspect = width / height;
            const targetRatio = presetObj.ratio;

            let newW = 1;
            let newH = 1;
            if (targetRatio > imgAspect) {
                newW = 1;
                newH = clamp(imgAspect / targetRatio, 0.12, 1);
            } else {
                newH = 1;
                newW = clamp(targetRatio / imgAspect, 0.12, 1);
            }
            const newX = (1 - newW) / 2;
            const newY = (1 - newH) / 2;
            commitState((prev) => ({
                ...prev,
                crop: { x: newX, y: newY, w: newW, h: newH },
            }));
        },
        [imgEl, state.rotation, commitState]
    );

    // Smart touch-friendly crop start (both explicit handle & proximity fallback)
    const startCropDrag = useCallback((mode, e) => {
        e.stopPropagation();
        e.preventDefault();
        const canvas = canvasRef.current;
        if (!canvas) return;
        try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch (_) {}
        const rect = canvas.getBoundingClientRect();
        draggingCropRef.current = {
            pointerId: e.pointerId,
            mode,
            startX: e.clientX,
            startY: e.clientY,
            rectW: rect.width,
            rectH: rect.height,
            initialCrop: { ...stateRef.current.crop },
            snapshotBefore: stateRef.current,
            moved: false,
        };
    }, []);

    // Proximity hit-test if finger touches slightly outside/around the crop frame
    const handleCropLayerPointerDown = useCallback(
        (e) => {
            if (activeTab !== 'crop') return;
            const canvas = canvasRef.current;
            if (!canvas) return;
            const rect = canvas.getBoundingClientRect();
            const c = stateRef.current.crop;

            const leftPx = rect.left + c.x * rect.width;
            const rightPx = rect.left + (c.x + c.w) * rect.width;
            const topPx = rect.top + c.y * rect.height;
            const bottomPx = rect.top + (c.y + c.h) * rect.height;
            const x = e.clientX;
            const y = e.clientY;
            const hit = 30;

            const nearL = Math.abs(x - leftPx) <= hit;
            const nearR = Math.abs(x - rightPx) <= hit;
            const nearT = Math.abs(y - topPx) <= hit;
            const nearB = Math.abs(y - bottomPx) <= hit;

            let mode = null;
            if (nearT && nearL) mode = 'nw';
            else if (nearT && nearR) mode = 'ne';
            else if (nearB && nearL) mode = 'sw';
            else if (nearB && nearR) mode = 'se';
            else if (nearT && x >= leftPx - hit && x <= rightPx + hit) mode = 'n';
            else if (nearB && x >= leftPx - hit && x <= rightPx + hit) mode = 's';
            else if (nearL && y >= topPx - hit && y <= bottomPx + hit) mode = 'w';
            else if (nearR && y >= topPx - hit && y <= bottomPx + hit) mode = 'e';
            else if (x >= leftPx && x <= rightPx && y >= topPx && y <= bottomPx) mode = 'move';

            if (mode) {
                startCropDrag(mode, e);
            }
        },
        [activeTab, startCropDrag]
    );

    useEffect(() => {
        const handleMove = (e) => {
            const drag = draggingCropRef.current;
            if (!drag || (drag.pointerId !== undefined && e.pointerId !== drag.pointerId)) return;
            e.preventDefault();
            const dx = (e.clientX - drag.startX) / Math.max(1, drag.rectW);
            const dy = (e.clientY - drag.startY) / Math.max(1, drag.rectH);
            drag.moved = true;

            const ic = drag.initialCrop;
            const minSize = 0.12;
            let { x, y, w, h } = ic;

            const lockedObj = ASPECT_PRESETS.find((p) => p.id === aspectPreset);
            const imgAspect =
                canvasLayout.width && canvasLayout.height
                    ? canvasLayout.width / canvasLayout.height
                    : 1;
            const normAspect = lockedObj?.ratio ? lockedObj.ratio / imgAspect : null;

            if (drag.mode === 'move') {
                x = clamp(ic.x + dx, 0, 1 - ic.w);
                y = clamp(ic.y + dy, 0, 1 - ic.h);
            } else {
                const right = ic.x + ic.w;
                const bottom = ic.y + ic.h;

                if (drag.mode.includes('w')) {
                    const nextX = clamp(ic.x + dx, 0, right - minSize);
                    w = right - nextX;
                    x = nextX;
                }
                if (drag.mode.includes('e')) {
                    w = clamp(ic.w + dx, minSize, 1 - ic.x);
                }
                if (drag.mode.includes('n')) {
                    const nextY = clamp(ic.y + dy, 0, bottom - minSize);
                    h = bottom - nextY;
                    y = nextY;
                }
                if (drag.mode.includes('s')) {
                    h = clamp(ic.h + dy, minSize, 1 - ic.y);
                }

                if (normAspect) {
                    if (drag.mode === 'n' || drag.mode === 's') {
                        w = clamp(h * normAspect, minSize, 1 - x);
                        h = w / normAspect;
                    } else {
                        h = clamp(w / normAspect, minSize, 1 - y);
                        w = h * normAspect;
                    }
                    if (x + w > 1) {
                        w = 1 - x;
                        h = w / normAspect;
                    }
                    if (y + h > 1) {
                        h = 1 - y;
                        w = h * normAspect;
                    }
                }
            }

            setState((prev) => ({
                ...prev,
                crop: {
                    x: clamp(x, 0, 1 - minSize),
                    y: clamp(y, 0, 1 - minSize),
                    w: clamp(w, minSize, 1 - x),
                    h: clamp(h, minSize, 1 - y),
                },
            }));
        };

        const handleUp = (e) => {
            const drag = draggingCropRef.current;
            if (!drag || (drag.pointerId !== undefined && e.pointerId !== drag.pointerId)) return;
            draggingCropRef.current = null;
            if (drag.moved) {
                setUndoStack((stack) => [...stack.slice(-24), drag.snapshotBefore]);
                setRedoStack([]);
            }
        };

        window.addEventListener('pointermove', handleMove, { passive: false });
        window.addEventListener('pointerup', handleUp);
        window.addEventListener('pointercancel', handleUp);
        return () => {
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
            window.removeEventListener('pointercancel', handleUp);
        };
    }, [aspectPreset, canvasLayout.width, canvasLayout.height]);

    // Canvas pointer interactions: Eyedropper, Draw, Tap-to-Place Text & Two-Finger Pinch Text Scale
    const handleCanvasPointerDown = (e) => {
        // 1. On-Image Eyedropper takes priority when armed
        if (eyedropperActive) {
            e.preventDefault();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            const hex = sampleColorAtClient(e.clientX, e.clientY);
            if (hex) {
                setLoupe({ clientX: e.clientX, clientY: e.clientY, hex });
            }
            return;
        }

        // 2. Draw / Annotate mode
        if (activeTab === 'draw') {
            e.preventDefault();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            const pt = clientToNormalized(e.clientX, e.clientY);
            const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            if (drawTool === 'pen' || drawTool === 'highlighter') {
                activeAnnotationRef.current = {
                    id,
                    type: drawTool,
                    color: drawColor,
                    width: strokeWidth,
                    points: [pt, pt],
                };
            } else {
                activeAnnotationRef.current = {
                    id,
                    type: drawTool,
                    color: drawColor,
                    width: strokeWidth,
                    x1: pt.x,
                    y1: pt.y,
                    x2: pt.x,
                    y2: pt.y,
                };
            }
            setDraftTick((t) => t + 1);
            return;
        }

        // 3. Text mode: support 2-finger pinch to scale selected text, 1-finger drag existing text, or tap empty spot to place new text!
        if (activeTab === 'text') {
            e.preventDefault();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

            // If 2 fingers are down and a text item exists (selected or last text), start pinch-to-scale!
            if (activePointersRef.current.size === 2) {
                draggingTextRef.current = null;
                const targetText =
                    stateRef.current.annotations.find((a) => a.type === 'text' && a.id === selectedTextId) ||
                    [...stateRef.current.annotations].reverse().find((a) => a.type === 'text');
                if (targetText) {
                    setSelectedTextId(targetText.id);
                    const pts = Array.from(activePointersRef.current.values());
                    const startDist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
                    pinchTextRef.current = {
                        id: targetText.id,
                        startDist,
                        startSize: targetText.size || 0.052,
                        snapshotBefore: stateRef.current,
                        changed: false,
                    };
                }
                return;
            }

            if (activePointersRef.current.size === 1) {
                const pt = clientToNormalized(e.clientX, e.clientY);
                const hit = [...stateRef.current.annotations]
                    .reverse()
                    .find((a) => {
                        if (a.type !== 'text') return false;
                        const hitW = Math.max(0.14, (a.text?.length || 4) * (a.size || 0.052) * 0.42) * visRect.w;
                        const hitH = Math.max(0.08, (a.size || 0.052) * 1.45) * visRect.h;
                        return Math.abs(a.x - pt.x) < hitW && Math.abs(a.y - pt.y) < hitH;
                    });

                if (hit) {
                    setSelectedTextId(hit.id);
                    setTextSize(hit.size || 0.052);
                    setTextBg(Boolean(hit.bg));
                    setPendingTextPos(null);
                    setTextInputOpen(false);
                    draggingTextRef.current = {
                        pointerId: e.pointerId,
                        id: hit.id,
                        offsetX: pt.x - hit.x,
                        offsetY: pt.y - hit.y,
                        snapshotBefore: stateRef.current,
                        moved: false,
                    };
                } else {
                    // Tapped empty area on the image -> set ready placement position and open text input!
                    setSelectedTextId(null);
                    setPendingTextPos(pt);
                    setTextDraft('');
                    setTextInputOpen(true);
                    setTimeout(() => textInputRef.current?.focus(), 40);
                }
            }
        }
    };

    const handleCanvasPointerMove = (e) => {
        if (eyedropperActive && loupe) {
            e.preventDefault();
            const hex = sampleColorAtClient(e.clientX, e.clientY);
            if (hex) {
                setLoupe({ clientX: e.clientX, clientY: e.clientY, hex });
            }
            return;
        }

        if (activeTab === 'draw' && activeAnnotationRef.current) {
            e.preventDefault();
            const pt = clientToNormalized(e.clientX, e.clientY);
            const curr = activeAnnotationRef.current;
            if (curr.type === 'pen' || curr.type === 'highlighter') {
                const last = curr.points[curr.points.length - 1];
                const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
                if (dist > 0.002) {
                    curr.points.push(pt);
                    setDraftTick((t) => t + 1);
                }
            } else {
                curr.x2 = pt.x;
                curr.y2 = pt.y;
                setDraftTick((t) => t + 1);
            }
            return;
        }

        if (activeTab === 'text') {
            if (activePointersRef.current.has(e.pointerId)) {
                activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            }

            // Two-finger pinch scale on selected text
            if (pinchTextRef.current && activePointersRef.current.size >= 2) {
                e.preventDefault();
                const pts = Array.from(activePointersRef.current.values());
                const currDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
                const scaleFactor = currDist / pinchTextRef.current.startDist;
                const nextSize = clamp(pinchTextRef.current.startSize * scaleFactor, 0.024, 0.15);
                pinchTextRef.current.changed = true;
                const targetId = pinchTextRef.current.id;
                setTextSize(nextSize);
                setState((prev) => ({
                    ...prev,
                    annotations: prev.annotations.map((a) =>
                        a.id === targetId ? { ...a, size: nextSize } : a
                    ),
                }));
                return;
            }

            // One-finger drag text position
            if (draggingTextRef.current && draggingTextRef.current.pointerId === e.pointerId) {
                e.preventDefault();
                const drag = draggingTextRef.current;
                const pt = clientToNormalized(e.clientX, e.clientY);
                drag.moved = true;
                const nx = clamp(pt.x - drag.offsetX, visRect.x + 0.04, visRect.x + visRect.w - 0.04);
                const ny = clamp(pt.y - drag.offsetY, visRect.y + 0.04, visRect.y + visRect.h - 0.04);
                setState((prev) => ({
                    ...prev,
                    annotations: prev.annotations.map((a) =>
                        a.id === drag.id ? { ...a, x: nx, y: ny } : a
                    ),
                }));
            }
        }
    };

    const handleCanvasPointerUp = (e) => {
        if (eyedropperActive && loupe) {
            const finalHex = sampleColorAtClient(e.clientX, e.clientY) || loupe.hex;
            setLoupe(null);
            setEyedropperActive(false);
            if (finalHex) applyPickedColor(finalHex);
            return;
        }

        if (activeTab === 'draw' && activeAnnotationRef.current) {
            const finished = activeAnnotationRef.current;
            activeAnnotationRef.current = null;
            const isValid =
                finished.type === 'pen' || finished.type === 'highlighter'
                    ? finished.points.length >= 2
                    : Math.hypot(finished.x2 - finished.x1, finished.y2 - finished.y1) > 0.01;
            if (isValid) {
                commitState((prev) => ({
                    ...prev,
                    annotations: [...prev.annotations, finished],
                }));
            } else {
                setDraftTick((t) => t + 1);
            }
            return;
        }

        if (activeTab === 'text') {
            activePointersRef.current.delete(e.pointerId);

            if (pinchTextRef.current && activePointersRef.current.size < 2) {
                const pinch = pinchTextRef.current;
                pinchTextRef.current = null;
                if (pinch.changed) {
                    setUndoStack((stack) => [...stack.slice(-24), pinch.snapshotBefore]);
                    setRedoStack([]);
                }
            }

            if (draggingTextRef.current && draggingTextRef.current.pointerId === e.pointerId) {
                const drag = draggingTextRef.current;
                draggingTextRef.current = null;
                if (drag.moved) {
                    setUndoStack((stack) => [...stack.slice(-24), drag.snapshotBefore]);
                    setRedoStack([]);
                }
            }
        }
    };

    // Text overlay actions
    const openNewTextInput = () => {
        setPendingTextPos(
            pendingTextPos || {
                x: visRect.x + visRect.w / 2,
                y: visRect.y + visRect.h / 2,
            }
        );
        setTextDraft('');
        setTextInputOpen(true);
        setTimeout(() => textInputRef.current?.focus(), 40);
    };

    const submitTextAnnotation = (e) => {
        e?.preventDefault();
        const trimmed = textDraft.trim();
        if (!trimmed) {
            setTextInputOpen(false);
            setPendingTextPos(null);
            return;
        }
        const pos = pendingTextPos || {
            x: visRect.x + visRect.w / 2,
            y: visRect.y + visRect.h / 2,
        };
        const id = `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        commitState((prev) => ({
            ...prev,
            annotations: [
                ...prev.annotations,
                {
                    id,
                    type: 'text',
                    text: trimmed,
                    color: drawColor,
                    bg: textBg,
                    size: textSize,
                    x: pos.x,
                    y: pos.y,
                },
            ],
        }));
        setSelectedTextId(id);
        setPendingTextPos(null);
        setTextDraft('');
        setTextInputOpen(false);
    };

    const deleteSelectedText = () => {
        if (!selectedTextId) return;
        commitState((prev) => ({
            ...prev,
            annotations: prev.annotations.filter((a) => a.id !== selectedTextId),
        }));
        setSelectedTextId(null);
    };

    // Transform helpers
    const rotateBy = (delta) => {
        commitState((prev) => ({
            ...prev,
            rotation: (prev.rotation + delta + 360) % 360,
            crop: { x: 0, y: 0, w: 1, h: 1 },
        }));
        setAspectPreset('free');
    };

    const toggleFlip = (axis) => {
        commitState((prev) => ({
            ...prev,
            flipH: axis === 'h' ? !prev.flipH : prev.flipH,
            flipV: axis === 'v' ? !prev.flipV : prev.flipV,
        }));
    };

    // Export high-resolution edited File (Photo + Annotations composited BEFORE Filter & Crop!)
    const handleSave = async () => {
        if (!imgEl || saving) return;
        setSaving(true);
        try {
            const fullOrientedRaw = renderOrientedRawCanvas(imgEl, state, 2048);
            const sx = Math.round(fullOrientedRaw.width * state.crop.x);
            const sy = Math.round(fullOrientedRaw.height * state.crop.y);
            const sw = Math.max(1, Math.round(fullOrientedRaw.width * state.crop.w));
            const sh = Math.max(1, Math.round(fullOrientedRaw.height * state.crop.h));

            // 1. Slice raw photo to crop dimensions
            const baseCropped = document.createElement('canvas');
            baseCropped.width = sw;
            baseCropped.height = sh;
            const bctx = baseCropped.getContext('2d');
            bctx?.drawImage(fullOrientedRaw, sx, sy, sw, sh, 0, 0, sw, sh);

            // 2. Render annotations onto the unfiltered cropped canvas
            const composed = document.createElement('canvas');
            composed.width = sw;
            composed.height = sh;
            const cctx = composed.getContext('2d');
            if (cctx) {
                cctx.drawImage(baseCropped, 0, 0);
                renderAnnotations(cctx, state.annotations, state.crop, sw, sh, baseCropped);
            }

            // 3. Apply filter/effects over the unified image (photo + annotations + text)
            const outCanvas = document.createElement('canvas');
            outCanvas.width = sw;
            outCanvas.height = sh;
            const outCtx = outCanvas.getContext('2d');
            if (!outCtx) throw new Error('Canvas bağlamı oluşturulamadı.');

            outCtx.save();
            outCtx.filter = buildCssFilter(state.preset, state.adjust);
            outCtx.drawImage(composed, 0, 0);
            outCtx.restore();

            const blob = await new Promise((resolve) =>
                outCanvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92)
            );
            if (!blob) throw new Error('Düzenlenen görsel kaydedilemedi.');

            const origName = (file?.name || `photo-${Date.now()}`).replace(/\.[^/.]+$/, '');
            const editedFile = new File([blob], `${origName}_edited.jpg`, {
                type: 'image/jpeg',
                lastModified: Date.now(),
            });
            onSave?.(editedFile);
        } catch (err) {
            console.error('PhotoEditor export failed:', err);
        } finally {
            setSaving(false);
        }
    };

    // Visual fill helper for sliders (guarantees exact 0%..100% edge-to-edge track rendering)
    const sliderFillStyle = (val, min, max) => {
        const pct = clamp(((val - min) / (max - min)) * 100, 0, 100);
        return {
            background: `linear-gradient(to right, #ffffff 0%, #ffffff ${pct}%, rgba(255,255,255,0.22) ${pct}%, rgba(255,255,255,0.22) 100%)`,
        };
    };

    // Dynamic pen accent style reflecting selected drawColor
    const penColorStyle = useMemo(() => {
        const dark = isVeryDarkColor(drawColor);
        return {
            color: dark ? '#e4e4e7' : drawColor,
            borderColor: dark ? 'rgba(255,255,255,0.45)' : drawColor,
        };
    }, [drawColor]);

    const penActiveStyle = useMemo(() => {
        const dark = isVeryDarkColor(drawColor);
        return {
            backgroundColor: drawColor,
            borderColor: dark ? '#ffffff' : drawColor,
            color: dark ? '#ffffff' : '#050507',
        };
    }, [drawColor]);

    const modalContent = (
        <div
            className="pe-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Görsel Düzenleyici"
            onClick={(e) => e.stopPropagation()}
        >
            {/* Hidden native color picker input */}
            <input
                ref={colorInputRef}
                type="color"
                value={drawColor}
                onChange={(e) => applyPickedColor(e.target.value)}
                className="pe-hidden-color-input"
                aria-label="Özel Renk Seç"
            />

            {/* Top Header */}
            <header className="pe-topbar">
                <button
                    type="button"
                    className="pe-icon-btn"
                    onClick={onCancel}
                    aria-label="İptal"
                    title="İptal"
                >
                    <X size={20} strokeWidth={2.2} />
                </button>

                <div className="pe-history-group">
                    <button
                        type="button"
                        className="pe-icon-btn"
                        onClick={handleUndo}
                        disabled={undoStack.length === 0}
                        aria-label="Geri Al"
                        title="Geri Al"
                    >
                        <Undo2 size={18} strokeWidth={2.1} />
                    </button>
                    <button
                        type="button"
                        className="pe-icon-btn"
                        onClick={handleRedo}
                        disabled={redoStack.length === 0}
                        aria-label="İleri Al"
                        title="İleri Al"
                    >
                        <Redo2 size={18} strokeWidth={2.1} />
                    </button>
                    <button
                        type="button"
                        className="pe-icon-btn"
                        onClick={() => isDirty && setConfirmResetOpen(true)}
                        disabled={!isDirty}
                        aria-label="Sıfırla"
                        title="Tüm Düzenlemeleri Sıfırla"
                    >
                        <RefreshCw size={17} strokeWidth={2.1} />
                    </button>
                </div>

                <button
                    type="button"
                    className="pe-save-btn"
                    onClick={handleSave}
                    disabled={!imgEl || saving}
                    aria-label="Kaydet"
                    title="Değişiklikleri Kaydet"
                >
                    <Check size={20} strokeWidth={2.5} />
                </button>
            </header>

            {/* Main Interactive Canvas Stage */}
            <div className="pe-stage" ref={stageRef}>
                {!imgEl ? (
                    <div className="pe-loading">Yükleniyor...</div>
                ) : (
                    <div
                        className="pe-canvas-wrap"
                        style={{
                            width: canvasLayout.width || 'auto',
                            height: canvasLayout.height || 'auto',
                        }}
                    >
                        <canvas
                            ref={canvasRef}
                            className={`pe-canvas ${eyedropperActive ? 'is-eyedropper' : activeTab === 'draw' ? 'is-drawing' : ''} ${activeTab === 'text' && !eyedropperActive ? 'is-text' : ''}`}
                            onPointerDown={handleCanvasPointerDown}
                            onPointerMove={handleCanvasPointerMove}
                            onPointerUp={handleCanvasPointerUp}
                            onPointerCancel={handleCanvasPointerUp}
                        />

                        {/* Interactive Touch-Friendly Crop Overlay (Never Clipped!) */}
                        {activeTab === 'crop' && canvasLayout.width > 0 && (
                            <div
                                className="pe-crop-layer"
                                onPointerDown={handleCropLayerPointerDown}
                            >
                                {/* 4 outside translucent dark masks so overflow is NOT needed */}
                                <div className="pe-mask" style={{ top: 0, left: 0, right: 0, height: `${state.crop.y * 100}%` }} />
                                <div className="pe-mask" style={{ bottom: 0, left: 0, right: 0, height: `${Math.max(0, (1 - state.crop.y - state.crop.h) * 100)}%` }} />
                                <div className="pe-mask" style={{ top: `${state.crop.y * 100}%`, height: `${state.crop.h * 100}%`, left: 0, width: `${state.crop.x * 100}%` }} />
                                <div className="pe-mask" style={{ top: `${state.crop.y * 100}%`, height: `${state.crop.h * 100}%`, right: 0, width: `${Math.max(0, (1 - state.crop.x - state.crop.w) * 100)}%` }} />

                                <div
                                    className="pe-crop-box"
                                    style={{
                                        left: `${state.crop.x * 100}%`,
                                        top: `${state.crop.y * 100}%`,
                                        width: `${state.crop.w * 100}%`,
                                        height: `${state.crop.h * 100}%`,
                                    }}
                                    onPointerDown={(e) => startCropDrag('move', e)}
                                >
                                    <div className="pe-crop-grid">
                                        <span className="pe-grid-v pe-grid-v1" />
                                        <span className="pe-grid-v pe-grid-v2" />
                                        <span className="pe-grid-h pe-grid-h1" />
                                        <span className="pe-grid-h pe-grid-h2" />
                                    </div>
                                    <span className="pe-handle pe-h-nw" onPointerDown={(e) => startCropDrag('nw', e)} />
                                    <span className="pe-handle pe-h-ne" onPointerDown={(e) => startCropDrag('ne', e)} />
                                    <span className="pe-handle pe-h-sw" onPointerDown={(e) => startCropDrag('sw', e)} />
                                    <span className="pe-handle pe-h-se" onPointerDown={(e) => startCropDrag('se', e)} />
                                    <span className="pe-edge pe-e-n" onPointerDown={(e) => startCropDrag('n', e)} />
                                    <span className="pe-edge pe-e-s" onPointerDown={(e) => startCropDrag('s', e)} />
                                    <span className="pe-edge pe-e-w" onPointerDown={(e) => startCropDrag('w', e)} />
                                    <span className="pe-edge pe-e-e" onPointerDown={(e) => startCropDrag('e', e)} />
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Live Eyedropper Loupe */}
                {eyedropperActive && loupe && (
                    <div
                        className="pe-loupe"
                        style={{
                            left: `${loupe.clientX}px`,
                            top: `${Math.max(76, loupe.clientY - 68)}px`,
                        }}
                    >
                        <span className="pe-loupe-swatch" style={{ backgroundColor: loupe.hex }} />
                        <span className="pe-loupe-hex">{loupe.hex.toUpperCase()}</span>
                    </div>
                )}

                {eyedropperActive && !loupe && (
                    <div className="pe-stage-hint">Renk seçmek için görsele dokunun</div>
                )}

                {/* Inline Monochrome Text Entry Popover */}
                {textInputOpen && (
                    <form className="pe-text-popover" onSubmit={submitTextAnnotation}>
                        <input
                            ref={textInputRef}
                            type="text"
                            value={textDraft}
                            onChange={(e) => setTextDraft(e.target.value)}
                            placeholder="Metin yaz..."
                            maxLength={80}
                            className="pe-text-input"
                        />
                        <button
                            type="button"
                            className="pe-icon-btn pe-sm"
                            onClick={() => {
                                setTextInputOpen(false);
                                setPendingTextPos(null);
                            }}
                            aria-label="Kapat"
                        >
                            <X size={16} />
                        </button>
                        <button
                            type="submit"
                            className="pe-save-btn pe-sm"
                            aria-label="Ekle"
                        >
                            <Check size={16} />
                        </button>
                    </form>
                )}
            </div>

            {/* Bottom Contextual Sub-Controls + 5 Icon Tool Tabs */}
            <footer className="pe-dock">
                <div className="pe-subbar">
                    {activeTab === 'crop' && (
                        <div className="pe-chip-row pe-scroll-left">
                            {ASPECT_PRESETS.map((p) => (
                                <button
                                    key={p.id}
                                    type="button"
                                    className={`pe-chip ${aspectPreset === p.id ? 'is-active' : ''}`}
                                    onClick={() => applyAspectPreset(p)}
                                >
                                    {p.label}
                                </button>
                            ))}
                        </div>
                    )}

                    {activeTab === 'transform' && (
                        <div className="pe-transform-panel">
                            <div className="pe-tool-row">
                                <button
                                    type="button"
                                    className="pe-sub-icon-btn"
                                    onClick={() => rotateBy(-90)}
                                    title="Sola 90° Döndür"
                                    aria-label="Sola 90 derece döndür"
                                >
                                    <RotateCcw size={18} />
                                </button>
                                <button
                                    type="button"
                                    className="pe-sub-icon-btn"
                                    onClick={() => rotateBy(90)}
                                    title="Sağa 90° Döndür"
                                    aria-label="Sağa 90 derece döndür"
                                >
                                    <RotateCw size={18} />
                                </button>
                                <button
                                    type="button"
                                    className={`pe-sub-icon-btn ${state.flipH ? 'is-active' : ''}`}
                                    onClick={() => toggleFlip('h')}
                                    title="Yatay Çevir"
                                    aria-label="Yatay çevir"
                                >
                                    <FlipHorizontal2 size={18} />
                                </button>
                                <button
                                    type="button"
                                    className={`pe-sub-icon-btn ${state.flipV ? 'is-active' : ''}`}
                                    onClick={() => toggleFlip('v')}
                                    title="Dikey Çevir"
                                    aria-label="Dikey çevir"
                                >
                                    <FlipVertical2 size={18} />
                                </button>
                            </div>
                            <div className="pe-slider-row">
                                <span className="pe-slider-val">{state.fineAngle > 0 ? `+${state.fineAngle}°` : `${state.fineAngle}°`}</span>
                                <div className="pe-slider-track-wrap">
                                    <input
                                        type="range"
                                        min="-45"
                                        max="45"
                                        step="1"
                                        value={state.fineAngle}
                                        onChange={(e) => {
                                            const val = Number(e.target.value);
                                            setState((prev) => ({ ...prev, fineAngle: val }));
                                        }}
                                        style={sliderFillStyle(state.fineAngle, -45, 45)}
                                        className="pe-slider"
                                        aria-label="İnce açı"
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'draw' && (
                        <div className="pe-draw-panel">
                            <div className="pe-tool-row">
                                {[
                                    { id: 'pen', icon: PenTool, title: 'Kalem' },
                                    { id: 'highlighter', icon: Highlighter, title: 'Fosforlu' },
                                    { id: 'arrow', icon: MoveUpRight, title: 'Ok İşareti' },
                                    { id: 'rect', icon: Square, title: 'Kare' },
                                    { id: 'circle', icon: Circle, title: 'Daire' },
                                    { id: 'blur', icon: EyeOff, title: 'Mozaik / Sansür' },
                                ].map(({ id, icon: IconComp, title }) => {
                                    const isPen = id === 'pen';
                                    const isSelected = drawTool === id && !eyedropperActive;
                                    const customStyle = isPen
                                        ? (isSelected ? penActiveStyle : penColorStyle)
                                        : undefined;
                                    return (
                                        <button
                                            key={id}
                                            type="button"
                                            className={`pe-sub-icon-btn ${isSelected ? 'is-active' : ''}`}
                                            style={customStyle}
                                            onClick={() => {
                                                setEyedropperActive(false);
                                                setDrawTool(id);
                                            }}
                                            title={title}
                                            aria-label={title}
                                        >
                                            <IconComp size={17} />
                                        </button>
                                    );
                                })}
                            </div>

                            {drawTool !== 'blur' && (
                                <div className="pe-palette-row">
                                    <div className="pe-colors">
                                        {DRAW_COLORS.map((c) => (
                                            <button
                                                key={c}
                                                type="button"
                                                className={`pe-color-dot ${drawColor.toLowerCase() === c ? 'is-active' : ''}`}
                                                style={{ backgroundColor: c }}
                                                onClick={() => {
                                                    setEyedropperActive(false);
                                                    applyPickedColor(c);
                                                }}
                                                aria-label={`Renk ${c}`}
                                            />
                                        ))}
                                        {/* Custom Color Picker */}
                                        <button
                                            type="button"
                                            className="pe-sub-icon-btn pe-sm pe-picker-btn"
                                            style={{ borderColor: drawColor }}
                                            onClick={() => {
                                                setEyedropperActive(false);
                                                colorInputRef.current?.click();
                                            }}
                                            title="Renk Seçici"
                                            aria-label="Renk Seçici"
                                        >
                                            <Palette size={15} style={{ color: isVeryDarkColor(drawColor) ? '#e4e4e7' : drawColor }} />
                                        </button>
                                        {/* On-Image Eyedropper */}
                                        <button
                                            type="button"
                                            className={`pe-sub-icon-btn pe-sm ${eyedropperActive ? 'is-active' : ''}`}
                                            onClick={() => setEyedropperActive((v) => !v)}
                                            title="Görselden Renk Seç"
                                            aria-label="Görselden Renk Seç"
                                        >
                                            <Pipette size={15} />
                                        </button>
                                    </div>
                                    <div className="pe-strokes">
                                        {STROKE_SIZES.map((s) => (
                                            <button
                                                key={s.id}
                                                type="button"
                                                className={`pe-stroke-btn ${strokeWidth === s.value ? 'is-active' : ''}`}
                                                onClick={() => setStrokeWidth(s.value)}
                                                aria-label={`Kalınlık ${s.id}`}
                                            >
                                                <span style={{ width: s.dot, height: s.dot }} />
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {activeTab === 'text' && (
                        <div className="pe-draw-panel">
                            <div className="pe-tool-row">
                                <button
                                    type="button"
                                    className="pe-sub-icon-btn is-primary"
                                    onClick={openNewTextInput}
                                    title="Metin Ekle"
                                    aria-label="Metin Ekle"
                                >
                                    <Plus size={18} />
                                </button>
                                <button
                                    type="button"
                                    className={`pe-chip ${textBg ? 'is-active' : ''}`}
                                    onClick={() => {
                                        const nextBg = !textBg;
                                        setTextBg(nextBg);
                                        if (selectedTextId) {
                                            commitState((prev) => ({
                                                ...prev,
                                                annotations: prev.annotations.map((a) =>
                                                    a.id === selectedTextId ? { ...a, bg: nextBg } : a
                                                ),
                                            }));
                                        }
                                    }}
                                    title="Arka Plan Kutusu"
                                >
                                    A
                                </button>
                                <div className="pe-slider-track-wrap pe-slider-compact">
                                    <input
                                        type="range"
                                        min="0.024"
                                        max="0.14"
                                        step="0.004"
                                        value={textSize}
                                        onChange={(e) => {
                                            const val = Number(e.target.value);
                                            setTextSize(val);
                                            if (selectedTextId) {
                                                setState((prev) => ({
                                                    ...prev,
                                                    annotations: prev.annotations.map((a) =>
                                                        a.id === selectedTextId ? { ...a, size: val } : a
                                                    ),
                                                }));
                                            }
                                        }}
                                        style={sliderFillStyle(textSize, 0.024, 0.14)}
                                        className="pe-slider"
                                        aria-label="Metin boyutu"
                                    />
                                </div>
                                {selectedTextId && (
                                    <button
                                        type="button"
                                        className="pe-sub-icon-btn"
                                        onClick={deleteSelectedText}
                                        title="Seçili Metni Sil"
                                        aria-label="Seçili Metni Sil"
                                    >
                                        <Trash2 size={17} />
                                    </button>
                                )}
                            </div>
                            <div className="pe-palette-row">
                                <div className="pe-colors">
                                    {DRAW_COLORS.map((c) => (
                                        <button
                                            key={c}
                                            type="button"
                                            className={`pe-color-dot ${drawColor.toLowerCase() === c ? 'is-active' : ''}`}
                                            style={{ backgroundColor: c }}
                                            onClick={() => {
                                                setEyedropperActive(false);
                                                applyPickedColor(c);
                                            }}
                                            aria-label={`Metin rengi ${c}`}
                                        />
                                    ))}
                                    <button
                                        type="button"
                                        className="pe-sub-icon-btn pe-sm pe-picker-btn"
                                        style={{ borderColor: drawColor }}
                                        onClick={() => {
                                            setEyedropperActive(false);
                                            colorInputRef.current?.click();
                                        }}
                                        title="Renk Seçici"
                                        aria-label="Renk Seçici"
                                    >
                                        <Palette size={15} style={{ color: isVeryDarkColor(drawColor) ? '#e4e4e7' : drawColor }} />
                                    </button>
                                    <button
                                        type="button"
                                        className={`pe-sub-icon-btn pe-sm ${eyedropperActive ? 'is-active' : ''}`}
                                        onClick={() => setEyedropperActive((v) => !v)}
                                        title="Görselden Renk Seç"
                                        aria-label="Görselden Renk Seç"
                                    >
                                        <Pipette size={15} />
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'adjust' && (
                        <div className="pe-adjust-panel">
                            <div className="pe-chip-row pe-preset-strip">
                                {FILTER_PRESETS.map((p) => (
                                    <button
                                        key={p.id}
                                        type="button"
                                        className={`pe-chip ${state.preset === p.id ? 'is-active' : ''}`}
                                        onClick={() => commitState((prev) => ({ ...prev, preset: p.id }))}
                                    >
                                        {p.label}
                                    </button>
                                ))}
                            </div>
                            <div className="pe-slider-row">
                                <div className="pe-adjust-icons">
                                    {[
                                        { id: 'brightness', icon: Sun, title: 'Parlaklık' },
                                        { id: 'contrast', icon: Contrast, title: 'Kontrast' },
                                        { id: 'saturate', icon: Droplets, title: 'Doygunluk' },
                                    ].map(({ id, icon: IconComp, title }) => (
                                        <button
                                            key={id}
                                            type="button"
                                            className={`pe-sub-icon-btn pe-sm ${activeAdjustProp === id ? 'is-active' : ''}`}
                                            onClick={() => setActiveAdjustProp(id)}
                                            title={title}
                                            aria-label={title}
                                        >
                                            <IconComp size={15} />
                                        </button>
                                    ))}
                                </div>
                                <div className="pe-slider-track-wrap">
                                    <input
                                        type="range"
                                        min="50"
                                        max="150"
                                        step="1"
                                        value={state.adjust[activeAdjustProp]}
                                        onChange={(e) => {
                                            const val = Number(e.target.value);
                                            setState((prev) => ({
                                                ...prev,
                                                adjust: { ...prev.adjust, [activeAdjustProp]: val },
                                            }));
                                        }}
                                        style={sliderFillStyle(state.adjust[activeAdjustProp], 50, 150)}
                                        className="pe-slider"
                                        aria-label={activeAdjustProp}
                                    />
                                </div>
                                <span className="pe-slider-val">
                                    {state.adjust[activeAdjustProp] - 100 > 0
                                        ? `+${state.adjust[activeAdjustProp] - 100}`
                                        : state.adjust[activeAdjustProp] - 100}
                                </span>
                            </div>
                        </div>
                    )}
                </div>

                {/* Primary 5 Icon Tool Tabs */}
                <nav className="pe-tabs" aria-label="Düzenleme Araçları">
                    {[
                        { id: 'crop', icon: Crop, title: 'Kırp' },
                        { id: 'transform', icon: RotateCw, title: 'Döndür & Çevir' },
                        { id: 'draw', icon: PenTool, title: 'İşaretle & Çiz' },
                        { id: 'text', icon: Type, title: 'Metin' },
                        { id: 'adjust', icon: SlidersHorizontal, title: 'Filtre & Ayar' },
                    ].map(({ id, icon: IconComp, title }) => {
                        const isDrawTab = id === 'draw';
                        return (
                            <button
                                key={id}
                                type="button"
                                className={`pe-tab-btn ${activeTab === id ? 'is-active' : ''}`}
                                style={isDrawTab ? { color: isVeryDarkColor(drawColor) ? '#e4e4e7' : drawColor } : undefined}
                                onClick={() => {
                                    setActiveTab(id);
                                    setEyedropperActive(false);
                                    if (id !== 'text') {
                                        setTextInputOpen(false);
                                        setPendingTextPos(null);
                                    }
                                }}
                                title={title}
                                aria-label={title}
                            >
                                <IconComp size={20} strokeWidth={2} />
                            </button>
                        );
                    })}
                </nav>
            </footer>

            {/* Reset Confirmation Dialog */}
            {confirmResetOpen && (
                <div
                    className="pe-confirm-backdrop"
                    onClick={() => setConfirmResetOpen(false)}
                >
                    <div
                        className="pe-confirm-card"
                        role="alertdialog"
                        aria-modal="true"
                        aria-labelledby="pe-reset-title"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <h4 id="pe-reset-title" className="pe-confirm-title">
                            Düzenlemeleri Sıfırla
                        </h4>
                        <p className="pe-confirm-desc">
                            Yapılan tüm kırpma, çizim, metin ve efekt değişiklikleri kaldırılacak. Devam etmek istiyor musunuz?
                        </p>
                        <div className="pe-confirm-actions">
                            <button
                                type="button"
                                className="pe-confirm-cancel"
                                onClick={() => setConfirmResetOpen(false)}
                            >
                                Vazgeç
                            </button>
                            <button
                                type="button"
                                className="pe-confirm-ok"
                                onClick={handleConfirmReset}
                            >
                                Sıfırla
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );

    if (typeof document !== 'undefined' && document.body) {
        return createPortal(modalContent, document.body);
    }
    return modalContent;
};

export default PhotoEditorModal;
