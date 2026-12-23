// Finds the colors a theme's custom CSS sets on :root, so the editor can move
// them into the theme's own fields (docs/specs/THEMES.md "Editor"). In CSS
// they work, but the color fields, readability warnings and theme cards
// can't see them.
import { isColor, isGradient } from "./parse"
import { isTokenName, type TokenName } from "./tokens"
import { GRADIENT_SLOTS, type GradientSlot } from "./types"

export interface RootTokens {
  /** From `color-scheme`. */
  base?: "dark" | "light"
  tokens: Partial<Record<TokenName, string>>
  /** null: the CSS turns the gradient off (`none`). */
  gradients: Partial<Record<GradientSlot, string | null>>
  /** Colors and gradients found. */
  count: number
  /** The CSS without them. */
  css: string
}

interface Block {
  /** Start of the selector or at-rule, after leading comments. */
  start: number
  open: number
  close: number
  prelude: string
}

interface Declaration {
  start: number
  end: number
  block: Block
  name: string
  value: string
}

const COMMENT_RE = /\/\*[\s\S]*?\*\//g
const LEADING_RE = /^(?:\s|\/\*[\s\S]*?\*\/)*/

const plain = (s: string) => s.replace(COMMENT_RE, " ").trim()

/**
 * Index after the comment, string, escape or unquoted url() starting at `i`;
 * `i` itself when there is none, -1 when it never ends.
 */
function skipOpaque(css: string, i: number): number {
  const ch = css[i]
  if (ch === "\\") return i + 2
  if (ch === "/" && css[i + 1] === "*") {
    const end = css.indexOf("*/", i + 2)
    return end < 0 ? -1 : end + 2
  }
  if (ch === '"' || ch === "'") {
    for (let j = i + 1; j < css.length; j++) {
      if (css[j] === "\\") j++
      else if (css[j] === "\n") return -1
      else if (css[j] === ch) return j + 1
    }
    return -1
  }
  if (ch === "u" || ch === "U") {
    const url = /^url\(\s*(?!["'\s])[^)]*\)/i.exec(css.slice(i, i + 4096))
    if (url) return i + url[0].length
  }
  return i
}

/** Top-level blocks, or null when the braces don't add up. */
function topLevelBlocks(css: string): Block[] | null {
  const blocks: Block[] = []
  let depth = 0
  let from = 0
  let open = 0
  for (let i = 0; i < css.length;) {
    const next = skipOpaque(css, i)
    if (next < 0) return null
    if (next > i) {
      i = next
      continue
    }
    const ch = css[i]
    if (ch === "{" && depth++ === 0) open = i
    else if (ch === "}") {
      if (--depth < 0) return null
      if (depth === 0) {
        const lead = LEADING_RE.exec(css.slice(from, open))?.[0].length ?? 0
        const prelude = plain(css.slice(from, open))
        blocks.push({ start: from + lead, open, close: i, prelude })
        from = i + 1
      }
    } else if (ch === ";" && depth === 0) from = i + 1
    i++
  }
  return depth === 0 ? blocks : null
}

/** The declarations of a block, or null when it has nested rules. */
function declarationsOf(css: string, block: Block): Declaration[] | null {
  const out: Declaration[] = []
  let start = block.open + 1
  let colon = -1
  let parens = 0
  const push = (end: number, next: number) => {
    if (colon >= 0) {
      const name = plain(css.slice(start, colon))
      out.push({ start, end: next, block, name, value: plain(css.slice(colon + 1, end)) })
    }
    start = next
    colon = -1
  }
  for (let i = start; i < block.close;) {
    const next = skipOpaque(css, i)
    if (next > i) {
      i = next
      continue
    }
    const ch = css[i]
    if (ch === "{") return null
    if (ch === "(") parens++
    else if (ch === ")") parens--
    else if (ch === ":" && colon < 0) colon = i
    else if (ch === ";" && parens <= 0) push(i, i + 1)
    i++
  }
  push(block.close, block.close)
  return out
}

type Target =
  | { kind: "base"; value: "dark" | "light" }
  | { kind: "token"; name: TokenName; value: string }
  | { kind: "gradient"; slot: GradientSlot; value: string | null }

/** Where a declaration goes in the theme; null when it must stay CSS. */
function targetOf({ name, value }: Declaration): Target | null {
  if (name.toLowerCase() === "color-scheme") {
    const v = value.toLowerCase()
    return v === "dark" || v === "light" ? { kind: "base", value: v } : null
  }
  if (!name.startsWith("--orb-")) return null
  const key = name.slice("--orb-".length)
  if (isTokenName(key)) return isColor(value) ? { kind: "token", name: key, value } : null
  const slot = GRADIENT_SLOTS.find((s) => key === `gradient-${s}`)
  if (!slot) return null
  if (value.toLowerCase() === "none") return { kind: "gradient", slot, value: null }
  return isGradient(value) ? { kind: "gradient", slot, value } : null
}

/**
 * Splits the colors set by top-level `:root` rules from the rest of the CSS.
 * Only what the theme's fields can hold moves: `var()`, `!important`, fonts
 * and corners stay. A name stays entirely when a declaration left behind
 * would beat the moved value, but didn't in the original CSS.
 */
export function extractRootTokens(css: string): RootTokens {
  const nothing: RootTokens = { tokens: {}, gradients: {}, count: 0, css }
  const blocks = topLevelBlocks(css)
  if (!blocks) return nothing

  const declarations: Declaration[] = []
  /** Other rules that can set variables on the root element. */
  const others: { start: number; text: string }[] = []
  for (const block of blocks) {
    if (block.prelude === ":root") {
      const found = declarationsOf(css, block)
      if (!found) return nothing
      declarations.push(...found)
    } else if (block.prelude.startsWith("@") || block.prelude.includes(":root")) {
      others.push({ start: block.start, text: plain(css.slice(block.open, block.close)) })
    }
  }

  const byName = new Map<string, Declaration[]>()
  for (const d of declarations) byName.set(d.name, [...(byName.get(d.name) ?? []), d])

  const result: RootTokens = { tokens: {}, gradients: {}, count: 0, css }
  const moved: Declaration[] = []
  for (const [name, group] of byName) {
    const last = group[group.length - 1]
    const target = targetOf(last)
    if (!target || !group.every((d) => targetOf(d))) continue
    const sets = new RegExp(`(?<![\\w-])${name}\\s*:`)
    if (others.some((o) => o.start < last.start && sets.test(o.text))) continue
    moved.push(...group)
    if (target.kind === "base") {
      result.base = target.value
      continue
    }
    result.count++
    if (target.kind === "token") result.tokens[target.name] = target.value
    else result.gradients[target.slot] = target.value
  }
  if (!moved.length) return nothing

  // Cut from the end, so earlier offsets stay valid.
  let rest = css
  for (const block of blocks.slice().reverse()) {
    const cuts = moved.filter((d) => d.block === block).sort((a, b) => b.start - a.start)
    if (!cuts.length) continue
    let body = css.slice(block.open + 1, block.close)
    for (const d of cuts) {
      const at = block.open + 1
      body = body.slice(0, d.start - at) + body.slice(d.end - at)
    }
    rest = plain(body)
      ? rest.slice(0, block.open + 1) + body + rest.slice(block.close)
      : rest.slice(0, block.start) + rest.slice(block.close + 1).replace(/^\s+/, "")
  }
  // Only comments left: a theme without custom CSS.
  result.css = plain(rest) ? rest.trim() : ""
  return result
}
