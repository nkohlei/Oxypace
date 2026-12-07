import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const ScrollToTop = () => {
    const { pathname } = useLocation();

    useEffect(() => {
        // Preserve exact scroll position when returning from PostDetail back to a portal feed
        try {
            const rawCtx = sessionStorage.getItem('oxypace_return_feed_context');
            if (rawCtx) {
                const ctx = JSON.parse(rawCtx);
                if (
                    ctx &&
                    ctx.pathname === pathname &&
                    Date.now() - (ctx.timestamp || 0) < 10 * 60 * 1000
                ) {
                    return;
                }
            }
        } catch (_) {}

        // Reset window scroll
        window.scrollTo(0, 0);

        // Reset the main scrollable area used in AppLayout
        const scrollArea = document.querySelector('.content-scroll-area');
        if (scrollArea) {
            scrollArea.scrollTo(0, 0);
        }
    }, [pathname]);

    return null;
};

export default ScrollToTop;
