package com.campinity.app;

import androidx.annotation.NonNull;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/**
 * Replaces the Capacitor push plugin's service (see AndroidManifest) and
 * adds incoming-call handling; everything else is passed through to the
 * plugin unchanged (token updates, foreground messages to JS).
 *
 * Ordinary notifications (likes, messages...) carry a `notification`
 * block, so Android itself shows them on the right channel when the app
 * is in the background. Calls are data-only, high priority: this service
 * turns them into the ringing notification.
 */
public class CampinityMessagingService extends MessagingService {

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationChannels.ensure(this);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        String type = data.get("type");
        if ("call_incoming".equals(type) || "group_call_incoming".equals(type)) {
            // App on screen: the in-app incoming-call screen already rings
            // (it listens to the call document), so don't ring twice.
            if (!AppVisibility.isForeground()) IncomingCallNotification.show(this, data);
            super.onMessageReceived(message);
            return;
        }
        if ("call_cancel".equals(type)) {
            IncomingCallNotification.cancel(this, data.get("callId"));
            IncomingCallNotification.forget(this, data.get("callId"));
            return;
        }
        super.onMessageReceived(message);
    }
}
