/**
 * Text channel message markup (docs/specs/CHAT_SYSTEM.md §7.6).
 *
 * A small tokenizer for the subset we support.
 *
 * Blocks (whole lines): ```fenced code```, `#`–`###` headings, `> ` quotes,
 * `- ` / `1. ` lists (one level) and GFM pipe tables.
 *
 * Inline: **bold**, *italic* / _italic_, ~~strike~~, ||spoiler||, `code`,
 * [masked](https://links), autolinked http(s) URLs (`<url>`: no link
 * preview), custom emoji tokens (`<:shortcode:id>`), mention tokens
 * (`<@user_id>`, `<@&role_id>`) and line breaks. Everything else is literal
 * text. A backslash escapes a marker.
 *
 * The output is a node tree rendered by MessageNodes.vue (no v-html), so
 * message text can never inject markup.
 */

export type MarkupNode =
  | { type: "text"; text: string }
  | { type: "br" }
  | { type: "bold" | "italic" | "strike" | "spoiler"; children: MarkupNode[] }
  | { type: "link"; href: string; text: string }
  /** [label](href): the label may be formatted; the href shows on hover. */
  | { type: "maskedLink"; href: string; children: MarkupNode[] }
  /** Inline code; text is literal (tokens render as names, see codeToPlain). */
  | { type: "code"; text: string }
  | { type: "codeblock"; lang: string; text: string }
  | { type: "quote"; children: MarkupNode[] }
  | { type: "heading"; level: 1 | 2 | 3; children: MarkupNode[] }
  | { type: "list"; ordered: boolean; start: number; items: MarkupNode[][] }
  | {
      type: "table"
      align: TableAlign[]
      header: MarkupNode[][]
      rows: MarkupNode[][][]
    }
  | { type: "emoji"; id: string; shortcode: string }
  | { type: "mention"; kind: "user" | "role"; id: string }
  /** A search match (see applyHighlights). */
  | { type: "highlight"; text: string }

export type TableAlign = "left" | "center" | "right" | null

type Container = "bold" | "italic" | "strike" | "spoiler"

const MARKERS: Array<{ marker: string; type: Container }> = [
  { marker: "**", type: "bold" },
  { marker: "~~", type: "strike" },
  { marker: "||", type: "spoiler" },
  { marker: "*", type: "italic" },
  { marker: "_", type: "italic" },
]

const ESCAPABLE = new Set(["*", "_", "~", "|", "\\", "<", "`", "[", "]", "#", ">", "-", "."])
const EMOJI_TOKEN = "<:([\\p{L}\\p{N}_]{1,64}):([0-9a-f-]{36})>"
const EMOJI_RE = /^<:([\p{L}\p{N}_]{1,64}):([0-9a-f-]{36})>/u
/**
 * Characters of user/role ids in mention tokens. User ids are padded
 * URL-safe base64 ("…Wg=="). Keep in sync with the backend
 * chatstore.mentionIDChars.
 */
export const MENTION_ID = "[A-Za-z0-9_=+/-]{1,64}"
const MENTION_RE = new RegExp(`^<@(&?)(${MENTION_ID})>`)
const URL_RE = /^https?:\/\/[^\s<>]+/i
const BRACKET_URL_RE = /^<(https?:\/\/[^\s<>]+)>/i
// [label](https://url); one level of parentheses is allowed in the URL.
const MASKED_LINK_RE = /^\[([^\]\n]{1,256})\]\((https?:\/\/(?:[^\s()<>]|\([^\s()<>]*\))+)\)/i
// Trailing punctuation is usually sentence punctuation, not part of the URL.
const URL_TRAILING_RE = /[.,:;!?'")\]}*~|]+$/

const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch)
const isSpace = (ch: string | undefined) => !ch || /\s/.test(ch)

interface ParseResult {
  nodes: MarkupNode[]
  end: number
  closed: boolean
}

class Parser {
  private readonly inner = new Map<string, ParseResult>()

  /** noLinks: inside a masked link label (no nested links). */
  constructor(
    private readonly src: string,
    private readonly noLinks = false,
  ) {}

  parse(): MarkupNode[] {
    return this.parseUntil(0, null).nodes
  }

