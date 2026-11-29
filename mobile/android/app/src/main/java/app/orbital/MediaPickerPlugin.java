package app.orbital;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * The composer's gallery dock (ComposerGalleryDock.vue, services/platform.ts):
 * media permission, the newest photos/videos from MediaStore, and a camera shot
 * through the system camera app. Thumbnails and files are served by
 * GalleryServer under /_gallery/. Nothing here runs until the user opens the
 * dock, and the camera only after a tap on its tile. Shots stay in the cache
 * (cache/camera) and are deleted once read. Registered in MainActivity.
 */
@CapacitorPlugin(
    name = "MediaPicker",
    permissions = {
        @Permission(alias = "mediaLegacy", strings = { Manifest.permission.READ_EXTERNAL_STORAGE }),
        @Permission(alias = "media", strings = { Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO }),
        @Permission(alias = "mediaPartial", strings = { Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED }),
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA })
    }
)
public class MediaPickerPlugin extends Plugin {

    private static final int MAX_PAGE = 200;
    private static final long SHOT_TTL_MINUTES = 10;

    private final ExecutorService queries = Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService cleanup = Executors.newSingleThreadScheduledExecutor();

    @Override
    public void load() {
        cleanup.execute(this::deleteShots);
    }

    // ---- Pure helpers (unit tested) ----

    /** MIME types the chat accepts (HEIC/HEIF only where ImageDecoder can turn them into JPEG). */
    static boolean isUploadableMime(@Nullable String mime, int sdk) {
        if (mime == null) return false;
        switch (mime) {
            case "image/jpeg":
            case "image/png":
            case "image/gif":
            case "image/webp":
            case "video/mp4":
                return true;
            case "image/heic":
            case "image/heif":
                return sdk >= 28;
            default:
                return false;
        }
    }

    /** The name a picked item is sent under (HEIC/HEIF become .jpg). */
    static String uploadName(@Nullable String name, String mime) {
        String base = name == null || name.trim().isEmpty() ? "media" : name.trim();
        if (!GalleryServer.needsJpeg(mime)) return base;
        int dot = base.lastIndexOf('.');
        return (dot > 0 ? base.substring(0, dot) : base) + ".jpg";
    }

    /** True when file is directly inside dir (no traversal out of it). */
    static boolean isDirectChild(File file, File dir) {
        try {
            File parent = file.getCanonicalFile().getParentFile();
            return parent != null && parent.equals(dir.getCanonicalFile());
        } catch (IOException e) {
            return false;
        }
    }

