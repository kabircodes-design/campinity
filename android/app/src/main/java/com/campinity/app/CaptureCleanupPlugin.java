package com.campinity.app;

import android.content.Context;
import android.os.Environment;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

/**
 * Removes photos taken through the in-app camera ("Take a photo" on the ID
 * verification screen, the avatar selfie fallback).
 *
 * Capacitor's WebView file chooser saves each capture to this app's private
 * external Pictures folder as JPEG_<timestamp>_<n>.jpg and never deletes it,
 * so ID-card photos would otherwise accumulate on the phone. Only files with
 * that exact prefix in that app-private folder are touched — never the user's
 * gallery or anything outside the app.
 *
 *  - clearCapturedPhotos(): called by the web app after an ID photo has been
 *    uploaded and the review request recorded.
 *  - deleteStale(): safety net at app start for captures older than an hour
 *    (an abandoned or interrupted flow).
 */
@CapacitorPlugin(name = "CaptureCleanup")
public class CaptureCleanupPlugin extends Plugin {

    static final String PREFIX = "JPEG_";
    static final long STALE_MS = 60L * 60L * 1000L;

    static int deleteCaptures(Context context, long olderThanMs) {
        File dir = context.getExternalFilesDir(Environment.DIRECTORY_PICTURES);
        if (dir == null) return 0;
        File[] files = dir.listFiles();
        if (files == null) return 0;
        long cutoff = System.currentTimeMillis() - olderThanMs;
        int deleted = 0;
        for (File f : files) {
            String name = f.getName();
            if (!f.isFile() || !name.startsWith(PREFIX) || !name.toLowerCase().endsWith(".jpg")) continue;
            if (olderThanMs > 0 && f.lastModified() > cutoff) continue;
            if (f.delete()) deleted++;
        }
        return deleted;
    }

    static void deleteStale(Context context) {
        try {
            deleteCaptures(context, STALE_MS);
        } catch (Exception ignored) {
            // Best effort: never block app start.
        }
    }

    @PluginMethod
    public void clearCapturedPhotos(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            ret.put("deleted", deleteCaptures(getContext(), 0));
        } catch (Exception e) {
            ret.put("deleted", 0);
        }
        call.resolve(ret);
    }
}
