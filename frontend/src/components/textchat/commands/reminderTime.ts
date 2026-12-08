// Helpers for the reminder edit modal (times are unix ms, local zone).

/** Bounds the server enforces (chatcmd.ValidateDue). */
export const MIN_REMINDER_DELAY_MS = 60_000

/** Why a reminder can't fire at ts, or "" when it can. */
export function reminderTimeError(ts: number | null, now: number): string {
  if (ts === null) return "Enter the date as dd.MM.yyyy and the time as HH:mm"
  if (ts - now < MIN_REMINDER_DELAY_MS) return "That time is in the past"
  const limit = new Date(now)
  limit.setFullYear(limit.getFullYear() + 1)
  if (ts > limit.getTime()) return "Reminders can be at most one year ahead"
  return ""
}

/** Tomorrow at 9:00 local time (the /remindme default hour). */
export function tomorrowMorning(now: number): number {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9, 0).getTime()
}
