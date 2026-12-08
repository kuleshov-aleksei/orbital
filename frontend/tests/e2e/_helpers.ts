import { expect } from "@playwright/test"
import type { APIRequestContext, BrowserContext, Locator, Page } from "@playwright/test"

// make screenshots-seed points the helpers at its throwaway backend.
const BACKEND_URL = process.env.SEED_BACKEND_URL ?? "http://127.0.0.1:8080"
const LIVEKIT_URL = "http://127.0.0.1:7880"

export const ADMIN_EMAIL = "admin@orbital-e2e.test"
export const ADMIN_NICKNAME = "E2EAdmin"
export const TEST_PASSWORD = "E2Epassw0rd!"

export interface TestUser {
  id: string
  nickname: string
  email: string
  password: string
  token: string
  role: string
  isGuest: boolean
  authProvider: string
}

interface AuthResponse {
  token: string
  user: {
    id: string
    nickname: string
    role: string
    email?: string
    is_guest?: boolean
    auth_provider?: string
    accepted_terms_at?: string | null
  }
}

function toTestUser(data: AuthResponse, email: string, password: string): TestUser {
  return {
    id: data.user.id,
    nickname: data.user.nickname,
    email: data.user.email || email,
    password,
    token: data.token,
    role: data.user.role || "user",
    isGuest: data.user.is_guest ?? false,
    authProvider: data.user.auth_provider || "password",
  }
}

async function login(
  request: APIRequestContext,
  login: string,
  password: string,
): Promise<TestUser | null> {
  const res = await request.post(`${BACKEND_URL}/api/auth/login`, {
    data: { login, password },
  })

  if (!res.ok()) {
    return null
  }

  const data = (await res.json()) as AuthResponse
  // Accounts made before the terms existed would otherwise get the
  // acceptance screen over the whole UI (TermsAcceptanceGate).
  if (!data.user.accepted_terms_at) {
    await request.post(`${BACKEND_URL}/api/auth/accept-terms`, {
      headers: { Authorization: `Bearer ${data.token}` },
    })
  }
  return toTestUser(data, login, password)
}

async function register(
  request: APIRequestContext,
  email: string,
  nickname: string,
  password: string,
): Promise<TestUser | null> {
  const res = await request.post(`${BACKEND_URL}/api/auth/register`, {
    data: { email, nickname, password, accepted_terms: true },
  })

  if (!res.ok()) {
    return null
  }

  const data = (await res.json()) as AuthResponse
  return toTestUser(data, email, password)
}

// The register endpoint stamps `role` into the JWT before the first-user
// super_admin promotion runs, so the register token never carries the admin
// role. Log back in to obtain a token for the owner (bypasses all RBAC checks).
export async function ensureAdmin(request: APIRequestContext): Promise<TestUser> {
  const registered = await register(request, ADMIN_EMAIL, ADMIN_NICKNAME, TEST_PASSWORD)
  if (registered) {
    const relogin = await login(request, ADMIN_EMAIL, TEST_PASSWORD)
    if (relogin) {
      return relogin
    }
    return registered
  }

  const existing = await login(request, ADMIN_EMAIL, TEST_PASSWORD)
  if (existing) {
    return existing
  }

  throw new Error("Failed to register or login as the E2E admin user")
}

export async function ensureUser(
  request: APIRequestContext,
  opts: { email: string; nickname: string; password?: string },
): Promise<TestUser> {
  const password = opts.password ?? TEST_PASSWORD

  const registered = await register(request, opts.email, opts.nickname, password)
  if (registered) {
    return registered
  }

  const existing = await login(request, opts.email, password)
  if (existing) {
    return existing
  }

  // Login by nickname as a fallback: nicknames are globally unique on the
  // backend, so a previously-registered user may share this nickname.
  const byNickname = await login(request, opts.nickname, password)
  if (byNickname && byNickname.email !== opts.email) {
    throw new Error(
      `Nickname "${opts.nickname}" is already taken by another account (${byNickname.email}). ` +
        `Test nicknames must be unique across the e2e run.`,
    )
  }

  throw new Error(
    `Failed to register or login test user ${opts.nickname} (${opts.email}). ` +
      `Try a fresh e2e database, or pick a unique nickname.`,
  )
}

