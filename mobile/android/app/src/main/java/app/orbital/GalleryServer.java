package app.orbital;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Size;
import android.webkit.WebResourceResponse;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Serves the device gallery to the composer's gallery dock (ComposerGalleryDock.vue):
 * &lt;app origin&gt;/_gallery/&lt;MediaStore id&gt;/thumb (a small JPEG) and /file (the media
 * itself, HEIC/HEIF re-encoded as JPEG because the backend doesn't accept it).
 * Going through the WebView client keeps large binaries off the Capacitor bridge.
 * Answers 404 while the app has no media permission. Installed by
 * MediaCacheWebViewClient; the item list comes from MediaPickerPlugin.recent.
 */
final class GalleryServer {

    static final String PREFIX = "/_gallery/";
    private static final Pattern PATH = Pattern.compile("^/_gallery/(\\d{1,19})/(thumb|file)$");
    private static final int THUMB_PX = 320;

    private GalleryServer() {}

    /** A parsed /_gallery/ path. */
    static final class Request {

        final long id;
        final boolean thumb;

        Request(long id, boolean thumb) {
            this.id = id;
            this.thumb = thumb;
        }
    }

    /** Parses /_gallery/&lt;id&gt;/(thumb|file); null for anything else. */
    @Nullable
    static Request parse(@Nullable String path) {
        if (path == null) return null;
        Matcher m = PATH.matcher(path);
        if (!m.matches()) return null;
        try {
            return new Request(Long.parseLong(m.group(1)), "thumb".equals(m.group(2)));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** True for HEIC/HEIF, which is served as JPEG. */
    static boolean needsJpeg(@Nullable String mime) {
        return "image/heic".equals(mime) || "image/heif".equals(mime);
    }

    /** True when the app may read any gallery media (full or partial access). */
    static boolean hasMediaAccess(Context context) {
        if (Build.VERSION.SDK_INT >= 33) {
            return (
                granted(context, Manifest.permission.READ_MEDIA_IMAGES) ||
                granted(context, Manifest.permission.READ_MEDIA_VIDEO) ||
                (Build.VERSION.SDK_INT >= 34 && granted(context, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED))
            );
        }
        return granted(context, Manifest.permission.READ_EXTERNAL_STORAGE);
    }

    private static boolean granted(Context context, String permission) {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** Content URI of one image or video. */
    static Uri contentUri(long id, boolean video) {
        return ContentUris.withAppendedId(
            video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            id
        );
    }

    static WebResourceResponse serve(Context context, Request request) {
        if (!hasMediaAccess(context)) return notFound();
        ContentResolver resolver = context.getContentResolver();
        String mime;
        boolean video;
        long size;
        // Only ids visible to us in MediaStore (partial access hides the rest).
        try (
            Cursor c = resolver.query(
                MediaStore.Files.getContentUri("external"),
                new String[] {
                    MediaStore.Files.FileColumns.MEDIA_TYPE,
                    MediaStore.Files.FileColumns.MIME_TYPE,
                    MediaStore.Files.FileColumns.SIZE
                },
                MediaStore.Files.FileColumns._ID + "=?",
                new String[] { Long.toString(request.id) },
                null
            )
        ) {
            if (c == null || !c.moveToFirst()) return notFound();
            int type = c.getInt(0);
            if (type != MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE && type != MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO) {
                return notFound();
            }
            video = type == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO;
            mime = c.getString(1);
            size = c.getLong(2);
        } catch (RuntimeException e) {
            MediaCache.log("warn", "Gallery lookup failed", e);
            return notFound();
        }
        if (mime == null || !MediaPickerPlugin.isUploadableMime(mime, Build.VERSION.SDK_INT)) return notFound();
        Uri uri = contentUri(request.id, video);
        try {
            if (request.thumb) return thumbnail(resolver, uri, request.id, video);
            if (needsJpeg(mime)) return heicAsJpeg(resolver, uri);
            InputStream in = resolver.openInputStream(uri);
            if (in == null) return notFound();
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            if (size > 0) headers.put("Content-Length", Long.toString(size));
            return new WebResourceResponse(mime, null, 200, "OK", headers, in);
        } catch (IOException | RuntimeException e) {
            MediaCache.log("warn", "Gallery " + (request.thumb ? "thumbnail" : "file") + " " + request.id + " failed", e);
            return notFound();
        }
    }

    @SuppressWarnings("deprecation")
    private static WebResourceResponse thumbnail(ContentResolver resolver, Uri uri, long id, boolean video) throws IOException {
        Bitmap bitmap;
        if (Build.VERSION.SDK_INT >= 29) {
            bitmap = resolver.loadThumbnail(uri, new Size(THUMB_PX, THUMB_PX), null);
        } else if (video) {
            bitmap = MediaStore.Video.Thumbnails.getThumbnail(resolver, id, MediaStore.Video.Thumbnails.MINI_KIND, null);
        } else {
            bitmap = MediaStore.Images.Thumbnails.getThumbnail(resolver, id, MediaStore.Images.Thumbnails.MINI_KIND, null);
        }
        if (bitmap == null) return notFound();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.JPEG, 80, out);
        bitmap.recycle();
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "private, max-age=86400");
        return new WebResourceResponse("image/jpeg", null, 200, "OK", headers, new ByteArrayInputStream(out.toByteArray()));
    }

    private static WebResourceResponse heicAsJpeg(ContentResolver resolver, Uri uri) throws IOException {
        if (Build.VERSION.SDK_INT < 28) return notFound();
        // Software allocation: a hardware bitmap can't be compressed. ImageDecoder
        // applies the EXIF orientation itself.
        Bitmap bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri), (decoder, info, source) ->
            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE)
        );
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.JPEG, 90, out);
        bitmap.recycle();
        byte[] bytes = out.toByteArray();
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("Content-Length", Integer.toString(bytes.length));
        return new WebResourceResponse("image/jpeg", null, 200, "OK", headers, new ByteArrayInputStream(bytes));
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse(
            "text/plain",
            "utf-8",
            404,
            "Not Found",
            new HashMap<>(),
            new ByteArrayInputStream("not found".getBytes(java.nio.charset.StandardCharsets.UTF_8))
        );
    }
}
