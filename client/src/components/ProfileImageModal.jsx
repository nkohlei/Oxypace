import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Edit, Trash2 } from 'lucide-react';
import { DEFAULT_USER_AVATAR } from '../utils/imageUtils';
import { registerBackHandler } from '../utils/nativeBackHandler';
import './ProfileImageModal.css';

const ProfileImageModal = ({ isOpen, onClose, imageSrc, isOwnProfile, onEdit, onRemove, canRemove = false, username, fallbackAvatar = DEFAULT_USER_AVATAR }) => {
    const [imgError, setImgError] = useState(false);
    const onCloseRef = useRef(onClose);
    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    useEffect(() => {
        setImgError(false);
    }, [imageSrc, isOpen]);

    useEffect(() => {
        if (!isOpen) return undefined;
        return registerBackHandler(() => {
            onCloseRef.current?.();
            return true;
        }, 95);
    }, [isOpen]);

    if (!isOpen) return null;

    const resolvedSrc = imageSrc && !imgError ? imageSrc : fallbackAvatar;
    const isDefaultSvg = typeof resolvedSrc === 'string' && resolvedSrc.includes('/defaults/');

    const modalContent = (
        <div className="profile-image-modal-overlay" onClick={onClose}>
            <div className="profile-image-modal-content" onClick={(e) => e.stopPropagation()}>
                <button type="button" className="profile-image-modal-close" onClick={onClose} aria-label="Kapat">
                    <X size={24} strokeWidth={2} />
                </button>

                <div className="profile-image-container">
                    <img
                        src={resolvedSrc}
                        alt={username || 'Profil Fotoğrafı'}
                        className="profile-image-full"
                        onError={() => {
                            if (!imgError) setImgError(true);
                        }}
                    />
                </div>

                {isOwnProfile && (
                    <div className="profile-image-modal-actions">
                        <button
                            type="button"
                            className="profile-image-edit-btn"
                            onClick={() => {
                                onEdit?.();
                                onClose();
                            }}
                        >
                            <Edit size={17} strokeWidth={2} />
                            <span>Fotoğrafı Değiştir</span>
                        </button>
                        {canRemove && onRemove && (
                            <button
                                type="button"
                                className="profile-image-remove-btn"
                                onClick={() => {
                                    onRemove();
                                    onClose();
                                }}
                            >
                                <Trash2 size={17} strokeWidth={2} />
                                <span>Fotoğrafı Kaldır</span>
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );

    return createPortal(modalContent, document.body);
};

export default ProfileImageModal;
