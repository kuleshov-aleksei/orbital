<template>
  <div>
    <SettingsSection
      id="avatar"
      title="Avatar & name"
      description="How you appear to everyone on this server.">
      <div class="flex items-center gap-4 py-3">
        <div class="relative flex-shrink-0">
          <UserAvatar
            :nickname="userStore.nickname"
            :avatar-url="userStore.avatarUrl"
            :size="80"
            status="online"
            :class="{ 'opacity-50': isUploadingAvatar }" />
          <!-- Avatar upload overlay for logged-in users -->
          <button
            v-if="userStore.isLoggedIn && !isUploadingAvatar"
            type="button"
            class="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 opacity-0 hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
            title="Change avatar"
            aria-label="Change avatar"
            data-testid="profile-avatar-button"
            @click="triggerAvatarUpload">
            <PhCamera class="w-6 h-6 text-theme-text-primary" />
          </button>
          <!-- Always-visible hint: touch screens have no hover to reveal the overlay -->
          <span
            v-if="userStore.isLoggedIn && !isUploadingAvatar"
            class="pointer-events-none absolute right-0 top-0 flex h-7 w-7 items-center justify-center rounded-full bg-theme-accent text-theme-text-on-accent ring-4 ring-theme-bg-primary"
            aria-hidden="true">
            <PhCamera class="h-4 w-4" />
          </span>
          <!-- Loading spinner during upload -->
          <div
            v-if="isUploadingAvatar"
            class="absolute inset-0 flex items-center justify-center rounded-full bg-black/50">
            <PhSpinner class="w-6 h-6 text-theme-text-primary animate-spin" />
          </div>
          <!-- Hidden file input -->
          <input
            ref="avatarInput"
            type="file"
            accept="image/png,image/jpeg,image/jpg"
            class="hidden"
            @change="handleAvatarChange" />
        </div>

        <div class="flex-1 min-w-0" data-setting="nickname">
          <!-- Nickname Display / Edit Mode -->
          <div v-if="!isEditingNickname" class="flex items-center gap-2">
            <div
              class="text-lg font-semibold text-theme-text-primary truncate"
              data-testid="profile-nickname"
              :style="permissionsStore.nameStyleOf(userStore.userId)">
              {{ userStore.nickname }}
            </div>

            <button
              type="button"
              class="rounded-md p-1.5 text-theme-text-muted transition-colors hover:bg-theme-bg-hover hover:text-theme-text-primary"
              title="Edit nickname"
              aria-label="Edit nickname"
              @click="startEditingNickname">
              <PhPencil class="w-4 h-4" />
            </button>
          </div>

          <div v-else class="space-y-2">
            <input
              ref="nicknameInput"
              v-model="editedNickname"
              type="text"
              maxlength="32"
              placeholder="Enter nickname"
              aria-label="Nickname"
              class="orb-input h-10 w-full rounded-lg border border-theme-border bg-theme-bg-tertiary px-3 text-sm text-theme-text-primary focus:border-theme-accent focus:outline-none"
              @keydown.enter="saveNickname"
              @keydown.esc.prevent="cancelEditingNickname" />

            <div class="flex items-center gap-2">
              <SettingsButton
                variant="primary"
                :disabled="isSaving || !editedNickname.trim()"
                @click="saveNickname">
                {{ isSaving ? "Saving…" : "Save" }}
              </SettingsButton>
              <SettingsButton variant="ghost" :disabled="isSaving" @click="cancelEditingNickname">
                Cancel
              </SettingsButton>
            </div>

            <div v-if="errorMessage" class="text-xs text-theme-danger">
              {{ errorMessage }}
            </div>
          </div>

          <p
            v-if="userStore.isLoggedIn && !isEditingNickname"
            class="text-[13px] text-theme-text-muted mt-1">
            Click your avatar to change it (PNG or JPG, up to 5 MB).
          </p>

          <!-- Avatar upload error -->
          <div v-if="avatarError" class="text-xs text-theme-danger mt-1">
            {{ avatarError }}
          </div>
        </div>
      </div>
    </SettingsSection>

    <!-- Name colour: which held role colours the nickname -->
    <SettingsSection
      v-if="!userStore.isGuest"
      id="name-color"
      title="Name color"
      description="Choose which of your roles colors your name.">
      <div class="py-3">
        <p
          v-if="colorableRoles.length < 2"
          class="text-[13px] text-theme-text-muted"
          data-testid="name-color-hint">
          {{
            colorableRoles.length === 0
              ? "None of your roles has a color."
              : `Your name uses the color of your only colored role, ${colorableRoles[0]!.name}.`
          }}
        </p>

        <RadioCardGroup
          v-else
          :model-value="selectedColorRole"
          :options="colorCards"
          label="Name color"
          :disabled="isSavingColor"
          :columns="2"
          test-id-prefix="name-color-option-"
          @update:model-value="pickColorRole">
          <template #leading="{ option }">
            <span
              class="w-5 h-5 rounded-full flex-shrink-0 border border-theme-border"
              :style="{ backgroundColor: option.color }"></span>
          </template>
          <template #label="{ option }">
            <div class="text-sm font-medium truncate" :style="{ color: option.color }">
              {{ option.label }}
            </div>
          </template>
        </RadioCardGroup>

        <div v-if="colorError" class="mt-2 text-xs text-theme-danger">{{ colorError }}</div>
      </div>
    </SettingsSection>

    <!-- Displayed badge: the one achievement shown next to the nickname -->
    <SettingsSection
      v-if="userStore.isLoggedIn"
      id="badge"
      title="Displayed badge"
      description="The achievement shown next to your name in the member list."
      data-testid="displayed-badge-settings">
      <div class="py-3">
        <p
          v-if="!myBadges.length"
          class="text-[13px] text-theme-text-muted"
          data-testid="displayed-badge-hint">
          You don't have any badges yet.
        </p>

        <RadioCardGroup
          v-else
          :model-value="selectedBadge"
          :options="badgeOptions"
          label="Displayed badge"
          :disabled="isSavingBadge"
          test-id-prefix="displayed-badge-option-"
          @update:model-value="pickBadge">
          <template #leading="{ option }">
            <BadgeIcon v-if="option.badge" :badge="option.badge" :size="28" class="flex-shrink-0" />
            <span
              v-else
              class="w-7 h-7 rounded-full bg-theme-bg-tertiary border border-theme-border flex items-center justify-center flex-shrink-0">
              <PhMedal class="w-4 h-4 text-theme-text-muted" />
            </span>
          </template>
        </RadioCardGroup>

        <div
          v-if="badgeError"
          class="mt-2 text-xs text-theme-danger"
          data-testid="displayed-badge-error">
          {{ badgeError }}
        </div>
      </div>
    </SettingsSection>

    <SettingsSection v-if="userStore.isLoggedIn" id="typing-phrases" title="Typing phrases">
      <TypingPhraseSettings />
    </SettingsSection>

    <!-- Avatar Crop Modal -->
    <AvatarCropModal
      v-if="showCropModal"
      :image-src="cropImageSrc"
      @close="closeCropModal"
      @upload="handleCroppedUpload" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, useTemplateRef } from "vue"
