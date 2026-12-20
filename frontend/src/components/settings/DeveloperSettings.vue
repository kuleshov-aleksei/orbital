<template>
  <div data-testid="developer-settings">
    <SettingsSection
      id="bots"
      title="Your bots"
      description="Bots are accounts your own code drives through the Bot API. They only see messages that ping them, and the server owner reviews every bot before it can connect.">
      <div v-if="!canDevelop" class="py-3">
        <SettingsCallout>
          Sign in with a full account to make bots. Guest accounts can't own them.
        </SettingsCallout>
      </div>

      <template v-else>
        <SettingRow
          v-if="!creating"
          label="Create a bot"
          description="You get its token once, right after creating it."
          setting="create-bot">
          <SettingsButton
            variant="primary"
            :disabled="!connectionStore.isOnline"
            data-testid="bot-create"
            @click="startCreate">
            <PhPlus class="w-4 h-4" />
            New bot
          </SettingsButton>
        </SettingRow>
        <SettingsCard v-else title="New bot">
          <BotEditor :saving="busy" :error="formError" @save="create" @cancel="creating = false" />
        </SettingsCard>

        <SettingRow
          label="Gateway URL"
          description="Your bot connects here and sends its token in the identify frame (or the Authorization header as “Bot &lt;token&gt;”).">
          <code
            class="rounded px-2 py-1 bg-theme-bg-tertiary text-xs text-theme-text-primary break-all"
            data-testid="bot-gateway-url">
            {{ gatewayUrl }}
          </code>
        </SettingRow>
        <SettingRow
          label="Bot API docs"
          description="The guide, REST and gateway schemas and example bots, written so an AI coding agent can follow them too.">
          <SettingsButton data-testid="bot-docs" @click="openExternal(botDocsUrl(origin))">
            <PhArrowSquareOut class="w-4 h-4" />
            Open
          </SettingsButton>
        </SettingRow>

        <div v-if="store.loading && !store.loaded" class="py-3 text-sm text-theme-text-muted">
          Loading bots…
        </div>
        <div v-else-if="loadError" class="py-3 text-sm text-theme-danger">
          {{ loadError }}
          <button
            type="button"
            class="ml-2 underline text-theme-text-secondary hover:text-theme-text-primary"
            @click="load">
            Retry
          </button>
        </div>
        <p
          v-else-if="store.sorted.length === 0"
          class="py-3 text-[13px] text-theme-text-muted"
          data-testid="bots-empty">
          You don't have any bots yet.
        </p>

        <ul v-else class="space-y-3 py-2" data-testid="bot-list">
          <li
            v-for="bot in store.sorted"
            :key="bot.id"
            class="rounded-lg border border-theme-border bg-theme-bg-secondary/60"
            data-testid="bot-item">
            <div class="flex items-center gap-3 px-3 py-3">
              <button
                type="button"
                class="relative flex-shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent"
                :title="`Change ${bot.name}'s avatar`"
                :aria-label="`Change ${bot.name}'s avatar`"
                :disabled="busy || !connectionStore.isOnline"
                @click="pickAvatar(bot)">
                <UserAvatar
                  :nickname="bot.name"
                  :avatar-url="bot.avatar_url"
                  :size="40"
                  :status="bot.online ? 'online' : 'offline'"
                  :show-status="bot.status === 'approved'" />
              </button>
              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-2 min-w-0">
                  <span class="text-sm font-medium text-theme-text-primary truncate">
                    {{ bot.name }}
                  </span>
                  <span
                    class="flex-shrink-0 px-1.5 py-0.5 rounded text-[11px] font-medium"
                    :class="statusClass(bot)"
                    data-testid="bot-status">
                    {{ statusLabel(bot) }}
                  </span>
                  <span
                    v-if="bot.official"
                    class="flex-shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium bg-theme-accent text-theme-text-on-accent"
                    title="Official Orbital Bot: set by the server owner"
                    data-testid="bot-official">
                    <PhCheck class="h-3 w-3" weight="bold" aria-hidden="true" />
                    Official
                  </span>
                </div>
                <div class="text-xs text-theme-text-muted truncate">
                  {{ onlineLabel(bot) }} · created {{ formatDay(bot.created_at) }}
                </div>
                <p
                  v-if="bot.status_reason && bot.status !== 'approved'"
                  class="mt-1 text-xs text-theme-text-secondary">
                  Reason: {{ bot.status_reason }}
                </p>
                <p
                  v-if="bot.status !== 'pending' && hasPendingRequest(bot)"
                  class="mt-1 text-xs text-theme-warning">
                  New permissions are waiting for review.
                </p>
              </div>
              <button
                type="button"
                class="flex-shrink-0 rounded-md p-1.5 text-theme-text-muted transition-colors hover:bg-theme-bg-hover hover:text-theme-text-primary"
                :aria-expanded="openId === bot.id"
                :aria-label="`Manage ${bot.name}`"
                :data-testid="`bot-manage-${bot.name}`"
                @click="toggle(bot.id)">
                <PhCaretDown
                  class="w-4 h-4 transition-transform"
                  :class="{ 'rotate-180': openId === bot.id }" />
              </button>
            </div>

            <div
              v-if="openId === bot.id"
              class="border-t border-theme-border/60 px-3 py-3 space-y-4">
              <BotEditor
                v-if="editingId === bot.id"
                :bot="bot"
                :saving="busy"
                :error="formError"
                @save="(input) => save(bot, input)"
                @cancel="editingId = ''" />

              <template v-else>
                <div class="flex flex-wrap gap-2">
                  <SettingsButton
                    :disabled="busy || !connectionStore.isOnline"
                    data-testid="bot-edit"
                    @click="startEdit(bot)">
                    <PhPencil class="w-4 h-4" />
                    Edit
                  </SettingsButton>
                  <SettingsButton
                    :disabled="busy || !connectionStore.isOnline"
                    data-testid="bot-regenerate"
                    @click="confirm = { kind: 'token', botId: bot.id }">
                    <PhKey class="w-4 h-4" />
                    New token
                  </SettingsButton>
                  <SettingsButton
                    v-if="!bot.transfer"
                    :disabled="busy || !connectionStore.isOnline"
                    data-testid="bot-transfer"
                    @click="startTransfer(bot)">
                    <PhArrowsLeftRight class="w-4 h-4" />
                    Transfer
                  </SettingsButton>
                  <SettingsButton
                    variant="danger-outline"
                    :disabled="busy || !connectionStore.isOnline"
                    data-testid="bot-delete"
                    @click="confirm = { kind: 'delete', botId: bot.id }">
                    <PhTrash class="w-4 h-4" />
                    Delete
                  </SettingsButton>
                </div>

                <!-- Confirm regenerate / delete -->
                <div
                  v-if="confirm?.botId === bot.id"
                  class="space-y-2 rounded-md border border-theme-border p-3">
                  <p class="text-sm text-theme-text-secondary">
                    <template v-if="confirm.kind === 'token'">
                      Make a new token for {{ bot.name }}? The current one stops working at once and
                      the bot is disconnected.
                    </template>
                    <template v-else>
                      Delete {{ bot.name }}? Its messages stay, shown as “Deleted bot”, and its role
                      is removed. This can't be undone.
                    </template>
                  </p>
                  <div class="flex gap-2">
                    <SettingsButton
                      :variant="confirm.kind === 'delete' ? 'danger' : 'primary'"
                      :disabled="busy || !connectionStore.isOnline"
                      data-testid="bot-confirm"
                      @click="confirmAction(bot)">
                      {{ confirm.kind === "delete" ? "Delete bot" : "Make new token" }}
                    </SettingsButton>
                    <SettingsButton variant="ghost" @click="confirm = null">Cancel</SettingsButton>
                  </div>
                </div>

                <!-- Transfer -->
                <div
                  v-if="bot.transfer"
                  class="flex flex-wrap items-center gap-2 text-sm text-theme-text-secondary"
                  data-testid="bot-transfer-pending">
                  Waiting for {{ usersStore.displayName(bot.transfer.to_id) }} to accept the bot.
                  <SettingsButton
                    variant="ghost"
                    :disabled="busy || !connectionStore.isOnline"
                    @click="cancelTransfer(bot)">
                    Cancel transfer
                  </SettingsButton>
                </div>
                <div
                  v-else-if="transferId === bot.id"
                  class="space-y-2 rounded-md border border-theme-border p-3">
                  <label
                    :for="`transfer-${bot.id}`"
                    class="block text-sm font-medium text-theme-text-primary">
                    Give {{ bot.name }} to
                  </label>
                  <select
                    :id="`transfer-${bot.id}`"
                    v-model="transferTo"
                    class="w-full rounded-md border border-theme-border bg-theme-bg-tertiary px-3 py-2 text-sm text-theme-text-primary"
                    data-testid="bot-transfer-target">
                    <option value="" disabled>Choose a member</option>
                    <option v-for="u in transferCandidates" :key="u.id" :value="u.id">
                      {{ usersStore.displayName(u.id) }}
                    </option>
                  </select>
                  <p class="text-xs text-theme-text-muted">
                    They must accept. Until then the bot stays yours.
                  </p>
                  <div class="flex gap-2">
                    <SettingsButton
                      variant="primary"
                      :disabled="!transferTo || busy || !connectionStore.isOnline"
                      data-testid="bot-transfer-send"
                      @click="offerTransfer(bot)">
                      Offer bot
                    </SettingsButton>
                    <SettingsButton variant="ghost" @click="transferId = ''">Cancel</SettingsButton>
                  </div>
                </div>

                <dl class="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
                  <dt class="text-theme-text-muted">Bot id</dt>
                  <dd class="font-mono text-theme-text-primary break-all">{{ bot.id }}</dd>
                  <dt class="text-theme-text-muted">Token made</dt>
                  <dd class="text-theme-text-primary">{{ formatDay(bot.token_created_at) }}</dd>
                  <dt class="text-theme-text-muted">Event access</dt>
                  <dd class="text-theme-text-primary">{{ intentLabels(bot.intents) }}</dd>
                </dl>

                <BotAgentPrompt :bot="bot" />
              </template>
            </div>
          </li>
        </ul>
        <p v-if="actionError" class="mt-2 text-xs text-theme-danger" data-testid="bot-action-error">
          {{ actionError }}
        </p>
      </template>
    </SettingsSection>

    <SettingsSection
      v-if="canDevelop && store.offered.length > 0"
      id="transfers"
      title="Bots offered to you"
      description="Accepting makes you the bot's owner. Its token and permissions stay as they are.">
      <ul
        class="divide-y divide-theme-border/60 rounded-lg border border-theme-border bg-theme-bg-secondary/60"
        data-testid="bot-offers">
        <li v-for="bot in store.offered" :key="bot.id" class="flex items-center gap-3 px-3 py-3">
          <UserAvatar
            :nickname="bot.name"
            :avatar-url="bot.avatar_url"
            :size="36"
            :show-status="false" />
          <div class="flex-1 min-w-0">
            <div class="text-sm font-medium text-theme-text-primary truncate">{{ bot.name }}</div>
            <div class="text-xs text-theme-text-muted truncate">
              From {{ bot.owner_name || usersStore.displayName(bot.owner_id) }}
            </div>
          </div>
          <SettingsButton
            variant="primary"
            :disabled="busy || !connectionStore.isOnline"
            data-testid="bot-offer-accept"
            @click="answer(bot, true)">
            Accept
          </SettingsButton>
          <SettingsButton
            variant="ghost"
            :disabled="busy || !connectionStore.isOnline"
            @click="answer(bot, false)">
            Decline
          </SettingsButton>
        </li>
      </ul>
    </SettingsSection>

    <input
      ref="avatarInput"
      type="file"
      accept="image/png,image/jpeg,image/jpg"
      class="hidden"
      @change="onAvatarFile" />
    <AvatarCropModal
      v-if="cropSrc"
      :image-src="cropSrc"
      @close="cropSrc = ''"
      @upload="uploadAvatar" />
    <BotTokenModal
      v-if="revealed"
      :bot-name="revealed.name"
      :token="revealed.token"
      @close="revealed = null" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from "vue"
