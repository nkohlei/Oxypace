export const LEGACY_UI_SCALE_STORAGE_KEY = 'oxypace_ui_scale';
export const FONT_SCALE_STORAGE_KEY = 'oxypace_font_scale';

export const FONT_SCALE_OPTIONS = [
    { value: 0.85, layoutScale: 0.90, label: 'Çok Küçük', pct: '%85' },
    { value: 0.92, layoutScale: 0.95, label: 'Küçük', pct: '%92' },
    { value: 1.0,  layoutScale: 1.00, label: 'Varsayılan', pct: '%100' },
    { value: 1.1,  layoutScale: 1.06, label: 'Büyük', pct: '%110' },
    { value: 1.2,  layoutScale: 1.12, label: 'Çok Büyük', pct: '%120' },
];

function findOptionByScale(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) {
        return FONT_SCALE_OPTIONS[2];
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
    return minDiff <= 0.03 ? closest : FONT_SCALE_OPTIONS[2];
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

export function applyDisplayScale({ fontScale } = {}) {
    const current = getDisplayScaleSettings();
    const opt = fontScale !== undefined ? findOptionByScale(fontScale) : findOptionByScale(current.fontScale);

    try {
        // Purge any legacy viewport-shrinking uiScale value from previous versions
        localStorage.removeItem(LEGACY_UI_SCALE_STORAGE_KEY);
        localStorage.setItem(FONT_SCALE_STORAGE_KEY, String(opt.value));
    } catch (_) {}

    if (typeof document !== 'undefined') {
        const root = document.documentElement;
        root.removeAttribute('data-ui-scaled');
        root.style.removeProperty('--oxypace-ui-scale');
        root.style.removeProperty('zoom');

        root.style.setProperty('--oxypace-font-scale', String(opt.value));
        root.style.setProperty('--oxypace-layout-scale', String(opt.layoutScale));

        if (opt.value !== 1.0) {
            root.setAttribute('data-font-scaled', 'true');
        } else {
            root.removeAttribute('data-font-scaled');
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
