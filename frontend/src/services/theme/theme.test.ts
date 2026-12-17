import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { TOKENS } from "./tokens"
import { HOOKS } from "./hooks"
import {
  autoId,
  BUILTIN_FAMILIES,
  BUILTIN_THEMES,
  builtinCards,
  familyOf,
  resolveBuiltin,
  type BuiltinFamily,
  type BuiltinTheme,
} from "./builtins"
import {
  checkCss,
  cssAssetIds,
  cssExternalUrls,
  isColor,
  isGradient,
  normalizeCss,
  parseTheme,
  ThemeParseError,
} from "./parse"
import { resolveTokens, themeVariables } from "./resolve"
import { CONTRAST_PAIRS, contrastRatio, parseRgba } from "./contrast"
import { backgroundCss, backgroundImageUrl, variablesCss } from "./apply"
import { BUILTIN_BACKGROUNDS, largerThanBaseQuery } from "./backgrounds"
import {
  GRADIENT_LOCATE,
  HIGHLIGHT,
  HIGHLIGHT_ALT,
  HOOK_SPECIMEN,
  SPECIMEN_IDS,
  SPECIMEN_STAND_INS,
  TOKEN_SPECIMEN,
  highlightFor,
  withTokenHighlight,
  type SpecimenId,
} from "./specimens"

const SRC = join(__dirname, "..", "..")
const ASSET = "0f8fad5b-d9cb-469f-a165-70867728950e"

describe("tokens", () => {
  it("style.css defaults match tokens.ts", () => {
    const css = readFileSync(join(SRC, "style.css"), "utf8")
    for (const t of TOKENS) {
      const m = new RegExp(`--orb-${t.name}:\\s*([^;]+);`).exec(css)
      expect(m, `--orb-${t.name} missing from style.css`).not.toBeNull()
      expect(m![1].trim()).toBe(t.default)
      expect(css, `no utility for ${t.name}`).toMatch(new RegExp(`--orb-${t.name}\\)`))
    }
  })
})

