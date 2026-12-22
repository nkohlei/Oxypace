package com.oxypace.app;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Handles action buttons from Oxypace Ongoing Call Notification Bar and Native PiP:
 *  1. ACTION_HANGUP: Leave room & stop service
 *  2. ACTION_TOGGLE_MIC: Toggle microphone state
 *  3. ACTION_TOGGLE_CAMERA: Toggle camera state
 *  4. ACTION_TOGGLE_SCREEN: Toggle screen sharing
 */
public class CallActionReceiver extends BroadcastReceiver {

    public static final String ACTION_HANGUP         = "com.oxypace.app.ACTION_HANGUP";
    public static final String ACTION_TOGGLE_MIC     = "com.oxypace.app.ACTION_TOGGLE_MIC";
    public static final String ACTION_TOGGLE_CAMERA  = "com.oxypace.app.ACTION_TOGGLE_CAMERA";
    public static final String ACTION_TOGGLE_SCREEN  = "com.oxypace.app.ACTION_TOGGLE_SCREEN";
    public static final String ACTION_DECLINE_INVITE = "com.oxypace.app.ACTION_DECLINE_INVITE";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (action == null) return;

        if (ACTION_HANGUP.equals(action)) {
            MainActivity.CallManager.isInCall = false;
            try {
                if (ActiveCallService.sInstance != null) {
                    ActiveCallService.sInstance.stopCall();
                }
            } catch (Exception ignored) {}

            try {
                Intent stopService = new Intent(context, ActiveCallService.class);
                stopService.setAction("STOP_CALL");
                context.stopService(stopService);
            } catch (Exception e) {
                android.util.Log.e("CallActionReceiver", "Failed to stop call service: " + e.getMessage());
            }

            // Also cancel incoming call notification and active ongoing call bar if active
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(OxypaceMessagingService.VOICE_INVITE_NOTIF_ID);
                nm.cancel(ActiveCallService.NOTIFICATION_ID);
            }

