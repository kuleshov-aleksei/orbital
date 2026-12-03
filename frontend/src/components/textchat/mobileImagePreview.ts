import type { ImageEdit } from "@/utils/editImage"

/** One photo in MobileImagePreview (a gallery photo or a composer upload). */
export interface MobilePreviewItem {
  key: string
  /** What to show: the photo as it will be sent (edited when it has an edit). */
  src: string
  name: string
  edit: ImageEdit | null
  /** Still images only: GIFs would lose their animation. */
  editable: boolean
  /** Gallery: 0 = not picked, otherwise the pick order; undefined hides the circle. */
  selectionOrder?: number
}
