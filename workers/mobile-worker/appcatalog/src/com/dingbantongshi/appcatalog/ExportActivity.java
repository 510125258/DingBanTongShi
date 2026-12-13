package com.dingbantongshi.appcatalog;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Bundle;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Exports launchable apps with their labels and icons so the desktop picker
 * can show a searchable app grid without typing package names.
 */
public class ExportActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        new Thread(
                () -> {
                    try {
                        exportCatalog();
                    } catch (Throwable ignored) {
                        // The host falls back to package names when no file is written.
                    } finally {
                        runOnUiThread(this::finish);
                    }
                })
                .start();
    }

    private void exportCatalog() throws Exception {
        PackageManager manager = getPackageManager();
        Intent intent = new Intent(Intent.ACTION_MAIN);
        intent.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> activities = manager.queryIntentActivities(intent, 0);
        Set<String> seen = new HashSet<>();
        JSONArray apps = new JSONArray();
        for (ResolveInfo info : activities) {
            ActivityInfo activity = info.activityInfo;
            if (activity == null || !seen.add(activity.packageName)) {
                continue;
            }
            JSONObject app = new JSONObject();
            app.put("package", activity.packageName);
            app.put("label", String.valueOf(info.loadLabel(manager)));
            app.put("icon", encodeIcon(info.loadIcon(manager)));
            apps.put(app);
        }
        JSONObject root = new JSONObject();
        root.put("apps", apps);
        root.put("generatedAt", System.currentTimeMillis());
        File directory = getExternalFilesDir(null);
        if (directory == null) {
            directory = getFilesDir();
        }
        if (!directory.exists() && !directory.mkdirs()) {
            throw new IllegalStateException("cannot create catalog directory");
        }
        File temporary = new File(directory, "apps.json.tmp");
        File target = new File(directory, "apps.json");
        try (FileOutputStream output = new FileOutputStream(temporary)) {
            output.write(root.toString().getBytes("UTF-8"));
            output.getFD().sync();
        }
        if (target.exists() && !target.delete()) {
            throw new IllegalStateException("cannot replace catalog");
        }
        if (!temporary.renameTo(target)) {
            throw new IllegalStateException("cannot write catalog");
        }
    }

    private String encodeIcon(Drawable drawable) {
        if (drawable == null) {
            return "";
        }
        try {
            int size = 96;
            Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            drawable.setBounds(0, 0, size, size);
            drawable.draw(canvas);
            java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, output);
            bitmap.recycle();
            return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable ignored) {
            return "";
        }
    }
}