describe("hooks", () => {
  const vueFiles = new Map<string, string>()
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (p.endsWith(".vue")) vueFiles.set(p.slice(SRC.length + 1), readFileSync(p, "utf8"))
    }
  }
  walk(SRC)

  // The editor's specimens are mocks that carry every hook on purpose; they
  // don't count as the app using one.
  const SPECIMEN_DIR = join("components", "themes", "specimens")

  it("every documented hook is used by a component", () => {
    const all = [...vueFiles]
      .filter(([file]) => !file.startsWith(SPECIMEN_DIR))
      .map(([, src]) => src)
      .join("\n")
    for (const hook of HOOKS) {
      expect(all, `${hook.name} is not used`).toMatch(new RegExp(`["'\\s]${hook.name}[\\s"']`))
    }
  })

  // Menus are what themes restyle most (XP-style blue highlight, etc.): a
  // menu without the hooks ignores the theme. ActionSheet rows get the item
  // hook through `actionSheetRow`.
  it("menus and their items carry orb-menu and orb-menu-item", () => {
    for (const [file, src] of vueFiles) {
      const template = /<template>[\s\S]*<\/template>/.exec(src)?.[0] ?? ""
      if (/role="(menu|listbox)"/.test(template)) {
        expect(template, `${file}: role=menu/listbox without orb-menu`).toMatch(
          /["'\s]orb-menu[\s"']/,
        )
      }
      if (/role="(menuitem|menuitemradio|menuitemcheckbox|option)"/.test(template)) {
        expect(src, `${file}: menu items without orb-menu-item`).toMatch(
          /["'\s]orb-menu-item[\s"']|actionSheetRow/,
        )
      }
    }
  })

  // On/off state as a hook attribute: present when on, absent when off.
  // `:data-checked="x"` would render data-checked="false" and match both.
  it("switches carry orb-switch and a data-checked that is absent when off", () => {
    for (const [file, src] of vueFiles) {
      const template = /<template>[\s\S]*<\/template>/.exec(src)?.[0] ?? ""
      if (!/role="switch"/.test(template)) continue
      expect(template, `${file}: role=switch without orb-switch`).toMatch(/["'\s]orb-switch[\s"']/)
      expect(template, `${file}: switch without data-checked`).toMatch(
        /:data-checked="[^"]*\|\| undefined"/,
      )
    }
  })
})

describe("specimens (where is this used?)", () => {
  const specimenSource = (id: SpecimenId) => {
    const name = `Specimen${id[0].toUpperCase()}${id.slice(1)}.vue`
    // The whole file: class lists may sit in the script (Tailwind reads both).
    const src = readFileSync(join(SRC, "components", "themes", "specimens", name), "utf8")
    // Plus the real components it shows (SettingsButton carries its own hooks).
    const imported = [...src.matchAll(/from "@\/(components\/[^"]+\.vue)"/g)].map((m) =>
      readFileSync(join(SRC, m[1]), "utf8"),
    )
    return [src, ...imported].join("\n")
  }
  const usesToken = (src: string, token: string) =>
    new RegExp(`(theme-|--orb-)${token}(?![\\w-])`).test(src)
  const usesHook = (src: string, hook: string) =>
    new RegExp(`["'\\s]${SPECIMEN_STAND_INS[hook] ?? hook}[\\s"']`).test(src)

  it("every token's specimen uses it", () => {
    for (const t of TOKENS) {
      const id = TOKEN_SPECIMEN[t.name]
      expect(usesToken(specimenSource(id), t.name), `${t.name} not in specimen ${id}`).toBe(true)
    }
  })

  it("every hook has a specimen that carries it", () => {
    expect(Object.keys(HOOK_SPECIMEN).sort()).toEqual(HOOKS.map((h) => h.name).sort())
    for (const hook of HOOKS) {
      const id = HOOK_SPECIMEN[hook.name]
      expect(usesHook(specimenSource(id), hook.name), `${hook.name} not in specimen ${id}`).toBe(
        true,
      )
    }
  })

  it("every gradient slot's specimen carries its hooks", () => {
    for (const [slot, { hooks, specimen }] of Object.entries(GRADIENT_LOCATE)) {
      for (const hook of hooks) {
        expect(usesHook(specimenSource(specimen), hook), `${slot}: ${hook}`).toBe(true)
      }
    }
  })

  it("never puts a stand-in's real hook in a specimen", () => {
    for (const id of SPECIMEN_IDS) {
      for (const hook of Object.keys(SPECIMEN_STAND_INS)) {
        expect(new RegExp(`["'\\s]${hook}[\\s"']`).test(specimenSource(id)), `${id}: ${hook}`).toBe(
          false,
        )
      }
    }
  })

  it("picks a highlight that differs from the token", () => {
    expect(highlightFor(null)).toBe(HIGHLIGHT)
    expect(highlightFor([79, 70, 229, 1])).toBe(HIGHLIGHT)
    expect(highlightFor([255, 0, 212, 1])).toBe(HIGHLIGHT_ALT)
    expect(highlightFor([236, 72, 153, 1])).toBe(HIGHLIGHT_ALT)
  })

  it("highlights one token without touching the theme", () => {
    const theme = parseTheme({ schema: 1, name: "T", base: "dark", tokens: { accent: "#123456" } })
    const lit = withTokenHighlight(theme, "bg-secondary", HIGHLIGHT)
    expect(lit.tokens["bg-secondary"]).toBe(HIGHLIGHT)
    expect(lit.tokens.accent).toBe("#123456")
    expect(theme.tokens["bg-secondary"]).toBeUndefined()
    // An unset token that follows it follows the highlight too.
    expect(resolveTokens(lit)["bg-elevated"]).toBe(HIGHLIGHT)
  })
})

