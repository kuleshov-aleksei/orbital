import { readFileSync } from "fs"
import { resolve } from "path"
import { describe, expect, it } from "vitest"
import { precacheFromBundle, renderServiceWorker, type BundleItem } from "./swBuild"

describe("precacheFromBundle", () => {
  it("lists index.html, the entry chunks with their imports and CSS, but not lazy chunks", () => {
    const bundle: Record<string, BundleItem> = {
      "assets/index-AbCd1234.js": {
        type: "chunk",
        fileName: "assets/index-AbCd1234.js",
        isEntry: true,
        imports: ["assets/vendor-livekit-Zz9_x-01.js"],
        viteMetadata: { importedCss: new Set(["assets/index-Qw3rTy00.css"]) },
      },
      "assets/vendor-livekit-Zz9_x-01.js": {
        type: "chunk",
        fileName: "assets/vendor-livekit-Zz9_x-01.js",
        // a cycle back to the entry must not loop
        imports: ["assets/index-AbCd1234.js"],
      },
      "assets/AdminPanel-LazY0000.js": { type: "chunk", fileName: "assets/AdminPanel-LazY0000.js" },
      "index.html": { type: "asset", fileName: "index.html" },
    }
    expect(precacheFromBundle(bundle)).toEqual([
      "/assets/index-AbCd1234.js",
      "/assets/index-Qw3rTy00.css",
      "/assets/vendor-livekit-Zz9_x-01.js",
      "/index.html",
    ])
  })
})

describe("renderServiceWorker", () => {
  it("fills in the real template", () => {
    const template = readFileSync(resolve(__dirname, "../../sw/sw.template.js"), "utf8")
    const out = renderServiceWorker(template, "1.2.3-abc", [
      "/index.html",
      "/assets/index-AbCd1234.js",
    ])
    expect(out).toContain('const VERSION = "1.2.3-abc"')
    expect(out).toContain('const PRECACHE = ["/index.html","/assets/index-AbCd1234.js"]')
    expect(out).not.toMatch(/__SW_VERSION__|__PRECACHE__/)
    // still valid JavaScript
    expect(() => new Function(out)).not.toThrow()
  })
})
