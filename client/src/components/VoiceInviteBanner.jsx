import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { PhoneIncoming, PhoneOff, Video, X, Ban } from 'lucide-react';
import { useSocket } from '../context/SocketContext';
import { useAuth } from '../context/AuthContext';
import { useActiveVoiceRoom } from '../context/VoiceContext';
import { getImageUrl } from '../utils/imageUtils';
import './VoiceInviteBanner.css';

const VoiceInviteBanner = () => {
    const { socket } = useSocket();
    const { user } = useAuth();
    const { activeRoom } = useActiveVoiceRoom();
    const navigate = useNavigate();

    const [invite, setInvite] = useState(null);
    const [declining, setDeclining] = useState(false);
    const [toastMsg, setToastMsg] = useState('');
    const autoHideTimerRef = useRef(null);
    const toastTimerRef = useRef(null);

    const activeRoomRef = useRef(activeRoom);
    useEffect(() => {
        activeRoomRef.current = activeRoom;
    }, [activeRoom]);

    useEffect(() => {
        if (!socket || !user?._id) return;

        const handleIncomingInvite = (payload) => {
            if (!payload || !payload.portalId || !payload.channelId) return;
            // Suppress if already inside the exact same live room
            const current = activeRoomRef.current;
            if (
                current &&
                String(current.portalId) === String(payload.portalId) &&
                String(current.channelId) === String(payload.channelId)
            ) {
                return;
            }

            setInvite(payload);
            if (autoHideTimerRef.current) clearTimeout(autoHideTimerRef.current);
            autoHideTimerRef.current = setTimeout(() => {
                setInvite(null);
            }, 60000);
        };

        const handleDeclinedSelf = () => {
            if (autoHideTimerRef.current) clearTimeout(autoHideTimerRef.current);
            setInvite(null);
        };

        socket.on('voice:incoming-invite', handleIncomingInvite);
        socket.on('voice:invite-declined-self', handleDeclinedSelf);

        return () => {
            socket.off('voice:incoming-invite', handleIncomingInvite);
            socket.off('voice:invite-declined-self', handleDeclinedSelf);
            if (autoHideTimerRef.current) clearTimeout(autoHideTimerRef.current);
            if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        };
    }, [socket, user?._id]);

    const handleJoin = () => {
        if (!invite) return;
        const { portalId, channelId, link } = invite;
        if (autoHideTimerRef.current) clearTimeout(autoHideTimerRef.current);
        setInvite(null);

        try {
            sessionStorage.setItem(
                'pending_auto_join_voice',
                JSON.stringify({
                    portalId: portalId || null,
                    channelId: channelId || null,
                    timestamp: Date.now(),
                })
            );
        } catch (_) {}

        const destination = link || `/portal/${portalId}?channel=${channelId}&joinVoice=true`;
        navigate(destination);
    };

    const handleDecline = async () => {
        if (!invite || declining) return;
        setDeclining(true);
        try {
            await axios.post('/api/voice/invite/decline', {
                notificationId: invite.notificationId || null,
                portalId: invite.portalId || null,
                channelId: invite.channelId || null,
            });
            if (autoHideTimerRef.current) clearTimeout(autoHideTimerRef.current);
            setInvite(null);
            setToastMsg('Davet reddedildi. 10 dk boyunca canlı oda daveti alınmayacak.');
            if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
            toastTimerRef.current = setTimeout(() => setToastMsg(''), 3600);
        } catch (err) {
            console.error('Decline voice invite error:', err);
            setInvite(null);
        } finally {
            setDeclining(false);
        }
    };

    const handleDismissOnly = () => {
        if (autoHideTimerRef.current) clearTimeout(autoHideTimerRef.current);
        setInvite(null);
    };

    if (!invite && !toastMsg) return null;

    if (!invite && toastMsg) {
        return (
            <div className="voice-invite-banner-wrap">
                <div className="vib-toast">
                    <Ban size={15} color="#f87171" />
                    <span>{toastMsg}</span>
                </div>
            </div>
        );
    }

    const senderName = invite.senderName || 'Bir kullanıcı';
    const initial = senderName.charAt(0).toUpperCase();

    return (
        <div className="voice-invite-banner-wrap" role="dialog" aria-label="Canlı oda daveti">
            <div className="voice-invite-banner">
                <div className="vib-header">
                    <div className="vib-avatar-wrap">
                        {invite.senderAvatar ? (
                            <img
                                className="vib-avatar"
                                src={getImageUrl(invite.senderAvatar)}
                                alt={senderName}
                            />
                        ) : (
                            <div className="vib-avatar-fallback">{initial}</div>
                        )}
                        <span className="vib-live-dot">
                            <Video size={8} />
                        </span>
                    </div>

                    <div className="vib-info">
                        <div className="vib-kicker">Görüntülü Sohbet Daveti</div>
                        <div className="vib-title">{senderName} seni davet ediyor</div>
                        <div className="vib-sub">
                            {invite.portalName ? `${invite.portalName} • ` : ''}
                            {invite.channelName || 'Canlı Oda'}
                        </div>
                    </div>

                    <button
                        type="button"
                        className="vib-close-btn"
                        onClick={handleDismissOnly}
                        title="Kapat"
                        aria-label="Kapat"
                    >
                        <X size={16} />
                    </button>
                </div>

                <div className="vib-actions">
                    <button
                        type="button"
                        className="vib-btn vib-btn-join"
                        onClick={handleJoin}
                        disabled={declining}
                    >
                        <PhoneIncoming size={15} />
                        Katıl
                    </button>
                    <button
                        type="button"
                        className="vib-btn vib-btn-decline"
                        onClick={handleDecline}
                        disabled={declining}
                    >
                        <PhoneOff size={15} />
                        {declining ? 'Reddediliyor...' : 'Reddet'}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default VoiceInviteBanner;
