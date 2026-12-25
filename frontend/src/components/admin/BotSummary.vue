<template>
  <div class="flex items-start gap-3">
    <UserAvatar
      :nickname="bot.name"
      :avatar-url="bot.avatar_url"
      :size="40"
      :status="bot.online ? 'online' : 'offline'"
      :show-status="bot.status === 'approved'" />
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-base font-medium text-theme-text-primary">{{ bot.name }}</span>
        <span
          class="rounded px-1.5 py-0.5 text-[11px] font-medium bg-theme-bg-tertiary text-theme-text-secondary">
          {{ STATUS_LABELS[bot.status] }}
        </span>
        <span
          v-if="bot.official"
          class="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium bg-theme-accent text-theme-text-on-accent"
          data-testid="bot-official">
          <PhCheck class="h-3 w-3" weight="bold" aria-hidden="true" />
          Official
        </span>
      </div>
      <div class="text-xs text-theme-text-muted">
        by {{ bot.owner_name || "unknown user" }} · created
        {{ new Date(bot.created_at).toLocaleDateString() }}
      </div>
      <p
        v-if="bot.description"
        class="mt-1 text-sm text-theme-text-secondary whitespace-pre-line break-words">
        {{ bot.description }}
      </p>
      <div v-if="bot.privacy_url || bot.tos_url" class="mt-1 flex flex-wrap gap-x-3 text-xs">
        <a
          v-if="bot.privacy_url"
          :href="bot.privacy_url"
          target="_blank"
          rel="noopener noreferrer"
          class="text-theme-accent hover:underline break-all"
          @click="handleExternalLinkClick($event, bot.privacy_url)"
          @auxclick="handleExternalLinkClick($event, bot.privacy_url)"
          >Privacy policy: {{ bot.privacy_url }}</a
        >
        <a
          v-if="bot.tos_url"
          :href="bot.tos_url"
          target="_blank"
          rel="noopener noreferrer"
          class="text-theme-accent hover:underline break-all"
          @click="handleExternalLinkClick($event, bot.tos_url)"
          @auxclick="handleExternalLinkClick($event, bot.tos_url)"
          >Terms of service: {{ bot.tos_url }}</a
        >
      </div>
      <p
        v-if="bot.status === 'approved' || bot.status === 'suspended'"
        class="mt-1 text-xs text-theme-text-muted">
        Can: {{ permissionNames }}. Events: {{ intentNames }}.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { PhCheck } from "@phosphor-icons/vue"
import { BOT_INTENTS, type Bot } from "@/types/bots"
import { PERMISSION_INFO, Permission } from "@/types/permissions"
import { handleExternalLinkClick } from "@/utils/externalLink"
import UserAvatar from "@/components/UserAvatar.vue"

/** One bot's name, owner, status, description, links and access (superadmin console → Bots). */
const props = defineProps<{ bot: Bot }>()

const STATUS_LABELS: Record<Bot["status"], string> = {
  pending: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
  suspended: "Suspended",
}

const permissionNames = computed(() => {
  const names = PERMISSION_INFO.filter(
    (p) => (props.bot.permissions & Permission[p.key]) !== 0,
  ).map((p) => p.label)
  return names.length ? names.join(", ") : "none"
})

const intentNames = computed(
  () =>
    BOT_INTENTS.filter((i) => props.bot.intents.includes(i.id))
      .map((i) => i.label)
      .join(", ") || "none",
)
</script>