describe("colors and gradients", () => {
  it("accepts CSS colors without nested functions", () => {
    for (const c of [
      "#fff",
      "#11223344",
      "rgb(1 2 3)",
      "rgba(1, 2, 3, 0.5)",
      "hsl(120deg 50% 50%)",
      "oklch(0.7 0.1 200)",
      "transparent",
    ]) {
      expect(isColor(c), c).toBe(true)
    }
    for (const c of [
      "red",
      "url(x)",
      "rgb(var(--x))",
      "#ggg",
      "rgb(1 2 3); color: red",
      "expression(1)",
      "rgb(1,2,3) url(x)",
    ]) {
      expect(isColor(c), c).toBe(false)
    }
  })

  it("accepts gradients built from colors and stops only", () => {
    expect(isGradient("linear-gradient(135deg, #1e3a8a 0%, #9d174d 100%)")).toBe(true)
    expect(
      isGradient("radial-gradient(circle at top left, rgba(0,0,0,0.5), transparent 70%)"),
    ).toBe(true)
    expect(
      isGradient("linear-gradient(90deg, #000 0%, #fff 100%), linear-gradient(red, blue)"),
    ).toBe(false)
    expect(isGradient("linear-gradient(90deg, #000, url(https://x.test/a.png))")).toBe(false)
    expect(isGradient("linear-gradient(90deg, #000, var(--orb-accent))")).toBe(false)
    expect(isGradient("url(a.png)")).toBe(false)
    expect(isGradient("linear-gradient(90deg, #000 0%, #fff 100%")).toBe(false)
  })
})

describe("custom CSS", () => {
  it("decodes escapes and comments before checking", () => {
    expect(normalizeCss("u\\72l(x)")).toBe("url(x)")
    expect(normalizeCss("ur/* */l(x)")).toBe("ur l(x)")
    expect(normalizeCss("@IM\\50 ORT 'x'")).toBe("@import 'x'")
  })

  it("rejects external URLs, @import, @font-face and friends", () => {
    const bad = [
      "body { background: url(http://evil.test/p.png) }",
      "body { background: u\\72l(http://evil.test/p.png) }",
      "body { background: url('//evil.test/p.png') }",
      "body { background: url(data:image/png;base64,AAAA) }",
      "@import 'https://evil.test/x.css';",
      "@\\69mport 'x';",
      "@font-face { font-family: x; src: url(/api/themes/assets/" + ASSET + ") }",
      "body { background: image-set('a.png' 1x) }",
      "body { behavior: url(x.htc) }",
      "a { -moz-binding: url(x) }",
      "body { background: url(/api/avatars/x) }",
      "</style><script>",
      "input[name=password]::after { content: attr(value) }",
      "input::after { content: \\61ttr(value) }",
      "input::after { content: ATTR(value) }",
      ":root input { --v: attr(value type(<length>)) }",
    ]
    for (const css of bad) expect(checkCss(css).length, css).toBeGreaterThan(0)
  })

  it("allows theme assets and plain CSS", () => {
    const css = `.orb-app { background: url("/api/themes/assets/${ASSET}") center / cover; }
.orb-message[data-mention] { box-shadow: inset 3px 0 var(--orb-accent); }`
    expect(checkCss(css)).toEqual([])
    expect(cssAssetIds(css)).toEqual([ASSET])
  })

  it("allows https URLs in drafts and lists them for copying", () => {
    const css = ".orb-app { background: url(https://cdn.example.org/a.png?x=1) }"
    expect(checkCss(css)).toEqual([])
    expect(cssExternalUrls(css)).toEqual(["https://cdn.example.org/a.png?x=1"])
  })
})

