package app.orbital;

import android.graphics.Color;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before super.onCreate builds the bridge.
        registerPlugin(CallKeepAlivePlugin.class);
        registerPlugin(KeyboardContentPlugin.class);
        registerPlugin(MediaCachePlugin.class);
        registerPlugin(MediaPickerPlugin.class);
        registerPlugin(OtaBundlePlugin.class);
        super.onCreate(savedInstanceState);
        // Edge-to-edge on every Android version. Android 15+ enforces it, but on 14 and
        // older the window otherwise stays between opaque (white) system bars while the
        // SystemBars plugin still reports the bar insets to the page, so #app pads them a
        // second time (white bars plus dark bands, seen on Samsung phones). Capacitor's
        // SystemBars docs ask for this call; Capacitor 9 is said to make it automatic.
        // dark(TRANSPARENT): transparent bars, light icons, no 3-button nav scrim.
        EdgeToEdge.enable(
            this,
            SystemBarStyle.dark(Color.TRANSPARENT),
            SystemBarStyle.dark(Color.TRANSPARENT)
        );
        // Serves /_media/ (chat media cache) in front of Capacitor's own handling.
        getBridge().setWebViewClient(new MediaCacheWebViewClient(getBridge()));
        logPushTap(getIntent(), "launch");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        logPushTap(intent, "new intent");
    }

    /** Notification taps in logcat (adb logcat -s OrbitalPush), to tell a lost tap from a JS failure. */
    private static void logPushTap(Intent intent, String how) {
        if (intent == null || !ConversationMessagingService.ACTION_OPEN_TEXT_CHANNEL.equals(intent.getAction())) return;
        Log.i("OrbitalPush", "Notification tap (" + how + "): room " + intent.getStringExtra("room_id"));
    }
}
