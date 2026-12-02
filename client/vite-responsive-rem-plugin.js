import postcss from 'postcss';

const TYPOGRAPHY_PROPS = new Set([
    'font-size',
    'line-height',
    'letter-spacing',
]);

const SPACING_PROPS = new Set([
    'padding',
    'padding-top',
    'padding-right',
    'padding-bottom',
    'padding-left',
    'padding-inline',
    'padding-block',
    'margin',
    'margin-top',
    'margin-right',
    'margin-bottom',
    'margin-left',
    'margin-inline',
    'margin-block',
    'gap',
    'row-gap',
    'column-gap',
]);

const DIMENSION_PROPS = new Set([
    'width',
    'height',
    'min-width',
    'min-height',
    'flex-basis',
]);

const OFFSET_PROPS = new Set([
    'top',
    'right',
    'bottom',
    'left',
    'inset',
]);

const RADIUS_PROPS = new Set([
    'border-radius',
    'border-top-left-radius',
    'border-top-right-radius',
    'border-bottom-left-radius',
    'border-bottom-right-radius',
]);

const PX_REGEX = /(?<![\w.-])(-?\d*\.?\d+)px\b/gi;

function isInsideKeyframes(node) {
    let cur = node.parent;
    while (cur) {
        if (cur.type === 'atrule' && /keyframes$/i.test(cur.name)) {
            return true;
        }
        cur = cur.parent;
    }
    return false;
}

function shouldConvertPx(prop, absVal) {
    if (TYPOGRAPHY_PROPS.has(prop)) {
        return absVal > 0 && absVal <= 200;
    }
    if (SPACING_PROPS.has(prop)) {
        return absVal >= 3 && absVal <= 180;
    }
    if (DIMENSION_PROPS.has(prop)) {
        return absVal >= 4 && absVal <= 160;
    }
    if (prop === 'max-height') {
        return absVal >= 16 && absVal <= 120;
    }
    if (OFFSET_PROPS.has(prop)) {
        return absVal >= 3 && absVal <= 120;
    }
    if (RADIUS_PROPS.has(prop)) {
        return absVal >= 4 && absVal <= 48;
    }
    return false;
}

function convertCssPxToRem(cssSource) {
    const root = postcss.parse(cssSource);
    let convertedCount = 0;

    root.walkDecls((decl) => {
        const prop = decl.prop.toLowerCase();
        if (
            !TYPOGRAPHY_PROPS.has(prop) &&
            !SPACING_PROPS.has(prop) &&
            !DIMENSION_PROPS.has(prop) &&
            !OFFSET_PROPS.has(prop) &&
            !RADIUS_PROPS.has(prop) &&
            prop !== 'max-height'
        ) {
            return;
        }

        if (!decl.value || !decl.value.includes('px')) return;
        if (decl.value.includes('url(') || decl.value.includes('data:')) return;
        if (isInsideKeyframes(decl)) return;

        const selector = decl.parent?.type === 'rule' ? decl.parent.selector || '' : '';
        if (
            selector.includes('admin-forced-desktop-mode') ||
            selector.includes('desktop-mode-floating-bar')
        ) {
            return;
        }

        // Preserve root html base font-size calculation (`calc(16px * var(--oxypace-font-scale, 1))`)
        if (
            prop === 'font-size' &&
            (selector === 'html' ||
                selector === ':root' ||
                selector.includes('data-font-scaled') ||
                decl.value.includes('--oxypace-font-scale'))
        ) {
            return;
        }

        const nextValue = decl.value.replace(PX_REGEX, (fullMatch, numStr) => {
            const num = parseFloat(numStr);
            if (!Number.isFinite(num)) return fullMatch;
            const absVal = Math.abs(num);
            if (!shouldConvertPx(prop, absVal)) return fullMatch;
            convertedCount++;
            const remVal = Number((num / 16).toFixed(4));
            return `${remVal}rem`;
        });

        if (nextValue !== decl.value) {
            decl.value = nextValue;
        }
    });

    if (convertedCount === 0) return cssSource;
    return root.toString();
}

export function oxypaceResponsiveRemPlugin() {
    return {
        name: 'oxypace-responsive-rem',
        apply: 'build',
        enforce: 'post',
        generateBundle(_options, bundle) {
            for (const [fileName, chunk] of Object.entries(bundle)) {
                if (chunk.type === 'asset' && fileName.endsWith('.css') && typeof chunk.source === 'string') {
                    try {
                        chunk.source = convertCssPxToRem(chunk.source);
                    } catch (err) {
                        console.warn(`[oxypace-responsive-rem] Skipped ${fileName}: ${err.message}`);
                    }
                }
            }
        },
    };
}

export default oxypaceResponsiveRemPlugin;
