import { describe, expect, it } from "vitest"
import type { Bot } from "@/types/bots"
import { Permission } from "@/types/permissions"
import {
  BOT_GOAL_PLACEHOLDER,
  botDocsUrl,
  buildBotAgentPrompt,
  permissionWireNames,
} from "./botAgentPrompt"

function bot(over: Partial<Bot> = {}): Bot {
  return {
    id: "qkUrdzLDoqslx8EEy2cM7Q==",
    name: "Dicey",
    description: "Rolls dice.",
    privacy_url: "",
    tos_url: "",
    owner_id: "Zm9vYmFyYmF6cXV4MTIzNA==",
    status: "approved",
    permissions: Permission.SendMessages | Permission.AddReactions,
    requested_permissions: 0,
    intents: ["pings", "interactions"],
    requested_intents: [],
    token_created_at: "2026-12-20T10:00:00Z",
    online: false,
    official: false,
    created_at: "2026-12-20T10:00:00Z",
    ...over,
  }
}

describe("botAgentPrompt", () => {
  it("points at the server's own docs", () => {
    expect(botDocsUrl("https://orb.example.com/")).toBe(
      "https://orb.example.com/api/bot/v1/docs/llms.txt",
    )
    const p = buildBotAgentPrompt(bot(), "https://orb.example.com", "")
    expect(p).toContain("https://orb.example.com/api/bot/v1/docs/llms.txt")
    expect(p).toContain("- Server: https://orb.example.com\n")
  })

  it("uses the backend's wire names for permissions", () => {
    expect(
      permissionWireNames(
        Permission.SendDirectMessages | Permission.ViewRoom | Permission.Screenshare,
      ),
    ).toEqual(["view_room", "screenshare", "send_direct_messages"])
    expect(permissionWireNames(0)).toEqual([])
  })

  it("lists approved access and, apart, what waits for review", () => {
    const p = buildBotAgentPrompt(
      bot({
        requested_intents: ["pings", "members"],
        requested_permissions: Permission.SendMessages | Permission.ManageRoles,
      }),
      "https://orb.example.com",
      "Greets people.",
    )
    expect(p).toContain("- Bot id: qkUrdzLDoqslx8EEy2cM7Q==")
    expect(p).toContain("intents (identify with these or fewer): pings, interactions\n")
    expect(p).toContain("- Approved permissions: send_messages, add_reactions\n")
    expect(p).toContain("intents members; permissions manage_roles")
    expect(p).toContain("\nGreets people.\n")
  })

  it("leaves out the review line when nothing waits, and says when the bot can't connect", () => {
    expect(buildBotAgentPrompt(bot(), "https://a.b", "x")).not.toContain("Waiting for review")
    expect(buildBotAgentPrompt(bot({ status: "pending" }), "https://a.b", "x")).toContain("4002")
    expect(buildBotAgentPrompt(bot({ status: "suspended" }), "https://a.b", "x")).toContain("4003")
  })

  it("asks for a goal when none is given and keeps the token out", () => {
    const p = buildBotAgentPrompt(bot(), "https://a.b", "   ")
    expect(p).toContain(BOT_GOAL_PLACEHOLDER)
    expect(p).toContain("ORBITAL_BOT_TOKEN")
    expect(p).toMatch(/never ask me to paste the token/)
  })
})
