<template>
  <div class="space-y-6" data-testid="bot-admin">
    <div>
      <h2 class="text-lg font-semibold text-theme-text-primary">Bots waiting for review</h2>
      <p class="text-sm text-theme-text-muted">
        A bot can't connect until you approve it, and new permissions its owner asks for wait here
        too. Bots only receive messages that ping them, plus the events you allow below. What they
        get is sent to their owner's server.
      </p>
    </div>

    <p v-if="error" class="text-sm text-theme-danger">{{ error }}</p>
    <p v-if="loading && !loaded" class="text-sm text-theme-text-muted">Loading bots…</p>
    <p
      v-else-if="review.length === 0"
      class="text-sm text-theme-text-muted"
      data-testid="bot-admin-empty">
      Nothing to review.
    </p>

    <div
      v-for="bot in review"
      :key="bot.id"
      class="rounded-xl border border-theme-border bg-theme-bg-secondary p-4"
      :data-testid="`bot-review-${bot.id}`">
      <BotSummary :bot="bot" />
      <p
        v-if="bot.status !== 'pending' && bot.status !== 'rejected'"
        class="mt-2 text-sm text-theme-warning">
        Already approved. The owner asks for more access: marked “Needs review” below.
      </p>
      <p v-else-if="bot.status === 'rejected'" class="mt-2 text-sm text-theme-text-secondary">
        Rejected{{ bot.status_reason ? `: ${bot.status_reason}` : "" }}. You can still approve it.
      </p>
      <div class="mt-3">
        <BotAccessPicker
          v-model:permissions="drafts[bot.id].permissions"
          v-model:intents="drafts[bot.id].intents"
          :approved-permissions="bot.status === 'approved' ? bot.permissions : undefined"
          :approved-intents="bot.status === 'approved' ? bot.intents : undefined"
          :disabled="busy === bot.id" />
      </div>
      <div class="mt-4 flex flex-wrap items-end gap-2">
        <textarea
          v-model="drafts[bot.id].reason"
          rows="2"
          :maxlength="300"
          placeholder="Reason for the owner (shown when rejected)"
          aria-label="Reason for the owner"
          class="orb-input min-w-0 flex-1 rounded-lg border border-theme-border bg-theme-bg-input p-2 text-sm text-theme-text-primary focus:border-theme-accent focus:outline-none" />
        <SettingsButton
          v-if="bot.status !== 'rejected'"
          variant="danger-outline"
          :disabled="busy === bot.id"
          :data-testid="`bot-review-reject-${bot.id}`"
          @click="act(bot, 'reject')">
          {{ bot.status === "pending" ? "Reject" : "Decline request" }}
        </SettingsButton>
        <SettingsButton
          variant="primary"
          :disabled="busy === bot.id"
          :data-testid="`bot-review-approve-${bot.id}`"
          @click="act(bot, 'approve')">
          Approve
        </SettingsButton>
      </div>
    </div>

    <div>
      <h2 class="text-lg font-semibold text-theme-text-primary">Approved bots</h2>
      <p class="text-sm text-theme-text-muted">
        Change what a bot may do at any time. Suspending disconnects it and keeps it out until you
        lift the suspension.
      </p>
      <p v-if="loaded && active.length === 0" class="mt-2 text-sm text-theme-text-muted">
        No approved bots yet.
      </p>
      <ul class="mt-2 space-y-3">
        <li
          v-for="bot in active"
          :key="bot.id"
          class="rounded-xl border border-theme-border bg-theme-bg-secondary p-4"
          :data-testid="`bot-active-${bot.id}`">
          <BotSummary :bot="bot" />

          <div v-if="editing === bot.id" class="mt-3 space-y-3">
            <BotAccessPicker
              v-model:permissions="drafts[bot.id].permissions"
              v-model:intents="drafts[bot.id].intents"
              :approved-permissions="bot.permissions"
              :approved-intents="bot.intents"
              :disabled="busy === bot.id" />
            <div class="flex gap-2">
              <SettingsButton
                variant="primary"
                :disabled="busy === bot.id"
                :data-testid="`bot-access-save-${bot.id}`"
                @click="saveAccess(bot)">
                Save access
              </SettingsButton>
              <SettingsButton variant="ghost" @click="editing = ''">Cancel</SettingsButton>
            </div>
          </div>

          <div v-else-if="deleting === bot.id" class="mt-3 space-y-2">
            <p class="text-sm text-theme-text-secondary">
              Delete {{ bot.name }}? Its messages stay, shown as “Deleted bot”, and its role is
              removed. Its owner can't undo this.
            </p>
            <div class="flex gap-2">
              <SettingsButton
                variant="danger"
                :disabled="busy === bot.id"
                :data-testid="`bot-delete-confirm-${bot.id}`"
                @click="remove(bot)">
                Delete bot
              </SettingsButton>
              <SettingsButton variant="ghost" @click="deleting = ''">Cancel</SettingsButton>
            </div>
          </div>

          <div v-else class="mt-3 flex flex-wrap items-end gap-2">
            <SettingsButton
              v-if="bot.status === 'approved'"
              :disabled="busy === bot.id"
              :data-testid="`bot-access-edit-${bot.id}`"
              @click="startEdit(bot)">
              Edit access
            </SettingsButton>
            <template v-if="bot.status === 'approved'">
              <input
                v-model="drafts[bot.id].reason"
                type="text"
                maxlength="300"
                placeholder="Reason (optional)"
                aria-label="Suspension reason"
                class="orb-input min-w-0 flex-1 rounded-lg border border-theme-border bg-theme-bg-input px-2 py-1.5 text-sm text-theme-text-primary focus:border-theme-accent focus:outline-none" />
              <SettingsButton
                variant="danger-outline"
                :disabled="busy === bot.id"
                :data-testid="`bot-suspend-${bot.id}`"
                @click="act(bot, 'suspend')">
                Suspend
              </SettingsButton>
            </template>
            <SettingsButton
              v-else
              :disabled="busy === bot.id"
              :data-testid="`bot-unsuspend-${bot.id}`"
              @click="act(bot, 'unsuspend')">
              Lift suspension
            </SettingsButton>
            <SettingsButton
              :disabled="busy === bot.id"
              :data-testid="`bot-official-${bot.id}`"
              :title="
                bot.official
                  ? 'Remove the checkmark from its BOT badge'
                  : 'Adds a checkmark to its BOT badge: Official Orbital Bot. Only for bots we ship (official-bots/). A transfer to another owner removes it.'
              "
              @click="act(bot, bot.official ? 'unofficial' : 'official')">
              {{ bot.official ? "Remove official mark" : "Mark as official" }}
            </SettingsButton>
            <SettingsButton
              variant="danger-outline"
              :disabled="busy === bot.id"
              :data-testid="`bot-delete-${bot.id}`"
              @click="deleting = bot.id">
              Delete
            </SettingsButton>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue"