  /** Parses from `pos` until `closer` (or the end of input when null). */
  private parseUntil(pos: number, closer: { marker: string; type: Container } | null): ParseResult {
    const nodes: MarkupNode[] = []
    let text = ""
    const flush = () => {
      if (text) {
        nodes.push({ type: "text", text })
        text = ""
      }
    }
    const src = this.src
    let i = pos
    while (i < src.length) {
      const ch = src[i]

      if (closer && this.isCloser(i, closer)) {
        flush()
        return { nodes, end: i + closer.marker.length, closed: true }
      }

      if (ch === "\\" && ESCAPABLE.has(src[i + 1] ?? "")) {
        text += src[i + 1]
        i += 2
        continue
      }

      if (ch === "\n") {
        flush()
        nodes.push({ type: "br" })
        i++
        continue
      }

      if (ch === "`") {
        const code = this.tryCode(i)
        flush()
        if (code.node) nodes.push(code.node)
        else text += src.slice(i, code.end)
        i = code.end
        continue
      }

      if (ch === "[" && !this.noLinks) {
        const masked = MASKED_LINK_RE.exec(src.slice(i))
        if (masked) {
          const children = new Parser(masked[1], true).parse()
          if (children.length > 0) {
            flush()
            nodes.push({ type: "maskedLink", href: masked[2], children })
            i += masked[0].length
            continue
          }
        }
      }

      if (ch === "<") {
        const rest = src.slice(i)
        const emoji = EMOJI_RE.exec(rest)
        if (emoji) {
          flush()
          nodes.push({ type: "emoji", shortcode: emoji[1], id: emoji[2] })
          i += emoji[0].length
          continue
        }
        const mention = MENTION_RE.exec(rest)
        if (mention) {
          flush()
          nodes.push({ type: "mention", kind: mention[1] ? "role" : "user", id: mention[2] })
          i += mention[0].length
          continue
        }
        // <https://...>: a link without a preview (backend chatstore.PreviewURLs).
        const bare = this.noLinks ? null : BRACKET_URL_RE.exec(rest)
        if (bare) {
          flush()
          nodes.push({ type: "link", href: bare[1], text: bare[1] })
          i += bare[0].length
          continue
        }
      }

      if ((ch === "h" || ch === "H") && !this.noLinks && !isWordChar(src[i - 1])) {
        const url = URL_RE.exec(src.slice(i))
        if (url) {
          const href = url[0].replace(URL_TRAILING_RE, "")
          if (href.length > "https://".length - 1) {
            flush()
            nodes.push({ type: "link", href, text: href })
            i += href.length
            continue
          }
        }
      }

      const opened = this.tryOpen(i)
      if (opened) {
        flush()
        nodes.push(opened.node)
        i = opened.end
        continue
      }

      text += ch
      i++
    }
    flush()
    return { nodes, end: i, closed: false }
  }

  /**
   * parseUntil for a container body, memoised. The result depends only on
   * the position and the marker, and an opener that never closes is retried
   * from every enclosing attempt: without the memo, text such as "*a *a *a …"
   * takes exponential time.
   */
  private parseInner(pos: number, closer: { marker: string; type: Container }): ParseResult {
    const key = `${pos}${closer.marker}`
    let result = this.inner.get(key)
    if (!result) {
      result = this.parseUntil(pos, closer)
      this.inner.set(key, result)
    }
    return result
  }

  private isCloser(i: number, closer: { marker: string; type: Container }): boolean {
    const { marker } = closer
    if (!this.src.startsWith(marker, i)) return false
    // "**" inside italic is a bold opener, not two italic closers.
    if (marker === "*" && this.src[i + 1] === "*" && this.src[i + 2] !== "*") {
      const next = this.src.indexOf("**", i + 2)
      if (next !== -1) return false
    }
    if (isSpace(this.src[i - 1])) return false
    // Underscores close only at a word boundary (snake_case stays literal).
    if (marker === "_" && isWordChar(this.src[i + 1])) return false
    return true
  }

