import axios from 'axios';
import { Capacitor } from '@capacitor/core';

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB

const uploadViaBase64Fallback = (file, fileName, effectiveType, purpose, portalId, onProgress, signal) =>
    new Promise((resolve, reject) => {
        if (signal?.aborted) {
            return reject(new axios.CanceledError('Yükleme iptal edildi.'));
        }
        const reader = new FileReader();
        const onAbort = () => {
            try { reader.abort(); } catch (_) {}
            reject(new axios.CanceledError('Yükleme iptal edildi.'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });

        reader.onloadend = async () => {
            signal?.removeEventListener('abort', onAbort);
            if (signal?.aborted) return reject(new axios.CanceledError('Yükleme iptal edildi.'));
            try {
                const base64Data = reader.result;
                if (onProgress) onProgress(30);
                const response = await axios.post('/api/media/upload', {
                    mediaBase64: base64Data,
                    fileName,
                    fileType: effectiveType,
                    purpose,
                    portalId,
                }, {
                    signal,
                    onUploadProgress: (progressEvent) => {
                        if (onProgress && progressEvent.total) {
                            const p = 30 + Math.round((progressEvent.loaded * 70) / progressEvent.total);
                            onProgress(Math.min(p, 99));
                        }
                    },
                });
                if (onProgress) onProgress(100);
                resolve(response.data.mediaKey);
            } catch (err) {
                reject(err);
            }
        };
        reader.onerror = () => {
            signal?.removeEventListener('abort', onAbort);
            reject(new Error('Dosya okunamadı.'));
        };
        reader.readAsDataURL(file);
    });

/**
 * Uploads a File/Blob cleanly via Cloudflare R2 presigned URL (up to 2 GB) with immutable Edge caching.
 * Supports optional AbortSignal for immediate cancellation.
 */
export const uploadFile = async (file, purpose = 'post', portalId = null, onProgress = null, options = {}) => {
    if (!file) return null;

    const signal = options?.signal;
    if (signal?.aborted) {
        throw new axios.CanceledError('Yükleme iptal edildi.');
    }

    if (typeof file.size === 'number' && file.size > MAX_UPLOAD_BYTES) {
        throw new Error("Dosya boyutu standart 2 GB sınırını aşıyor.");
    }

    const fileName = file.name || `upload-${Date.now()}`;
    const effectiveType = file.type || 'application/octet-stream';

    try {
        // 1. Request a Presigned URL from backend (with immutable Cloudflare Edge Cache-Control)
        const { data: { uploadUrl, mediaKey, cacheControl } } = await axios.post('/api/media/presigned-url', {
            fileName,
            fileType: effectiveType,
            fileSize: file.size || 0,
            purpose,
            portalId,
            immutableCache: true,
        }, { signal });

        // 2. Clean Axios instance (no Authorization header for Cloudflare R2)
        const cleanAxios = axios.create();
        if (cleanAxios.defaults.headers.common) {
            delete cleanAxios.defaults.headers.common['Authorization'];
        }

        const putHeaders = {
            'Content-Type': effectiveType,
            ...(cacheControl ? { 'Cache-Control': cacheControl } : {}),
        };

        await cleanAxios.put(uploadUrl, file, {
            headers: putHeaders,
            signal,
            onUploadProgress: (progressEvent) => {
                if (onProgress && progressEvent.total) {
                    const percentCompleted = Math.round((progressEvent.loaded * 100) / progressEvent.total);
                    onProgress(percentCompleted);
                }
            },
        });

        if (onProgress) onProgress(100);
        return mediaKey;
    } catch (error) {
        if (axios.isCancel(error) || error?.name === 'CanceledError' || error?.name === 'AbortError' || signal?.aborted) {
            throw error;
        }
        console.warn('[uploadUtils] Direct R2 upload error:', error?.message || error);

        // If native WebView failed PUT (e.g. network quirk) and file is small (<= 15 MB), fall back safely
        if (Capacitor.isNativePlatform() && file.size && file.size <= 15 * 1024 * 1024) {
            try {
                return await uploadViaBase64Fallback(file, fileName, effectiveType, purpose, portalId, onProgress, signal);
            } catch (fallbackErr) {
                console.error('[uploadUtils] Base64 fallback also failed:', fallbackErr);
                throw fallbackErr;
            }
        }
        throw error;
    }
};
