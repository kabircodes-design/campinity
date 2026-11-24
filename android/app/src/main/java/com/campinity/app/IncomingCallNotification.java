package com.campinity.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.util.Base64;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.drawable.IconCompat;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Map;

/**
 * The ringing incoming-call notification, built from the server's
 * data-only "call_incoming" push (works with the app in the background or
 * swiped away; not after a force-stop — Android blocks all pushes then).
 *
 * - Rings continuously (FLAG_INSISTENT) on the Calls channel's ringtone
 *   until answered, declined, cancelled by the server, or timed out.
 * - Answer opens the app, which joins the call (CallNotificationPlugin →
 *   CallContext). On a locked phone Android asks to unlock first: the app
 *   is never shown over the lock screen.
 * - Decline works without opening the app (CallActionReceiver).
 * - Full-screen on Android 13 and below; on 14+ only if the user allows
 *   "full-screen notifications" for Campinity, otherwise a heads-up.
 */
public final class IncomingCallNotification {
    private static final String TAG = "CampinityCall";
    static final String NOTIFICATION_TAG = "campinity_call";
    static final String EXTRA_ACTION = "campinity_call_action"; // "answer" | "open"
    static final String EXTRA_CALL_ID = "campinity_call_id";
    static final String EXTRA_IS_GROUP = "campinity_call_is_group";
    static final String EXTRA_CHAT_ID = "campinity_call_chat_id";
    static final String EXTRA_NONCE = "campinity_call_nonce";
    static final long DEFAULT_RING_MS = 45_000L;
    private static final String NONCE_PREFS = "campinity_call_nonces";
    private static final SecureRandom RANDOM = new SecureRandom();

    private IncomingCallNotification() {}

    /**
     * MainActivity is exported (it's the launcher), so any app on the phone
     * could send it "answer call X". Only our own notification's Answer
     * button carries this per-ring random secret; without a matching one an
     * intent can just open the app, never answer a call (no auto-answer, so
     * no hot microphone triggered by another app). Kept in private app
     * storage so it survives the process being killed while ringing.
     */
    private static String newAnswerNonce(Context context, String callId, long expiresAt) {
        byte[] b = new byte[24];
        RANDOM.nextBytes(b);
        String nonce = Base64.encodeToString(b, Base64.NO_WRAP | Base64.URL_SAFE | Base64.NO_PADDING);
        context.getSharedPreferences(NONCE_PREFS, Context.MODE_PRIVATE).edit()
            .putString(callId, nonce + "|" + (expiresAt + 15_000L)).apply();
        return nonce;
    }

    /** True once for the matching, unexpired secret of this call; consumed either way. */
    static boolean consumeAnswerNonce(Context context, String callId, String nonce) {
        SharedPreferences prefs = context.getSharedPreferences(NONCE_PREFS, Context.MODE_PRIVATE);
        String stored = prefs.getString(callId, null);
        prefs.edit().remove(callId).apply();
        if (stored == null || nonce == null) return false;
        int bar = stored.lastIndexOf('|');
        if (bar < 0) return false;
        long validUntil = parseLong(stored.substring(bar + 1), 0L);
        return System.currentTimeMillis() <= validUntil
            && MessageDigest.isEqual(stored.substring(0, bar).getBytes(), nonce.getBytes());
    }

    static int idFor(String callId) {
        return ("call:" + callId).hashCode();
    }

