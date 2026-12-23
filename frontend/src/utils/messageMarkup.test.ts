import { describe, expect, it } from "vitest"
import {
  applyHighlights,
  codeToPlain,
  emojiOnlyCount,
  markupToPlain,
  parseMessage,
  type MarkupNode,
} from "./messageMarkup"

/** Compact form for assertions: text as-is, containers as type(children). */
function show(nodes: MarkupNode[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case "text":
          return n.text
        case "br":
          return "⏎"
        case "link":
          return `link(${n.href})`
        case "emoji":
          return `emoji(${n.shortcode})`
        case "mention":
          return `${n.kind}(${n.id})`
        case "highlight":
          return `[${n.text}]`
        case "code":
          return `code(${n.text})`
        case "codeblock":
          return `codeblock[${n.lang}](${n.text})`
        case "maskedLink":
          return `masked[${n.href}](${show(n.children)})`
        case "heading":
          return `h${n.level}(${show(n.children)})`
        case "list":
          return `${n.ordered ? `ol${n.start}` : "ul"}(${n.items.map(show).join(";")})`
        case "table":
          return `table[${n.align.join(",")}](${[n.header, ...n.rows]
            .map((row) => row.map(show).join("|"))
            .join(";")})`
        default:
          return `${n.type}(${show(n.children)})`
      }
    })
    .join("")
}

const EMOJI_ID = "0b6e6c1e-8a0f-4f3e-9b9a-2b1f6f2e3c4d"

// Limit of the speed tests. Generous, so a busy machine doesn't fail them:
// exponential backtracking on their inputs would take far longer than this.
const SLOW_MS = 5000

describe("parseMessage", () => {
  it.each([
    ["plain text", "plain text"],
    ["**bold** and *it* and _it_", "bold(bold) and italic(it) and italic(it)"],
    ["~~gone~~ ||secret||", "strike(gone) spoiler(secret)"],
    ["**bold *italic***", "bold(bold italic(italic))"],
    ["***both***", "bold(italic(both))"],
    ["||**loud** secret||", "spoiler(bold(loud) secret)"],
    ["snake_case_name stays", "snake_case_name stays"],
    ["2 * 3 * 4", "2 * 3 * 4"],
    ["**unclosed", "**unclosed"],
    ["** spaced **", "** spaced **"],
    ["\\*not italic\\*", "*not italic*"],
    ["a\\\\b", "a\\b"],
    ["line one\nline two", "line one⏎line two"],
    ["see https://example.com/a?b=1.", "see link(https://example.com/a?b=1)."],
    ["(https://example.com)", "(link(https://example.com))"],
    ["**https://x.io**", "bold(link(https://x.io))"],
    ["no preview <https://x.io/a> here", "no preview link(https://x.io/a) here"],
    ["javascript:alert(1)", "javascript:alert(1)"],
    [`hi <:wave:${EMOJI_ID}>!`, "hi emoji(wave)!"],
    ["<@user_1> and <@&mods>", "user(user_1) and role(mods)"],
    ["<b>html</b>", "<b>html</b>"],
  ])("%s", (input, expected) => {
    expect(show(parseMessage(input))).toBe(expected)
  })

  it("never produces links for non-http schemes", () => {
    const nodes = parseMessage("ftp://a data:text/html,x javascript://x")
    expect(nodes.every((n) => n.type !== "link")).toBe(true)
  })

  it("handles long adversarial input quickly", () => {
    const input = "*_~|".repeat(500)
    const start = performance.now()
    parseMessage(input)
    expect(performance.now() - start).toBeLessThan(SLOW_MS)
  }, 30_000)

  it("does not backtrack exponentially on openers that never close", () => {
    // Every marker opens (followed by content) and none closes (preceded by
    // a space): 30 repeats took seconds before the parse results were memoised.
    for (const unit of ["*a ", "_a ", "**a ", "~~a ||b *c _d "]) {
      const input = unit.repeat(Math.floor(2000 / unit.length))
      const start = performance.now()
      parseMessage(input)
      expect(performance.now() - start).toBeLessThan(SLOW_MS)
    }
    const literal = "*a ".repeat(600)
    expect(show(parseMessage(literal))).toBe(literal)
  }, 30_000)
})

describe("markupToPlain", () => {
  it("flattens formatting and hides spoilers", () => {
    const nodes = parseMessage(`**hi** ||secret|| <:wave:${EMOJI_ID}> <@u1>`)
    expect(markupToPlain(nodes, (_, id) => (id === "u1" ? "Alice" : id))).toBe(
      "hi ▒▒▒ :wave: @Alice",
    )
  })
})

describe("emojiOnlyCount", () => {
  it.each([
    ["😀", 1],
    ["😀 🎉👍🏽", 3],
    [`<:wave:${EMOJI_ID}> 🎉`, 2],
    ["👨‍👩‍👧", 1],
    ["🇫🇷", 1],
    ["hi 😀", 0],
    ["**😀**", 0],
    ["123", 0],
    ["", 0],
  ])("%s -> %d", (input, expected) => {
    expect(emojiOnlyCount(parseMessage(input))).toBe(expected)
  })
})

