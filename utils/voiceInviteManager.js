import { pubClient } from '../sockets/redisAdapter.js';

export const DECLINE_BLOCK_MS = 10 * 60 * 1000; // 10 minutes
export const INVITE_COOLDOWN_MS = 30 * 1000; // 30 seconds

// Local fallback maps when Redis is unavailable (single-node dev or reconnect window)
const localDeclineBlocks = new Map(); // userId -> expiresAt (ms)
const localRoomCooldowns = new Map(); // `${portalId}:${channelId}:${targetUserId}` -> { expiresAt, invitedBy }

const isRedisReady = () => Boolean(pubClient && pubClient.isOpen);

const declineRedisKey = (userId) => `voice:invite:declined:${String(userId)}`;
const roomCooldownRedisKey = (portalId, channelId, targetUserId) =>
    `voice:invite:room:${String(portalId)}:${String(channelId)}:${String(targetUserId)}`;

const pruneLocalMap = (map, getExp) => {
    if (map.size < 2000) return;
    const now = Date.now();
    for (const [k, v] of map.entries()) {
        if (getExp(v) <= now) map.delete(k);
    }
};

/**
 * Mark a user as having explicitly declined a live room invitation.
 * Blocks ALL users across the platform from sending live room invites to this user for 10 minutes.
 */
export async function setUserInviteDeclined(userId, durationMs = DECLINE_BLOCK_MS) {
    const uid = String(userId || '').trim();
    if (!uid) return { blocked: false, expiresAt: 0, remainingSeconds: 0 };

    const now = Date.now();
    const expiresAt = now + durationMs;
    localDeclineBlocks.set(uid, expiresAt);
    pruneLocalMap(localDeclineBlocks, (v) => v);

    if (isRedisReady()) {
        try {
            await pubClient.set(declineRedisKey(uid), String(expiresAt), { PX: durationMs });
        } catch (err) {
            console.warn('[voiceInviteManager] Redis set decline warning:', err?.message || err);
        }
    }

    return {
        blocked: true,
        expiresAt,
        remainingSeconds: Math.ceil(durationMs / 1000),
    };
}

/**
 * Check if a user is currently blocked from receiving live room invites due to declining.
 */
export async function getUserInviteDeclineUntil(userId) {
    const uid = String(userId || '').trim();
    if (!uid) return { blocked: false, expiresAt: 0, remainingSeconds: 0 };

    const now = Date.now();
    let expiresAt = 0;

    if (isRedisReady()) {
        try {
            const raw = await pubClient.get(declineRedisKey(uid));
            if (raw) {
                const parsed = Number(raw);
                if (Number.isFinite(parsed) && parsed > now) {
                    expiresAt = parsed;
                    localDeclineBlocks.set(uid, parsed);
                }
            }
        } catch (err) {
            console.warn('[voiceInviteManager] Redis get decline warning:', err?.message || err);
        }
    }

    if (!expiresAt) {
        const localExp = localDeclineBlocks.get(uid) || 0;
        if (localExp > now) {
            expiresAt = localExp;
        } else if (localExp > 0) {
            localDeclineBlocks.delete(uid);
        }
    }

    if (expiresAt > now) {
        return {
            blocked: true,
            expiresAt,
            remainingSeconds: Math.max(1, Math.ceil((expiresAt - now) / 1000)),
        };
    }

    return { blocked: false, expiresAt: 0, remainingSeconds: 0 };
}

/**
 * Record a room-scoped invite cooldown (30s) when someone in a live room sends an invite to targetUserId.
 */
export async function setRoomUserInviteCooldown(portalId, channelId, targetUserId, invitedBy, invitedByName = '', durationMs = INVITE_COOLDOWN_MS) {
    const pid = String(portalId || '').trim();
    const cid = String(channelId || '').trim();
    const tid = String(targetUserId || '').trim();
    if (!pid || !cid || !tid) return { expiresAt: 0, remainingSeconds: 0 };

    const now = Date.now();
    const expiresAt = now + durationMs;
    const payload = {
        expiresAt,
        invitedBy: String(invitedBy || ''),
        invitedByName: String(invitedByName || ''),
    };
    const localKey = `${pid}:${cid}:${tid}`;
    localRoomCooldowns.set(localKey, payload);
    pruneLocalMap(localRoomCooldowns, (v) => v?.expiresAt || 0);

    if (isRedisReady()) {
        try {
            await pubClient.set(roomCooldownRedisKey(pid, cid, tid), JSON.stringify(payload), { PX: durationMs });
        } catch (err) {
            console.warn('[voiceInviteManager] Redis set room cooldown warning:', err?.message || err);
        }
    }

    return {
        expiresAt,
        remainingSeconds: Math.ceil(durationMs / 1000),
    };
}

