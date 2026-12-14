import { describe, expect, it, vi } from "vitest"
import {
  backendOrigin,
  buildStrictPolicy,
  cspInstalled,
  installStrictCsp,
  isHostSource,
} from "./csp"

const GIF = ["https://giphy.com", "https://*.giphy.com", "https://klipy.com", "https://*.klipy.com"]

describe("strict CSP", () => {
  it("accepts only http(s) host sources", () => {
    expect(isHostSource("https://s3.example.org:3900")).toBe(true)
    expect(isHostSource("https://*.klipy.com")).toBe(true)
    expect(isHostSource("http://localhost:3900")).toBe(true)
    expect(isHostSource("https:")).toBe(false)
    expect(isHostSource("*")).toBe(false)
    expect(isHostSource("'unsafe-inline'")).toBe(false)
    expect(isHostSource("https://a.com; script-src *")).toBe(false)
    expect(isHostSource("https://*")).toBe(false)
    expect(isHostSource("https://a.com/path")).toBe(false)
  })

  it("lists the bundle's own sources, the backend and the server hosts", () => {
    const policy = buildStrictPolicy(
      { img: ["https://s3.example.org", ...GIF], media: ["https://s3.example.org", ...GIF] },
      "https://orbital.example.org",
    )
    const [img, media] = policy.split("; ")
    expect(img).toBe(
      "img-src 'self' orbital: orbital-media: data: blob: https://orbital.example.org https://s3.example.org " +
        GIF.join(" "),
    )
    expect(
      media.startsWith(
        "media-src 'self' orbital: orbital-media: blob: https://orbital.example.org",
      ),
    ).toBe(true)
    expect(policy).not.toMatch(/\shttps?:(\s|;|$)/)
  })

  it("drops anything that is not a host source", () => {
    const policy = buildStrictPolicy(
      { img: ["https:", "https://a.com; script-src *", "https://ok.com"], media: [] },
      null,
    )
    expect(policy).toBe(
      "img-src 'self' orbital: orbital-media: data: blob: https://ok.com; media-src 'self' orbital: orbital-media: blob:",
    )
  })

  it("derives the backend origin only from absolute http(s) URLs", () => {
    expect(backendOrigin("")).toBeNull()
    expect(backendOrigin("https://orbital.example.org/")).toBe("https://orbital.example.org")
    expect(backendOrigin("orbital://app")).toBeNull()
  })

  it("installs the policy once", () => {
    const appended: { httpEquiv?: string; content?: string; id?: string }[] = []
    vi.stubGlobal("document", {
      createElement: () => ({}),
      head: { appendChild: (el: (typeof appended)[number]) => appended.push(el) },
    })
    installStrictCsp(undefined)
    expect(appended).toHaveLength(0)
    installStrictCsp({ img: GIF, media: GIF })
    installStrictCsp({ img: ["https://other.example.org"], media: [] })
    expect(appended).toHaveLength(1)
    expect(appended[0].httpEquiv).toBe("Content-Security-Policy")
    expect(appended[0].content).toContain("https://*.klipy.com")
    expect(appended[0].content).not.toContain("other.example.org")
    expect(cspInstalled.value).toBe(true)
  })
})
