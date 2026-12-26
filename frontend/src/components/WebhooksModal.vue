<template>
  <Teleport to="body">
    <div
      class="orb-modal-backdrop fixed inset-0 bg-theme-backdrop flex z-[10000]"
      :class="isMobile ? 'items-stretch' : 'items-center justify-center p-4'"
      data-testid="webhooks-modal"
      @keydown.escape.prevent="$emit('close')"
      @click.self="$emit('close')">
      <div
        ref="dialog"
        class="bg-theme-bg-secondary w-full flex flex-col outline-none"
        :class="isMobile ? 'h-[100dvh] safe-area-pad' : 'rounded-lg max-w-xl max-h-[90vh]'"
        role="dialog"
        aria-modal="true"
        aria-labelledby="webhooks-title"
        tabindex="-1">
        <div class="flex items-start justify-between gap-3 border-b border-theme-border-subtle p-4">
          <div class="min-w-0">
            <h2 id="webhooks-title" class="text-lg font-semibold text-theme-text-primary truncate">
              Webhooks — <EmojiText :text="roomName" />
            </h2>
            <p class="text-sm text-theme-text-muted">
              A webhook is a secret address. Whatever an outside service sends to it is posted in
              this channel. Discord webhook messages work too.
            </p>
          </div>
          <button
            type="button"
            class="text-theme-text-muted hover:text-theme-text-primary flex-shrink-0 p-2 -m-2"
            aria-label="Close"
            data-testid="webhooks-close"
            @click="$emit('close')">
            <PhX class="w-5 h-5" />
          </button>
        </div>

        <div class="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4">
          <!-- The new URL, once -->
          <div
            v-if="fresh"
            class="rounded-lg border border-theme-accent bg-theme-bg-primary p-3 flex flex-col gap-2"
            data-testid="webhook-fresh">
            <p class="text-sm text-theme-text-secondary">
              <span class="font-semibold text-theme-text-primary">URL of {{ fresh.name }}.</span>
              Copy it now: it won't be shown again. Anyone who has it can post here, so keep it
              secret.
            </p>
            <p
              class="rounded-md px-3 py-2 bg-theme-bg-tertiary font-mono text-xs text-theme-text-primary break-all select-all"
              data-testid="webhook-url">
              {{ fresh.url }}
            </p>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                class="orb-button orb-button-primary flex items-center gap-1.5 px-3 py-1.5 text-sm bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded"
                data-testid="webhook-copy"
                @click="copy('url', fresh.url)">
                <PhCheck v-if="copied === 'url'" class="w-4 h-4" />
                <PhCopy v-else class="w-4 h-4" />
                {{ copied === "url" ? "Copied" : "Copy URL" }}
              </button>
              <button
                type="button"
                class="orb-button orb-button-secondary flex items-center gap-1.5 px-3 py-1.5 text-sm bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded"
                @click="copy('curl', curlExample(fresh.url))">
                <PhCheck v-if="copied === 'curl'" class="w-4 h-4" />
                <PhTerminalWindow v-else class="w-4 h-4" />
                {{ copied === "curl" ? "Copied" : "Copy curl example" }}
              </button>
              <button
                type="button"
                class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded"
                data-testid="webhook-url-done"
                @click="fresh = null">
                Done
              </button>
            </div>
          </div>

          <p v-if="error" class="text-sm text-theme-danger" role="alert">{{ error }}</p>
          <p v-if="loading" class="text-sm text-theme-text-muted">Loading…</p>
          <p
            v-else-if="!hooks.length && !error"
            class="text-sm text-theme-text-muted text-center py-4">
            No webhooks in this channel yet.
          </p>

          <div
            v-for="hook in hooks"
            :key="hook.id"
            class="rounded-lg border border-theme-border bg-theme-bg-primary p-3 flex flex-col gap-3"
            data-testid="webhook-row">
            <div class="flex items-center gap-3 min-w-0">
              <button
                type="button"
                class="rounded-full flex-shrink-0"
                :title="`Change the picture of ${hook.name}`"
                :aria-label="`Change the picture of ${hook.name}`"
                :disabled="busy"
                @click="pickPicture(hook)">
                <UserAvatar
                  :nickname="hook.name"
                  :avatar-url="hook.avatar_url || undefined"
                  :size="40"
                  :show-status="false" />
              </button>
              <div class="min-w-0 flex-1">
                <input
                  :value="hook.name"
                  type="text"
                  maxlength="80"
                  class="orb-input w-full px-2 py-1 bg-theme-bg-tertiary border border-theme-border-subtle rounded text-sm text-theme-text-primary"
                  :aria-label="`Name of ${hook.name}`"
                  data-testid="webhook-name"
                  @keydown.enter="($event.target as HTMLInputElement).blur()"
                  @change="rename(hook, $event)" />
                <p class="mt-1 text-xs text-theme-text-muted break-words">{{ details(hook) }}</p>
              </div>
            </div>
            <label class="flex items-start gap-2 text-sm text-theme-text-secondary cursor-pointer">
              <input
                type="checkbox"
                class="mt-0.5 accent-theme-accent"
                :checked="hook.allow_mentions"
                :disabled="busy"
                data-testid="webhook-mentions"
                @change="toggleMentions(hook, $event)" />
              <span>Allow mentions: its messages can notify members and roles</span>
            </label>
            <div v-if="asking?.id === hook.id" class="flex flex-wrap items-center gap-2">
              <span class="text-sm text-theme-text-secondary flex-1 min-w-[12rem]">
                {{
                  asking.action === "delete"
                    ? "Delete this webhook? Its messages stay."
                    : "Make a new URL? The old one stops working at once."
                }}
              </span>
              <button
                type="button"
                class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded"
                :disabled="busy"
                data-testid="webhook-confirm"
                @click="confirm(hook)">
                {{ asking.action === "delete" ? "Delete" : "Reset URL" }}
              </button>
              <button
                type="button"
                class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded"
                @click="asking = null">
                Cancel
              </button>
            </div>
            <div v-else class="flex flex-wrap gap-2">
              <button
                type="button"
                class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded"
                :disabled="busy"
                data-testid="webhook-reset"
                @click="asking = { id: hook.id, action: 'reset' }">
                Reset URL
              </button>
              <button
                v-if="hook.avatar_url"
                type="button"
                class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded"
                :disabled="busy"
                @click="setPicture(hook, null)">
                Remove picture
              </button>
              <button
                type="button"
                class="px-3 py-1.5 text-sm text-theme-danger hover:underline"
                :disabled="busy"
                data-testid="webhook-delete"
                @click="asking = { id: hook.id, action: 'delete' }">
                Delete
              </button>
            </div>
          </div>
        </div>

        <form class="border-t border-theme-border-subtle p-4 flex gap-2" @submit.prevent="create">
          <input
            v-model="newName"
            type="text"
            maxlength="80"
            placeholder="Name, for example CI"
            aria-label="Name of the new webhook"
            class="orb-input flex-1 min-w-0 px-3 py-2 bg-theme-bg-tertiary border border-theme-border rounded text-sm text-theme-text-primary placeholder-theme-text-muted"
            data-testid="webhook-new-name" />
          <button
            type="submit"
            class="orb-button orb-button-primary px-4 py-2 text-sm bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded disabled:opacity-50"
            :disabled="busy || loading || !newName.trim() || hooks.length >= MAX_WEBHOOKS"
            :title="hooks.length >= MAX_WEBHOOKS ? 'This channel has the most it can have' : ''"
            data-testid="webhook-create">
            Create
          </button>
        </form>
        <input
          ref="fileInput"
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          class="hidden"
          data-testid="webhook-picture"
          @change="onPicture" />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from "vue"
