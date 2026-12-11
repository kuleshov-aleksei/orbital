# Soundboard: play cooldown

The server owns the play cooldown (`backend/internal/websocket/soundboard.go`, per user, not per socket):

- 80% of the clip length after each play;
- from the 4th play in a row, an escalating wait (5 s, 8 s, 13 s, … capped at 1 min) that resets after 30 s of quiet.

After every accepted play, and on every refused one, it sends `soundboard_cooldown` (`retry_after_ms`, `reason: "clip" | "spam"`) to the player's sockets.

The client's own guard (`stores/soundboard.ts`) is only an optimistic stand-in until that message arrives; don't let it decide anything the server doesn't.

## Clip lengths

Clip lengths live in `soundboard_sounds.duration_ms`, measured on upload/replace from the stored Ogg or MP3 (`service/soundboardduration.go`, no ffprobe). Rows from before migration 69 are measured on their first play. A new stored format needs a measurer there, or its clips fall back to a fixed 2 s.