describe("parseTheme", () => {
  it("keeps valid fields and drops unknown ones", () => {
    const t = parseTheme({
      schema: 1,
      name: "  Mine ",
      base: "light",
      tokens: { accent: "#ff0000", nonsense: "#000" },
      gradients: { header: "linear-gradient(90deg, #000 0%, #fff 100%)", bogus: "x" },
      radius: "square",
      fonts: { sans: "classic" },
      extra: 1,
    })
    expect(t).toEqual({
      schema: 1,
      name: "Mine",
      base: "light",
      tokens: { accent: "#ff0000" },
      gradients: { header: "linear-gradient(90deg, #000 0%, #fff 100%)" },
      radius: "square",
      fonts: { sans: "classic" },
    })
  })

  it("rejects bad values", () => {
    expect(() => parseTheme({ schema: 2, name: "x", tokens: {} })).toThrow(ThemeParseError)
    expect(() => parseTheme({ schema: 1, tokens: {} })).toThrow(/name/)
    expect(() => parseTheme({ schema: 1, name: "x", tokens: { accent: "url(x)" } })).toThrow(
      /accent/,
    )
    expect(() => parseTheme({ schema: 1, name: "x", tokens: {}, css: "@import 'x';" })).toThrow(
      /@import/,
    )
    expect(() =>
      parseTheme({ schema: 1, name: "x", tokens: {}, background: { asset: "../etc" } }),
    ).toThrow(/background/)
    expect(() =>
      parseTheme({ schema: 1, name: "x", tokens: {}, fonts: { sans: "Comic Sans" } }),
    ).toThrow(/fonts/)
  })

  it("every built-in theme is valid", () => {
    for (const b of BUILTIN_THEMES) expect(() => parseTheme(b.theme), b.id).not.toThrow()
  })

  it.each([
    "classic-xp",
    "android-archive",
    ...BUILTIN_THEMES.filter((b) => b.family === "terminal").map((b) => b.id),
  ])("%s sets every token and passes the editor's contrast checks", (id) => {
    const theme = BUILTIN_THEMES.find((b) => b.id === id)!.theme
    expect(Object.keys(theme.tokens).sort()).toEqual(TOKENS.map((t) => t.name).sort())
    const t = resolveTokens(theme)
    for (const p of CONTRAST_PAIRS) {
      const ratio = contrastRatio(parseRgba(t[p.fg])!, parseRgba(t[p.bg])!)
      expect(ratio, `${p.fg} on ${p.bg}`).toBeGreaterThanOrEqual(p.min)
    }
  })
})

// Problems in a family list (empty when consistent); run on the real list
// and on fixtures.
function familyProblems(
  themes: readonly BuiltinTheme[],
  families: readonly BuiltinFamily[],
): string[] {
  const out: string[] = []
  const ids = new Set(themes.map((t) => t.id))
  if (ids.size !== themes.length) out.push("duplicate built-in ids")
  const listed = new Map<string, number>()
  for (const f of families) {
    if (ids.has(f.id) && !f.variants.includes(f.id)) out.push(`${f.id}: family id is another theme`)
    if (!f.variants.length) out.push(`${f.id}: no variants`)
    for (const id of f.variants) {
      listed.set(id, (listed.get(id) ?? 0) + 1)
      const t = themes.find((b) => b.id === id)
      if (!t) out.push(`${f.id}: unknown variant ${id}`)
      else if (t.family !== f.id) out.push(`${id}: family is ${t.family}, listed in ${f.id}`)
      else if (!t.variant) out.push(`${id}: no variant label`)
    }
    if (f.auto) {
      if (ids.has(autoId(f))) out.push(`${autoId(f)}: Auto id is a theme id`)
      for (const base of ["light", "dark"] as const) {
        const id = f.auto[base]
        if (!f.variants.includes(id)) out.push(`${f.id}: Auto ${base} ${id} is not a variant`)
        else if (themes.find((b) => b.id === id)?.theme.base !== base)
          out.push(`${f.id}: Auto ${base} ${id} has another base`)
      }
    }
  }
  for (const t of themes) {
    if (t.family && listed.get(t.id) !== 1) out.push(`${t.id}: not listed once in ${t.family}`)
  }
  return out
}

