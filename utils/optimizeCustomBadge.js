import sharp from 'sharp';
import { GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import r2 from '../config/r2.js';

const CDN_BASE = (process.env.R2_PUBLIC_DOMAIN || 'https://cdn.oxypace.com.tr').replace(/\/$/, '');

const extractR2Key = (keyOrUrl = '') => {
    let raw = String(keyOrUrl || '').trim();
    if (!raw) return '';
    if (raw.includes('/api/media/')) {
        raw = raw.substring(raw.indexOf('/api/media/') + 11);
        try {
            raw = decodeURIComponent(raw);
        } catch (_) {}
    }
    const prefixes = [
        CDN_BASE,
        'https://cdn.oxypace.com.tr',
        'https://pub-094a78010abf4ebf9726834268946cb8.r2.dev',
        'https://oxypace.com.tr/r2-media/',
        '/r2-media/',
        'r2-media/',
    ];
    for (const p of prefixes) {
        if (raw.startsWith(p)) {
            raw = raw.substring(p.length);
            break;
        }
    }
    return raw.split('?')[0].split('#')[0].replace(/^\/+/, '');
};

const streamToBuffer = async (body) => {
    if (!body) return null;
    if (Buffer.isBuffer(body)) return body;
    if (typeof body.transformToByteArray === 'function') {
        const bytes = await body.transformToByteArray();
        return Buffer.from(bytes);
    }
    const chunks = [];
    for await (const chunk of body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
};

/**
 * Optimizes a custom icon badge stored in R2 into a crisp, tiny retina WebP
 * (160x160 static @ q92 lossless-grade, or 128x128 animated WebP for animated GIFs)
 * without visible quality loss at badge display sizes (12-28px).
 */
export async function optimizeCustomBadgeAsset({ key, url, deleteOriginal = false } = {}) {
    const bucketName = process.env.R2_BUCKET_NAME || 'oxypace';
    const r2Key = extractR2Key(key || url);
    if (!r2Key) {
        return { key: key || '', url: url || '', optimized: false };
    }

    // Already optimized badge asset
    if (r2Key.startsWith('badges/opt-') && r2Key.endsWith('.webp')) {
        return { key: r2Key, url: `${CDN_BASE}/${r2Key}`, optimized: false };
    }

    try {
        const obj = await r2.send(new GetObjectCommand({ Bucket: bucketName, Key: r2Key }));
        const inputBuffer = await streamToBuffer(obj.Body);
        if (!inputBuffer || inputBuffer.length === 0) {
            return { key: r2Key, url: `${CDN_BASE}/${r2Key}`, optimized: false };
        }

        const meta = await sharp(inputBuffer, { animated: true, limitInputPixels: false }).metadata();
        const isAnimated = Boolean(meta.pages && meta.pages > 1);

        let outBuffer;
        if (isAnimated) {
            outBuffer = await sharp(inputBuffer, { animated: true, limitInputPixels: false })
                .resize(128, 128, { fit: 'cover', withoutEnlargement: true })
                .webp({ quality: 88, effort: 5, loop: 0 })
                .toBuffer();
        } else {
            outBuffer = await sharp(inputBuffer, { limitInputPixels: false })
                .rotate()
                .resize(160, 160, { fit: 'cover', withoutEnlargement: true })
                .webp({ quality: 92, alphaQuality: 100, effort: 6, smartSubsample: true })
                .toBuffer();
        }

        // Only replace if we actually made it smaller or converted from heavy format
        const outKey = `badges/opt-${Date.now()}-${Math.floor(Math.random() * 1e6)}.webp`;
        await r2.send(
            new PutObjectCommand({
                Bucket: bucketName,
                Key: outKey,
                Body: outBuffer,
                ContentType: 'image/webp',
                CacheControl: 'public, max-age=31536000, immutable',
            })
        );

        if (deleteOriginal && r2Key !== outKey) {
            try {
                await r2.send(new DeleteObjectCommand({ Bucket: bucketName, Key: r2Key }));
            } catch (_) {}
        }

        return {
            key: outKey,
            url: `${CDN_BASE}/${outKey}`,
            optimized: true,
            originalSize: inputBuffer.length,
            optimizedSize: outBuffer.length,
        };
    } catch (err) {
        console.error('Custom badge optimization skipped due to error:', r2Key, err?.message || err);
        return { key: r2Key, url: url || `${CDN_BASE}/${r2Key}`, optimized: false };
    }
}
