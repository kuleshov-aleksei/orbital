import { test, expect, type APIRequestContext } from "@playwright/test"
import { TEST_PASSWORD, deleteRoom, ensureAdmin, ensureUser, loginViaUi } from "./_helpers"

const BACKEND_URL = "http://127.0.0.1:8080"

async function createRoom(request: APIRequestContext, token: string, name: string, type: string) {
  const res = await request.post(`${BACKEND_URL}/api/rooms`, {
    data: { name, type, max_users: 10 },
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
  return (await res.json()) as { id: string }
}

test("switching channel while an emoji is looked up never sends to the new one", async ({
  page,
  request,
}) => {
  const health = await (await request.get(`${BACKEND_URL}/api/health`)).text()
  test.skip(!health.includes('"text_channels":"ok"'), "text channels are off (make meili-up)")
  const admin = await ensureAdmin(request)
  const stamp = Date.now().toString(36)
  const from = await createRoom(request, admin.token, `from-${stamp}`, "text")
  const to = await createRoom(request, admin.token, `to-${stamp}`, "text")
  try {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(/\/api\/emojis\?.*shortcodes=/, async (route) => {
      await held
      await route.continue()
    })
    await loginViaUi(page, admin.email, TEST_PASSWORD)
    await page.getByTestId(`sidebar-room-${from.id}`).click()
    const composer = page.getByTestId("text-composer")
    const text = `for the first channel :nosuch${stamp}:`
    // The lookup starts while typing; sending waits for it.
    const lookup = page.waitForRequest(/\/api\/emojis\?.*shortcodes=/)
    await composer.fill(text)
    await lookup
    await page.getByTestId("send-button").click()

    await page.getByTestId(`sidebar-room-${to.id}`).click()
    await expect(page.getByTestId("text-channel-title")).toHaveText(`to-${stamp}`)
    await composer.fill("draft of the second channel")
    const answered = page.waitForResponse(/\/api\/emojis\?.*shortcodes=/)
    release()
    await answered
    await page.waitForTimeout(500) // the held send finishes

    // The second channel keeps its draft and sends only its own text.
    await expect(composer).toHaveValue("draft of the second channel")
    await page.getByTestId("send-button").click()
    await expect(page.getByTestId("text-message")).toHaveCount(1)
    await expect(page.getByTestId("text-message")).toContainText("draft of the second channel")

    // The first one still holds the unsent text.
    await page.getByTestId(`sidebar-room-${from.id}`).click()
    await expect(composer).toHaveValue(text)
    await expect(page.getByTestId("text-message")).toHaveCount(0)
  } finally {
    await deleteRoom(request, from.id, admin.token)
    await deleteRoom(request, to.id, admin.token)
  }
})

test("a new room order reaches the other members at once", async ({ page, request }) => {
  const admin = await ensureAdmin(request)
  const member = await ensureUser(request, {
    email: "order-member@orbital-e2e.test",
    nickname: "OrderMember",
  })
  const stamp = Date.now().toString(36)
  const a = await createRoom(request, admin.token, `order-a-${stamp}`, "voice")
  const b = await createRoom(request, admin.token, `order-b-${stamp}`, "voice")
  const reorder = async (orders: Record<string, number>) => {
    const res = await request.put(`${BACKEND_URL}/api/rooms/order`, {
      data: { orders },
      headers: { Authorization: `Bearer ${admin.token}` },
    })
    expect(res.ok(), await res.text()).toBeTruthy()
  }
  const isAbove = async (first: string, second: string) => {
    const top = await page.getByTestId(`sidebar-room-${first}`).boundingBox()
    const bottom = await page.getByTestId(`sidebar-room-${second}`).boundingBox()
    return !!top && !!bottom && top.y < bottom.y
  }
  try {
    await reorder({ [a.id]: 1001, [b.id]: 1002 })
    await loginViaUi(page, member.email, TEST_PASSWORD)
    await expect.poll(() => isAbove(a.id, b.id)).toBe(true)

    await reorder({ [a.id]: 1002, [b.id]: 1001 })
    await expect.poll(() => isAbove(b.id, a.id)).toBe(true)
  } finally {
    await deleteRoom(request, a.id, admin.token)
    await deleteRoom(request, b.id, admin.token)
  }
})
