package com.kagura.studio;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.media.MediaRecorder;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;

public class MainActivity extends Activity {
    private static final int REQ_MIC = 1001;
    private WebView web;
    private MediaRecorder recorder;
    private File recFile;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(0xFF08090D);
        getWindow().setNavigationBarColor(0xFF0B0D13);
        applyOrientation(prefs().getString("orientation", "auto"));

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);

        web.addJavascriptInterface(new NativeAudio(), "NativeAudio");
        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    @Override public void run() {
                        if (hasMic()) {
                            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                        } else {
                            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                            request.deny();
                        }
                    }
                });
            }
        });
        web.setBackgroundColor(0xFF08090D);
        web.loadUrl("file:///android_asset/index.html");
        setContentView(web);

        if (Build.VERSION.SDK_INT >= 23 && !hasMic()) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
        }
    }

    private boolean hasMic() {
        return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private SharedPreferences prefs() {
        return getSharedPreferences("kagura_settings", MODE_PRIVATE);
    }

    private void applyOrientation(String mode) {
        int value = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
        if ("portrait".equals(mode)) value = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
        else if ("landscape".equals(mode)) value = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE;
        setRequestedOrientation(value);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == REQ_MIC && (results.length == 0 || results[0] != PackageManager.PERMISSION_GRANTED)) {
            Toast.makeText(this, "未授予麦克风权限，演奏与编排仍可正常使用", Toast.LENGTH_SHORT).show();
        }
    }

    public class NativeAudio {
        @JavascriptInterface
        public void setOrientation(String mode) {
            String safe = "portrait".equals(mode) ? "portrait"
                    : ("landscape".equals(mode) ? "landscape" : "auto");
            prefs().edit().putString("orientation", safe).apply();
            runOnUiThread(new Runnable() {
                @Override public void run() { applyOrientation(safe); }
            });
        }

        @JavascriptInterface
        public boolean startRecord() {
            if (!hasMic()) return false;
            try {
                stopRecorderQuiet();
                recFile = new File(getCacheDir(), "kagura_rec.m4a");
                MediaRecorder mr = new MediaRecorder();
                mr.setAudioSource(MediaRecorder.AudioSource.MIC);
                mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
                mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                mr.setAudioEncodingBitRate(128000);
                mr.setAudioSamplingRate(44100);
                mr.setOutputFile(recFile.getAbsolutePath());
                mr.prepare();
                mr.start();
                recorder = mr;
                return true;
            } catch (Exception e) {
                stopRecorderQuiet();
                return false;
            }
        }

        @JavascriptInterface
        public String stopRecord() {
            try {
                if (recorder == null || recFile == null) return null;
                try { recorder.stop(); } catch (Exception ignored) {}
                try { recorder.release(); } catch (Exception ignored) {}
                recorder = null;
                byte[] bytes = readAll(recFile);
                recFile.delete();
                recFile = null;
                return bytes.length == 0 ? null : android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP);
            } catch (Exception e) {
                return null;
            }
        }

        /** 把 base64 WAV 保存到系统 Music/Kagura Studio 目录 */
        @JavascriptInterface
        public boolean saveWav(String base64, String fileName) {
            try {
                byte[] bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                String safe = (fileName == null || !fileName.endsWith(".wav")) ? "KaguraStudio.wav" : fileName.replace("/", "_");
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.Audio.Media.DISPLAY_NAME, safe);
                    cv.put(MediaStore.Audio.Media.MIME_TYPE, "audio/wav");
                    cv.put(MediaStore.Audio.Media.RELATIVE_PATH, Environment.DIRECTORY_MUSIC + "/Kagura Studio");
                    Uri uri = getContentResolver().insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) return false;
                    OutputStream out = getContentResolver().openOutputStream(uri);
                    if (out == null) return false;
                    out.write(bytes);
                    out.close();
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC), "Kagura Studio");
                    if (!dir.exists() && !dir.mkdirs()) return false;
                    File f = new File(dir, safe);
                    FileOutputStream out = new FileOutputStream(f);
                    out.write(bytes);
                    out.close();
                    sendBroadcast(new Intent(Intent.ACTION_MEDIA_SCANNER_SCAN_FILE, Uri.fromFile(f)));
                }
                runOnUiThread(new Runnable() {
                    @Override public void run() { Toast.makeText(MainActivity.this, "已保存到 Music/Kagura Studio", Toast.LENGTH_SHORT).show(); }
                });
                return true;
            } catch (Exception e) {
                return false;
            }
        }
    }

    private byte[] readAll(File f) throws Exception {
        FileInputStream in = new FileInputStream(f);
        try {
            byte[] buf = new byte[(int) f.length()];
            int off = 0, n;
            while (off < buf.length && (n = in.read(buf, off, buf.length - off)) > 0) off += n;
            return buf;
        } finally { in.close(); }
    }

    private void stopRecorderQuiet() {
        if (recorder != null) {
            try { recorder.stop(); } catch (Exception ignored) {}
            try { recorder.release(); } catch (Exception ignored) {}
            recorder = null;
        }
    }

    @Override
    public void onBackPressed() {
        finish();
    }

    @Override
    protected void onDestroy() {
        stopRecorderQuiet();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