  /**
   * A backtick run closes on the next run of the same length; the content
   * is literal. An unmatched run is plain text (end = after the run).
   */
  private tryCode(i: number): { node: MarkupNode | null; end: number } {
    const src = this.src
    const open = backtickRun(src, i)
    let j = src.indexOf("`", i + open)
    while (j !== -1) {
      const run = backtickRun(src, j)
      if (run === open) {
        let text = src.slice(i + open, j)
        // `` `a` `` : one space on both sides is padding (CommonMark).
        if (text.length > 2 && text.startsWith(" ") && text.endsWith(" ") && text.trim()) {
          text = text.slice(1, -1)
        }
        if (!text) break
        return { node: { type: "code", text }, end: j + run }
      }
      j = src.indexOf("`", j + run)
    }
    return { node: null, end: i + open }
  }

  private tryOpen(i: number): { node: MarkupNode; end: number } | null {
    const src = this.src
    for (const m of MARKERS) {
      if (!src.startsWith(m.marker, i)) continue
      const after = src[i + m.marker.length]
      // An opener must be followed by content, not whitespace.
      if (isSpace(after)) continue
      if (m.marker === "_" && isWordChar(src[i - 1])) continue
      // Skip quickly when no closer exists at all.
      if (src.indexOf(m.marker, i + m.marker.length + 1) === -1) continue
      const inner = this.parseInner(i + m.marker.length, m)
      if (!inner.closed || inner.nodes.length === 0) continue
      return { node: { type: m.type, children: inner.nodes }, end: inner.end }
    }
    return null
  }
}

function backtickRun(s: string, i: number): number {
  let n = 0
  while (s[i + n] === "`") n++
  return n
}

function parseInline(content: string): MarkupNode[] {
  return new Parser(content).parse()
}

// Block starts. Keep the code rules in sync with the backend
// chatstore.codeMask (mentions and link previews skip code).
const FENCE_OPEN_RE = /^ {0,3}```([\w+#.-]{0,20})\s*$/
const FENCE_CLOSE_RE = /```\s*$/
const HEADING_RE = /^(#{1,3}) +(\S.*)$/
const QUOTE_RE = /^>(?: (.*))?$/
const BULLET_RE = /^\s{0,8}[-*] +(\S.*)$/
const ORDERED_RE = /^\s{0,8}(\d{1,9})[.)] +(\S.*)$/
const TABLE_DELIM_RE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/

/** Cells of a table row: split on unescaped pipes, outer pipes dropped. */
function splitRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith("|")) s = s.slice(1)
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1)
  const cells: string[] = []
  let cell = ""
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cell += "\\|"
      i++
    } else if (s[i] === "|") {
      cells.push(cell.trim())
      cell = ""
    } else {
      cell += s[i]
    }
  }
  cells.push(cell.trim())
  return cells
}

function cellAlign(delim: string): TableAlign {
  const d = delim.trim()
  const left = d.startsWith(":")
  const right = d.endsWith(":")
  if (left && right) return "center"
  if (right) return "right"
  if (left) return "left"
  return null
}

/** A table starting at lines[i] (header + delimiter row), or null. */
function tryTable(lines: string[], i: number): { node: MarkupNode; end: number } | null {
  const head = lines[i]
  const delim = lines[i + 1]
  if (delim === undefined || !head.includes("|") || !delim.includes("|")) return null
  if (!TABLE_DELIM_RE.test(delim)) return null
  const header = splitRow(head)
  const aligns = splitRow(delim)
  if (header.length !== aligns.length) return null
  const width = header.length
  const fit = (cells: string[]) =>
    Array.from({ length: width }, (_, k) => parseInline(cells[k] ?? ""))
  const rows: MarkupNode[][][] = []
  let j = i + 2
  while (j < lines.length && lines[j].includes("|") && lines[j].trim()) {
    rows.push(fit(splitRow(lines[j])))
    j++
  }
  return {
    node: { type: "table", align: aligns.map(cellAlign), header: fit(header), rows },
    end: j,
  }
}

/**
 * Splits content into block nodes; runs of ordinary lines (blank ones
 * included) go through the inline parser as one piece, so text without any
 * block renders exactly as plain inline markup. depth > 0: inside a quote
 * (no nested quotes).
 */
