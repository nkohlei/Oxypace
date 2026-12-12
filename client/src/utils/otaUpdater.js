import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import axios from 'axios';

// Use Capacitor's built-in native plugin bridge directly so Netlify's
// isolated /client web build does not depend on root-installed
// @capgo/capacitor-updater (which remains in root package.json for Android).
const CapacitorUpdater = registerPlugin('CapacitorUpdater');

export const CURRENT_OTA_VERSION = '2.6.8-ota.17';

let otaInitialized = false;
let otaDownloadInFlight = false;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function localizeOtaError(raw) {
    const msg = String(raw || '').toLowerCase();
    if (!msg) return 'Güncelleme indirilemedi. İnternet bağlantınızı kontrol edip tekrar deneyin.';
    if (msg.includes('checksum')) {
        return 'İndirilen paket doğrulanamadı. Lütfen tekrar deneyin.';
    }
    if (msg.includes('timeout') || msg.includes('timed out') || msg.includes('econnreset')) {
        return 'Bağlantı zaman aşımına uğradı. Daha stabil bir ağda tekrar deneyin.';
    }
    if (msg.includes('failed to download') || msg.includes('network') || msg.includes('unable to resolve host')) {
        return 'Güncelleme paketi indirilemedi. Bağlantınızı kontrol edip tekrar deneyin.';
    }
    if (msg.includes('space') || msg.includes('enospc')) {
        return 'Cihazda yeterli depolama alanı yok.';
    }
    return 'Güncelleme sırasında bir sorun oluştu. Lütfen tekrar deneyin.';
}

async function getActiveBundleInfo() {
    if (!Capacitor.isNativePlatform()) {
        return { version: CURRENT_OTA_VERSION, isOtaBundle: false };
    }
    try {
        const state = await CapacitorUpdater.current().catch(() => null);
        const activeId = state?.bundle?.id;
        const activeVer = state?.bundle?.version;
        if (activeId && activeId !== 'builtin' && activeVer && activeVer !== 'builtin') {
            return { version: String(activeVer), isOtaBundle: true };
        }
    } catch (_) {}
    return { version: CURRENT_OTA_VERSION, isOtaBundle: false };
}

export async function getActiveOtaVersion() {
    if (!Capacitor.isNativePlatform()) return null;
    const info = await getActiveBundleInfo();
    return info.version;
}

export async function getVersionSummary() {
    if (!Capacitor.isNativePlatform()) {
        return {
            platform: 'web',
            appVersion: '2.6.7',
            versionCode: 0,
            otaVersion: CURRENT_OTA_VERSION,
            isOtaBundle: false,
        };
    }
    const [appInfo, bundleInfo] = await Promise.all([
        CapacitorApp.getInfo().catch(() => null),
        getActiveBundleInfo(),
    ]);
    return {
        platform: 'android',
        appVersion: appInfo?.version || '2.6.7',
        versionCode: appInfo?.build ? parseInt(appInfo.build, 10) : 268,
        otaVersion: bundleInfo.version,
        isOtaBundle: bundleInfo.isOtaBundle,
    };
}

/**
 * Read-only availability check for the Settings -> Sürüm Bilgisi page.
 * Does NOT download or force-apply anything; reports whether a newer OTA or APK exists.
 */
