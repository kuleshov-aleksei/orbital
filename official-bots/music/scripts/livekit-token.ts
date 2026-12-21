// LiveKit access tokens (HS256) for the live checks, minted the way the
// backend mints them, with the dev LiveKit's defaults.
import { createHmac } from "node:crypto"

export const LIVEKIT_URL = process.env.LIVEKIT_URL ?? "ws://127.0.0.1:7880"
const KEY = process.env.LIVEKIT_API_KEY ?? "dev_key"
const SECRET = process.env.LIVEKIT_API_SECRET ?? "this_is_a_development_secret_key_32chars"

export function livekitToken(room: string, identity: string, grant: Record<string, unknown>) {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url")
  const now = Math.floor(Date.now() / 1000)
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: KEY, sub: identity, nbf: now - 10, exp: now + 600, video: { room, roomJoin: true, ...grant } })}`
  return `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`
}
