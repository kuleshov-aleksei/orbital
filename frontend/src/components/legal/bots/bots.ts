import type { Component } from "vue"
import HltbPolicy from "./HltbPolicy.vue"
import MusicPolicy from "./MusicPolicy.vue"

/**
 * Privacy policies of the official bots (official-bots/), one page each at
 * /legal/bots/<id>. The server owner puts that URL in the bot's "Privacy policy
 * link" (Settings → Developer), so it shows on the bot's profile. They are
 * separate from the main Privacy Policy: a server may run none of the bots.
 * Plain language, no technical details; update `lastUpdated` with any change.
 */
export const BOT_POLICIES = {
  hltb: {
    title: "HowLongToBeat bot privacy policy",
    lastUpdated: "21 December 2026",
    component: HltbPolicy,
  },
  music: {
    title: "Music bot privacy policy",
    lastUpdated: "22 December 2026",
    component: MusicPolicy,
  },
} satisfies Record<string, { title: string; lastUpdated: string; component: Component }>

export type BotPolicyId = keyof typeof BOT_POLICIES

export function isBotPolicyId(value: unknown): value is BotPolicyId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(BOT_POLICIES, value)
}
