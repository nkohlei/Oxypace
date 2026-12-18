import mongoose from 'mongoose';

const portalSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            minlength: 2,
            maxlength: 35,
        },
        description: {
            type: String,
            maxlength: 500,
            default: '',
        },
        owner: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        admins: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        ],
        members: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        ],
        memberJoinDates: [
            {
                user: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: 'User',
                    required: true,
                },
                joinedAt: {
                    type: Date,
                    default: Date.now,
                },
            },
        ],
        blockedUsers: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        ],
        privacy: {
            type: String,
            enum: ['public', 'private', 'restricted'],
            default: 'public',
        },
        allowedUsers: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        ],
        avatar: {
            type: String, // URL to uploaded image
            default: '/defaults/default-portal-avatar.svg',
        },
        lowResAvatar: {
            type: String,
            default: '',
        },
        banner: {
            type: String,
            default: '',
        },
        avatarHistory: [
            {
                url: { type: String, required: true },
                changedAt: { type: Date, default: Date.now },
                changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
            }
        ],
        bannerHistory: [
            {
                url: { type: String, required: true },
                changedAt: { type: Date, default: Date.now },
                changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
            }
        ],
        themeColor: {
            type: String,
            default: '#3b82f6', // Default blue
        },
        // Admin Management Fields
        isVerified: {
            type: Boolean,
            default: false,
        },
        badges: [
            {
                type: String, // e.g., 'official', 'verified', 'partner', 'gold', 'blue'
            }
        ],
        customBadge: {
            url: {
                type: String,
                default: '',
            },
            name: {
                type: String,
                default: '',
            },
            shape: {
                type: String,
                default: 'round',
            },
            borderStyle: {
                type: String,
                default: 'thin',
            },
            affiliation: {
                type: String,
                default: '',
            },
        },
        status: {
            type: String,
            enum: ['active', 'suspended', 'closed'],
            default: 'active',
        },
        isReadOnly: {
            type: Boolean,
            default: false,
        },
        isNSFW: {
            type: Boolean,
            default: false,
        },
        statusReason: {
            type: String, // Reason for suspension/closure
            default: '',
        },
        suspendedUntil: {
            type: Date, // When suspension expires (auto-reactivation)
            default: null,
        },
        warnings: [
            {
                message: String,
                date: { type: Date, default: Date.now },
                issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
            }
        ],
        alerts: [
            {
                message: { type: String, required: true, maxlength: 500 },
                createdAt: { type: Date, default: Date.now },
                expiresAt: { type: Date, required: true },
                issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
                isActive: { type: Boolean, default: true }
            }
        ],
        channels: [
            {
                name: {
                    type: String,
                    required: true,
                    trim: true,
                    minlength: 1,
                    maxlength: 100,
                },
                description: {
                    type: String,
                    default: '',
                    maxlength: 200,
                },
                type: {
                    type: String,
                    enum: ['text', 'voice', 'conference', 'image'],
                    default: 'text',
                },
                roomMode: {
                    type: String,
                    enum: ['free', 'stage'],
                    default: 'free',
                },
                maxParticipants: {
                    type: Number,
                    default: 25,
                },
                isPrivate: {
                    type: Boolean,
                    default: false,
                },
                isReadOnly: {
                    type: Boolean,
                    default: false,
                },
                defaultNotificationsEnabled: {
                    type: Boolean,
                    default: true,
                },
                order: {
                    type: Number,
                    default: 0,
                },
            },
        ],
        joinRequests: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        ],
        location: {
            lat: { type: Number, default: null },
            lng: { type: Number, default: null },
            label: { type: String, default: '' },
        },
        showOnMap: {
            type: Boolean,
            default: false,
        },
        liveRoomSettings: {
            watchPartyConsensusRule: {
                type: String,
                enum: ['all', 'majority', '1', '2', '3', '4'],
                default: 'all',
            },
        },
    },
    {
        timestamps: true,
    }
);

// Index for search performance
portalSchema.index({ name: 'text', description: 'text' });

export default mongoose.model('Portal', portalSchema);
