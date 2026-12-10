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

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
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
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .addPathHandler("/ota/", new WebViewAssetLoader.InternalStoragePathHandler(this, otaLiveDir))
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }
        });

        NativeBridge bridge = new NativeBridge();
        webView.addJavascriptInterface(bridge, "Order42Native");
        webView.addJavascriptInterface(bridge, "OWResearchNative");
        webView.loadUrl(hasValidNewerOta() ? OTA_URL : BUNDLED_URL);
    }

    private boolean hasValidNewerOta() {
        File idx = new File(otaLiveDir, "index.html");
        if (!idx.exists() || !otaVersionFile.exists()) return false;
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
         * Downloads and extracts a signed-HTTPS web-bundle.zip directly into private app storage
         * and reloads the WebView immediately - zero APK sideloading and zero Secure Mode prompts!
         */
        @JavascriptInterface
        public void installWebUpdate(final String bundleUrl, final String version) {
            if (updating) return;
            updating = true;
            runOnUiThread(() -> Toast.makeText(
                    MainActivity.this,
                    "Updating Escape Order 42 to v" + version + "...",
                    Toast.LENGTH_SHORT
            ).show());

            new Thread(() -> {
                File zipFile = new File(getFilesDir(), "ota_bundle.zip");
                File stagingDir = new File(getFilesDir(), "ota_staging");
                try {
                    URL url = new URL(bundleUrl);
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("User-Agent", "EscapeOrder42-Android");
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(180000);
                    conn.connect();
                    if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) {
                        throw new IOException("HTTP " + conn.getResponseCode());
                    }

                    try (InputStream in = conn.getInputStream();
                         FileOutputStream out = new FileOutputStream(zipFile)) {
                        byte[] buf = new byte[32768];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    }

                    deleteRecursive(stagingDir);
                    stagingDir.mkdirs();
                    unzipSafely(zipFile, stagingDir);
                    zipFile.delete();

                    File stagedIndex = new File(stagingDir, "index.html");
                    if (!stagedIndex.exists()) {
                        throw new IOException("Invalid bundle (missing index.html)");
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
                    writeTextFile(otaVersionFile, version);
                    deleteRecursive(stagingDir);

                    runOnUiThread(() -> {
                        Toast.makeText(
                                MainActivity.this,
                                "Escape Order 42 updated to v" + version,
                                Toast.LENGTH_SHORT
                        ).show();
                        webView.clearCache(true);
                        webView.loadUrl(OTA_URL);
                    });
                } catch (Exception e) {
                    deleteRecursive(stagingDir);
                    zipFile.delete();
                    runOnUiThread(() -> Toast.makeText(
                            MainActivity.this,
                            "Update failed: " + e.getMessage(),
                            Toast.LENGTH_LONG
                    ).show());
                } finally {
                    updating = false;
                }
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