    public static void show(Context context, Map<String, String> data) {
        String callId = data.get("callId");
        if (callId == null || callId.isEmpty()) return;
        long now = System.currentTimeMillis();
        long expiresAt = parseLong(data.get("expiresAtMs"), now + DEFAULT_RING_MS);
        if (expiresAt <= now) return; // delivered too late: the call has stopped ringing

        boolean isGroup = "1".equals(data.get("isGroup"));
        boolean video = "video".equals(data.get("callType"));
        String callerName = orDefault(data.get("callerName"), "Someone");
        String groupName = data.get("groupName");
        String chatId = orDefault(data.get("chatId"), "");
        String title = isGroup && groupName != null && !groupName.isEmpty() ? groupName : callerName;
        String text = isGroup
            ? callerName + " · group " + (video ? "video" : "voice") + " call"
            : "Incoming " + (video ? "video" : "voice") + " call";

        NotificationChannels.ensure(context);
        int requestBase = idFor(callId);

        PendingIntent openPi = activityIntent(context, "open", callId, isGroup, chatId, requestBase, null);
        String answerNonce = newAnswerNonce(context, callId, expiresAt);
        if (BuildConfig.DEBUG) android.util.Log.d("CampinityCallDebug", "answerNonce " + callId + " " + answerNonce); // debug builds only (device tests)
        PendingIntent answerPi = activityIntent(context, "answer", callId, isGroup, chatId, requestBase + 1, answerNonce);
        Intent decline = new Intent(context, CallActionReceiver.class)
            .setAction(CallActionReceiver.ACTION_DECLINE)
            .putExtra(EXTRA_CALL_ID, callId)
            .putExtra(CallActionReceiver.EXTRA_URL, data.get("declineUrl"))
            .putExtra(CallActionReceiver.EXTRA_TOKEN, data.get("declineToken"));
        PendingIntent declinePi = PendingIntent.getBroadcast(context, requestBase + 2, decline, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Bitmap avatar = fetchAvatar(data.get("callerAvatar"));
        Person.Builder person = new Person.Builder().setName(callerName).setImportant(true);
        if (avatar != null) person.setIcon(IconCompat.createWithBitmap(avatar));

        boolean canFullScreen = canUseFullScreenIntent(context);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, NotificationChannels.CALLS)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setColor(0xFF2563EB)
            .setContentTitle(title)
            .setContentText(text)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(false)
            .setTimeoutAfter(Math.max(5_000L, expiresAt - now))
            .setContentIntent(openPi);
        if (avatar != null) builder.setLargeIcon(avatar);

        Notification notification;
        if (canFullScreen) {
            builder.setFullScreenIntent(openPi, true);
            builder.setStyle(NotificationCompat.CallStyle.forIncomingCall(person.build(), declinePi, answerPi).setIsVideo(video));
            notification = builder.build();
        } else {
            // Heads-up with plain actions (CallStyle needs a full-screen intent).
            builder.addAction(0, "Decline", declinePi);
            builder.addAction(0, "Answer", answerPi);
            notification = builder.build();
        }
        notification.flags |= Notification.FLAG_INSISTENT;
        post(context, callId, notification, builder, declinePi, answerPi);
    }

    private static void post(Context context, String callId, Notification n, NotificationCompat.Builder builder, PendingIntent declinePi, PendingIntent answerPi) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            Log.w(TAG, "notification permission not granted; cannot ring");
            return;
        }
        NotificationManagerCompat nm = NotificationManagerCompat.from(context);
        try {
            nm.notify(NOTIFICATION_TAG, idFor(callId), n);
        } catch (IllegalArgumentException | SecurityException e) {
            // Some Android versions reject CallStyle when the full-screen
            // intent was downgraded: fall back to a plain ringing heads-up.
            Log.w(TAG, "call notification rejected, retrying without CallStyle", e);
            builder.setStyle(null).setFullScreenIntent(null, false).clearActions();
            builder.addAction(0, "Decline", declinePi);
            builder.addAction(0, "Answer", answerPi);
            Notification fallback = builder.build();
            fallback.flags |= Notification.FLAG_INSISTENT;
            try {
                nm.notify(NOTIFICATION_TAG, idFor(callId), fallback);
            } catch (RuntimeException e2) {
                Log.e(TAG, "could not show call notification", e2);
            }
        }
    }

    public static void cancel(Context context, String callId) {
        if (callId == null) return;
        NotificationManagerCompat.from(context).cancel(NOTIFICATION_TAG, idFor(callId));
    }

    /** Ringing over for good (declined, answered elsewhere, cancelled): forget the answer secret. */
    static void forget(Context context, String callId) {
        if (callId == null) return;
        context.getSharedPreferences(NONCE_PREFS, Context.MODE_PRIVATE).edit().remove(callId).apply();
    }

    static boolean canUseFullScreenIntent(Context context) {
        if (Build.VERSION.SDK_INT < 34) return true;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        return nm != null && nm.canUseFullScreenIntent();
    }

    private static PendingIntent activityIntent(Context context, String action, String callId, boolean isGroup, String chatId, int requestCode, String nonce) {
        Intent intent = new Intent(context, MainActivity.class)
            .setAction("com.campinity.app.CALL_" + action.toUpperCase())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_ACTION, action)
            .putExtra(EXTRA_CALL_ID, callId)
            .putExtra(EXTRA_IS_GROUP, isGroup)
            .putExtra(EXTRA_CHAT_ID, chatId);
        if (nonce != null) intent.putExtra(EXTRA_NONCE, nonce);
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Caller photo for the notification; https only, short timeouts, small. */
    private static Bitmap fetchAvatar(String url) {
        if (url == null || !url.startsWith("https://")) return null;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(2500);
            conn.setReadTimeout(2500);
            conn.setInstanceFollowRedirects(true);
            if (conn.getResponseCode() != 200 || conn.getContentLength() > 2_000_000) return null;
            try (InputStream in = conn.getInputStream()) {
                Bitmap b = BitmapFactory.decodeStream(in);
                return b == null ? null : Bitmap.createScaledBitmap(b, 192, 192, true);
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static long parseLong(String s, long fallback) {
        try {
            return s == null ? fallback : Long.parseLong(s);
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static String orDefault(String s, String fallback) {
        return s == null || s.isEmpty() ? fallback : s;
    }
}
