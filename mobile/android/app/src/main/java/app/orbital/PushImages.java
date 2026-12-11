package app.orbital;

import android.content.Context;
import android.content.Intent;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.Log;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Images shown in conversation notifications (ConversationMessagingService).
 *
 * The push carries "image", a presigned URL of the thumbnail of the message's
 * first image (backend pushImage, textchat_push.go), valid for a few minutes.
 * It is downloaded right away into cache/push_images and handed to the
 * notification as a FileProvider content URI (the provider already exposes
 * the cache dir, res/xml/file_paths.xml), which the system UI reads.
 *
 * The notification reads the file again whenever it is redrawn or rebuilt
 * (extractMessagingStyleFromNotification), so files stay for a week and are
 * pruned on the next image push.
 *
 * Runs on the FCM worker thread: the download is synchronous with short
 * timeouts, and any failure just means the line shows its text.
 */
final class PushImages {

    private static final String TAG = "OrbitalPush";
    private static final int TIMEOUT_MS = 6000;
    private static final int MAX_BYTES = 8 * 1024 * 1024;
    private static final String CACHE_DIR = "push_images";
    private static final long KEEP_MS = 7L * 24 * 60 * 60 * 1000;
    private static final String SYSTEM_UI = "com.android.systemui";

    /** A downloaded image: content URI plus its MIME type. */
    static final class Image {

        final Uri uri;
        final String mime;

        Image(Uri uri, String mime) {
            this.uri = uri;
            this.mime = mime;
        }
    }

    private PushImages() {}

    /** Downloads the message's image, or returns null (no image, or it failed to load). */
    static Image fetch(Context ctx, String url, String messageId) {
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) return null;
        File dir = new File(ctx.getCacheDir(), CACHE_DIR);
        prune(dir);
        File file = new File(dir, SenderAvatars.sha256(messageId.isEmpty() ? url : messageId) + ".img");
        String mime = file.isFile() ? decodableMime(file) : download(url, file);
        if (mime == null) return null;
        try {
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", file);
            // NotificationManager grants it as well on current Androids; older
            // system UIs only read it with an explicit grant.
            ctx.grantUriPermission(SYSTEM_UI, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            return new Image(uri, mime);
        } catch (IllegalArgumentException e) {
            Log.w(TAG, "No content URI for push image", e);
            return null;
        }
    }

    /** Saves the image to file and returns its MIME type, or null. */
    private static String download(String url, File file) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(TIMEOUT_MS);
            // Presigned S3 URL: no credentials, and an expired one answers 403.
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
            byte[] data = SenderAvatars.readLimited(conn.getInputStream(), MAX_BYTES);
            if (data == null) return null;
            String mime = mimeOf(data);
            if (mime == null) return null;
            if (!save(file, data)) return null;
            return mime;
        } catch (IOException | RuntimeException e) {
            Log.w(TAG, "Failed to load push image", e);
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** The MIME type of a cached file (FCM may deliver a message twice). */
    private static String decodableMime(File file) {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(file.getPath(), o);
        return o.outWidth > 0 && o.outHeight > 0 && o.outMimeType != null ? o.outMimeType : null;
    }

    /** The image's MIME type when Android can decode it, else null. */
    private static String mimeOf(byte[] data) {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, o);
        return o.outWidth > 0 && o.outHeight > 0 && o.outMimeType != null ? o.outMimeType : null;
    }

    private static boolean save(File file, byte[] data) {
        File dir = file.getParentFile();
        if (dir == null || (!dir.isDirectory() && !dir.mkdirs())) return false;
        File tmp = new File(dir, file.getName() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(data);
        } catch (IOException e) {
            Log.w(TAG, "Failed to cache push image", e);
            tmp.delete();
            return false;
        }
        if (tmp.renameTo(file)) return true;
        tmp.delete();
        return false;
    }

    /** Deletes images older than KEEP_MS. */
    private static void prune(File dir) {
        File[] files = dir.listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - KEEP_MS;
        for (File f : files) {
            if (f.lastModified() < cutoff) f.delete();
        }
    }
}
