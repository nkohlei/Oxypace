import React from 'react';
import Badge from './Badge';
import BadgeTooltip from './BadgeTooltip';
import { getImageUrl } from '../utils/imageUtils';
import './UserBadges.css';

const UserBadges = ({ user, size = 18, interactive = false }) => {
    if (!user) return null;
    
    const hasVerified = !!user.verificationBadge && user.verificationBadge !== 'none';
    const hasCustom = !!(user.customBadge && user.customBadge.url);

    if (!hasVerified && !hasCustom) return null;

    const shape = user.customBadge?.shape || 'round';
    const borderStyle = user.customBadge?.borderStyle || 'thin';
    // Twitter/X exact optical ratio:
    // Verified badge spans ~95% of its tight 20.8 viewBox; affiliate/custom badge is 0.875x of verified size
    // (e.g., 17.5px verified -> 15.5px custom badge on desktop; proportionally 0.88x on mobile via CSS).
    const verifiedSize = Number(size) || 17.5;
    const customSize = Math.max(12, Math.round(verifiedSize * 0.875 * 2) / 2);
    const verifiedRem = `${Number((verifiedSize / 16).toFixed(4))}rem`;
    const customRem = `${Number((customSize / 16).toFixed(4))}rem`;

    return (
        <span
            className="user-badges-container"
            style={{
                '--ub-size': verifiedRem,
                '--ub-custom-size': customRem,
            }}
            onClick={interactive ? (e) => e.stopPropagation() : undefined}
        >
            {hasVerified && (
                <Badge type={user.verificationBadge} size={verifiedSize} interactive={interactive} />
            )}
            {hasCustom && (
                <BadgeTooltip
                    label={user.customBadge.name || 'Özel Rozet'}
                    affiliation={user.customBadge.affiliation || user.customBadge.linkedPortalName || ''}
                    description={user.customBadge.description || ''}
                    allowClick={interactive}
                    preview={
                        <img
                            src={getImageUrl(user.customBadge.url)}
                            alt={user.customBadge.name || 'Özel Rozet'}
                        />
                    }
                >
                    <span className={`custom-badge-frame shape-${shape} border-${borderStyle}`}>
                        <img
                            src={getImageUrl(user.customBadge.url)}
                            alt={user.customBadge.name || 'Özel Rozet'}
                            className="custom-badge-icon"
                            loading="eager"
                            decoding="async"
                            fetchpriority="high"
                        />
                    </span>
                </BadgeTooltip>
            )}
        </span>
    );
};

export default UserBadges;
