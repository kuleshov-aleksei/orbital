import { test, expect } from "@playwright/test"
import { ADMIN_EMAIL, deleteRoom, ensureAdmin, loginMobile, seedRoom } from "./_helpers"

/**
 * A voice join that can't reach LiveKit must leave the call controls usable:
 * the bottom bar (mute, leave) stays clickable while only the media area is
 * inert. Regression: the whole call view was pointer-events-none, so the
 * mobile bar looked alive but ignored every tap.
 */
test.describe("failed voice join on mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test("call controls stay usable and Leave works", async ({ page, request }) => {
    const admin = await ensureAdmin(request)
    const room = await seedRoom(request, admin.token, { name: "Voice Down Room" })

    // LiveKit unreachable: signal sockets refused, HTTP fallbacks aborted.
    await page.routeWebSocket(/\/rtc/, (ws) => {
      void ws.close({ code: 1006, reason: "unreachable" }).catch(() => {})
    })
    await page.route(/\/rtc\//, (route) => route.abort("connectionrefused"))

    try {
      await loginMobile(page, ADMIN_EMAIL)
      const card = page.getByTestId(`sidebar-room-${room.id}`).locator("visible=true")
      await expect(card).toBeVisible()
      await card.click()

      await expect(page.getByTestId("voice-connection-failed")).toBeVisible({ timeout: 40_000 })

      const controls = page.getByTestId("audio-controls")
      const mute = controls.getByTestId("mic-mute-button")
      const before = await mute.getAttribute("title")
      // A tap that reached the button flips it (the intent is kept in the store).
      await mute.click()
      await expect(mute).not.toHaveAttribute("title", before ?? "")

      await controls.getByTitle("Leave Room").click()
      await expect(page.getByTestId("voice-call-view")).toBeHidden()
    } finally {
      await deleteRoom(request, room.id, admin.token)
    }
  })
})
