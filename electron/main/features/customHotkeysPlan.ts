// User-defined global hotkeys (pure logic, tested in customHotkeysPlan.test.ts).
//
// The shell stays generic: each hotkey carries an opaque `action` string that
// the main process sends verbatim on `hotkey-triggered`. The renderer decides
// what it means (e.g. `soundboard:<soundId>` plays a soundboard clip).

export interface CustomHotkey {
  id: string
  action: string
  /** Human-readable name, shown in KDE System Settings → Shortcuts. */
  label: string
  enabled: boolean
  accelerator: string
}

export const MAX_CUSTOM_HOTKEYS = 100
const MAX_LABEL_LENGTH = 64
const MAX_ACCELERATOR_LENGTH = 64

const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
// Ids after the prefix may be URL-safe or standard base64 (padding included).
const ACTION_PATTERN = /^[a-z]+:[A-Za-z0-9_=+/-]{1,128}$/

function normalizeOne(raw: unknown): CustomHotkey | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== "string" || !ID_PATTERN.test(r.id)) return null
  if (typeof r.action !== "string" || !ACTION_PATTERN.test(r.action)) return null
  const accelerator = typeof r.accelerator === "string" ? r.accelerator.trim() : ""
  if (accelerator.length > MAX_ACCELERATOR_LENGTH) return null
  const label = typeof r.label === "string" ? Array.from(r.label.trim()).slice(0, MAX_LABEL_LENGTH).join("") : ""
  return {
    id: r.id,
    action: r.action,
    label,
    enabled: r.enabled !== false,
    accelerator,
  }
}

/** Drops malformed entries and duplicate ids; caps the list length. */
export function normalizeCustomHotkeys(raw: unknown): CustomHotkey[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: CustomHotkey[] = []
  for (const item of raw) {
    const hotkey = normalizeOne(item)
    if (!hotkey || seen.has(hotkey.id)) continue
    seen.add(hotkey.id)
    out.push(hotkey)
    if (out.length >= MAX_CUSTOM_HOTKEYS) break
  }
  return out
}

/** KDE kglobalaccel action id for a custom hotkey (builtins use their own names). */
export function kdeActionIdForCustom(id: string): string {
  return `custom-${id}`
}

/** Inverse of kdeActionIdForCustom; null for builtin or foreign action ids. */
export function customIdFromKdeAction(actionId: string): string | null {
  return actionId.startsWith("custom-") ? actionId.slice("custom-".length) : null
}
