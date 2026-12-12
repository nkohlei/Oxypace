/**
 * Backfills lightweight `-chat.webp` image previews, `-vthumb.webp` video posters,
 * and exact `mediaWidth` / `mediaHeight` dimensions on all existing DM Message documents.
 *
 * Non-destructive & idempotent: keeps original full-res files in R2 intact for lightbox & download.
 * Run on OCI: node scripts/migrate-chat-media.js
 */
import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import Message from '../models/Message.js';
import { optimizeChatImage, optimizeChatVideo } from '../utils/feedMediaOptimizer.js';

const CONCURRENCY = 4;

async function main() {
    const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
    if (!mongoUri) {
        throw new Error('MONGODB_URI or MONGO_URI is required');
    }
    await mongoose.connect(mongoUri);
    console.log('✅ Connected to MongoDB');

    const docs = await Message.find({
        media: { $exists: true, $nin: [null, ''] },
        $or: [
            { mediaThumbnail: { $in: [null, ''] } },
            { mediaThumbnail: { $exists: false } },
            { mediaWidth: { $in: [null, 0] } },
            { mediaWidth: { $exists: false } },
        ],
    })
        .select('_id media mediaType mediaThumbnail mediaWidth mediaHeight')
        .lean();

    console.log(`🔎 Found ${docs.length} chat media message(s) needing preview/dimension backfill.`);

    let imgOk = 0;
    let vidOk = 0;
    let skipped = 0;
    let failed = 0;
    let savedBytes = 0;

    let idx = 0;
    const worker = async () => {
        while (idx < docs.length) {
            const i = idx++;
            const msg = docs[i];
            const lowerUrl = String(msg.media || '').toLowerCase().split('?')[0];
            const mime = String(msg.mediaType || '').toLowerCase();
            const isVideo = mime.startsWith('video/') || /\.(mp4|webm|ogg|mov|m4v|mkv)$/i.test(lowerUrl);
            const isImage = !isVideo && (mime.startsWith('image/') || /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i.test(lowerUrl));

            if (!isImage && !isVideo) {
                skipped++;
                continue;
            }

            try {
                const res = isVideo ? await optimizeChatVideo(msg.media) : await optimizeChatImage(msg.media);
                if (!res) {
                    skipped++;
                    continue;
                }
                const update = {};
                if (res.thumbnailUrl && !msg.mediaThumbnail) update.mediaThumbnail = res.thumbnailUrl;
                if (res.width > 0 && res.height > 0) {
                    update.mediaWidth = res.width;
                    update.mediaHeight = res.height;
                }
                if (Object.keys(update).length > 0) {
                    await Message.updateOne({ _id: msg._id }, { $set: update });
                    if (isVideo) vidOk++;
                    else {
                        imgOk++;
                        if (res.originalSize && res.previewSize && res.originalSize > res.previewSize) {
                            savedBytes += (res.originalSize - res.previewSize);
                        }
                    }
                } else {
                    skipped++;
                }
            } catch (err) {
                failed++;
                console.warn(`⚠️ Failed message ${msg._id}:`, err?.message || err);
            }
        }
    };

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

    console.log(`🎉 Chat media backfill complete!`);
    console.log(`   Images optimized : ${imgOk} (saved ${(savedBytes / (1024 * 1024)).toFixed(2)} MB across previews)`);
    console.log(`   Videos thumbnailed: ${vidOk}`);
    console.log(`   Skipped          : ${skipped}`);
    console.log(`   Failed           : ${failed}`);

    await mongoose.disconnect();
}

main().catch((err) => {
    console.error('❌ Migration failed:', err);
    process.exit(1);
});