export async function checkOtaAvailability() {
    const summary = await getVersionSummary();
    try {
        const { data } = await axios.get('/api/app/version', { timeout: 10000 });
        const latestAppVersion = data?.latestVersion || summary.appVersion;
        const latestOtaVersion = data?.otaVersion || summary.otaVersion;
        const minNativeCode = Number(data?.otaMinNativeVersionCode || 0);
        const minSupportedNative = Number(data?.minSupportedVersionCode || 0);
        const currentNativeCode = Number(summary.versionCode || 0);

        const isNative = Capacitor.isNativePlatform();
        const hasApkUpdate = Boolean(
            isNative && currentNativeCode > 0 && (currentNativeCode < minSupportedNative || (minNativeCode > 0 && currentNativeCode < minNativeCode))
        );
        const hasOtaUpdate = Boolean(
            isNative &&
            !hasApkUpdate &&
            data?.otaVersion &&
            data?.otaBundleUrl &&
            String(data.otaVersion) !== String(summary.otaVersion)
        );

        return {
            ...summary,
            checked: true,
            latestAppVersion,
            latestOtaVersion,
            hasOtaUpdate,
            hasApkUpdate,
            downloadUrl: data?.downloadUrl || 'https://api.oxypace.com.tr/downloads/oxypace.apk',
            changelog: data?.changelog || '',
        };
    } catch (_) {
        return {
            ...summary,
            checked: false,
            latestAppVersion: summary.appVersion,
            latestOtaVersion: summary.otaVersion,
            hasOtaUpdate: false,
            hasApkUpdate: false,
            downloadUrl: 'https://api.oxypace.com.tr/downloads/oxypace.apk',
            changelog: '',
        };
    }
}

function showOtaUpdatedToast(versionText) {
    if (typeof document === 'undefined' || !versionText) return;
    try {
        const existing = document.getElementById('oxypace-ota-toast');
        if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

        const el = document.createElement('div');
        el.id = 'oxypace-ota-toast';
        el.textContent = `Oxypace güncellendi (v${versionText})`;
        Object.assign(el.style, {
            position: 'fixed',
            top: 'max(18px, env(safe-area-inset-top, 18px))',
            left: '50%',
            transform: 'translateX(-50%) translateY(-16px)',
            background: 'rgba(18, 20, 26, 0.94)',
            color: '#f8fafc',
            border: '1px solid rgba(255, 255, 255, 0.22)',
            borderRadius: '999px',
            padding: '10px 18px',
            fontSize: '13px',
            fontWeight: '600',
            letterSpacing: '0.01em',
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.45)',
            backdropFilter: 'blur(10px)',
            zIndex: '999999',
            opacity: '0',
            transition: 'opacity 0.25s ease, transform 0.25s ease',
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
        });
        document.body.appendChild(el);
        requestAnimationFrame(() => {
            el.style.opacity = '1';
            el.style.transform = 'translateX(-50%) translateY(0)';
        });
        setTimeout(() => {
            el.style.opacity = '0';
            el.style.transform = 'translateX(-50%) translateY(-12px)';
            setTimeout(() => {
                if (el.parentNode) el.parentNode.removeChild(el);
            }, 300);
        }, 4200);
    } catch (_) {}
}

async function reportOtaVersionToServer(otaVersion) {
    try {
        const authToken = localStorage.getItem('token');
        if (!authToken || !otaVersion) return;
        const appInfo = await CapacitorApp.getInfo().catch(() => null);
        await axios.post(
            '/api/users/sync-version',
            {
                appVersion: appInfo?.version || '2.6.7',
                versionCode: appInfo?.build ? parseInt(appInfo.build, 10) : 268,
                platform: 'android',
                otaVersion: String(otaVersion),
            },
            { headers: { Authorization: `Bearer ${authToken}` } }
        );
    } catch (_) {}
}

async function cleanupFailedBundlesForVersion(targetVersion) {
    try {
        const listRes = await CapacitorUpdater.list().catch(() => null);
        const bundles = Array.isArray(listRes?.bundles) ? listRes.bundles : [];
        for (const b of bundles) {
            if (
                b?.id &&
                b.id !== 'builtin' &&
                (b.status === 'error' || (String(b?.version || '') === String(targetVersion) && b.status !== 'success' && b.status !== 'pending' && b.status !== 'downloading'))
            ) {
                await CapacitorUpdater.delete({ id: b.id }).catch(() => {});
            }
        }
    } catch (_) {}
}

async function waitForInFlightNativeDownload(targetVersion, onProgress) {
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
        await sleep(1200);
        const listRes = await CapacitorUpdater.list().catch(() => null);
        const bundles = Array.isArray(listRes?.bundles) ? listRes.bundles : [];
        const matched = bundles.find((b) => String(b?.version || '') === String(targetVersion));
        if (!matched) return null;
        if (matched.status === 'success' || matched.status === 'pending') {
            if (onProgress) onProgress(100);
            return matched;
        }
        if (matched.status === 'error') {
            await CapacitorUpdater.delete({ id: matched.id }).catch(() => {});
            return null;
        }
    }
    return null;
}

