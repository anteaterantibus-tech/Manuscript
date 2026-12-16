package ru.mashinka.typewriter;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.SoundPool;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.content.SharedPreferences;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.graphics.Insets;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

public class MainActivity extends Activity {
    private static final int REQ_FILE = 1001;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private final Map<String, String> bridgeResponses = new ConcurrentHashMap<>();
    private SharedPreferences prefs;
    private SoundPool soundPool;
    private final Map<String, Integer> soundIds = new ConcurrentHashMap<>();
    private final java.util.Set<Integer> soundLoadedIds = java.util.Collections.newSetFromMap(new ConcurrentHashMap<Integer, Boolean>());

    private void initSoundPool() {
        try {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_GAME)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            soundPool = new SoundPool.Builder().setMaxStreams(16).setAudioAttributes(attrs).build();
            soundPool.setOnLoadCompleteListener(new SoundPool.OnLoadCompleteListener() {
                @Override
                public void onLoadComplete(SoundPool sp, int sampleId, int status) {
                    if (status == 0) {
                        soundLoadedIds.add(sampleId);
                    } else {
                        Log.w("MashinkaSound", "SoundPool load failed: id=" + sampleId + " status=" + status);
                    }
                }
            });
            final String[] names = {"key_1", "key_2", "key_3", "key_4", "key_5", "key_6", "key_7", "carriage_return", "bell", "paper_pick", "paper_slide", "sheet_delete"};
            new Thread(new Runnable() {
                @Override
                public void run() {
                    File dir = new File(getCacheDir(), "mashinka_sounds");
                    if (!dir.exists()) dir.mkdirs();
                    for (String name : names) {
                        try {
                            File out = new File(dir, name + ".wav");
                            try (InputStream is = getAssets().open("www/sounds/" + name + ".wav"); FileOutputStream fos = new FileOutputStream(out)) {
                                byte[] buf = new byte[8192];
                                int n;
                                while ((n = is.read(buf)) > 0) fos.write(buf, 0, n);
                            }
                            if (soundPool != null) {
                                int id = soundPool.load(out.getAbsolutePath(), 1);
                                soundIds.put(name, id);
                            }
                        } catch (Exception e) {
                            Log.w("MashinkaSound", "Cannot load " + name + ": " + e.getMessage());
                        }
                    }
                }
            }, "MashinkaSoundLoad").start();
        } catch (Exception ignored) {
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        prefs = getSharedPreferences("mashinka_prefs", MODE_PRIVATE);
        initSoundPool();
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);

        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }

        final FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#120C09"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#120C09"));
        webView.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(webView);
        setContentView(root);

        // Полноэкранный режим — только после setContentView, когда DecorView уже создан
        hideSystemBars();

        // Экранная клавиатура: на Android 11+ поджимаем WebView вверх на высоту IME.
        // На Android 7–10 работает штатный adjustResize из манифеста.
        if (Build.VERSION.SDK_INT >= 30) {
            Api30.setupKeyboardInsets(root, webView);
        }

        WebView.setWebContentsDebuggingEnabled(true);

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        // страница грузится из file:///android_asset — разрешаем сетевые запросы к серверу синхронизации
        ws.setAllowFileAccessFromFileURLs(true);
        ws.setAllowUniversalAccessFromFileURLs(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);
        ws.setTextZoom(100);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setWebViewClient(new WebViewClient());

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage msg) {
                Log.i("MashinkaWeb", msg.message() + " @" + msg.lineNumber());
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                try {
                    startActivityForResult(Intent.createChooser(intent, "Выберите обложку"), REQ_FILE);
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
                return true;
            }
        });

        webView.addJavascriptInterface(new Bridge(), "AndroidBridge");
        webView.loadUrl("file:///android_asset/www/index.html?app=1");
    }

    /** Мост: сохранение PDF, низколатентные звуки, загрузка APK и HTTP-синхронизация в обход CORS/WebView. */
    private class Bridge {
        @JavascriptInterface
        public void downloadApk(final String url, final String filename) {
            if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) return;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        String safe = (filename == null || filename.trim().isEmpty()) ? "Manuscript-update.apk" : filename.replaceAll("[^A-Za-z0-9._-]", "_");
                        if (!safe.toLowerCase().endsWith(".apk")) safe += ".apk";
                        final DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                        if (dm == null) {
                            toast("Не удалось запустить загрузку");
                            return;
                        }
                        DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                        req.setTitle(safe);
                        req.setDescription("Загрузка обновления «Манускрипт»");
                        req.setMimeType("application/vnd.android.package-archive");
                        req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                        req.setDestinationInExternalFilesDir(MainActivity.this, Environment.DIRECTORY_DOWNLOADS, safe);
                        final long id = dm.enqueue(req);
                        toast("Загрузка обновления началась…");
                        final BroadcastReceiver receiver = new BroadcastReceiver() {
                            @Override
                            public void onReceive(Context context, Intent intent) {
                                long got = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
                                if (got != id) return;
                                try { unregisterReceiver(this); } catch (Exception ignored) {}
                                Cursor c = dm.query(new DownloadManager.Query().setFilterById(id));
                                if (c == null) return;
                                try {
                                    if (c.moveToFirst()) {
                                        int st = c.getInt(c.getColumnIndex(DownloadManager.COLUMN_STATUS));
                                        if (st == DownloadManager.STATUS_SUCCESSFUL) {
                                            Uri uri = dm.getUriForDownloadedFile(id);
                                            if (uri != null) {
                                                Intent i = new Intent(Intent.ACTION_VIEW);
                                                i.setDataAndType(uri, "application/vnd.android.package-archive");
                                                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                                                startActivity(i);
                                                toast("Загрузка завершена — установите обновление");
                                            } else {
                                                toast("Файл загружен в «Загрузки», откройте его вручную");
                                            }
                                        } else {
                                            toast("Не удалось скачать обновление");
                                        }
                                    }
                                } finally {
                                    c.close();
                                }
                            }
                        };
                        registerReceiver(receiver, new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE));
                    } catch (Exception e) {
                        toast("Не удалось скачать обновление: " + e.getMessage());
                    }
                }
            });
        }

        @JavascriptInterface
        public void playSound(final String name, final double volume, final double rate) {
            try {
                if (name == null || soundPool == null) return;
                Integer id = soundIds.get(name);
                if (id == null || !soundLoadedIds.contains(id)) return;
                float v = (float) Math.max(0.0, Math.min(1.0, volume));
                float r = (float) Math.max(0.5, Math.min(2.0, rate));
                soundPool.play(id, v, v, 1, 0, r);
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void startSync(final String id, final String url, final String token, final String body) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    HttpURLConnection conn = null;
                    try {
                        URL u = new URL(url);
                        conn = (HttpURLConnection) u.openConnection();
                        conn.setRequestMethod("POST");
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(30000);
                        conn.setDoOutput(true);
                        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                        if (token != null && !token.isEmpty()) {
                            conn.setRequestProperty("X-Mashinka-Token", token);
                        }
                        byte[] out = body.getBytes(StandardCharsets.UTF_8);
                        conn.setFixedLengthStreamingMode(out.length);
                        try (OutputStream os = conn.getOutputStream()) {
                            os.write(out);
                        }
                        int code = conn.getResponseCode();
                        InputStream is = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        if (is != null) {
                            byte[] buf = new byte[8192];
                            int n;
                            while ((n = is.read(buf)) > 0) baos.write(buf, 0, n);
                            is.close();
                        }
                        String resp = new String(baos.toByteArray(), StandardCharsets.UTF_8);
                        if (code >= 200 && code < 400) {
                            bridgeResponses.put(id, "OK\n" + resp);
                        } else {
                            bridgeResponses.put(id, "E:HTTP " + code + "\n" + resp);
                        }
                    } catch (Exception e) {
                        String msg = e.getMessage() == null ? e.toString() : e.getMessage();
                        bridgeResponses.put(id, "E:" + msg);
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                }
            }, "MashinkaSync").start();
        }

        @JavascriptInterface
        public String pollSync(final String id) {
            String v = bridgeResponses.get(id);
            if (v == null) return "";
            bridgeResponses.remove(id);
            return v;
        }

        /** GET-запрос для проверки обновлений из GitHub Releases (без CORS-ограничений WebView). */
        @JavascriptInterface
        public void startHttpGet(final String id, final String url) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    HttpURLConnection conn = null;
                    try {
                        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
                            bridgeResponses.put(id, "E:bad url");
                            return;
                        }
                        URL u = new URL(url);
                        conn = (HttpURLConnection) u.openConnection();
                        conn.setRequestMethod("GET");
                        conn.setConnectTimeout(10000);
                        conn.setReadTimeout(15000);
                        conn.setRequestProperty("Accept", "application/vnd.github+json");
                        conn.setRequestProperty("User-Agent", "Manuscript-Android");
                        int code = conn.getResponseCode();
                        InputStream is = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        if (is != null) {
                            byte[] buf = new byte[8192];
                            int n;
                            while ((n = is.read(buf)) > 0) baos.write(buf, 0, n);
                            is.close();
                        }
                        String resp = new String(baos.toByteArray(), StandardCharsets.UTF_8);
                        if (code >= 200 && code < 400) {
                            bridgeResponses.put(id, "OK\n" + resp);
                        } else {
                            bridgeResponses.put(id, "E:HTTP " + code + "\n" + resp);
                        }
                    } catch (Exception e) {
                        String msg = e.getMessage() == null ? e.toString() : e.getMessage();
                        bridgeResponses.put(id, "E:" + msg);
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                }
            }, "MashinkaHttp").start();
        }

        /** Открыть ссылку (страницу релиза или файл обновления) в браузере устройства. */
        @JavascriptInterface
        public void openExternal(final String url) {
            try {
                final String u = url == null ? "" : url.trim();
                if (!(u.startsWith("https://") || u.startsWith("http://"))) return;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u)));
                        } catch (Exception e) {
                            toast("Не удалось открыть ссылку");
                        }
                    }
                });
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public String getPref(final String key, final String def) {
            try {
                String v = prefs.getString(key, null);
                return v == null ? def : v;
            } catch (Exception e) {
                return def;
            }
        }

        @JavascriptInterface
        public void setPref(final String key, final String value) {
            try {
                prefs.edit().putString(key, value).apply();
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void savePdf(final String name, final String base64) {
            final String safe = sanitizePdfName(name);
            try {
                final byte[] data = Base64.decode(base64, Base64.DEFAULT);
                if (Build.VERSION.SDK_INT >= 29) {
                    Api29.saveToDownloads(MainActivity.this, safe, data);
                    toast("PDF сохранён: Загрузки/Manuscript/" + safe);
                } else {
                    File dir = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "Manuscript");
                    if (!dir.exists()) dir.mkdirs();
                    File out = new File(dir, safe);
                    try (FileOutputStream fos = new FileOutputStream(out)) {
                        fos.write(data);
                    }
                    toast("PDF сохранён: " + out.getAbsolutePath());
                }
            } catch (final Exception e) {
                toast("Не удалось сохранить PDF: " + e.getMessage());
            }
        }
    }

    /** API 29+ (Android 10+): запись PDF в общие «Загрузки/Manuscript». */
    private static class Api29 {
        static void saveToDownloads(Activity activity, String safe, byte[] data) throws Exception {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.Downloads.DISPLAY_NAME, safe);
            cv.put(MediaStore.Downloads.MIME_TYPE, "application/pdf");
            cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Manuscript");
            cv.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = activity.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            if (uri == null) throw new Exception("не удалось создать файл");
            try (OutputStream os = activity.getContentResolver().openOutputStream(uri)) {
                if (os == null) throw new Exception("нет потока записи");
                os.write(data);
            }
            cv.clear();
            cv.put(MediaStore.Downloads.IS_PENDING, 0);
            activity.getContentResolver().update(uri, cv, null, null);
        }
    }

    /** API 30+ (Android 11+): обработка IME и полноэкранный режим без падения на старых версиях. */
    private static class Api30 {
        static void setupKeyboardInsets(FrameLayout root, final WebView webView) {
            root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
                @Override
                public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                    Insets ime = insets.getInsets(WindowInsets.Type.ime());
                    ViewGroup.LayoutParams lp = webView.getLayoutParams();
                    if (lp instanceof ViewGroup.MarginLayoutParams) {
                        ViewGroup.MarginLayoutParams mlp = (ViewGroup.MarginLayoutParams) lp;
                        if (mlp.bottomMargin != ime.bottom) {
                            mlp.bottomMargin = ime.bottom;
                            webView.setLayoutParams(mlp);
                        }
                    }
                    return WindowInsets.CONSUMED;
                }
            });
            root.requestApplyInsets();
        }

        static boolean hideSystemBars(Window window) {
            try {
                window.setDecorFitsSystemWindows(false);
                WindowInsetsController controller = window.getInsetsController();
                if (controller != null) {
                    controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                    controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                    return true;
                }
            } catch (Exception ignored) {
                // на некоторых прошивках (EMUI/HarmonyOS) контроллер доступен только после прикрепления окна
            }
            return false;
        }
    }

    private static String sanitizePdfName(String name) {
        String s = (name == null) ? "" : name.trim();
        if (s.isEmpty()) s = "mashinka.pdf";
        s = s.replaceAll("[\\\\/:*?\"<>|]+", "_");
        if (!s.toLowerCase().endsWith(".pdf")) s += ".pdf";
        return s;
    }

    private void toast(final String msg) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show();
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (filePathCallback != null) {
                Uri[] results = null;
                if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                    results = new Uri[] { data.getData() };
                }
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript("(window.__handleBack && window.__handleBack()) ? '1' : '0'", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (!"\"1\"".equals(value) && !"1".equals(value)) {
                    finish();
                }
            }
        });
    }

    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= 30 && Api30.hideSystemBars(getWindow())) {
            return;
        }
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override
    protected void onResume() {
        super.onResume();
        hideSystemBars();
        if (webView != null) {
            webView.onResume();
            try {
                webView.evaluateJavascript("window.__checkUpdatesOnResume && window.__checkUpdatesOnResume()", null);
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (soundPool != null) {
            try { soundPool.release(); } catch (Exception ignored) {}
            soundPool = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
