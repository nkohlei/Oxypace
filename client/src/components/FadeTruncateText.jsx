import React, { useEffect, useRef, memo } from 'react';

/**
 * Single-line text element that never wraps and fades out smoothly on its right edge
 * (instead of clipping abruptly or showing `...`) ONLY when its content actually overflows.
 */
const FadeTruncateText = ({ as: Component = 'span', className = '', children, ...rest }) => {
    const ref = useRef(null);

    useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;

        const checkOverflow = () => {
            const node = ref.current;
            if (!node) return;
            const isOverflowing = node.scrollWidth > node.clientWidth + 1;
            if (isOverflowing) {
                node.setAttribute('data-faded', 'true');
            } else {
                node.removeAttribute('data-faded');
            }
        };

        checkOverflow();

        let ro = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(checkOverflow);
            ro.observe(el);
        } else {
            window.addEventListener('resize', checkOverflow);
        }

        return () => {
            if (ro) {
                ro.disconnect();
            } else {
                window.removeEventListener('resize', checkOverflow);
            }
        };
    }, [children]);

    return (
        <Component ref={ref} className={`fade-truncate ${className}`.trim()} {...rest}>
            {children}
        </Component>
    );
};

export default memo(FadeTruncateText);
