package com.campinity.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.util.HashMap;
import java.util.Map;

/**
 * DEBUG BUILDS ONLY (src/debug source set; not in release APKs).
 * Lets a developer exercise the native incoming-call notification over adb
 * without a server, a real call, or opening the app:
 *
 *   adb shell am broadcast -n com.campinity.app/.DebugCallTrigger -a com.campinity.app.DEBUG_RING --es callerName "Test caller"
 *   adb shell am broadcast -n com.campinity.app/.DebugCallTrigger -a com.campinity.app.DEBUG_CANCEL --es callId debug-1
 *
 * It goes through the same code path as a real ring push
 * (IncomingCallNotification.show / cancel). Without declineUrl/declineToken
 * extras a Decline tap only stops the ringing.
 */
public class DebugCallTrigger extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!BuildConfig.DEBUG || intent == null) return;
        String callId = intent.getStringExtra("callId");
        if (callId == null) callId = "debug-1";
        if ("com.campinity.app.DEBUG_CANCEL".equals(intent.getAction())) {
            IncomingCallNotification.cancel(context, callId);
            return;
        }
        if ("com.campinity.app.DEBUG_DECLINE".equals(intent.getAction())) {
            // Exactly what the Decline button's PendingIntent delivers.
            context.sendBroadcast(new Intent(context, CallActionReceiver.class)
                .setAction(CallActionReceiver.ACTION_DECLINE)
                .putExtra(IncomingCallNotification.EXTRA_CALL_ID, callId)
                .putExtra(CallActionReceiver.EXTRA_URL, intent.getStringExtra("declineUrl"))
                .putExtra(CallActionReceiver.EXTRA_TOKEN, intent.getStringExtra("declineToken")));
            return;
        }
        if (!"com.campinity.app.DEBUG_RING".equals(intent.getAction())) return;
        final Map<String, String> data = new HashMap<>();
        data.put("type", "call_incoming");
        data.put("callId", callId);
        data.put("callType", intent.getStringExtra("callType") == null ? "voice" : intent.getStringExtra("callType"));
        data.put("callerName", intent.getStringExtra("callerName") == null ? "Test caller" : intent.getStringExtra("callerName"));
        data.put("isGroup", intent.getBooleanExtra("isGroup", false) ? "1" : "0");
        data.put("groupName", intent.getStringExtra("groupName") == null ? "" : intent.getStringExtra("groupName"));
        data.put("expiresAtMs", String.valueOf(System.currentTimeMillis() + intent.getLongExtra("ringMs", 30_000L)));
        data.put("chatId", intent.getStringExtra("chatId") == null ? "" : intent.getStringExtra("chatId"));
        // Optional: a real decline link + token (as the server's ring push
        // carries) to exercise Decline end to end against the emulator.
        if (intent.getStringExtra("declineUrl") != null) data.put("declineUrl", intent.getStringExtra("declineUrl"));
        if (intent.getStringExtra("declineToken") != null) data.put("declineToken", intent.getStringExtra("declineToken"));
        final Context app = context.getApplicationContext();
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                IncomingCallNotification.show(app, data);
            } finally {
                pending.finish();
            }
        }).start();
    }
}
