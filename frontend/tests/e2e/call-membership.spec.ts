import { test, expect } from "@playwright/test"
import type { APIRequestContext, Browser, Page } from "@playwright/test"
import {
  assertLiveKitRunning,
  deleteRoom,
  ensureAdmin,
  ensureUser,
  injectSession,
  seedRoom,
} from "./_helpers"
import type { TestUser } from "./_helpers"

// Every way out of a call, seen from both sides (src/services/callMembership.ts).

const BACKEND_URL = "http://127.0.0.1:8080"
const SPEAK = 1 << 10
const MIC_TITLE = { muted: "Unmute (M)", unmuted: "Mute (M)" }

// Fail on the step that is stuck, not at the end of the test.
test.use({ actionTimeout: 10_000 })

let admin: TestUser

test.beforeAll(async ({ request }) => {
  await assertLiveKitRunning(request)
  admin = await ensureAdmin(request)
})

// Other specs start from a server without rooms.
const rooms: string[] = []

async function createRoom(request: APIRequestContext, name: string) {
  const room = await seedRoom(request, admin.token, { name })
  rooms.push(room.id)
  return room
}

test.afterEach(async ({ request }) => {
  for (const id of rooms.splice(0)) await deleteRoom(request, id, admin.token)
})

/** Every test has its own users: a user is in one call at a time. */
const user = (request: APIRequestContext, name: string) =>
  ensureUser(request, { email: `${name.toLowerCase()}@call-e2e.test`, nickname: name })

interface RoomSockets {
  /** Room sockets that are open now. */
  open: Set<number>
  /** Room sockets opened so far. */
  total: number
  /** Drops the pings of the current socket, like a link that died unnoticed. */
  silence: () => void
}

/** Opens the app signed in as `user` and watches its room sockets. */
async function openApp(browser: Browser, user: TestUser) {
  const context = await browser.newContext({ permissions: ["microphone"] })
  await injectSession(context, user)
  const page = await context.newPage()
  const silent = new Set<number>()
  const sockets: RoomSockets = {
    open: new Set(),
    total: 0,
    silence: () => silent.add(sockets.total),
  }
  await page.routeWebSocket(/\/ws\/[^/?]+/, (ws) => {
    const id = ++sockets.total
    sockets.open.add(id)
    const server = ws.connectToServer()
    ws.onMessage((message) => {
      if (silent.has(id) && String(message).includes('"type":"ping"')) return
      server.send(message)
    })
    ws.onClose((code, reason) => {
      sockets.open.delete(id)
      void server.close({ code, reason })
    })
  })
  await page.goto("/")
  return { context, page, sockets }
}

async function join(page: Page, roomId: string) {
  // Near the top: further down are the members, who open their profile.
  await page.getByTestId(`sidebar-room-${roomId}`).click({ position: { x: 80, y: 16 } })
  await expect(page.getByTestId("voice-call-view")).toBeVisible()
  await expect(page.getByText("Connecting to voice server...")).toBeHidden({ timeout: 15000 })
}

/** The member as the sidebar lists them under their room. */
const member = (page: Page, user: TestUser) => page.getByTestId(`room-user-${user.id}`)

const micButton = (page: Page) => page.getByTestId("audio-controls").getByTestId("mic-mute-button")

const asAdmin = () => ({ Authorization: `Bearer ${admin.token}` })

