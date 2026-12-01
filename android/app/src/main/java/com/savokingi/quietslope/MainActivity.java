package com.savokingi.quietslope;

import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.ViewGroup.LayoutParams;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

import java.util.Collections;

public final class MainActivity extends ComponentActivity {
    private static final String ASSET_HOST = WebViewAssetLoader.DEFAULT_DOMAIN;
    private static final String GAME_PATH = "/assets/index.html";
    private static final String GAME_URL = "https://" + ASSET_HOST + GAME_PATH;
    private static final String BRIDGE_NAME = "QuietSlopeAndroid";
    private static final String GAME_CSP = "default-src 'none'; "
            + "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' data:; font-src 'self'; media-src 'self' blob: data:; connect-src 'self'; "
            + "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

    private FrameLayout gameRoot;
    private WebView gameView;
    private Insets displayCutoutInsets = Insets.NONE;
    private InterstitialAds ads;
    private AlertDialog exitDialog;
    private boolean resumed;
    private boolean pageReady;
    private boolean backPending;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams attributes = getWindow().getAttributes();
            attributes.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(attributes);
        }

        gameRoot = new FrameLayout(this);
        gameRoot.setBackgroundColor(getColor(R.color.surface));
        ViewCompat.setOnApplyWindowInsetsListener(gameRoot, (view, windowInsets) -> {
            displayCutoutInsets = windowInsets.getInsets(WindowInsetsCompat.Type.displayCutout());
            applyDisplayCutoutInsets();
            return windowInsets;
        });

        ads = new InterstitialAds(this, this::emitAdState);
        gameView = createGameView();
        gameRoot.addView(gameView, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        setContentView(gameRoot);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleBack();
            }
        });

        hideSystemBars();
        gameView.loadUrl(GAME_URL);
        ads.initialize();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView createGameView() {
        WebView view = new WebView(this);
        view.setBackgroundColor(getColor(R.color.surface));
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);

        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setTextZoom(100);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();

        // The only document served to this WebView is the bundled game. Its CSP
        // also blocks child frames, which would otherwise inherit the Java bridge.
        view.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView webView, WebResourceRequest request) {
                Uri url = request.getUrl();
                String path = url.getPath();
                boolean gameDocument = isGameDocument(url);
                if ("GET".equals(request.getMethod()) && isAssetOrigin(url) && path != null
                        && path.startsWith("/assets/") && (!request.isForMainFrame() || gameDocument)) {
                    WebResourceResponse resource = assetLoader.shouldInterceptRequest(url);
                    if (resource != null) {
                        if (gameDocument) {
                            resource.setResponseHeaders(Collections.singletonMap("Content-Security-Policy", GAME_CSP));
                        }
                        return resource;
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null, null);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView webView, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (request.isForMainFrame() && isGameDocument(url)) {
                    return false;
                }
                if (request.isForMainFrame() && request.hasGesture() && "https".equals(url.getScheme())
                        && url.getHost() != null && url.getUserInfo() == null
                        && !ASSET_HOST.equalsIgnoreCase(url.getHost())) {
                    openInBrowser(url);
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView webView, String url) {
                if (webView == gameView && isGameDocument(Uri.parse(url))) {
                    pageReady = true;
                    applyDisplayCutoutInsets();
                    emitHostState(resumed ? "resume" : "pause");
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
                destroyGameView();
                finish();
                return true;
            }
        });
        view.addJavascriptInterface(new GameBridge(ads), BRIDGE_NAME);
        return view;
    }

    private static boolean isAssetOrigin(Uri url) {
        return "https".equals(url.getScheme()) && ASSET_HOST.equals(url.getHost())
                && url.getUserInfo() == null && (url.getPort() == -1 || url.getPort() == 443);
    }

    private static boolean isGameDocument(Uri url) {
        return isAssetOrigin(url) && GAME_PATH.equals(url.getEncodedPath()) && url.getQuery() == null;
    }

    private void openInBrowser(Uri url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException error) {
            Toast.makeText(this, R.string.no_browser, Toast.LENGTH_SHORT).show();
        }
    }

    private void applyDisplayCutoutInsets() {
        if (gameView == null || !pageReady) {
            return;
        }

        // Older WebViews don't forward display cutouts into CSS safe-area values.
        gameView.evaluateJavascript("(() => {"
                + "const style = document.documentElement.style, scale = window.devicePixelRatio || 1;"
                + "style.setProperty('--android-safe-top', " + displayCutoutInsets.top + " / scale + 'px');"
                + "style.setProperty('--android-safe-right', " + displayCutoutInsets.right + " / scale + 'px');"
                + "style.setProperty('--android-safe-bottom', " + displayCutoutInsets.bottom + " / scale + 'px');"
                + "style.setProperty('--android-safe-left', " + displayCutoutInsets.left + " / scale + 'px');"
                + "})()", null);
    }

    private void hideSystemBars() {
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), gameRoot);
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && gameRoot != null) {
            hideSystemBars();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        if (gameView != null) {
            gameView.onResume();
            emitHostState("resume");
        }
        ads.setForeground(true);
    }

    @Override
    protected void onPause() {
        resumed = false;
        ads.setForeground(false);
        if (gameView != null) {
            emitHostState("pause");
            gameView.onPause();
        }
        super.onPause();
    }

    private void handleBack() {
        if (!resumed || isFinishing() || backPending || exitDialog != null || ads.isShowing()) {
            return;
        }
        if (!pageReady || gameView == null) {
            confirmExit();
            return;
        }

        backPending = true;
        gameView.evaluateJavascript("window.dispatchEvent(new CustomEvent('quiet-slope-back', {cancelable:true}))",
                result -> {
                    backPending = false;
                    if (!"false".equals(result) && resumed && gameView != null) {
                        confirmExit();
                    }
                });
    }

    private void confirmExit() {
        if (isFinishing() || isDestroyed()) {
            return;
        }
        exitDialog = new AlertDialog.Builder(this)
                .setTitle(R.string.exit_title)
                .setNegativeButton(R.string.exit_cancel, null)
                .setPositiveButton(R.string.exit_confirm, (dialog, which) -> finish())
                .create();
        exitDialog.setOnDismissListener(dialog -> exitDialog = null);
        exitDialog.show();
    }

    private void emitAdState(String requestId, String state) {
        emitEvent("quiet-slope-ad", "{\"id\":" + JSONObject.quote(requestId)
                + ",\"state\":" + JSONObject.quote(state) + "}");
    }

    private void emitHostState(String state) {
        emitEvent("quiet-slope-host", "{\"state\":" + JSONObject.quote(state) + "}");
    }

    private void emitEvent(String name, String detail) {
        if (gameView != null && pageReady) {
            gameView.evaluateJavascript("window.dispatchEvent(new CustomEvent(" + JSONObject.quote(name)
                    + ", {detail:" + detail + "}))", null);
        }
    }

    private void destroyGameView() {
        if (gameView != null) {
            pageReady = false;
            gameRoot.removeView(gameView);
            gameView.removeJavascriptInterface(BRIDGE_NAME);
            gameView.destroy();
            gameView = null;
        }
    }

    @Override
    protected void onDestroy() {
        ads.destroy();
        if (exitDialog != null) {
            exitDialog.dismiss();
        }
        destroyGameView();
        super.onDestroy();
    }

    public final class GameBridge {
        private final InterstitialAds ads;

        GameBridge(InterstitialAds ads) {
            this.ads = ads;
        }

        @JavascriptInterface
        public boolean isInterstitialReady() {
            return ads.isReady();
        }

        @JavascriptInterface
        public void showInterstitial(String requestId) {
            runOnUiThread(() -> ads.show(requestId));
        }
    }
}
