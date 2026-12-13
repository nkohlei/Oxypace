/**
 * scripts/optimize-portal-media.js
 *
 * One-time safe R2 + MongoDB optimization for legacy oversized portal banners,
 * portal avatars (static & animated GIF -> lightweight animated WebP), and
 * recent posts missing lightweight mediaPreviews.
 *
 * Non-destructive: never deletes originals in R2; uploads immutable WebP variants
 * with CacheControl: public, max-age=31536000, immutable.
 */
import 'dotenv/config';
import path from 'path';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import r2 from '../config/r2.js';
import Portal from '../models/Portal.js';
import Post from '../models/Post.js';

const BUCKET = process.env.R2_BUCKET_NAME || 'oxypace';
const CDN_BASE = (process.env.CDN_PUBLIC_DOMAIN || 'https://cdn.oxypace.com.tr').replace(/\/+$/, '');
const CACHE_CONTROL = 'public, max-age=31536000, immutable';

function extractR2Key(url) {
  if (!url || typeof url !== 'string') return null;
  let s = url.trim();
  if (!s || s.startsWith('/defaults/') || s.startsWith('data:') || s.startsWith('blob:')) return null;
  if (s.includes('/api/media/')) {
    s = s.substring(s.indexOf('/api/media/') + 11);
  }
  for (let i = 0; i < 3; i++) {
    if (s.includes('%2F') || s.includes('%3A') || s.includes('%2f') || s.includes('%3a')) {
      try { s = decodeURIComponent(s); } catch { break; }
    } else break;
  }
  if (s.includes('/api/media/')) {
    s = s.substring(s.indexOf('/api/media/') + 11);
  }
  s = s
    .replace(/^https?:\/\/cdn\.oxypace\.com\.tr\/?/i, '')
    .replace(/^https?:\/\/pub-[a-z0-9]+\.r2\.dev\/?/i, '')
    .replace(/^https?:\/\/[^/]+\/r2-media\/?/i, '')
    .split('?')[0]
    .split('#')[0]
    .replace(/^\/+/, '');
  if (!s || s.startsWith('http://') || s.startsWith('https://')) return null;
  return s;
}

async function headR2(key) {
  try {
    const res = await r2.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    return { exists: true, size: res.ContentLength || 0, type: res.ContentType || '' };
  } catch {
    return { exists: false, size: 0, type: '' };
  }
}

async function getR2Buffer(key) {
  const res = await r2.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  const chunks = [];
  for await (const chunk of res.Body) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function putR2Webp(key, buffer) {
  await r2.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    Body: buffer,
    ContentType: 'image/webp',
    CacheControl: CACHE_CONTROL,
  }));
}

async function optimizePortalBanner(portal) {
  const key = extractR2Key(portal.banner);
  if (!key) return null;
  const parsed = path.parse(key);
  const ext = (parsed.ext || '').toLowerCase();
  if (parsed.name.endsWith('-banner') && ext === '.webp') return null;

  const info = await headR2(key);
  if (!info.exists) return null;

  const isGif = ext === '.gif' || info.type === 'image/gif';
  if (isGif && info.size < 350 * 1024) return null; // small GIF already fast
  if (!isGif && ext === '.webp' && info.size < 180 * 1024) return null;

  const buf = await getR2Buffer(key);
  const targetKey = `${parsed.dir || 'banners'}/${parsed.name}-banner.webp`;

  let outBuf;
  if (isGif) {
    outBuf = await sharp(buf, { animated: true, limitInputPixels: false })
      .resize(640, 240, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 68, effort: 4 })
      .toBuffer();
  } else {
    outBuf = await sharp(buf, { limitInputPixels: false })
      .rotate()
      .resize(1280, 480, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toBuffer();
  }

  if (outBuf.length >= buf.length * 0.92 && ext === '.webp') return null;

  await putR2Webp(targetKey, outBuf);
  const newUrl = `${CDN_BASE}/${targetKey}`;
  console.log(`  [BANNER] ${portal.name}: ${(buf.length / 1024).toFixed(0)}KB -> ${(outBuf.length / 1024).toFixed(0)}KB (${targetKey})`);
  return newUrl;
}

