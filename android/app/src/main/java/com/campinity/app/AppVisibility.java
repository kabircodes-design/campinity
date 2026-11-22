package com.campinity.app;

/** Whether the app's UI is on screen (set by MainActivity onResume/onPause). */
public final class AppVisibility {
    private static volatile boolean foreground = false;

    private AppVisibility() {}

    static void setForeground(boolean value) {
        foreground = value;
    }

    public static boolean isForeground() {
        return foreground;
    }
}
