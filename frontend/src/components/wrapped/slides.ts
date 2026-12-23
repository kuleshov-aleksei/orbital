import type { WrappedView } from "@/types/wrapped"

export type SlideId =
  "intro" | "voice" | "days" | "rhythm" | "longest" | "chat" | "reactions" | "built" | "outro"

/** Navigation labels, also read out when a slide opens. */
export const SLIDE_TITLES: Record<SlideId, string> = {
  intro: "Start",
  voice: "Time in voice",
  days: "Showing up",
  rhythm: "Your rhythm",
  longest: "Longest call",
  chat: "Messages",
  reactions: "Reactions",
  built: "How Orbital was built",
  outro: "The end",
}

/** The slides worth showing for these stats, in order. */
export function slidesFor(view: WrappedView): SlideId[] {
  const { voice, chat } = view
  const slides: SlideId[] = ["intro"]
  if (voice && voice.seconds >= 60) slides.push("voice")
  if (voice && voice.active_days > 0) slides.push("days")
  if (voice && voice.seconds >= 3600) slides.push("rhythm")
  if (voice && voice.longest_seconds >= 600) slides.push("longest")
  if (chat && chat.messages + chat.files > 0) slides.push("chat")
  if (chat && chat.reactions_given + chat.reactions_received > 0) slides.push("reactions")
  slides.push("built", "outro")
  return slides
}
