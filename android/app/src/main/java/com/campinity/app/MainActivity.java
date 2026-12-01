package com.campinity.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge starts.
        registerPlugin(AppThemePlugin.class);
        registerPlugin(CaptureCleanupPlugin.class);
        super.onCreate(savedInstanceState);
        // Remove camera captures left behind by an abandoned flow (> 1 h old).
        CaptureCleanupPlugin.deleteStale(getApplicationContext());
    }
}
