import { describe, expect, it } from "vitest"
import { authorAvatar, messageAuthorName, messageText } from "./messageAuthor"

const nameOf = (id: string) => `user ${id}`
const hook = { id: "1", name: "CI", avatar_url: "" }

describe("message author", () => {
  it("looks up members by id", () => {
    const m = { sender_id: "qkUrdzLDoqslx8EEy2cM7Q==" }
    expect(messageAuthorName(m, nameOf)).toBe("user qkUrdzLDoqslx8EEy2cM7Q==")
    expect(authorAvatar(m)).toEqual({ userId: "qkUrdzLDoqslx8EEy2cM7Q==" })
  })
  it("takes a webhook's name and picture from the message", () => {
    const m = { sender_id: "webhook:1", webhook: hook }
    expect(messageAuthorName(m, nameOf)).toBe("CI")
    expect(authorAvatar(m)).toEqual({ nickname: "CI", avatarUrl: undefined })
    const pic = { ...m, webhook: { ...hook, avatar_url: "/api/embeds/x/image" } }
    expect(authorAvatar(pic).avatarUrl).toBe("/api/embeds/x/image")
  })
})

describe("messageText", () => {
  it("falls back to the text components", () => {
    const components = [
      {
        type: "container" as const,
        children: [
          { type: "text" as const, content: "### Down" },
          { type: "image" as const, url: "https://example.com/a.png" },
          { type: "text" as const, content: "API" },
        ],
      },
    ]
    expect(messageText({ content: "", components })).toBe("### Down\nAPI")
    expect(messageText({ content: "hi", components })).toBe("hi")
    expect(messageText({ content: "" })).toBe("")
  })
})
