import { describe, expect, it } from "vitest"
import { authorLine } from "./authorLine"

const plain = (ids: string[]) =>
  authorLine(ids, (id) => id.toLowerCase())
    .map((p) => p.text)
    .join("")

describe("authorLine", () => {
  it("formats like GitHub co-authors", () => {
    expect(plain(["Alice"])).toBe("alice")
    expect(plain(["Alice", "Bob"])).toBe("alice and bob")
    expect(plain(["Alice", "Bob", "Carol"])).toBe("alice, bob and carol")
    expect(plain(["Alice", "Bob", "Carol", "Dave", "Eve"])).toBe("alice, bob and 3 others")
  })

  it("marks names with their user", () => {
    const parts = authorLine(["qkUrdzLDoqslx8EEy2cM7Q==", "Zk3pW-1vTq2bS9nXeLr0aA=="], () => "x")
    expect(parts.filter((p) => p.userId).map((p) => p.userId)).toEqual([
      "qkUrdzLDoqslx8EEy2cM7Q==",
      "Zk3pW-1vTq2bS9nXeLr0aA==",
    ])
  })
})
