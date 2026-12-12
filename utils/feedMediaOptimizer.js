import sharp from 'sharp';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import r2 from '../config/r2.js';
import Post from '../models/Post.js';
import Message from '../models/Message.js';
import { constructProxiedUrl } from './mediaConfig.js';

const execFileAsync = promisify(execFile);

const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export const extractR2KeyFromUrl = (raw = '') => {
    let val = String(raw || '').trim();
    if (!val) return '';
    if (val.startsWith('blob:') || val.startsWith('data:') || val.startsWith('/defaults/')) return '';
    if (val.includes('/api/media/')) {
        val = val.substring(val.indexOf('/api/media/') + 11);
        try { val = decodeURIComponent(val); } catch (_) {}
    }
    const prefixes = [
        (process.env.R2_PUBLIC_DOMAIN || 'https://cdn.oxypace.com.tr').replace(/\/$/, ''),
        'https://cdn.oxypace.com.tr',
        'https://pub-094a78010abf4ebf9726834268946cb8.r2.dev',
        'https://oxypace.com.tr/r2-media/',
        '/r2-media/',
        'r2-media/',
    ];
    for (const p of prefixes) {
        if (val.startsWith(p)) {
            val = val.substring(p.length);
            break;
        }
    }
    val = val.split('?')[0].split('#')[0].replace(/^\/+/, '');
    if (val.startsWith('http://') || val.startsWith('https://')) return '';
    return val;
};

const streamToBuffer = async (body) => {
    if (!body) return null;
    if (Buffer.isBuffer(body)) return body;
    if (typeof body.transformToByteArray === 'function') {
        return Buffer.from(await body.transformToByteArray());
    }
    const chunks = [];
    for await (const chunk of body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
};

/**
 * Generates a lightweight retina WebP feed variant (~60-150 KB, max 1280px) for a post image
 * and extracts its true display width & height (EXIF orientation aware) so feed renders at
 * exact Frame-0 dimensions with zero layout shift while Lightbox/Download keeps 100% original.
 */
export async function optimizePostImageForFeed(urlOrKey) {
    const r2Key = extractR2KeyFromUrl(urlOrKey);
    if (!r2Key) return null;

    const lower = r2Key.toLowerCase();
    if (lower.endsWith('.svg')) return null;

    const bucketName = process.env.R2_BUCKET_NAME || 'oxypace';
    try {
        const obj = await r2.send(new GetObjectCommand({ Bucket: bucketName, Key: r2Key }));
        const inputBuf = await streamToBuffer(obj.Body);
        if (!inputBuf || inputBuf.length === 0) return null;

        const meta = await sharp(inputBuf, { animated: true, limitInputPixels: false }).metadata();
        const isRotated90 = meta.orientation && meta.orientation >= 5 && meta.orientation <= 8;
        const rawW = meta.width || 0;
        const rawH = meta.pageHeight || meta.height || 0;
        const displayW = isRotated90 ? rawH : rawW;
        const displayH = isRotated90 ? rawW : rawH;
        const isAnimated = Boolean((meta.pages && meta.pages > 1) || lower.endsWith('.gif'));

        if (isAnimated) {
            return {
                feedUrl: constructProxiedUrl(r2Key),
                width: displayW,
                height: displayH,
                originalSize: inputBuf.length,
                feedSize: inputBuf.length,
                skippedTranscode: true,
            };
        }

        // If already a tiny <= 90 KB WebP feed-sized image, reuse directly
        if (lower.endsWith('-feed.webp') || (lower.endsWith('.webp') && inputBuf.length <= 95 * 1024 && displayW <= 1280)) {
            return {
                feedUrl: constructProxiedUrl(r2Key),
                width: displayW,
                height: displayH,
                originalSize: inputBuf.length,
                feedSize: inputBuf.length,
                skippedTranscode: true,
            };
        }

        const outBuf = await sharp(inputBuf, { limitInputPixels: false })
            .rotate()
            .resize(1280, 1600, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 84, effort: 4, smartSubsample: true })
            .toBuffer();

        // Only store feed variant if it meaningfully saves bandwidth (or is converting heavy PNG/JPG)
        if (outBuf.length >= inputBuf.length * 0.95 && lower.endsWith('.webp')) {
            return {
                feedUrl: constructProxiedUrl(r2Key),
                width: displayW,
                height: displayH,
                originalSize: inputBuf.length,
                feedSize: inputBuf.length,
                skippedTranscode: true,
            };
        }

        const dotIdx = r2Key.lastIndexOf('.');
        const baseKey = dotIdx > 0 ? r2Key.substring(0, dotIdx) : r2Key;
        const feedKey = `${baseKey}-feed.webp`;

        await r2.send(new PutObjectCommand({
            Bucket: bucketName,
            Key: feedKey,
            Body: outBuf,
            ContentType: 'image/webp',
            CacheControl: IMMUTABLE_CACHE_CONTROL,
        }));

        return {
            feedUrl: constructProxiedUrl(feedKey),
            feedKey,
            width: displayW,
            height: displayH,
            originalSize: inputBuf.length,
            feedSize: outBuf.length,
            skippedTranscode: false,
        };
    } catch (err) {
        console.warn('[FeedMediaOptimizer] Skipped:', r2Key, err?.message || err);
        return null;
    }
}