function parseBlocks(content: string, depth = 0): MarkupNode[] {
  const lines = content.split("\n")
  const out: MarkupNode[] = []
  let para: string[] = []
  const flush = () => {
    if (para.length) out.push(...parseInline(para.join("\n")))
    para = []
  }
  let i = 0
  while (i < lines.length) {
    const line = lines[i]

    const fence = FENCE_OPEN_RE.exec(line)
    if (fence) {
      // Runs to the closing fence, or to the end (cropped search snippets).
      const body: string[] = []
      let j = i + 1
      let closed = false
      for (; j < lines.length; j++) {
        if (FENCE_CLOSE_RE.test(lines[j])) {
          const before = lines[j].replace(FENCE_CLOSE_RE, "")
          if (before.trim()) body.push(before)
          closed = true
          break
        }
        body.push(lines[j])
      }
      flush()
      out.push({ type: "codeblock", lang: fence[1], text: body.join("\n") })
      i = closed ? j + 1 : j
      continue
    }

    const heading = HEADING_RE.exec(line)
    if (heading) {
      flush()
      out.push({
        type: "heading",
        level: heading[1].length as 1 | 2 | 3,
        children: parseInline(heading[2]),
      })
      i++
      continue
    }

    if (depth === 0 && QUOTE_RE.test(line)) {
      const body: string[] = []
      let m: RegExpExecArray | null
      while (i < lines.length && (m = QUOTE_RE.exec(lines[i]))) {
        body.push(m[1] ?? "")
        i++
      }
      flush()
      out.push({ type: "quote", children: parseBlocks(body.join("\n"), depth + 1) })
      continue
    }

    const bullet = BULLET_RE.exec(line)
    const ordered = bullet ? null : ORDERED_RE.exec(line)
    if (bullet || ordered) {
      const re = bullet ? BULLET_RE : ORDERED_RE
      const items: MarkupNode[][] = []
      let m: RegExpExecArray | null
      while (i < lines.length && (m = re.exec(lines[i]))) {
        items.push(parseInline(bullet ? m[1] : m[2]))
        i++
      }
      flush()
      out.push({
        type: "list",
        ordered: !bullet,
        start: ordered ? Number(ordered[1]) : 1,
        items,
      })
      continue
    }

    const table = tryTable(lines, i)
    if (table) {
      flush()
      out.push(table.node)
      i = table.end
      continue
    }

    para.push(line)
    i++
  }
  flush()
  return out
}

/** Parses message content into a node tree. */
export function parseMessage(content: string): MarkupNode[] {
  return parseBlocks(content)
}

const CODE_TOKEN_RE = new RegExp(`${EMOJI_TOKEN}|<@(&?)(${MENTION_ID})>`, "gu")

/**
 * Code text for display: tokens are literal in code, but the composer still
 * encodes picked mentions, so they show as "@Name" (emoji as ":shortcode:").
 */
export function codeToPlain(
  text: string,
  resolveMention?: (kind: "user" | "role", id: string) => string,
): string {
  return text.replace(CODE_TOKEN_RE, (_tok, shortcode, _id, amp, mentionId) => {
    if (shortcode) return `:${shortcode}:`
    const kind = amp ? "role" : "user"
    return `@${resolveMention?.(kind, mentionId) ?? mentionId}`
  })
}

/** Plain text of a node tree (reply previews, notifications, titles). */
export function markupToPlain(
  nodes: MarkupNode[],
  resolveMention?: (kind: "user" | "role", id: string) => string,
): string {
  let out = ""
  for (const n of nodes) {
    switch (n.type) {
      case "text":
        out += n.text
        break
      case "br":
        out += " "
        break
      case "link":
      case "highlight":
        out += n.text
        break
      case "emoji":
        out += `:${n.shortcode}:`
        break
      case "mention":
        out += `@${resolveMention?.(n.kind, n.id) ?? n.id}`
        break
      case "spoiler":
        out += "▒▒▒"
        break
      case "code":
        out += codeToPlain(n.text, resolveMention)
        break
      case "codeblock":
        out = joinBlock(out, codeToPlain(n.text, resolveMention).replace(/\s+/g, " "))
        break
      case "list":
        out = joinBlock(out, n.items.map((it) => markupToPlain(it, resolveMention)).join(" "))
        break
      case "table":
        out = joinBlock(
          out,
          [n.header, ...n.rows]
            .flat()
            .map((cell) => markupToPlain(cell, resolveMention))
            .filter(Boolean)
            .join(" "),
        )
        break
      case "quote":
      case "heading":
        out = joinBlock(out, markupToPlain(n.children, resolveMention))
        break
      default:
        out += markupToPlain(n.children, resolveMention)
    }
  }
  return out
}

