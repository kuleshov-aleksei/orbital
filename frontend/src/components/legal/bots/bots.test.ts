import { describe, expect, it } from "vitest"
import { BOT_POLICIES, isBotPolicyId } from "./bots"

describe("official bot privacy policies", () => {
  it("has a title, a date and a page for every bot", () => {
    for (const policy of Object.values(BOT_POLICIES)) {
      expect(policy.title).toMatch(/privacy policy$/)
      expect(policy.lastUpdated).toMatch(/^\d{1,2} [A-Z][a-z]+ \d{4}$/)
      expect(policy.component).toBeTruthy()
    }
  })

  it("accepts only the bots it knows", () => {
    expect(isBotPolicyId("music")).toBe(true)
    expect(isBotPolicyId("hltb")).toBe(true)
    for (const id of ["", "privacy", "__proto__", "toString", "constructor", 1, undefined]) {
      expect(isBotPolicyId(id)).toBe(false)
    }
  })
})
