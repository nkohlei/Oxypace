import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema(
    {
        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
        },
        username: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            minlength: 3,
            maxlength: 35,
        },
        password: {
            type: String,
            required: function () {
                return !this.googleId; // Password required only if not Google OAuth
            },
        },
        googleId: {
            type: String,
            sparse: true,
            unique: true,
        },
        isAdmin: {
            type: Boolean,
            default: false,
        },
        fcmToken: {
            type: String,
            default: null,
        },
        isSystemAccount: {
            type: Boolean,
            default: false,
        },
        isBot: {
            type: Boolean,
            default: false,
        },
        botPassword: {
            type: String,
            default: '',
            select: false,
        },
        isVerified: {
            type: Boolean,
            default: false,
        },
        verificationBadge: {
            type: String,
            default: 'none',
        },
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
        verificationRequest: {
            status: {
                type: String,
                enum: ['none', 'pending', 'approved', 'rejected'],
                default: 'none',
            },
            badgeType: {
                type: String,
                default: 'blue',
            },
            category: {
                type: String,
                default: 'creator',
            },
            requestedAt: {
                type: Date,
            },
        },
        verificationToken: {
            type: String,
        },
        resetPasswordToken: {
            type: String,
        },
        resetPasswordExpires: {
            type: Date,
        },
        profile: {
            displayName: {
                type: String,
                default: function () {
                    return this.username;
                },
            },
            bio: {
                type: String,
                default: '',
                maxlength: 500,
            },
            location: {
                type: String,
                default: '',
                maxlength: 60,
                trim: true,
            },
            website: {
                type: String,
                default: '',
                maxlength: 120,
                trim: true,
            },
            avatar: {
                type: String,
                default: '/defaults/default-user-avatar.svg',
            },
            lowResAvatar: {
                type: String,
                default: '',
            },
            coverImage: {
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
        },
        followers: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        ],
        following: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        ],
        followRequests: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        ],
        joinedPortals: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Portal',
            },
        ],
        followerCount: {
            type: Number,
            default: 0,
        },
        followingCount: {
            type: Number,
            default: 0,
        },
        postCount: {
            type: Number,
            default: 0,
        },
        savedPosts: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Post',
            },
        ],
        hiddenPosts: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Post',
            },
        ],
        settings: {
            notifications: {
                email: { type: Boolean, default: true },
                push: { type: Boolean, default: true },
                messages: { type: Boolean, default: true },
                portalPosts: { type: Boolean, default: true },
                voiceInvites: { type: Boolean, default: true },
                portalEvents: { type: Boolean, default: true },
                mentions: { type: Boolean, default: true },
                likes: { type: Boolean, default: true },
                comments: { type: Boolean, default: true },
                friendRequests: { type: Boolean, default: true },
                security: { type: Boolean, default: true },
                accountUpdates: { type: Boolean, default: true },
                appUpdates: { type: Boolean, default: true },
                system: { type: Boolean, default: true },
            },
            privacy: {
                isPrivate: { type: Boolean, default: false },
                portalVisibility: {
                    type: String,
                    enum: ['public', 'friends', 'private'],
                    default: 'public',
                },
                showOnlineStatus: { type: Boolean, default: true },
                dmSettings: {
                    type: String,
                    enum: ['everyone', 'friends', 'none'],
                    default: 'everyone',
                },
                searchVisibility: { type: Boolean, default: true },
                readReceipts: { type: Boolean, default: true },
            },
            video: {
                playbackQuality: {
                    type: String,
                    enum: ['auto', 'performance', 'saver', 'lowest'],
                    default: 'auto',
                },
                downloadQuality: {
                    type: String,
                    enum: ['ask', '1080', '720', '360'],
                    default: 'ask',
                },
                downloadFormat: {
                    type: String,
                    enum: ['ask', 'mp4', 'original'],
                    default: 'ask',
                },
                autoplay: {
                    type: String,
                    enum: ['on', 'off'],
                    default: 'on',
                },
            }
        },
        lastActive: {
            type: Date,
        },
        fcmTokens: [
            {
                type: String,
            },
        ],
        portalNotificationSettings: [
            {
                portal: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: 'Portal',
                },
                mutedChannels: [
                    {
                        type: mongoose.Schema.Types.ObjectId,
                    }
                ],
                unmutedChannels: [
                    {
                        type: mongoose.Schema.Types.ObjectId,
                    }
                ],
                isAllMuted: {
                    type: Boolean,
                    default: false,
                }
            }
        ],
        isBanned: {
            type: Boolean,
            default: false,
        },
        banReason: {
            type: String,
            default: '',
        },
        banExpiresAt: {
            type: Date,
            default: null,
        },
        isShadowbanned: {
            type: Boolean,
            default: false,
        },
        lastIP: {
            type: String,
            default: '',
        },
        appVersion: {
            type: String,
            default: null,
        },
        versionCode: {
            type: Number,
            default: 0,
        },
        appPlatform: {
            type: String,
            default: 'web',
        },
        lastAppSyncAt: {
            type: Date,
            default: null,
        },
        otaVersion: {
            type: String,
            default: null,
        },
        lastOtaSyncAt: {
            type: Date,
            default: null,
        },
        // Sticky mobile app telemetry — NEVER overwritten by subsequent Web logins
        lastMobileAppVersion: {
            type: String,
            default: null,
        },
        lastMobileVersionCode: {
            type: Number,
            default: 0,
        },
        lastMobileOtaVersion: {
            type: String,
            default: null,
        },
        lastMobilePlatform: {
            type: String,
            default: null,
        },
        lastMobileSeenAt: {
            type: Date,
            default: null,
        },
        lastMobileIP: {
            type: String,
            default: '',
        },
        // Live per-IP / per-device mobile installation tracker
        mobileInstallations: [
            {
                deviceId: { type: String, default: '' },
                deviceName: { type: String, default: 'Android Cihaz' },
                platform: { type: String, default: 'android' },
                appVersion: { type: String, default: null },
                versionCode: { type: Number, default: 0 },
                otaVersion: { type: String, default: null },
                ip: { type: String, default: '' },
                isInstalled: { type: Boolean, default: true },
                firstSeenAt: { type: Date, default: Date.now },
                lastSeenAt: { type: Date, default: Date.now },
            },
        ],
        registeredDevices: [
            {
                deviceId: {
                    type: String,
                    required: true,
                },
                deviceName: {
                    type: String,
                    default: 'Bilinmeyen Cihaz',
                },
                deviceType: {
                    type: String,
                    default: 'web',
                },
                lastIP: {
                    type: String,
                    default: '',
                },
                firstSeenAt: {
                    type: Date,
                    default: Date.now,
                },
                lastSeenAt: {
                    type: Date,
                    default: Date.now,
                },
            },
        ],
        isDeleted: {
            type: Boolean,
            default: false,
        },
        deletedAt: {
            type: Date,
            default: null,
        },
        status: {
            type: String,
            enum: ['active', 'passive', 'banned'],
            default: 'active',
        },
        deletionReason: {
            type: String,
            default: '',
        },
        recoveryStatus: {
            type: String,
            enum: ['none', 'pending', 'approved', 'rejected'],
            default: 'none',
        },
        recoveryReason: {
            type: String,
            default: '',
        },
        recoveryAttempts: {
            type: Number,
            default: 0,
        },
        securityAnswers: [
            {
                question: String,
                answer: String,
            }
        ],
        isTouristAdmin: {
            type: Boolean,
            default: false,
        },
        touristAdminExpiresAt: {
            type: Date,
            default: null,
        },
        touristAdminPermissions: {
            type: mongoose.Schema.Types.Mixed,
            default: {}
        },
        assignedBy: {
            type: String,
            default: '',
        },
        // Token invalidation anchor — any JWT issued before this date is rejected.
        // Updated on password change, ban, or forced logout to instantly revoke all active sessions.
        tokenValidFrom: {
            type: Date,
            default: null,
        },
        passwordChangedAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
    }
);

// Hash password before saving
userSchema.pre('save', async function (next) {
    if (!this.isModified('password')) {
        return next();
    }

    if (this.password) {
        const salt = await bcrypt.genSalt(10);
        this.password = await bcrypt.hash(this.password, salt);
        // Record when password changed to invalidate prior tokens
        this.passwordChangedAt = new Date();
        this.tokenValidFrom = new Date();
    }
    next();
});

// Compare password method
userSchema.methods.comparePassword = async function (candidatePassword) {
    return await bcrypt.compare(candidatePassword, this.password);
};

export default mongoose.model('User', userSchema);
