<template>
  <!-- A form a bot opened (docs/specs/BOTS.md §8.4); stores/botInteractions.ts. -->
  <Teleport to="body">
    <div
      class="orb-modal-backdrop fixed inset-0 bg-theme-backdrop flex items-center justify-center z-50 p-4"
      data-testid="bot-modal"
      @click.self="close"
      @keydown.escape.prevent="close">
      <form
        class="bg-theme-bg-secondary rounded-lg p-6 w-full max-w-md shadow-xl max-h-[90vh] overflow-y-auto"
        novalidate
        @submit.prevent="submit">
        <div class="flex items-center gap-2 mb-4 min-w-0">
          <UserAvatar :user-id="modal.bot_id" :size="24" :show-status="false" />
          <span class="text-sm text-theme-text-muted truncate">{{ botName }}</span>
          <BotBadge :user-id="modal.bot_id" />
        </div>
        <h2 class="text-lg font-semibold text-theme-text-primary mb-4 break-words">
          {{ modal.title }}
        </h2>

        <div v-for="(input, i) in modal.inputs" :key="input.custom_id" class="mb-4">
          <label
            class="block text-sm font-medium text-theme-text-secondary mb-1"
            :for="fieldId(input.custom_id)">
            {{ input.label }}<span v-if="input.required" class="text-theme-danger"> *</span>
          </label>
          <textarea
            v-if="input.style === 'paragraph'"
            :id="fieldId(input.custom_id)"
            :ref="(el) => setField(i, el)"
            v-model="values[input.custom_id]"
            rows="4"
            :placeholder="input.placeholder"
            :maxlength="input.max_length"
            :aria-invalid="!!fieldErrors[input.custom_id] || undefined"
            class="w-full px-3 py-2 rounded-lg bg-theme-bg-tertiary text-theme-text-primary border border-theme-border focus:outline-none focus:border-theme-accent resize-y"
            data-testid="bot-modal-input"
            @input="delete fieldErrors[input.custom_id]" />
          <input
            v-else
            :id="fieldId(input.custom_id)"
            :ref="(el) => setField(i, el)"
            v-model="values[input.custom_id]"
            type="text"
            :placeholder="input.placeholder"
            :maxlength="input.max_length"
            :aria-invalid="!!fieldErrors[input.custom_id] || undefined"
            class="w-full px-3 py-2 rounded-lg bg-theme-bg-tertiary text-theme-text-primary border border-theme-border focus:outline-none focus:border-theme-accent"
            data-testid="bot-modal-input"
            @input="delete fieldErrors[input.custom_id]" />
          <p
            v-if="fieldErrors[input.custom_id]"
            class="mt-1 text-xs text-theme-danger"
            data-testid="bot-modal-field-error">
            {{ fieldErrors[input.custom_id] }}
          </p>
        </div>

        <p
          v-if="modal.error"
          class="mb-3 text-sm text-theme-danger"
          role="alert"
          data-testid="bot-modal-error">
          {{ modal.error }}
        </p>
        <p class="mb-4 text-xs text-theme-text-muted">
          What you enter is sent to {{ botName }}, run by its developer.
        </p>

        <div class="flex gap-3 justify-end">
          <button
            type="button"
            class="orb-button orb-button-secondary px-4 py-2 bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary rounded-lg transition-colors"
            @click="close">
            Cancel
          </button>
          <button
            type="submit"
            class="orb-button orb-button-primary px-4 py-2 bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded-lg transition-colors disabled:opacity-50"
            :disabled="!!modal.submitting"
            data-testid="bot-modal-submit">
            {{ modal.submitting ? "Sending…" : "Submit" }}
          </button>
        </div>
      </form>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive } from "vue"
import UserAvatar from "@/components/UserAvatar.vue"
import BotBadge from "@/components/badges/BotBadge.vue"
import { useUsersStore } from "@/stores"
import { useBotInteractionsStore, type OpenBotModal } from "@/stores/botInteractions"
import { checkModalValues } from "./modalValues"

const props = defineProps<{ modal: OpenBotModal }>()

const interactions = useBotInteractionsStore()
const usersStore = useUsersStore()

const botName = computed(() => usersStore.displayName(props.modal.bot_id))
const values = reactive<Record<string, string>>(
  Object.fromEntries(props.modal.inputs.map((i) => [i.custom_id, i.value ?? ""])),
)
const fieldErrors = reactive<Record<string, string>>({})

const fields: (HTMLInputElement | HTMLTextAreaElement | null)[] = []
function setField(i: number, el: unknown) {
  fields[i] = el as HTMLInputElement | HTMLTextAreaElement | null
}
const fieldId = (id: string) => `bot-modal-${props.modal.interaction_id}-${id}`

onMounted(() => {
  void nextTick(() => fields[0]?.focus())
})

function close() {
  interactions.closeModal()
}

function submit() {
  for (const k of Object.keys(fieldErrors)) delete fieldErrors[k]
  const errors = checkModalValues(props.modal.inputs, values)
  if (Object.keys(errors).length) {
    Object.assign(fieldErrors, errors)
    const first = props.modal.inputs.findIndex((i) => errors[i.custom_id])
    fields[first]?.focus()
    return
  }
  interactions.submitModal({ ...values })
}
</script>