export async function loginViaUi(page: Page, login: string, password: string) {
  await page.goto("/")
  await page.locator("#login").fill(login)
  await page.locator("#password").fill(password)
  await page.locator('form button[type="submit"]').click()
  await expect(page.getByTestId("welcome-view")).toBeVisible()
}

export function injectSession(
  context: BrowserContext,
  user: TestUser,
  opts: { tokenExpiresAt?: string } = {},
) {
  return setUserIdentity(context, {
    id: user.id,
    nickname: user.nickname,
    token: user.token,
    authProvider: user.authProvider,
    isGuest: user.isGuest,
    role: user.role,
    tokenExpiresAt: opts.tokenExpiresAt,
  })
}

// LiveKit answers unknown paths (e.g. GET /) with an HTTP 4xx, so any
// response proves the server is reachable; a connection error means it's down.
export async function assertLiveKitRunning(request: APIRequestContext) {
  let reachable = false
  try {
    const res = await request.get(`${LIVEKIT_URL}/`)
    reachable = res.status() >= 200 && res.status() < 500
  } catch {
    reachable = false
  }

  if (!reachable) {
    throw new Error(
      `LiveKit server is not reachable at ${LIVEKIT_URL}. Start it with:\n` +
        "  livekit-server --config ../livekit/livekit-dev.yaml",
    )
  }
}

