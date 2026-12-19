<template>
  <!-- The options of a bot's slash command. Sits above the composer like
       the suggestion list; the server checks every value again. -->
  <form
    class="orb-menu absolute bottom-full left-0 right-0 mb-2 z-20 rounded-lg border border-theme-border bg-theme-bg-secondary shadow-lg p-3 max-h-[60vh] overflow-y-auto"
    :aria-label="`/${command.name}`"
    data-testid="bot-command-form"
    novalidate
    @submit.prevent="submit"
    @keydown.esc.prevent.stop="$emit('close')">
    <div class="flex items-start gap-2">
      <UserAvatar :user-id="command.bot_id" :size="28" :show-status="false" />
      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-1.5 min-w-0">
          <span class="font-semibold text-sm text-theme-text-primary truncate"
            >/{{ command.name }}</span
          >
          <span class="text-xs text-theme-text-muted truncate">{{ command.bot_name }}</span>
          <BotBadge :user-id="command.bot_id" />
        </div>
        <p class="text-xs text-theme-text-secondary break-words">{{ command.description }}</p>
      </div>
      <button
        type="button"
        class="p-1 rounded text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-bg-hover"
        aria-label="Close"
        data-testid="bot-command-close"
        @click="$emit('close')">
        <PhX class="w-4 h-4" />
      </button>
    </div>

    <div v-if="command.options.length" class="mt-3 grid gap-2.5 sm:grid-cols-2">
      <label
        v-for="(o, i) in command.options"
        :key="o.name"
        class="flex flex-col gap-1 min-w-0"
        :data-testid="`bot-option-${o.name}`">
        <span class="text-xs font-semibold text-theme-text-secondary">
          {{ o.name }}<span v-if="o.required" class="text-theme-danger" aria-hidden="true">*</span>
          <span class="font-normal text-theme-text-muted"> · {{ o.description }}</span>
        </span>
        <select
          v-if="selectItems(o)"
          :ref="(el) => setFirst(el, i)"
          v-model="values[o.name]"
          :class="field"
          :required="o.required">
          <option value="">{{ o.required ? "Choose…" : "None" }}</option>
          <option v-for="item in selectItems(o)" :key="item.value" :value="item.value">
            {{ item.label }}
          </option>
        </select>
        <input
          v-else
          :ref="(el) => setFirst(el, i)"
          v-model="values[o.name]"
          :class="field"
          :type="o.type === 'string' ? 'text' : 'number'"
          :step="o.type === 'integer' ? 1 : 'any'"
          :min="o.min_value"
          :max="o.max_value"
          :maxlength="o.max_length"
          :required="o.required"
          autocomplete="off" />
        <span v-if="errors[o.name]" class="text-xs text-theme-danger" role="alert">{{
          errors[o.name]
        }}</span>
      </label>
    </div>

    <div class="mt-3 flex items-center justify-end gap-2">
      <span class="mr-auto text-[11px] text-theme-text-muted"
        >{{ command.bot_name }} gets the options you send and your name.</span
      >
      <button
        ref="submitButton"
        type="submit"
        class="px-3 py-1.5 rounded-md text-sm font-semibold bg-theme-accent text-theme-text-on-accent hover:opacity-90"
        data-testid="bot-command-submit">
        Send /{{ command.name }}
      </button>
    </div>
  </form>
</template>

<script setup lang="ts">
import { nextTick, onMounted, reactive, ref, useTemplateRef } from "vue"
import { PhX } from "@phosphor-icons/vue"
import UserAvatar from "@/components/UserAvatar.vue"
import BotBadge from "@/components/badges/BotBadge.vue"
import { usePermissionsStore, useRoomStore, useUsersStore } from "@/stores"
import { emojiTextToPlain } from "@/services/emoji/inlineText"
import type { AvailableBotCommand, BotCommandOption } from "@/types/bots"
import { buildOptions, type BotOptionValue } from "@/utils/botCommands"

const props = defineProps<{
  command: AvailableBotCommand
  /** Text typed after "/name": fills the first text option. */
  initialText?: string
}>()

const emit = defineEmits<{
  close: []
  submit: [options: Record<string, BotOptionValue>]
}>()

const usersStore = useUsersStore()
const roomStore = useRoomStore()
const permissionsStore = usePermissionsStore()

const field =
  "w-full rounded-md border border-theme-border bg-theme-bg-primary px-2 py-1.5 text-sm text-theme-text-primary focus:outline-none focus:border-theme-accent"

// Number inputs put numbers here (v-model casts them); buildOptions copes.
const values = reactive<Record<string, string | number>>({})
const errors = ref<Record<string, string>>({})
for (const o of props.command.options) values[o.name] = ""
const firstText = props.command.options.find((o) => o.type === "string" && !o.choices?.length)
if (firstText && props.initialText) values[firstText.name] = props.initialText

let firstField: HTMLElement | null = null
function setFirst(el: unknown, i: number) {
  if (i === 0 && el instanceof HTMLElement) firstField = el
}
const submitButton = useTemplateRef<HTMLButtonElement>("submitButton")

onMounted(async () => {
  await nextTick()
  ;(firstField ?? submitButton.value)?.focus()
})

/** The choices of a select field, or null for a typed field. */
function selectItems(o: BotCommandOption): { value: string; label: string }[] | null {
  if (o.choices?.length) return o.choices.map((c) => ({ value: String(c.value), label: c.name }))
  switch (o.type) {
    case "boolean":
      return [
        { value: "true", label: "True" },
        { value: "false", label: "False" },
      ]
    case "user":
      return [...usersStore.allUsers]
        .map((u) => ({ value: u.id, label: usersStore.displayName(u.id) }))
        .sort((a, b) => a.label.localeCompare(b.label))
    case "channel":
      return roomStore.rooms
        .filter((r) => r.type !== "dm")
        .map((r) => ({ value: r.id, label: emojiTextToPlain(r.name) }))
    case "role":
      return permissionsStore.roles.map((r) => ({ value: r.id, label: r.name }))
    default:
      return null
  }
}

function submit() {
  const built = buildOptions(props.command, values)
  errors.value = built.errors
  if (Object.keys(built.errors).length) return
  emit("submit", built.options)
}
</script>
