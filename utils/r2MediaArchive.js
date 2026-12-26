import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import { R2_DOMAIN, constructProxiedUrl } from './mediaConfig.js';
import DeletedMediaRecord from '../models/DeletedMediaRecord.js';
import Post from '../models/Post.js';
import Message from '../models/Message.js';
import User from '../models/User.js';
import Portal from '../models/Portal.js';
import Comment from '../models/Comment.js';
import CustomBadge from '../models/CustomBadge.js';
import BlogPost from '../models/BlogPost.js';
import BlogAuthor from '../models/BlogAuthor.js';
import Feedback from '../models/Feedback.js';
import ActivityLog from '../models/ActivityLog.js';

const LEGACY_R2_DEV = 'https://pub-094a78010abf4ebf9726834268946cb8.r2.dev';
const KNOWN_CDN_HOSTS = [
    R2_DOMAIN,
    'https://cdn.oxypace.com.tr',
    LEGACY_R2_DEV,
    'https://api.oxypace.com.tr/api/media',
    'https://oxypace.com.tr/api/media',
    'https://api.oxypace.com.tr/r2-media',
    'https://oxypace.com.tr/r2-media',
];

/**
 * Normalizes any R2 URL, proxy path, or raw object key into a clean canonical R2 Key
 * (no leading slash, no query string, decoded URI segments).
 * Returns '' for external third-party URLs (YouTube, Tenor, GIPHY, Google avatars, local /defaults/).
 */
export function normalizeR2Key(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = raw.trim();
    if (!s || s.startsWith('data:') || s.startsWith('blob:')) return '';
    if (s.startsWith('/defaults/') || s.startsWith('defaults/')) return '';

    // Decode/unwrap nested proxy URLs (including legacy koyeb /api/media/https%3A%2F%2F...)
    for (let pass = 0; pass < 3; pass += 1) {
        const qIdx = s.indexOf('?');
        if (qIdx >= 0) s = s.slice(0, qIdx);
        const hIdx = s.indexOf('#');
        if (hIdx >= 0) s = s.slice(0, hIdx);

        let matched = false;
        for (const prefix of KNOWN_CDN_HOSTS) {
            if (prefix && s.startsWith(prefix)) {
                s = s.slice(prefix.length);
                matched = true;
                break;
            }
        }

        if (!matched) {
            if (s.includes('/api/media/')) {
                s = s.slice(s.indexOf('/api/media/') + 11);
                matched = true;
            } else if (s.includes('/r2-media/')) {
                s = s.slice(s.indexOf('/r2-media/') + 10);
                matched = true;
            } else if (/^https?:\/\//i.test(s)) {
                try {
                    const parsed = new URL(s);
                    const host = (parsed.hostname || '').toLowerCase();
                    if (host.endsWith('.r2.dev') || host.endsWith('.r2.cloudflarestorage.com') || host === 'cdn.oxypace.com.tr') {
                        s = parsed.pathname || '';
                        matched = true;
                    } else {
                        return ''; // External third-party URL (not in our R2 bucket)
                    }
                } catch (_) {
                    return '';
                }
            }
        }

        try {
            const decoded = decodeURIComponent(s);
            if (decoded !== s) {
                s = decoded;
                continue;
            }
        } catch (_) {}

        if (!matched) break;
    }

    s = s.replace(/^\/+/, '').replace(/\/{2,}/g, '/').trim();
    if (!s || s.startsWith('defaults/')) return '';
    return s;
}

