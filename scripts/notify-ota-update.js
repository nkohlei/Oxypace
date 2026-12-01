import 'dotenv/config';
import mongoose from 'mongoose';
import { initFirebase } from '../utils/firebase.js';
import { broadcastOtaUpdateIfNeeded } from '../services/otaNotifyService.js';

async function main() {
    const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
    if (!mongoUri) {
        console.error('❌ MONGODB_URI is not set');
        process.exit(1);
    }

    initFirebase();
    await mongoose.connect(mongoUri);

    const force = process.argv.includes('--force');
    const result = await broadcastOtaUpdateIfNeeded({
        force,
        requireBundleFile: false,
        source: 'manual-cli',
    });

    if (result.skipped) {
        console.log(`ℹ️ [OTA Notify] Skipped (${result.reason}) for version=${result.version || 'unknown'}`);
    }

    await mongoose.disconnect();
}

main().catch((err) => {
    console.error('❌ [OTA Notify] Failed:', err);
    process.exit(1);
});