/**
 * Interactive OTA download with live percentage callbacks, automatic retry,
 * stale-bundle cleanup, and non-disruptive completion (returns ready bundle
 * so the UI can display a minimal restart confirmation modal).
 */
export async function downloadOtaUpdate({ onProgress } = {}) {
    if (!Capacitor.isNativePlatform()) {
        return { status: 'skipped', message: 'Yalnızca Android uygulamasında desteklenir.' };
    }
    if (otaDownloadInFlight) {
        return { status: 'downloading', message: 'İndirme zaten devam ediyor...' };
    }

    otaDownloadInFlight = true;
    let progressHandle = null;
    let highestProgress = 0;

    const emitProgress = (val, { forceReset = false } = {}) => {
        const clamped = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
        if (forceReset) {
            highestProgress = clamped;
        } else if (clamped < highestProgress) {
            // Strictly monotonic: never jump backwards (e.g. 70% -> 20% during native phase handoff)
            return;
        } else {
            highestProgress = clamped;
        }
        if (typeof onProgress === 'function') {
            try {
                onProgress(highestProgress);
            } catch (_) {}
        }
    };

    try {
        emitProgress(1, { forceReset: true });

        try {
            progressHandle = await CapacitorUpdater.addListener('download', (evt) => {
                if (evt && typeof evt.percent === 'number') {
                    // Cap native intermediate ticks at 98 until download() fully resolves to 100%
                    const bounded = Math.min(98, Math.max(1, Math.round(evt.percent)));
                    emitProgress(bounded);
                }
            });
        } catch (_) {}

        const [{ data }, appInfo, currentOtaVer, listRes] = await Promise.all([
            axios.get('/api/app/version', { timeout: 12000 }),
            CapacitorApp.getInfo().catch(() => null),
            getActiveOtaVersion(),
            CapacitorUpdater.list().catch(() => null),
        ]);

        if (!data?.otaVersion || !data?.otaBundleUrl) {
            return { status: 'up_to_date', version: currentOtaVer };
        }

        const nativeVerCode = Number(appInfo?.build || 268);
        const minNativeCode = Number(data.otaMinNativeVersionCode || 268);
        const minSupportedNative = Number(data.minSupportedVersionCode || 0);

        if (nativeVerCode < minNativeCode || nativeVerCode < minSupportedNative) {
            return { status: 'apk_required', message: 'Bu güncelleme için yeni APK sürümü gerekiyor.' };
        }

        const targetVersion = String(data.otaVersion);
        if (targetVersion === String(currentOtaVer)) {
            return { status: 'up_to_date', version: currentOtaVer };
        }

        const existingBundles = Array.isArray(listRes?.bundles) ? listRes.bundles : [];
        const matchedBundle = existingBundles.find((b) => String(b?.version || '') === targetVersion);

        let targetBundle = null;
        if (matchedBundle && (matchedBundle.status === 'success' || matchedBundle.status === 'pending')) {
            emitProgress(100);
            targetBundle = matchedBundle;
        } else if (matchedBundle && matchedBundle.status === 'downloading') {
            targetBundle = await waitForInFlightNativeDownload(targetVersion, emitProgress);
        }

        if (!targetBundle) {
            if (!data.otaChecksum) {
                return { status: 'error', message: 'Güncelleme doğrulama bilgisi alınamadı. Lütfen tekrar deneyin.' };
            }

            let lastErr = null;
            const maxAttempts = 3;

            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                await cleanupFailedBundlesForVersion(targetVersion);
                const sep = data.otaBundleUrl.includes('?') ? '&' : '?';
                const downloadUrl = attempt === 1
                    ? data.otaBundleUrl
                    : `${data.otaBundleUrl}${sep}v=${encodeURIComponent(targetVersion)}&try=${attempt}`;

                try {
                    const downloaded = await CapacitorUpdater.download({
                        url: downloadUrl,
                        version: targetVersion,
                        checksum: String(data.otaChecksum),
                    });
                    if (downloaded?.id && downloaded.status !== 'error') {
                        targetBundle = downloaded;
                        emitProgress(100);
                        break;
                    }
                    lastErr = new Error('Download returned error status');
                } catch (err) {
                    lastErr = err;
                    console.warn(`[OTA] Attempt ${attempt}/${maxAttempts} failed:`, err?.message || err);
                    if (attempt < maxAttempts) {
                        await sleep(1500 * attempt);
                    }
                }
            }

            if (!targetBundle) {
                return { status: 'error', message: localizeOtaError(lastErr?.message || lastErr) };
            }
        }

        localStorage.setItem('oxypace_ota_version', targetVersion);
        await reportOtaVersionToServer(targetVersion);

        return {
            status: 'ready',
            bundle: targetBundle,
            version: targetVersion,
        };
    } catch (err) {
        console.warn('[OTA] Download error:', err?.message || err);
        return { status: 'error', message: localizeOtaError(err?.message || err) };
    } finally {
        if (progressHandle && typeof progressHandle.remove === 'function') {
            try {
                await progressHandle.remove();
            } catch (_) {}
        }
        otaDownloadInFlight = false;
    }
}

