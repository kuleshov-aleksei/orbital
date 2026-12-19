import { describe, expect, it } from "vitest"
import {
  DEFAULT_TRUSTED_DOMAINS,
  isHostTrusted,
  normalizeHost,
  parseExternal,
  rememberDomainFor,
} from "./linkTrust"

const APP = "orb.example.net"

describe("parseExternal", () => {
  it("accepts http and https", () => {
    expect(parseExternal("https://example.org/a?b=1")?.hostname).toBe("example.org")
    expect(parseExternal("http://example.org")?.hostname).toBe("example.org")
  })

  it("refuses other schemes and garbage", () => {
    expect(parseExternal("javascript:alert(1)")).toBeNull()
    expect(parseExternal("data:text/html,<script>alert(1)</script>")).toBeNull()
    expect(parseExternal("file:///etc/passwd")).toBeNull()
    expect(parseExternal("not a url")).toBeNull()
    expect(parseExternal("")).toBeNull()
  })
})

describe("normalizeHost", () => {
  it("lowercases and strips www. and trailing dots", () => {
    expect(normalizeHost("WWW.Example.ORG.")).toBe("example.org")
    expect(normalizeHost("m.youtube.com")).toBe("m.youtube.com")
  })
})

describe("isHostTrusted", () => {
  it("trusts default domains and their subdomains", () => {
    expect(isHostTrusted("youtube.com", [], APP)).toBe(true)
    expect(isHostTrusted("m.youtube.com", [], APP)).toBe(true)
    expect(isHostTrusted("www.twitch.tv", [], APP)).toBe(true)
    expect(isHostTrusted("store.steampowered.com", [], APP)).toBe(true)
    expect(isHostTrusted("YouTube.com.", [], APP)).toBe(true)
  })

  it("matches only on dot boundaries", () => {
    expect(isHostTrusted("evilyoutube.com", [], APP)).toBe(false)
    expect(isHostTrusted("youtube.com.evil.net", [], APP)).toBe(false)
    expect(isHostTrusted("x.com.evil.net", [], APP)).toBe(false)
  })

  it("does not trust redirectors by default", () => {
    expect(isHostTrusted("google.com", [], APP)).toBe(false)
    expect(isHostTrusted("t.co", [], APP)).toBe(false)
    expect(DEFAULT_TRUSTED_DOMAINS).not.toContain("bit.ly")
  })

  it("trusts the app's own host", () => {
    expect(isHostTrusted(APP, [], APP)).toBe(true)
    expect(isHostTrusted("files." + APP, [], APP)).toBe(true)
    expect(isHostTrusted("example.net", [], APP)).toBe(false)
  })

  it("trusts user domains with subdomains", () => {
    expect(isHostTrusted("blog.example.org", ["example.org"], APP)).toBe(true)
    expect(isHostTrusted("example.org", ["www.example.org"], APP)).toBe(true)
    expect(isHostTrusted("notexample.org", ["example.org"], APP)).toBe(false)
  })

  it("does not trust an empty host", () => {
    expect(isHostTrusted("", ["example.org"], "")).toBe(false)
  })
})

describe("rememberDomainFor", () => {
  it("saves the host without www.", () => {
    expect(rememberDomainFor(new URL("https://www.Example.org/path"))).toBe("example.org")
  })

  it("keeps internationalized names as punycode", () => {
    // Cyrillic "а" in place of the Latin "a": the look-alike stays visible.
    expect(rememberDomainFor(new URL("https://аpple.com"))).toMatch(/^xn--/)
  })
})
