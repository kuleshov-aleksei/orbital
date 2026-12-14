import { describe, expect, it } from "vitest"
import { isThemeLink, themeLink, themeLinkIds } from "./links"

// test-setup.ts: window.location is http://localhost:3000/
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e"
const ID2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7"

describe("theme links", () => {
  it("finds this server's theme links in a message", () => {
    const text = `try http://localhost:3000/themes/${ID} and http://localhost:3000/themes/${ID2} or http://localhost:3000/themes/${ID}`
    expect(themeLinkIds(text)).toEqual([ID, ID2])
    expect(themeLinkIds(text, 1)).toEqual([ID])
  })

  it("ignores other hosts and malformed ids", () => {
    expect(themeLinkIds(`https://evil.example.org/themes/${ID}`)).toEqual([])
    expect(themeLinkIds(`http://localhost:3000/themes/${ID}x`)).toEqual([])
    expect(themeLinkIds("http://localhost:3000/themes/not-a-uuid")).toEqual([])
    expect(isThemeLink(`http://localhost:3000/themes/${ID}`)).toBe(true)
    expect(isThemeLink("http://localhost:3000/rooms")).toBe(false)
  })

  it("builds a link on this server", () => {
    expect(themeLink(ID)).toBe(`http://localhost:3000/themes/${ID}`)
  })
})