import { PhCheck, PhCopy, PhTerminalWindow, PhX } from "@phosphor-icons/vue"
import EmojiText from "@/components/common/EmojiText.vue"
import UserAvatar from "@/components/UserAvatar.vue"
import { apiService, resolveUrl } from "@/services/api"
import { useAppStore, useUsersStore } from "@/stores"
import { formatFullTime } from "@/utils/messageGrouping"
import type { Webhook, WebhookWithToken } from "@/types/webhooks"

/** Manages the webhooks of one text channel (docs/specs/WEBHOOKS.md). */
const props = defineProps<{ roomId: string; roomName: string }>()
defineEmits<{ close: [] }>()

/** Keep in sync with backend service.MaxWebhooksPerRoom. */
const MAX_WEBHOOKS = 10

const appStore = useAppStore()
const usersStore = useUsersStore()
const isMobile = computed(() => appStore.isMobile)

const hooks = ref<Webhook[]>([])
const loading = ref(true)
const busy = ref(false)
const error = ref("")
const newName = ref("")
const asking = ref<{ id: string; action: "delete" | "reset" } | null>(null)
/** The URL just made. It lives only here and is never stored. */
const fresh = ref<{ name: string; url: string } | null>(null)
const copied = ref<"url" | "curl" | null>(null)

