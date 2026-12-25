import { useModalStore } from "@/stores/modal"
import { useUserStore } from "@/stores/user"

/**
 * "Log out" from settings. Guests have no server account to sign back into, so
 * for them this removes the guest for good; only the question differs.
 */
export function useLogout() {
  const userStore = useUserStore()
  const modalStore = useModalStore()

  async function logout(): Promise<void> {
    if (userStore.isGuest) {
      if (!confirm("This will remove your guest account data from this device. Continue?")) return
    } else if (
      !confirm("This will clear your session and you'll need to log in again. Continue?")
    ) {
      return
    }
    // Guests too: their cached chats and drafts must not stay on the device.
    await userStore.logout()
    modalStore.closeModal()
  }

  return { logout }
}
