import axios from 'axios';

export const OPEN_PORTAL_INFO_MODAL_EVENT = 'oxypace:open_portal_info_modal';

const PORTAL_ROUTE_REGEX = /^\/portal\/([a-f0-9]{24})(?:[/?#].*)?$/i;

export function extractPortalIdFromRoute(route) {
    if (!route || typeof route !== 'string') return null;
    const clean = route.trim();
    const match = clean.match(PORTAL_ROUTE_REGEX);
    return match ? match[1] : null;
}

export function isUserMemberOfPortal(user, portalId, portalObj = null) {
    if (!user || !portalId) return false;
    if (user.isAdmin) return true;
    const uid = String(user._id || user.id || '');
    const pid = String(portalId);

    if (portalObj && typeof portalObj === 'object') {
        if (portalObj.isMember === true) return true;
        const ownerId = String(portalObj.owner?._id || portalObj.owner || '');
        if (ownerId && ownerId === uid) return true;
        if (Array.isArray(portalObj.admins) && portalObj.admins.some((a) => String(a?._id || a) === uid)) {
            return true;
        }
        if (Array.isArray(portalObj.members) && portalObj.members.some((m) => String(m?._id || m) === uid)) {
            return true;
        }
    }

    const checkList = (list) =>
        Array.isArray(list) && list.some((p) => String(typeof p === 'object' ? (p?._id || p?.id || '') : p) === pid);

    return checkList(user.joinedPortals) || checkList(user.portals);
}

export function openGlobalPortalInfoModal(portal) {
    if (typeof window === 'undefined' || !portal) return;
    window.dispatchEvent(
        new CustomEvent(OPEN_PORTAL_INFO_MODAL_EVENT, {
            detail: { portal },
        })
    );
}

/**
 * Safely opens a portal link/route from anywhere in the app.
 * - If the target portal is private and the current user is NOT a member,
 *   NEVER navigates into `/portal/:id`; instead opens the Discover-style
 *   PortalInfoModal right over the current page.
 * - Otherwise navigates to the requested route normally.
 */
export async function openPortalSafe({ portal = null, portalId = null, route = null, user = null, navigate = null, navigateState = undefined }) {
    const effectiveUser = user || (typeof window !== 'undefined' ? window.__oxypaceCurrentUser : null);
    const resolvedId = String(portal?._id || portal?.id || portalId || extractPortalIdFromRoute(route) || '').trim();
    if (!resolvedId) {
        if (route && typeof navigate === 'function') navigate(route, navigateState ? { state: navigateState } : undefined);
        return false;
    }
    const targetRoute = route || `/portal/${resolvedId}`;

    // Fast path 1: already known member or site admin -> enter portal immediately
    if (isUserMemberOfPortal(effectiveUser, resolvedId, portal)) {
        if (typeof navigate === 'function') {
            navigate(targetRoute, navigateState ? { state: navigateState } : undefined);
        } else if (typeof window !== 'undefined' && typeof window.__oxypaceDirectNavigate === 'function') {
            window.__oxypaceDirectNavigate(targetRoute, navigateState ? { state: navigateState } : undefined);
        }
        return true;
    }

    // Fast path 2: portal object already tells us it's private and user isn't a member
    if (portal && (portal.privacy === 'private' || portal.isPrivate === true)) {
        openGlobalPortalInfoModal(portal);
        return false;
    }

    // Fast path 3: portal object already tells us it's explicitly public
    if (portal && portal.privacy === 'public') {
        if (typeof navigate === 'function') {
            navigate(targetRoute, navigateState ? { state: navigateState } : undefined);
        } else if (typeof window !== 'undefined' && typeof window.__oxypaceDirectNavigate === 'function') {
            window.__oxypaceDirectNavigate(targetRoute, navigateState ? { state: navigateState } : undefined);
        }
        return true;
    }

    // Unknown privacy (e.g. raw URL link in a post or message): check portal card metadata BEFORE navigating
    try {
        const res = await axios.get(`/api/portals/${resolvedId}`);
        const fetched = res?.data;
        if (fetched && (fetched.privacy === 'private' || fetched.isPrivate === true) && !fetched.isMember && !effectiveUser?.isAdmin) {
            openGlobalPortalInfoModal(fetched);
            return false;
        }
    } catch (err) {
        // If forbidden/not-found on a private portal, never navigate into a broken error interior
        if (err?.response?.status === 403 || err?.response?.status === 404) {
            return false;
        }
    }

    if (typeof navigate === 'function') {
        navigate(targetRoute, navigateState ? { state: navigateState } : undefined);
    } else if (typeof window !== 'undefined' && typeof window.__oxypaceDirectNavigate === 'function') {
        window.__oxypaceDirectNavigate(targetRoute, navigateState ? { state: navigateState } : undefined);
    }
    return true;
}