describe("theme families (variants)", () => {
  const member = (id: string, family: string, variant: string, base: "light" | "dark") => ({
    id,
    family,
    variant,
    theme: { schema: 1 as const, name: `Box ${variant}`, base, tokens: {} },
  })
  const single = (id: string) => ({
    id,
    theme: { schema: 1 as const, name: id, base: "dark" as const, tokens: {} },
  })
  const themes: BuiltinTheme[] = [
    single("plain"),
    member("box-dark", "box", "Dark", "dark"),
    single("other"),
    member("box-light", "box", "Light", "light"),
    member("box-nord", "box", "Nord", "dark"),
  ]
  const families: BuiltinFamily[] = [
    {
      id: "box",
      name: "Box",
      description: "Boxes",
      variants: ["box-dark", "box-light", "box-nord"],
      auto: { light: "box-light", dark: "box-dark" },
    },
  ]

  it("the built-in families are consistent", () => {
    expect(familyProblems(BUILTIN_THEMES, BUILTIN_FAMILIES)).toEqual([])
    expect(familyProblems(themes, families)).toEqual([])
  })

  it("reports a broken family", () => {
    const broken: BuiltinFamily[] = [
      {
        ...families[0],
        variants: ["box-dark", "box-nord", "plain"],
        auto: { light: "box-nord", dark: "box-dark" },
      },
    ]
    expect(familyProblems(themes, broken)).toEqual([
      "plain: family is undefined, listed in box",
      "box: Auto light box-nord has another base",
      "box-light: not listed once in box",
    ])
  })

  it("groups a family into one card at its first member's place", () => {
    const cards = builtinCards(themes, families)
    expect(
      cards.map((c) => (c.kind === "single" ? c.builtin.id : `family:${c.family.id}`)),
    ).toEqual(["plain", "family:box", "other"])
    const box = cards[1]
    expect(box.kind === "family" && box.members.map((m) => m.id)).toEqual([
      "box-dark",
      "box-light",
      "box-nord",
    ])
  })

  it("resolves Auto by the system setting", () => {
    expect(resolveBuiltin("box-auto", true, themes, families)?.id).toBe("box-dark")
    expect(resolveBuiltin("box-auto", false, themes, families)?.id).toBe("box-light")
    expect(resolveBuiltin("box-nord", false, themes, families)?.id).toBe("box-nord")
    expect(resolveBuiltin("nope-auto", true, themes, families)).toBeUndefined()
    expect(familyOf("box-auto", families)?.id).toBe("box")
    expect(familyOf("box-nord", families)?.id).toBe("box")
    expect(familyOf("plain", families)).toBeUndefined()
  })
})

describe("resolveTokens", () => {
  it("fills every token and derives the ones a theme leaves out", () => {
    const t = resolveTokens({
      schema: 1,
      name: "x",
      base: "dark",
      tokens: { "bg-secondary": "#123456", accent: "#ff0000" },
    })
    expect(Object.keys(t).sort()).toEqual(TOKENS.map((x) => x.name).sort())
    expect(t["bg-elevated"]).toBe("#123456")
    expect(t.focus).toBe("#ff0000")
    expect(t.selection).toContain("#ff0000")
  })

  it("uses readable status colors on light themes", () => {
    const t = resolveTokens({ schema: 1, name: "x", base: "light", tokens: {} })
    expect(t.danger).toBe("#b91c1c")
  })

  it("emits radii, fonts and gradients", () => {
    const vars = themeVariables(BUILTIN_THEMES.find((b) => b.id === "classic-95")!.theme)
    expect(vars["--radius-lg"]).toBe("0px")
    expect(vars["--orb-font-sans"]).toContain("Tahoma")
    expect(vars["--orb-gradient-header"]).toContain("linear-gradient")
    expect(vars["--orb-gradient-app"]).toBe("none")
  })
})

