// Runtime Content-Security-Policy narrowing (docs/specs/THEMES.md "CSP").
//
// index.html ships a broad bootstrap policy (`img-src … https: http:`) because
// the hosts the app loads media from differ per deployment: the backend origin
// (Electron/Android run the bundle on orbital:/localhost), the S3 public
// endpoint (presigned attachment URLs) and the GIF providers' CDNs. Once the
// server config is known, a second <meta> policy limits images and media to
// exactly those hosts. Every policy must pass, so the second one only
// tightens; nothing can loosen it afterwards.
//
// Theme CSS and theme background images must wait for `cspInstalled` /
// `whenCspInstalled()`: until then a url() could reach any host.
import { ref } from "vue"
import { BACKEND_BASE } from "./api"

export interface CspSources {
  img: string[]
  media: string[]
}

/** Sources the bundle itself needs, before the server-provided hosts. */
const BASE_IMG = ["'self'", "orbital:", "orbital-media:", "data:", "blob:"]
const BASE_MEDIA = ["'self'", "orbital:", "orbital-media:", "blob:"]

/**
 * A host source from the server: an http(s) origin, optionally with a
 * leading `*.` subdomain wildcard. Anything else (a bare scheme, a keyword,
 * a `;` that would start a new directive) is dropped.
 */
const HOST_SOURCE_RE = /^https?:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i

export function isHostSource(source: string): boolean {
  return HOST_SOURCE_RE.test(source)
}

/** The origin of the backend when it is not the page's own (packaged apps). */
export function backendOrigin(base: string = BACKEND_BASE): string | null {
  if (!base) return null
  try {
    const url = new URL(base)
    if (url.protocol !== "https:" && url.protocol !== "http:") return null
    return url.origin
  } catch {
    return null
  }
}

function directive(name: string, base: string[], extra: string[]): string {
  const sources = [...base]
  for (const s of extra) {
    if (isHostSource(s) && !sources.includes(s)) sources.push(s)
  }
  return `${name} ${sources.join(" ")}`
}

/** The narrowing policy for these server sources (exported for tests). */
export function buildStrictPolicy(sources: CspSources, backend: string | null): string {
  const own = backend ? [backend] : []
  return [
    directive("img-src", BASE_IMG, [...own, ...(sources.img ?? [])]),
    directive("media-src", BASE_MEDIA, [...own, ...(sources.media ?? [])]),
  ].join("; ")
}

/** True once the strict policy is in the document. */
export const cspInstalled = ref(false)

let installedPolicy: string | null = null
let resolveInstalled: (() => void) | null = null
const installed = new Promise<void>((resolve) => {
  resolveInstalled = resolve
})

/** Resolves once the strict policy is in the document. */
export function whenCspInstalled(): Promise<void> {
  return installed
}

/**
 * Adds the strict policy. It can only be added once per page load: a later
 * call with different hosts (the admin changed the S3 endpoint) takes effect
 * on the next start, so it is only logged.
 */
export function installStrictCsp(sources: CspSources | undefined | null): void {
  if (!sources || typeof document === "undefined") return
  const policy = buildStrictPolicy(sources, backendOrigin())
  if (installedPolicy !== null) {
    if (installedPolicy !== policy) {
      console.warn("[CSP] Media hosts changed; the new policy applies after a restart")
    }
    return
  }
  const meta = document.createElement("meta")
  meta.httpEquiv = "Content-Security-Policy"
  meta.content = policy
  meta.id = "orbital-strict-csp"
  document.head.appendChild(meta)
  installedPolicy = policy
  cspInstalled.value = true
  resolveInstalled?.()
  if (import.meta.env.DEV) console.log(`[CSP] Strict media policy: ${policy}`)
}

// Development: name every blocked load, so a host missing from the allowlist
// shows up right away instead of as a silently broken image.
if (import.meta.env.DEV && typeof document !== "undefined") {
  document.addEventListener("securitypolicyviolation", (e) => {
    console.warn(`[CSP] Blocked ${e.effectiveDirective}: ${e.blockedURI}`)
  })
}
