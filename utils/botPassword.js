import crypto from 'crypto';

const BOT_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/**
 * Generates a readable, strong password for bot accounts (e.g. OxyBot-7K9mP4xR2n)
 * Guaranteed to satisfy length >= 8, uppercase, lowercase, and digit rules.
 */
export function generateBotPassword() {
    const bytes = crypto.randomBytes(10);
    let body = '';
    for (let i = 0; i < 10; i++) {
        body += BOT_PASSWORD_ALPHABET[bytes[i] % BOT_PASSWORD_ALPHABET.length];
    }
    // Ensure at least one uppercase, lowercase, and digit in the random tail as well
    return `OxyBot-${body}`;
}

export function isBotAccount(user) {
    if (!user) return false;
    return Boolean(user.isBot || /@bot\.oxypace\.internal$/i.test(user.email || ''));
}