import { useUserStore, usePermissionsStore, useBadgesStore } from "@/stores"
import UserAvatar from "@/components/UserAvatar.vue"
import BadgeIcon from "@/components/badges/BadgeIcon.vue"
import AvatarCropModal from "@/components/AvatarCropModal.vue"
import TypingPhraseSettings from "./TypingPhraseSettings.vue"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingsButton from "./ui/SettingsButton.vue"
import RadioCardGroup from "./ui/RadioCardGroup.vue"
import { PhPencil, PhCamera, PhSpinner, PhMedal } from "@phosphor-icons/vue"

const userStore = useUserStore()
const permissionsStore = usePermissionsStore()
const badgesStore = useBadgesStore()

// ---- Name colour -----------------------------------------------------------

const colorableRoles = computed(() => permissionsStore.colorableRolesOf(userStore.userId))

/** Current pick; a stale pick (role lost) shows as automatic, like colorOf. */
const selectedColorRole = computed(() => {
  const picked = permissionsStore.colorRoleOf(userStore.userId)
  return colorableRoles.value.some((r) => r.id === picked) ? picked : ""
})

const colorOptions = computed(() => {
  const highest = colorableRoles.value[0]
  return [
    {
      id: "",
      label: highest ? `Automatic (highest role: ${highest.name})` : "Automatic",
      color: highest?.color ?? "",
    },
    ...colorableRoles.value.map((r) => ({ id: r.id, label: r.name, color: r.color })),
  ]
})

/** Cards preview the nickname in each color; the role name goes underneath. */
const colorCards = computed(() =>
  colorOptions.value.map((o) => ({
    value: o.id,
    label: userStore.nickname,
    description: o.label,
    color: o.color,
  })),
)

const isSavingColor = ref(false)
const colorError = ref("")

