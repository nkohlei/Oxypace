import mongoose from 'mongoose';

const postSchema = new mongoose.Schema(
    {
        author: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        portal: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Portal',
        },
        channel: {
            type: String, // 'general' or Channel ObjectId
            default: 'general',
        },
        content: {
            type: String,
            maxlength: 5000,
        },
        mediaType: {
            type: String,
            enum: ['none', 'image', 'gif', 'video', 'youtube', 'pdf', 'videoUrl', 'audio', 'file', 'folder', 'mixed'],
            default: 'none',
        },
        media: {
            type: mongoose.Schema.Types.Mixed, // String URL or Array of String URLs (100% original Ultra HD)
            default: '',
        },
        feedMedia: {
            type: mongoose.Schema.Types.Mixed, // Lightweight WebP feed preview URL(s); Lightbox & Download always use `media`
            default: '',
        },
        mediaDimensions: [
            {
                width: { type: Number, default: 0 },
                height: { type: Number, default: 0 },
                _id: false,
            },
        ],
        attachments: [
            {
                kind: {
                    type: String,
                    enum: ['image', 'gif', 'video', 'audio', 'pdf', 'file', 'folder', 'youtube', 'videoUrl'],
                    required: true,
                },
                url: { type: String, default: '' },
                key: { type: String, default: '' },
                name: { type: String, default: '' },
                mimeType: { type: String, default: '' },
                ext: { type: String, default: '' },
                size: { type: Number, default: 0 },
                thumbnailUrl: { type: String, default: '' },
                duration: { type: Number, default: 0 },
                width: { type: Number, default: 0 },
                height: { type: Number, default: 0 },
                youtubeId: { type: String, default: '' },
                folderName: { type: String, default: '' },
                fileCount: { type: Number, default: 0 },
                folderFiles: [
                    {
                        path: { type: String, default: '' },
                        size: { type: Number, default: 0 },
                        mimeType: { type: String, default: '' },
                    }
                ],
                isVoiceRecording: { type: Boolean, default: false },
                coverUrl: { type: String, default: '' },
                palette: { type: [String], default: [] },
            }
        ],
        pdfUrl: {
            type: String,
            default: '',
        },
        pdfThumbnailUrl: {
            type: String,
            default: '',
        },
        pdfName: {
            type: String,
            default: '',
        },
        pdfSize: {
            type: Number,
            default: 0,
        },
        likes: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        ],
        likeCount: {
            type: Number,
            default: 0,
        },
        commentCount: {
            type: Number,
            default: 0,
        },
        mentions: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        ],
        isPinned: {
            type: Boolean,
            default: false,
        },
        isPubliclyAccessible: {
            type: Boolean,
            default: false,
        },
        pinnedAt: {
            type: Date,
        },
        quotedPost: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Post',
        },
        promotedPortal: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Portal',
        },
        videoQualities: {
            high: { type: String, default: '' },
            low: { type: String, default: '' },
            p144: { type: String, default: '' },
            p360: { type: String, default: '' },
            p720: { type: String, default: '' },
            p1080: { type: String, default: '' },
            p1440: { type: String, default: '' },
            p2160: { type: String, default: '' },
            original: { type: String, default: '' }
        },
        videoOriginalHeight: {
            type: Number,
            default: 0,
        },
        videoOriginalWidth: {
            type: Number,
            default: 0,
        },
        videoWidth: {
            type: Number,
            default: 0,
        },
        videoHeight: {
            type: Number,
            default: 0,
        },
        videoThumbnail: {
            type: String,
            default: '',
        },
        video144: {
            type: String,
            default: '',
        },
        video360: {
            type: String,
            default: '',
        },
        video720: {
            type: String,
            default: '',
        },
        video1080: {
            type: String,
            default: '',
        },
        video1440: {
            type: String,
            default: '',
        },
        video2160: {
            type: String,
            default: '',
        },
        videoUrl: {
            type: String,
            default: '',
        },
        lowVideoUrl: {
            type: String,
            default: '',
        },
        transcodeError: {
            type: String,
            default: '',
        },
        isProcessing: {
            type: Boolean,
            default: false,
        },
        processingProgress: {
            type: Number,
            default: 0,
        },
        processingStage: {
            type: String,
            default: 'Kaliteler ayrıştırılıyor...',
        },
        estimatedTime: {
            type: String,
            default: 'Hesaplanıyor...',
        },
        isArchived: {
            type: Boolean,
            default: false,
        },
    },
    {
        timestamps: true,
    }
);

// Cleanup associated notifications when post is deleted
postSchema.pre('deleteOne', { document: true, query: false }, async function(next) {
    try {
        await mongoose.model('Notification').deleteMany({ post: this._id });
        next();
    } catch (err) {
        next(err);
    }
});

// Indexes for performance
postSchema.index({ author: 1, createdAt: -1 });
postSchema.index({ portal: 1, createdAt: -1 });
postSchema.index({ portal: 1, isArchived: 1, createdAt: -1 }); // Global & portal feed index
postSchema.index({ isArchived: 1, createdAt: -1 }); // Global feed without portal
postSchema.index({ portal: 1, author: 1, createdAt: -1 });
postSchema.index({ portal: 1, channel: 1, createdAt: -1 }); // Optimized feed query
postSchema.index({ likes: 1 });
postSchema.index({ mentions: 1 });

export default mongoose.model('Post', postSchema);
