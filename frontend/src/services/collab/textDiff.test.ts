import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { base64ToBytes, bytesToBase64, diffText, type TextChange } from "./textDiff"

function apply(text: string, c: TextChange | null): string {
  if (!c) return text
  return text.slice(0, c.index) + c.insert + text.slice(c.index + c.remove)
}

describe("diffText", () => {
  it("returns null for equal text", () => {
    expect(diffText("abc", "abc")).toBeNull()
  })

  it.each([
    ["hello", "hello world"],
    ["hello world", "hello"],
    ["hello world", "hello brave world"],
    ["abc", "xyz"],
    ["", "new"],
    ["gone", ""],
    ["a 😀 b", "a 😃 b"],
    ["😀😀", "😀"],
    ["x👍🏽y", "xy"],
  ])("turns %j into %j", (before, after) => {
    expect(apply(before, diffText(before, after))).toBe(after)
  })

  it("never splits a surrogate pair", () => {
    const c = diffText("a😀", "a😃")!
    expect(c.index).toBe(1)
    expect(c.remove).toBe(2)
    expect(c.insert).toBe("😃")
  })

  it("uses the caret for ambiguous inserts", () => {
    // Typing "a" at the start of "aa" (caret after the new "a").
    expect(diffText("aa", "aaa", 1)).toEqual({ index: 0, remove: 0, insert: "a" })
    expect(diffText("aa", "aaa")).toEqual({ index: 2, remove: 0, insert: "a" })
  })
})

describe("two docs through diffText", () => {
  function edit(doc: Y.Doc, after: string) {
    const text = doc.getText("text")
    const c = diffText(text.toString(), after)
    if (!c) return
    doc.transact(() => {
      if (c.remove) text.delete(c.index, c.remove)
      if (c.insert) text.insert(c.index, c.insert)
    }, "local")
  }

  it("converge after concurrent edits relayed as base64", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    a.getText("text").insert(0, "The plan for Friday")
    Y.applyUpdate(b, base64ToBytes(bytesToBase64(Y.encodeStateAsUpdate(a))))

    const fromA: Uint8Array[] = []
    const fromB: Uint8Array[] = []
    a.on("update", (u: Uint8Array, origin: unknown) => origin === "local" && fromA.push(u))
    b.on("update", (u: Uint8Array, origin: unknown) => origin === "local" && fromB.push(u))

    edit(a, "The big plan for Friday")
    edit(b, "The plan for Friday night")
    for (const u of fromA) Y.applyUpdate(b, base64ToBytes(bytesToBase64(u)), "remote")
    for (const u of fromB) Y.applyUpdate(a, u, "remote")

    expect(a.getText("text").toString()).toBe("The big plan for Friday night")
    expect(b.getText("text").toString()).toBe(a.getText("text").toString())
  })
})
