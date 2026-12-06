// Christmas 2026 seasonal update: REST calls (backend handlers/ny2026handler.go).
import { apiRequest } from "@/services/api"
import type { NY2026OrnamentDraft, NY2026State, NY2026Tree } from "@/types/ny2026"

/** The user's IANA zone: calendar days are counted in it on the server. */
function tzQuery(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return tz ? `?tz=${encodeURIComponent(tz)}` : ""
  } catch {
    return ""
  }
}

/** Message of a JSON error body ({"error": "..."}), or the raw text. */
export function ny2026ErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : ""
  try {
    const parsed = JSON.parse(raw) as { error?: string }
    if (parsed?.error) return parsed.error
  } catch {
    // not JSON
  }
  return raw || fallback
}

export const ny2026Api = {
  getState(): Promise<NY2026State> {
    return apiRequest<NY2026State>(`/ny2026/me${tzQuery()}`)
  },

  openDay(date: string): Promise<{ date: string; toy_id: string }> {
    return apiRequest(`/ny2026/calendar/${encodeURIComponent(date)}/open${tzQuery()}`, {
      method: "POST",
    })
  },

  getTree(ownerId: string): Promise<NY2026Tree> {
    return apiRequest<NY2026Tree>(`/ny2026/trees/${encodeURIComponent(ownerId)}`)
  },

  saveOrnaments(ownerId: string, drafts: NY2026OrnamentDraft[]): Promise<NY2026Tree> {
    return apiRequest<NY2026Tree>(`/ny2026/trees/${encodeURIComponent(ownerId)}/ornaments`, {
      method: "PUT",
      body: JSON.stringify({
        ornaments: drafts.map((d) => ({
          toy_id: d.toyId,
          x: d.x,
          y: d.y,
          rotation: d.rotation,
          scale: d.scale,
        })),
      }),
    })
  },
}
