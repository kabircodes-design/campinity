package com.campinity.app;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge starts.
        registerPlugin(AppThemePlugin.class);
        registerPlugin(CallNotificationPlugin.class);
        super.onCreate(savedInstanceState);
        NotificationChannels.ensure(this);
        // Opened from the incoming-call notification (Answer / tap).
        CallNotificationPlugin.handleIntent(this, getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        CallNotificationPlugin.handleIntent(this, intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        AppVisibility.setForeground(true);
    }

    @Override
    public void onPause() {
        AppVisibility.setForeground(false);
        super.onPause();
    }
}
