// Orbital Wrapped (backend service/wrapped). Shapes come from the backend
// as-is, so fields are snake_case. Dates are ISO days in the viewer's zone.

export interface WrappedDay {
  date: string
  seconds: number
}

export interface WrappedVoice {
  seconds: number
  company_seconds: number
  joins: number
  active_days: number
  longest_streak: number
  days: WrappedDay[]
  /** Seconds by hour of the day, 24 entries. */
  hours: number[]
  /** Seconds by weekday, Monday first. */
  weekdays: number[]
  night_seconds: number
  longest_seconds: number
  longest_date: string
  /** Empty when the viewer can't see the room. */
  room_name: string
  room_seconds: number
}

export interface WrappedEmoji {
  emoji: string
  count: number
}

export interface WrappedChat {
  messages: number
  gifs: number
  files: number
  busiest_date: string
  busiest_count: number
  reactions_given: number
  reactions_received: number
  /** Most used first. */
  emojis: WrappedEmoji[]
}

export interface WrappedView {
  year: number
  active: boolean
  seen: boolean
  eligible: boolean
  chat_pending: boolean
  computed_at: string | null
  /** First day with call history on this server, "" when there is none. */
  since: string
  outro_message: string
  voice: WrappedVoice | null
  chat: WrappedChat | null
}