import {
  PhArrowSquareOut,
  PhArrowsLeftRight,
  PhCaretDown,
  PhCheck,
  PhKey,
  PhPencil,
  PhPlus,
  PhTrash,
} from "@phosphor-icons/vue"
import { useConnectionStore, useUserStore, useUsersStore } from "@/stores"
import { useDeveloperStore } from "@/stores/developer"
import { BACKEND_BASE } from "@/services/api"
import { openExternal } from "@/services/platform"
import { botDocsUrl } from "@/services/botAgentPrompt"
import { BOT_INTENTS, type Bot, type BotInput, type BotIntent } from "@/types/bots"
import UserAvatar from "@/components/UserAvatar.vue"
import AvatarCropModal from "@/components/AvatarCropModal.vue"
import BotAgentPrompt from "@/components/developer/BotAgentPrompt.vue"
import BotEditor from "@/components/developer/BotEditor.vue"
import BotTokenModal from "@/components/developer/BotTokenModal.vue"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import SettingsButton from "./ui/SettingsButton.vue"
import SettingsCard from "./ui/SettingsCard.vue"
import SettingsCallout from "./ui/SettingsCallout.vue"

/** Settings → Developer: the bots you own. */
const store = useDeveloperStore()
const userStore = useUserStore()
const usersStore = useUsersStore()
const connectionStore = useConnectionStore()

