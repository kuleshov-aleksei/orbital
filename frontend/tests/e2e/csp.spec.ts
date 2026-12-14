import { test, expect } from "@playwright/test"

// 1x1 transparent PNG.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
)

// The strict media policy (services/csp.ts) is added once /api/config is
// known: images and media only from the app, its backend, object storage and
// the GIF providers' CDNs. Theme CSS relies on it (docs/specs/THEMES.md).
test.describe("content security policy", () => {
  test("blocks images from other hosts, allows the GIF CDNs", async ({ page }) => {
    await page.route("https://static.klipy.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "image/png", body: PIXEL }),
    )
    await page.route("https://example.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "image/png", body: PIXEL }),
    )

    await page.goto("/")
    await expect(page.locator("meta#orbital-strict-csp")).toHaveCount(1)

    const result = await page.evaluate(async () => {
      const blocked: string[] = []
      document.addEventListener("securitypolicyviolation", (e) => blocked.push(e.blockedURI))
      const load = (src: string) =>
        new Promise<boolean>((resolve) => {
          const img = new Image()
          img.onload = () => resolve(img.naturalWidth > 0)
          img.onerror = () => resolve(false)
          img.src = src
        })
      // A theme-style url() in CSS goes through img-src too.
      const style = document.createElement("style")
      style.textContent = "body { background-image: url(https://example.com/track.png) }"
      document.head.appendChild(style)
      void getComputedStyle(document.body).backgroundImage
      const external = await load("https://example.com/pixel.png")
      const gif = await load("https://static.klipy.com/ii/e2e/pixel.png")
      style.remove()
      return { external, gif, blocked }
    })

    expect(result.external).toBe(false)
    expect(result.gif).toBe(true)
    expect(result.blocked).toContain("https://example.com/pixel.png")
    expect(result.blocked.some((u) => u.includes("klipy.com"))).toBe(false)
  })
})
