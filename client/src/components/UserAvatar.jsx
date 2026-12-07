import React, { useState, useEffect, memo } from 'react';
import { getImageUrl, DEFAULT_USER_AVATAR } from '../utils/imageUtils';

const DEFAULT_AVATAR = DEFAULT_USER_AVATAR;

const UserAvatar = ({ src, alt, className = '', style = {}, size, onClick, onError, isDeleted, sizeType, loading = "eager" }) => {
    const [hasError, setHasError] = useState(false);

    useEffect(() => {
        setHasError(false);
    }, [src]);

    const handleImageError = (e) => {
        if (!hasError) {
            setHasError(true);
            // Fallback to original resolution avatar if thumbnail/medium fails to load (legacy files)
            const currentSize = getAvatarSizeType();
            if (src && currentSize !== 'original') {
                e.target.src = getImageUrl(src, 'original');
                return;
            }
        }
        e.target.src = DEFAULT_AVATAR;
        if (onError) onError(e);
    };

    const combinedStyle = {
        borderRadius: '50%',
        objectFit: 'cover',
        border: 'none',
        outline: 'none',
        display: 'block',
        aspectRatio: '1 / 1',
        overflow: 'hidden',
        flexShrink: 0,
        ...style
    };

    if (size) {
        const sizeVal = typeof size === 'number'
            ? `${Number((size / 16).toFixed(4))}rem`
            : size;
        combinedStyle.width = sizeVal;
        combinedStyle.height = sizeVal;
    }

    const numSize = parseInt(size, 10);
    if (!isNaN(numSize) && numSize <= 48) {
        combinedStyle.imageRendering = '-webkit-optimize-contrast';
    }

    const getAvatarSizeType = () => {
        if (sizeType) return sizeType;
        const numSize = parseInt(size, 10);
        if (!isNaN(numSize)) {
            if (numSize <= 80) return 'thumbnail';
            if (numSize <= 300) return 'medium';
            return 'original';
        }
        return 'thumbnail';
    };

    const resolvedSrc = src ? (src.startsWith('data:') ? src : getImageUrl(src, getAvatarSizeType())) : DEFAULT_AVATAR;
    const avatarSrc = isDeleted ? DEFAULT_AVATAR : resolvedSrc;

    return (
        <div
            style={{
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                aspectRatio: '1 / 1',
                borderRadius: '50%',
                overflow: 'hidden',
                width: combinedStyle.width,
                height: combinedStyle.height,
                minWidth: combinedStyle.width,
                minHeight: combinedStyle.height,
            }}
        >
            <img
                src={avatarSrc}
                onError={handleImageError}
                alt={alt || "Avatar"}
                className={`global-user-avatar ${className}`}
                style={{ ...combinedStyle, width: '100%', height: '100%' }}
                onClick={onClick}
                loading={loading}
                decoding="async"
                width={typeof size === 'number' ? size : 40}
                height={typeof size === 'number' ? size : 40}
            />
            {isDeleted && (
                <div style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    background: 'rgba(139, 0, 0, 0.4)', // dark red transparent layer
                    borderRadius: '50%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#ffcccc',
                    fontSize: '9px',
                    fontWeight: 'bold',
                    pointerEvents: 'none',
                    border: '1px solid rgba(239, 68, 68, 0.6)',
                    textShadow: '1px 1px 2px rgba(0,0,0,0.8)'
                }}>
                    SİLİNMİŞ
                </div>
            )}
        </div>
    );
};

export default memo(UserAvatar);
export { DEFAULT_AVATAR };