async function optimizePortalAvatar(portal) {
  const key = extractR2Key(portal.avatar);
  if (!key) return null;
  const parsed = path.parse(key);
  const ext = (parsed.ext || '').toLowerCase();
  const folder = parsed.dir || 'avatars';
  const baseName = parsed.name;

  if (baseName.endsWith('-anim') && ext === '.webp') return null;

  const info = await headR2(key);
  if (!info.exists) return null;

  const isGif = ext === '.gif' || info.type === 'image/gif';

  if (isGif) {
    if (info.size < 300 * 1024) return null;
    const buf = await getR2Buffer(key);
    const animKey = `${folder}/${baseName}-anim.webp`;
    const outBuf = await sharp(buf, { animated: true, limitInputPixels: false })
      .resize(180, 180, { fit: 'cover' })
      .webp({ quality: 66, effort: 4 })
      .toBuffer();
    if (outBuf.length >= buf.length * 0.9) return null;
    await putR2Webp(animKey, outBuf);
    const newUrl = `${CDN_BASE}/${animKey}`;
    console.log(`  [AVATAR-ANIM] ${portal.name}: ${(buf.length / 1024).toFixed(0)}KB -> ${(outBuf.length / 1024).toFixed(0)}KB (${animKey})`);
    return { avatar: newUrl, lowResAvatar: newUrl };
  }

  // Static avatar: ensure -thumbnail.webp, -lowres.webp, -medium.webp exist in R2!
  const thumbKey = `${folder}/${baseName}-thumbnail.webp`;
  const lowKey = `${folder}/${baseName}-lowres.webp`;
  const medKey = `${folder}/${baseName}-medium.webp`;

  const [hThumb, hMed] = await Promise.all([headR2(thumbKey), headR2(medKey)]);
  if (hThumb.exists && hMed.exists) return null;

  const buf = await getR2Buffer(key);
  const inst = sharp(buf, { limitInputPixels: false }).rotate();
  const [thumbBuf, lowBuf, medBuf] = await Promise.all([
    inst.clone().resize(80, 80, { fit: 'cover' }).webp({ quality: 72 }).toBuffer(),
    inst.clone().resize(150, 150, { fit: 'cover' }).webp({ quality: 72 }).toBuffer(),
    inst.clone().resize(300, 300, { fit: 'cover' }).webp({ quality: 82 }).toBuffer(),
  ]);

  await Promise.all([
    putR2Webp(thumbKey, thumbBuf),
    putR2Webp(lowKey, lowBuf),
    putR2Webp(medKey, medBuf),
  ]);

  console.log(`  [AVATAR-VARIANTS] ${portal.name}: orig ${(buf.length / 1024).toFixed(0)}KB -> thumb ${(thumbBuf.length / 1024).toFixed(1)}KB, med ${(medBuf.length / 1024).toFixed(1)}KB`);
  return { avatar: `${CDN_BASE}/${key}`, lowResAvatar: `${CDN_BASE}/${lowKey}` };
}

async function backfillRecentPostPreviews() {
  // Backfill lightweight WebP feed previews for the latest 80 image posts that lack mediaPreviews
  const posts = await Post.find({
    mediaType: 'image',
    $or: [
      { mediaPreviews: { $exists: false } },
      { mediaPreviews: { $size: 0 } },
    ],
  })
    .sort({ createdAt: -1 })
    .limit(80);

  console.log(`\nChecking ${posts.length} recent image posts without mediaPreviews...`);
  let updated = 0;

  for (const post of posts) {
    const rawList = Array.isArray(post.mediaUrls) && post.mediaUrls.length > 0
      ? post.mediaUrls
      : (post.media ? [post.media] : []);
    if (rawList.length === 0) continue;

    const previews = [];
    let anyGenerated = false;

    for (const rawUrl of rawList) {
      const key = extractR2Key(rawUrl);
      if (!key) {
        previews.push(rawUrl);
        continue;
      }
      const parsed = path.parse(key);
      const ext = (parsed.ext || '').toLowerCase();
      if (ext === '.gif' || ext === '.svg') {
        previews.push(`${CDN_BASE}/${key}`);
        continue;
      }
      const previewKey = `${parsed.dir || 'posts'}/${parsed.name}-preview.webp`;
      const existing = await headR2(previewKey);
      if (existing.exists) {
        previews.push(`${CDN_BASE}/${previewKey}`);
        anyGenerated = true;
        continue;
      }
      const origInfo = await headR2(key);
      if (!origInfo.exists || origInfo.size < 180 * 1024) {
        previews.push(`${CDN_BASE}/${key}`);
        continue;
      }
      try {
        const buf = await getR2Buffer(key);
        const previewBuf = await sharp(buf, { limitInputPixels: false })
          .rotate()
          .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80, effort: 4 })
          .toBuffer();
        if (previewBuf.length < buf.length * 0.85) {
          await putR2Webp(previewKey, previewBuf);
          previews.push(`${CDN_BASE}/${previewKey}`);
          anyGenerated = true;
          console.log(`  [POST-PREVIEW] ${post._id}: ${(buf.length / 1024).toFixed(0)}KB -> ${(previewBuf.length / 1024).toFixed(0)}KB`);
        } else {
          previews.push(`${CDN_BASE}/${key}`);
        }
      } catch (err) {
        console.warn(`  [POST-PREVIEW-SKIP] ${post._id}: ${err.message}`);
        previews.push(rawUrl);
      }
    }

    if (anyGenerated) {
      post.mediaPreviews = previews;
      await post.save();
      updated++;
    }
  }
  console.log(`Updated ${updated} posts with lightweight mediaPreviews.`);
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not defined');
  await mongoose.connect(uri);
  console.log('Connected to MongoDB.');

  const portals = await Portal.find({});
  console.log(`Optimizing ${portals.length} portals...`);
  let portalsUpdated = 0;

  for (const portal of portals) {
    let dirty = false;
    try {
      const newBanner = await optimizePortalBanner(portal);
      if (newBanner) {
        portal.banner = newBanner;
        dirty = true;
      }
    } catch (e) {
      console.warn(`  [BANNER-ERR] ${portal.name}: ${e.message}`);
    }
    try {
      const newAv = await optimizePortalAvatar(portal);
      if (newAv) {
        portal.avatar = newAv.avatar;
        if (newAv.lowResAvatar) portal.lowResAvatar = newAv.lowResAvatar;
        dirty = true;
      }
    } catch (e) {
      console.warn(`  [AVATAR-ERR] ${portal.name}: ${e.message}`);
    }
    if (dirty) {
      await portal.save();
      portalsUpdated++;
    }
  }
  console.log(`Updated ${portalsUpdated} portals.`);

  await backfillRecentPostPreviews();

  await mongoose.disconnect();
  console.log('Done!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
