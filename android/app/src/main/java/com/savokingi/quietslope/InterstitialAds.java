package com.savokingi.quietslope;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import com.yandex.mobile.ads.common.AdError;
import com.yandex.mobile.ads.common.AdRequest;
import com.yandex.mobile.ads.common.AdRequestError;
import com.yandex.mobile.ads.common.ImpressionData;
import com.yandex.mobile.ads.common.YandexAds;
import com.yandex.mobile.ads.interstitial.InterstitialAd;
import com.yandex.mobile.ads.interstitial.InterstitialAdEventListener;
import com.yandex.mobile.ads.interstitial.InterstitialAdLoadListener;
import com.yandex.mobile.ads.interstitial.InterstitialAdLoader;

final class InterstitialAds {
    private static final String TAG = "QuietSlopeAds";
    private static final long RETRY_DELAY_MS = 30_000;

    interface Events {
        void emit(String requestId, String state);
    }

    private final Activity activity;
    private final Events events;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable retry = this::preload;

    private InterstitialAdLoader loader;
    private InterstitialAdLoadListener loadListener;
    private InterstitialAd loadedAd;
    private InterstitialAd showingAd;
    private String showingRequestId;
    private String lastRequestId;
    private long nextLoadAt;
    private int consecutiveFailures;
    private boolean opened;
    private boolean foreground;
    private boolean destroyed;

    // JavascriptInterface reads this from the WebView bridge thread.
    private volatile boolean ready;

    InterstitialAds(Activity activity, Events events) {
        this.activity = activity;
        this.events = events;
    }

    void initialize() {
        if (BuildConfig.YANDEX_INTERSTITIAL_AD_UNIT_ID.isEmpty()) {
            return;
        }
        try {
            YandexAds.setUserConsent(false);
            YandexAds.setLocationTracking(false);
            YandexAds.initialize(activity.getApplicationContext(), () -> activity.runOnUiThread(() -> {
                if (destroyed || loader != null) {
                    return;
                }
                try {
                    loader = new InterstitialAdLoader(activity.getApplicationContext());
                    preload();
                } catch (RuntimeException error) {
                    Log.w(TAG, "Unable to create the interstitial loader", error);
                }
            }));
        } catch (RuntimeException error) {
            Log.w(TAG, "Unable to initialize the advertising SDK", error);
        }
    }

    void setForeground(boolean foreground) {
        this.foreground = foreground;
        ready = foreground && loadedAd != null;
        if (foreground) {
            preload();
        }
    }

    boolean isReady() {
        if (!ready) {
            handler.post(retry);
        }
        return ready;
    }

    boolean isShowing() {
        return showingAd != null;
    }

    private void preload() {
        if (destroyed || !foreground || loader == null || loadListener != null || loadedAd != null || showingAd != null) {
            return;
        }
        long waitMs = nextLoadAt - SystemClock.elapsedRealtime();
        if (waitMs > 0) {
            handler.removeCallbacks(retry);
            handler.postDelayed(retry, waitMs);
            return;
        }

        InterstitialAdLoadListener listener = new InterstitialAdLoadListener() {
            @Override
            public void onAdLoaded(InterstitialAd ad) {
                activity.runOnUiThread(() -> {
                    if (finishLoad(this)) {
                        consecutiveFailures = 0;
                        nextLoadAt = 0;
                        loadedAd = ad;
                        ready = foreground;
                    }
                });
            }

            @Override
            public void onAdFailedToLoad(AdRequestError error) {
                activity.runOnUiThread(() -> {
                    if (finishLoad(this)) {
                        Log.d(TAG, "Interstitial load failed with code " + error.getCode());
                        scheduleLoadRetry();
                    }
                });
            }
        };
        loadListener = listener;
        try {
            AdRequest request = new AdRequest.Builder(BuildConfig.YANDEX_INTERSTITIAL_AD_UNIT_ID).build();
            loader.loadAd(request, listener);
        } catch (RuntimeException error) {
            if (finishLoad(listener)) {
                Log.w(TAG, "Unable to request an interstitial", error);
                scheduleLoadRetry();
            }
        }
    }

    private boolean finishLoad(InterstitialAdLoadListener listener) {
        if (destroyed || loadListener != listener) {
            return false;
        }
        loadListener = null;
        return true;
    }

    private void scheduleLoadRetry() {
        nextLoadAt = SystemClock.elapsedRealtime() + RETRY_DELAY_MS;
        if (++consecutiveFailures == 1 && foreground) {
            handler.postDelayed(retry, RETRY_DELAY_MS);
        }
    }

    void show(String requestId) {
        if (destroyed || requestId == null || requestId.isEmpty()
                || requestId.equals(lastRequestId) || requestId.equals(showingRequestId)) {
            return;
        }
        lastRequestId = requestId;
        if (!foreground || activity.isFinishing() || !activity.hasWindowFocus()
                || loadedAd == null || showingAd != null) {
            events.emit(requestId, "unavailable");
            preload();
            return;
        }

        InterstitialAd ad = loadedAd;
        loadedAd = null;
        showingAd = ad;
        showingRequestId = requestId;
        ready = false;
        opened = false;
        InterstitialAdEventListener listener = new InterstitialAdEventListener() {
            @Override
            public void onAdShown() {
                activity.runOnUiThread(() -> {
                    if (!destroyed && showingAd == ad && !opened) {
                        opened = true;
                        events.emit(requestId, "opened");
                    }
                });
            }

            @Override
            public void onAdFailedToShow(AdError error) {
                activity.runOnUiThread(() -> finishShow(ad, requestId, "error"));
            }

            @Override
            public void onAdDismissed() {
                activity.runOnUiThread(() -> finishShow(ad, requestId, "closed"));
            }

            @Override
            public void onAdClicked() {
                // The SDK handles ad interaction.
            }

            @Override
            public void onAdImpression(ImpressionData impressionData) {
                // The SDK records impressions.
            }
        };

        try {
            ad.setAdEventListener(listener);
            ad.show(activity);
        } catch (RuntimeException error) {
            Log.w(TAG, "Unable to show interstitial", error);
            finishShow(ad, requestId, "error");
        }
    }

    private void finishShow(InterstitialAd ad, String requestId, String state) {
        if (destroyed || showingAd != ad) {
            return;
        }
        showingAd = null;
        showingRequestId = null;
        lastRequestId = requestId;
        ad.setAdEventListener(null);
        events.emit(requestId, state);
        preload();
    }

    void destroy() {
        destroyed = true;
        handler.removeCallbacks(retry);
        ready = false;
        if (loadListener != null) {
            loadListener = null;
            loader.cancelLoading();
        }
        if (showingAd != null) {
            showingAd.setAdEventListener(null);
        }
        showingAd = null;
        showingRequestId = null;
        loadedAd = null;
        loader = null;
    }
}
