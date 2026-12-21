// Who is watching the bot's screen share. LiveKit doesn't tell a publisher
// who subscribed, but Orbital clients do: on "watch" / "stop watching" a
// viewer sends the sharer a reliable data message
//   {type: "screen_viewer", action: "join" | "leave", sharerId, trackSid}
// (frontend/src/services/screenViewers.ts follows the same rules; protocol in
// docs/specs/AUDIO_BOTS.md §6a). Viewers drop their subscription when the
// share is unpublished or the sharer disconnects, so a new publication always
// starts with nobody watching: join/leave plus disconnects keep the set right.

export const SCREEN_VIEWER_EVENT_TYPE = "screen_viewer"

const decoder = new TextDecoder()

export class ViewerTracker {
  private readonly viewers = new Set<string>()
  private readonly self: string
  private readonly trackSid: string
  private readonly onChange: (count: number) => void

  constructor(self: string, trackSid: string, onChange: (count: number) => void) {
    this.self = self
    this.trackSid = trackSid
    this.onChange = onChange
  }

  get count() {
    return this.viewers.size
  }

  /** A data packet from `sender` (the identity LiveKit reports, never one from the payload). */
  onData(payload: Uint8Array, sender?: string) {
    if (!sender) return
    let msg: { type?: unknown; action?: unknown; sharerId?: unknown; trackSid?: unknown }
    try {
      msg = JSON.parse(decoder.decode(payload)) as typeof msg
    } catch {
      return
    }
    if (!msg || typeof msg !== "object" || msg.type !== SCREEN_VIEWER_EVENT_TYPE) return
    if (msg.sharerId !== this.self) return
    // An older share's message, or one for another track of ours.
    if (msg.trackSid !== undefined && msg.trackSid !== this.trackSid) return
    if (msg.action === "join") this.set(sender, true)
    else if (msg.action === "leave") this.set(sender, false)
  }

  /** A participant left the room (no "leave" comes when a tab dies). */
  remove(identity: string) {
    this.set(identity, false)
  }

  private set(identity: string, watching: boolean) {
    const had = this.viewers.has(identity)
    if (had === watching) return
    if (watching) this.viewers.add(identity)
    else this.viewers.delete(identity)
    this.onChange(this.viewers.size)
  }
}

/** The part of an rtc-node Room the tracker listens to. */
export interface ViewerEvents {
  on(event: "dataReceived", fn: (payload: Uint8Array, participant?: { identity: string }) => void): unknown
  on(event: "participantDisconnected", fn: (participant: { identity: string }) => void): unknown
}

/** Tracks the viewers of `trackSid` through the room's events. */
export function trackViewers(room: ViewerEvents, self: string, trackSid: string, onChange: (count: number) => void) {
  const tracker = new ViewerTracker(self, trackSid, onChange)
  room.on("dataReceived", (payload, participant) => tracker.onData(payload, participant?.identity))
  room.on("participantDisconnected", (participant) => tracker.remove(participant.identity))
  return tracker
}
