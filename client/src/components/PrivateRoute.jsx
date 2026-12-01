import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { savePendingRedirect } from '../utils/redirectUtils';

const PrivateRoute = ({ children, requireAdmin = false }) => {
    const { isAuthenticated, loading, user } = useAuth();
    const location = useLocation();

    if (loading) {
        return (
            <div className="flex items-center justify-center" style={{ minHeight: '100vh', background: '#000000' }}>
                <div className="spinner"></div>
            </div>
        );
    }

    if (!isAuthenticated) {
        savePendingRedirect(`${location.pathname}${location.search || ''}`);
        if (location.pathname.startsWith('/portal/')) {
            const portalId = location.pathname.split('/')[2];
            if (portalId) {
                try { localStorage.setItem('oxypace_pending_portal', portalId); } catch (_) {}
            }
        }
        if (
            location.pathname.startsWith('/post/') ||
            location.pathname.startsWith('/portal/') ||
            location.pathname.startsWith('/profile/') ||
            location.pathname.startsWith('/comment/')
        ) {
            return <Navigate to="/login" replace />;
        }
        return <Navigate to="/" replace />;
    }

    if (requireAdmin) {
        const isAdmin = Boolean(
            user && (user.isAdmin || user.isTouristAdmin || user.username === 'oxypace')
        );
        if (!isAdmin) {
            return <Navigate to={user?.username ? `/profile/${user.username}` : '/profile'} replace />;
        }
    }

    return children;
};

export default PrivateRoute;
