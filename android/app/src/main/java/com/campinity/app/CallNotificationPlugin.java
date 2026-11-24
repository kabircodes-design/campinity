package com.campinity.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashMap;
import java.util.Map;

/**
 * JS bridge for the native incoming-call notification
 * (src/native/callNotifications.js):
 * - "callAction" event / getPendingAction(): the user tapped Answer (or
 *   the notification) — CallContext then joins that call.
 * - cancel({ callId }): stop ringing (e.g. the call was handled in-app).
 * - fullScreenStatus() / openFullScreenSettings(): Android 14+ needs the
 *   user's permission for full-screen call alerts.
 * - debugShowIncoming(): DEBUG BUILDS ONLY, shows a test ring so the UI
 *   can be checked on a device without a real call.
 */
@CapacitorPlugin(name = "CallNotifications")
public class CallNotificationPlugin extends Plugin {
    private static CallNotificationPlugin instance;
    private static JSObject pendingAction;

    @Override
    public void load() {
        instance = this;
    }

    /** From MainActivity (cold start and onNewIntent). */
    static void handleIntent(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra(IncomingCallNotification.EXTRA_ACTION);
        String callId = intent.getStringExtra(IncomingCallNotification.EXTRA_CALL_ID);
        if (action == null || callId == null) return;
        intent.removeExtra(IncomingCallNotification.EXTRA_ACTION); // handle once
        if ("answer".equals(action)) {
            // Only our own notification's Answer button carries the per-ring
            // secret. Anything else (another app firing this exported
            // activity) is downgraded to "open": it can never answer a call.
            String nonce = intent.getStringExtra(IncomingCallNotification.EXTRA_NONCE);
            intent.removeExtra(IncomingCallNotification.EXTRA_NONCE);
            if (IncomingCallNotification.consumeAnswerNonce(context, callId, nonce)) {
                IncomingCallNotification.cancel(context, callId);
            } else {
                action = "open";
            }
        }
        JSObject data = new JSObject();
        data.put("action", action);
        data.put("callId", callId);
        data.put("isGroup", intent.getBooleanExtra(IncomingCallNotification.EXTRA_IS_GROUP, false));
        data.put("chatId", intent.getStringExtra(IncomingCallNotification.EXTRA_CHAT_ID));
        data.put("at", System.currentTimeMillis());
        pendingAction = data;
        if (instance != null) instance.notifyListeners("callAction", data, true);
    }

    @PluginMethod
    public void getPendingAction(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("action", pendingAction);
        pendingAction = null;
        call.resolve(ret);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        IncomingCallNotification.cancel(getContext(), call.getString("callId"));
        call.resolve();
    }

    @PluginMethod
    public void fullScreenStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("allowed", IncomingCallNotification.canUseFullScreenIntent(getContext()));
        ret.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    @PluginMethod
    public void openFullScreenSettings(PluginCall call) {
        Intent intent;
        if (Build.VERSION.SDK_INT >= 34) {
            intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getContext().getPackageName()));
        } else {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open settings");
        }
    }

    @PluginMethod
    public void debugShowIncoming(PluginCall call) {
        if (!BuildConfig.DEBUG) {
            call.reject("Not available in release builds");
            return;
        }
        final Map<String, String> data = new HashMap<>();
        data.put("type", "call_incoming");
        data.put("callId", call.getString("callId", "debug-" + System.currentTimeMillis()));
        data.put("callType", call.getString("callType", "voice"));
        data.put("callerName", call.getString("callerName", "Test caller"));
        data.put("callerAvatar", call.getString("callerAvatar", ""));
        data.put("chatId", call.getString("chatId", ""));
        data.put("isGroup", Boolean.TRUE.equals(call.getBoolean("isGroup", false)) ? "1" : "0");
        data.put("groupName", call.getString("groupName", ""));
        int delayMs = call.getInt("delayMs", 0);
        data.put("expiresAtMs", String.valueOf(System.currentTimeMillis() + delayMs + IncomingCallNotification.DEFAULT_RING_MS));
        final Context ctx = getContext().getApplicationContext();
        new Handler(Looper.getMainLooper()).postDelayed(() -> new Thread(() -> IncomingCallNotification.show(ctx, data)).start(), Math.max(0, delayMs));
        call.resolve();
    }
}
