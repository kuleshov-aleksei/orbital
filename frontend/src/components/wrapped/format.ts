// Text helpers of Orbital Wrapped. The app speaks English, so numbers and
// dates do too, whatever the browser's locale.

export function formatNumber(value: number): string {
  return Math.round(value).toLocaleString("en-US")
}

/** "12 calls", "1 call" */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${formatNumber(count)} ${Math.round(count) === 1 ? one : many}`
}

/** "14 h 36 min", "42 min", "2 h", "under a minute" */
export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  if (minutes < 1) return "under a minute"
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${formatNumber(h)} h` : `${formatNumber(h)} h ${m} min`
}

/** A headline number with its unit: hours from two hours on, minutes below. */
export function headlineTime(seconds: number): { value: number; unit: string } {
  if (seconds >= 2 * 3600) return { value: Math.round(seconds / 3600), unit: "hours" }
  const minutes = Math.round(seconds / 60)
  return { value: minutes, unit: minutes === 1 ? "minute" : "minutes" }
}

/** "21 days and 10 hours"; null under a day, where the headline says it all. */
export function inDays(seconds: number): string | null {
  const hours = Math.round(seconds / 3600)
  if (hours < 24) return null
  const days = plural(Math.floor(hours / 24), "day")
  return hours % 24 === 0 ? days : `${days} and ${plural(hours % 24, "hour")}`
}

/** An ISO day (2026-08-10) as "10 August". */
export function formatDay(date: string, withWeekday = false): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    weekday: withWeekday ? "long" : undefined,
    timeZone: "UTC",
  })
}

/** "21:00" */
export function formatHour(hour: number): string {
  return `${String(hour % 24).padStart(2, "0")}:00`
}
