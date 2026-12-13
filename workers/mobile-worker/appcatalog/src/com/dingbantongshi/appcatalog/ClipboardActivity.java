package com.dingbantongshi.appcatalog;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.Bundle;
import android.util.Base64;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;

/**
 * Reads or writes the Android clipboard while DingBanTongShi is in the foreground.
 * Android 10+ only exposes the clipboard to focused apps, hence the activity.
 */
public class ClipboardActivity extends Activity {
    private boolean handled = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().getDecorView().postDelayed(this::perform, 800);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            perform();
        }
    }

    private void perform() {
        if (handled) return;
        handled = true;
        JSONObject result = new JSONObject();
        try {
            String operation = getIntent().getStringExtra("op");
            result.put("focus", hasWindowFocus());
            ClipboardManager clipboard =
                    (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if ("write".equals(operation)) {
                String encoded = getIntent().getStringExtra("text");
                String text = encoded == null ? "" : new String(Base64.decode(encoded, Base64.NO_WRAP), "UTF-8");
                clipboard.setPrimaryClip(ClipData.newPlainText("DingBanTongShi", text));
                result.put("ok", true);
            } else {
                ClipData clip = clipboard.getPrimaryClip();
                String text = "";
                if (clip != null && clip.getItemCount() > 0) {
                    CharSequence value = clip.getItemAt(0).coerceToText(this);
                    text = value == null ? "" : value.toString();
                }
                result.put("ok", true);
                result.put("text", text);
            }
        } catch (Throwable error) {
            try {
                result.put("ok", false);
                result.put("error", String.valueOf(error));
            } catch (Throwable ignored) {
                // Nothing else to report.
            }
        }
        writeResult(result);
        finish();
    }

    private void writeResult(JSONObject result) {
        try {
            File directory = getExternalFilesDir(null);
            if (directory == null) directory = getFilesDir();
            directory.mkdirs();
            File temporary = new File(directory, "clipboard.json.tmp");
            File target = new File(directory, "clipboard.json");
            try (FileOutputStream output = new FileOutputStream(temporary)) {
                output.write(result.toString().getBytes("UTF-8"));
                output.getFD().sync();
            }
            if (target.exists() && !target.delete()) {
                return;
            }
            temporary.renameTo(target);
        } catch (Throwable ignored) {
            // The host times out and reports a clipboard error.
        }
    }
}
