import mongoose from 'mongoose';

const deletedMediaRecordSchema = new mongoose.Schema(
    {
        r2Key: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            index: true,
        },
        sourceType: {
            type: String,
            enum: ['post', 'message', 'user_avatar', 'user_banner', 'portal_avatar', 'portal_banner', 'badge', 'other'],
            default: 'other',
        },
        sourceId: {
            type: String,
            default: '',
        },
        ownerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null,
        },
        ownerUsername: {
            type: String,
            default: '',
        },
        portalId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Portal',
            default: null,
        },
        portalName: {
            type: String,
            default: '',
        },
        contextSnippet: {
            type: String,
            default: '',
            maxlength: 240,
        },
        deletedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null,
        },
        deletedByUsername: {
            type: String,
            default: '',
        },
        originalCreatedAt: {
            type: Date,
            default: null,
        },
        deletedAt: {
            type: Date,
            default: Date.now,
            index: true,
        },
    },
    {
        timestamps: true,
    }
);

export default mongoose.model('DeletedMediaRecord', deletedMediaRecordSchema);
