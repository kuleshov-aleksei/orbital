import { isElectron, openExternal } from "@/services/electron"
import { parseExternal } from "@/services/linkTrust"
import { useExternalLinkStore } from "@/stores/externalLink"

/**
 * Click / middle-click handler for <a target="_blank"> links posted by users.
 * Trusted sites behave like plain links (Electron sends them to the system
 * browser instead of a new app window); anything else asks first through the
 * "Leaving Orbital" modal. Non-http(s) addresses never open. `masked`: the
 * visible text is not the address (`[text](url)`), so the modal quotes it.
 */
export function handleExternalLinkClick(event: MouseEvent, href: string, masked = false) {
  // auxclick also fires for the right button; leave the context menu alone.
  if (event.type === "auxclick" && event.button !== 1) return
  const store = useExternalLinkStore()
  if (!parseExternal(href)) {
    event.preventDefault()
    return
  }
  if (store.isTrusted(href)) {
    if (isElectron()) {
      event.preventDefault()
      void openExternal(href)
    }
    return
  }
  event.preventDefault()
  // A masked link's text can claim another address: the modal shows both.
  const label = masked
    ? (event.currentTarget as HTMLElement | null)?.textContent?.trim() || undefined
    : undefined
  store.request(href, label)
}
