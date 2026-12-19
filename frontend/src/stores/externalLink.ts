import { defineStore } from "pinia"
import { ref } from "vue"
import { openExternal } from "@/services/platform"
import {
  isHostTrusted,
  normalizeHost,
  parseExternal,
  rememberDomainFor,
} from "@/services/linkTrust"
import { useAppSettingsStore } from "./appSettings"

export interface PendingExternalLink {
  url: string
  /** Hostname as the browser sees it (punycode for internationalized names). */
  host: string
  /** Visible link text, when it may differ from the address (masked links). */
  label?: string
}

/**
 * "Leaving Orbital" confirmation for links posted by users
 * (components/common/ExternalLinkModal.vue, mounted in App.vue).
 */
export const useExternalLinkStore = defineStore("externalLink", () => {
  const pending = ref<PendingExternalLink | null>(null)

  function isTrusted(href: string): boolean {
    const url = parseExternal(href)
    return url !== null && isHostTrusted(url.hostname, useAppSettingsStore().trustedDomains)
  }

  /** Opens a trusted link right away; otherwise asks first. Non-http(s) links never open. */
  function request(href: string, label?: string): void {
    const url = parseExternal(href)
    if (!url) return
    if (isHostTrusted(url.hostname, useAppSettingsStore().trustedDomains)) {
      void openExternal(url.href)
      return
    }
    pending.value = { url: url.href, host: url.hostname, label }
  }

  function confirm(remember: boolean): void {
    const link = pending.value
    if (!link) return
    pending.value = null
    if (remember) {
      const url = parseExternal(link.url)
      if (url) useAppSettingsStore().trustDomain(rememberDomainFor(url))
    }
    void openExternal(link.url)
  }

  function cancel(): void {
    pending.value = null
  }

  /** The domain "Always trust" would save for the pending link. */
  function pendingDomain(): string {
    return pending.value ? normalizeHost(pending.value.host) : ""
  }

  return { pending, isTrusted, request, confirm, cancel, pendingDomain }
})
