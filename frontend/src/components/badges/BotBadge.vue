<template>
  <span
    v-if="user?.is_bot"
    class="orb-bot-badge inline-flex items-center gap-0.5 flex-shrink-0 rounded px-1 py-px text-[10px] font-semibold leading-tight tracking-wide bg-theme-accent text-theme-text-on-accent"
    :class="{ 'orb-bot-badge--official': official }"
    :title="official ? 'Official Orbital Bot' : 'Bot: an account run by someone\'s code'"
    :aria-label="official ? 'Official Orbital Bot' : 'Bot'"
    :data-testid="official ? 'bot-badge-official' : 'bot-badge'">
    <PhCheck v-if="official" class="h-2.5 w-2.5" weight="bold" aria-hidden="true" />
    BOT
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { PhCheck } from "@phosphor-icons/vue"
import { useUsersStore } from "@/stores"

/**
 * The "BOT" tag next to a bot's name, with a checkmark for official bots
 * (marked by the super admin in Admin → Bots). Renders nothing for people,
 * so it can sit beside any name. `orb-bot-badge` and
 * `orb-bot-badge--official` are theme hooks: keep the classes.
 */
const props = defineProps<{ userId: string }>()
const usersStore = useUsersStore()

const user = computed(() => usersStore.allUsers.find((u) => u.id === props.userId))
const official = computed(() => !!user.value?.is_official_bot)
</script>
