package app.orbital;

import android.content.Context;
import android.content.res.Resources;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.util.Log;
import androidx.core.content.ContextCompat;

/**
 * The color app logo as a notification large icon (the small icon must stay a
 * monochrome glyph). Rendered from the launcher icon through a Canvas, because
 * on API 26+ the mipmap is an adaptive-icon XML that BitmapFactory can't decode.
 */
final class NotificationLogo {

    private static Bitmap cached;

    private NotificationLogo() {}

    /** The logo bitmap, or null if it couldn't be drawn (setLargeIcon(null) means no large icon). */
    static synchronized Bitmap get(Context ctx) {
        if (cached != null) return cached;
        try {
            Context app = ctx.getApplicationContext();
            Drawable d = ContextCompat.getDrawable(app, R.mipmap.ic_launcher_round);
            if (d == null) return null;
            Resources res = app.getResources();
            int w = res.getDimensionPixelSize(android.R.dimen.notification_large_icon_width);
            int h = res.getDimensionPixelSize(android.R.dimen.notification_large_icon_height);
            Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bmp);
            d.setBounds(0, 0, w, h);
            d.draw(canvas);
            cached = bmp;
        } catch (RuntimeException e) {
            Log.w("OrbitalNotify", "Failed to draw notification logo", e);
        }
        return cached;
    }
}
