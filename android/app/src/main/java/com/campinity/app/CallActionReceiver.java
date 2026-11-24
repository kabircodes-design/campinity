package com.campinity.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * "Decline" on the incoming-call notification: stops the ringing at once
 * and tells the server (callAction endpoint) using the short-lived signed
 * token from the ring push — no app launch, works on a locked phone.
 */
public class CallActionReceiver extends BroadcastReceiver {
    static final String ACTION_DECLINE = "com.campinity.app.CALL_DECLINE";
    static final String EXTRA_URL = "campinity_call_decline_url";
    static final String EXTRA_TOKEN = "campinity_call_decline_token";
    private static final String TAG = "CampinityCall";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_DECLINE.equals(intent.getAction())) return;
        String callId = intent.getStringExtra(IncomingCallNotification.EXTRA_CALL_ID);
        IncomingCallNotification.cancel(context, callId);
        IncomingCallNotification.forget(context, callId);
        String url = intent.getStringExtra(EXTRA_URL);
        String token = intent.getStringExtra(EXTRA_TOKEN);
        if (url == null || token == null) return;
        // https only, except the local Functions emulator in debug builds.
        if (!url.startsWith("https://") && !(BuildConfig.DEBUG && url.startsWith("http://"))) return;

        final PendingResult pending = goAsync();
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                byte[] body = new JSONObject().put("token", token).toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream out = conn.getOutputStream()) {
                    out.write(body);
                }
                int code = conn.getResponseCode();
                if (code != 200) Log.w(TAG, "decline returned " + code);
            } catch (Exception e) {
                Log.w(TAG, "decline request failed", e);
            } finally {
                if (conn != null) conn.disconnect();
                pending.finish();
            }
        }, "campinity-call-decline").start();
    }
}