export async function deleteRoom(request: APIRequestContext, roomId: string, token: string) {
  const res = await request.delete(`${BACKEND_URL}/api/rooms/${roomId}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok()) {
    throw new Error(`Failed to delete room: ${res.status()} ${await res.text()}`)
  }
}

export async function registerUser(
  request: APIRequestContext,
  email: string,
  nickname: string,
  password: string,
) {
  const user = await register(request, email, nickname, password)
  if (!user) {
    throw new Error(`Failed to register user: ${email}`)
  }
  return { token: user.token, user: { id: user.id, nickname: user.nickname } }
}

export async function guestLogin(request: APIRequestContext) {
  const res = await request.post(`${BACKEND_URL}/api/auth/guest`, {
    data: { accepted_terms: true },
  })

  if (!res.ok()) {
    throw new Error(`Failed to guest login: ${res.status()} ${await res.text()}`)
  }

  return (await res.json()) as AuthResponse
}

export async function loginUser(
  request: APIRequestContext,
  loginName: string,
  password: string,
): Promise<TestUser | null> {
  return login(request, loginName, password)
}

export async function createCategory(request: APIRequestContext, token: string, name: string) {
  const res = await request.post(`${BACKEND_URL}/api/categories`, {
    data: { name },
    headers: { Authorization: `Bearer ${token}` },
  })

  if (!res.ok()) {
    throw new Error(`Failed to create category: ${res.status()} ${await res.text()}`)
  }

  return (await res.json()) as { id: string; name: string }
}

export async function seedRoom(
  request: APIRequestContext,
  token: string,
  room: { name: string; category?: string; maxUsers?: number },
) {
  const res = await request.post(`${BACKEND_URL}/api/rooms`, {
    data: {
      name: room.name,
      category: room.category ?? "General",
      max_users: room.maxUsers ?? 10,
    },
    headers: { Authorization: `Bearer ${token}` },
  })

  if (!res.ok()) {
    throw new Error(`Failed to create room: ${res.status()} ${await res.text()}`)
  }

  return (await res.json()) as { id: string; name: string }
}

export async function setUserIdentity(
  context: BrowserContext,
  user: {
    id: string
    nickname: string
    token?: string
    authProvider?: string
    isGuest?: boolean
    role?: string
    tokenExpiresAt?: string
  },
) {
  await context.addInitScript(
    ({ id, nickname, token, authProvider, isGuest, role, tokenExpiresAt }) => {
      localStorage.setItem("orbital_user_id", id)
      localStorage.setItem("orbital_user_nickname", nickname)
      localStorage.setItem("orbital_has_completed_auth", "true")
      if (token) {
        localStorage.setItem("orbital_auth_token", token)
        localStorage.setItem("orbital_user_auth_provider", authProvider || "guest")
        localStorage.setItem("orbital_user_is_guest", isGuest ? "true" : "false")
        localStorage.setItem("orbital_user_role", role || "user")
      }
      if (tokenExpiresAt) {
        localStorage.setItem("orbital_token_expires_at", tokenExpiresAt)
      }
    },
    user,
  )
}
/**
 * Touch long press (useLongPress fires after 450 ms of a still finger).
 * Playwright has no long-press gesture, so this sends touch pointer events.
 * Aims near the top of tall targets (cards, messages) so it hits their text.
 */
export async function longPress(target: Locator) {
  const box = await target.boundingBox()
  if (!box) throw new Error("long press target is not visible")
  const init = {
    pointerType: "touch",
    button: 0,
    isPrimary: true,
    bubbles: true,
    clientX: box.x + box.width / 2,
    clientY: box.y + Math.min(box.height / 2, 14),
  }
  await target.dispatchEvent("pointerdown", init)
  await target.page().waitForTimeout(600)
  await target.dispatchEvent("pointerup", init)
}

/**
 * A one-finger touch drag on `target`, started at its centre. Playwright's mouse
 * sends `pointerType: "mouse"`, which touch-only gestures (lightbox swipes) ignore,
 * so this sends touch pointer events. Offsets are relative to the start point, and
 * each step can be checked before the next, e.g. mid-drag positions:
 *
 *   const drag = await touchDrag(stage)
 *   await drag.down()
 *   await drag.move(-200, 0, 10) // ten moves, as a finger would
 *   await drag.up()
 */
export async function touchDrag(target: Locator, pointerId = 7) {
  const box = await target.boundingBox()
  if (!box) throw new Error("touch drag target is not visible")
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  let at = { dx: 0, dy: 0 }
  const send = (type: string) =>
    target.dispatchEvent(type, {
      pointerId,
      pointerType: "touch",
      button: 0,
      isPrimary: true,
      bubbles: true,
      clientX: start.x + at.dx,
      clientY: start.y + at.dy,
    })
  return {
    /** The target's box when the drag was set up. */
    box,
    down: () => send("pointerdown"),
    /** Moves to (dx, dy) from the start in `steps` even moves. */
    async move(dx: number, dy = 0, steps = 1) {
      const from = at
      for (let i = 1; i <= steps; i++) {
        at = { dx: from.dx + ((dx - from.dx) * i) / steps, dy: from.dy + ((dy - from.dy) * i) / steps }
        await send("pointermove")
      }
    },
    up: () => send("pointerup"),
  }
}

export interface SwipeOptions {
  /** Vertical drift (px) during the swipe. */
  dy?: number
  /** Pointer moves sent along the way. */
  steps?: number
  /**
   * Pause (ms) between the last move and lifting the finger. Over ~80 ms the
   * release counts as a stopped finger, not a flick (`chatSwipe.ts`), so the
   * distance alone decides; 0 makes a fast flick.
   */
  holdMs?: number
}

/** A complete one-finger swipe of `dx` px from the centre of `target`. */
export async function swipe(target: Locator, dx: number, opts: SwipeOptions = {}) {
  const drag = await touchDrag(target)
  await drag.down()
  await drag.move(dx, opts.dy ?? 0, opts.steps ?? 8)
  if (opts.holdMs) await target.page().waitForTimeout(opts.holdMs)
  await drag.up()
}

/**
 * Mobile: swipes a text message to the left to reply to it. `distance` past
 * the trigger (64 px) replies; pass less to check that a short drag doesn't.
 */
export async function swipeToReply(message: Locator, distance = 120) {
  await swipe(message, -distance, { holdMs: 120 })
}

/**
 * Mobile: swipes the open text channel to the right, back to the channel list.
 * Starts on the message list. The default drag covers most of the screen and
 * closes the channel; pass `{ fraction: 0.15 }` to check that it snaps back.
 */
export async function swipeBack(page: Page, opts: { fraction?: number; flick?: boolean } = {}) {
  const list = page.getByTestId("text-message-list")
  const box = await list.boundingBox()
  if (!box) throw new Error("text message list is not visible")
  const dx = box.width * (opts.fraction ?? 0.45)
  await swipe(list, dx, { holdMs: opts.flick ? 0 : 120 })
  // Closing animates for 200 ms before the channel list takes over.
  await page.waitForTimeout(300)
}

/** Signs in through the form on the mobile layout (it lands on the room list). */
export async function loginMobile(page: Page, login: string, password = TEST_PASSWORD) {
  await page.goto("/")
  await page.locator("#login").fill(login)
  await page.locator("#password").fill(password)
  await page.locator('form button[type="submit"]').click()
}