/**
 * Check a single user's active room-scoped invite cooldown.
 */
export async function getRoomUserInviteCooldown(portalId, channelId, targetUserId) {
    const pid = String(portalId || '').trim();
    const cid = String(channelId || '').trim();
    const tid = String(targetUserId || '').trim();
    if (!pid || !cid || !tid) return { active: false, expiresAt: 0, remainingSeconds: 0, invitedBy: '' };

    const now = Date.now();
    let record = null;
    const localKey = `${pid}:${cid}:${tid}`;

    if (isRedisReady()) {
        try {
            const raw = await pubClient.get(roomCooldownRedisKey(pid, cid, tid));
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && Number(parsed.expiresAt) > now) {
                    record = parsed;
                    localRoomCooldowns.set(localKey, parsed);
                }
            }
        } catch (err) {
            console.warn('[voiceInviteManager] Redis get room cooldown warning:', err?.message || err);
        }
    }

    if (!record) {
        const localRec = localRoomCooldowns.get(localKey);
        if (localRec && localRec.expiresAt > now) {
            record = localRec;
        } else if (localRec) {
            localRoomCooldowns.delete(localKey);
        }
    }

    if (record && record.expiresAt > now) {
        return {
            active: true,
            expiresAt: record.expiresAt,
            remainingSeconds: Math.max(1, Math.ceil((record.expiresAt - now) / 1000)),
            invitedBy: record.invitedBy || '',
        };
    }

    return { active: false, expiresAt: 0, remainingSeconds: 0, invitedBy: '' };
}

/**
 * Batch-resolve active invite states (global 10m decline block OR room 30s cooldown) for a list of member IDs.
 * Decline block takes precedence over normal 30s invite cooldown.
 */
export async function getRoomInviteStates(portalId, channelId, userIds = []) {
    const pid = String(portalId || '').trim();
    const cid = String(channelId || '').trim();
    const uniqueIds = Array.from(new Set((userIds || []).map((id) => String(id || '').trim()).filter(Boolean)));
    const result = {};
    if (uniqueIds.length === 0) return result;

    const now = Date.now();

    if (isRedisReady()) {
        try {
            const declineKeys = uniqueIds.map((uid) => declineRedisKey(uid));
            const roomKeys = uniqueIds.map((uid) => roomCooldownRedisKey(pid, cid, uid));
            const [declineVals, roomVals] = await Promise.all([
                pubClient.mGet(declineKeys),
                pubClient.mGet(roomKeys),
            ]);

            uniqueIds.forEach((uid, idx) => {
                const decExp = declineVals?.[idx] ? Number(declineVals[idx]) : 0;
                if (Number.isFinite(decExp) && decExp > now) {
                    result[uid] = {
                        type: 'declined',
                        expiresAt: decExp,
                        remainingSeconds: Math.max(1, Math.ceil((decExp - now) / 1000)),
                    };
                    return;
                }
                const roomRaw = roomVals?.[idx];
                if (roomRaw) {
                    try {
                        const parsed = JSON.parse(roomRaw);
                        if (parsed && Number(parsed.expiresAt) > now) {
                            result[uid] = {
                                type: 'invited',
                                expiresAt: Number(parsed.expiresAt),
                                remainingSeconds: Math.max(1, Math.ceil((Number(parsed.expiresAt) - now) / 1000)),
                                invitedBy: parsed.invitedBy || '',
                                invitedByName: parsed.invitedByName || '',
                            };
                        }
                    } catch (_) {}
                }
            });
            return result;
        } catch (err) {
            console.warn('[voiceInviteManager] Redis batch mGet warning:', err?.message || err);
        }
    }

    // Fallback to local maps
    for (const uid of uniqueIds) {
        const decExp = localDeclineBlocks.get(uid) || 0;
        if (decExp > now) {
            result[uid] = {
                type: 'declined',
                expiresAt: decExp,
                remainingSeconds: Math.max(1, Math.ceil((decExp - now) / 1000)),
            };
            continue;
        }
        const roomRec = localRoomCooldowns.get(`${pid}:${cid}:${uid}`);
        if (roomRec && roomRec.expiresAt > now) {
            result[uid] = {
                type: 'invited',
                expiresAt: roomRec.expiresAt,
                remainingSeconds: Math.max(1, Math.ceil((roomRec.expiresAt - now) / 1000)),
                invitedBy: roomRec.invitedBy || '',
                invitedByName: roomRec.invitedByName || '',
            };
        }
    }
    return result;
}
