import { Capacitor, registerPlugin } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { LocalNotifications } from '@capacitor/local-notifications';
import axios from 'axios';
import { getImageUrl } from './imageUtils';

const Downloader = registerPlugin('Downloader');

/**
 * Adaptive Smooth Progress Counter
 * Ensures progress numbers increment strictly 1% by 1% (1, 2, 3... 100).
 * Dynamically adjusts interval speed (fast download = tiny delay per step, slow download = larger delay per step).
 */
export class AdaptiveProgressCounter {
    constructor(onStep, onComplete) {
        this.current = 0;
        this.target = 0;
        this.onStep = onStep;
        this.onComplete = onComplete;
        this.timer = null;
        this.isFinished = false;
    }

    setTarget(targetPercent) {
        const rounded = Math.min(100, Math.max(this.current, Math.round(targetPercent)));
        if (rounded > this.target) {
            this.target = rounded;
        }
        if (!this.timer) {
            this.step();
        }
    }

    step = () => {
        if (this.current < this.target) {
            this.current += 1;
            if (this.onStep) this.onStep(this.current);

            if (this.current >= 100) {
                if (this.onComplete) this.onComplete();
                this.timer = null;
                return;
            }

            // Calculate adaptive step delay based on distance to actual target
            const distance = this.target - this.current;
            let delay = 30;
            if (distance > 25) {
                delay = 6;   // Super fast (6ms per 1%)
            } else if (distance > 15) {
                delay = 12;  // Fast (12ms per 1%)
            } else if (distance > 8) {
                delay = 24;  // Medium-fast (24ms per 1%)
            } else if (distance > 3) {
                delay = 45;  // Medium (45ms per 1%)
            } else {
                delay = 75;  // Gentle pacing (75ms per 1%)
            }

            this.timer = setTimeout(this.step, delay);
        } else if (this.current < 100 && !this.isFinished) {
            // Trickle smoothly by 1% while waiting for next download progress event
            const trickleLimit = Math.min(99, this.target + 2);
            if (this.current < trickleLimit) {
                this.current += 1;
                if (this.onStep) this.onStep(this.current);
                this.timer = setTimeout(this.step, 150);
            } else {
                this.timer = setTimeout(this.step, 100);
            }
        } else if (this.current < 100 && this.isFinished) {
            // Download completed; finish remaining steps 1-by-1 to 100%
            this.current += 1;
            if (this.onStep) this.onStep(this.current);

            if (this.current >= 100) {
                if (this.onComplete) this.onComplete();
                this.timer = null;
            } else {
                this.timer = setTimeout(this.step, 15);
            }
        } else {
            if (this.current >= 100 && this.onComplete) {
                this.onComplete();
            }
            this.timer = null;
        }
    };

    finish() {
        if (this.isCancelled) return;
        this.isFinished = true;
        this.target = 100;
        if (!this.timer) {
            this.step();
        }
    }

    cancel() {
        this.isCancelled = true;
        this.isFinished = true;
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }
}

/**
 * Creates live glassmorphic download progress toast UI at top of screen with right-aligned Cancel button
 */

