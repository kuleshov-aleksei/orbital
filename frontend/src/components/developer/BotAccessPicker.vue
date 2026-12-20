<template>
  <div class="space-y-4" data-testid="bot-access-picker">
    <fieldset>
      <legend class="text-sm font-medium text-theme-text-primary mb-1">Event access</legend>
      <ul class="space-y-1">
        <li v-for="intent in BOT_INTENTS" :key="intent.id">
          <label class="flex items-start gap-2 cursor-pointer select-none py-1">
            <input
              type="checkbox"
              class="accent-theme-accent mt-0.5"
              :checked="intents.includes(intent.id)"
              :disabled="disabled"
              :data-testid="`bot-intent-${intent.id}`"
              @change="toggleIntent(intent.id, ($event.target as HTMLInputElement).checked)" />
            <span class="min-w-0">
              <span class="text-sm text-theme-text-primary">{{ intent.label }}</span>
              <span
                v-if="marker(intentState(intent.id))"
                class="ml-2 text-[11px] font-medium"
                :class="markerClass(intentState(intent.id))">
                {{ marker(intentState(intent.id)) }}
              </span>
              <span class="block text-xs text-theme-text-muted">{{ intent.description }}</span>
            </span>
          </label>
        </li>
      </ul>
    </fieldset>

    <fieldset v-for="group in groups" :key="group.id">
      <legend class="text-sm font-medium text-theme-text-primary mb-1">{{ group.label }}</legend>
      <ul class="space-y-1">
        <li v-for="p in group.items" :key="p.key">
          <label class="flex items-start gap-2 cursor-pointer select-none py-1">
            <input
              type="checkbox"
              class="accent-theme-accent mt-0.5"
              :checked="(permissions & Permission[p.key]) !== 0"
              :disabled="disabled"
              :data-testid="`bot-perm-${p.key}`"
              @change="
                togglePerm(Permission[p.key], ($event.target as HTMLInputElement).checked)
              " />
            <span class="min-w-0">
              <span class="text-sm text-theme-text-primary">{{ p.label }}</span>
              <span
                v-if="marker(permState(Permission[p.key]))"
                class="ml-2 text-[11px] font-medium"
                :class="markerClass(permState(Permission[p.key]))">
                {{ marker(permState(Permission[p.key])) }}
              </span>
              <span class="block text-xs text-theme-text-muted">{{ p.description }}</span>
              <span
                v-if="p.key === 'ListenVoice' && (permissions & Permission.ListenVoice) !== 0"
                class="block text-xs text-theme-warning"
                data-testid="bot-listen-warning">
                The bot's operator receives the voices of everyone in the rooms it joins. Grant this
                only to bots that need to hear people.
              </span>
            </span>
          </label>
        </li>
      </ul>
    </fieldset>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { BOT_INTENTS, type BotIntent } from "@/types/bots"
import { Permission, PERMISSION_INFO, type PermissionName } from "@/types/permissions"

/**
 * Picks a bot's permissions and event access. With
 * `approvedPermissions` / `approvedIntents` it marks what will wait for the
 * super admin ("Needs review") and what goes away ("Removed").
 */
const props = defineProps<{
  permissions: number
  intents: BotIntent[]
  approvedPermissions?: number
  approvedIntents?: BotIntent[]
  disabled?: boolean
}>()

const emit = defineEmits<{
  "update:permissions": [value: number]
  "update:intents": [value: BotIntent[]]
}>()

// Voice permissions a bot can use, worded for bots. Bots get these only from
// their own role (never from @everyone), so they are asked for here.
const BOT_VOICE: Array<{ key: PermissionName; description: string }> = [
  { key: "Connect", description: "Join voice rooms" },
  { key: "Speak", description: "Play audio in a voice room" },
  { key: "Screenshare", description: "Stream video to a voice room, shown as a screen share" },
  { key: "ListenVoice", description: "Hear what members say in a voice room it joined" },
]

const groups = computed(() => [
  {
    id: "server",
    label: "Server permissions",
    items: PERMISSION_INFO.filter((p) => p.group === "server"),
  },
  {
    id: "room",
    label: "Room permissions",
    items: PERMISSION_INFO.filter((p) => p.group === "room"),
  },
  {
    id: "voice",
    label: "Voice permissions",
    items: BOT_VOICE.map((v) => {
      const info = PERMISSION_INFO.find((p) => p.key === v.key)
      return { key: v.key, label: info?.label ?? v.key, description: v.description }
    }),
  },
])

type State = "" | "pending" | "removed"

function permState(bit: number): State {
  if (props.approvedPermissions === undefined) return ""
  const wanted = (props.permissions & bit) !== 0
  const approved = (props.approvedPermissions & bit) !== 0
  if (wanted && !approved) return "pending"
  if (!wanted && approved) return "removed"
  return ""
}

function intentState(id: BotIntent): State {
  if (!props.approvedIntents) return ""
  const wanted = props.intents.includes(id)
  const approved = props.approvedIntents.includes(id)
  if (wanted && !approved) return "pending"
  if (!wanted && approved) return "removed"
  return ""
}

function marker(state: State): string {
  if (state === "pending") return "Needs review"
  if (state === "removed") return "Removed on save"
  return ""
}

function markerClass(state: State): string {
  return state === "removed" ? "text-theme-danger" : "text-theme-warning"
}

function togglePerm(bit: number, on: boolean) {
  emit("update:permissions", on ? props.permissions | bit : props.permissions & ~bit)
}

function toggleIntent(id: BotIntent, on: boolean) {
  const next = props.intents.filter((i) => i !== id)
  if (on) next.push(id)
  emit(
    "update:intents",
    BOT_INTENTS.map((i) => i.id).filter((i) => next.includes(i)),
  )
}
</script>
