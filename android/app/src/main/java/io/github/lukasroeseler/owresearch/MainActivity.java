package io.github.lukasroeseler.owresearch;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Fullscreen hardware-accelerated WebView host for Escape Order 42
 * with local asset serving (WebGL2 + Gamepad API + ES modules) and
 * seamless in-app HTTPS OTA web-bundle updates (no APK sideloading or
 * Android Secure Mode / Auto Blocker prompts required after first install).
 */
public class MainActivity extends Activity {
    private static final String BUNDLED_URL = "https://appassets.androidplatform.net/assets/www/index.html";
    private static final String OTA_URL = "https://appassets.androidplatform.net/ota/index.html";
    private static final String VERSION_JSON_URL = "https://github.com/Luuke42/order42/releases/latest/download/version.json";
    private static final String RELEASES_API_URL = "https://api.github.com/repos/Luuke42/order42/releases?per_page=5";
    private static final String REPO_DOWNLOAD_BASE = "https://github.com/Luuke42/order42/releases/download/";

    private WebView webView;
    private File otaLiveDir;
    private File otaVersionFile;
    private volatile boolean updating = false;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        hideSystemUI();

        otaLiveDir = new File(getFilesDir(), "ota_live");
        if (!otaLiveDir.exists()) otaLiveDir.mkdirs();
        otaVersionFile = new File(getFilesDir(), "ota_version.txt");

