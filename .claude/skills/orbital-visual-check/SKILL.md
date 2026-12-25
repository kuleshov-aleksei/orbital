---
name: orbital-visual-check
description: Use to see a UI or CSS change in the real app — seeded demo server, a small Playwright script, screenshots you read back. For theme, layout and styling bugs, and anything the user reports with a screenshot.
---

# Orbital Visual Check

## When to use

- Styling, layout, theme or CSS changes; a bug report with a screenshot; "it looks wrong / does nothing" reports.
- Not for logic that unit or e2e tests already cover. This complements `orbital-verify`, it does not replace it.

## Start the demo server

- `make screenshots-seed` with `run_in_background: true` (log to a file). It needs Meilisearch (`make meili-up` runs automatically) and reads `.env`, so S3/Garage works when `make garage-up` is running.
- It runs next to the user's `make dev` (own Vite cache). Ports: frontend **:3090**, backend **:8090**.
- Wait without a foreground sleep: `curl -s -o /dev/null -w "%{http_code}" --retry 90 --retry-connrefused --retry-all-errors --retry-delay 2 http://127.0.0.1:3090/`. The script exits 1 and prints the frontend log if the frontend can't start.
- Accounts: `AdminUser` (Administrator) or `user1..7@test.com`, password `P@ssword123`. The seed prints the key for the superadmin console (`/superadmin`). Seeded: categories, voice rooms, text rooms `general-chat` and `hill-valley-1955`, messages, avatars, roles, and two approved bots owned by `AdminUser` with one message each in `general-chat`: `HowLongToBeat` (official: checkmark badge) and `Dice Goblin` (plain BOT badge).

## Script template

Keep scripts in a scratch folder inside the repo (`./scratchdir/orb-visual-<topic>/`), and require Playwright by absolute path (Node resolves modules from the script's folder):

```js
// ./scratchdir/orb-visual-<topic>/shot.cjs
// run: node ./scratchdir/orb-visual-<topic>/shot.cjs <tag> [theme-id]   e.g. `before classic-95`
const { chromium } = require("/home/encamy/github/orbital/frontend/node_modules/@playwright/test")
const OUT = __dirname
const TAG = process.argv[2] || "shot"
const THEME = process.argv[3] || "default"
;(async () => {
  const browser = await chromium.launch()
  // deviceScaleFactor 2 makes 1px borders and bevels readable in clips.
  const page = await browser.newPage({ viewport: { width: 1400, height: 850 }, deviceScaleFactor: 2 })
  page.on("console", (m) => { if (m.type() === "error" && !/unload/.test(m.text())) console.log("console:", m.text()) })
  await page.goto("http://127.0.0.1:3090/")
  await page.evaluate((id) => localStorage.setItem("orbital_theme_v2",
    JSON.stringify({ v: 2, active: { kind: "builtin", id }, drafts: [] })), THEME)
  await page.reload()
  await page.locator("#login").fill("user1@test.com")
  await page.locator("#password").fill("P@ssword123")
  await page.locator('form button[type="submit"]').click()
  await page.getByTestId("welcome-view").waitFor()
  await page.getByText("general-chat").first().click()
  await page.getByTestId("text-composer").waitFor()
  await page.screenshot({ path: `${OUT}/${TAG}-chat.png`, scale: "css" })                // full window
  await page.screenshot({ path: `${OUT}/${TAG}-header.png`, clip: { x: 500, y: 0, width: 900, height: 260 } })
  await browser.close()
})().catch((e) => { console.error(e); process.exit(1) })
```

Then read the PNGs with the Read tool and say what you see. Take the same shot before and after a fix when you can (`node shot.cjs before vgui-olive`, fix, `node shot.cjs after vgui-olive`).

## Recipes

- **Switch theme**: pass the id as the second argument of the template. Ids are in `frontend/src/services/theme/builtins.ts` (`default`, `classic-95` (light), `vgui-olive`, …). Check at least Default and one light theme for colour work.
- **Settings / theme editor**: `getByTitle("Settings").first()` → `getByRole("button", { name: "Appearance" }).first()` → `theme-new`; upload with `getByTestId("theme-background-file").setInputFiles(path)`; `theme-editor-apply`; close with `getByLabel("Close settings")`.
- **Useful test ids**: `channel-notify-button`, `text-search-input`, `text-composer`, `settings-close`, `welcome-view`. Voice room: click its name (e.g. `ARC Gaiders`), or `room-card-<id>`. Room order can change, so rejoin by id, not by position.
- **Voice calls with a microphone** (needs the dev LiveKit): the mic only fails in headless Chromium without the fake-device flags. Launch with them and grant the permission:

  ```js
  const browser = await chromium.launch({ args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream", // beeps; add the next flag for real sound
    "--use-file-for-fake-audio-capture=/abs/path/speech.wav", // 16-bit PCM WAV, loops
  ] })
  const ctx = await browser.newContext({ permissions: ["microphone"] })
  ```
  For two people in a call, launch two browsers (the WAV applies to the whole browser) and log in as different users.
- **Why does it look like that**: `getComputedStyle(el)` values and CSS variables (`getPropertyValue("--orb-accent")`), and the rules that match an element:

  ```js
  await page.evaluate(() => {
    const e = document.activeElement, out = []
    const walk = (rules, ctx) => { for (const r of rules) {
      if (r.cssRules && !r.selectorText) walk(r.cssRules, ctx + "@" + (r.name ?? "?"))
      else if (r.selectorText) { try { if (e.matches(r.selectorText)) out.push(ctx + " " + r.cssText.slice(0, 160)) } catch {} } } }
    for (const s of document.styleSheets) { try { walk(s.cssRules, "") } catch {} }
    return out.join("\n")
  })
  ```
  Layer names in the output (`@base`, `@utilities`) show who wins: unlayered theme CSS beats any layer.
- **Simulate failures**: `page.route(urlOrRegex, (r) => r.abort())`. Simulate stylesheet reordering: move `document.head` `<style>` elements to the end.

## Pitfalls

- `page.route` does not see the request after a redirect: block the first URL (e.g. `/api/themes/assets/<id>`, not the S3 URL it redirects to).
- `transition-colors` also animates `outline-color`: wait (or disable transitions) before reading computed colours.
- Escape can leave the current channel; close menus by clicking elsewhere (`page.mouse.click(x, y)`).
- Never stop or restart the user's `make dev` (port 3000) — only your own background tasks.

## Cleanup

- Stop the demo server's background task (TaskStop); its trap deletes the work folder, database and Meilisearch index.
- Delete the scratch folder: `find "./scratchdir/orb-visual-<topic>" -mindepth 1 -delete && rmdir "./scratchdir/orb-visual-<topic>"` (never `rm $VAR/*`).
- Confirm `ss -ltnp | grep -E ':(3090|8090)\b'` prints nothing.

## Report

Say which views, themes and window sizes you checked and which you did not (mobile layout, Electron, Firefox are not covered by this workflow).
