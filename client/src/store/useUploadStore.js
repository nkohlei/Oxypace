import { create } from 'zustand';
import axios from 'axios';
import { AdaptiveProgressCounter } from '../utils/downloadHelper';

// Extract video dimensions and poster blob from file blob
const getVideoMetadataAndPoster = (file) => new Promise((resolve) => {
    try {
        const v = document.createElement('video');
        v.preload = 'metadata';
        v.muted = true;
        v.playsInline = true;

        let finished = false;
        const cleanup = () => {
            if (finished) return;
            finished = true;
            try { URL.revokeObjectURL(v.src); } catch (_) {}
        };

        const timeout = setTimeout(() => {
            cleanup();
            resolve({ width: v.videoWidth || 0, height: v.videoHeight || 0, posterBlob: null });
        }, 1800);

        v.onloadedmetadata = () => {
            const width = v.videoWidth || 0;
            const height = v.videoHeight || 0;
            if (v.duration > 0.5) {
                v.currentTime = Math.min(0.5, v.duration / 3);
            } else {
                v.currentTime = 0.05;
            }
        };

        v.onseeked = () => {
            clearTimeout(timeout);
            try {
                const width = v.videoWidth || 0;
                const height = v.videoHeight || 0;
                if (!width || !height) {
                    cleanup();
                    return resolve({ width, height, posterBlob: null });
                }
                const canvas = document.createElement('canvas');
                const maxDim = 1280;
                const scale = Math.min(1, maxDim / Math.max(width, height));
                canvas.width = Math.round(width * scale);
                canvas.height = Math.round(height * scale);
                const ctx = canvas.getContext('2d');
                ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
                canvas.toBlob((blob) => {
                    cleanup();
                    resolve({ width, height, posterBlob: blob });
                }, 'image/jpeg', 0.85);
            } catch (e) {
                cleanup();
                resolve({ width: v.videoWidth || 0, height: v.videoHeight || 0, posterBlob: null });
            }
        };

        v.onerror = () => {
            clearTimeout(timeout);
            cleanup();
            resolve({ width: 0, height: 0, posterBlob: null });
        };

        v.src = URL.createObjectURL(file);
    } catch (_) {
        resolve({ width: 0, height: 0, posterBlob: null });
    }
});

// Active abort controllers keyed by uploadKey so users can stop/cancel any in-flight video upload
const activeUploadControllers = new Map();

// Upload original video directly to Cloudflare R2 with immutable Edge caching + abort support
const uploadBlobToR2 = async (blob, fileName, fileType, purpose, portalId, onProgress, signal) => {
    const effectiveType = fileType || 'application/octet-stream';
    const { data: { uploadUrl, mediaKey, cacheControl } } = await axios.post('/api/media/presigned-url', {
        fileName,
        fileType: effectiveType,
        fileSize: blob.size,
        purpose,
        portalId,
        immutableCache: true,
    }, { signal });

    const cleanAxios = axios.create();
    if (cleanAxios.defaults.headers.common) {
        delete cleanAxios.defaults.headers.common['Authorization'];
    }

    await cleanAxios.put(uploadUrl, blob, {
        headers: {
            'Content-Type': effectiveType,
            ...(cacheControl ? { 'Cache-Control': cacheControl } : {}),
        },
        signal,
        onUploadProgress: (evt) => {
            if (onProgress && evt.total) {
                onProgress((evt.loaded * 100) / evt.total);
            }
        },
    });

    return mediaKey;
};