export async function applyReadyOtaBundle(bundle, version) {
    if (!Capacitor.isNativePlatform() || !bundle?.id) return false;
    try {
        if (version) {
            localStorage.setItem('oxypace_pending_ota_toast', String(version));
            localStorage.setItem('oxypace_ota_version', String(version));
        }
        await CapacitorUpdater.set(bundle);
        return true;
    } catch (err) {
        console.warn('[OTA] Failed to apply bundle:', err?.message || err);
        return false;
    }
}

export async function deferReadyOtaBundle(bundle, version) {
    if (!Capacitor.isNativePlatform() || !bundle?.id) return false;
    try {
        if (version) {
            localStorage.setItem('oxypace_pending_ota_toast', String(version));
        }
        await CapacitorUpdater.next(bundle);
        return true;
    } catch (err) {
        console.warn('[OTA] Failed to queue bundle for next launch:', err?.message || err);
        return false;
    }
}

// Backwards-compatible alias
export async function checkAndApplyOtaUpdate(force = false, options = {}) {
    return downloadOtaUpdate(options);
}

/**
 * Self-hosted OTA bootstrapper using @capgo/capacitor-updater.
 * Calls notifyAppReady() unconditionally on native boot to confirm bundle
 * health and prevent rollback. Does NOT force-download or force-reload
 * unexpectedly during active user sessions.
 */
export async function initOtaUpdater() {
    if (!Capacitor.isNativePlatform() || otaInitialized) return;
    otaInitialized = true;

    try {
        await CapacitorUpdater.notifyAppReady();
    } catch (err) {
        console.warn('[OTA] notifyAppReady error:', err?.message || err);
    }

    try {
        const bundleInfo = await getActiveBundleInfo();
        if (bundleInfo?.version) {
            localStorage.setItem('oxypace_ota_version', String(bundleInfo.version));
            setTimeout(() => reportOtaVersionToServer(bundleInfo.version), 3200);

            const pendingToast = localStorage.getItem('oxypace_pending_ota_toast');
            const lastSeenOta = localStorage.getItem('oxypace_last_seen_ota');
            if (
                pendingToast === bundleInfo.version ||
                (bundleInfo.isOtaBundle && lastSeenOta !== bundleInfo.version)
            ) {
                localStorage.removeItem('oxypace_pending_ota_toast');
                localStorage.setItem('oxypace_last_seen_ota', bundleInfo.version);
                setTimeout(() => showOtaUpdatedToast(bundleInfo.version), 900);
            } else if (!bundleInfo.isOtaBundle) {
                localStorage.setItem('oxypace_last_seen_ota', bundleInfo.version);
            }
        }
    } catch (_) {}
}
