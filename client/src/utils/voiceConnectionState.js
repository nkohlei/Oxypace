/**
 * Lightweight LiveKit-compatible ConnectionState enum.
 * Avoids pulling the 577 KB `livekit-client` SDK into the synchronous cold-boot bundle
 * when only connection state string constants are needed by UI/context components.
 */
export const ConnectionState = Object.freeze({
    Disconnected: 'disconnected',
    Connecting: 'connecting',
    Connected: 'connected',
    Reconnecting: 'reconnecting',
    SignalReconnecting: 'signalReconnecting',
});

export default ConnectionState;
