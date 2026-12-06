import 'dotenv/config';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Post from '../models/Post.js';
import BotConfig from '../models/BotConfig.js';
import { normalizeExistingBotPostContent } from '../utils/botPostFormatter.js';

const BATCH_SIZE = 500;

async function main() {
    const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
    if (!mongoUri) {
        console.error('❌ MONGODB_URI is not set');
        process.exit(1);
    }

    await mongoose.connect(mongoUri);

    // 1. Clear emoji postPrefix on all BotConfig documents
    const cfgRes = await BotConfig.updateMany(
        { postPrefix: { $ne: '' } },
        { $set: { postPrefix: '' } }
    );
    console.log(`✅ BotConfig prefixes cleared: matched=${cfgRes.matchedCount}, modified=${cfgRes.modifiedCount}`);

    // 2. Find all bot users
    const botUsers = await User.find({ isBot: true }).select('_id username').lean();
    const botIds = botUsers.map((b) => b._id);
    console.log(`🤖 Found ${botUsers.length} bot accounts: ${botUsers.map((b) => b.username).join(', ')}`);

    if (botIds.length === 0) {
        await mongoose.disconnect();
        return;
    }

    // 3. Stream all bot posts in batches and update cleanly with bulkWrite
    const cursor = Post.find({ author: { $in: botIds }, content: { $type: 'string', $ne: '' } })
        .select('_id content')
        .lean()
        .cursor({ batchSize: BATCH_SIZE });

    let scanned = 0;
    let updated = 0;
    let ops = [];

    for await (const post of cursor) {
        scanned++;
        const nextContent = normalizeExistingBotPostContent(post.content);
        if (nextContent && nextContent !== post.content) {
            ops.push({
                updateOne: {
                    filter: { _id: post._id },
                    update: { $set: { content: nextContent } },
                },
            });
        }

        if (ops.length >= BATCH_SIZE) {
            const res = await Post.bulkWrite(ops, { ordered: false });
            updated += res.modifiedCount || 0;
            ops = [];
            if (scanned % 5000 === 0) {
                console.log(`⏳ Progress: scanned=${scanned}, updated=${updated}`);
            }
        }
    }

    if (ops.length > 0) {
        const res = await Post.bulkWrite(ops, { ordered: false });
        updated += res.modifiedCount || 0;
    }

    console.log(`✅ Migration complete: scanned=${scanned}, updated=${updated}`);
    await mongoose.disconnect();
}

main().catch((err) => {
    console.error('❌ Bot post migration failed:', err);
    process.exit(1);
});