export const useUploadStore = create((set, get) => ({
    activeUploads: {}, // { [uploadKey]: { portalId, fileName, progress, stage, status: 'uploading' | 'completed' | 'failed', error } }

    cancelUpload: (uploadKey) => {
        const controller = activeUploadControllers.get(uploadKey);
        if (controller) {
            try { controller.abort(); } catch (_) {}
            activeUploadControllers.delete(uploadKey);
        }
        set((state) => {
            if (!state.activeUploads[uploadKey]) return state;
            const next = { ...state.activeUploads };
            delete next[uploadKey];
            return { activeUploads: next };
        });
    },

    startVideoUpload: async ({ file, portalId = null, channel = null, content, quotedPostId = null, authorId = null, extraAttachments = [], onFinish }) => {
        // Generate a unique upload key
        const uploadKey = portalId ? `portal-${portalId}` : `profile-${authorId || 'general'}`;

        // Cancel any previous controller on this key
        const prevCtrl = activeUploadControllers.get(uploadKey);
        if (prevCtrl) {
            try { prevCtrl.abort(); } catch (_) {}
        }
        const controller = new AbortController();
        activeUploadControllers.set(uploadKey, controller);
        const { signal } = controller;

        set((state) => ({
            activeUploads: {
                ...state.activeUploads,
                [uploadKey]: {
                    portalId,
                    fileName: file.name,
                    progress: 0,
                    stage: 'Video yükleniyor...',
                    status: 'uploading',
                }
            }
        }));

        try {
            // Read dimensions & upload poster frame IN PARALLEL with the main video upload (zero post-upload stall!)
            const posterAndMetaPromise = getVideoMetadataAndPoster(file).then(async ({ width, height, posterBlob }) => {
                let videoThumbnailKey = null;
                if (posterBlob && !signal.aborted) {
                    try {
                        videoThumbnailKey = await uploadBlobToR2(
                            posterBlob,
                            `thumb_${Date.now()}.jpg`,
                            'image/jpeg',
                            'post',
                            portalId,
                            null,
                            signal
                        );
                    } catch (thumbErr) {
                        if (!signal.aborted) {
                            console.warn('[useUploadStore] Poster upload failed:', thumbErr);
                        }
                    }
                }
                return { width, height, videoThumbnailKey };
            });

            const counter = new AdaptiveProgressCounter(
                (p) => {
                    if (signal.aborted) return;
                    set((state) => {
                        const current = state.activeUploads[uploadKey];
                        if (!current) return state;
                        return {
                            activeUploads: {
                                ...state.activeUploads,
                                [uploadKey]: { ...current, progress: p }
                            }
                        };
                    });
                }
            );

            // 1. Upload video & poster in parallel to R2
            const [mediaKey, { width, height, videoThumbnailKey }] = await Promise.all([
                uploadBlobToR2(
                    file,
                    file.name,
                    file.type || 'video/mp4',
                    'post',
                    portalId,
                    (progress) => counter.setTarget(progress),
                    signal
                ).then((k) => {
                    counter.finish();
                    return k;
                }),
                posterAndMetaPromise,
            ]);

            if (signal.aborted) {
                throw new axios.CanceledError('Yükleme iptal edildi.');
            }

            // 2. Set stage to complete
            set((state) => {
                const current = state.activeUploads[uploadKey];
                if (!current) return state;
                return {
                    activeUploads: {
                        ...state.activeUploads,
                        [uploadKey]: { ...current, progress: 100, stage: 'Gönderi oluşturuluyor...' }
                    }
                };
            });

            // 3. Create the post (supports standalone video OR video combined with extra mixed attachments)
            const hasExtra = Array.isArray(extraAttachments) && extraAttachments.length > 0;
            const postData = hasExtra
                ? {
                    content,
                    portalId,
                    channel,
                    quotedPostId,
                    videoWidth: width,
                    videoHeight: height,
                    videoThumbnailKey,
                    attachments: [
                        {
                            kind: 'video',
                            key: mediaKey,
                            name: file.name || 'video.mp4',
                            mimeType: file.type || 'video/mp4',
                            size: file.size || 0,
                            width,
                            height,
                            thumbnailKey: videoThumbnailKey || '',
                        },
                        ...extraAttachments,
                    ],
                }
                : {
                    content,
                    portalId,
                    channel,
                    quotedPostId,
                    mediaKey,
                    mediaType: 'video',
                    videoWidth: width,
                    videoHeight: height,
                    videoThumbnailKey,
                };

            const response = await axios.post('/api/posts', postData, { signal });

            // 4. Remove upload on success
            activeUploadControllers.delete(uploadKey);
            set((state) => {
                const newUploads = { ...state.activeUploads };
                delete newUploads[uploadKey];
                return { activeUploads: newUploads };
            });

            if (onFinish) {
                onFinish(null, response.data);
            }
        } catch (err) {
            activeUploadControllers.delete(uploadKey);
            const isCancelled = axios.isCancel(err) || err?.name === 'CanceledError' || err?.name === 'AbortError' || signal.aborted;
            if (isCancelled) {
                set((state) => {
                    const newUploads = { ...state.activeUploads };
                    delete newUploads[uploadKey];
                    return { activeUploads: newUploads };
                });
                if (onFinish) {
                    const cancelErr = new Error('Yükleme iptal edildi.');
                    cancelErr.isCancelled = true;
                    onFinish(cancelErr);
                }
                return;
            }
            console.error('[useUploadStore] Video upload failed:', err);
            const errMsg = err.response?.data?.message || err.message || 'Video yükleme başarısız oldu.';

            // Keep error status for a brief moment or just clear and alert
            set((state) => {
                const current = state.activeUploads[uploadKey];
                if (!current) return state;
                return {
                    activeUploads: {
                        ...state.activeUploads,
                        [uploadKey]: { ...current, status: 'failed', error: errMsg }
                    }
                };
            });

            // Auto-clear error after 5 seconds
            setTimeout(() => {
                set((state) => {
                    const newUploads = { ...state.activeUploads };
                    delete newUploads[uploadKey];
                    return { activeUploads: newUploads };
                });
            }, 5000);

            if (onFinish) {
                onFinish(err);
            }
        }
    }
}));
