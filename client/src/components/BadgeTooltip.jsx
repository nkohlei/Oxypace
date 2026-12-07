import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import './BadgeTooltip.css';

let _tooltipSeq = 0;

/**
 * Replaces native browser `title` tooltips on verification & custom icon badges.
 * - Hover (desktop fine pointer): sleek Oxypace pill label
 * - Click / Tap (desktop & mobile): rich floating info card showing badge preview,
 *   title, and (if present) description / affiliation. When affiliation/description
 *   is absent on custom badges, displays ONLY the badge name cleanly.
 */
const BadgeTooltip = ({
    label,
    description = '',
    affiliation = '',
    preview = null,
    children,
    className = '',
    disabled = false,
    allowClick = false,
}) => {
    const triggerRef = useRef(null);
    const popoverRef = useRef(null);
    const instanceIdRef = useRef(`bt-${++_tooltipSeq}`);

    const [hovered, setHovered] = useState(false);
    const [opened, setOpened] = useState(false);
    const [coords, setCoords] = useState({ top: 0, left: 0, placement: 'top' });

    const isTouchPointer = () =>
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(hover: none)').matches;

    const computePosition = useCallback((isCard = false) => {
        const el = triggerRef.current;
        if (!el || typeof window === 'undefined') return;
        const rect = el.getBoundingClientRect();
        const estWidth = isCard ? 250 : 180;
        const estHeight = isCard ? 92 : 34;
        const vw = window.innerWidth;
        const margin = 10;

        let left = rect.left + rect.width / 2;
        left = Math.max(margin + estWidth / 2, Math.min(vw - margin - estWidth / 2, left));

        const spaceAbove = rect.top;
        const placement = spaceAbove > estHeight + 16 ? 'top' : 'bottom';
        const top = placement === 'top' ? rect.top - 8 : rect.bottom + 8;

        setCoords({ top, left, placement });
    }, []);

    // Close if another badge popover opens
    useEffect(() => {
        const onOtherOpen = (e) => {
            if (e.detail !== instanceIdRef.current) {
                setOpened(false);
                setHovered(false);
            }
        };
        window.addEventListener('oxypace:badge_popover_open', onOtherOpen);
        return () => window.removeEventListener('oxypace:badge_popover_open', onOtherOpen);
    }, []);

    // Close opened popover on outside tap, Escape, or scroll
    useEffect(() => {
        if (!opened) return undefined;
        computePosition(true);

        const handleOutside = (e) => {
            if (triggerRef.current?.contains(e.target)) return;
            if (popoverRef.current?.contains(e.target)) return;
            setOpened(false);
        };
        const handleKey = (e) => {
            if (e.key === 'Escape') setOpened(false);
        };
        const handleScroll = () => {
            setOpened(false);
            setHovered(false);
        };

        const timer = setTimeout(() => {
            document.addEventListener('mousedown', handleOutside);
            document.addEventListener('touchstart', handleOutside, { passive: true });
            document.addEventListener('keydown', handleKey);
            window.addEventListener('scroll', handleScroll, true);
        }, 0);

        return () => {
            clearTimeout(timer);
            document.removeEventListener('mousedown', handleOutside);
            document.removeEventListener('touchstart', handleOutside);
            document.removeEventListener('keydown', handleKey);
            window.removeEventListener('scroll', handleScroll, true);
        };
    }, [opened, computePosition]);

    if (disabled || !label) {
        return children;
    }

    const handleMouseEnter = () => {
        if (isTouchPointer() || opened) return;
        computePosition(false);
        setHovered(true);
    };

    const handleMouseLeave = () => {
        setHovered(false);
    };

    const handleClick = (e) => {
        if (!allowClick) return;
        e.preventDefault();
        e.stopPropagation();
        setHovered(false);
        setOpened((prev) => {
            const next = !prev;
            if (next) {
                window.dispatchEvent(new CustomEvent('oxypace:badge_popover_open', { detail: instanceIdRef.current }));
                computePosition(true);
            }
            return next;
        });
    };

    const hasDetails = Boolean((description && description.trim()) || (affiliation && affiliation.trim()));

    return (
        <>
            <span
                ref={triggerRef}
                className={`badge-tooltip-trigger ${allowClick ? 'is-clickable' : ''} ${className}`.trim()}
                onMouseEnter={handleMouseEnter}
                onMouseLeave={handleMouseLeave}
                onClick={allowClick ? handleClick : undefined}
                role={allowClick ? 'button' : undefined}
                tabIndex={allowClick ? -1 : undefined}
                aria-label={label}
            >
                {children}
            </span>

            {hovered && !opened && createPortal(
                <div
                    className={`oxy-badge-hover-pill placement-${coords.placement}`}
                    style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
                    role="tooltip"
                >
                    <span className="oxy-badge-hover-label">{label}</span>
                </div>,
                document.body
            )}

            {opened && createPortal(
                <div
                    ref={popoverRef}
                    className={`oxy-badge-info-popover placement-${coords.placement} ${hasDetails ? 'has-details' : 'title-only'}`}
                    style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
                    role="dialog"
                    aria-label={label}
                    onClick={(e) => e.stopPropagation()}
                >
                    <div className="oxy-badge-popover-row">
                        {preview && (
                            <span className="oxy-badge-popover-icon" aria-hidden="true">
                                {preview}
                            </span>
                        )}
                        <div className="oxy-badge-popover-body">
                            <div className="oxy-badge-popover-title">{label}</div>
                            {affiliation && (
                                <div className="oxy-badge-popover-affiliation">
                                    Bağlı olduğu: <strong>{affiliation}</strong>
                                </div>
                            )}
                            {description && (
                                <div className="oxy-badge-popover-desc">{description}</div>
                            )}
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </>
    );
};

export default BadgeTooltip;
