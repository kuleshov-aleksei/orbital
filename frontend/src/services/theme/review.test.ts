import { describe, expect, it } from "vitest"
import {
  diffLines,
  reviewSummaryText,
  themeReview,
  unifiedDiff,
  type ThemeReviewInput,
} from "./review"
import type { ThemeDefinition } from "./types"

// Theme and asset ids are server UUIDs; user ids are padded URL-safe base64.
const THEME_ID = "6b1f0c2e-93a4-4d7e-8f15-2c9e7a40b3d8"
const OWNER_ID = "qkUrdzLDoqslx8EEy2cM7Q=="
const BG_ASSET = "0d4e8a71-5c3b-4f29-9e60-a1b7c2d3e4f5"
const CSS_ASSET = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d"
const SUBMITTED = Date.UTC(2026, 11, 14, 18, 30)

const published: ThemeDefinition = {
  schema: 1,
  name: "Dusk",
  base: "dark",
  tokens: { accent: "#7c3aed", "bg-primary": "#111827", online: "#22c55e" },
  background: {
    asset: BG_ASSET,
    fit: "cover",
    position: "center",
    blur: 0,
    dim: 0.2,
    surface_opacity: 0.9,
  },
  css: ".orb-header {\n  border-bottom: 1px solid var(--orb-accent);\n}\n.orb-chat {\n  font-size: 14px;\n}",
}

function input(overrides: Partial<ThemeReviewInput> = {}): ThemeReviewInput {
  return {
    id: THEME_ID,
    ownerId: OWNER_ID,
    ownerName: "Alice",
    submittedAt: SUBMITTED,
    version: 2,
    published: null,
    pending: published,
    sources: { [BG_ASSET]: "https://images.example.org/dusk.jpg" },
    ...overrides,
  }
}

describe("diffLines / unifiedDiff", () => {
  it("finds nothing in identical text", () => {
    const lines = diffLines("a\nb", "a\nb")
    expect(lines.every((l) => l.op === " ")).toBe(true)
    expect(unifiedDiff(lines)).toBe("")
  })

  it("handles a pure add and a pure remove", () => {
    expect(unifiedDiff(diffLines("", "x\ny"))).toBe("@@ -0,0 +1,2 @@\n+x\n+y")
    expect(unifiedDiff(diffLines("x\ny", ""))).toBe("@@ -1,2 +0,0 @@\n-x\n-y")
  })

  it("shows a change in the middle with context", () => {
    const a = ["1", "2", "3", "4", "5", "6", "7", "8", "9"].join("\n")
    const b = ["1", "2", "3", "4", "five", "6", "7", "8", "9"].join("\n")
    expect(unifiedDiff(diffLines(a, b))).toBe(
      ["@@ -2,7 +2,7 @@", " 2", " 3", " 4", "-5", "+five", " 6", " 7", " 8"].join("\n"),
    )
  })

  it("keeps lines both sides share inside a changed block", () => {
    const ops = diffLines("a\nkeep\nb", "c\nkeep\nd").map((l) => `${l.op}${l.text}`)
    expect(ops).toEqual(["-a", "+c", " keep", "-b", "+d"])
  })

  it("splits far-apart changes into separate hunks", () => {
    const a = Array.from({ length: 20 }, (_, i) => `l${i}`)
    const b = [...a]
    b[1] = "first"
    b[18] = "second"
    expect(unifiedDiff(diffLines(a.join("\n"), b.join("\n"))).match(/^@@/gm)).toHaveLength(2)
  })
})

describe("themeReview", () => {
  it("lists everything in a new theme", () => {
    const { report, summary } = themeReview(input())
    expect(report).toContain("- Kind: new theme (nothing published yet)")
    expect(report).toContain(`- Owner: Alice (user id ${OWNER_ID})`)
    expect(report).toContain("- Submitted: 2026-12-14T18:30:00.000Z")
    expect(report).toContain('- name: "Dusk"')
    expect(report).toContain("+ accent: #7c3aed")
    expect(report).toContain("+.orb-header {")
    expect(report).toContain(
      `- ${BG_ASSET} (used in background): copied from https://images.example.org/dusk.jpg`,
    )
    expect(report).toContain("### Outside URLs in the custom CSS\n\nnone found")
    expect(summary).toMatchObject({ isUpdate: false, tokens: 3, images: 1, cssLines: 6 })
    expect(reviewSummaryText(summary, 2)).toBe("New theme: 3 colors, custom CSS 6 lines, 1 image")
  })

  it("shows only what an update changed", () => {
    const pending: ThemeDefinition = {
      ...published,
      tokens: { accent: "#db2777", "bg-primary": "#111827", idle: "#eab308" },
      css:
        published.css!.replace("14px", "15px") +
        `\n.orb-popover {\n  background: url(/api/themes/assets/${CSS_ASSET});\n}`,
    }
    const { report, summary } = themeReview(input({ published, pending }))
    expect(report).toContain("- Kind: update of published v2")
    expect(report).toContain("## Changes against published v2")
    expect(report).toContain("### Settings\n\nnone")
    expect(report).toContain("~ accent: #7c3aed → #db2777")
    expect(report).toContain("+ idle: #eab308")
    expect(report).toContain("- online: #22c55e")
    expect(report).not.toContain("bg-primary")
    expect(report).toContain("-  font-size: 14px;\n+  font-size: 15px;")
    expect(report).toContain(
      `- ${CSS_ASSET} (used in css, new in this version): uploaded by the author`,
    )
    expect(summary).toMatchObject({
      isUpdate: true,
      tokens: 3,
      cssAdded: 4,
      cssRemoved: 1,
      newImages: 1,
    })
    expect(reviewSummaryText(summary, 2)).toBe("Update of v2: 3 colors, CSS +4 −1, 1 new image")
  })

  it("says so when the CSS did not change", () => {
    const pending = { ...published, name: "Dusk II" }
    const { report, summary } = themeReview(input({ published, pending }))
    expect(report).toContain('- name: "Dusk" → "Dusk II"')
    expect(report).toContain("## Custom CSS diff\n\nunchanged")
    expect(reviewSummaryText(summary, 2)).toBe("Update of v2: 1 setting")
  })

  it("flags outside URLs, even in comments", () => {
    const pending = {
      ...published,
      css: "/* see https://tracker.example.com/p.gif */\na { color: red }",
    }
    const { report, summary } = themeReview(input({ pending }))
    expect(report).toContain("- line 1: https://tracker.example.com/p.gif")
    expect(summary.outside).toBe(1)
  })

  it("uses a longer fence when the CSS contains backticks", () => {
    const pending = { ...published, css: "/* ``` */\na { color: red }" }
    expect(themeReview(input({ pending })).report).toContain("````css\n/* ``` */")
  })

  it("is deterministic", () => {
    expect(themeReview(input({ published })).report).toBe(themeReview(input({ published })).report)
  })
})
