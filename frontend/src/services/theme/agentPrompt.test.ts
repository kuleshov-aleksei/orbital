import { describe, expect, it } from "vitest"
import { buildThemeAgentPrompt } from "./agentPrompt"
import { HOOKS } from "./hooks"
import { TOKENS } from "./tokens"
import { GRADIENT_SLOTS } from "./types"

describe("buildThemeAgentPrompt", () => {
  const prompt = buildThemeAgentPrompt()

  it("lists every token with its default", () => {
    for (const t of TOKENS) {
      expect(prompt).toContain(`- \`--orb-${t.name}\`: ${t.description} Default: \`${t.default}\``)
    }
  })

  it("lists every hook, its states and every gradient slot", () => {
    for (const h of HOOKS) {
      const line = prompt.split("\n").find((l) => l.startsWith(`- \`.${h.name}\`:`))
      expect(line, h.name).toBeDefined()
      for (const a of h.attributes ?? []) expect(line).toContain(`[${a}]`)
    }
    for (const s of GRADIENT_SLOTS) expect(prompt).toContain(`--orb-gradient-${s}`)
  })

  it("asks for a screenshot and one CSS block, and states the limits", () => {
    expect(prompt).toContain("screenshot")
    expect(prompt).toContain("Exactly one `css` code block")
    expect(prompt).toContain("At most 64 KB")
    expect(prompt).toContain("`@import`")
    expect(prompt).not.toMatch(/undefined|\[object/)
  })
})