            // Cleanly notify React WebView to disconnect from room
            try {
                com.getcapacitor.Bridge bridge = MainActivity.getBridgeInstance();
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().post(() -> {
                        bridge.getWebView().resumeTimers();
                        bridge.getWebView().evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('oxypace:leave_call'));", null
                        );
                    });
                }
            } catch (Exception ignored) {}

            // If Activity is in Picture-in-Picture mode, close the PiP overlay
            try {
                MainActivity act = MainActivity.getActivityInstance();
                if (act != null) {
                    act.runOnUiThread(() -> {
                        try {
                            if (act.isInPictureInPictureMode()) {
                                act.moveTaskToBack(true);
                            }
                        } catch (Exception ignored) {}
                    });
                }
            } catch (Exception ignored) {}

        } else if (ACTION_TOGGLE_MIC.equals(action)) {
            MainActivity.CallManager.sIsMuted = !MainActivity.CallManager.sIsMuted;
            try {
                MainActivity act = MainActivity.getActivityInstance();
                if (act != null) {
                    act.runOnUiThread(() -> MainActivity.updatePiPParams(act, true));
                }
            } catch (Exception ignored) {}

            try {
                Intent toggleMicIntent = new Intent(context, ActiveCallService.class);
                toggleMicIntent.setAction("TOGGLE_MIC");
                context.startService(toggleMicIntent);
            } catch (Exception e) {
                android.util.Log.e("CallActionReceiver", "Failed to toggle mic: " + e.getMessage());
            }

            // Sync mic toggle state with React WebRTC context
            try {
                com.getcapacitor.Bridge bridge = MainActivity.getBridgeInstance();
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().post(() -> {
                        bridge.getWebView().resumeTimers();
                        bridge.getWebView().evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('oxypace:toggle_mic'));", null
                        );
                    });
                }
            } catch (Exception ignored) {}

        } else if (ACTION_TOGGLE_CAMERA.equals(action)) {
            MainActivity.CallManager.sIsCameraOn = !MainActivity.CallManager.sIsCameraOn;
            try {
                MainActivity act = MainActivity.getActivityInstance();
                if (act != null) {
                    act.runOnUiThread(() -> MainActivity.updatePiPParams(act, true));
                }
            } catch (Exception ignored) {}

            // Toggle camera state in React WebRTC context
            try {
                com.getcapacitor.Bridge bridge = MainActivity.getBridgeInstance();
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().post(() -> {
                        bridge.getWebView().resumeTimers();
                        bridge.getWebView().evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('oxypace:toggle_camera'));", null
                        );
                    });
                }
            } catch (Exception ignored) {}

        } else if (ACTION_TOGGLE_SCREEN.equals(action)) {
            MainActivity.keepWebViewAliveStatic();
            // If currently screen sharing, stop native projection immediately as well
            if (MainActivity.CallManager.sIsScreenSharing) {
                try {
                    MainActivity act = MainActivity.getActivityInstance();
                    if (act != null) {
                        act.runOnUiThread(act::stopScreenProjection);
                    }
                } catch (Exception ignored) {}
            }

            // Sync screen share toggle state with React WebRTC context
            try {
                com.getcapacitor.Bridge bridge = MainActivity.getBridgeInstance();
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().post(() -> {
                        bridge.getWebView().resumeTimers();
                        bridge.getWebView().evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('oxypace:toggle_screenshare'));", null
                        );
                    });
                }
            } catch (Exception ignored) {}

        } else if (ACTION_DECLINE_INVITE.equals(action)) {
            // Cancel incoming call notification immediately
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.cancel(OxypaceMessagingService.VOICE_INVITE_NOTIF_ID);
                }
            } catch (Exception ignored) {}

            final String notificationId = intent.getStringExtra("notificationId");
            final String portalId = intent.getStringExtra("portalId");
            final String channelId = intent.getStringExtra("channelId");

            // Notify backend asynchronously to apply the 10-minute global invite block
            final PendingResult pendingResult = goAsync();
            new Thread(() -> {
                try {
                    android.content.SharedPreferences prefs =
                        context.getSharedPreferences(DirectReplyReceiver.PREFS_NAME, Context.MODE_PRIVATE);
                    String jwtToken = prefs.getString(DirectReplyReceiver.KEY_JWT_TOKEN, "");
                    String serverUrl = prefs.getString(DirectReplyReceiver.KEY_SERVER_URL, "https://api.oxypace.com.tr");
                    if (serverUrl == null || serverUrl.trim().isEmpty()) {
                        serverUrl = "https://api.oxypace.com.tr";
                    } else if (serverUrl.contains("oxypace.com.tr") && !serverUrl.contains("api.oxypace.com.tr")) {
                        serverUrl = "https://api.oxypace.com.tr";
                    }
                    serverUrl = serverUrl.replaceAll("/+$", "");

                    if (jwtToken != null && !jwtToken.trim().isEmpty()) {
                        java.net.URL url = new java.net.URL(serverUrl + "/api/voice/invite/decline");
                        java.net.HttpURLConnection conn = (java.net.HttpURLConnection) url.openConnection();
                        conn.setRequestMethod("POST");
                        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                        conn.setRequestProperty("Authorization", "Bearer " + jwtToken.trim());
                        conn.setConnectTimeout(10000);
                        conn.setReadTimeout(10000);
                        conn.setDoOutput(true);

                        org.json.JSONObject body = new org.json.JSONObject();
                        if (notificationId != null && !notificationId.isEmpty()) body.put("notificationId", notificationId);
                        if (portalId != null && !portalId.isEmpty()) body.put("portalId", portalId);
                        if (channelId != null && !channelId.isEmpty()) body.put("channelId", channelId);

                        try (java.io.OutputStream os = conn.getOutputStream()) {
                            os.write(body.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
                        }
                        int code = conn.getResponseCode();
                        android.util.Log.d("CallActionReceiver", "Voice invite declined HTTP " + code);
                        conn.disconnect();
                    }
                } catch (Exception e) {
                    android.util.Log.e("CallActionReceiver", "Failed to decline voice invite: " + e.getMessage());
                } finally {
                    try {
                        pendingResult.finish();
                    } catch (Exception ignored) {}
                }
            }).start();
        }
    }
}