/** Appends a block's plain text with a separating space. */
function joinBlock(out: string, block: string): string {
  if (!block) return out
  return out && !/\s$/.test(out) ? `${out} ${block}` : out + block
}

// Unicode emoji (pictographs, with variation selectors, ZWJ sequences, skin
// tones, keycaps and flags).
const UNICODE_EMOJI_RE =
  /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200D|\uFE0F|\u20E3|[#*0-9])+$/u

/** Max emoji count for the large "jumbo" rendering (as Discord). */
export const JUMBO_EMOJI_MAX = 27

/**
 * Number of emoji when a message consists only of emoji and whitespace,
 * otherwise 0. Used to render emoji-only messages larger.
 */
export function emojiOnlyCount(nodes: MarkupNode[]): number {
  let count = 0
  for (const n of nodes) {
    if (n.type === "emoji") {
      count++
    } else if (n.type === "br") {
      continue
    } else if (n.type === "text") {
      for (const part of n.text.split(/\s+/)) {
        if (!part) continue
        if (!UNICODE_EMOJI_RE.test(part) || /^[#*0-9]+$/.test(part)) return 0
        count += countGraphemes(part)
      }
    } else {
      return 0
    }
  }
  return count
}

// Intl.Segmenter is ES2022 (the tsconfig lib is older); every supported
// browser and Electron has it. The fallback overcounts ZWJ sequences.
type SegmenterCtor = new (
  locale: undefined,
  opts: { granularity: "grapheme" },
) => { segment(s: string): Iterable<unknown> }

function countGraphemes(s: string): number {
  const Segmenter = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter
  if (Segmenter) {
    return Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(s)).length
  }
  return Array.from(s).length
}

/** Search snippet markers (backend chatstore.HighlightPre/Post). */
export const HIGHLIGHT_PRE = "\u0001"
export const HIGHLIGHT_POST = "\u0002"

function stripMarkers(text: string): string {
  return text.split(HIGHLIGHT_PRE).join("").split(HIGHLIGHT_POST).join("")
}

/**
 * Turns search snippet markers into highlight nodes, after parsing (so the
 * markers never interact with formatting). A match may span formatting:
 * the open/closed state carries across nodes.
 */
export function applyHighlights(nodes: MarkupNode[]): MarkupNode[] {
  let open = false
  const walk = (list: MarkupNode[]): MarkupNode[] => {
    const out: MarkupNode[] = []
    for (const n of list) {
      if (n.type === "text") {
        let buf = ""
        const flush = () => {
          if (buf) out.push(open ? { type: "highlight", text: buf } : { type: "text", text: buf })
          buf = ""
        }
        for (const ch of n.text) {
          if (ch === HIGHLIGHT_PRE || ch === HIGHLIGHT_POST) {
            flush()
            open = ch === HIGHLIGHT_PRE
          } else {
            buf += ch
          }
        }
        flush()
      } else if (n.type === "link" || n.type === "code" || n.type === "codeblock") {
        // Links and code are not split; the marker state continues after them.
        const lastPre = n.text.lastIndexOf(HIGHLIGHT_PRE)
        const lastPost = n.text.lastIndexOf(HIGHLIGHT_POST)
        if (lastPre !== lastPost) open = lastPre > lastPost
        if (n.type === "link") {
          out.push({ type: "link", href: stripMarkers(n.href), text: stripMarkers(n.text) })
        } else {
          out.push({ ...n, text: stripMarkers(n.text) })
        }
      } else if (n.type === "maskedLink") {
        out.push({ ...n, href: stripMarkers(n.href), children: walk(n.children) })
      } else if (n.type === "list") {
        out.push({ ...n, items: n.items.map(walk) })
      } else if (n.type === "table") {
        out.push({ ...n, header: n.header.map(walk), rows: n.rows.map((r) => r.map(walk)) })
      } else if ("children" in n) {
        out.push({ ...n, children: walk(n.children) })
      } else {
        out.push(n)
      }
    }
    return out
  }
  return walk(nodes)
}
