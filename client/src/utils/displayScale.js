export const UI_SCALE_STORAGE_KEY = 'oxypace_ui_scale';
export const FONT_SCALE_STORAGE_KEY = 'oxypace_font_scale';

export const UI_SCALE_OPTIONS = [
    { value: 0.88, label: 'Küçük', pct: '%88' },
    { value: 0.94, label: 'Kompakt', pct: '%94' },
    { value: 1.0, label: 'Varsayılan', pct: '%100' },
    { value: 1.06, label: 'Büyük', pct: '%106' },
    { value: 1.12, label: 'Çok Büyük', pct: '%112' },
];

export const FONT_SCALE_OPTIONS = [
    { value: 0.85, label: 'Çok Küçük', pct: '%85' },
    { value: 0.92, label: 'Küçük', pct: '%92' },
    { value: 1.0, label: 'Varsayılan', pct: '%100' },
    { value: 1.1, label: 'Büyük', pct: '%110' },
    { value: 1.2, label: 'Çok Büyük', pct: '%120' },
];

function sanitizeScale(val, allowedValues, fallback = 1.0) {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    let closest = fallback;
    let minDiff = Infinity;
    for (const opt of allowedValues) {
        const d = Math.abs(opt.value - num);
        if (d < minDiff) {
            minDiff = d;
            closest = opt.value;
        }
    }
    return minDiff <= 0.03 ? closest : fallback;
}

export function getDisplayScaleSettings() {
    try {
        const uiRaw = localStorage.getItem(UI_SCALE_STORAGE_KEY);
        const fontRaw = localStorage.getItem(FONT_SCALE_STORAGE_KEY);
        return {
            uiScale: uiRaw !== null ? sanitizeScale(uiRaw, UI_SCALE_OPTIONS, 1.0) : 1.0,
            fontScale: fontRaw !== null ? sanitizeScale(fontRaw, FONT_SCALE_OPTIONS, 1.0) : 1.0,
        };
    } catch (_) {
        return { uiScale: 1.0, fontScale: 1.0 };
    }
}

export function applyDisplayScale({ uiScale, fontScale } = {}) {
    const current = getDisplayScaleSettings();
    const nextUi = uiScale !== undefined ? sanitizeScale(uiScale, UI_SCALE_OPTIONS, 1.0) : current.uiScale;
    const nextFont = fontScale !== undefined ? sanitizeScale(fontScale, FONT_SCALE_OPTIONS, 1.0) : current.fontScale;

    try {
        localStorage.setItem(UI_SCALE_STORAGE_KEY, String(nextUi));
        localStorage.setItem(FONT_SCALE_STORAGE_KEY, String(nextFont));
    } catch (_) {}

    if (typeof document !== 'undefined') {
        const root = document.documentElement;
        root.style.setProperty('--oxypace-ui-scale', String(nextUi));
        root.style.setProperty('--oxypace-font-scale', String(nextFont));

        if (nextUi !== 1.0) {
            root.setAttribute('data-ui-scaled', 'true');
        } else {
            root.removeAttribute('data-ui-scaled');
        }

        if (nextFont !== 1.0) {
            root.setAttribute('data-font-scaled', 'true');
        } else {
            root.removeAttribute('data-font-scaled');
        }
    }

    return { uiScale: nextUi, fontScale: nextFont };
}

export function resetDisplayScale() {
    return applyDisplayScale({ uiScale: 1.0, fontScale: 1.0 });
}

export function initDisplayScale() {
    const saved = getDisplayScaleSettings();
    return applyDisplayScale(saved);
}
