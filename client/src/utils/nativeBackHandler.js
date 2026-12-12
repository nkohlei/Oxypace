/**
 * Centralized Native Android Back-Button Dispatcher
 *
 * Guarantees ONLY ONE `CapacitorApp.addListener('backButton')` exists app-wide (in App.jsx),
 * preventing duplicate back-press handling across pages while giving active pages/modals
 * deterministic priority before falling back to SPA history or clean Double-Back-to-Exit.
 */

const handlers = [];
let nextId = 1;
let exitToastTimer = null;

/**
 * Registers a back-button handler.
 * Handler should return `true` if it consumed the back press, or `false` to pass through.
 * Higher priority runs first.
 */
export const registerBackHandler = (fn, priority = 10) => {
    if (typeof fn !== 'function') return () => {};
    const entry = { id: nextId++, fn, priority };
    handlers.push(entry);
    handlers.sort((a, b) => b.priority - a.priority || b.id - a.id);

    return () => {
        const idx = handlers.findIndex((h) => h.id === entry.id);
        if (idx !== -1) handlers.splice(idx, 1);
    };
};

/**
 * Invokes registered handlers in descending priority order.
 * Returns `true` as soon as one handler consumes the event.
 */
export const dispatchRegisteredBackHandlers = (evt) => {
    const snapshot = [...handlers];
    for (let i = 0; i < snapshot.length; i++) {
        try {
            if (snapshot[i].fn(evt) === true) {
                return true;
            }
        } catch (err) {
            console.warn('[NativeBack] Handler error:', err);
        }
    }
    return false;
};

export const hideExitToast = () => {
    if (exitToastTimer) {
        clearTimeout(exitToastTimer);
        exitToastTimer = null;
    }
    if (typeof document === 'undefined') return;
    const existing = document.getElementById('oxypace-exit-toast');
    if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
    }
};

/**
 * Shows a subtle Oxypace-styled bottom pill toast for Double-Back-to-Exit.
 */
export const showExitToast = (message = 'Çıkmak için geri tuşuna tekrar basın', durationMs = 2200) => {
    if (typeof document === 'undefined') return;
    hideExitToast();

    const isLight =
        document.documentElement.getAttribute('data-theme') === 'light' ||
        document.body.getAttribute('data-theme') === 'light';

    const el = document.createElement('div');
    el.id = 'oxypace-exit-toast';
    el.textContent = message;
    Object.assign(el.style, {
        position: 'fixed',
        left: '50%',
        bottom: 'calc(28px + var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)))',
        transform: 'translateX(-50%) translateY(8px)',
        background: isLight ? 'rgba(15, 23, 42, 0.94)' : 'rgba(24, 24, 28, 0.96)',
        color: '#f8fafc',
        border: '1px solid rgba(255, 255, 255, 0.14)',
        borderRadius: '999px',
        padding: '10px 18px',
        fontSize: '13px',
        fontWeight: '600',
        letterSpacing: '0.01em',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.38)',
        zIndex: '2147483640',
        opacity: '0',
        transition: 'opacity 0.16s ease, transform 0.16s ease',
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
        maxWidth: 'calc(100vw - 32px)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
    });

    document.body.appendChild(el);
    requestAnimationFrame(() => {
        el.style.opacity = '1';
        el.style.transform = 'translateX(-50%) translateY(0)';
    });

    exitToastTimer = setTimeout(() => {
        el.style.opacity = '0';
        el.style.transform = 'translateX(-50%) translateY(6px)';
        setTimeout(() => {
            if (el.parentNode) el.parentNode.removeChild(el);
        }, 180);
        exitToastTimer = null;
    }, durationMs);
};
