import { describe, expect, it } from "vitest"
import { extractRootTokens } from "./rootTokens"
import { TOKENS } from "./tokens"

const unchanged = (css: string) =>
  expect(extractRootTokens(css)).toEqual({ tokens: {}, gradients: {}, count: 0, css })

describe("extractRootTokens", () => {
  it("moves colors, gradients and the base, and keeps the other rules", () => {
    const r = extractRootTokens(`/* My theme */
:root {
  color-scheme: light;
  --orb-accent: #e11d48; /* rose */
  --orb-backdrop: rgba(0, 0, 0, 0.4);
  --orb-gradient-header: linear-gradient(90deg, #000080, #1084d0);
  --orb-gradient-app: none
}

.orb-header { color: var(--orb-accent); }`)
    expect(r.base).toBe("light")
    expect(r.tokens).toEqual({ accent: "#e11d48", backdrop: "rgba(0, 0, 0, 0.4)" })
    expect(r.gradients).toEqual({
      header: "linear-gradient(90deg, #000080, #1084d0)",
      app: null,
    })
    expect(r.count).toBe(4)
    expect(r.css).toBe("/* My theme */\n.orb-header { color: var(--orb-accent); }")
  })

  it("leaves no CSS when a full sheet only sets tokens", () => {
    const body = TOKENS.map((t) => `  --orb-${t.name}: ${t.default};`).join("\n")
    const r = extractRootTokens(`/* Colors */\n:root {\n  /* all */\n${body}\n}\n`)
    expect(r.tokens).toEqual(Object.fromEntries(TOKENS.map((t) => [t.name, t.default])))
    expect(r.css).toBe("")
  })

  it("keeps what the fields can't hold", () => {
    const r = extractRootTokens(
      ":root { --orb-accent: #fff; --orb-focus: var(--orb-accent); --orb-danger: #f00 !important; --radius-md: 0px; --orb-font-sans: Tahoma; --orb-nope: #fff; }",
    )
    expect(r.tokens).toEqual({ accent: "#fff" })
    expect(r.css).toBe(
      ":root { --orb-focus: var(--orb-accent); --orb-danger: #f00 !important; --radius-md: 0px; --orb-font-sans: Tahoma; --orb-nope: #fff; }",
    )
  })

  it("takes the last value across rules", () => {
    const r = extractRootTokens(":root{--orb-accent:#111}\n:root{--orb-accent:#222}")
    expect(r.tokens).toEqual({ accent: "#222" })
    expect(r.css).toBe("")
  })

  it("keeps every declaration of a name when one can't move", () => {
    unchanged(":root { --orb-accent: red; } :root { --orb-accent: #222; }")
  })

  it("keeps later overrides, and names an earlier rule would start to win", () => {
    const media = "@media (width < 600px) { :root { --orb-accent: #333; } }"
    const r = extractRootTokens(`:root { --orb-accent: #222; }\n${media}`)
    expect(r.tokens).toEqual({ accent: "#222" })
    expect(r.css).toBe(media)
    unchanged(`${media} :root { --orb-accent: #222; }`)
  })

  it("ignores braces and semicolons in comments, strings and urls", () => {
    const rest =
      '.orb-header::before { content: "} :root { --orb-accent: #000; }"; } .orb-chat { background: url(https://example.org/a;b{c.png); }'
    const r = extractRootTokens(`/* } { */ :root { /* a; b } */ --orb-accent: #222; } ${rest}`)
    expect(r.tokens).toEqual({ accent: "#222" })
    expect(r.css).toBe(`/* } { */ ${rest}`)
  })

  it("leaves other selectors, nested rules and broken CSS alone", () => {
    unchanged(".orb-header { --orb-accent: #222; }")
    unchanged(":root { --orb-accent: #222; .orb-header { color: #fff; } }")
    unchanged(":root { --orb-accent: #222;")
    unchanged(":root { --orb-accent: #222; } }")
    unchanged(':root { --orb-accent: #222; } .orb-chat { content: "x')
    unchanged("")
  })
})
