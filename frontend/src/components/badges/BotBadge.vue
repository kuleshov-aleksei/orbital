<template>
  <span
    v-if="isBot"
    class="orb-bot-badge inline-flex items-center flex-shrink-0 rounded px-1 py-px text-[10px] font-semibold leading-tight tracking-wide bg-theme-accent text-theme-text-on-accent"
    title="Bot: an account run by someone's code"
    data-testid="bot-badge">
    BOT
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { useUsersStore } from "@/stores"

/**
 * The "BOT" tag next to a bot's name (docs/specs/BOTS.md §8.8). Renders
 * nothing for people, so it can sit beside any name. `orb-bot-badge` is a
 * theme hook: keep the class.
 */
const props = defineProps<{ userId: string }>()
const usersStore = useUsersStore()

const isBot = computed(() => usersStore.allUsers.some((u) => u.id === props.userId && u.is_bot))
</script>
