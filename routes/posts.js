import express from 'express';
import multer from 'multer';
import { protect, optionalProtect } from '../middleware/auth.js';
import Post from '../models/Post.js';
import User from '../models/User.js';
import Portal from '../models/Portal.js';
import BotConfig from '../models/BotConfig.js';
import Notification from '../models/Notification.js';
import { constructProxiedUrl } from '../utils/mediaConfig.js';
import { postValidation, mongoIdValidation } from '../middleware/validation.js';
import axios from 'axios';
import r2 from '../config/r2.js';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { generatePdfThumbnail } from '../utils/pdfHelper.js';
import { transcodeVideoInBackground } from '../utils/videoTranscoder.js';
import { generateFeedVariantsForPost } from '../utils/feedMediaOptimizer.js';
import path from 'path';
import logActivity from '../utils/auditLogger.js';
import { pubClient } from '../sockets/redisAdapter.js';
import { extractPostR2Keys, recordDeletedMediaKeys } from '../utils/r2MediaArchive.js';

// Cluster-safe active download aborter registry (allows instant cancellation across all PM2 workers)
const DL_CANCEL_CHANNEL = 'oxypace:dl:cancel';
const activeDownloadAborters = new Map();
let dlCancelSubInitialized = false;

function ensureDownloadCancelSubscriber() {
    if (dlCancelSubInitialized || !pubClient) return;
    dlCancelSubInitialized = true;
    try {
        const dlSub = pubClient.duplicate();
        dlSub.on('error', () => {});
        dlSub.subscribe(DL_CANCEL_CHANNEL).catch(() => {});
        dlSub.on('message', (channel, token) => {
            if (channel !== DL_CANCEL_CHANNEL || !token) return;
            const aborter = activeDownloadAborters.get(token);
            if (typeof aborter === 'function') {
                try { aborter(); } catch (_) {}
            }
        });
    } catch (err) {
        console.warn('⚠️ [DownloadCancel] Redis subscriber init failed:', err.message);
    }
}

const router = express.Router();

// Configure multer for file uploads
import upload from '../middleware/upload.js';

const YOUTUBE_URL_REGEX = /(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^\s]*v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})(?:[^\s]*)/i;

function extractYouTubeFromText(text = '') {
    if (!text || typeof text !== 'string') return null;
    const match = text.match(YOUTUBE_URL_REGEX);
    if (!match || !match[1]) return null;
    let rawUrl = match[0].replace(/[.,!?;:)\]]+$/, '');
    if (!/^https?:\/\//i.test(rawUrl)) {
        rawUrl = `https://${rawUrl}`;
    }
    return { url: rawUrl, id: match[1] };
}

