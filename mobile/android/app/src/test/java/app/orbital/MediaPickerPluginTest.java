package app.orbital;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import org.junit.Test;

public class MediaPickerPluginTest {

    @Test
    public void parseAcceptsOnlyNumericIdsAndKnownVariants() {
        GalleryServer.Request thumb = GalleryServer.parse("/_gallery/1000012345/thumb");
        assertNotNull(thumb);
        assertEquals(1000012345L, thumb.id);
        assertTrue(thumb.thumb);

        GalleryServer.Request file = GalleryServer.parse("/_gallery/7/file");
        assertNotNull(file);
        assertFalse(file.thumb);

        assertNull(GalleryServer.parse("/_gallery/7/original"));
        assertNull(GalleryServer.parse("/_gallery/abc/thumb"));
        assertNull(GalleryServer.parse("/_gallery/../7/file"));
        assertNull(GalleryServer.parse("/_gallery/7/file/extra"));
        assertNull(GalleryServer.parse("/_gallery/99999999999999999999/file"));
        assertNull(GalleryServer.parse(null));
    }

    @Test
    public void uploadableMimesMatchTheChatAllowList() {
        assertTrue(MediaPickerPlugin.isUploadableMime("image/jpeg", 24));
        assertTrue(MediaPickerPlugin.isUploadableMime("image/webp", 24));
        assertTrue(MediaPickerPlugin.isUploadableMime("video/mp4", 24));
        assertFalse(MediaPickerPlugin.isUploadableMime("video/webm", 34));
        assertFalse(MediaPickerPlugin.isUploadableMime("video/3gpp", 34));
        assertFalse(MediaPickerPlugin.isUploadableMime(null, 34));
        // HEIC only where ImageDecoder can re-encode it as JPEG.
        assertFalse(MediaPickerPlugin.isUploadableMime("image/heic", 27));
        assertTrue(MediaPickerPlugin.isUploadableMime("image/heic", 28));
        assertTrue(MediaPickerPlugin.isUploadableMime("image/heif", 34));
    }

    @Test
    public void uploadNameRenamesHeicToJpg() {
        assertEquals("IMG_1.jpg", MediaPickerPlugin.uploadName("IMG_1.HEIC", "image/heic"));
        assertEquals("IMG_2.jpg", MediaPickerPlugin.uploadName("IMG_2", "image/heif"));
        assertEquals("clip.mp4", MediaPickerPlugin.uploadName("clip.mp4", "video/mp4"));
        assertEquals("media", MediaPickerPlugin.uploadName(" ", "image/png"));
    }

    @Test
    public void isDirectChildRejectsTraversal() {
        File dir = new File(System.getProperty("java.io.tmpdir"), "camera");
        assertTrue(MediaPickerPlugin.isDirectChild(new File(dir, "shot-1.jpg"), dir));
        assertFalse(MediaPickerPlugin.isDirectChild(new File(dir, "../shot-1.jpg"), dir));
        assertFalse(MediaPickerPlugin.isDirectChild(new File(dir, "sub/shot-1.jpg"), dir));
    }
}