async function denySpeak(request: APIRequestContext, roomId: string) {
  const res = await request.put(`${BACKEND_URL}/api/rooms/${roomId}/overwrites/role/everyone`, {
    headers: asAdmin(),
    data: { allow: 0, deny: SPEAK },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
}

async function leave(page: Page) {
  // The button's own wiring is covered elsewhere; this is the same handler.
  await page.getByTestId("audio-controls").getByTitle(/leave/i).click()
  await expect(page.getByTestId("voice-call-view")).toBeHidden()
}

/** Calls into the running app where the UI path would only add noise. */
const signOut = (page: Page) =>
  page.evaluate(() => {
    const app = (document.querySelector("#app") as any).__vue_app__
    return app.config.globalProperties.$pinia._s.get("user").logout()
  })

const navigate = (page: Page, path: string) =>
  page.evaluate((to) => {
    const app = (document.querySelector("#app") as any).__vue_app__
    return app.config.globalProperties.$router.push(to).then(() => undefined)
  }, path)

test("a kicked user is told why and does not come back", async ({ browser, request }) => {
  const room = await createRoom(request, "Call kick")
  const alice = await user(request, "KickAlice")
  const bob = await user(request, "KickBob")
  const a = await openApp(browser, alice)
  const b = await openApp(browser, bob)
  await join(a.page, room.id)
  await join(b.page, room.id)
  await expect(member(a.page, bob)).toBeVisible()

  const res = await request.post(`${BACKEND_URL}/api/rooms/${room.id}/kick/${bob.id}`, {
    headers: asAdmin(),
  })
  expect(res.ok()).toBeTruthy()

  await expect(b.page.getByText("You were removed from the call.")).toBeVisible()
  await expect(b.page.getByTestId("voice-call-view")).toBeHidden()
  await expect.poll(() => b.sockets.open.size).toBe(0)

  // A network change makes every socket that still should be there reconnect.
  await b.context.setOffline(true)
  await b.context.setOffline(false)
  await b.page.waitForTimeout(3000)
  expect(b.sockets.total).toBe(1)
  await expect(member(a.page, bob)).toBeHidden()

  await a.context.close()
  await b.context.close()
})

test("a dropout keeps the call open and rejoins", async ({ browser, request }) => {
  test.setTimeout(100_000) // waits for the server's 30 s ping timeout
  const room = await createRoom(request, "Call dropout")
  const alice = await user(request, "DropAlice")
  const bob = await user(request, "DropBob")
  const a = await openApp(browser, alice)
  const b = await openApp(browser, bob)
  await join(a.page, room.id)
  await join(b.page, room.id)
  await micButton(b.page).click()
  await expect(micButton(b.page)).toHaveAttribute("title", MIC_TITLE.muted)

  b.sockets.silence()
  await expect.poll(() => b.sockets.total, { timeout: 60_000 }).toBe(2)

  await expect(b.page.getByTestId("voice-call-view")).toBeVisible()
  await expect(member(a.page, bob)).toBeVisible()
  await expect(micButton(b.page)).toHaveAttribute("title", MIC_TITLE.muted)
  const members = await request.get(`${BACKEND_URL}/api/rooms/${room.id}/users`, {
    headers: asAdmin(),
  })
  const bobNow = ((await members.json()) as Array<{ id: string; is_muted: boolean }>).find(
    (u) => u.id === bob.id,
  )
  expect(bobNow?.is_muted).toBe(true)

  await a.context.close()
  await b.context.close()
})

test("signing out leaves the call at once", async ({ browser, request }) => {
  const room = await createRoom(request, "Call sign-out")
  const alice = await user(request, "OutAlice")
  const carol = await user(request, "OutCarol")
  const a = await openApp(browser, alice)
  const c = await openApp(browser, carol)
  await join(a.page, room.id)
  await join(c.page, room.id)
  await expect(member(a.page, carol)).toBeVisible()

  await signOut(c.page)
  await expect(member(a.page, carol)).toBeHidden({ timeout: 5000 })
  await expect.poll(() => c.sockets.open.size).toBe(0)

  await c.page.locator("#login").fill(carol.email)
  await c.page.locator("#password").fill(carol.password)
  await c.page.locator('form button[type="submit"]').click()
  await expect(c.page.getByTestId("welcome-view")).toBeVisible()
  await expect(c.page.getByTestId("voice-call-view")).toBeHidden()

  await a.context.close()
  await c.context.close()
})

test("opening the admin panel and coming back stays in the call", async ({ browser, request }) => {
  const room = await createRoom(request, "Call admin")
  const { context, page, sockets } = await openApp(browser, admin)
  await join(page, room.id)

  await navigate(page, "/admin")
  await expect(page).toHaveURL(/\/admin/)
  await expect(page.getByTestId("voice-call-view")).toBeHidden()
  await navigate(page, "/")
  await expect(page.getByTestId("voice-call-view")).toBeVisible()
  // The room socket belongs to the call, not to the page showing it.
  expect(sockets.open.size).toBe(1)
  expect(sockets.total).toBe(1)

  await context.close()
})

test("mute outlives the call, a room's own mute does not", async ({ browser, request }) => {
  const open = await createRoom(request, "Call open")
  const listenOnly = await createRoom(request, "Call listen only")
  await denySpeak(request, listenOnly.id)
  const { context, page } = await openApp(browser, await user(request, "MuteBob"))

  // The room mutes; the next one doesn't.
  await join(page, listenOnly.id)
  await expect(micButton(page)).not.toHaveAttribute("title", MIC_TITLE.unmuted)
  await join(page, open.id)
  await expect(micButton(page)).toHaveAttribute("title", MIC_TITLE.unmuted)

  // The user mutes; that stays through any room, leaving included.
  await micButton(page).click()
  await join(page, listenOnly.id)
  await leave(page)
  await join(page, open.id)
  await expect(micButton(page)).toHaveAttribute("title", MIC_TITLE.muted)

  await context.close()
})
