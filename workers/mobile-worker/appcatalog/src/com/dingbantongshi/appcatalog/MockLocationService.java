package com.dingbantongshi.appcatalog;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Criteria;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;

/**
 * Keeps a mock GPS/network location alive while the helper process runs.
 * The host grants the mock-location app-op before starting this service.
 */
public class MockLocationService extends Service {
    private static final String CHANNEL_ID = "dingbantongshi_mock_location";
    private static final int NOTIFICATION_ID = 4101;
    private static final String[] PROVIDERS = {
        LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER
    };

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            publish();
            handler.postDelayed(this, 1000);
        }
    };

    private LocationManager manager;
    private double latitude;
    private double longitude;
    private float accuracy = 5f;
    private boolean enabled;

    @Override
    public void onCreate() {
        super.onCreate();
        manager = (LocationManager) getSystemService(LOCATION_SERVICE);
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            latitude = intent.getFloatExtra("latitude", (float) latitude);
            longitude = intent.getFloatExtra("longitude", (float) longitude);
            accuracy = Math.max(1f, intent.getFloatExtra("accuracy", accuracy));
        }
        startForegroundNotification();
        enableProviders();
        enabled = true;
        handler.removeCallbacks(tick);
        handler.post(tick);
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(tick);
        if (enabled && manager != null) {
            for (String provider : PROVIDERS) {
                try {
                    manager.setTestProviderEnabled(provider, false);
                } catch (Throwable ignored) {
                }
                try {
                    manager.removeTestProvider(provider);
                } catch (Throwable ignored) {
                }
            }
        }
        stopForeground(true);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager notifications =
                (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        NotificationChannel channel =
                new NotificationChannel(
                        CHANNEL_ID,
                        "DingBanTongShi mock location",
                        NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Keeps the test location active");
        notifications.createNotificationChannel(channel);
    }

    private void startForegroundNotification() {
        Notification.Builder builder =
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? new Notification.Builder(this, CHANNEL_ID)
                        : new Notification.Builder(this);
        Notification notification =
                builder.setContentTitle("DingBanTongShi mock location")
                        .setContentText(latitude + ", " + longitude)
                        .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                        .setOngoing(true)
                        .build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                    NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void enableProviders() {
        for (String provider : PROVIDERS) {
            try {
                manager.addTestProvider(
                        provider,
                        false,
                        false,
                        false,
                        false,
                        true,
                        true,
                        true,
                        Criteria.POWER_LOW,
                        Criteria.ACCURACY_FINE);
            } catch (Throwable ignored) {
                // Already registered or unavailable on this device.
            }
            try {
                manager.setTestProviderEnabled(provider, true);
            } catch (Throwable ignored) {
            }
        }
    }

    private void publish() {
        if (manager == null) {
            return;
        }
        long now = System.currentTimeMillis();
        long elapsed = SystemClock.elapsedRealtimeNanos();
        for (String provider : PROVIDERS) {
            Location location = new Location(provider);
            location.setLatitude(latitude);
            location.setLongitude(longitude);
            location.setAccuracy(accuracy);
            location.setTime(now);
            location.setElapsedRealtimeNanos(elapsed);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                location.setVerticalAccuracyMeters(accuracy);
            }
            try {
                manager.setTestProviderLocation(provider, location);
            } catch (Throwable ignored) {
            }
        }
    }
}
