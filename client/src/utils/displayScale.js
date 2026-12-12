export const LEGACY_UI_SCALE_STORAGE_KEY = 'oxypace_ui_scale';
export const FONT_SCALE_STORAGE_KEY = 'oxypace_font_scale';

export const FONT_SCALE_OPTIONS = [
    { value: 0.85, layoutScale: 0.90, label: 'Çok Küçük', pct: '%85' },
    { value: 0.92, layoutScale: 0.95, label: 'Küçük', pct: '%92' },
    { value: 1.0,  layoutScale: 1.00, label: 'Varsayılan', pct: '%100' },
    { value: 1.1,  layoutScale: 1.06, label: 'Büyük', pct: '%110' },
];

function findOptionByScale(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) {
        return FONT_SCALE_OPTIONS[2];
    }
    // Clamp legacy 1.2 (%120) or higher cleanly to max 1.1 (%110)
    if (num >= 1.1) {
        return FONT_SCALE_OPTIONS[FONT_SCALE_OPTIONS.length - 1];
    }
    let closest = FONT_SCALE_OPTIONS[2];
    let minDiff = Infinity;
    for (const opt of FONT_SCALE_OPTIONS) {
        const d = Math.abs(opt.value - num);
        if (d < minDiff) {
            minDiff = d;
            closest = opt;
        }
    }
    return minDiff <= 0.04 ? closest : FONT_SCALE_OPTIONS[2];
}

export function getDisplayScaleSettings() {
    try {
        const fontRaw = localStorage.getItem(FONT_SCALE_STORAGE_KEY);
        const opt = fontRaw !== null ? findOptionByScale(fontRaw) : FONT_SCALE_OPTIONS[2];
        return {
            fontScale: opt.value,
            layoutScale: opt.layoutScale,
        };
    } catch (_) {
        return { fontScale: 1.0, layoutScale: 1.0 };
    }
}

/**
 * Measures whether Android System WebView OS textZoom (> 100%) is inflating
 * root `rem` sizing beyond expected bounds, and returns a safe compensation
 * factor so rem-converted headers/bars/sidebars never overflow or collide.
 */
function measureOsTextZoomCompensation() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return 1;
    try {
        const root = document.documentElement;
        if (!root) return 1;
        const vw = window.innerWidth || 0;
        const expectedBasePx = vw <= 375 ? 14 : vw <= 768 ? 15 : 17;
        const computedPx = parseFloat(window.getComputedStyle(root).fontSize || '0');
        if (!Number.isFinite(computedPx) || computedPx <= 0) return 1;
        // Only compensate when OS textZoom clearly inflates root font-size above +8%
        const ratio = computedPx / expectedBasePx;
        if (ratio > 1.08 && ratio < 2.2) {
            return Number((1 / ratio).toFixed(3));
        }
    } catch (_) {}
    return 1;
}

export function applyDisplayScale({ fontScale } = {}) {
    const current = getDisplayScaleSettings();
    const opt = fontScale !== undefined ? findOptionByScale(fontScale) : findOptionByScale(current.fontScale);

    try {
        localStorage.removeItem(LEGACY_UI_SCALE_STORAGE_KEY);
        localStorage.setItem(FONT_SCALE_STORAGE_KEY, String(opt.value));
    } catch (_) {}

    if (typeof document !== 'undefined') {
        const root = document.documentElement;
        const prevScale = root.style.getPropertyValue('--oxypace-font-scale');
        const isChanging = prevScale && prevScale !== String(opt.value);

        // Snap in 1 frame with zero transition lag when user switches text size
        if (isChanging) {
            root.classList.add('theme-switching');
        }

        root.removeAttribute('data-ui-scaled');
        root.style.removeProperty('--oxypace-ui-scale');
        root.style.removeProperty('zoom');

        // Measure OS textZoom cleanly before applying custom scale
        root.removeAttribute('data-font-scaled');
        const zoomComp = measureOsTextZoomCompensation();
        const effectiveScale = Number((opt.value * zoomComp).toFixed(3));

        root.style.setProperty('--oxypace-font-scale', String(effectiveScale));
        root.style.setProperty('--oxypace-layout-scale', String(opt.layoutScale));

        if (effectiveScale !== 1.0) {
            root.setAttribute('data-font-scaled', 'true');
        } else {
            root.removeAttribute('data-font-scaled');
        }

        if (isChanging && typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    root.classList.remove('theme-switching');
                });
            });
        }
    }

    return { fontScale: opt.value, layoutScale: opt.layoutScale };
}

export function resetDisplayScale() {
    return applyDisplayScale({ fontScale: 1.0 });
}

export function initDisplayScale() {
    const saved = getDisplayScaleSettings();
    return applyDisplayScale(saved);
}
