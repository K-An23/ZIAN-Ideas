package dev.zian.ideas;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.IOException;
import java.util.Collections;

public final class MainActivity extends Activity {
    private FrameLayout root;
    private WebView browser;
    private boolean offline;
    private Nutstore nutstore;
    private GitHub github;
    private MobileVideo mobileVideo;
    private static final String OFFLINE = "https://ideas.invalid";

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        root = new FrameLayout(this);
        root.setBackgroundColor(0xfff5f6f1);
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        getWindow().setStatusBarColor(0xfff5f6f1);
        getWindow().setNavigationBarColor(0xfff5f6f1);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(root);
        open(OFFLINE);
    }

    private final class Device {
        private final WebView owner;
        private final boolean localMode;

        Device(WebView view, boolean localMode) {
            owner = view;
            this.localMode = localMode;
        }

        @JavascriptInterface public boolean enabled() {
            return getPreferences(0).getBoolean("haptics", true);
        }

        @JavascriptInterface public void setEnabled(boolean enabled) {
            getPreferences(0).edit().putBoolean("haptics", enabled).apply();
        }

        @JavascriptInterface public String typography() {
            int oldSize = getPreferences(0).getInt("readingSize", 1);
            int pixels = new int[] {14, 16, 18, 20}[Math.max(0, Math.min(3, oldSize))];
            return getPreferences(0).getString("typography", pixels + ",0,0,0");
        }

        @JavascriptInterface public void setTypography(String value) {
            if (value != null && value.matches("(1[4-9]|2[0-2]),[0-2],[0-2],[0-3]")) {
                getPreferences(0).edit().putString("typography", value).apply();
            }
        }

        @JavascriptInterface public void pulse(String kind) {
            if (!enabled()) return;
            owner.post(() -> {
                if (owner != browser || !owner.hasWindowFocus()) return;
                int effect = HapticFeedbackConstants.CLOCK_TICK;
                if ("confirm".equals(kind)) {
                    effect = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY;
                } else if ("error".equals(kind)) {
                    effect = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS;
                }
                owner.performHapticFeedback(effect);
            });
        }

        @JavascriptInterface public String address() {
            return localMode ? getPreferences(0).getString("address", "") : "";
        }

        @JavascriptInterface public boolean connect(String address) {
            if (!localMode || address == null) return false;
            String origin = Computer.origin(address);
            if (origin == null) return false;
            getPreferences(0).edit().putString("address", origin).apply();
            owner.post(() -> { if (owner == browser) open(origin); });
            return true;
        }

        @JavascriptInterface public void local() {
            if (!localMode) owner.post(() -> { if (owner == browser) open(OFFLINE); });
        }
    }

    private void open(String origin) {
        closeBrowser();
        offline = OFFLINE.equals(origin);
        browser = new WebView(this);
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        browser.addJavascriptInterface(new Device(browser, offline), "IdeasDevice");
        browser.setBackgroundColor(0xfff5f6f1);
        if (offline) {
            settings.setDomStorageEnabled(true);
            github = new GitHub(browser, this);
            browser.addJavascriptInterface(github, "GitHub");
            mobileVideo = new MobileVideo(browser);
            browser.addJavascriptInterface(mobileVideo, "MobileVideo");
        }
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser, false);
        browser.setWebChromeClient(new WebChromeClient());
        browser.setWebViewClient(new Workspace(origin));
        root.addView(browser);
        browser.requestFocus();
        browser.loadUrl(origin + "/");
    }

    private final class Workspace extends WebViewClient {
        private final String origin;
        Workspace(String origin) { this.origin = origin; }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (request.isForMainFrame() && request.hasGesture() &&
                    ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "未找到浏览器", Toast.LENGTH_SHORT).show();
                }
            }
            return true;
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!uri.toString().startsWith(origin + "/")) {
                if (!OFFLINE.equals(origin) && !request.isForMainFrame() && "https".equals(uri.getScheme())) return null;
                return blocked();
            }
            String path = uri.getEncodedPath();
            if (!OFFLINE.equals(origin) && !request.isForMainFrame() && (path.equals("/pair") || path.startsWith("/api/"))) return null;
            String file;
            String mime;
            switch (path) {
                case "/": file = "mobile.html"; mime = "text/html"; break;
                case "/mobile.css": file = "mobile.css"; mime = "text/css"; break;
                case "/mobile.js": case "/mobile-reader.js": case "/markdown.js": case "/offline.js":
                    file = path.substring(1); mime = "application/javascript"; break;
                default: return blocked();
            }
            try {
                String policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https:; "
                    + "connect-src 'self'; base-uri 'none'; form-action 'self'";
                return new WebResourceResponse(mime, "UTF-8", 200, "OK",
                    Collections.singletonMap("Content-Security-Policy", policy), getAssets().open(file));
            } catch (IOException e) {
                return blocked();
            }
        }

        private WebResourceResponse blocked() {
            return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null, null);
        }
    }

    @Override public void onBackPressed() {
        WebView active = browser;
        if (active == null) {
            super.onBackPressed();
            return;
        }
        active.evaluateJavascript("window.handleSystemBack && window.handleSystemBack()", result -> {
            if (active != browser || "true".equals(result)) return;
            if (offline) moveTaskToBack(true);
            else open(OFFLINE);
        });
    }

    private void closeBrowser() {
        if (browser == null) return;
        if (nutstore != null) {
            nutstore.close();
            nutstore = null;
        }
        if (github != null) { github.close(); github = null; }
        if (mobileVideo != null) {
            mobileVideo.close();
            mobileVideo = null;
        }
        root.removeView(browser);
        browser.destroy();
        browser = null;
    }

    @Override protected void onDestroy() {
        closeBrowser();
        super.onDestroy();
    }
}
