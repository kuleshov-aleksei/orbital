import { defineStore } from "pinia"
import { ref, computed } from "vue"
import { isElectron } from "@/services/electron"
import { isCapacitor } from "@/services/platform"

export type ConnectionQuality = "sub-wave" | "excellent" | "good" | "fair" | "poor"
export type MobileView = "rooms" | "room"

export type UpdateState =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "installing"
  | "error"
  | "not-available"

export const useAppStore = defineStore("app", () => {
  // State
  const isLoading = ref(false)
  const errorMessage = ref("")
  const isMobile = ref(false)
  const mobileView = ref<MobileView>("rooms")
  const mobileUserSidebarOpen = ref(false)
  const mobileSidebarOpen = ref(false)
  // A swipe is dragging the open chat aside: the room list shows under it.
  const mobileBackPeek = ref(false)

  // Connection state
  const connectionPing = ref(0)
  const connectionQuality = ref<ConnectionQuality>("excellent")

  // Update state
  const updateState = ref<UpdateState>("idle")
  const updateError = ref<string | null>(null)
  const updateProgress = ref({
    percent: 0,
    transferred: 0,
    total: 0,
  })

  // Getters
  const hasError = computed(() => !!errorMessage.value)
  const isRoomView = computed(() => mobileView.value === "room")
  const isRoomsView = computed(() => mobileView.value === "rooms")

  // Actions
  function setLoading(loading: boolean) {
    isLoading.value = loading
  }

  function setError(message: string) {
    errorMessage.value = message
  }

  function clearError() {
    errorMessage.value = ""
  }

  // Shells pin the layout: Electron is always desktop, the Android app is always
  // mobile (tablets included). Only the browser follows the window width.
  function setMobile(mobile: boolean) {
    if (isElectron()) mobile = false
    else if (isCapacitor()) mobile = true
    isMobile.value = mobile
  }

  function checkMobile() {
    setMobile(window.innerWidth < 1024) // lg breakpoint
  }

  function setMobileView(view: MobileView) {
    mobileView.value = view
  }

  function showRoomView() {
    mobileView.value = "room"
  }

  function showRoomsView() {
    mobileView.value = "rooms"
  }

  function toggleMobileUserSidebar() {
    mobileUserSidebarOpen.value = !mobileUserSidebarOpen.value
    mobileSidebarOpen.value = false
  }

  function closeMobileUserSidebar() {
    mobileUserSidebarOpen.value = false
  }

  function closeMobileSidebar() {
    mobileSidebarOpen.value = false
  }

  function closeAllMobileSidebars() {
    mobileSidebarOpen.value = false
    mobileUserSidebarOpen.value = false
  }

  function setConnectionPing(ping: number) {
    connectionPing.value = ping
  }

  function setConnectionQuality(quality: ConnectionQuality) {
    connectionQuality.value = quality
  }

  function updateConnectionStatus(ping: number, quality: ConnectionQuality) {
    connectionPing.value = ping
    connectionQuality.value = quality
  }

  function setUpdateState(state: UpdateState, error: string | null = null) {
    updateState.value = state
    updateError.value = error
  }

  function setUpdateProgress(percent: number, transferred: number, total: number) {
    updateProgress.value = { percent, transferred, total }
  }

  return {
    isLoading,
    errorMessage,
    isMobile,
    mobileView,
    mobileUserSidebarOpen,
    mobileSidebarOpen,
    mobileBackPeek,
    connectionPing,
    connectionQuality,
    hasError,
    isRoomView,
    isRoomsView,
    updateState,
    updateError,
    updateProgress,
    setLoading,
    setError,
    clearError,
    setMobile,
    checkMobile,
    setMobileView,
    showRoomView,
    showRoomsView,
    toggleMobileUserSidebar,
    closeMobileUserSidebar,
    closeMobileSidebar,
    closeAllMobileSidebars,
    setConnectionPing,
    setConnectionQuality,
    updateConnectionStatus,
    setUpdateState,
    setUpdateProgress,
  }
})
