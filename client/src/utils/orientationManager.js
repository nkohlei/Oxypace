import { Capacitor, registerPlugin } from '@capacitor/core';
import { StatusBar } from '@capacitor/status-bar';

const NativeOrientation = Capacitor.isNativePlatform()
    ? registerPlugin('ScreenOrientationManager')
    : null;

const NativeSystemBars = Capacitor.isNativePlatform()
    ? registerPlugin('SystemBarManager')
    : null;

const getNativePlugin = () =>
    NativeOrientation || Capacitor.Plugins?.ScreenOrientationManager || null;

const getSystemBarsPlugin = () =>
    NativeSystemBars || Capacitor.Plugins?.SystemBarManager || null;

/**
 * Toggles true native Android immersive fullscreen (hides BOTH status bar & navigation bar
 * with transient swipe behavior so top status bar never gets stuck during landscape movies).
 */
export const setNativeImmersiveFullscreen = async (enabled) => {
    if (!Capacitor.isNativePlatform()) return;
    const sysBars = getSystemBarsPlugin();
    try {
        if (enabled) {
            await StatusBar.hide().catch(() => {});
        } else {
            await StatusBar.show().catch(() => {});
        }
    } catch (_) {}
    if (sysBars?.setImmersiveFullscreen) {
        try {
            await sysBars.setImmersiveFullscreen({ enabled: Boolean(enabled) });
        } catch (_) {}
    }
};

/**
 * Strictly locks the screen back to portrait mode on native mobile apps
 * (and unlocks / locks portrait on mobile browsers).
 */
export const lockPortrait = async () => {
    if (Capacitor.isNativePlatform()) {
        const plugin = getNativePlugin();
        if (plugin?.setOrientation) {
            try {
                await plugin.setOrientation({ orientation: 'portrait' });
            } catch (_) {}
        }
    }
    if (typeof window !== 'undefined' && window.screen?.orientation) {
        try {
            if (window.screen.orientation.lock) {
                await window.screen.orientation.lock('portrait').catch(() => {});
            } else if (window.screen.orientation.unlock) {
                window.screen.orientation.unlock();
            }
        } catch (_) {}
    }
};

/**
 * Allows/locks landscape ONLY for Live Room WatchParty fullscreen movie playback.
 */
export const lockWatchPartyLandscape = async () => {
    if (Capacitor.isNativePlatform()) {
        const plugin = getNativePlugin();
        if (plugin?.setOrientation) {
            try {
                await plugin.setOrientation({ orientation: 'landscape' });
                return true;
            } catch (_) {}
        }
    }
    if (typeof window !== 'undefined' && window.screen?.orientation?.lock) {
        try {
            await window.screen.orientation.lock('landscape').catch(() => {});
            return true;
        } catch (_) {}
    }
    return false;
};

/**
 * Toggles orientation strictly inside WatchParty fullscreen mode.
 * Returns the resulting orientation string ('landscape' | 'portrait').
 */
export const toggleWatchPartyOrientation = async (currentlyLandscape = false) => {
    if (Capacitor.isNativePlatform()) {
        const plugin = getNativePlugin();
        if (plugin?.toggleOrientation) {
            try {
                const res = await plugin.toggleOrientation();
                if (res?.orientation === 'landscape' || res?.orientation === 'portrait') {
                    return res.orientation;
                }
                return currentlyLandscape ? 'portrait' : 'landscape';
            } catch (_) {}
        }
    }
    if (typeof window !== 'undefined' && window.screen?.orientation) {
        const isLand = window.screen.orientation.type?.includes('landscape') || currentlyLandscape;
        if (isLand) {
            await lockPortrait();
            return 'portrait';
        }
        await lockWatchPartyLandscape();
        return 'landscape';
    }
    return currentlyLandscape ? 'portrait' : 'landscape';
};
