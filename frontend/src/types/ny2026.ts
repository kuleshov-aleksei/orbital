// Christmas 2026 seasonal update (backend service/ny2026). Shapes come from the
// backend as-is, so fields are snake_case.

export interface NY2026Toy {
  id: string
}

export interface NY2026Cell {
  /** ISO date, e.g. 2026-12-17 */
  date: string
  /** Day of the month shown on the cell */
  day: number
  openable: boolean
  opened: boolean
  toy_id?: string
}

export interface NY2026State {
  calendar_active: boolean
  today: string
  toys: NY2026Toy[]
  cells: NY2026Cell[]
  unlocked: string[]
  max_per_tree: number
}

export interface NY2026Ornament {
  id: string
  placed_by: string
  toy_id: string
  /** 0..1 across the tree image */
  x: number
  /** 0..1 down the tree image */
  y: number
  /** degrees, -180..180 */
  rotation: number
  /** size multiplier, 0.5..1.5 */
  scale: number
  updated_at: string
}

export interface NY2026Tree {
  owner_id: string
  ornaments: NY2026Ornament[]
}

/** A toy being placed in the editor (no id until saved). */
export interface NY2026OrnamentDraft {
  key: string
  toyId: string
  x: number
  y: number
  rotation: number
  scale: number
}