        webView = new WebView(this);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        // Never serve stale local/OTA JS bundles across in-app updates
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);

        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .addPathHandler("/ota/", new WebViewAssetLoader.InternalStoragePathHandler(this, otaLiveDir))
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse resp = assetLoader.shouldInterceptRequest(request.getUrl());
                if (resp != null) {
                    Map<String, String> headers = new HashMap<>();
                    if (resp.getResponseHeaders() != null) {
                        headers.putAll(resp.getResponseHeaders());
                    }
                    headers.put("Cache-Control", "no-store, no-cache, must-revalidate");
                    headers.put("Pragma", "no-cache");
                    resp.setResponseHeaders(headers);
                }
                return resp;
            }
        });

        NativeBridge bridge = new NativeBridge();
        webView.addJavascriptInterface(bridge, "Order42Native");
        webView.addJavascriptInterface(bridge, "OWResearchNative");
        if (hasValidNewerOta()) {
            String ver = getEffectiveVersion();
            webView.loadUrl(OTA_URL + "?v=" + Uri.encode(ver));
        } else {
            webView.loadUrl(BUNDLED_URL + "?v=" + Uri.encode(BuildConfig.VERSION_NAME));
        }
    }

    private boolean hasValidNewerOta() {
        File idx = new File(otaLiveDir, "index.html");
        File js = new File(new File(otaLiveDir, "assets"), "game.js");
        if (!idx.exists() || !js.exists() || !otaVersionFile.exists()) return false;
        String otaVer = readTextFile(otaVersionFile).trim();
        if (otaVer.isEmpty()) return false;
        return compareVersions(otaVer, BuildConfig.VERSION_NAME) >= 0;
    }

    private String getEffectiveVersion() {
        if (hasValidNewerOta()) {
            String otaVer = readTextFile(otaVersionFile).trim();
            if (!otaVer.isEmpty()) return otaVer;
        }
        return BuildConfig.VERSION_NAME;
    }

    private static int compareVersions(String a, String b) {
        String[] pa = a.replaceFirst("^[vV]", "").split("[^0-9]+");
        String[] pb = b.replaceFirst("^[vV]", "").split("[^0-9]+");
        int n = Math.max(pa.length, pb.length);
        for (int i = 0; i < n; i++) {
            int va = (i < pa.length && !pa[i].isEmpty()) ? safeInt(pa[i]) : 0;
            int vb = (i < pb.length && !pb[i].isEmpty()) ? safeInt(pb[i]) : 0;
            if (va != vb) return Integer.compare(va, vb);
        }
        return 0;
    }

    private static int safeInt(String s) {
        try { return Integer.parseInt(s); } catch (NumberFormatException e) { return 0; }
    }

    private static HttpURLConnection openFollowingRedirects(String urlStr, int connectTimeoutMs, int readTimeoutMs, String method) throws IOException {
        String currentUrl = urlStr;
        for (int hop = 0; hop < 8; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod(method);
            conn.setRequestProperty("User-Agent", "EscapeOrder42-Android");
            conn.setRequestProperty("Accept", "*/*");
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.connect();
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new IOException("Redirect missing Location header");
                }
                currentUrl = new URL(new URL(currentUrl), loc).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("Too many HTTP redirects");
    }

    private static String fetchUtf8(String urlStr) throws IOException {
        HttpURLConnection conn = openFollowingRedirects(urlStr, 12000, 15000, "GET");
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new IOException("HTTP " + code);
            }
            try (InputStream in = conn.getInputStream();
                 ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
                return bos.toString("UTF-8");
            }
        } finally {
            conn.disconnect();
        }
    }

    private static String readTextFile(File f) {
        try (FileInputStream fis = new FileInputStream(f)) {
            byte[] buf = new byte[(int) Math.min(f.length(), 4096)];
            int n = fis.read(buf);
            return n > 0 ? new String(buf, 0, n, StandardCharsets.UTF_8) : "";
        } catch (IOException e) {
            return "";
        }
    }

    private static void writeTextFile(File f, String content) throws IOException {
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        f.delete();
    }

    private static void copyDirContents(File src, File dst) throws IOException {
        if (!dst.exists()) dst.mkdirs();
        File[] items = src.listFiles();
        if (items == null) return;
        for (File item : items) {
            File target = new File(dst, item.getName());
            if (item.isDirectory()) {
                copyDirContents(item, target);
            } else {
                try (InputStream in = new FileInputStream(item);
                     FileOutputStream out = new FileOutputStream(target)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
            }
        }
    }

    private static void unzipSafely(File zipFile, File destDir) throws IOException {
        String destCanonical = destDir.getCanonicalPath() + File.separator;
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            byte[] buf = new byte[16384];
            while ((entry = zis.getNextEntry()) != null) {
                File outFile = new File(destDir, entry.getName());
                String outCanonical = outFile.getCanonicalPath();
                if (!outCanonical.startsWith(destCanonical) && !outCanonical.equals(destDir.getCanonicalPath())) {
                    throw new IOException("Blocked invalid zip entry: " + entry.getName());
                }
                if (entry.isDirectory()) {
                    outFile.mkdirs();
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists()) parent.mkdirs();
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int n;
                        while ((n = zis.read(buf)) > 0) fos.write(buf, 0, n);
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private void emitUpdateProgress(final int pct, final String message, final String state, final String err) {
        runOnUiThread(() -> {
            try {
                JSONObject obj = new JSONObject();
                obj.put("pct", pct);
                obj.put("message", message);
                obj.put("state", state);
                obj.put("error", err == null ? "" : err);
                webView.evaluateJavascript(
                        "window.__onNativeUpdateProgress && window.__onNativeUpdateProgress(" + obj.toString() + ")",
                        null
                );
            } catch (Exception ignored) {
            }
        });
    }

    private void hideSystemUI() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN);
    }

    @Override
    protected void onResume() {
        super.onResume();
        hideSystemUI();
        if (webView != null) {
            webView.evaluateJavascript(
                    "window.__onNativeAppResume && window.__onNativeAppResume()",
                    null
            );
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUI();
    }

    private class NativeBridge {
        @JavascriptInterface
        public String getAppVersion() {
            return getEffectiveVersion();
        }

        @JavascriptInterface
        public boolean supportsWebOta() {
            return true;
        }

        /**
         * Native rate-limit-free update check: reads version.json directly from GitHub Releases
         * (bypassing WebView CORS and api.github.com 60/hr IP rate limits) with REST API fallback.
         */
        @JavascriptInterface
        public void checkUpdateNative() {
            new Thread(() -> {
                String current = getEffectiveVersion();
                String latest = current;
                String bundleUrl = "";
                String apkUrl = "";
                String releaseUrl = "https://github.com/Luuke42/order42/releases/latest";

                try {
                    String raw = fetchUtf8(VERSION_JSON_URL + "?t=" + System.currentTimeMillis());
                    JSONObject vj = new JSONObject(raw);
                    String tag = vj.optString("tag", "");
                    String ver = vj.optString("version", tag).replaceFirst("^[vV]", "");
                    String bundleName = vj.optString("bundle", "web-bundle.zip");
                    String apkName = vj.optString("apk", "Escape-Order-42.apk");
                    if (!ver.isEmpty() && !tag.isEmpty()) {
                        latest = ver;
                        bundleUrl = REPO_DOWNLOAD_BASE + tag + "/" + bundleName;
                        apkUrl = REPO_DOWNLOAD_BASE + tag + "/" + apkName;
                        releaseUrl = "https://github.com/Luuke42/order42/releases/tag/" + tag;
                    }
                } catch (Exception ignored) {
                    // Fallback to GitHub Releases API list
                    try {
                        String apiRaw = fetchUtf8(RELEASES_API_URL);
                        JSONArray arr = new JSONArray(apiRaw);
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject rel = arr.getJSONObject(i);
                            if (rel.optBoolean("draft", false)) continue;
                            String tag = rel.optString("tag_name", "");
                            String ver = tag.replaceFirst("^[vV]", "");
                            JSONArray assets = rel.optJSONArray("assets");
                            String foundBundle = "";
                            String foundApk = "";
                            if (assets != null) {
                                for (int j = 0; j < assets.length(); j++) {
                                    JSONObject a = assets.getJSONObject(j);
                                    String nm = a.optString("name", "").toLowerCase();
                                    String dl = a.optString("browser_download_url", "");
                                    if (nm.equals("web-bundle.zip")) foundBundle = dl;
                                    else if (nm.endsWith(".apk") && foundApk.isEmpty()) foundApk = dl;
                                }
                            }
                            if (!ver.isEmpty() && (!foundBundle.isEmpty() || !foundApk.isEmpty())) {
                                latest = ver;
                                bundleUrl = foundBundle;
                                apkUrl = foundApk;
                                releaseUrl = rel.optString("html_url", releaseUrl);
                                break;
                            }
                        }
                    } catch (Exception ignored2) {
                    }
                }

                final boolean avail = compareVersions(latest, current) > 0 && (!bundleUrl.isEmpty() || !apkUrl.isEmpty());
                final String fCur = current;
                final String fLat = latest;
                final String fBun = bundleUrl;
                final String fApk = apkUrl;
                final String fRel = releaseUrl;
                runOnUiThread(() -> {
                    try {
                        JSONObject out = new JSONObject();
                        out.put("available", avail);
                        out.put("currentVersion", fCur);
                        out.put("latestVersion", fLat);
                        out.put("bundleUrl", fBun.isEmpty() ? JSONObject.NULL : fBun);
                        out.put("apkUrl", fApk.isEmpty() ? JSONObject.NULL : fApk);
                        out.put("releaseUrl", fRel);
                        webView.evaluateJavascript(
                                "window.__onNativeUpdateCheck && window.__onNativeUpdateCheck(" + out.toString() + ")",
                                null
                        );
                    } catch (Exception ignored) {
                    }
                });
            }).start();
        }

        /**
         * Downloads and extracts a signed-HTTPS web-bundle.zip directly into private app storage
         * with live progress reporting and reloads the WebView immediately.
         */
        @JavascriptInterface
        public void installWebUpdate(final String bundleUrl, final String version) {
            if (updating) return;
            updating = true;
            final String cleanVer = (version == null ? "" : version)
                    .trim()
                    .replaceFirst("^[vV]", "")
                    .replaceFirst("[a-zA-Z]+$", "");
            final String dispVer = "v" + cleanVer + "a";
            emitUpdateProgress(2, "Connecting to GitHub Releases...", "downloading", "");

            new Thread(() -> {
                File zipFile = new File(getFilesDir(), "ota_bundle.zip");
                File stagingDir = new File(getFilesDir(), "ota_staging");
                Exception lastErr = null;

                for (int attempt = 1; attempt <= 2; attempt++) {
                    HttpURLConnection conn = null;
                    try {
                        if (attempt > 1) {
                            emitUpdateProgress(3, "Retrying download " + dispVer + " (attempt 2)...", "downloading", "");
                        }
                        conn = openFollowingRedirects(bundleUrl, 20000, 180000, "GET");
                        int code = conn.getResponseCode();
                        if (code < 200 || code >= 300) {
                            throw new IOException("HTTP " + code);
                        }
                        long totalBytes = conn.getContentLengthLong();
                        long downloaded = 0;
                        long lastEmit = 0;

                        try (InputStream in = conn.getInputStream();
                             FileOutputStream out = new FileOutputStream(zipFile)) {
                            byte[] buf = new byte[32768];
                            int n;
                            while ((n = in.read(buf)) > 0) {
                                out.write(buf, 0, n);
                                downloaded += n;
                                long now = System.currentTimeMillis();
                                if (now - lastEmit >= 120) {
                                    lastEmit = now;
                                    int pct = totalBytes > 0
                                            ? (int) Math.min(90, Math.max(4, (downloaded * 90L) / totalBytes))
                                            : 45;
                                    String mb = String.format("%.1f MB", downloaded / (1024.0 * 1024.0));
                                    String msg = totalBytes > 0
                                            ? ("Downloading " + dispVer + "... " + pct + "%")
                                            : ("Downloading " + dispVer + "... " + mb);
                                    emitUpdateProgress(pct, msg, "downloading", "");
                                }
                            }
                        }

                        emitUpdateProgress(93, "Extracting update " + dispVer + "...", "installing", "");
                        deleteRecursive(stagingDir);
                        stagingDir.mkdirs();
                        unzipSafely(zipFile, stagingDir);
                        zipFile.delete();

                        File stagedIndex = new File(stagingDir, "index.html");
                        File stagedJs = new File(new File(stagingDir, "assets"), "game.js");
                        if (!stagedIndex.exists() || !stagedJs.exists()) {
                            throw new IOException("Invalid update bundle");
                        }

                        // Update ota_live in-place (preserving directory handle bound to InternalStoragePathHandler)
                        File[] oldFiles = otaLiveDir.listFiles();
                        if (oldFiles != null) {
                            for (File f : oldFiles) deleteRecursive(f);
                        }
                        File[] newFiles = stagingDir.listFiles();
                        if (newFiles != null) {
                            for (File f : newFiles) {
                                File dst = new File(otaLiveDir, f.getName());
                                if (!f.renameTo(dst)) {
                                    if (f.isDirectory()) copyDirContents(f, dst);
                                    else {
                                        try (InputStream in = new FileInputStream(f);
                                             FileOutputStream out = new FileOutputStream(dst)) {
                                            byte[] buf = new byte[32768];
                                            int n;
                                            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                                        }
                                    }
                                }
                            }
                        }
                        writeTextFile(otaVersionFile, cleanVer);
                        deleteRecursive(stagingDir);

                        emitUpdateProgress(100, "Reloading Escape Order 42 " + dispVer + "...", "restarting", "");
                        runOnUiThread(() -> {
                            Toast.makeText(
                                    MainActivity.this,
                                    "Updated Escape Order 42 to " + dispVer,
                                    Toast.LENGTH_SHORT
                            ).show();
                            webView.clearCache(true);
                            webView.loadUrl(OTA_URL + "?v=" + Uri.encode(cleanVer) + "&t=" + System.currentTimeMillis());
                        });
                        lastErr = null;
                        break;
                    } catch (Exception e) {
                        lastErr = e;
                        deleteRecursive(stagingDir);
                        zipFile.delete();
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                }

                if (lastErr != null) {
                    final String errMsg = lastErr.getMessage() != null ? lastErr.getMessage() : "Network error";
                    emitUpdateProgress(0, "Update failed: " + errMsg, "error", errMsg);
                    runOnUiThread(() -> Toast.makeText(
                            MainActivity.this,
                            "Update failed: " + errMsg,
                            Toast.LENGTH_LONG
                    ).show());
                }
                updating = false;
            }).start();
        }

        @JavascriptInterface
        public void installApk(final String apkUrl, final String version) {
            runOnUiThread(() -> {
                Intent browser = new Intent(Intent.ACTION_VIEW, Uri.parse(apkUrl));
                startActivity(browser);
            });
        }
    }
}
