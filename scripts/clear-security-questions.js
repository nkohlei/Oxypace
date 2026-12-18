import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import User from '../models/User.js';

async function main() {
    if (!process.env.MONGODB_URI) {
        console.error('MONGODB_URI missing');
        process.exit(1);
    }
    await mongoose.connect(process.env.MONGODB_URI);
    const result = await User.updateMany(
        { securityAnswers: { $exists: true, $ne: [] } },
        { $set: { securityAnswers: [] } }
    );
    console.log(`Cleared securityAnswers on ${result.modifiedCount} user(s) (matched ${result.matchedCount}).`);
    await mongoose.disconnect();
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
