import { defineStore } from "pinia"
import { ref, computed } from "vue"
import type { SettingsPageId } from "@/components/settings/settingsIndex"

export type ModalType =
  | "createRoom"
  | "editRoom"
  | "deleteRoom"
  | "createCategory"
  | "renameCategory"
  | "deleteCategory"
  | "userSettings"
  | null

export interface ModalData {
  roomId?: string
  roomName?: string
  roomUserCount?: number
  roomMaxUsers?: number
  roomType?: string
  roomWorld?: string
  categoryId?: string
  categoryName?: string
  categoryRoomCount?: number
  targetCategoryId?: string
  initialName?: string
}

/** Where user settings should open; consumed by the settings shell on mount. */
export interface SettingsTarget {
  page: SettingsPageId
  section?: string
}

export const useModalStore = defineStore("modal", () => {
  // State
  const activeModal = ref<ModalType>(null)
  const modalData = ref<ModalData>({})
  const createRoomCategoryName = ref("")
  const settingsTarget = ref<SettingsTarget | null>(null)
  // Remembered for this session only, so settings reopen where you left them.
  const lastSettingsPage = ref<SettingsPageId | null>(null)

  // Getters
  const isModalOpen = computed(() => activeModal.value !== null)

  const isCreateRoomModal = computed(() => activeModal.value === "createRoom")
  const isEditRoomModal = computed(() => activeModal.value === "editRoom")
  const isDeleteRoomModal = computed(() => activeModal.value === "deleteRoom")
  const isCreateCategoryModal = computed(() => activeModal.value === "createCategory")
  const isRenameCategoryModal = computed(() => activeModal.value === "renameCategory")
  const isDeleteCategoryModal = computed(() => activeModal.value === "deleteCategory")
  const isUserSettingsModal = computed(() => activeModal.value === "userSettings")

  const modalTitle = computed(() => {
    switch (activeModal.value) {
      case "createRoom":
        return "Create Room"
      case "editRoom":
        return "Edit Room"
      case "deleteRoom":
        return "Delete Room"
      case "createCategory":
        return "Create Category"
      case "renameCategory":
        return "Rename Category"
      case "deleteCategory":
        return "Delete Category"
      case "userSettings":
        return "User Settings"
      default:
        return ""
    }
  })

  const submitButtonText = computed(() => {
    switch (activeModal.value) {
      case "createRoom":
      case "createCategory":
        return "Create"
      case "editRoom":
      case "renameCategory":
        return "Save"
      case "deleteRoom":
      case "deleteCategory":
        return "Delete"
      default:
        return ""
    }
  })

  // Actions
  function openModal(type: ModalType, data: ModalData = {}) {
    activeModal.value = type
    modalData.value = data
  }

  function closeModal() {
    activeModal.value = null
    modalData.value = {}
    createRoomCategoryName.value = ""
  }

  function openCreateRoomModal(categoryName: string = "") {
    createRoomCategoryName.value = categoryName
    openModal("createRoom")
  }

  function openEditRoomModal(
    roomId: string,
    roomName: string,
    maxUsers: number,
    roomType: string = "voice",
    roomWorld: string = "default",
  ) {
    openModal("editRoom", { roomId, roomName, roomMaxUsers: maxUsers, roomType, roomWorld })
  }

  function openDeleteRoomModal(roomId: string, roomName: string, userCount: number) {
    openModal("deleteRoom", { roomId, roomName, roomUserCount: userCount })
  }

  function openCreateCategoryModal() {
    openModal("createCategory")
  }

  function openRenameCategoryModal(categoryId: string, categoryName: string) {
    openModal("renameCategory", {
      categoryId,
      categoryName,
      initialName: categoryName,
    })
  }

  function openDeleteCategoryModal(categoryId: string, categoryName: string, roomCount: number) {
    openModal("deleteCategory", {
      categoryId,
      categoryName,
      categoryRoomCount: roomCount,
    })
  }

  /** Opens user settings, optionally on a page and section (deep link). */
  function openUserSettingsModal(page?: SettingsPageId, section?: string) {
    settingsTarget.value = page ? { page, section } : null
    openModal("userSettings")
  }

  function setLastSettingsPage(page: SettingsPageId | null) {
    lastSettingsPage.value = page
  }

  return {
    activeModal,
    modalData,
    createRoomCategoryName,
    settingsTarget,
    lastSettingsPage,
    setLastSettingsPage,
    isModalOpen,
    isCreateRoomModal,
    isEditRoomModal,
    isDeleteRoomModal,
    isCreateCategoryModal,
    isRenameCategoryModal,
    isDeleteCategoryModal,
    isUserSettingsModal,
    modalTitle,
    submitButtonText,
    openModal,
    closeModal,
    openCreateRoomModal,
    openEditRoomModal,
    openDeleteRoomModal,
    openCreateCategoryModal,
    openRenameCategoryModal,
    openDeleteCategoryModal,
    openUserSettingsModal,
  }
})
