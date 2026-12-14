<template>
  <Teleport to="body">
    <div
      class="orb-modal-backdrop fixed inset-0 bg-theme-backdrop flex items-center justify-center z-50 p-4"
      data-testid="edit-reminder-modal"
      @click.self="close"
      @keydown.escape="close">
      <form
        class="bg-theme-bg-secondary rounded-lg p-6 w-full max-w-md shadow-xl"
        @submit.prevent="save">
        <h2 class="text-lg font-semibold text-theme-text-primary mb-2 flex items-center gap-2">
          <PhAlarm class="w-5 h-5 text-theme-text-muted" />
          {{ confirmCancel ? "Cancel reminder?" : "Edit reminder" }}
        </h2>

        <p v-if="confirmCancel" class="text-sm text-theme-text-secondary mb-4">
          You won't be reminded {{ whenText }}. The message stays in the channel.
        </p>

        <template v-else>
          <label class="block text-sm text-theme-text-secondary mb-1" for="reminder-when">
            Remind me at
          </label>
          <DateTimeField
            id="reminder-when"
            ref="whenInput"
            v-model="whenTs"
            :min="minTs"
            :max="maxTs"
            data-testid="reminder-when" />
          <div class="flex flex-wrap gap-2 mt-2">
            <button
              v-for="chip in chips"
              :key="chip.label"
              type="button"
              class="orb-button orb-button-secondary px-2.5 py-1 rounded-full text-xs bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-secondary transition-colors"
              @click="whenTs = chip.at()">
              {{ chip.label }}
            </button>
          </div>
        </template>

        <div
          v-if="target.note"
          class="mt-4 p-3 rounded-lg bg-theme-bg-tertiary border border-theme-border text-sm text-theme-text-secondary break-words max-h-32 overflow-hidden">
          <EmojiText :text="target.note" />
        </div>

        <p
          v-if="errorText"
          class="mt-3 text-sm text-theme-danger"
          role="alert"
          data-testid="reminder-error">
          {{ errorText }}
        </p>

        <div class="flex gap-3 mt-5">
          <template v-if="confirmCancel">
            <button
              type="button"
              class="orb-button orb-button-secondary flex-1 px-4 py-2 bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded-lg transition-colors"
              @click="close">
              Keep it
            </button>
            <button
              ref="confirmButton"
              type="button"
              class="orb-button orb-button-danger flex-1 px-4 py-2 bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded-lg transition-colors disabled:opacity-50"
              :disabled="busy || !online"
              data-testid="reminder-confirm-cancel"
              @click="cancelIt">
              Cancel reminder
            </button>
          </template>
          <template v-else>
            <button
              type="button"
              class="px-3 py-2 text-theme-danger hover:text-theme-danger rounded-lg transition-colors disabled:opacity-50 mr-auto"
              :disabled="busy || !online"
              data-testid="reminder-cancel-in-modal"
              @click="cancelIt">
              Cancel reminder
            </button>
            <button
              type="button"
              class="orb-button orb-button-secondary px-4 py-2 bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded-lg transition-colors"
              @click="close">
              Close
            </button>
            <button
              type="submit"
              class="orb-button orb-button-primary px-4 py-2 bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded-lg transition-colors disabled:opacity-50"
              :disabled="busy || !online || !!localError || unchanged"
              data-testid="reminder-save">
              Save
            </button>
          </template>
        </div>
      </form>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from "vue"
import { PhAlarm } from "@phosphor-icons/vue"
import EmojiText from "@/components/common/EmojiText.vue"
import DateTimeField from "@/components/common/DateTimeField.vue"
import { useConnectionStore, useTextChatStore } from "@/stores"
import type { ReminderEditorTarget } from "@/stores/textChat"
import { formatDate, formatTime } from "@/components/common/dateTimeField"
import { MIN_REMINDER_DELAY_MS, reminderTimeError, tomorrowMorning } from "./reminderTime"

// Mounted once in App.vue from textChatStore.reminderEditor, so it opens
// from the message card, the mobile action sheet and /reminders rows alike.
const props = defineProps<{
  target: ReminderEditorTarget
  confirmCancel: boolean
}>()
const messageId = props.target.messageId
const whenText = `${formatDate(props.target.dueAtTs)} ${formatTime(props.target.dueAtTs)}`

const textChatStore = useTextChatStore()
const connectionStore = useConnectionStore()

const now = ref(Date.now())
const ticker = setInterval(() => (now.value = Date.now()), 15_000)
onUnmounted(() => clearInterval(ticker))

// Minute precision, like the fields.
const original = Math.floor(props.target.dueAtTs / 60_000) * 60_000
const whenTs = ref<number | null>(original)
const unchanged = computed(() => whenTs.value === original)

const minTs = computed(() => now.value + MIN_REMINDER_DELAY_MS)
const maxTs = computed(() => {
  const d = new Date(now.value)
  d.setFullYear(d.getFullYear() + 1)
  return d.getTime()
})

const chips = [
  { label: "+1 hour", at: () => (whenTs.value ?? Date.now()) + 3_600_000 },
  { label: "+1 day", at: () => (whenTs.value ?? Date.now()) + 86_400_000 },
  { label: "Tomorrow 9:00", at: () => tomorrowMorning(Date.now()) },
]

const online = computed(() => connectionStore.isOnline)
const busy = computed(() => !!textChatStore.reminderBusy[messageId])
const localError = computed(() =>
  unchanged.value ? "" : reminderTimeError(whenTs.value, now.value),
)
const errorText = computed(() => {
  if (!online.value) return "Changing a reminder needs a connection"
  return textChatStore.reminderErrors[messageId] || localError.value
})

function close() {
  textChatStore.closeReminderEditor()
}

function save() {
  if (busy.value || !online.value || localError.value || unchanged.value || whenTs.value === null) {
    return
  }
  textChatStore.rescheduleReminder(messageId, whenTs.value)
}

function cancelIt() {
  if (busy.value || !online.value) return
  textChatStore.cancelReminder(messageId)
}

const whenInput = useTemplateRef<InstanceType<typeof DateTimeField>>("whenInput")
const confirmButton = useTemplateRef<HTMLButtonElement>("confirmButton")
onMounted(() => (props.confirmCancel ? confirmButton.value : whenInput.value)?.focus())
</script>