const dialog = useTemplateRef<HTMLElement>("dialog")
const fileInput = useTemplateRef<HTMLInputElement>("fileInput")
let pictureFor: Webhook | null = null

async function run(fn: () => Promise<void>) {
  busy.value = true
  error.value = ""
  try {
    await fn()
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Request failed"
  } finally {
    busy.value = false
  }
}

function replace(hook: Webhook) {
  hooks.value = hooks.value.map((h) => (h.id === hook.id ? hook : h))
}

function showUrl({ token, ...hook }: WebhookWithToken) {
  const path = resolveUrl(`/api/webhooks/${hook.id}/${token}`)
  fresh.value = { name: hook.name, url: new URL(path, window.location.origin).href }
  copied.value = null
  return hook
}

const create = () =>
  run(async () => {
    const made = await apiService.createWebhook(props.roomId, newName.value.trim())
    hooks.value = [...hooks.value, showUrl(made)]
    newName.value = ""
  })

const confirm = (hook: Webhook) =>
  run(async () => {
    const action = asking.value?.action
    asking.value = null
    if (action === "reset") {
      replace(showUrl(await apiService.resetWebhookToken(props.roomId, hook.id)))
    } else if (action === "delete") {
      await apiService.deleteWebhook(props.roomId, hook.id)
      hooks.value = hooks.value.filter((h) => h.id !== hook.id)
      fresh.value = null
    }
  })

async function rename(hook: Webhook, e: Event) {
  const input = e.target as HTMLInputElement
  const name = input.value.trim()
  if (name && name !== hook.name) {
    await run(async () => replace(await apiService.updateWebhook(props.roomId, hook.id, { name })))
  }
  // Shows what is stored, also after a refusal.
  input.value = hooks.value.find((h) => h.id === hook.id)?.name ?? hook.name
}

async function toggleMentions(hook: Webhook, e: Event) {
  const input = e.target as HTMLInputElement
  const allowMentions = input.checked
  await run(async () =>
    replace(await apiService.updateWebhook(props.roomId, hook.id, { allowMentions })),
  )
  input.checked = !!hooks.value.find((h) => h.id === hook.id)?.allow_mentions
}

function pickPicture(hook: Webhook) {
  pictureFor = hook
  fileInput.value?.click()
}

function onPicture(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file && pictureFor) void setPicture(pictureFor, file)
  input.value = ""
}

const setPicture = (hook: Webhook, file: File | null) =>
  run(async () => replace(await apiService.setWebhookAvatar(props.roomId, hook.id, file)))

function details(hook: Webhook): string {
  const by = hook.created_by ? usersStore.displayName(hook.created_by) : "a deleted user"
  const used = hook.last_used_at_ts
    ? `last used ${formatFullTime(hook.last_used_at_ts)}`
    : "never used"
  return `Created by ${by}, ${used}`
}

const curlExample = (url: string) =>
  `curl -H 'Content-Type: application/json' -d '{"content": "Hello from a webhook"}' '${url}'`

async function copy(what: "url" | "curl", text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = what
  } catch {
    error.value = "Couldn't copy. Select the URL and copy it by hand."
  }
}

onMounted(async () => {
  dialog.value?.focus()
  await run(async () => {
    hooks.value = await apiService.getWebhooks(props.roomId)
  })
  loading.value = false
})
</script>