const canDevelop = computed(() => userStore.isLoggedIn && !userStore.isGuest)

const busy = ref(false)
const loadError = ref("")
const actionError = ref("")
const formError = ref("")
const creating = ref(false)
const openId = ref("")
const editingId = ref("")
const transferId = ref("")
const transferTo = ref("")
const confirm = ref<{ kind: "token" | "delete"; botId: string } | null>(null)
/** The token being shown once; dropped when the dialog closes. */
const revealed = ref<{ name: string; token: string } | null>(null)

const origin = BACKEND_BASE || window.location.origin
const gatewayUrl = computed(() => {
  return `${origin.replace(/^http/, "ws")}/api/bot/v1/gateway?v=1`
})

const transferCandidates = computed(() =>
  usersStore.sortedUsers.filter(
    (u) => u.id !== userStore.userId && !u.is_bot && u.role !== "guest",
  ),
)

function errorText(error: unknown, fallback: string): string {
  if (!connectionStore.isOnline) return "You're offline."
  const message = error instanceof Error ? error.message.trim() : ""
  return message && message.length < 200 ? message : fallback
}

async function load() {
  loadError.value = ""
  try {
    await store.load()
  } catch (error) {
    console.warn("[Developer] Failed to load bots:", error)
    loadError.value = connectionStore.isOnline
      ? "Couldn't load your bots."
      : "You're offline. Your bots will load when you reconnect."
  }
}

