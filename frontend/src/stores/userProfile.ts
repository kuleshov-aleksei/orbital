import { defineStore } from "pinia"
import { ref, shallowRef } from "vue"
import { useUsersStore } from "./users"

// The one user profile popover (mounted in App.vue). Any avatar or name can
// open it: the popover closes on any outside click, so it must live at the
// app root, not inside the component that shows the avatar.
export const useUserProfileStore = defineStore("userProfile", () => {
  const usersStore = useUsersStore()

  const userId = ref<string | null>(null)
  // The clicked element; the popover is positioned next to it.
  const anchor = shallowRef<HTMLElement | null>(null)

  function close() {
    userId.value = null
    anchor.value = null
  }

  // Unknown ids (the "system" sender, deleted users) have no profile to show.
  function open(id: string, el: HTMLElement) {
    if (!usersStore.allUsers.some((u) => u.id === id)) return
    // The popover is teleported to <body>, so it can't show over a fullscreen video.
    if (typeof document !== "undefined" && document.fullscreenElement) return
    userId.value = id
    anchor.value = el
  }

  // A second click on the same element closes it again.
  function toggle(id: string, el: HTMLElement) {
    if (userId.value === id && anchor.value === el) {
      close()
      return
    }
    open(id, el)
  }

  // For template handlers: `@click.stop="profile.openFromEvent(id, $event)"`.
  function openFromEvent(id: string, event: Event) {
    const el = event.currentTarget as HTMLElement | null
    if (el) toggle(id, el)
  }

  return { userId, anchor, open, close, toggle, openFromEvent }
})
