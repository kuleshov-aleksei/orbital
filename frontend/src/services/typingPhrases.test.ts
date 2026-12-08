import { describe, expect, it } from "vitest"
import {
  cleanTypingPhrases,
  pickTypingPhrase,
  typingLabel,
  typingPhraseError,
} from "./typingPhrases"

describe("typingLabel", () => {
  it("falls back to the default without phrases", () => {
    expect(typingLabel("Alice", undefined)).toBe("Alice is typing…")
    expect(typingLabel("Alice", [])).toBe("Alice is typing…")
  })

  it("fills {name} into the picked phrase", () => {
    const phrases = ["{name} is cooking", "{name}'s keyboard is on fire"]
    expect(typingLabel("Alice", phrases, 1)).toBe("Alice's keyboard is on fire")
    // No index (older sender) and out of range (phrases changed) use the first one.
    expect(typingLabel("Alice", phrases)).toBe("Alice is cooking")
    expect(typingLabel("Alice", phrases, 4)).toBe("Alice is cooking")
  })

  it("does not expand $ patterns in the name", () => {
    expect(typingLabel("$& $1", ["{name} types"])).toBe("$& $1 types")
  })
})

describe("typingPhraseError", () => {
  it("matches the backend rules", () => {
    expect(typingPhraseError("{name} is smashing the keyboard")).toBeNull()
    expect(typingPhraseError("   ")).toBeNull()
    expect(typingPhraseError("is typing")).toMatch(/Add \{name\}/)
    expect(typingPhraseError("{name} and {name}")).toMatch(/once/)
    expect(typingPhraseError(" {name} ")).toMatch(/besides/)
    expect(typingPhraseError("{name}" + "я".repeat(74))).toBeNull()
    expect(typingPhraseError("{name}" + "я".repeat(75))).toMatch(/under 80/)
  })
})

describe("cleanTypingPhrases", () => {
  it("trims, joins lines and drops empty and duplicate phrases", () => {
    expect(cleanTypingPhrases([" {name} is\ntyping ", "", "{name} is typing"])).toEqual([
      "{name} is typing",
    ])
  })
})

describe("pickTypingPhrase", () => {
  it("never repeats the previous phrase when there is a choice", () => {
    for (let r = 0; r < 1; r += 0.05) {
      expect(pickTypingPhrase(3, 1, () => r)).not.toBe(1)
    }
    expect(pickTypingPhrase(1, 0)).toBe(0)
    expect(pickTypingPhrase(0)).toBe(0)
  })
})
