import { useModalStore } from "@/stores/modal"
import { useUserStore } from "@/stores/user"
import { leaveCall } from "@/services/callMembership"

/**
 * "Log out" from settings. Guests have no server account to sign back into, so
 * for them this clears the guest identity from this device instead.
 */
export function useLogout() {
  const userStore = useUserStore()
  const modalStore = useModalStore()

  async function logout(): Promise<void> {
    if (userStore.isGuest) {
      if (!confirm("This will remove your guest account data from this device. Continue?")) return
      await leaveCall()
      userStore.clearUser()
    } else {
      if (!confirm("This will clear your session and you'll need to log in again. Continue?")) {
        return
      }
      await userStore.logout()
    }
    modalStore.closeModal()
  }

  return { logout }
}