/** Runs one action with the shared busy flag and error line. */
async function run(fallback: string, fn: () => Promise<void>, errorRef = actionError) {
  busy.value = true
  errorRef.value = ""
  try {
    await fn()
  } catch (error) {
    console.warn("[Developer]", fallback, error)
    errorRef.value = errorText(error, fallback)
  } finally {
    busy.value = false
  }
}

function startCreate() {
  formError.value = ""
  creating.value = true
}

function create(input: BotInput) {
  void run(
    "Couldn't create the bot.",
    async () => {
      const res = await store.create(input)
      creating.value = false
      openId.value = res.bot.id
      revealed.value = { name: res.bot.name, token: res.token }
    },
    formError,
  )
}

function toggle(id: string) {
  openId.value = openId.value === id ? "" : id
  editingId.value = ""
  transferId.value = ""
  confirm.value = null
}

function startEdit(bot: Bot) {
  formError.value = ""
  editingId.value = bot.id
}

function save(bot: Bot, input: BotInput) {
  void run(
    "Couldn't save the bot.",
    async () => {
      await store.update(bot.id, input)
      editingId.value = ""
    },
    formError,
  )
}

function confirmAction(bot: Bot) {
  const kind = confirm.value?.kind
  if (kind === "token") {
    void run("Couldn't make a new token.", async () => {
      const token = await store.regenerateToken(bot.id)
      confirm.value = null
      revealed.value = { name: bot.name, token }
    })
  } else if (kind === "delete") {
    void run("Couldn't delete the bot.", async () => {
      await store.remove(bot.id)
      confirm.value = null
      openId.value = ""
    })
  }
}

