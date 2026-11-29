import { Capacitor } from "@capacitor/core"
import { gallery, type CapturedPhoto, type GalleryItem } from "@/services/platform"

const EXTENSIONS: Record<string, string> = {
  "image/gif": "gif",
  "image/webp": "webp",
  "image/png": "png",
  "image/jpeg": "jpg",
  "video/mp4": "mp4",
}

/** A safe filename whose extension matches the type it is sent as (HEIC → .jpg). */
export function galleryFileName(rawName: string, mime: string): string {
  const base = Array.from(rawName.split(/[\\/]/).pop() ?? "")
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0
      return code >= 32 && code !== 127 && char !== '"'
    })
    .join("")
    .trim()
  const stem = base.replace(/\.[^.]*$/, "").trim()
  const name = !stem || /^\.+$/.test(stem) ? "media" : stem
  return `${name}.${EXTENSIONS[mime] ?? "bin"}`
}

async function readBlob(url: string, expectedSize: number): Promise<Blob> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Gallery read failed: ${response.status}`)
  const blob = await response.blob()
  if (expectedSize > 0 && blob.size !== expectedSize) throw new Error("Gallery file was truncated")
  return blob
}

/** Reads a gallery item (served by the shell under /_gallery/) into a File. */
export async function readGalleryItem(item: GalleryItem): Promise<File> {
  const blob = await readBlob(gallery.fileUrl(item.id), item.size)
  return new File([blob], galleryFileName(item.name, item.mime), {
    type: item.mime,
    lastModified: Date.now(),
  })
}

/** Reads a camera shot from the app cache into a File, then deletes the cache copy. */
export async function readCapturedPhoto(shot: CapturedPhoto): Promise<File> {
  try {
    const blob = await readBlob(Capacitor.convertFileSrc(shot.uri), shot.size)
    return new File([blob], galleryFileName(shot.name, shot.mime), {
      type: shot.mime,
      lastModified: Date.now(),
    })
  } finally {
    await gallery.release(shot.uri)
  }
}

/** "0:07", "12:30", "1:02:03". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, "0")
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`
}