async function pickColorRole(roleId: string) {
  if (roleId === selectedColorRole.value || isSavingColor.value) return
  isSavingColor.value = true
  colorError.value = ""
  try {
    await permissionsStore.setMyColorRole(roleId || null)
  } catch {
    colorError.value = "Failed to update name color"
  } finally {
    isSavingColor.value = false
  }
}

// ---- Displayed badge -------------------------------------------------------

const isSavingBadge = ref(false)
const badgeError = ref("")

const myBadges = computed(() => badgesStore.badgesOf(userStore.userId))

/** Current pin; no pin means "automatic: newest award". */
const selectedBadge = computed(() => myBadges.value.find((b) => b.displayed)?.id ?? "")

const badgeOptions = computed(() => {
  const newest = myBadges.value[0]
  return [
    {
      value: "",
      label: "Automatic",
      description: newest ? `Newest badge: ${newest.name}` : "Your newest badge",
      badge: null,
    },
    ...myBadges.value.map((b) => ({
      value: b.id,
      label: b.name,
      description: b.description || awardedLabel(b.assignedAt),
      badge: b,
    })),
  ]
})

function awardedLabel(assignedAt: string): string {
  const date = new Date(assignedAt)
  if (isNaN(date.getTime())) return "Awarded"
  return `Awarded ${date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  })}`
}

async function pickBadge(badgeId: string) {
  if (badgeId === selectedBadge.value || isSavingBadge.value) return
  isSavingBadge.value = true
  badgeError.value = ""
  try {
    await badgesStore.setDisplayedBadge(badgeId || null)
  } catch {
    badgeError.value = "Failed to update displayed badge"
  } finally {
    isSavingBadge.value = false
  }
}

onMounted(() => {
  // Settings can open before the member list loaded the library.
  void badgesStore.ensureLoaded()
})

// ---- Nickname --------------------------------------------------------------

const isEditingNickname = ref(false)
const editedNickname = ref("")
const isSaving = ref(false)
const errorMessage = ref("")
const nicknameInput = useTemplateRef<HTMLInputElement>("nicknameInput")

function startEditingNickname() {
  editedNickname.value = userStore.nickname
  isEditingNickname.value = true
  errorMessage.value = ""
  void nextTick(() => {
    nicknameInput.value?.focus()
    nicknameInput.value?.select()
  })
}

function cancelEditingNickname() {
  isEditingNickname.value = false
  editedNickname.value = ""
  errorMessage.value = ""
}

async function saveNickname() {
  const trimmedNickname = editedNickname.value.trim()

  if (!trimmedNickname) {
    errorMessage.value = "Nickname cannot be empty"
    return
  }

  if (trimmedNickname === userStore.nickname) {
    cancelEditingNickname()
    return
  }

  if (trimmedNickname.length > 32) {
    errorMessage.value = "Nickname must be 32 characters or less"
    return
  }

  isSaving.value = true
  errorMessage.value = ""

  try {
    await userStore.updateNickname(trimmedNickname)
    isEditingNickname.value = false
    editedNickname.value = ""
  } catch {
    errorMessage.value = userStore.nicknameUpdateError || "Failed to update nickname"
  } finally {
    isSaving.value = false
  }
}

// ---- Avatar ----------------------------------------------------------------

const avatarInput = useTemplateRef<HTMLInputElement>("avatarInput")
const isUploadingAvatar = ref(false)
const avatarError = ref("")
const showCropModal = ref(false)
const cropImageSrc = ref("")

function triggerAvatarUpload() {
  avatarError.value = ""
  avatarInput.value?.click()
}

async function handleAvatarChange(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return

  const validTypes = ["image/png", "image/jpeg", "image/jpg"]
  if (!validTypes.includes(file.type)) {
    avatarError.value = "Only PNG and JPG files are allowed"
    return
  }

  if (file.size > 5 * 1024 * 1024) {
    avatarError.value = "File size must be less than 5MB"
    return
  }

  // Read file and show crop modal
  const reader = new FileReader()
  reader.onload = (e) => {
    cropImageSrc.value = e.target?.result as string
    showCropModal.value = true
  }
  reader.onerror = () => {
    avatarError.value = "Failed to read file"
  }
  reader.readAsDataURL(file)

  // Reset input so same file can be selected again
  target.value = ""
}

function closeCropModal() {
  showCropModal.value = false
  cropImageSrc.value = ""
}

async function handleCroppedUpload(blob: Blob) {
  isUploadingAvatar.value = true
  avatarError.value = ""
  closeCropModal()

  try {
    await userStore.updateAvatar(blob as File)
  } catch {
    avatarError.value = userStore.avatarUpdateError || "Failed to upload avatar"
  } finally {
    isUploadingAvatar.value = false
  }
}
</script>