describe("applyHighlights", () => {
  it("splits search markers into highlight nodes across formatting", () => {
    const nodes = applyHighlights(
      parseMessage("say \u0001hel\u0002lo **bo\u0001ld\u0002** \u0001x"),
    )
    expect(nodes).toEqual([
      { type: "text", text: "say " },
      { type: "highlight", text: "hel" },
      { type: "text", text: "lo " },
      {
        type: "bold",
        children: [
          { type: "text", text: "bo" },
          { type: "highlight", text: "ld" },
        ],
      },
      { type: "text", text: " " },
      { type: "highlight", text: "x" },
    ])
  })

  it("strips markers from links", () => {
    const nodes = applyHighlights(parseMessage("see https://x.io/\u0001doc\u0002 ok"))
    expect(markupToPlain(nodes)).toBe("see https://x.io/doc ok")
    const link = nodes.find((n) => n.type === "link")
    expect(link && link.type === "link" && link.href).toBe("https://x.io/doc")
  })
})

describe("mention tokens with real ids", () => {
  it("parses padded base64 user ids", () => {
    expect(parseMessage("hi <@qkUrdzLDoqslx8EEy2cM7Q==>!")).toEqual([
      { type: "text", text: "hi " },
      { type: "mention", kind: "user", id: "qkUrdzLDoqslx8EEy2cM7Q==" },
      { type: "text", text: "!" },
    ])
  })
})

describe("markdown blocks and code", () => {
  it.each([
    ["`a **b** <https://x.io>`", "code(a **b** <https://x.io>)"],
    ["``has ` tick``", "code(has ` tick)"],
    ["` padded `", "code(padded)"],
    ["un`closed", "un`closed"],
    ["**bold `co*de`**", "bold(bold code(co*de))"],
    ["\\`not code\\`", "`not code`"],
    ["[site](https://x.io/a)", "masked[https://x.io/a](site)"],
    ["[**big** site](https://x.io)", "masked[https://x.io](bold(big) site)"],
    ["[wiki](https://w.org/Foo_(bar))", "masked[https://w.org/Foo_(bar)](wiki)"],
    ["[https://evil.io](https://good.io)", "masked[https://good.io](https://evil.io)"],
    ["[x](javascript:alert(1))", "[x](javascript:alert(1))"],
    ["[x](data:text/html,hi)", "[x](data:text/html,hi)"],
    ["```js\nconst a = **1**\n```", "codeblock[js](const a = **1**)"],
    ["```\nnever closed\n**x**", "codeblock[](never closed⏎**x**)".replace("⏎", "\n")],
    ["```\nfoo()```", "codeblock[](foo())"],
    ["```inline```", "code(inline)"],
    ["# Title\nbody", "h1(Title)body"],
    ["### *small*", "h3(italic(small))"],
    ["#hashtag", "#hashtag"],
    ["####  too deep", "####  too deep"],
    ["> quoted **text**\n> more\nafter", "quote(quoted bold(text)⏎more)after"],
    ["> - in list", "quote(ul(in list))"],
    ["> > nested", "quote(> nested)"],
    [">_>", ">_>"],
    ["- one\n- **two**\n* three", "ul(one;bold(two);three)"],
    ["3. c\n4) d", "ol3(c;d)"],
    ["- a\n1. b", "ul(a)ol1(b)"],
    ["intro\n- a\nouter", "introul(a)outer"],
    ["2 * 3 * 4", "2 * 3 * 4"],
    ["\\- not a list", "- not a list"],
    ["1\\. not a list", "1. not a list"],
    ["-5 degrees", "-5 degrees"],
    ["| a | b |\n|:--|--:|\n| 1 | **2** |\n| only |", "table[left,right](a|b;1|bold(2);only|)"],
    ["a | b\n--- | :-:\nx | y | z", "table[,center](a|b;x|y)"],
    ["a \\| b | c\n-|-", "table[,](a | b|c)"],
    ["||spoiler||\n||more||", "spoiler(spoiler)⏎spoiler(more)"],
    ["text\n---", "text⏎---"],
  ])("%s", (input, expected) => {
    expect(show(parseMessage(input))).toBe(expected)
  })

  it("keeps plain multi-line text exactly as the inline parser does", () => {
    expect(show(parseMessage("a\n\n**b**\nc"))).toBe("a⏎⏎bold(b)⏎c")
  })

  it("shows tokens inside code as names", () => {
    const text = `<@qkUrdzLDoqslx8EEy2cM7Q==> <@&mods> <:wave:${EMOJI_ID}>`
    expect(show(parseMessage(`\`${text}\``))).toBe(`code(${text})`)
    expect(codeToPlain(text, (kind, id) => (kind === "user" ? "Alice" : id))).toBe(
      "@Alice @mods :wave:",
    )
  })

  it("flattens blocks to plain text with spaces between them", () => {
    const nodes = parseMessage("# Hi\n- a\n- b\n> q\n```\ncode\n```\n|x|y|\n|-|-|\n|1|2|")
    expect(markupToPlain(nodes)).toBe("Hi a b q code x y 1 2")
    expect(markupToPlain(parseMessage("see [docs](https://x.io) `x`"))).toBe("see docs x")
  })

  it("strips search markers from code and walks lists and tables", () => {
    const nodes = applyHighlights(
      parseMessage("`a\u0001b\u0002c`\n- \u0001item\u0002\n|h|\n|-|\n|\u0001cell\u0002|"),
    )
    expect(show(nodes)).toBe("code(abc)ul([item])table[](h;[cell])")
  })

  it("handles long adversarial block input quickly", () => {
    for (const unit of ["`a ", "[a](", "> - ", "|a|\n", "```\n", "``x` "]) {
      const input = unit.repeat(Math.floor(2000 / unit.length))
      const start = performance.now()
      parseMessage(input)
      expect(performance.now() - start).toBeLessThan(SLOW_MS)
    }
  }, 30_000)
})