/**
 * Generates feed WebP variants + exact mediaDimensions for a Post document and saves them to MongoDB.
 */
export async function generateFeedVariantsForPost(postId) {
    try {
        const post = await Post.findById(postId).select('media mediaType feedMedia mediaDimensions').lean();
        if (!post || !post.media) return null;
        if (post.mediaType !== 'image' && post.mediaType !== 'gif') return null;

        const isArray = Array.isArray(post.media);
        const list = isArray ? post.media.filter(Boolean) : [post.media];
        if (list.length === 0) return null;

        const results = await Promise.all(list.map((u) => optimizePostImageForFeed(u)));
        const feedUrls = list.map((orig, idx) => results[idx]?.feedUrl || orig);
        const dims = results.map((r) => ({
            width: r?.width || 0,
            height: r?.height || 0,
        }));

        const hasAnyDim = dims.some((d) => d.width > 0 && d.height > 0);
        const update = {
            feedMedia: isArray ? feedUrls : feedUrls[0],
        };
        if (hasAnyDim) {
            update.mediaDimensions = dims;
        }

        await Post.updateOne({ _id: postId }, { $set: update });
        return { postId, results, update };
    } catch (err) {
        console.warn('[FeedMediaOptimizer] Post variant error:', postId, err?.message || err);
        return null;
    }
}

/**
 * Generates an ultra-fast WebP chat bubble preview (~18-45 KB, max 680px) + EXIF-aware display
 * width & height for a chat image message. Full original remains untouched for lightbox & download.
 */
export async function optimizeChatImage(urlOrKey) {
    const r2Key = extractR2KeyFromUrl(urlOrKey);
    if (!r2Key) return null;

    const lower = r2Key.toLowerCase();
    if (lower.endsWith('.svg')) return null;

    const bucketName = process.env.R2_BUCKET_NAME || 'oxypace';
    try {
        const obj = await r2.send(new GetObjectCommand({ Bucket: bucketName, Key: r2Key }));
        const inputBuf = await streamToBuffer(obj.Body);
        if (!inputBuf || inputBuf.length === 0) return null;

        const meta = await sharp(inputBuf, { animated: true, limitInputPixels: false }).metadata();
        const isRotated90 = meta.orientation && meta.orientation >= 5 && meta.orientation <= 8;
        const rawW = meta.width || 0;
        const rawH = meta.pageHeight || meta.height || 0;
        const displayW = isRotated90 ? rawH : rawW;
        const displayH = isRotated90 ? rawW : rawH;
        const isAnimated = Boolean((meta.pages && meta.pages > 1) || lower.endsWith('.gif'));

        if (isAnimated) {
            return {
                thumbnailUrl: constructProxiedUrl(r2Key),
                width: displayW,
                height: displayH,
                originalSize: inputBuf.length,
                previewSize: inputBuf.length,
                skippedTranscode: true,
            };
        }

        if (lower.endsWith('-chat.webp') || (lower.endsWith('.webp') && inputBuf.length <= 55 * 1024 && displayW <= 680)) {
            return {
                thumbnailUrl: constructProxiedUrl(r2Key),
                width: displayW,
                height: displayH,
                originalSize: inputBuf.length,
                previewSize: inputBuf.length,
                skippedTranscode: true,
            };
        }

        const outBuf = await sharp(inputBuf, { limitInputPixels: false })
            .rotate()
            .resize(680, 900, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 80, effort: 4, smartSubsample: true })
            .toBuffer();

        const dotIdx = r2Key.lastIndexOf('.');
        const baseKey = dotIdx > 0 ? r2Key.substring(0, dotIdx) : r2Key;
        const chatKey = `${baseKey}-chat.webp`;

        await r2.send(new PutObjectCommand({
            Bucket: bucketName,
            Key: chatKey,
            Body: outBuf,
            ContentType: 'image/webp',
            CacheControl: IMMUTABLE_CACHE_CONTROL,
        }));

        return {
            thumbnailUrl: constructProxiedUrl(chatKey),
            chatKey,
            width: displayW,
            height: displayH,
            originalSize: inputBuf.length,
            previewSize: outBuf.length,
            skippedTranscode: false,
        };
    } catch (err) {
        console.warn('[ChatMediaOptimizer] Image skipped:', r2Key, err?.message || err);
        return null;
    }
}

/**
 * Extracts rotation-aware display width/height and a lightweight WebP poster thumbnail (~15-35 KB)
 * for a chat video message so chat bubbles never spawn heavy <video> decoders or collapse to 0px.
 */
