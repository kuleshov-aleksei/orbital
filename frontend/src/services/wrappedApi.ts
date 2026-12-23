// Orbital Wrapped: REST calls (backend handlers/wrappedhandler.go).
import { apiRequest } from "@/services/api"
import type { WrappedView } from "@/types/wrapped"

/** The user's IANA zone: the server counts days and hours in it. */
function tzQuery(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return tz ? `?tz=${encodeURIComponent(tz)}` : ""
  } catch {
    return ""
  }
}

export const wrappedApi = {
  getMine(): Promise<WrappedView> {
    return apiRequest<WrappedView>(`/wrapped/me${tzQuery()}`)
  },

  markSeen(): Promise<void> {
    return apiRequest<void>("/wrapped/seen", { method: "POST" })
  },
}