    // ---- Media permission ----

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** granted | limited (Android 14 "selected photos") | prompt | denied (don't ask again). */
    private String mediaState() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (granted(Manifest.permission.READ_MEDIA_IMAGES) || granted(Manifest.permission.READ_MEDIA_VIDEO)) return "granted";
            if (Build.VERSION.SDK_INT >= 34 && granted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)) return "limited";
            return getPermissionState("media") == PermissionState.DENIED ? "denied" : "prompt";
        }
        if (granted(Manifest.permission.READ_EXTERNAL_STORAGE)) return "granted";
        return getPermissionState("mediaLegacy") == PermissionState.DENIED ? "denied" : "prompt";
    }

    private void resolveMediaState(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("state", mediaState());
        call.resolve(ret);
    }

    @PluginMethod
    public void mediaPermission(PluginCall call) {
        resolveMediaState(call);
    }

    /**
     * Asks for gallery access. On Android 14 with partial access this re-opens the
     * system "select photos" sheet. After "don't ask again" Android shows nothing
     * and the state stays "denied" (the dock then offers the app settings).
     */
    @PluginMethod
    public void requestMediaPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 34) {
            requestPermissionForAliases(new String[] { "media", "mediaPartial" }, call, "mediaPermissionResult");
        } else if (Build.VERSION.SDK_INT >= 33) {
            requestPermissionForAlias("media", call, "mediaPermissionResult");
        } else {
            requestPermissionForAlias("mediaLegacy", call, "mediaPermissionResult");
        }
    }

    @PermissionCallback
    private void mediaPermissionResult(PluginCall call) {
        resolveMediaState(call);
    }

    // ---- Recent media ----

    @PluginMethod
    public void recent(PluginCall call) {
        final int offset = Math.max(0, call.getInt("offset", 0));
        final int limit = Math.min(MAX_PAGE, Math.max(1, call.getInt("limit", 60)));
        queries.execute(() -> {
            if (!GalleryServer.hasMediaAccess(getContext())) {
                call.reject("No access to photos and videos", "no_permission");
                return;
            }
            try {
                call.resolve(queryRecent(offset, limit));
            } catch (RuntimeException e) {
                MediaCache.log("warn", "Gallery query failed", e);
                call.reject("Could not read the gallery", "query_failed");
            }
        });
    }

    private JSObject queryRecent(int offset, int limit) {
        int sdk = Build.VERSION.SDK_INT;
        List<String> mimes = new ArrayList<>();
        for (String m : new String[] { "image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif", "video/mp4" }) {
            if (isUploadableMime(m, sdk)) mimes.add(m);
        }
        StringBuilder selection = new StringBuilder();
        selection.append("(").append(MediaStore.Files.FileColumns.MEDIA_TYPE).append("=? OR ");
        selection.append(MediaStore.Files.FileColumns.MEDIA_TYPE).append("=?) AND ");
        selection.append(MediaStore.Files.FileColumns.SIZE).append(">0 AND ");
        selection.append(MediaStore.Files.FileColumns.MIME_TYPE).append(" IN (");
        List<String> args = new ArrayList<>();
        args.add(Integer.toString(MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE));
        args.add(Integer.toString(MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO));
        for (int i = 0; i < mimes.size(); i++) {
            selection.append(i == 0 ? "?" : ",?");
            args.add(mimes.get(i));
        }
        selection.append(")");

        String[] projection = new String[] {
            MediaStore.Files.FileColumns._ID,
            MediaStore.Files.FileColumns.MEDIA_TYPE,
            MediaStore.Files.FileColumns.MIME_TYPE,
            MediaStore.Files.FileColumns.SIZE,
            MediaStore.Files.FileColumns.WIDTH,
            MediaStore.Files.FileColumns.HEIGHT,
            // "duration" exists in the files table on every version (MediaColumns.DURATION is API 29+).
            "duration",
            MediaStore.Files.FileColumns.DISPLAY_NAME
        };
        String order =
            MediaStore.Files.FileColumns.DATE_ADDED + " DESC, " + MediaStore.Files.FileColumns._ID + " DESC";

        ContentResolver resolver = getContext().getContentResolver();
        JSArray items = new JSArray();
        boolean hasMore = false;
        try (
            Cursor c = resolver.query(
                MediaStore.Files.getContentUri("external"),
                projection,
                selection.toString(),
                args.toArray(new String[0]),
                order
            )
        ) {
            if (c != null && c.moveToPosition(offset)) {
                int n = 0;
                do {
                    String mime = c.getString(2);
                    boolean video = c.getInt(1) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO;
                    JSObject item = new JSObject();
                    item.put("id", Long.toString(c.getLong(0)));
                    item.put("kind", video ? "video" : "image");
                    item.put("mime", GalleryServer.needsJpeg(mime) ? "image/jpeg" : mime);
                    // HEIC is re-encoded, so its real size is only known once read.
                    item.put("size", GalleryServer.needsJpeg(mime) ? 0 : c.getLong(3));
                    item.put("width", c.getInt(4));
                    item.put("height", c.getInt(5));
                    item.put("durationMs", video ? c.getLong(6) : 0);
                    item.put("name", uploadName(c.getString(7), mime));
                    items.put(item);
                    n++;
                } while (n < limit && c.moveToNext());
                hasMore = c.getCount() > offset + n;
            }
        }
        JSObject ret = new JSObject();
        ret.put("items", items);
        ret.put("hasMore", hasMore);
        return ret;
    }

    // ---- Camera (photo only, only on an explicit tap) ----

    @PluginMethod
    public void takePhoto(PluginCall call) {
        PermissionState camera = getPermissionState("camera");
        if (camera == PermissionState.GRANTED) {
            launchCamera(call);
        } else if (camera == PermissionState.DENIED) {
            call.reject("Camera access is off", "camera_denied");
        } else {
            requestPermissionForAlias("camera", call, "cameraPermissionResult");
        }
    }

    @PermissionCallback
    private void cameraPermissionResult(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) launchCamera(call);
        else call.reject("Camera access is off", "camera_denied");
    }

    private void launchCamera(PluginCall call) {
        Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        // Needs the IMAGE_CAPTURE <queries> entry in AndroidManifest.xml on Android 11+.
        if (intent.resolveActivity(getContext().getPackageManager()) == null) {
            call.reject("No camera app", "no_camera_app");
            return;
        }
        File shot;
        try {
            File dir = shotDirectory();
            if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) throw new IOException("mkdirs failed");
            shot = File.createTempFile("shot-", ".jpg", dir);
        } catch (IOException e) {
            call.reject("Could not prepare the photo", "capture_failed");
            return;
        }
        Uri output = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", shot);
        intent.putExtra(MediaStore.EXTRA_OUTPUT, output);
        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        call.getData().put("shotPath", shot.getAbsolutePath());
        startActivityForResult(call, intent, "cameraResult");
    }

    @ActivityCallback
    private void cameraResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String path = call.getData().getString("shotPath");
        File shot = path == null ? null : new File(path);
        if (shot == null || !isDirectChild(shot, shotDirectory())) {
            call.reject("Photo lost", "capture_failed");
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK || shot.length() == 0) {
            shot.delete();
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("uri", Uri.fromFile(shot).toString());
        ret.put("name", "photo-" + new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(new Date()) + ".jpg");
        ret.put("mime", "image/jpeg");
        ret.put("size", shot.length());
        call.resolve(ret);
        // release() normally deletes it once the WebView has read it.
        cleanup.schedule(shot::delete, SHOT_TTL_MINUTES, TimeUnit.MINUTES);
    }

    /** Deletes a camera shot after the WebView read it. Only files in cache/camera. */
    @PluginMethod
    public void release(PluginCall call) {
        String raw = call.getString("uri");
        if (raw == null) {
            call.reject("uri is required");
            return;
        }
        cleanup.execute(() -> {
            try {
                String path = Uri.parse(raw).getPath();
                if (path == null) return;
                File file = new File(path);
                if (isDirectChild(file, shotDirectory())) file.delete();
            } catch (RuntimeException ignored) {
                // The TTL and the startup sweep remove leftovers.
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Could not open settings");
        }
    }

    private File shotDirectory() {
        return new File(getContext().getCacheDir(), "camera");
    }

    private void deleteShots() {
        File[] files = shotDirectory().listFiles();
        if (files == null) return;
        for (File file : files) file.delete();
    }

    @Override
    protected void handleOnDestroy() {
        queries.shutdownNow();
        cleanup.shutdownNow();
    }
}