function inferAttachmentKind(keyOrName = '', declaredMime = '', declaredKind = '') {
    const allowedKinds = new Set(['image', 'gif', 'video', 'audio', 'pdf', 'file', 'folder', 'youtube', 'videoUrl']);
    if (declaredKind && allowedKinds.has(declaredKind)) return declaredKind;

    const cleanName = String(keyOrName || '').split('?')[0].split('#')[0].toLowerCase();
    const ext = cleanName.includes('.') ? cleanName.split('.').pop() : '';
    const mime = String(declaredMime || '').toLowerCase();

    if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
    if (ext === 'gif' || mime === 'image/gif') return 'gif';
    if (['jpg', 'jpeg', 'png', 'webp', 'avif', 'bmp', 'heic', 'heif', 'svg'].includes(ext) || mime.startsWith('image/')) return 'image';
    if (['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'flv', '3gp', 'wmv'].includes(ext) || mime.startsWith('video/')) return 'video';
    if (['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac', 'weba', 'amr', 'wma'].includes(ext) || mime.startsWith('audio/')) return 'audio';
    return 'file';
}

async function generateAndUploadPdfThumbnail(pdfKey, portalId) {
    try {
        const pdfFullUrl = constructProxiedUrl(pdfKey);
        const response = await axios.get(pdfFullUrl, { responseType: 'arraybuffer' });
        const pdfBuffer = Buffer.from(response.data);
        const thumbnailBuffer = await generatePdfThumbnail(pdfBuffer);
        const bucketName = process.env.R2_BUCKET_NAME || 'oxypace';
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
        const thumbnailKey = `posts/${portalId || 'general'}/pdf-thumb-${uniqueSuffix}.jpg`;

        const putCommand = new PutObjectCommand({
            Bucket: bucketName,
            Key: thumbnailKey,
            ContentType: 'image/jpeg',
            Body: thumbnailBuffer,
        });
        await r2.send(putCommand);
        return constructProxiedUrl(thumbnailKey);
    } catch (thumbError) {
        console.error('❌ [POST Route] Failed to generate/upload PDF thumbnail:', thumbError);
        return '';
    }
}

function parseIncomingAttachments(rawAttachments) {
    if (!rawAttachments) return [];
    let list = rawAttachments;
    if (typeof rawAttachments === 'string') {
        try {
            list = JSON.parse(rawAttachments);
        } catch (_) {
            return [];
        }
    }
    if (!Array.isArray(list)) return [];

    return list
        .slice(0, 15)
        .filter((item) => item && typeof item === 'object' && (item.key || item.url || item.youtubeId))
        .map((item) => {
            const key = typeof item.key === 'string' ? item.key : '';
            const resolvedUrl = key ? constructProxiedUrl(key) : (typeof item.url === 'string' ? item.url : '');
            const thumbKey = typeof item.thumbnailKey === 'string' ? item.thumbnailKey : '';
            const resolvedThumb = thumbKey
                ? constructProxiedUrl(thumbKey)
                : (typeof item.thumbnailUrl === 'string' ? item.thumbnailUrl : '');

            const coverKey = typeof item.coverKey === 'string' ? item.coverKey : '';
            const resolvedCover = coverKey
                ? constructProxiedUrl(coverKey)
                : (typeof item.coverUrl === 'string' ? item.coverUrl : '');
            const palette = Array.isArray(item.palette)
                ? item.palette
                    .map((c) => String(c || '').trim())
                    .filter((c) => /^#[0-9a-fA-F]{3,8}$/.test(c))
                    .slice(0, 4)
                : [];
            const isVoiceRecording = Boolean(item.isVoiceRecording);

            const name = String(item.name || item.folderName || (key ? key.split('/').pop() : 'Dosya')).slice(0, 220);
            const ext = String(item.ext || (name.includes('.') ? '.' + name.split('.').pop().toLowerCase() : '')).slice(0, 20);
            const kind = inferAttachmentKind(key || name, item.mimeType, item.kind);

            const folderFiles = Array.isArray(item.folderFiles)
                ? item.folderFiles.slice(0, 300).map((f) => ({
                    path: String(f?.path || f?.name || '').slice(0, 300),
                    size: Number(f?.size) || 0,
                    mimeType: String(f?.mimeType || '').slice(0, 100),
                }))
                : [];

            return {
                kind,
                url: resolvedUrl,
                key,
                name,
                mimeType: String(item.mimeType || '').slice(0, 120),
                ext,
                size: Math.max(0, Number(item.size) || 0),
                thumbnailUrl: resolvedThumb,
                coverUrl: resolvedCover,
                palette,
                isVoiceRecording,
                duration: Math.max(0, Number(item.duration) || 0),
                width: Math.max(0, Number(item.width) || 0),
                height: Math.max(0, Number(item.height) || 0),
                youtubeId: String(item.youtubeId || '').slice(0, 32),
                folderName: String(item.folderName || '').slice(0, 180),
                fileCount: Math.max(0, Number(item.fileCount) || folderFiles.length || 0),
                folderFiles,
            };
        });
}

// @route   POST /api/posts
// @desc    Create a new post
// @access  Private
router.post(
    '/',
    protect,
    postValidation,
    (req, res, next) => {
        console.log('📤 POST /api/posts - Upload request received');
        console.log('📤 Content-Type:', req.headers['content-type']);
        console.log('📤 Content-Length:', req.headers['content-length']);

        upload.single('media')(req, res, (err) => {
            if (err instanceof multer.MulterError) {
                console.error('❌ Multer Error:', err.message);
                return res.status(400).json({ message: `Upload error: ${err.message}` });
            } else if (err) {
                console.error('❌ Upload Error:', err.message);
                return res.status(400).json({ message: err.message });
            }
            console.log('📤 Multer processing complete. File present:', !!req.file);
            if (req.file) {
                console.log('📤 File details:', {
                    key: req.file.key,
                    mimetype: req.file.mimetype,
                    size: req.file.size,
                });
            }
            next();
        });
    },
    async (req, res) => {
        try {
            console.log('📤 Handler started. Body keys:', Object.keys(req.body));
            const { content, portalId, media, mediaType, quotedPostId } = req.body;
            const parsedAttachments = parseIncomingAttachments(req.body.attachments);

            // If no file and no content and no external media and no direct upload and no attachments, reject
            if (!content && !req.file && !media && !req.body.mediaKey && (!req.body.mediaKeys || req.body.mediaKeys.length === 0) && parsedAttachments.length === 0) {
                console.log('📤 Rejected: No content, no file, no mediaKey, no attachments, and no external media');
                return res.status(400).json({ message: 'Post must have content or media' });
            }

            const postData = {
                author: req.user._id,
                content: content || '',
                quotedPost: quotedPostId || null,
                isProcessing: false,
            };

            // Handle structured attachments or auto-detected links
            const autoYouTube = extractYouTubeFromText(content);

            // Handle external media (like YouTube or videoUrl) when no structured attachments exist
            if (parsedAttachments.length === 0) {
                if (media && mediaType) {
                    postData.media = media;
                    postData.mediaType = mediaType;
                } else if (!req.file && !req.body.mediaKey && !(Array.isArray(req.body.mediaKeys) && req.body.mediaKeys.length > 0) && content) {
                    if (autoYouTube) {
                        postData.media = autoYouTube.url;
                        postData.mediaType = 'youtube';
                        postData.attachments = [{
                            kind: 'youtube',
                            url: autoYouTube.url,
                            youtubeId: autoYouTube.id,
                            name: 'YouTube Video',
                        }];
                    } else {
                        // Detect video/live stream URL in the content if no other media is uploaded
                        const urlRegex = /(https?:\/\/[^\s]+)/gi;
                        const matches = content.match(urlRegex);
                        if (matches) {
                            for (const url of matches) {
                                try {
                                    const cleanUrl = url.split('?')[0].split('#')[0];
                                    const ext = cleanUrl.split('.').pop().toLowerCase();
                                    if (['mp4', 'webm', 'ogg', 'm3u8', 'mpd'].includes(ext)) {
                                        postData.media = url;
                                        postData.mediaType = 'videoUrl';
                                        break;
                                    }
                                } catch (e) {}
                            }
                        }
                    }
                }
            }

            if (portalId) {
                const portal = await Portal.findById(portalId);
                if (!portal) {
                    return res.status(404).json({ message: 'Portal bulunamadı' });
                }

                // Oxypace Tanıtım: Only @oxypace (or platform admin) can post
                const isTanitimPortal = /Oxypace Tan[ıi]t[ıi]m/i.test(portal.name);
                if (isTanitimPortal) {
                    const isOxypaceUser = req.user.username?.toLowerCase() === 'oxypace' || req.user.isAdmin;
                    if (!isOxypaceUser) {
                        return res.status(403).json({ message: 'Bu portala yalnızca @oxypace paylaşım yapabilir.' });
                    }
                }

                if (portal.isReadOnly && !isTanitimPortal) {
                    const isPortalManager =
                        portal.owner?.toString() === req.user._id.toString() ||
                        (Array.isArray(portal.admins) && portal.admins.some((a) => a.toString() === req.user._id.toString()));
                    const isPortalOwnBot = Boolean(req.user.isBot) && Boolean(
                        await BotConfig.exists({ bot: req.user._id, defaultPortal: portal._id })
                    );
                    if (!isPortalManager && !isPortalOwnBot) {
                        return res.status(403).json({ message: 'Bu portal salt okunurdur. Yalnızca portal yöneticileri ve bu portalın botları paylaşım yapabilir.' });
                    }
                }

                const isMember = portal.members.some(
                    (m) => m.toString() === req.user._id.toString()
                );
                if (!isMember) {
                    return res
                        .status(403)
                        .json({ message: 'Gönderi paylaşmak için bu portala üye olmalısınız.' });
                }

                postData.portal = portalId;
                const rawChannel = req.body.channel || 'general';
                let matchedChannel = portal.channels.find(
                    (c) => c._id.toString() === String(rawChannel) || c.name.toLowerCase() === String(rawChannel).toLowerCase()
                );
                if (!matchedChannel && (!rawChannel || rawChannel === 'general')) {
                    matchedChannel = portal.channels[0];
                }
                const channelId = matchedChannel ? matchedChannel._id.toString() : String(rawChannel);
                postData.channel = channelId;

                // Announcement / Read-Only Channel Enforcement: ONLY portal owner/admins and THIS portal's own bots may post
                if (matchedChannel && (matchedChannel.isReadOnly || matchedChannel.type === 'announcement')) {
                    const isPortalManager =
                        portal.owner?.toString() === req.user._id.toString() ||
                        (Array.isArray(portal.admins) && portal.admins.some((a) => a.toString() === req.user._id.toString()));
                    const isPortalOwnBot = Boolean(req.user.isBot) && Boolean(
                        await BotConfig.exists({ bot: req.user._id, defaultPortal: portal._id })
                    );
                    if (!isPortalManager && !isPortalOwnBot) {
                        return res.status(403).json({
                            message: 'Bu duyuru kanalında yalnızca portal yöneticileri ve bu portalın botları paylaşım yapabilir.',
                        });
                    }
                }

                // Visual Channel Validation
                if (matchedChannel && matchedChannel.type === 'image') {
                    const hasMedia = req.file || req.body.mediaKey || (Array.isArray(req.body.mediaKeys) && req.body.mediaKeys.length > 0) || parsedAttachments.length > 0 || (media && mediaType);
                    if (!hasMedia) {
                        return res.status(400).json({
                            message: 'Bu kanalda en az 1 görsel paylaşılması zorunludur',
                        });
                    }
                }
            }

            // Promoted Portal handling (+18 NSFW filter enforced)
            if (req.body.promotedPortal) {
                try {
                    const targetPortal = await Portal.findById(req.body.promotedPortal);
                    if (targetPortal && !targetPortal.isNSFW && targetPortal.status === 'active') {
                        postData.promotedPortal = targetPortal._id;
                    }
                } catch (e) {}
            }

            const applyVideoFields = (target, actualVideoUrl, w = 0, h = 0) => {
                target.isProcessing = true;
                target.processingProgress = 0;
                target.estimatedTime = 'Hesaplanıyor...';

                const clientWidth = Number(w) || 0;
                const clientHeight = Number(h) || 0;
                const shortSide = (clientWidth && clientHeight) ? Math.min(clientWidth, clientHeight) : (clientHeight || clientWidth || 0);
                const longSide = (clientWidth && clientHeight) ? Math.max(clientWidth, clientHeight) : 0;

                target.videoQualities = {
                    high: actualVideoUrl,
                    low: actualVideoUrl,
                    p144: '',
                    p360: shortSide === 360 ? actualVideoUrl : '',
                    p720: shortSide === 720 ? actualVideoUrl : '',
                    p1080: shortSide === 1080 ? actualVideoUrl : '',
                    p1440: shortSide === 1440 ? actualVideoUrl : '',
                    p2160: shortSide === 2160 ? actualVideoUrl : '',
                    original: actualVideoUrl,
                };
                target.videoOriginalHeight = shortSide;
                target.videoOriginalWidth = longSide;
                if (clientWidth > 0 && clientHeight > 0) {
                    target.videoWidth = clientWidth;
                    target.videoHeight = clientHeight;
                }
                target.video144 = '';
                target.video360 = shortSide === 360 ? actualVideoUrl : '';
                target.video720 = shortSide === 720 ? actualVideoUrl : '';
                target.video1080 = shortSide === 1080 ? actualVideoUrl : '';
                target.video1440 = shortSide === 1440 ? actualVideoUrl : '';
                target.video2160 = shortSide === 2160 ? actualVideoUrl : '';
                target.videoUrl = actualVideoUrl;
                target.lowVideoUrl = actualVideoUrl;
                target.processingStage = 'Kaliteler ayrıştırılıyor...';
            };

            let pdfKey = null;
            let pdfName = '';
            let pdfSize = 0;
            let asyncPdfThumbKey = null;
            let primaryVideoKeyForTranscode = null;

            if (parsedAttachments.length > 0) {
                const enriched = [...parsedAttachments];

                // Auto-append detected YouTube URL if typed alongside uploaded media
                if (autoYouTube && !enriched.some((a) => a.kind === 'youtube' && (a.youtubeId === autoYouTube.id || a.url === autoYouTube.url))) {
                    enriched.push({
                        kind: 'youtube',
                        url: autoYouTube.url,
                        key: '',
                        name: 'YouTube Video',
                        mimeType: '',
                        ext: '',
                        size: 0,
                        thumbnailUrl: '',
                        duration: 0,
                        width: 0,
                        height: 0,
                        youtubeId: autoYouTube.id,
                        folderName: '',
                        fileCount: 0,
                        folderFiles: [],
                    });
                }

                // PDF thumbnail for first PDF attachment — queue asynchronously after post creation so upload returns instantly
                const firstPdfAtt = enriched.find((a) => a.kind === 'pdf');
                if (firstPdfAtt) {
                    if (!firstPdfAtt.thumbnailUrl && firstPdfAtt.key) {
                        asyncPdfThumbKey = firstPdfAtt.key;
                    }
                    postData.pdfUrl = firstPdfAtt.url;
                    postData.pdfName = firstPdfAtt.name || 'Doküman.pdf';
                    postData.pdfSize = firstPdfAtt.size || 0;
                    if (firstPdfAtt.thumbnailUrl) {
                        postData.pdfThumbnailUrl = firstPdfAtt.thumbnailUrl;
                    }
                }

                // Adaptive video config for first video attachment
                const firstVideoAtt = enriched.find((a) => a.kind === 'video');
                if (firstVideoAtt && firstVideoAtt.url) {
                    primaryVideoKeyForTranscode = firstVideoAtt.key || null;
                    applyVideoFields(
                        postData,
                        firstVideoAtt.url,
                        req.body.videoWidth || firstVideoAtt.width,
                        req.body.videoHeight || firstVideoAtt.height
                    );
                    if (firstVideoAtt.thumbnailUrl && !postData.videoThumbnail) {
                        postData.videoThumbnail = firstVideoAtt.thumbnailUrl;
                    }
                }

                postData.attachments = enriched;

                const allImages = enriched.every((a) => a.kind === 'image');
                if (allImages) {
                    postData.mediaType = 'image';
                    postData.media = enriched.length === 1 ? enriched[0].url : enriched.map((a) => a.url);
                } else if (enriched.length === 1) {
                    const only = enriched[0];
                    postData.mediaType = only.kind;
                    postData.media = only.url;
                    if (only.kind === 'file' || only.kind === 'folder' || only.kind === 'audio') {
                        postData.pdfName = only.folderName || only.name || '';
                        postData.pdfSize = only.size || 0;
                    }
                } else {
                    postData.mediaType = 'mixed';
                    const visualPreferred = enriched.find((a) => ['image', 'gif', 'video', 'youtube'].includes(a.kind));
                    postData.media = (visualPreferred || enriched[0]).url;
                }
            } else {
                // Legacy mediaKeys / media / req.file path
                const mediaKeys = req.body.mediaKeys || (req.body.mediaKey ? [req.body.mediaKey] : null);
                if (Array.isArray(mediaKeys) && mediaKeys.length > 0) {
                    const limitedKeys = mediaKeys.slice(0, 10);
                    const isSingle = limitedKeys.length === 1;
                    const firstKey = limitedKeys[0];
                    const firstKind = inferAttachmentKind(firstKey, req.body.fileType || '', req.body.mediaType || '');

                    if (firstKind === 'pdf') {
                        pdfKey = firstKey;
                        pdfName = req.body.pdfName || 'Doküman.pdf';
                        pdfSize = Number(req.body.pdfSize) || 0;
                    } else if (firstKind === 'video') {
                        postData.mediaType = 'video';
                        const actualVideoUrl = constructProxiedUrl(firstKey);
                        primaryVideoKeyForTranscode = firstKey;
                        applyVideoFields(postData, actualVideoUrl, req.body.videoWidth, req.body.videoHeight);
                        postData.media = actualVideoUrl;
                    } else if (firstKind === 'audio' || firstKind === 'file' || firstKind === 'folder') {
                        postData.mediaType = firstKind;
                        postData.media = constructProxiedUrl(firstKey);
                        postData.attachments = limitedKeys.map((k) => ({
                            kind: inferAttachmentKind(k, '', req.body.mediaType || ''),
                            url: constructProxiedUrl(k),
                            key: k,
                            name: req.body.fileName || req.body.pdfName || k.split('/').pop(),
                            size: Number(req.body.fileSize) || Number(req.body.pdfSize) || 0,
                        }));
                    } else {
                        postData.mediaType = req.body.mediaType || 'image';
                        postData.media = isSingle
                            ? constructProxiedUrl(firstKey)
                            : limitedKeys.map((k) => constructProxiedUrl(k));
                    }
                } else if (Array.isArray(media) && media.length > 0) {
                    const limitedMedia = media.slice(0, 10);
                    postData.media = limitedMedia.length === 1 ? limitedMedia[0] : limitedMedia;
                    postData.mediaType = mediaType || 'image';
                }

                if (pdfKey) {
                    postData.mediaType = 'pdf';
                    postData.pdfUrl = constructProxiedUrl(pdfKey);
                    postData.pdfName = pdfName;
                    postData.pdfSize = pdfSize;
                    asyncPdfThumbKey = pdfKey;
                } else if (req.file) {
                    postData.media = constructProxiedUrl(req.file.key);
                    console.log('📤 Media Proxied URL (from utility):', postData.media);

                    if (req.file.mimetype.includes('video')) {
                        postData.mediaType = 'video';
                        primaryVideoKeyForTranscode = req.file.key;
                        applyVideoFields(postData, postData.media, req.body.videoWidth, req.body.videoHeight);
                    } else if (req.file.mimetype.includes('pdf') || req.file.originalname?.toLowerCase().endsWith('.pdf')) {
                        postData.mediaType = 'pdf';
                        postData.pdfUrl = postData.media;
                        postData.pdfName = req.file.originalname || 'Doküman.pdf';
                        postData.pdfSize = req.file.size || 0;
                    } else if (req.file.mimetype.startsWith('audio/')) {
                        postData.mediaType = 'audio';
                        postData.attachments = [{
                            kind: 'audio',
                            url: postData.media,
                            key: req.file.key,
                            name: req.file.originalname || 'Ses Kaydı',
                            mimeType: req.file.mimetype,
                            size: req.file.size || 0,
                        }];
                    } else if (req.file.mimetype.startsWith('image/')) {
                        postData.mediaType = req.file.mimetype.includes('gif') ? 'gif' : 'image';
                    } else {
                        postData.mediaType = 'file';
                        postData.attachments = [{
                            kind: 'file',
                            url: postData.media,
                            key: req.file.key,
                            name: req.file.originalname || 'Dosya',
                            mimeType: req.file.mimetype,
                            size: req.file.size || 0,
                        }];
                    }
                }
            }

            // Extract videoThumbnail if provided (e.g. from client canvas upload or payload)
            if (req.body.videoThumbnailKey) {
                postData.videoThumbnail = constructProxiedUrl(req.body.videoThumbnailKey);
            } else if (req.body.videoThumbnail) {
                postData.videoThumbnail = req.body.videoThumbnail.startsWith('http')
                    ? req.body.videoThumbnail
                    : constructProxiedUrl(req.body.videoThumbnail);
            }

            console.log('📤 About to create post with data:', {
                author: postData.author,
                content: postData.content ? postData.content.substring(0, 50) : '(empty)',
                media: postData.media,
                mediaType: postData.mediaType,
                attachmentsCount: Array.isArray(postData.attachments) ? postData.attachments.length : 0,
                videoThumbnail: postData.videoThumbnail || '(none)',
                portal: postData.portal,
            });

            const post = await Post.create(postData);
            console.log('✅ Post created successfully! ID:', post._id);

            // Generate lightweight feed WebP variant(s) & exact Frame-0 dimensions asynchronously for image posts
            if ((post.mediaType === 'image' || post.mediaType === 'gif') && post.media) {
                generateFeedVariantsForPost(post._id.toString()).catch((err) => {
                    console.warn('[POST Route] Background feed WebP variant error:', err?.message || err);
                });
            }

            // Generate PDF preview thumbnail in background (never block post creation HTTP response)
            if (asyncPdfThumbKey) {
                const bgPostId = post._id;
                const bgPortalId = post.portal ? post.portal.toString() : null;
                const bgIo = req.app.get('io');
                generateAndUploadPdfThumbnail(asyncPdfThumbKey, bgPortalId)
                    .then(async (thumbUrl) => {
                        if (!thumbUrl) return;
                        const updateSet = { pdfThumbnailUrl: thumbUrl };
                        if (Array.isArray(post.attachments) && post.attachments.length > 0) {
                            const nextAtts = post.attachments.map((a) =>
                                a.kind === 'pdf' && !a.thumbnailUrl ? { ...(a.toObject ? a.toObject() : a), thumbnailUrl: thumbUrl } : a
                            );
                            updateSet.attachments = nextAtts;
                        }
                        await Post.updateOne({ _id: bgPostId }, { $set: updateSet });
                        if (bgIo && bgPortalId) {
                            bgIo.to(`portal_${bgPortalId}`).emit('postUpdated', {
                                _id: bgPostId,
                                pdfThumbnailUrl: thumbUrl,
                            });
                        }
                    })
                    .catch((err) => console.warn('[POST Route] Background PDF thumbnail error:', err?.message || err));
            }

            const resolvedVideoKey = primaryVideoKeyForTranscode
                || req.body.mediaKey
                || (req.file && req.file.mimetype?.includes('video') ? req.file.key : null)
                || (Array.isArray(req.body.mediaKeys) ? req.body.mediaKeys[0] : null);

            if ((post.mediaType === 'video' || (post.mediaType === 'mixed' && post.attachments?.some((a) => a.kind === 'video'))) && resolvedVideoKey) {
                console.log(`[POST Route] Triggering background transcoding for post ${post._id}`);
                transcodeVideoInBackground(post._id.toString(), resolvedVideoKey).catch(err => {
                    console.error('Failed to run background transcode:', err);
                });
            }
            // Re-fetch with deep population for nested quotes
            // Using a separate query to ensure fresh data from DB with all relations
            const populatedPost = await Post.findById(post._id)
                .populate({
                    path: 'author',
                    select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot'
                })
                .populate('portal')
                .populate({
                    path: 'promotedPortal',
                    select: 'name description avatar lowResAvatar banner privacy members joinRequests themeColor badges customBadge isVerified isNSFW status'
                })
                .populate({
                    path: 'quotedPost',
                    populate: [
                        { 
                            path: 'author', 
                            select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot' 
                        },
                        { 
                            path: 'portal', 
                            select: 'name avatar icon privacy members blockedUsers allowedUsers badges customBadge isVerified' 
                        },
                        {
                            path: 'quotedPost',
                            populate: [
                                { 
                                    path: 'author', 
                                    select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot' 
                                },
                                { 
                                    path: 'portal', 
                                    select: 'name avatar icon privacy members blockedUsers allowedUsers badges customBadge isVerified' 
                                }
                            ]
                        }
                    ]
                })
                .exec();


            // Increment post count (non-blocking)
            User.findByIdAndUpdate(req.user._id, { $inc: { postCount: 1 } }).catch(e => console.error('Error incrementing postCount:', e));

            // Create notification for quoted post author (non-blocking)
            if (quotedPostId) {
                try {
                    const originalPost = await Post.findById(quotedPostId).populate('author');
                    if (originalPost && originalPost.author && originalPost.author._id.toString() !== req.user._id.toString()) {
                        const commentsEnabled = originalPost.author.settings?.notifications?.comments !== false;
                        if (commentsEnabled) {
                            const newNotif = await Notification.create({
                                recipient: originalPost.author._id,
                                sender: req.user._id,
                                type: 'quote',
                                post: post._id,
                            });
                            const io = req.app.get('io');
                            if (io) {
                                const populatedNotif = await Notification.findById(newNotif._id)
                                    .populate('sender', 'username profile.displayName profile.avatar verificationBadge customBadge')
                                    .populate('post', 'content media')
                                    .populate('comment', 'content');
                                io.to(originalPost.author._id.toString()).emit('newNotification', populatedNotif);
                            }
                        }
                    }
                } catch (err) {
                    console.error('Quote notification error:', err);
                }
            }

            // Emit socket events
            try {
                const io = req.app.get('io');
                if (io) {
                    if (!postData.portal) {
                        io.emit('newPost', populatedPost);
                    } else {
                        const sPortalId = postData.portal.toString();
                        const sChannelId = postData.channel ? postData.channel.toString() : '';

                        // Direct real-time delivery to portal and channel rooms
                        io.to(`portal:${sPortalId}`).emit('post:created', populatedPost);
                        if (sChannelId) {
                            io.to(`channel:${sChannelId}`).emit('post:created', populatedPost);
                        }
                        // Global broadcast fallback (Portal.jsx has doorman verification check)
                        io.emit('post:created', populatedPost);

                        // Also emit global portal activity for unread indicators
                        io.emit('global:portal_activity', { 
                            portalId: sPortalId,
                            channelId: sChannelId,
                            postId: post._id.toString()
                        });
                    }
                }
            } catch (socketErr) {
                console.error('Socket emission error:', socketErr);
            }

            // --- PERSISTENT NOTIFICATIONS & REAL-TIME DEVICE PUSH ---
            if (postData.portal) {
                try {
                    const { sendPortalPostNotifications } = await import('../services/portalNotificationService.js');
                    await sendPortalPostNotifications({
                        post,
                        portal: postData.portal,
                        channelId: postData.channel,
                        author: req.user
                    });
                } catch (err) {
                    console.error('Error creating portal notifications:', err);
                }
            }

            let portalName = '';
            let channelName = '';
            if (postData.portal) {
                try {
                    const portalDoc = await Portal.findById(postData.portal).select('name channels').lean();
                    if (portalDoc) {
                        portalName = portalDoc.name || '';
                        if (postData.channel && portalDoc.channels) {
                            const ch = portalDoc.channels.find(c => c._id?.toString() === postData.channel.toString() || c.name === postData.channel);
                            channelName = ch ? ch.name : String(postData.channel);
                        }
                    }
                } catch (e) {}
            }

            logActivity({
                user: req.user._id,
                username: req.user.username,
                action: 'POST_CREATE',
                category: 'content',
                portal: post.portal,
                portalName: portalName,
                channel: channelName,
                targetId: post._id,
                targetType: 'Post',
                targetName: post.title || (post.content ? post.content.substring(0, 30) : 'Gönderi'),
                req,
                details: {
                    title: post.title || '',
                    content: post.content || '',
                    snippet: post.content ? post.content.substring(0, 100) : '',
                    portalName: portalName,
                    channelName: channelName,
                    portalId: post.portal,
                    channelId: post.channel,
                    mediaType: post.mediaType || 'none',
                    hasMedia: !!post.media,
                    mediaUrl: post.media || '',
                    pdfUrl: post.pdfUrl || '',
                    pdfName: post.pdfName || '',
                    fileSize: post.fileSize || 0,
                    author: {
                        _id: req.user._id,
                        username: req.user.username,
                        displayName: req.user.profile?.displayName,
                        avatar: req.user.profile?.avatar
                    },
                    postSnapshot: {
                        postId: post._id.toString(),
                        title: post.title || '',
                        content: post.content || '',
                        mediaType: post.mediaType || 'none',
                        media: post.media || '',
                        pdfUrl: post.pdfUrl || '',
                        pdfName: post.pdfName || '',
                        pdfSize: post.fileSize || 0,
                        portalId: post.portal,
                        portalName: portalName,
                        channelId: post.channel,
                        channelName: channelName,
                        author: {
                            _id: req.user._id,
                            username: req.user.username,
                            displayName: req.user.profile?.displayName,
                            avatar: req.user.profile?.avatar
                        },
                        createdAt: post.createdAt,
                        isDeleted: false
                    }
                }
            });

            // If the post has media attached, also log under 'storage' so file details and content are searchable in Storage & Media
            if (post.media) {
                logActivity({
                    user: req.user._id,
                    username: req.user.username,
                    action: 'POST_MEDIA_ATTACHED',
                    category: 'storage',
                    severity: 'info',
                    portal: post.portal,
                    portalName: portalName,
                    channel: channelName,
                    targetId: post._id,
                    targetType: 'Post',
                    targetName: post.title || (post.content ? post.content.substring(0, 30) : 'Medya Paylaşımı'),
                    req,
                    details: {
                        mediaUrl: post.media,
                        mediaType: post.mediaType || 'image',
                        fileName: post.mediaOriginalName || (typeof post.media === 'string' ? post.media.split('/').pop() : 'medya-dosyasi'),
                        fileSize: post.fileSize || 0,
                        content: post.content || '',
                        snippet: post.content ? post.content.substring(0, 100) : '',
                        portalName: portalName,
                        channelName: channelName,
                        portalId: post.portal,
                        channelId: post.channel
                    }
                });
            }

            return res.status(201).json(populatedPost || post);
        } catch (error) {
            console.error('❌ Create post error:', error);
            console.error('❌ Stack:', error.stack);
            return res.status(500).json({ message: error.message || 'Server error' });
        }
    }
);

// @route   GET /api/posts
// @desc    Get all posts (global feed)
// @access  Public (Optional Auth)
router.get('/', optionalProtect, async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const skip = (page - 1) * limit;

        const shadowbannedUsers = await User.find({ isShadowbanned: true }).distinct('_id');
        const query = {
            portal: { $exists: false },
            isArchived: { $ne: true },
            $or: [
                { author: { $nin: shadowbannedUsers } }
            ]
        };

        if (req.user) {
            query.$or.push({ author: req.user._id });
        }

        query.$and = [
            {
                $or: [
                    { isProcessing: { $ne: true } },
                    ...(req.user ? [{ author: req.user._id }] : [])
                ]
            }
        ];

        const postsPromise = Post.find(query)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit + 10)
            .populate(
                'author',
                'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted'
            )
            .populate('portal', 'name avatar privacy members badges customBadge isVerified')
            .populate({
                path: 'quotedPost',
                populate: [
                    { path: 'author', select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot' },
                    { path: 'portal', select: 'name avatar privacy members blockedUsers allowedUsers badges customBadge isVerified' },
                    {
                        path: 'quotedPost',
                        populate: [
                            { path: 'author', select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot' },
                            { path: 'portal', select: 'name avatar privacy members blockedUsers allowedUsers badges customBadge isVerified' }
                        ]
                    }
                ]
            })
            .lean();

        const [posts, total] = await Promise.all([
            postsPromise,
            page === 1 ? Post.estimatedDocumentCount() : Promise.resolve(0)
        ]);

        if (req.user && !req.user.following) {
            req.user.following = [];
        }

        const visiblePosts = posts.filter((post) => {
            if (!post.author || post.author.isDeleted) {
                return true;
            }

            // 1. Account is NOT private -> Visible to everyone
            if (!post.author.settings?.privacy?.isPrivate) {
                return true;
            }

            // 2. If User is NOT logged in -> Only public posts (already handled above)
            // Since we are here, author is private.
            if (!req.user) {
                return false;
            }

            // 3. User logged in:
            // Own post
            if (post.author._id.toString() === req.user._id.toString()) {
                return true;
            }

            // Following
            return req.user.following.some((id) => id.toString() === post.author._id.toString());
        });

        const paginatedPosts = visiblePosts.slice(0, limit);

        res.json({
            posts: paginatedPosts,
            currentPage: page,
            totalPages: total ? Math.ceil(total / limit) : page + 1,
            totalPosts: total || 0,
        });
    } catch (error) {
        console.error('Get posts error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   GET /api/posts/bot-feed
// @desc    Get all active, public, real-user portal posts for Googlebot
// @access  Public (Optional Auth, but meant for guest bots)
router.get('/bot-feed', optionalProtect, async (req, res) => {
    try {
        const ua = req.headers['user-agent'] || '';
        const isGoogleBot = /googlebot|mediapartners-google/i.test(ua) || req.query.test === 'true';

        // Check if unauthenticated and is Googlebot (or testing)
        if (req.user || !isGoogleBot) {
            return res.status(403).json({ message: 'Access denied: Guest bot access only' });
        }

        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const skip = (page - 1) * limit;

        // Active, real-user accounts (not bots, not system accounts, not shadowbanned, not deleted)
        const realUsers = await User.find({
            isBot: { $ne: true },
            isSystemAccount: { $ne: true },
            isShadowbanned: { $ne: true },
            isDeleted: { $ne: true }
        }).distinct('_id');

        // Public portals
        const publicPortals = await Portal.find({ privacy: 'public' }).distinct('_id');

        // Construct query
        const query = {
            portal: { $in: publicPortals },
            author: { $in: realUsers },
            isArchived: { $ne: true }
        };

        const posts = await Post.find(query)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate(
                'author',
                'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted'
            )
            .populate('portal', 'name avatar privacy members badges customBadge isVerified')
            .populate({
                path: 'quotedPost',
                populate: [
                    { path: 'author', select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot' },
                    { path: 'portal', select: 'name avatar privacy members blockedUsers allowedUsers' }
                ]
            })
            .lean();

        res.json({ posts });
    } catch (error) {
        console.error('Get bot feed error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   POST /api/posts/download/cancel
// @desc    Immediately abort an in-flight download stream (cluster-safe across PM2 workers)
// @access  Public
router.post('/download/cancel', async (req, res) => {
    try {
        const dlToken = String(req.body?.dlToken || req.query?.dlToken || '').trim();
        if (!dlToken) {
            return res.status(400).json({ ok: false, message: 'dlToken is required' });
        }

        const localAbort = activeDownloadAborters.get(dlToken);
        if (typeof localAbort === 'function') {
            try { localAbort(); } catch (_) {}
        }

        if (pubClient) {
            await Promise.all([
                pubClient.set(`dl_cancel:${dlToken}`, '1', 'EX', 60).catch(() => {}),
                pubClient.publish(DL_CANCEL_CHANNEL, dlToken).catch(() => {}),
            ]);
        }

        return res.json({ ok: true, cancelled: true });
    } catch (err) {
        return res.status(500).json({ ok: false });
    }
});

// @route   GET /api/posts/download
// @desc    Download a file with custom content-disposition filename + live stream cancellation support
// @access  Public
router.get('/download', async (req, res) => {
    ensureDownloadCancelSubscriber();
    const dlToken = String(req.query?.dlToken || '').trim();
    const controller = new AbortController();
    let upstreamStream = null;
    let aborted = false;

    const abortDownload = () => {
        if (aborted) return;
        aborted = true;
        try { controller.abort(); } catch (_) {}
        try { upstreamStream?.destroy?.(); } catch (_) {}
        try {
            if (!res.destroyed) {
                res.destroy();
            }
        } catch (_) {}
    };

    try {
        let { url, filename } = req.query;
        if (!url) {
            return res.status(400).json({ message: 'URL is required' });
        }

        if (dlToken && pubClient) {
            const alreadyCancelled = await pubClient.get(`dl_cancel:${dlToken}`).catch(() => null);
            if (alreadyCancelled) {
                return res.status(499).end();
            }
        }

        if (dlToken) {
            activeDownloadAborters.set(dlToken, abortDownload);
        }

        req.on('close', () => {
            if (!res.writableEnded) {
                abortDownload();
            }
        });

        // Resolve relative proxy paths to absolute custom CDN domain (clean slashes)
        const R2_DOMAIN = 'https://cdn.oxypace.com.tr';
        if (url.startsWith('/r2-media/')) {
            url = `${R2_DOMAIN}/${url.substring(10).replace(/^\/+/, '')}`;
        } else if (url.startsWith('r2-media/')) {
            url = `${R2_DOMAIN}/${url.substring(9).replace(/^\/+/, '')}`;
        } else if (url.startsWith('/')) {
            url = `${R2_DOMAIN}/${url.replace(/^\/+/, '')}`;
        } else if (!url.startsWith('http')) {
            url = `${R2_DOMAIN}/${url.replace(/^\/+/, '')}`;
        } else if (url.includes('pub-094a78010abf4ebf9726834268946cb8.r2.dev')) {
            const tail = url.split('pub-094a78010abf4ebf9726834268946cb8.r2.dev')[1] || '';
            url = `${R2_DOMAIN}/${tail.replace(/^\/+/, '')}`;
        }

        const response = await axios.get(url, {
            responseType: 'stream',
            signal: controller.signal,
        });

        if (aborted) {
            response.data?.destroy?.();
            return;
        }

        upstreamStream = response.data;

        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename || 'file')}"`);
        res.setHeader('Content-Type', response.headers['content-type'] || 'application/octet-stream');
        if (response.headers['content-length']) {
            res.setHeader('Content-Length', response.headers['content-length']);
        }
        res.setHeader('Cache-Control', 'no-store');

        const cleanup = () => {
            if (dlToken) activeDownloadAborters.delete(dlToken);
        };
        res.on('close', cleanup);
        res.on('finish', cleanup);
        upstreamStream.on('error', () => {
            cleanup();
            if (!res.destroyed) {
                try { res.destroy(); } catch (_) {}
            }
        });

        upstreamStream.pipe(res);
    } catch (err) {
        if (dlToken) activeDownloadAborters.delete(dlToken);
        if (aborted || err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError' || err?.name === 'AbortError') {
            if (!res.destroyed && !res.headersSent) {
                return res.status(499).end();
            }
            return;
        }
        console.error('Download proxy error:', err);
        if (!res.headersSent) {
            res.status(500).json({ message: 'Download failed' });
        }
    }
});

// @route   GET /api/posts/archived
// @desc    Get logged in user's archived posts
// @access  Private
router.get('/archived', protect, async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const skip = (page - 1) * limit;

        const posts = await Post.find({ author: req.user._id, isArchived: true })
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate('author', 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge isDeleted isBot')
            .populate('portal', 'name avatar channels privacy badges customBadge isVerified')
            .populate({
                path: 'quotedPost',
                populate: [
                    { path: 'author', select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot' },
                    { path: 'portal', select: 'name avatar privacy members blockedUsers allowedUsers' },
                    {
                        path: 'quotedPost',
                        populate: [
                            { path: 'author', select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot' },
                            { path: 'portal', select: 'name avatar privacy members blockedUsers allowedUsers' }
                        ]
                    }
                ]
            });

        return res.json(posts);
    } catch (error) {
        console.error('Get archived posts error:', error);
        return res.status(500).json({ message: 'Server error' });
    }
});

// @route   PUT /api/posts/:id/archive
// @desc    Archive a post
// @access  Private
router.put('/:id/archive', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const post = await Post.findById(req.params.id);
        if (!post) {
            return res.status(404).json({ message: 'Post not found' });
        }

        if (post.author.toString() !== req.user._id.toString()) {
            return res.status(403).json({ message: 'Not authorized to archive this post' });
        }

        post.isArchived = true;
        await post.save();

        // Delete any notifications associated with this post
        await Notification.deleteMany({ post: post._id });

        // Emit socket event to notify other clients that the post was archived/deleted from active feeds
        const io = req.app.get('io');
        if (io) {
            io.emit('global:post_deleted', { _id: post._id.toString() });
        }

        res.json(post);
    } catch (error) {
        console.error('Archive post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   PUT /api/posts/:id/unarchive
// @desc    Unarchive a post
// @access  Private
router.put('/:id/unarchive', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const post = await Post.findById(req.params.id);
        if (!post) {
            return res.status(404).json({ message: 'Post not found' });
        }

        if (post.author.toString() !== req.user._id.toString()) {
            return res.status(403).json({ message: 'Not authorized to unarchive this post' });
        }

        post.isArchived = false;
        await post.save();

        res.json(post);
    } catch (error) {
        console.error('Unarchive post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   GET /api/posts/:id
// @desc    Get single post by ID
// @access  Public (Optional Auth)
router.get('/:id', optionalProtect, mongoIdValidation('id'), async (req, res) => {
    try {
        const post = await Post.findById(req.params.id)
            .populate('author', 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isShadowbanned isDeleted isBot')
            .populate('portal', 'name avatar privacy members blockedUsers allowedUsers badges customBadge isVerified')
            .populate({
                path: 'promotedPortal',
                select: 'name description avatar lowResAvatar banner privacy members joinRequests themeColor badges customBadge isVerified isNSFW status'
            })
            .populate({
                path: 'quotedPost',
                populate: [
                    { path: 'author', select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot' },
                    { path: 'portal', select: 'name avatar privacy members blockedUsers allowedUsers badges customBadge isVerified' },
                    {
                        path: 'quotedPost',
                        populate: [
                            { path: 'author', select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot' },
                            { path: 'portal', select: 'name avatar privacy members blockedUsers allowedUsers badges customBadge isVerified' }
                        ]
                    }
                ]
            })
            .lean();

        if (!post) {
            return res.status(404).json({ message: 'Post not found' });
        }

        // Format promotedPortal if present
        if (post.promotedPortal) {
            if (post.promotedPortal.isNSFW) {
                post.promotedPortal = null;
            } else {
                const viewerId = req.user?._id?.toString();
                const members = post.promotedPortal.members || [];
                post.promotedPortal.memberCount = members.length;
                if (viewerId) {
                    post.promotedPortal.isMember = members.some(m => (m._id || m).toString() === viewerId);
                    post.promotedPortal.isRequested = (post.promotedPortal.joinRequests || []).some(r => (r._id || r).toString() === viewerId);
                } else {
                    post.promotedPortal.isMember = false;
                    post.promotedPortal.isRequested = false;
                }
                delete post.promotedPortal.members;
                delete post.promotedPortal.joinRequests;
            }
        }

        // Shadowban Check
        if (post.author && post.author.isShadowbanned) {
            const viewerId = req.user?._id;
            const isAuthor = viewerId && viewerId.toString() === post.author._id.toString();
            if (!isAuthor) {
                return res.status(404).json({ message: 'Post not found' });
            }
        }

        // --- Portal Privacy Check ---
        let stripPrivatePortalForViewer = false;
        if (post.portal) {
            const viewerId = req.user?._id;
            const isAuthor = viewerId && viewerId.toString() === post.author._id.toString();
            const isSiteAdmin = Boolean(req.user?.isAdmin);

            if (!isAuthor && !isSiteAdmin) {
                const portal = post.portal;
                const isBlocked = viewerId && portal.blockedUsers?.some(id => id.toString() === viewerId.toString());

                if (isBlocked) {
                    return res.status(403).json({ message: 'Access denied to this portal' });
                }

                if (portal.privacy === 'private' || portal.privacy === 'restricted') {
                    const isMember = viewerId && portal.members?.some(id => id.toString() === viewerId.toString());
                    const isAllowed = viewerId && portal.allowedUsers?.some(id => id.toString() === viewerId.toString());

                    if (!isMember && !isAllowed) {
                        if (post.isPubliclyAccessible === true) {
                            // Post author explicitly enabled external quote/direct-link viewing:
                            // allow viewing this single post while keeping the parent private portal 100% locked.
                            stripPrivatePortalForViewer = true;
                        } else {
                            return res.status(403).json({ message: 'This post is in a private portal' });
                        }
                    }
                }
            }
        }

        // --- User Privacy Check ---
        if (post.author.settings?.privacy?.isPrivate && !post.isPubliclyAccessible) {
            // Not logged in -> cannot see private post
            if (!req.user) {
                return res.status(403).json({ message: 'This account is private' });
            }

            const isOwn = post.author._id.toString() === req.user._id.toString();
            const isFollowing = req.user.following.some(
                (id) => id.toString() === post.author._id.toString()
            );

            if (!isOwn && !isFollowing) {
                return res.status(403).json({ message: 'This account is private' });
            }
        }

        if (stripPrivatePortalForViewer) {
            const safePost = post.toObject ? post.toObject() : { ...post };
            if (safePost.portal && typeof safePost.portal === 'object') {
                safePost.portal = {
                    _id: safePost.portal._id,
                    name: safePost.portal.name,
                    avatar: safePost.portal.avatar,
                    lowResAvatar: safePost.portal.lowResAvatar,
                    banner: safePost.portal.banner,
                    description: safePost.portal.description,
                    privacy: safePost.portal.privacy,
                    badges: safePost.portal.badges,
                    customBadge: safePost.portal.customBadge,
                    isVerified: safePost.portal.isVerified,
                    memberCount: Array.isArray(safePost.portal.members) ? safePost.portal.members.length : 0,
                    isMember: false,
                };
            }
            return res.json(safePost);
        }

        res.json(post);
    } catch (error) {
        console.error('Get post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   PUT /api/posts/:id/accessibility
// @desc    Toggle public accessibility (for external quotes & direct post page) on a private portal post
// @access  Private (Post Author only)
router.put('/:id/accessibility', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const post = await Post.findById(req.params.id);
        if (!post) {
            return res.status(404).json({ message: 'Gönderi bulunamadı' });
        }
        const isAuthor = post.author && String(post.author) === String(req.user._id);
        if (!isAuthor && !req.user.isAdmin) {
            return res.status(403).json({ message: 'Yalnızca gönderi sahibi erişilebilirlik ayarını değiştirebilir' });
        }

        const nextValue =
            req.body?.isPubliclyAccessible !== undefined
                ? Boolean(req.body.isPubliclyAccessible)
                : !Boolean(post.isPubliclyAccessible);

        post.isPubliclyAccessible = nextValue;
        await post.save();

        res.json({
            _id: post._id,
            isPubliclyAccessible: post.isPubliclyAccessible,
            message: post.isPubliclyAccessible
                ? 'Gönderi alıntılarda ve özel gönderi bağlantısında herkes tarafından görüntülenebilir.'
                : 'Gönderi erişimi yalnızca portal üyeleri ile sınırlandırıldı.',
        });
    } catch (error) {
        console.error('Update post accessibility error:', error);
        res.status(500).json({ message: 'Erişilebilirlik ayarı güncellenemedi' });
    }
});

// @route   GET /api/posts/user/:userId
// @desc    Get posts by user ID
// @access  Public (Optional Auth)
router.get('/user/:userId', optionalProtect, mongoIdValidation('userId'), async (req, res) => {
    try {
        // Privacy Check First
        const targetUser = await User.findById(req.params.userId);
        if (!targetUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const viewerId = req.user?._id;
        const targetUserId = req.params.userId;
        const isAuthor = viewerId && viewerId.toString() === targetUserId;

        if (targetUser.isShadowbanned && !isAuthor) {
            return res.json({
                posts: [],
                currentPage: 1,
                totalPages: 0,
                totalPosts: 0
            });
        }

        if (targetUser.settings?.privacy?.isPrivate) {
            if (!req.user) {
                return res.status(403).json({ message: 'This account is private' });
            }

            const isOwn = req.params.userId === req.user._id.toString();
            // ensure following is array
            if (!req.user.following) {
                req.user.following = [];
            }
            const isFollowing = req.user.following.some(
                (id) => id.toString() === req.params.userId
            );

            if (!isOwn && !isFollowing) {
                return res.status(403).json({ message: 'This account is private' });
            }
        }

        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.min(parseInt(req.query.limit) || 50, 100);
        const skip = (page - 1) * limit;
        const filterType = req.query.filter;

        // --- Portal Privacy Filter ---
        // If the viewer is NOT the author, we must only show posts from portals they have access to

        let query = { author: targetUserId, isArchived: { $ne: true } };

        if (filterType === 'personal') {
            query.$or = [
                { portal: { $exists: false } },
                { portal: null }
            ];
        } else if (!isAuthor) {
            // Find all portals where the target user has posted
            const userPortalsIds = await Post.find({ author: targetUserId, isArchived: { $ne: true } }).distinct('portal');
            
            // Filter these portals by visibility to the current viewer
            const portalQuery = {
                _id: { $in: userPortalsIds.filter(id => id != null) },
                $or: [
                    { privacy: 'public' }
                ]
            };

            if (viewerId) {
                portalQuery.blockedUsers = { $ne: viewerId };
                portalQuery.$or.push({ members: viewerId });
                portalQuery.$or.push({ allowedUsers: viewerId });
            }
            
            const accessiblePortalIds = await Portal.find(portalQuery).distinct('_id');

            query.$or = [
                { portal: { $exists: false } },
                { portal: null },
                { portal: { $in: accessiblePortalIds } }
            ];
        }

        const posts = await Post.find(query)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate('author', 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge isDeleted isBot')
            .populate('portal', 'name avatar channels privacy badges customBadge isVerified') // Include privacy for secondary checks if needed
            .populate({
                path: 'quotedPost',
                populate: [
                    { path: 'author', select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot' },
                    { path: 'portal', select: 'name avatar privacy members blockedUsers allowedUsers' },
                    {
                        path: 'quotedPost',
                        populate: [
                            { path: 'author', select: 'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted isBot' },
                            { path: 'portal', select: 'name avatar privacy members blockedUsers allowedUsers' }
                        ]
                    }
                ]
            })
            .lean();

        // Resolve channel names from portal.channels subdocuments
        const postsWithChannelNames = posts.map(post => {
            const postObj = typeof post.toObject === 'function' ? post.toObject() : post;
            if (postObj.portal && postObj.channel && postObj.channel !== 'general' && postObj.portal.channels) {
                const matchedChannel = postObj.portal.channels.find(
                    ch => ch._id.toString() === postObj.channel
                );
                if (matchedChannel) {
                    postObj.channel = { _id: postObj.channel, name: matchedChannel.name };
                } else {
                    postObj.channel = { _id: postObj.channel, name: 'genel' };
                }
            } else if (postObj.portal && postObj.channel === 'general') {
                postObj.channel = { _id: 'general', name: 'genel' };
            }
            // Remove channels array from portal to keep response lean
            if (postObj.portal && postObj.portal.channels) {
                delete postObj.portal.channels;
            }
            return postObj;
        });

        const total = await Post.countDocuments(query);

        res.json({
            posts: postsWithChannelNames,
            currentPage: page,
            totalPages: Math.ceil(total / limit),
            totalPosts: total,
        });
    } catch (error) {
        console.error('Get user posts error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   DELETE /api/posts/:id
// @desc    Delete a post
// @access  Private
router.delete('/:id', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const post = await Post.findById(req.params.id);

        if (!post) {
            return res.status(404).json({ message: 'Post not found' });
        }

        // Check if user is the author or an admin
        const authorId = post.author && post.author._id ? post.author._id.toString() : (post.author ? post.author.toString() : '');
        if (authorId !== req.user._id.toString() && !req.user.isAdmin) {
            return res.status(403).json({ message: 'Not authorized to delete this post' });
        }

        // Resolve portal and channel names for permanent archive
        let portalName = '';
        let channelName = String(post.channel || 'general');
        if (post.portal) {
            try {
                const portalDoc = await Portal.findById(post.portal).select('name channels').lean();
                if (portalDoc) {
                    portalName = portalDoc.name || '';
                    if (post.channel && portalDoc.channels) {
                        const ch = portalDoc.channels.find(c => c._id?.toString() === post.channel.toString() || c.name === post.channel);
                        channelName = ch ? ch.name : String(post.channel);
                    }
                }
            } catch (e) {}
        }

        // Get author snapshot
        let authorSnapshot = null;
        try {
            const authorDoc = await User.findById(post.author).select('username profile.displayName profile.avatar').lean();
            if (authorDoc) {
                authorSnapshot = {
                    _id: authorDoc._id,
                    username: authorDoc.username,
                    displayName: authorDoc.profile?.displayName,
                    avatar: authorDoc.profile?.avatar
                };
            }
        } catch (e) {}

        const postSnapshot = {
            postId: post._id.toString(),
            title: post.title || '',
            content: post.content || '',
            mediaType: post.mediaType || 'none',
            media: post.media || '',
            pdfUrl: post.pdfUrl || '',
            pdfName: post.pdfName || '',
            pdfSize: post.pdfSize || 0,
            portalId: post.portal ? post.portal.toString() : null,
            portalName: portalName,
            channelId: post.channel ? post.channel.toString() : 'general',
            channelName: channelName,
            author: authorSnapshot,
            createdAt: post.createdAt,
            deletedAt: new Date(),
            deletedBy: req.user.username,
            likesCount: post.likeCount || (Array.isArray(post.likes) ? post.likes.length : 0),
            commentsCount: post.commentCount || 0,
            isDeleted: true
        };

        // Archive deleted post's R2 media keys for Admin R2 Explorer (files stay safely in R2 until manual purge)
        const postMediaKeys = extractPostR2Keys(post);
        if (postMediaKeys.length > 0) {
            recordDeletedMediaKeys({
                keys: postMediaKeys,
                sourceType: 'post',
                sourceId: String(post._id),
                ownerId: post.author || null,
                ownerUsername: authorSnapshot?.username || '',
                portalId: post.portal || null,
                portalName: portalName || '',
                contextSnippet: post.content || post.pdfName || '',
                deletedBy: req.user._id,
                deletedByUsername: req.user.username || '',
                originalCreatedAt: post.createdAt || null,
            }).catch(() => {});
        }

        await post.deleteOne();

        try {
            const io = req.app.get('io');
            if (io) {
                io.emit('global:post_deleted', { _id: post._id.toString() });
                if (post.portal) {
                    const sPortalId = post.portal.toString();
                    const sChannelId = post.channel ? post.channel.toString() : '';
                    io.to(`portal:${sPortalId}`).emit('post:deleted', { 
                        postId: post._id.toString(), 
                        portalId: sPortalId, 
                        channelId: sChannelId 
                    });
                    if (sChannelId) {
                        io.to(`channel:${sChannelId}`).emit('post:deleted', { 
                            postId: post._id.toString(), 
                            portalId: sPortalId, 
                            channelId: sChannelId 
                        });
                    }
                    io.emit('post:deleted', { 
                        postId: post._id.toString(), 
                        portalId: sPortalId, 
                        channelId: sChannelId 
                    });
                }
            }
        } catch (socketErr) {
            console.error('Socket emission error in delete:', socketErr);
        }

        logActivity({
            user: req.user._id,
            username: req.user.username,
            action: 'POST_DELETE',
            category: 'content',
            severity: 'warning',
            portal: post.portal,
            portalName: portalName,
            channel: channelName,
            targetId: post._id.toString(),
            targetType: 'Post',
            targetName: post.content ? post.content.substring(0, 30) : 'Silinen Gönderi',
            req,
            details: {
                ...postSnapshot,
                postSnapshot
            }
        });

        res.json({ message: 'Post deleted successfully' });
    } catch (error) {
        console.error('Delete post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// @route   PUT /api/posts/:id/pin
// @desc    Toggle pin status of a post
// @access  Private (Admin/Owner only)
router.put('/:id/pin', protect, mongoIdValidation('id'), async (req, res) => {
    try {
        const post = await Post.findById(req.params.id);
        if (!post) {
            return res.status(404).json({ message: 'Post not found' });
        }

        if (!post.portal) {
            return res.status(400).json({ message: 'Only portal posts can be pinned' });
        }

        // Check permissions
        const portal = await Portal.findById(post.portal);

        if (!portal) {
            return res.status(404).json({ message: 'Portal not found' });
        }

        const isOwner = portal.owner.toString() === req.user._id.toString();
        const isAdmin = portal.admins.some((a) => a.toString() === req.user._id.toString());

        if (!isOwner && !isAdmin) {
            return res.status(403).json({ message: 'Not authorized to pin posts in this portal' });
        }

        // Toggle pin status
        post.isPinned = !post.isPinned;
        post.pinnedAt = post.isPinned ? new Date() : null;
        await post.save();

        // Populate author for frontend update
        await post.populate(
            'author',
            'username profile.displayName profile.avatar profile.lowResAvatar verificationBadge customBadge settings.privacy isDeleted'
        );
        if (post.portal) {
            await post.populate('portal', 'name avatar icon privacy members badges customBadge isVerified');
        }

        try {
            const io = req.app.get('io');
            if (io && post.portal) {
                const sPortalId = post.portal._id ? post.portal._id.toString() : post.portal.toString();
                const sChannelId = post.channel ? post.channel.toString() : '';
                io.to(`portal:${sPortalId}`).emit('post:updated', post);
                if (sChannelId) {
                    io.to(`channel:${sChannelId}`).emit('post:updated', post);
                }
                io.emit('post:updated', post);
            }
        } catch (socketErr) {
            console.error('Socket emission error in pin:', socketErr);
        }

        res.json(post);
    } catch (error) {
        console.error('Pin post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

export default router;