const createDownloadProgressToast = (filename, onCancel) => {
    const existing = document.getElementById('oxypace-download-toast');
    if (existing && document.body.contains(existing)) {
        document.body.removeChild(existing);
    }

    const toast = document.createElement('div');
    toast.id = 'oxypace-download-toast';
    toast.className = 'top-download-toast-modern';

    const safeFilename = String(filename || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    toast.innerHTML = `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px;">
            <div style="display:flex; align-items:center; gap:8px; overflow:hidden; flex:1; min-width:0;">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#e4e4e7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                <span id="dl-filename" style="font-weight:600; font-size:12.5px; color:#f4f4f5; text-overflow:ellipsis; overflow:hidden; white-space:nowrap;">${safeFilename}</span>
            </div>
            <div style="display:flex; align-items:center; gap:8px; flex-shrink:0;">
                <span id="dl-percent" style="font-family:monospace; font-weight:600; font-size:12px; color:#ffffff;">%0</span>
                <button id="dl-cancel-btn" type="button" aria-label="İndirmeyi iptal et" style="display:inline-flex; align-items:center; justify-content:center; min-height:28px; min-width:50px; padding:4px 11px; border-radius:6px; border:1px solid rgba(255,255,255,0.22); background:rgba(255,255,255,0.1); color:#f4f4f5; font-size:11.5px; font-weight:700; cursor:pointer; line-height:1.2; touch-action:manipulation; pointer-events:auto; position:relative; z-index:5;">İptal</button>
            </div>
        </div>
        <div style="width:100%; height:4px; background:#27272a; border-radius:4px; overflow:hidden; position:relative;">
            <div id="dl-bar" style="width:0%; height:100%; background:#ffffff; border-radius:4px; transition:width 0.05s linear;"></div>
        </div>
        <div id="dl-status" style="font-size:11px; color:#a1a1aa; margin-top:6px; text-align:left;">İndirme başlatılıyor...</div>
    `;

    Object.assign(toast.style, {
        position: 'fixed',
        top: 'max(64px, calc(env(safe-area-inset-top, 0px) + 54px))',
        left: '50%',
        transform: 'translateX(-50%) translateY(-160px)',
        background: '#18181b',
        color: '#ffffff',
        padding: '12px 14px',
        borderRadius: '12px',
        width: 'calc(100% - 28px)',
        maxWidth: '360px',
        zIndex: '9999999',
        boxShadow: '0 12px 28px rgba(0,0,0,0.7)',
        border: '1px solid #27272a',
        boxSizing: 'border-box',
        transition: 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.3s ease',
        opacity: '0'
    });

    document.body.appendChild(toast);

    requestAnimationFrame(() => {
        toast.style.transform = 'translateX(-50%) translateY(0)';
        toast.style.opacity = '1';
    });

    const percentEl = toast.querySelector('#dl-percent');
    const barEl = toast.querySelector('#dl-bar');
    const statusEl = toast.querySelector('#dl-status');
    const cancelBtn = toast.querySelector('#dl-cancel-btn');

    const dismissToast = (delayMs = 1400) => {
        setTimeout(() => {
            toast.style.transform = 'translateX(-50%) translateY(-160px)';
            toast.style.opacity = '0';
            setTimeout(() => {
                if (document.body.contains(toast)) {
                    document.body.removeChild(toast);
                }
            }, 300);
        }, delayMs);
    };

    if (cancelBtn) {
        let cancelTriggered = false;
        const triggerCancel = (e) => {
            if (cancelTriggered) return;
            cancelTriggered = true;
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }
            cancelBtn.disabled = true;
            cancelBtn.style.opacity = '0.5';
            if (typeof onCancel === 'function') {
                onCancel();
            }
        };
        cancelBtn.addEventListener('touchend', triggerCancel, { passive: false });
        cancelBtn.addEventListener('click', triggerCancel);
    }

    return {
        updateProgress: (percent) => {
            if (percentEl) percentEl.innerText = `%${percent}`;
            if (barEl) barEl.style.width = `${percent}%`;
            if (statusEl && percent < 100) {
                statusEl.innerText = `İndiriliyor... (%${percent})`;
            }
        },
        completeProgress: () => {
            if (cancelBtn) cancelBtn.style.display = 'none';
            if (percentEl) percentEl.innerText = `%100`;
            if (barEl) {
                barEl.style.width = `100%`;
                barEl.style.background = '#e4e4e7';
            }
            if (statusEl) statusEl.innerText = `İndirme tamamlandı.`;
            dismissToast(1800);
        },
        cancelProgress: () => {
            if (cancelBtn) cancelBtn.style.display = 'none';
            if (barEl) barEl.style.background = '#71717a';
            if (statusEl) statusEl.innerText = 'İndirme iptal edildi.';
            dismissToast(1000);
        },
        errorProgress: (msg) => {
            if (cancelBtn) cancelBtn.style.display = 'none';
            if (statusEl) statusEl.innerText = `${msg || 'İndirme başarısız oldu.'}`;
            if (barEl) barEl.style.background = '#ef4444';
            dismissToast(2500);
        }
    };
};

