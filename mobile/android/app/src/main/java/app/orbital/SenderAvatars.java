package app.orbital;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Shader;
import android.util.Log;
import android.util.LruCache;
import androidx.core.graphics.drawable.IconCompat;
import com.getcapacitor.CapConfig;
import com.getcapacitor.PluginConfig;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * Sender avatars for conversation notifications (ConversationMessagingService),
 * so a line shows the person's picture instead of Android's initials.
 *
 * The push carries "sender_avatar", usually a relative /api/avatars/<guid>
 * path. It is resolved against the backend URL baked into capacitor.config
 * (plugins.OrbitalShell.backendUrl), since the WebView may not be running.
 * Avatar URLs never change content (a new picture gets a new guid), so
 * pictures are cached on disk forever, keyed by URL, plus a small memory cache.
 *
 * Runs on the FCM worker thread: downloads are synchronous with short
 * timeouts, and any failure just means no icon (initials).
 */
final class SenderAvatars {

    private static final String TAG = "OrbitalPush";
    private static final int SIZE_PX = 128;
    private static final int TIMEOUT_MS = 4000;
    private static final int MAX_BYTES = 5 * 1024 * 1024;
    private static final String CACHE_DIR = "push_avatars";

    private static final LruCache<String, Bitmap> memory = new LruCache<>(32);
    private static String backendUrl;

    private SenderAvatars() {}

    /** The sender's round avatar icon, or null (no avatar, or it failed to load). */
    static IconCompat icon(Context ctx, String avatar) {
        Bitmap bmp = bitmap(ctx, avatar);
        return bmp == null ? null : IconCompat.createWithBitmap(bmp);
    }

    static Bitmap bitmap(Context ctx, String avatar) {
        if (avatar == null || avatar.isEmpty()) return null;
        String url = resolve(ctx.getApplicationContext(), avatar);
        if (url == null) return null;
        Bitmap cached = memory.get(url);
        if (cached != null) return cached;
        File file = new File(new File(ctx.getCacheDir(), CACHE_DIR), sha256(url) + ".png");
        Bitmap bmp = file.isFile() ? BitmapFactory.decodeFile(file.getPath()) : null;
        if (bmp == null) {
            bmp = download(url);
            if (bmp == null) return null;
            save(file, bmp);
        }
        memory.put(url, bmp);
        return bmp;
    }

    /** Absolute http(s) URL of the avatar, or null. */
    private static String resolve(Context app, String avatar) {
        if (avatar.startsWith("https://") || avatar.startsWith("http://")) return avatar;
        if (!avatar.startsWith("/")) return null;
        String base = backendUrl(app);
        if (base.isEmpty()) return null;
        return base.replaceAll("/+$", "") + avatar;
    }

    private static synchronized String backendUrl(Context app) {
        if (backendUrl == null) {
            String url = "";
            try {
                PluginConfig cfg = CapConfig.loadDefault(app).getPluginConfiguration("OrbitalShell");
                url = cfg.getString("backendUrl", "");
            } catch (RuntimeException e) {
                Log.w(TAG, "No backend URL in capacitor.config", e);
            }
            backendUrl = url == null ? "" : url;
        }
        return backendUrl;
    }

    private static Bitmap download(String url) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(TIMEOUT_MS);
            conn.setRequestProperty("X-Orbital-Client", "android/" + BuildConfig.VERSION_NAME.split("-")[0]);
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
            byte[] data = readLimited(conn.getInputStream(), MAX_BYTES);
            if (data == null) return null;
            return circle(decodeScaled(data));
        } catch (IOException | RuntimeException e) {
            Log.w(TAG, "Failed to load avatar", e);
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** Reads a whole stream, or null when it is larger than maxBytes. Also used by PushImages. */
    static byte[] readLimited(InputStream in, int maxBytes) throws IOException {
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = s.read(buf)) != -1) {
                out.write(buf, 0, n);
                if (out.size() > maxBytes) return null;
            }
            return out.toByteArray();
        }
    }

    /** Decodes at no less than SIZE_PX to keep memory small. */
    private static Bitmap decodeScaled(byte[] data) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;
        int sample = 1;
        while (Math.min(bounds.outWidth, bounds.outHeight) / (sample * 2) >= SIZE_PX) sample *= 2;
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = sample;
        return BitmapFactory.decodeByteArray(data, 0, data.length, opts);
    }

    /** Center-crops src to a SIZE_PX circle (older Androids don't round Person icons). */
    private static Bitmap circle(Bitmap src) {
        if (src == null) return null;
        Bitmap out = Bitmap.createBitmap(SIZE_PX, SIZE_PX, Bitmap.Config.ARGB_8888);
        float scale = (float) SIZE_PX / Math.min(src.getWidth(), src.getHeight());
        Matrix m = new Matrix();
        m.setScale(scale, scale);
        m.postTranslate((SIZE_PX - src.getWidth() * scale) / 2f, (SIZE_PX - src.getHeight() * scale) / 2f);
        BitmapShader shader = new BitmapShader(src, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        shader.setLocalMatrix(m);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        paint.setShader(shader);
        new Canvas(out).drawCircle(SIZE_PX / 2f, SIZE_PX / 2f, SIZE_PX / 2f, paint);
        return out;
    }

    private static void save(File file, Bitmap bmp) {
        File dir = file.getParentFile();
        if (dir == null || (!dir.isDirectory() && !dir.mkdirs())) return;
        File tmp = new File(dir, file.getName() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
        } catch (IOException e) {
            Log.w(TAG, "Failed to cache avatar", e);
            return;
        }
        if (!tmp.renameTo(file)) tmp.delete();
    }

    static String sha256(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte b : d) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            return Integer.toHexString(s.hashCode());
        }
    }
}