export async function optimizeChatVideo(urlOrKey) {
    const r2Key = extractR2KeyFromUrl(urlOrKey);
    if (!r2Key) return null;

    const publicUrl = constructProxiedUrl(r2Key);
    const bucketName = process.env.R2_BUCKET_NAME || 'oxypace';
    const tmpFrame = path.join(os.tmpdir(), `chat-vthumb-${Date.now()}-${Math.round(Math.random() * 1e9)}.jpg`);

    let width = 0;
    let height = 0;
    let thumbnailUrl = null;

    try {
        try {
            const { stdout } = await execFileAsync('ffprobe', [
                '-v', 'error',
                '-select_streams', 'v:0',
                '-show_entries', 'stream=width,height:stream_tags=rotate:stream_side_data=rotation',
                '-of', 'json',
                publicUrl,
            ], { timeout: 20000 });
            const parsed = JSON.parse(stdout || '{}');
            const st = parsed.streams?.[0];
            if (st) {
                let w = Number(st.width) || 0;
                let h = Number(st.height) || 0;
                let rot = Number(st.tags?.rotate || 0);
                if (!rot && Array.isArray(st.side_data_list)) {
                    const sd = st.side_data_list.find((d) => typeof d.rotation === 'number');
                    if (sd) rot = Math.abs(sd.rotation);
                }
                if (Math.abs(rot) === 90 || Math.abs(rot) === 270) {
                    const tmp = w; w = h; h = tmp;
                }
                width = w;
                height = h;
            }
        } catch (_) {}

        try {
            await execFileAsync('ffmpeg', [
                '-y',
                '-ss', '0.1',
                '-i', publicUrl,
                '-frames:v', '1',
                '-vf', 'scale=640:-2:force_original_aspect_ratio=decrease',
                '-q:v', '4',
                tmpFrame,
            ], { timeout: 25000 });

            if (fs.existsSync(tmpFrame)) {
                const rawThumb = await fs.promises.readFile(tmpFrame);
                if (rawThumb.length > 0) {
                    const webpBuf = await sharp(rawThumb)
                        .webp({ quality: 78, effort: 4 })
                        .toBuffer();
                    const dotIdx = r2Key.lastIndexOf('.');
                    const baseKey = dotIdx > 0 ? r2Key.substring(0, dotIdx) : r2Key;
                    const thumbKey = `${baseKey}-vthumb.webp`;
                    await r2.send(new PutObjectCommand({
                        Bucket: bucketName,
                        Key: thumbKey,
                        Body: webpBuf,
                        ContentType: 'image/webp',
                        CacheControl: IMMUTABLE_CACHE_CONTROL,
                    }));
                    thumbnailUrl = constructProxiedUrl(thumbKey);
                    if (!width || !height) {
                        const tMeta = await sharp(rawThumb).metadata();
                        width = tMeta.width || 0;
                        height = tMeta.height || 0;
                    }
                }
            }
        } catch (ffErr) {
            console.warn('[ChatMediaOptimizer] Video thumb skipped:', r2Key, ffErr?.message || ffErr);
        }

        if (!thumbnailUrl && !width && !height) return null;
        return { thumbnailUrl, width, height };
    } finally {
        try {
            if (fs.existsSync(tmpFrame)) fs.unlinkSync(tmpFrame);
        } catch (_) {}
    }
}

/**
 * Generates & persists chat media preview thumbnail + exact dimensions on a Message document
 * and notifies both participants via Socket.IO `messageUpdated`.
 */
export async function generateChatMediaMetadata(messageId, io = null) {
    try {
        const msg = await Message.findById(messageId)
            .select('sender recipient media mediaType mediaThumbnail mediaWidth mediaHeight')
            .lean();
        if (!msg || !msg.media) return null;

        const lowerUrl = String(msg.media).toLowerCase().split('?')[0];
        const mime = String(msg.mediaType || '').toLowerCase();
        const isVideo = mime.startsWith('video/') || /\.(mp4|webm|ogg|mov|m4v|mkv)$/i.test(lowerUrl);
        const isImage = !isVideo && (mime.startsWith('image/') || /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i.test(lowerUrl));

        if (!isImage && !isVideo) return null;

        const result = isVideo ? await optimizeChatVideo(msg.media) : await optimizeChatImage(msg.media);
        if (!result) return null;

        const update = {};
        if (result.thumbnailUrl && !msg.mediaThumbnail) {
            update.mediaThumbnail = result.thumbnailUrl;
        }
        if (result.width > 0 && result.height > 0) {
            update.mediaWidth = result.width;
            update.mediaHeight = result.height;
        }
        if (Object.keys(update).length === 0) return null;

        await Message.updateOne({ _id: messageId }, { $set: update });

        if (io) {
            const payload = { _id: messageId, ...update };
            if (msg.sender) io.to(String(msg.sender)).emit('messageUpdated', payload);
            if (msg.recipient) io.to(String(msg.recipient)).emit('messageUpdated', payload);
        }
        return { messageId, update, result };
    } catch (err) {
        console.warn('[ChatMediaOptimizer] Message metadata error:', messageId, err?.message || err);
        return null;
    }
}
