/**
 * Which external sites a user-posted link may open without a "Leaving Orbital"
 * confirmation (components/common/ExternalLinkModal.vue).
 *
 * A trusted domain covers itself and its subdomains, matched on dot
 * boundaries: "youtube.com" covers "m.youtube.com" but not "evilyoutube.com".
 */

/**
 * Popular sites trusted out of the box. Deliberately left out: link
 * shorteners (t.co, bit.ly…) and google.com, which redirect anywhere
 * (google.com/url?q=…), so trusting them would trust every site.
 */
export const DEFAULT_TRUSTED_DOMAINS: readonly string[] = Object.freeze([
  "youtube.com",
  "youtu.be",
  "twitch.tv",
  "steampowered.com",
  "steamcommunity.com",
  "twitter.com",
  "x.com",
  "reddit.com",
  "github.com",
  "wikipedia.org",
  "discord.com",
  "discord.gg",
  "spotify.com",
  "soundcloud.com",
  "instagram.com",
  "tiktok.com",
  "imgur.com",
  "stackoverflow.com",
  "tenor.com",
  "giphy.com",
])

/** The link as a URL when it is http(s); anything else (javascript:, data:…) is never opened. */
export function parseExternal(href: string): URL | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null
  if (!url.hostname) return null
  return url
}

/** Lowercase, no trailing dot, no leading "www.". */
export function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase()
  while (h.endsWith(".")) h = h.slice(0, -1)
  if (h.startsWith("www.")) h = h.slice(4)
  return h
}

function covers(domain: string, host: string): boolean {
  return domain !== "" && (host === domain || host.endsWith("." + domain))
}

/**
 * True when links to `host` open without asking: the app's own host, a
 * default domain, or one the user chose to trust (all with subdomains).
 */
export function isHostTrusted(
  host: string,
  userDomains: readonly string[],
  appHost: string = typeof window !== "undefined" ? (window.location?.hostname ?? "") : "",
): boolean {
  const h = normalizeHost(host)
  if (!h) return false
  const own = normalizeHost(appHost)
  if (own && covers(own, h)) return true
  return (
    DEFAULT_TRUSTED_DOMAINS.some((d) => covers(d, h)) ||
    userDomains.some((d) => covers(normalizeHost(d), h))
  )
}

/**
 * The domain saved by "Always trust". URL.hostname is already punycode, so a
 * look-alike internationalized name stays visible as xn--….
 */
export function rememberDomainFor(url: URL): string {
  return normalizeHost(url.hostname)
}
