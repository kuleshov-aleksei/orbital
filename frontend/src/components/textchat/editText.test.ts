import { describe, expect, it } from "vitest"
import { buildEdit, editDraftFor } from "./editText"

const ALICE = "qkUrdzLDoqslx8EEy2cM7Q=="
const ROLE = "20261110145113MiTbtB"
const EMOJI_ID = "20261110145113EmJiId"

const names: Record<string, string> = { [ALICE]: "Alice" }
const userName = (id: string) => names[id]
const roleName = (id: string) => (id === ROLE ? "Mods" : undefined)
const noEmoji = () => null

function msg(
  content: string,
  extra: Partial<{ attachments: { removed?: boolean }[]; gif: unknown }> = {},
) {
  return {
    content,
    attachments: (extra.attachments ?? []) as never[],
    gif: (extra.gif ?? null) as never,
  }
}

describe("editDraftFor", () => {
  it("shows mentions as @Name and keeps the map to encode them back", () => {
    const start = editDraftFor(`hi <@${ALICE}> and <@&${ROLE}>`, userName, roleName)
    expect(start.text).toBe("hi @Alice and @Mods")
    expect(start.mentions.get("@Alice")).toBe(`<@${ALICE}>`)
  })
})

describe("buildEdit", () => {
  it("round-trips mentions into tokens", () => {
    const original = `hi <@${ALICE}>`
    const start = editDraftFor(original, userName, roleName)
    const result = buildEdit(msg(original), `${start.text}!`, start.mentions, noEmoji)
    expect(result).toEqual({ content: `hi <@${ALICE}>!` })
  })

  it("encodes resolved custom emoji shortcodes", () => {
    const result = buildEdit(msg("old"), "nice :party:", new Map(), (code) =>
      code === "party" ? EMOJI_ID : null,
    )
    expect(result).toEqual({ content: `nice <:party:${EMOJI_ID}>` })
  })

  it("reports an unchanged edit", () => {
    expect(buildEdit(msg("same"), "  same  ", new Map(), noEmoji)).toEqual({ unchanged: true })
  })

  it("refuses an empty message unless something else stays", () => {
    expect(buildEdit(msg("x"), "   ", new Map(), noEmoji)).toHaveProperty("error")
    expect(buildEdit(msg("x", { attachments: [{}] }), "", new Map(), noEmoji)).toEqual({
      content: "",
    })
    expect(
      buildEdit(msg("x", { attachments: [{ removed: true }] }), "", new Map(), noEmoji),
    ).toHaveProperty("error")
  })

  it("refuses more than 2000 characters", () => {
    expect(buildEdit(msg("x"), "a".repeat(2001), new Map(), noEmoji)).toHaveProperty("error")
    expect(buildEdit(msg("x"), "a".repeat(2000), new Map(), noEmoji)).toEqual({
      content: "a".repeat(2000),
    })
  })
})
