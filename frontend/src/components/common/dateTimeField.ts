// Fixed-format date/time helpers for DateTimeField.vue: always dd.MM.yyyy
// and 24-hour HH:mm in the viewer's local zone, whatever the browser locale.

const pad = (n: number) => String(n).padStart(2, "0")

/** Unix ms → "dd.MM.yyyy" (local zone). */
export function formatDate(ts: number): string {
  const d = new Date(ts)
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`
}

/** Unix ms → "HH:mm" (local zone, 24 h). */
export function formatTime(ts: number): string {
  const d = new Date(ts)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** "dd.MM.yyyy" (one-digit day/month allowed) → [year, monthIndex, day]. */
export function parseDate(text: string): [number, number, number] | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text.trim())
  if (!m) return null
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const d = new Date(year, month - 1, day)
  // Rejects 31.02 and friends instead of rolling over.
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null
  return [year, month - 1, day]
}

/** "HH:mm" (one-digit hour allowed, 24 h) → [hours, minutes]. */
export function parseTime(text: string): [number, number] | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim())
  if (!m) return null
  const [h, mi] = [Number(m[1]), Number(m[2])]
  return h > 23 || mi > 59 ? null : [h, mi]
}

/** Both fields → unix ms (local zone); null when either can't be read. */
export function parseDateTime(dateText: string, timeText: string): number | null {
  const date = parseDate(dateText)
  const time = parseTime(timeText)
  if (!date || !time) return null
  return new Date(date[0], date[1], date[2], time[0], time[1]).getTime()
}

/** The 6 weeks (Monday first) shown for a month: 42 local midnights. */
export function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1)
  const offset = (first.getDay() + 6) % 7 // Monday = 0
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - offset + i))
}

/** Local midnight of a timestamp's day. */
export function startOfDay(ts: number): number {
  const d = new Date(ts)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}
