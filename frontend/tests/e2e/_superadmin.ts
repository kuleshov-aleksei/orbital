import type { APIRequestContext } from "@playwright/test"

/** The key the e2e backend runs with (playwright.config.ts). */
export const E2E_SUPERADMIN_KEY = "orbsa_playwright-0123456789-0123456789"

const ROLE_NAME = "Administrators"
const ADMINISTRATOR = 1 << 0

export const superadminAuth = (key: string) => ({ Authorization: `Superadmin ${key}` })

/** Gives a user a role with every permission, above all other roles. Safe to repeat. */
export async function grantAdministrator(
  request: APIRequestContext,
  backendUrl: string,
  userId: string,
  key: string,
): Promise<void> {
  const base = `${backendUrl}/api/superadmin`
  const headers = superadminAuth(key)
  const listed = await request.get(`${base}/roles`, { headers })
  if (!listed.ok()) {
    throw new Error(`Superadmin key refused (${listed.status()}): set SUPERADMIN_KEY`)
  }
  const { roles, user_roles } = (await listed.json()) as {
    roles: Array<{ id: string; name: string }>
    user_roles: Record<string, string[]>
  }
  let role = roles.find((r) => r.name === ROLE_NAME)
  if (!role) {
    const created = await request.post(`${base}/roles`, {
      headers,
      data: { name: ROLE_NAME, permissions: ADMINISTRATOR },
    })
    role = (await created.json()) as { id: string; name: string }
    await request.put(`${base}/roles/order`, { headers, data: { positions: { [role.id]: 1000 } } })
  }
  const held = user_roles[userId] ?? []
  if (held.includes(role.id)) return
  const res = await request.put(`${base}/users/${encodeURIComponent(userId)}/roles`, {
    headers,
    data: { role_ids: [...held, role.id] },
  })
  if (!res.ok()) throw new Error(`Failed to appoint the admin: ${res.status()} ${await res.text()}`)
}