export function extractPostR2Keys(post) {
    if (!post) return [];
    const keys = new Set();
    const add = (val) => {
        const k = normalizeR2Key(val);
        if (k) keys.add(k);
    };

    if (Array.isArray(post.media)) {
        post.media.forEach(add);
    } else if (typeof post.media === 'string') {
        add(post.media);
    }

    if (Array.isArray(post.feedMedia)) {
        post.feedMedia.forEach(add);
    } else if (typeof post.feedMedia === 'string') {
        add(post.feedMedia);
    }

    add(post.pdfUrl);
    add(post.pdfThumbnailUrl);
    add(post.videoThumbnail);
    add(post.gifUrl);
    add(post.videoUrl);
    add(post.lowVideoUrl);
    add(post.video144);
    add(post.video360);
    add(post.video720);
    add(post.video1080);
    add(post.video1440);
    add(post.video2160);

    if (post.videoQualities && typeof post.videoQualities === 'object') {
        Object.values(post.videoQualities).forEach(add);
    }

    if (Array.isArray(post.attachments)) {
        for (const att of post.attachments) {
            if (!att) continue;
            add(att.url);
            add(att.key);
            add(att.thumbnailUrl);
            add(att.coverUrl);
            add(att.lowResUrl);
            if (Array.isArray(att.folderFiles)) {
                att.folderFiles.forEach((ff) => add(ff?.url));
            }
        }
    }

    return Array.from(keys);
}

export function extractMessageR2Keys(msg) {
    if (!msg) return [];
    const keys = new Set();
    const add = (val) => {
        const k = normalizeR2Key(val);
        if (k) keys.add(k);
    };
    add(msg.media);
    add(msg.mediaUrl);
    add(msg.mediaThumbnail);
    add(msg.thumbnailUrl);
    if (Array.isArray(msg.attachments)) {
        for (const att of msg.attachments) {
            if (!att) continue;
            add(att.url);
            add(att.thumbnailUrl);
            add(att.coverUrl);
            if (Array.isArray(att.folderFiles)) {
                att.folderFiles.forEach((ff) => add(ff?.url));
            }
        }
    }
    return Array.from(keys);
}

export function classifyR2KeyCategory(key) {
    const lower = String(key || '').toLowerCase();
    const extMatch = lower.match(/\.([a-z0-9]{1,8})$/);
    const ext = extMatch ? extMatch[1] : '';

    if (lower.includes('badge') || lower.startsWith('badges/')) return { category: 'badge', ext };
    if (lower.includes('avatar') || lower.startsWith('avatars/')) return { category: 'avatar', ext };
    if (lower.includes('banner') || lower.startsWith('banners/')) return { category: 'banner', ext };

    if (['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', '3gp', 'm3u8', 'ts'].includes(ext)) {
        return { category: 'video', ext };
    }
    if (['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac', 'weba', 'amr', 'wma'].includes(ext)) {
        return { category: 'audio', ext };
    }
    if (ext === 'pdf') {
        return { category: 'pdf', ext };
    }
    if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'svg', 'heic', 'heif', 'ico'].includes(ext)) {
        return { category: 'image', ext };
    }
    return { category: 'file', ext };
}

/**
 * Records deleted platform media keys into DeletedMediaRecord (non-blocking)
 * while leaving the actual object stored safely in Cloudflare R2.
 */
export async function recordDeletedMediaKeys({
    keys = [],
    sourceType = 'other',
    sourceId = '',
    ownerId = null,
    ownerUsername = '',
    portalId = null,
    portalName = '',
    contextSnippet = '',
    deletedBy = null,
    deletedByUsername = '',
    originalCreatedAt = null,
}) {
    const uniqueKeys = Array.from(new Set((keys || []).map(normalizeR2Key).filter(Boolean)));
    if (uniqueKeys.length === 0) return;

    const now = new Date();
    const cleanSnippet = String(contextSnippet || '').trim().slice(0, 220);

    const ops = uniqueKeys.map((r2Key) => ({
        updateOne: {
            filter: { r2Key },
            update: {
                $set: {
                    sourceType,
                    sourceId: String(sourceId || ''),
                    ownerId: ownerId || null,
                    ownerUsername: String(ownerUsername || ''),
                    portalId: portalId || null,
                    portalName: String(portalName || ''),
                    contextSnippet: cleanSnippet,
                    deletedBy: deletedBy || null,
                    deletedByUsername: String(deletedByUsername || ''),
                    originalCreatedAt: originalCreatedAt || null,
                    deletedAt: now,
                },
            },
            upsert: true,
        },
    }));

    try {
        await DeletedMediaRecord.bulkWrite(ops, { ordered: false });
        invalidateR2InventoryCache();
    } catch (err) {
        console.warn('⚠️ [R2MediaArchive] recordDeletedMediaKeys warning:', err?.message || err);
    }
}