describe("apply", () => {
  it("makes surfaces see-through over a background image", () => {
    const css = variablesCss({
      schema: 1,
      name: "x",
      base: "dark",
      tokens: { "bg-primary": "#101010" },
      background: {
        asset: ASSET,
        fit: "cover",
        position: "center",
        blur: 4,
        dim: 0.3,
        surface_opacity: 0.8,
      },
    })
    expect(css).toContain("--orb-bg-primary:color-mix(in srgb, #101010 80%, transparent);")
    expect(css).toContain("color-scheme:dark")
    // Menus, popovers and dialogs float over the app: they keep opaque
    // surfaces, and the settings window an opaque base under its image.
    const floating = css.slice(
      css.indexOf(
        ".orb-menu,.orb-popover,.orb-tooltip,.orb-toast,.orb-modal-backdrop>*,.orb-cover{",
      ),
    )
    expect(floating).toMatch(/^[^}]*--orb-bg-primary:#101010;/)
    expect(floating).toMatch(/^[^}]*--orb-bg-secondary:[^;c]+;/)
    expect(css).toContain(".orb-settings{background-color:#101010;}")
  })

  it("leaves surfaces alone when they stay opaque", () => {
    const theme = { schema: 1, name: "x", base: "dark", tokens: {} } as const
    for (const background of [
      undefined,
      { asset: ASSET, fit: "cover", position: "center", blur: 0, dim: 0, surface_opacity: 1 },
    ] as const) {
      const css = variablesCss({ ...theme, background })
      expect(css).toContain("--orb-bg-primary:#111827;")
      expect(css).not.toContain(".orb-menu")
      expect(css).not.toContain(".orb-settings")
    }
  })

  it("draws the background from the theme asset only", () => {
    const css = backgroundCss({
      asset: ASSET,
      fit: "tile",
      position: "top",
      blur: 0,
      dim: 0.5,
      surface_opacity: 1,
    })
    expect(css).toContain(`url("/api/themes/assets/${ASSET}")`)
    expect(css).toContain("background-repeat:repeat")
    expect(css).not.toContain("filter")
    // Settings carry their own copy, so the editor shows the image.
    expect(css).toContain(".orb-app::before{")
    expect(css).toContain(".orb-settings::before{")
    expect(css.match(/url\(/g)).toHaveLength(2)
    expect(css).not.toContain("orientation")
  })

  it("swaps in an uploaded portrait image on tall windows", () => {
    const PORTRAIT = "8a1d2e3f-4b5c-4d6e-9f70-81a2b3c4d5e6"
    const bg = { fit: "cover", position: "center", blur: 0, dim: 0, surface_opacity: 0.75 } as const
    const theme = parseTheme({
      schema: 1,
      name: "x",
      tokens: {},
      background: { ...bg, asset: ASSET, portrait_asset: PORTRAIT },
    })
    expect(theme.background?.portrait_asset).toBe(PORTRAIT)
    const css = backgroundCss(theme.background!)
    const media = css.slice(css.indexOf("@media (orientation:portrait){"))
    expect(media).not.toBe(css)
    expect(media.match(new RegExp(`url\\("/api/themes/assets/${PORTRAIT}"\\)`, "g"))).toHaveLength(
      2,
    )
    // The landscape image is the default outside the query.
    expect(css.slice(0, css.indexOf("@media"))).toContain(`/api/themes/assets/${ASSET}`)

    // Optional: absent or empty stays absent.
    for (const portrait_asset of [undefined, ""]) {
      const t = parseTheme({
        schema: 1,
        name: "x",
        tokens: {},
        background: { ...bg, asset: ASSET, portrait_asset },
      })
      expect(t.background).not.toHaveProperty("portrait_asset")
    }
    for (const portrait_asset of ["builtin:android-archive", "../etc", 5]) {
      expect(() =>
        parseTheme({
          schema: 1,
          name: "x",
          tokens: {},
          background: { ...bg, asset: ASSET, portrait_asset },
        }),
      ).toThrow(/portrait_asset/)
    }
  })

  it("draws a built-in background from the bundle, tall variant in portrait", () => {
    const bg = { fit: "cover", position: "center", blur: 0, dim: 0, surface_opacity: 0.75 } as const
    const theme = parseTheme({
      schema: 1,
      name: "x",
      tokens: {},
      background: { ...bg, asset: "builtin:android-archive" },
    })
    expect(theme.background?.asset).toBe("builtin:android-archive")
    expect(() =>
      parseTheme({
        schema: 1,
        name: "x",
        tokens: {},
        background: { ...bg, asset: "builtin:nope" },
      }),
    ).toThrow(/background/)
    expect(() =>
      parseTheme({
        schema: 1,
        name: "x",
        tokens: {},
        background: { ...bg, asset: "builtin:constructor" },
      }),
    ).toThrow(/background/)

    const css = backgroundCss(theme.background!)
    const { landscape, portrait } = BUILTIN_BACKGROUNDS["android-archive"]
    expect(css).not.toContain("/api/themes/assets/")
    expect(css).toContain(`.orb-app::before{content:"";`)
    expect(css.match(new RegExp(`url\\("${landscape}"\\)`, "g"))).toHaveLength(2)
    const media = css.slice(css.indexOf("@media (orientation:portrait){"))
    expect(media).toContain(`.orb-app::before{background-image:`)
    expect(media).toContain(`.orb-settings::before{background-image:`)
    expect(media.match(new RegExp(`url\\("${portrait}"\\)`, "g"))).toHaveLength(2)
    expect(backgroundImageUrl(ASSET)).toBe(`/api/themes/assets/${ASSET}`)

    // Sharper copies come after (so they win) inside "bigger than 1080p" queries.
    const { large } = BUILTIN_BACKGROUNDS["android-archive"]
    for (const [orientation, url] of [
      ["landscape", large!.landscape],
      ["portrait", large!.portrait!],
    ] as const) {
      const block = `@media ${largerThanBaseQuery(orientation)}{`
      const at = css.indexOf(block)
      expect(at, orientation).toBeGreaterThan(css.indexOf("@media (orientation:portrait){"))
      const body = css.slice(at, css.indexOf("}}", at))
      expect(body.match(new RegExp(`url\\("${url}"\\)`, "g")), orientation).toHaveLength(2)
    }
  })

  it("uses the sharper copy only when a window outgrows the base image", () => {
    // Evaluates the generated query list for a window (CSS px) and pixel ratio.
    const matches = (orientation: "landscape" | "portrait", w: number, h: number, dpr: number) =>
      largerThanBaseQuery(orientation)
        .split(",")
        .some((clause) => {
          const o = /orientation:(\w+)/.exec(clause)![1]
          const minW = Number(/min-width:(\d+)px/.exec(clause)?.[1] ?? 0)
          const minH = Number(/min-height:(\d+)px/.exec(clause)?.[1] ?? 0)
          const res = Number(/min-resolution:([\d.]+)dppx/.exec(clause)?.[1] ?? 1)
          const actual = w >= h ? "landscape" : "portrait"
          return o === actual && w >= minW && h >= minH && dpr >= res
        })
    expect(matches("landscape", 1920, 1080, 1)).toBe(false)
    expect(matches("landscape", 1366, 768, 1)).toBe(false)
    expect(matches("landscape", 1280, 720, 1.5)).toBe(false)
    expect(matches("landscape", 2560, 1440, 1)).toBe(true)
    expect(matches("landscape", 1440, 900, 2)).toBe(true)
    expect(matches("landscape", 1600, 1200, 1)).toBe(true)
    expect(matches("portrait", 390, 844, 3)).toBe(true)
    expect(matches("portrait", 360, 640, 1.5)).toBe(false)
  })

  it("bundles every built-in background image", () => {
    for (const [name, b] of Object.entries(BUILTIN_BACKGROUNDS)) {
      const paths = [b.landscape, b.portrait, b.large?.landscape, b.large?.portrait]
      for (const path of paths.filter(Boolean) as string[]) {
        expect(path, name).toMatch(/^\/assets\/themes\//)
        expect(statSync(join(SRC, "..", "public", path)).isFile(), path).toBe(true)
      }
    }
  })
})

describe("contrast", () => {
  it("parses computed colors", () => {
    expect(parseRgba("rgb(255, 0, 0)")).toEqual([255, 0, 0, 1])
    expect(parseRgba("rgba(0, 0, 0, 0.5)")).toEqual([0, 0, 0, 0.5])
    expect(parseRgba("color(srgb 1 0.5 0 / 0.25)")).toEqual([255, 128, 0, 0.25])
    expect(parseRgba("#0f08")).toEqual([0, 255, 0, 0x88 / 255])
    expect(parseRgba("oklch(0.5 0.1 100)")).toBeNull()
  })

  it("computes WCAG ratios", () => {
    expect(contrastRatio([0, 0, 0, 1], [255, 255, 255, 1])).toBeCloseTo(21, 0)
    expect(contrastRatio([255, 255, 255, 1], [255, 255, 255, 1])).toBeCloseTo(1, 5)
  })
})