const guessMimeTypeFromFilename = (name) => {
    const lower = String(name || '').toLowerCase().trim();
    if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
    if (lower.endsWith('.mov')) return 'video/quicktime';
    if (lower.endsWith('.webm')) return 'video/webm';
    if (lower.endsWith('.mkv')) return 'video/x-matroska';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.svg')) return 'image/svg+xml';
    if (lower.endsWith('.pdf')) return 'application/pdf';
    if (lower.endsWith('.pptx')) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    if (lower.endsWith('.ppt')) return 'application/vnd.ms-powerpoint';
    if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (lower.endsWith('.doc')) return 'application/msword';
    if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
    if (lower.endsWith('.txt') || lower.endsWith('.log') || lower.endsWith('.md')) return 'text/plain';
    if (lower.endsWith('.csv')) return 'text/csv';
    if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html';
    if (lower.endsWith('.json')) return 'application/json';
    if (lower.endsWith('.zip')) return 'application/zip';
    if (lower.endsWith('.rar')) return 'application/vnd.rar';
    if (lower.endsWith('.7z')) return 'application/x-7z-compressed';
    if (lower.endsWith('.mp3')) return 'audio/mpeg';
    if (lower.endsWith('.wav')) return 'audio/wav';
    if (lower.endsWith('.ogg') || lower.endsWith('.oga')) return 'audio/ogg';
    if (lower.endsWith('.m4a')) return 'audio/mp4';
    if (lower.endsWith('.aac')) return 'audio/aac';
    if (lower.endsWith('.flac')) return 'audio/flac';
    return 'application/octet-stream';
};

/**
 * Downloads a file on web or native platforms.
 * Shows an adaptive step-by-step 1% to 100% live progress bar toast overlay.
 * @param {string} url - The URL of the file to download
 * @param {string} filename - The name of the file to save as
 */