// Short-lived in-memory inventory cache (60s) so filtering, searching & paging are instant
let cachedInventory = null;
let cachedAtMs = 0;
const CACHE_TTL_MS = 60 * 1000;

export function invalidateR2InventoryCache() {
    cachedInventory = null;
    cachedAtMs = 0;
}

/**
 * Fetches ALL objects currently stored in Cloudflare R2 and cross-references them
 * against live MongoDB documents + deletion archive + ActivityLog snapshots.
 */
export async function getFullR2MediaInventory(r2Client, bucketName, forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && cachedInventory && now - cachedAtMs < CACHE_TTL_MS) {
        return cachedInventory;
    }

    // 1. Enumerate every object in Cloudflare R2 via paginated ListObjectsV2
    const allR2Objects = [];
    let continuationToken = undefined;
    let pageGuard = 0;

    while (pageGuard < 200) {
        pageGuard += 1;
        const cmd = new ListObjectsV2Command({
            Bucket: bucketName,
            MaxKeys: 1000,
            ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
        });
        const resp = await r2Client.send(cmd);
        if (Array.isArray(resp.Contents)) {
            for (const obj of resp.Contents) {
                if (!obj?.Key || obj.Key.endsWith('/')) continue;
                allR2Objects.push({
                    key: obj.Key,
                    size: Number(obj.Size) || 0,
                    lastModified: obj.LastModified ? new Date(obj.LastModified) : new Date(0),
                    etag: obj.ETag ? String(obj.ETag).replace(/"/g, '') : '',
                });
            }
        }
        if (!resp.IsTruncated || !resp.NextContinuationToken) break;
        continuationToken = resp.NextContinuationToken;
    }

    // 2. Parallel lightweight cross-reference queries across MongoDB
    const [posts, messages, users, portals, comments, customBadges, blogPosts, blogAuthors, feedbacks, deletedRecords, deleteLogs] = await Promise.all([
        Post.find({})
            .select('_id content author portal media feedMedia mediaType attachments pdfUrl pdfThumbnailUrl videoThumbnail gifUrl videoUrl lowVideoUrl video144 video360 video720 video1080 video1440 video2160 videoQualities isArchived createdAt')
            .populate('author', 'username profile.displayName')
            .populate('portal', 'name')
            .lean(),
        Message.find({
            $or: [
                { media: { $nin: [null, ''] } },
                { mediaThumbnail: { $nin: [null, ''] } },
                { 'attachments.0': { $exists: true } },
            ],
        })
            .select('_id content sender recipient media mediaThumbnail attachments createdAt')
            .populate('sender', 'username')
            .populate('recipient', 'username')
            .lean(),
        User.find({})
            .select('_id username profile.avatar profile.lowResAvatar profile.banner avatarHistory bannerHistory customBadge.url isDeleted createdAt')
            .lean(),
        Portal.find({})
            .select('_id name owner avatar lowResAvatar banner avatarHistory bannerHistory customBadge.url status createdAt')
            .populate('owner', 'username')
            .lean(),
        Comment.find({ media: { $nin: [null, ''] } })
            .select('_id content author media createdAt')
            .populate('author', 'username')
            .lean()
            .catch(() => []),
        CustomBadge.find({})
            .select('_id name key imageUrl createdAt')
            .lean()
            .catch(() => []),
        BlogPost.find({})
            .select('_id title image content author createdAt')
            .populate('author', 'username')
            .lean()
            .catch(() => []),
        BlogAuthor.find({})
            .select('_id name avatar createdAt')
            .lean()
            .catch(() => []),
        Feedback.find({ 'files.0': { $exists: true } })
            .select('_id subject files user createdAt')
            .populate('user', 'username')
            .lean()
            .catch(() => []),
        DeletedMediaRecord.find({}).lean().catch(() => []),
        ActivityLog.find({
            action: { $in: ['POST_DELETE', 'POST_CREATE', 'MEDIA_UPLOAD', 'ADMIN_DELETE_POST'] },
        })
            .select('action username portal createdAt details')
            .sort({ createdAt: -1 })
            .limit(4000)
            .lean()
            .catch(() => []),
    ]);

    // Build lookup maps: R2 key -> metadata
    const activeMap = new Map();
    const historyDeletedMap = new Map();
    const deletedRecordMap = new Map();
    const logHintMap = new Map();

    // Index all R2 optimization/rendition sibling variants by canonical parent stem across ALL folders
    // (covers on-demand ?w=640/-w320.webp renditions, -feed.webp, -chat.webp, -vthumb.webp,
    // and avatar/banner -medium/-thumbnail/-lowres/-anim/-static variants).
    const VARIANT_SUFFIX_RE = /-(w\d+|feed|chat|vthumb|thumbnail|medium|lowres|anim|static)$/i;
    const r2VariantKeysByStem = new Map();
    const extractMediaStem = (key) => {
        if (!key || typeof key !== 'string') return '';
        const noExt = key.replace(/\.[^/.]+$/, '');
        return noExt.replace(VARIANT_SUFFIX_RE, '');
    };
    const isDerivedOptimizationVariant = (key) => {
        if (!key || typeof key !== 'string') return false;
        const noExt = key.replace(/\.[^/.]+$/, '');
        return VARIANT_SUFFIX_RE.test(noExt);
    };
    for (const obj of allR2Objects) {
        if (isDerivedOptimizationVariant(obj.key)) {
            const stem = extractMediaStem(obj.key);
            if (stem) {
                if (!r2VariantKeysByStem.has(stem)) r2VariantKeysByStem.set(stem, []);
                r2VariantKeysByStem.get(stem).push(obj.key);
            }
        }
    }

    const setActive = (rawUrl, meta) => {
        const k = normalizeR2Key(rawUrl);
        if (!k) return;
        if (!activeMap.has(k)) {
            activeMap.set(k, meta);
        }
        // Protect derived optimization & responsive width variants of any active media object
        // so active cache renditions (-w640.webp, -feed.webp, -chat.webp, -thumbnail.webp, etc.)
        // are never misclassified as "Silinmiş" in Admin R2 Explorer.
        const stem = extractMediaStem(k);
        if (stem) {
            const variants = r2VariantKeysByStem.get(stem);
            if (variants) {
                for (const varKey of variants) {
                    if (!activeMap.has(varKey)) {
                        activeMap.set(varKey, {
                            ...meta,
                            isDerivedVariant: true,
                            contextSnippet: meta.contextSnippet
                                ? `${meta.contextSnippet} (optimize varyant)`
                                : 'Aktif medya (optimize varyant)',
                        });
                    }
                }
            }
        }
    };

    const setHistory = (rawUrl, meta) => {
        const k = normalizeR2Key(rawUrl);
        if (!k || activeMap.has(k)) return;
        if (!historyDeletedMap.has(k)) {
            historyDeletedMap.set(k, meta);
        }
    };

    for (const p of posts) {
        const keys = extractPostR2Keys(p);
        const fullContent = typeof p.content === 'string' ? p.content : '';
        const meta = {
            sourceType: 'post',
            sourceId: String(p._id),
            postId: String(p._id),
            portalId: p.portal?._id ? String(p.portal._id) : '',
            ownerUsername: p.author?.username || '',
            portalName: p.portal?.name || '',
            fullContent,
            contextSnippet: fullContent.trim().slice(0, 140),
            originalCreatedAt: p.createdAt || null,
            isArchived: Boolean(p.isArchived),
        };
        keys.forEach((k) => setActive(k, meta));
    }

    for (const m of messages) {
        const keys = extractMessageR2Keys(m);
        const senderName = m.sender?.username || '';
        const recipientName = m.recipient?.username || '';
        const meta = {
            sourceType: 'message',
            sourceId: String(m._id),
            ownerUsername: senderName,
            portalName: recipientName ? `DM → @${recipientName}` : 'Özel Mesaj',
            contextSnippet: String(m.content || '').trim().slice(0, 140),
            originalCreatedAt: m.createdAt || null,
        };
        keys.forEach((k) => setActive(k, meta));
    }

    for (const u of users) {
        const isDeletedUser = Boolean(u.isDeleted);
        const assignFn = isDeletedUser ? setHistory : setActive;
        assignFn(u.profile?.avatar, {
            sourceType: 'user_avatar',
            sourceId: String(u._id),
            ownerUsername: u.username || '',
            portalName: 'Kullanıcı Profili',
            contextSnippet: isDeletedUser ? 'Silinmiş hesap avatarı' : 'Aktif profil avatarı',
            originalCreatedAt: u.createdAt || null,
        });
        assignFn(u.profile?.lowResAvatar, {
            sourceType: 'user_avatar',
            sourceId: String(u._id),
            ownerUsername: u.username || '',
            portalName: 'Kullanıcı Profili',
            contextSnippet: isDeletedUser ? 'Silinmiş hesap avatarı (küçük)' : 'Aktif profil avatarı (küçük)',
            originalCreatedAt: u.createdAt || null,
        });
        assignFn(u.profile?.banner, {
            sourceType: 'user_banner',
            sourceId: String(u._id),
            ownerUsername: u.username || '',
            portalName: 'Kullanıcı Profili',
            contextSnippet: isDeletedUser ? 'Silinmiş hesap kapak görseli' : 'Aktif profil kapak görseli',
            originalCreatedAt: u.createdAt || null,
        });
        assignFn(u.customBadge?.url, {
            sourceType: 'badge',
            sourceId: String(u._id),
            ownerUsername: u.username || '',
            portalName: 'Özel Rozet',
            contextSnippet: 'Kullanıcı özel rozeti',
            originalCreatedAt: u.createdAt || null,
        });

        if (Array.isArray(u.avatarHistory)) {
            for (const h of u.avatarHistory) {
                setHistory(h?.url, {
                    sourceType: 'user_avatar',
                    sourceId: String(u._id),
                    ownerUsername: u.username || '',
                    portalName: 'Eski Profil Avatarı',
                    contextSnippet: 'Değiştirilmiş/kaldırılmış profil avatarı',
                    deletedAt: h?.changedAt || null,
                    isHistoryVersion: true,
                });
            }
        }
        if (Array.isArray(u.bannerHistory)) {
            for (const h of u.bannerHistory) {
                setHistory(h?.url, {
                    sourceType: 'user_banner',
                    sourceId: String(u._id),
                    ownerUsername: u.username || '',
                    portalName: 'Eski Profil Kapağı',
                    contextSnippet: 'Değiştirilmiş/kaldırılmış profil kapağı',
                    deletedAt: h?.changedAt || null,
                    isHistoryVersion: true,
                });
            }
        }
    }

    for (const pt of portals) {
        const isClosed = pt.status === 'closed';
        const assignFn = isClosed ? setHistory : setActive;
        assignFn(pt.avatar, {
            sourceType: 'portal_avatar',
            sourceId: String(pt._id),
            ownerUsername: pt.owner?.username || '',
            portalName: pt.name || '',
            contextSnippet: 'Portal avatarı',
            originalCreatedAt: pt.createdAt || null,
        });
        assignFn(pt.lowResAvatar, {
            sourceType: 'portal_avatar',
            sourceId: String(pt._id),
            ownerUsername: pt.owner?.username || '',
            portalName: pt.name || '',
            contextSnippet: 'Portal avatarı (küçük)',
            originalCreatedAt: pt.createdAt || null,
        });
        assignFn(pt.banner, {
            sourceType: 'portal_banner',
            sourceId: String(pt._id),
            ownerUsername: pt.owner?.username || '',
            portalName: pt.name || '',
            contextSnippet: 'Portal banner görseli',
            originalCreatedAt: pt.createdAt || null,
        });
        assignFn(pt.customBadge?.url, {
            sourceType: 'badge',
            sourceId: String(pt._id),
            ownerUsername: pt.owner?.username || '',
            portalName: pt.name || '',
            contextSnippet: 'Portal özel rozeti',
            originalCreatedAt: pt.createdAt || null,
        });

        if (Array.isArray(pt.avatarHistory)) {
            for (const h of pt.avatarHistory) {
                setHistory(h?.url, {
                    sourceType: 'portal_avatar',
                    sourceId: String(pt._id),
                    ownerUsername: pt.owner?.username || '',
                    portalName: pt.name || '',
                    contextSnippet: 'Değiştirilmiş/kaldırılmış portal avatarı',
                    deletedAt: h?.changedAt || null,
                    isHistoryVersion: true,
                });
            }
        }
        if (Array.isArray(pt.bannerHistory)) {
            for (const h of pt.bannerHistory) {
                setHistory(h?.url, {
                    sourceType: 'portal_banner',
                    sourceId: String(pt._id),
                    ownerUsername: pt.owner?.username || '',
                    portalName: pt.name || '',
                    contextSnippet: 'Değiştirilmiş/kaldırılmış portal bannerı',
                    deletedAt: h?.changedAt || null,
                    isHistoryVersion: true,
                });
            }
        }
    }

    for (const c of comments) {
        setActive(c.media, {
            sourceType: 'comment',
            sourceId: String(c._id),
            ownerUsername: c.author?.username || '',
            portalName: 'Yorum Medyası',
            contextSnippet: String(c.content || '').trim().slice(0, 120),
            originalCreatedAt: c.createdAt || null,
        });
    }

    for (const b of customBadges) {
        setActive(b.key || b.imageUrl, {
            sourceType: 'badge',
            sourceId: String(b._id),
            ownerUsername: 'Sistem',
            portalName: 'Özel Rozet Kütüphanesi',
            contextSnippet: b.name || 'Özel Rozet',
            originalCreatedAt: b.createdAt || null,
        });
    }

    const r2InlineUrlRegex = /(?:https?:\/\/[^\s"'<>)]+(?:\.r2\.dev|cdn\.oxypace\.com\.tr|\/api\/media\/|\/r2-media\/)[^\s"'<>)]*|(?:posts|uploads|avatars|banners|badges|feedback)\/[a-zA-Z0-9._\-/]+)/g;
    for (const bp of blogPosts) {
        const bpMeta = {
            sourceType: 'blog',
            sourceId: String(bp._id),
            ownerUsername: bp.author?.username || 'Oxypace Blog',
            portalName: 'Oxypace Blog',
            contextSnippet: String(bp.title || '').trim().slice(0, 140),
            originalCreatedAt: bp.createdAt || null,
        };
        setActive(bp.image, bpMeta);
        if (typeof bp.content === 'string' && bp.content.length > 0) {
            const matches = bp.content.match(r2InlineUrlRegex);
            if (matches) matches.forEach((m) => setActive(m, bpMeta));
        }
    }

    for (const ba of blogAuthors) {
        setActive(ba.avatar, {
            sourceType: 'blog',
            sourceId: String(ba._id),
            ownerUsername: ba.name || 'Blog Yazarı',
            portalName: 'Oxypace Blog Yazarı',
            contextSnippet: 'Blog yazar avatarı',
            originalCreatedAt: ba.createdAt || null,
        });
    }

    for (const fb of feedbacks) {
        if (Array.isArray(fb.files)) {
            const fbMeta = {
                sourceType: 'feedback',
                sourceId: String(fb._id),
                ownerUsername: fb.user?.username || '',
                portalName: 'Talep / Geri Bildirim',
                contextSnippet: String(fb.subject || '').trim().slice(0, 140),
                originalCreatedAt: fb.createdAt || null,
            };
            fb.files.forEach((f) => setActive(f, fbMeta));
        }
    }

    for (const dr of deletedRecords) {
        if (dr?.r2Key) {
            deletedRecordMap.set(dr.r2Key, dr);
        }
    }

    for (const log of deleteLogs) {
        const d = log.details || {};
        const candidates = [
            d.media,
            d.mediaUrl,
            d.url,
            d.pdfUrl,
            d.videoThumbnail,
            d.postSnapshot?.media,
            d.postSnapshot?.pdfUrl,
            d.postSnapshot?.videoThumbnail,
        ];
        if (Array.isArray(d.postSnapshot?.media)) candidates.push(...d.postSnapshot.media);
        if (Array.isArray(d.postSnapshot?.attachments)) {
            d.postSnapshot.attachments.forEach((a) => {
                if (a?.url) candidates.push(a.url);
                if (a?.thumbnailUrl) candidates.push(a.thumbnailUrl);
                if (a?.coverUrl) candidates.push(a.coverUrl);
            });
        }
        for (const c of candidates) {
            const k = normalizeR2Key(c);
            if (k && !logHintMap.has(k)) {
                logHintMap.set(k, {
                    ownerUsername: log.username || '',
                    portalName: d.portalName || '',
                    contextSnippet: String(d.content || d.snippet || d.postSnapshot?.content || '').trim().slice(0, 140),
                    deletedAt: log.action?.includes('DELETE') ? log.createdAt : null,
                });
            }
        }
    }

    // 3. Classify and assemble final unified inventory
    let totalBytes = 0;
    let activeFiles = 0;
    let activeBytes = 0;
    let deletedFiles = 0;
    let deletedBytes = 0;
    const categoryCounts = {
        image: 0,
        video: 0,
        audio: 0,
        pdf: 0,
        file: 0,
        avatar: 0,
        banner: 0,
        badge: 0,
    };

    const items = allR2Objects.map((obj) => {
        const key = obj.key;
        const segments = key.split('/');
        const folder = segments.length > 1 ? segments[0] : 'root';
        const fileName = segments[segments.length - 1] || key;
        const { category, ext } = classifyR2KeyCategory(key);
        const url = constructProxiedUrl(key) || `${R2_DOMAIN}/${key}`;
        const lastMod = obj.lastModified instanceof Date && !Number.isNaN(obj.lastModified.getTime())
            ? obj.lastModified
            : new Date(0);
        const dateKey = lastMod.getTime() > 0 ? lastMod.toISOString().slice(0, 10) : '0000-00-00';

        totalBytes += obj.size;
        if (categoryCounts[category] !== undefined) {
            categoryCounts[category] += 1;
        }

        const activeMeta = activeMap.get(key);
        if (activeMeta) {
            activeFiles += 1;
            activeBytes += obj.size;
            const isPostSource = activeMeta.sourceType === 'post' && Boolean(activeMeta.sourceId);
            return {
                key,
                fileName,
                folder,
                ext,
                category,
                url,
                size: obj.size,
                lastModified: lastMod.toISOString(),
                dateKey,
                status: 'active',
                sourceType: activeMeta.sourceType || 'other',
                sourceId: activeMeta.sourceId || '',
                postId: isPostSource ? String(activeMeta.sourceId) : '',
                portalId: activeMeta.portalId || '',
                ownerUsername: activeMeta.ownerUsername || '',
                portalName: activeMeta.portalName || '',
                fullContent: typeof activeMeta.fullContent === 'string' ? activeMeta.fullContent : '',
                contextSnippet: activeMeta.contextSnippet || '',
                isDerivedVariant: Boolean(activeMeta.isDerivedVariant),
                canEditPostDescription: isPostSource,
                deletedAt: null,
                isHistoryVersion: false,
            };
        }

        // Not referenced in any active document -> Platformdan Silinmiş (still preserved in R2)
        deletedFiles += 1;
        deletedBytes += obj.size;
        const delRec = deletedRecordMap.get(key);
        const histMeta = historyDeletedMap.get(key);
        const logHint = logHintMap.get(key);

        const inferredSource =
            delRec?.sourceType ||
            histMeta?.sourceType ||
            (folder.includes('message') ? 'message' : folder.includes('avatar') ? 'user_avatar' : folder.includes('banner') ? 'user_banner' : 'post');
        const resolvedDeletedSourceId = delRec?.sourceId || histMeta?.sourceId || '';

        return {
            key,
            fileName,
            folder,
            ext,
            category,
            url,
            size: obj.size,
            lastModified: lastMod.toISOString(),
            dateKey,
            status: 'deleted',
            sourceType: inferredSource,
            sourceId: resolvedDeletedSourceId,
            postId: inferredSource === 'post' ? String(resolvedDeletedSourceId) : '',
            portalId: delRec?.portalId ? String(delRec.portalId) : '',
            ownerUsername: delRec?.ownerUsername || histMeta?.ownerUsername || logHint?.ownerUsername || '',
            portalName: delRec?.portalName || histMeta?.portalName || logHint?.portalName || '',
            fullContent: '',
            contextSnippet:
                delRec?.contextSnippet ||
                histMeta?.contextSnippet ||
                logHint?.contextSnippet ||
                'Platformdan silinmiş — R2 bulut depolamada saklı',
            isDerivedVariant: isDerivedOptimizationVariant(key),
            canEditPostDescription: false,
            deletedAt: delRec?.deletedAt || histMeta?.deletedAt || logHint?.deletedAt || null,
            deletedByUsername: delRec?.deletedByUsername || '',
            isHistoryVersion: Boolean(histMeta?.isHistoryVersion),
        };
    });

    // Compute related media links (same post / same source record / sibling optimization variants)
    const groupCounts = new Map();
    const resolveGroupKey = (it) => {
        if (it.sourceType === 'post' && it.sourceId) {
            return `post:${it.sourceId}`;
        }
        if (it.sourceId && ['message', 'blog', 'feedback', 'comment'].includes(it.sourceType)) {
            return `${it.sourceType}:${it.sourceId}`;
        }
        const stem = extractMediaStem(it.key);
        return stem ? `stem:${stem}` : '';
    };
    for (const it of items) {
        const gKey = resolveGroupKey(it);
        if (gKey) {
            groupCounts.set(gKey, (groupCounts.get(gKey) || 0) + 1);
        }
    }
    for (const it of items) {
        const gKey = resolveGroupKey(it);
        const count = gKey ? (groupCounts.get(gKey) || 1) : 1;
        it.relatedGroupId = gKey && (count > 1 || (it.sourceType === 'post' && it.sourceId)) ? gKey : '';
        it.relatedCount = count;
    }

    // Sort newest first by default
    items.sort((a, b) => new Date(b.lastModified) - new Date(a.lastModified));

    cachedInventory = {
        generatedAt: new Date().toISOString(),
        bucketName,
        summary: {
            totalFiles: items.length,
            totalBytes,
            activeFiles,
            activeBytes,
            deletedFiles,
            deletedBytes,
            categoryCounts,
        },
        items,
    };
    cachedAtMs = Date.now();
    return cachedInventory;
}
