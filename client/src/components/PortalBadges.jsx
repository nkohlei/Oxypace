import React from 'react';
import Badge from './Badge';
import BadgeTooltip from './BadgeTooltip';
import { getImageUrl } from '../utils/imageUtils';
import './PortalBadges.css';

const PortalBadges = ({ portal, size = 18, interactive = false }) => {
    if (!portal) return null;

    // Badges list from portal
    const rawBadges = Array.isArray(portal.badges)
        ? portal.badges.filter(b => b && typeof b === 'string' && b !== 'none')
        : (typeof portal.badges === 'string' && portal.badges !== 'none' ? [portal.badges] : []);

    // Fallback: If badges array is empty, but isVerified is true, use 'verified'
    const systemBadges = rawBadges.length > 0
        ? rawBadges
        : (portal.isVerified ? ['verified'] : []);

    const hasCustom = Boolean(portal.customBadge && portal.customBadge.url);

    if (systemBadges.length === 0 && !hasCustom) return null;

    const shape = portal.customBadge?.shape || 'round';
    const borderStyle = portal.customBadge?.borderStyle || 'thin';
    const verifiedSize = Number(size) || 17.5;
    const customSize = Math.max(12, Math.round(verifiedSize * 0.875 * 2) / 2);
    const verifiedRem = `${Number((verifiedSize / 16).toFixed(4))}rem`;
    const customRem = `${Number((customSize / 16).toFixed(4))}rem`;

    return (
        <span
            className="portal-badges-container"
            style={{
                '--pb-size': verifiedRem,
                '--pb-custom-size': customRem,
            }}
            onClick={interactive ? (e) => e.stopPropagation() : undefined}
        >
            {systemBadges.map((slug, idx) => (
                <Badge key={`${slug}-${idx}`} type={slug} size={verifiedSize} interactive={interactive} />
            ))}
            {hasCustom && (
                <BadgeTooltip
                    label={portal.customBadge.name || 'Özel Portal Rozeti'}
                    affiliation={portal.customBadge.affiliation || portal.customBadge.linkedPortalName || ''}
                    description={portal.customBadge.description || ''}
                    allowClick={interactive}
                    preview={
                        <img
                            src={getImageUrl(portal.customBadge.url)}
                            alt={portal.customBadge.name || 'Özel Portal Rozeti'}
                        />
                    }
                >
                    <span className={`custom-badge-frame shape-${shape} border-${borderStyle}`}>
                        <img
                            src={getImageUrl(portal.customBadge.url)}
                            alt={portal.customBadge.name || 'Özel Portal Rozeti'}
                            className="custom-badge-icon"
                            loading="eager"
                            decoding="async"
                        />
                    </span>
                </BadgeTooltip>
            )}
        </span>
    );
};

export default PortalBadges;

