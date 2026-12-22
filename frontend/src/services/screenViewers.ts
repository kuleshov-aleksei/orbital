// Who is watching a screen share. LiveKit doesn't tell a publisher who
// subscribed, so viewers say it themselves: on "watch" / "stop watching" a
// viewer sends the sharer (and only the sharer) a reliable data message
// (useLiveKitScreenShare.ts sendScreenViewerEvent). The sharer keeps the set.
//
// Viewers drop their subscription when the share is unpublished or the sharer
// disconnects, so a new publication always starts with nobody watching:
// join/leave plus participant disconnects keep the set right.
//
// The music bot keeps the same set (official-bots/music/src/visual/viewers.rs)
// to render its visualizer only while someone watches: keep the rules in step.
// Protocol: docs/specs/AUDIO_BOTS.md §6a.

export const SCREEN_VIEWER_EVENT_TYPE = "screen_viewer"

export interface ScreenViewerEvent {
  type: typeof SCREEN_VIEWER_EVENT_TYPE
  action: "join" | "leave"
  sharerId: string
  trackSid?: string
}

/** A screen_viewer message from a data packet, or null for anything else. */
export function parseScreenViewerEvent(payload: Uint8Array): ScreenViewerEvent | null {
  let msg: unknown
  try {
    msg = JSON.parse(new TextDecoder().decode(payload))
  } catch {
    return null
  }
  if (!msg || typeof msg !== "object") return null
  const m = msg as Record<string, unknown>
  if (m.type !== SCREEN_VIEWER_EVENT_TYPE) return null
  if (m.action !== "join" && m.action !== "leave") return null
  if (typeof m.sharerId !== "string") return null
  if (m.trackSid !== undefined && typeof m.trackSid !== "string") return null
  return {
    type: SCREEN_VIEWER_EVENT_TYPE,
    action: m.action,
    sharerId: m.sharerId,
    ...(m.trackSid !== undefined ? { trackSid: m.trackSid } : {}),
  }
}

/**
 * Applies a viewer event to the sharer's set. `sender` is the identity LiveKit
 * reports for the packet, never one from the payload. Returns true when the
 * set changed. Events for another sharer, or for a share other than
 * `trackSid` (an older one), are ignored; one without a trackSid counts.
 */
export function applyScreenViewerEvent(
  viewers: Set<string>,
  msg: ScreenViewerEvent,
  sender: string | undefined,
  selfId: string | undefined,
  trackSid: string | undefined,
): boolean {
  if (!sender || !selfId || sender === selfId) return false
  if (msg.sharerId !== selfId) return false
  if (!trackSid) return false // not sharing
  if (msg.trackSid !== undefined && msg.trackSid !== trackSid) return false
  if (msg.action === "join") {
    if (viewers.has(sender)) return false
    viewers.add(sender)
    return true
  }
  return viewers.delete(sender)
}
