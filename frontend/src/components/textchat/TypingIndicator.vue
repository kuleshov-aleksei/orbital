<template>
  <div
    class="orb-typing h-4 px-4 text-xs leading-4 text-theme-text-muted truncate"
    :class="{ 'bg-theme-bg-primary': label }"
    aria-live="polite">
    <template v-if="label">
      <span class="typing-dots" aria-hidden="true"><span /><span /><span /></span>
      <span :title="label">{{ label }}</span>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { useTextChatStore, useUsersStore } from "@/stores"
import { typingLabel } from "@/services/typingPhrases"

const props = defineProps<{ roomId: string }>()

const textChatStore = useTextChatStore()
const usersStore = useUsersStore()

const label = computed(() => {
  const ids = textChatStore.typingUsers(props.roomId)
  const users = ids.map((id) => usersStore.allUsers.find((u) => u.id === id))
  const names = ids.map((id) => usersStore.knownName(id) ?? "Someone")
  if (names.length === 0) return ""
  // A lone typer gets their own phrase ("{name} is smashing the keyboard").
  if (names.length === 1) {
    return typingLabel(
      names[0],
      users[0]?.typing_phrases,
      textChatStore.typingPhrase(props.roomId, ids[0]),
    )
  }
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing…`
  return "Several people are typing…"
})
</script>

<style scoped>
.typing-dots {
  display: inline-flex;
  gap: 2px;
  margin-right: 6px;
  vertical-align: middle;
}
.typing-dots span {
  width: 4px;
  height: 4px;
  border-radius: 9999px;
  background: currentColor;
  animation: typing-bounce 1.2s infinite ease-in-out;
}
.typing-dots span:nth-child(2) {
  animation-delay: 0.15s;
}
.typing-dots span:nth-child(3) {
  animation-delay: 0.3s;
}
@keyframes typing-bounce {
  0%,
  60%,
  100% {
    opacity: 0.3;
  }
  30% {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .typing-dots span {
    animation: none;
  }
}
</style>