export const downloadFile = async (url, filename) => {
    let progressToast = null;
    try {
        if (!url) return;

        let fullUrl = url;
        if (!fullUrl.startsWith('http://') && !fullUrl.startsWith('https://')) {
            fullUrl = getImageUrl(fullUrl);
        }

        // Clean filename: strip query params (?...) and hash (#...)
        let cleanFilename = filename || fullUrl.split('/').pop() || `oxypace-${Date.now()}`;
        cleanFilename = cleanFilename.split('?')[0].split('#')[0];
        cleanFilename = cleanFilename.replace(/[/\\?%*:|"<>]/g, '-').trim();
        if (!cleanFilename) cleanFilename = `oxypace-${Date.now()}`;

        // Ensure proper extension if missing — extract from URL path first before falling back
        if (!cleanFilename.includes('.')) {
            let urlPath = fullUrl.split('?')[0].split('#')[0];
            try { urlPath = decodeURIComponent(urlPath); } catch (_) {}
            const extMatch = urlPath.match(/\.([a-z0-9]{1,8})$/i);
            if (extMatch && extMatch[1]) {
                cleanFilename += `.${extMatch[1].toLowerCase()}`;
            } else {
                const urlLower = urlPath.toLowerCase();
                if (urlLower.includes('.mp4')) cleanFilename += '.mp4';
                else if (urlLower.includes('.pdf')) cleanFilename += '.pdf';
                else if (urlLower.includes('.gif')) cleanFilename += '.gif';
                else if (urlLower.includes('.png')) cleanFilename += '.png';
                else if (urlLower.includes('.webp')) cleanFilename += '.webp';
                else cleanFilename += '.jpg';
            }
        }

        const resolvedMimeType = guessMimeTypeFromFilename(cleanFilename);
        const dlToken = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        const apiBase = (
            import.meta.env.VITE_API_BASE_URL ||
            axios.defaults.baseURL ||
            'https://api.oxypace.com.tr'
        ).replace(/\/+$/, '');
        const cancellableProxyUrl = `${apiBase}/api/posts/download?url=${encodeURIComponent(fullUrl)}&filename=${encodeURIComponent(cleanFilename)}&dlToken=${encodeURIComponent(dlToken)}`;

        let isCancelled = false;
        let progressListener = null;
        const abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
        let counter = null;
        let resolveNativeWait = null;

        const handleCancel = () => {
            if (isCancelled) return;
            isCancelled = true;
            counter?.cancel();
            if (abortController) {
                try { abortController.abort(); } catch (_) {}
            }
            if (progressListener) {
                try { progressListener.remove?.(); } catch (_) {}
                progressListener = null;
            }
            // Immediately sever server-side download stream so Android native HttpURLConnection aborts & deletes temp file
            try {
                fetch(`${apiBase}/api/posts/download/cancel`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ dlToken }),
                    keepalive: true,
                }).catch(() => {});
            } catch (_) {}
            if (Capacitor.isNativePlatform()) {
                try { Downloader.cancelDownload?.({ dlToken }).catch?.(() => {}); } catch (_) {}
            }
            progressToast?.cancelProgress();
            if (typeof resolveNativeWait === 'function') {
                resolveNativeWait({ cancelled: true });
                resolveNativeWait = null;
            }
        };

        progressToast = createDownloadProgressToast(cleanFilename, handleCancel);

        counter = new AdaptiveProgressCounter(
            (percent) => {
                if (!isCancelled) progressToast.updateProgress(percent);
            },
            () => {
                if (!isCancelled) progressToast.completeProgress();
            }
        );

        if (Capacitor.isNativePlatform()) {
            try {
                const nativeDonePromise = new Promise((resolve) => {
                    resolveNativeWait = resolve;
                });

                try {
                    progressListener = await Downloader.addListener('downloadProgress', (data) => {
                        if (isCancelled) return;
                        if (data && typeof data.percentage === 'number') {
                            counter.setTarget(data.percentage);
                        }
                        if (data && data.status === 8) { // STATUS_SUCCESSFUL
                            counter.finish();
                            if (progressListener) {
                                progressListener.remove?.();
                                progressListener = null;
                            }
                            if (typeof resolveNativeWait === 'function') {
                                resolveNativeWait({ cancelled: false });
                                resolveNativeWait = null;
                            }
                        } else if (data && data.status === 32) { // STATUS_CANCELLED
                            if (progressListener) {
                                progressListener.remove?.();
                                progressListener = null;
                            }
                            if (typeof resolveNativeWait === 'function') {
                                resolveNativeWait({ cancelled: true });
                                resolveNativeWait = null;
                            }
                        } else if (data && data.status === 16) { // STATUS_FAILED
                            if (!isCancelled) {
                                progressToast.errorProgress('İndirme başarısız oldu');
                            }
                            if (progressListener) {
                                progressListener.remove?.();
                                progressListener = null;
                            }
                            if (typeof resolveNativeWait === 'function') {
                                resolveNativeWait({ cancelled: isCancelled, failed: !isCancelled });
                                resolveNativeWait = null;
                            }
                        }
                    });
                } catch (listenerErr) {
                    console.warn('[Download] Could not attach listener to Downloader:', listenerErr);
                }

                if (isCancelled) return { cancelled: true };

                await Downloader.downloadFile({
                    url: cancellableProxyUrl,
                    filename: cleanFilename,
                    mimeType: resolvedMimeType,
                    isApk: false,
                    dlToken,
                    title: cleanFilename,
                    description: 'Dosya indiriliyor...'
                });

                // Wait for download completion or instant user cancellation so batch downloads respect cancel
                const outcome = await Promise.race([
                    nativeDonePromise,
                    new Promise((resolve) => setTimeout(() => resolve({ cancelled: isCancelled }), 300000)),
                ]);
                return outcome;

            } catch (nativeErr) {
                if (isCancelled) return { cancelled: true };
                console.warn('[Download] Native DownloaderPlugin error, falling back to system intent:', nativeErr);
                try {
                    window.open(fullUrl, '_system');
                    counter.finish();
                } catch (fallbackErr) {
                    progressToast.errorProgress('İndirme başlatılamadı');
                }
            }
        } else {
            // WEB DOWNLOAD VIA BACKEND PROXY WITH LIVE ADAPTIVE AXIOS PROGRESS
            const response = await axios.get(cancellableProxyUrl, {
                responseType: 'blob',
                signal: abortController?.signal,
                onDownloadProgress: (progressEvent) => {
                    if (isCancelled) return;
                    if (progressEvent.total && progressEvent.total > 0) {
                        const percent = (progressEvent.loaded * 100) / progressEvent.total;
                        counter.setTarget(percent);
                    } else if (progressEvent.loaded) {
                        const estPercent = Math.min(95, Math.round(progressEvent.loaded / 100000));
                        counter.setTarget(estPercent);
                    }
                }
            });

            if (isCancelled) return { cancelled: true };
            counter.finish();

            const blob = response.data;
            const blobUrl = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = cleanFilename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => window.URL.revokeObjectURL(blobUrl), 10000);
            return { cancelled: false };
        }
    } catch (error) {
        if (error?.code === 'ERR_CANCELED' || error?.name === 'CanceledError' || error?.name === 'AbortError') {
            return { cancelled: true };
        }
        console.error('Download helper error:', error);
        if (progressToast) {
            progressToast.errorProgress('İndirme başarısız oldu');
        }
    }
};
