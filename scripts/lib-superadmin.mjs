// Superadmin calls for the e2e scripts. The throwaway backend is started with
// SUPERADMIN_KEY (scripts/e2e-textchat.sh); there is no admin account.
const ADMINISTRATOR = 1 << 0 // backend/internal/permissions/permissions.go

/** superadmin(base)(method, path, body) calls /api/superadmin + path. */
export function superadmin(base) {
  const key = process.env.SUPERADMIN_KEY
  if (!key) throw new Error("SUPERADMIN_KEY is not set (run through make e2e-textchat / e2e-bots)")
  return async (method, path, body) => {
    const res = await fetch(`${base}/api/superadmin${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Superadmin ${key}` },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      // plain error text
    }
    return { status: res.status, json, text }
  }
}

/** Gives a user a role with every permission, above all other roles. */
export async function grantAdministrator(call, userId) {
  const role = await call("POST", "/roles", { name: "Administrators", permissions: ADMINISTRATOR })
  if (role.status !== 201) throw new Error(`create role: ${role.status} ${role.text}`)
  await call("PUT", "/roles/order", { positions: { [role.json.id]: 1000 } })
  const set = await call("PUT", `/users/${encodeURIComponent(userId)}/roles`, { role_ids: [role.json.id] })
  if (set.status !== 200) throw new Error(`assign role: ${set.status} ${set.text}`)
}