import { superadminApi } from "@/services/superadminApi"
import { useConnectionStore } from "@/stores"
import { BOT_INTENTS, type Bot, type BotIntent } from "@/types/bots"
import SettingsButton from "@/components/settings/ui/SettingsButton.vue"
import BotAccessPicker from "@/components/developer/BotAccessPicker.vue"
import BotSummary from "./BotSummary.vue"

/** Superadmin console → Bots: review and manage every bot (superadmin). */
const connectionStore = useConnectionStore()

const bots = ref<Bot[]>([])
const loaded = ref(false)
const loading = ref(false)
const error = ref("")
const busy = ref("")
const editing = ref("")
const deleting = ref("")

interface Draft {
  permissions: number
  intents: BotIntent[]
  reason: string
}
const drafts = reactive<Record<string, Draft>>({})

function hasRequest(bot: Bot): boolean {
  return (
    (bot.requested_permissions & ~bot.permissions) !== 0 ||
    bot.requested_intents.some((i) => !bot.intents.includes(i))
  )
}

const review = computed(() =>
  bots.value.filter(
    (b) =>
      b.status === "pending" ||
      b.status === "rejected" ||
      (b.status === "approved" && hasRequest(b)),
  ),
)
const active = computed(() =>
  bots.value.filter((b) => b.status === "approved" || b.status === "suspended"),
)

/** What approving grants by default: everything approved plus everything asked for. */
function resetDraft(bot: Bot, requested = true) {
  drafts[bot.id] = {
    permissions: requested ? bot.permissions | bot.requested_permissions : bot.permissions,
    intents: requested
      ? BOT_INTENTS.map((i) => i.id).filter(
          (i) => bot.intents.includes(i) || bot.requested_intents.includes(i),
        )
      : [...bot.intents],
    reason: drafts[bot.id]?.reason ?? "",
  }
}

function put(bot: Bot) {
  const i = bots.value.findIndex((b) => b.id === bot.id)
  if (i >= 0) bots.value.splice(i, 1, bot)
  else bots.value.push(bot)
  resetDraft(bot)
}

async function load() {
  loading.value = true
  error.value = ""
  try {
    const list = await superadminApi.listAllBots()
    bots.value = list
    for (const bot of list) resetDraft(bot)
    loaded.value = true
  } catch (e) {
    console.warn("[BotAdmin] Failed to load bots:", e)
    error.value = connectionStore.isOnline ? "Couldn't load bots." : "You're offline."
  } finally {
    loading.value = false
  }
}

async function run(bot: Bot, fn: () => Promise<void>) {
  busy.value = bot.id
  error.value = ""
  try {
    await fn()
  } catch (e) {
    console.warn("[BotAdmin] Action failed:", e)
    const message = e instanceof Error ? e.message.trim() : ""
    error.value = `${bot.name}: ${message && message.length < 200 ? message : "the action failed."}`
  } finally {
    busy.value = ""
  }
}

function act(
  bot: Bot,
  action: "approve" | "reject" | "suspend" | "unsuspend" | "official" | "unofficial",
) {
  const draft = drafts[bot.id]
  void run(bot, async () => {
    const review =
      action === "approve"
        ? { permissions: draft.permissions, intents: draft.intents }
        : action === "official" || action === "unofficial"
          ? {}
          : { reason: draft.reason.trim() }
    put(await superadminApi.reviewBot(bot.id, action, review))
    if (action !== "official" && action !== "unofficial") draft.reason = ""
  })
}

function startEdit(bot: Bot) {
  resetDraft(bot, false)
  editing.value = bot.id
}

function saveAccess(bot: Bot) {
  const draft = drafts[bot.id]
  void run(bot, async () => {
    put(
      await superadminApi.setBotAccess(bot.id, {
        permissions: draft.permissions,
        intents: draft.intents,
      }),
    )
    editing.value = ""
  })
}

function remove(bot: Bot) {
  void run(bot, async () => {
    await superadminApi.adminDeleteBot(bot.id)
    bots.value = bots.value.filter((b) => b.id !== bot.id)
    deleting.value = ""
  })
}

onMounted(load)
</script>