function startTransfer(bot: Bot) {
  transferTo.value = ""
  transferId.value = bot.id
}

function offerTransfer(bot: Bot) {
  void run("Couldn't offer the bot.", async () => {
    await store.offerTransfer(bot.id, transferTo.value)
    transferId.value = ""
  })
}

function cancelTransfer(bot: Bot) {
  void run("Couldn't cancel the transfer.", () => store.cancelTransfer(bot.id))
}

function answer(bot: Bot, accept: boolean) {
  void run(accept ? "Couldn't accept the bot." : "Couldn't decline the bot.", () =>
    store.answerTransfer(bot.id, accept),
  )
}

// Avatar: pick → crop (same flow as the profile) → upload.
const avatarInput = useTemplateRef<HTMLInputElement>("avatarInput")
const avatarBotId = ref("")
const cropSrc = ref("")

function pickAvatar(bot: Bot) {
  actionError.value = ""
  avatarBotId.value = bot.id
  avatarInput.value?.click()
}

function onAvatarFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file) return
  if (!["image/png", "image/jpeg", "image/jpg"].includes(file.type)) {
    actionError.value = "Only PNG and JPG files are allowed."
    return
  }
  if (file.size > 5 * 1024 * 1024) {
    actionError.value = "File size must be less than 5MB."
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    cropSrc.value = typeof reader.result === "string" ? reader.result : ""
  }
  reader.onerror = () => {
    actionError.value = "Couldn't read the file."
  }
  reader.readAsDataURL(file)
}

function uploadAvatar(blob: Blob) {
  cropSrc.value = ""
  const id = avatarBotId.value
  if (!id) return
  void run("Couldn't upload the avatar.", () => store.uploadAvatar(id, blob))
}

function statusLabel(bot: Bot): string {
  switch (bot.status) {
    case "pending":
      return "Waiting for review"
    case "approved":
      return "Approved"
    case "rejected":
      return "Rejected"
    default:
      return "Suspended"
  }
}

function statusClass(bot: Bot): string {
  switch (bot.status) {
    case "approved":
      return "bg-theme-success-fill/15 text-theme-success"
    case "pending":
      return "bg-theme-warning-fill/15 text-theme-warning"
    default:
      return "bg-theme-danger-fill/15 text-theme-danger"
  }
}

function hasPendingRequest(bot: Bot): boolean {
  return (
    (bot.requested_permissions & ~bot.permissions) !== 0 ||
    bot.requested_intents.some((i) => !bot.intents.includes(i))
  )
}

function onlineLabel(bot: Bot): string {
  if (bot.status !== "approved") return "Can't connect yet"
  if (bot.online) return "Online"
  if (!bot.last_online_at) return "Never connected"
  return `Last online ${formatDay(bot.last_online_at)}`
}

function intentLabels(intents: BotIntent[]): string {
  const labels = BOT_INTENTS.filter((i) => intents.includes(i.id)).map((i) => i.label)
  return labels.length ? labels.join(", ") : "None yet"
}

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

onMounted(() => {
  if (canDevelop.value) void load()
})
</script>
