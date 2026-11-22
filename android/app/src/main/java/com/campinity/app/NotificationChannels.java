package com.campinity.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;

/**
 * Android notification channels. Ids match the server catalog
 * (functions/functions/notifications/catalog.js CHANNELS). Users can tune
 * sound/vibration per channel in the system settings; the app's own
 * Sound / Vibration / Quiet hours preferences are applied by the server
 * (quiet hours route pushes to the silent channel).
 */
public final class NotificationChannels {
    public static final String CALLS = "campinity_calls";
    public static final String MESSAGES = "campinity_messages";
    public static final String SOCIAL = "campinity_social";
    public static final String CAMPUS = "campinity_campus";
    public static final String QUIET = "campinity_quiet";

    private NotificationChannels() {}

    public static void ensure(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;

        NotificationChannel calls = new NotificationChannel(CALLS, "Calls", NotificationManager.IMPORTANCE_HIGH);
        calls.setDescription("Incoming voice and video calls");
        calls.setSound(
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
            new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
        );
        calls.enableVibration(true);
        calls.setVibrationPattern(new long[] { 0, 900, 700, 900, 700 });
        calls.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        calls.setBypassDnd(false);

        NotificationChannel messages = new NotificationChannel(MESSAGES, "Messages", NotificationManager.IMPORTANCE_HIGH);
        messages.setDescription("Direct and group messages, message requests, missed calls");
        messages.enableVibration(true);

        NotificationChannel social = new NotificationChannel(SOCIAL, "Activity", NotificationManager.IMPORTANCE_DEFAULT);
        social.setDescription("Likes, comments, mentions, follows and achievements");

        NotificationChannel campus = new NotificationChannel(CAMPUS, "Campus & announcements", NotificationManager.IMPORTANCE_DEFAULT);
        campus.setDescription("Community announcements, verification and Campinity updates");

        NotificationChannel quiet = new NotificationChannel(QUIET, "Quiet hours", NotificationManager.IMPORTANCE_LOW);
        quiet.setDescription("Notifications delivered silently during your quiet hours");
        quiet.setSound(null, null);
        quiet.enableVibration(false);

        nm.createNotificationChannel(calls);
        nm.createNotificationChannel(messages);
        nm.createNotificationChannel(social);
        nm.createNotificationChannel(campus);
        nm.createNotificationChannel(quiet);
    }
}
