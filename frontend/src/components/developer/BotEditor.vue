<template>
  <form class="space-y-4" data-testid="bot-editor" @submit.prevent="submit">
    <div>
      <label :for="`${uid}-name`" class="block text-sm font-medium text-theme-text-primary mb-1">
        Name
      </label>
      <input
        :id="`${uid}-name`"
        v-model="name"
        type="text"
        maxlength="32"
        required
        class="w-full rounded-md border border-theme-border bg-theme-bg-tertiary px-3 py-2 text-sm text-theme-text-primary focus:outline-none focus:ring-2 focus:ring-theme-accent"
        data-testid="bot-name" />
    </div>
    <div>
      <label :for="`${uid}-desc`" class="block text-sm font-medium text-theme-text-primary mb-1">
        Description
      </label>
      <textarea
        :id="`${uid}-desc`"
        v-model="description"
        rows="3"
        maxlength="400"
        class="w-full rounded-md border border-theme-border bg-theme-bg-tertiary px-3 py-2 text-sm text-theme-text-primary focus:outline-none focus:ring-2 focus:ring-theme-accent"
        placeholder="What does your bot do?"
        data-testid="bot-description" />
    </div>
    <div class="grid gap-3 sm:grid-cols-2">
      <div>
        <label
          :for="`${uid}-privacy`"
          class="block text-sm font-medium text-theme-text-primary mb-1">
          Privacy policy link
        </label>
        <input
          :id="`${uid}-privacy`"
          v-model="privacyUrl"
          type="url"
          placeholder="https://"
          class="w-full rounded-md border border-theme-border bg-theme-bg-tertiary px-3 py-2 text-sm text-theme-text-primary focus:outline-none focus:ring-2 focus:ring-theme-accent"
          data-testid="bot-privacy-url" />
      </div>
      <div>
        <label :for="`${uid}-tos`" class="block text-sm font-medium text-theme-text-primary mb-1">
          Terms of service link
        </label>
        <input
          :id="`${uid}-tos`"
          v-model="tosUrl"
          type="url"
          placeholder="https://"
          class="w-full rounded-md border border-theme-border bg-theme-bg-tertiary px-3 py-2 text-sm text-theme-text-primary focus:outline-none focus:ring-2 focus:ring-theme-accent"
          data-testid="bot-tos-url" />
      </div>
    </div>

    <p class="text-xs text-theme-text-muted">
      Every bot is reviewed by the server owner before it can connect. Removing a permission applies
      at once; adding one waits for review again.
    </p>
    <BotAccessPicker
      v-model:permissions="permissions"
      v-model:intents="intents"
      :approved-permissions="
        bot?.status === 'approved' || bot?.status === 'suspended' ? bot.permissions : undefined
      "
      :approved-intents="
        bot?.status === 'approved' || bot?.status === 'suspended' ? bot.intents : undefined
      " />

    <p v-if="error" class="text-xs text-theme-danger" data-testid="bot-editor-error">{{ error }}</p>
    <div class="flex gap-2">
      <SettingsButton
        variant="primary"
        type="submit"
        :disabled="saving || !connectionStore.isOnline"
        data-testid="bot-save">
        {{ bot ? "Save" : "Create bot" }}
      </SettingsButton>
      <SettingsButton variant="ghost" @click="emit('cancel')">Cancel</SettingsButton>
    </div>
  </form>
</template>

<script setup lang="ts">
import { ref, useId } from "vue"
import { useConnectionStore } from "@/stores"
import type { Bot, BotInput, BotIntent } from "@/types/bots"
import SettingsButton from "@/components/settings/ui/SettingsButton.vue"
import BotAccessPicker from "./BotAccessPicker.vue"

/**
 * Create or edit a bot (docs/specs/BOTS.md §9). The permissions and intents
 * shown are what the owner wants: approved plus waiting for review.
 */
const props = defineProps<{ bot?: Bot; saving?: boolean; error?: string }>()
const emit = defineEmits<{ save: [input: BotInput]; cancel: [] }>()

const connectionStore = useConnectionStore()
const uid = useId()

const name = ref(props.bot?.name ?? "")
const description = ref(props.bot?.description ?? "")
const privacyUrl = ref(props.bot?.privacy_url ?? "")
const tosUrl = ref(props.bot?.tos_url ?? "")
const permissions = ref<number>(
  props.bot ? props.bot.permissions | props.bot.requested_permissions : 0,
)
const intents = ref<BotIntent[]>(
  props.bot ? [...new Set([...props.bot.intents, ...props.bot.requested_intents])] : ["pings"],
)

function submit() {
  emit("save", {
    name: name.value.trim(),
    description: description.value.trim(),
    privacyUrl: privacyUrl.value.trim(),
    tosUrl: tosUrl.value.trim(),
    permissions: permissions.value,
    intents: intents.value,
  })
}
</script>
