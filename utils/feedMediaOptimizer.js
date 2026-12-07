import sharp from 'sharp';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import r2 from '../config/r2.js';
import Post from '../models/Post.js';
import { constructProxiedUrl } from './mediaConfig.js';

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
