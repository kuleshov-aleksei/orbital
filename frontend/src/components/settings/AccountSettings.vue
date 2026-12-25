<template>
  <div>
    <!-- Account card (avatar and nickname are edited in Profile) -->
    <SettingsSection id="identity" title="Signed in as">
      <div class="py-3">
        <div
          class="flex items-center gap-4 rounded-lg border border-theme-border bg-theme-bg-secondary/60 p-4">
          <UserAvatar
            class="flex-shrink-0"
            :nickname="userStore.nickname"
            :avatar-url="userStore.avatarUrl"
            :size="48"
            status="online" />

          <div class="flex-1 min-w-0">
            <div
              class="font-semibold text-theme-text-primary truncate"
              :style="permissionsStore.nameStyleOf(userStore.userId)">
              {{ userStore.nickname }}
            </div>

            <div v-if="userStore.email" class="text-sm text-theme-text-muted truncate">
              {{ userStore.email }}
            </div>

            <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
              <span
                v-if="userStore.isGuest"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-theme-bg-tertiary text-theme-text-secondary">
                <PhUser class="w-3 h-3" />
                Guest
              </span>
              <span
                v-else-if="userStore.authProvider === 'discord'"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-[#5865F2] text-white">
                <DiscordIcon class="w-3 h-3 text-theme-text-primary" />
                Discord
              </span>
              <span
                v-else-if="userStore.authProvider === 'google'"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-white text-gray-700">
                <GoogleIcon class="w-3 h-3" />
                Google
              </span>
              <span
                v-else-if="userStore.authProvider === 'password'"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-theme-bg-tertiary text-theme-text-secondary">
                <PhEnvelopeSimple class="w-3 h-3" />
                Email & password
              </span>
              <span
                v-if="userStore.isLoggedIn"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-theme-success-fill/15 text-theme-success">
                <PhCheckCircle class="w-3 h-3" />
                Connected
              </span>
            </div>
          </div>
        </div>
      </div>
    </SettingsSection>

    <!-- Login Options for Guests -->
    <SettingsSection
      v-if="userStore.isGuest"
      id="sign-in"
      title="Connect an account"
      description="Guests can't keep their name, avatar or badges across devices. Connect an account to unlock everything.">
      <div class="grid gap-2 py-3 sm:grid-cols-2">
        <button
          type="button"
          class="flex h-10 items-center justify-center gap-2 rounded-lg bg-[#5865F2] px-4 text-sm font-medium text-white transition-colors hover:bg-[#4752C4]"
          @click="handleLoginWithDiscord">
          <DiscordIcon class="w-4 h-4 text-theme-text-primary" />
          Login with Discord
        </button>

        <button
          type="button"
          class="flex h-10 items-center justify-center gap-2 rounded-lg bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100"
          @click="handleLoginWithGoogle">
          <GoogleIcon class="w-4 h-4" />
          Login with Google
        </button>
      </div>
    </SettingsSection>

    <!-- Attachment storage page (opens in a new tab) -->
    <SettingsSection v-if="configStore.attachments && !userStore.isGuest" id="files" title="Files">
      <SettingRow
        label="My files"
        description="See and manage the files you attached in text channels."
        setting="my-files">
        <SettingsButton data-testid="open-my-files" @click="openStoragePage()">
          <PhHardDrives class="w-4 h-4" />
          Open
        </SettingsButton>
      </SettingRow>
    </SettingsSection>

    <!-- Admin Panel Button - users who can manage roles or shared content -->
    <SettingsSection v-if="canOpenAdminPanel" id="admin" title="Administration">
      <SettingRow
        label="Admin panel"
        description="Server settings: roles, emojis, soundboard, security checks."
        setting="admin-panel">
        <router-link v-slot="{ navigate }" to="/admin" custom>
          <SettingsButton @click="openAdmin(navigate)">
            <PhShield class="w-4 h-4" />
            Open
          </SettingsButton>
        </router-link>
      </SettingRow>
    </SettingsSection>

    <SettingsSection id="logout" title="Session">
      <SettingRow
        :label="userStore.isGuest ? 'Log out and forget this guest' : 'Log out'"
        :description="
          userStore.isGuest
            ? 'Removes your guest account data from this device.'
            : 'Ends the session on this device. You need to log in again.'
        ">
        <SettingsButton variant="danger-outline" @click="logout">
          <PhSignOut class="w-4 h-4" />
          Log out
        </SettingsButton>
      </SettingRow>
    </SettingsSection>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { useConfigStore, useUserStore, usePermissionsStore, useModalStore } from "@/stores"
import { openStoragePage } from "@/services/attachments/urls"
import { Permission } from "@/types/permissions"
import { useLogout } from "@/composables/useLogout"
import UserAvatar from "@/components/UserAvatar.vue"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import SettingsButton from "./ui/SettingsButton.vue"
import {
  PhUser,
  PhSignOut,
  PhCheckCircle,
  PhShield,
  PhHardDrives,
  PhEnvelopeSimple,
} from "@phosphor-icons/vue"
import DiscordIcon from "~icons/simple-icons/discord"
import GoogleIcon from "~icons/logos/google-icon"

const userStore = useUserStore()
const configStore = useConfigStore()
const permissionsStore = usePermissionsStore()
const modalStore = useModalStore()
const { logout } = useLogout()

const canOpenAdminPanel = computed(
  () =>
    permissionsStore.can(Permission.ManageRoles) ||
    permissionsStore.can(Permission.ManageAudio) ||
    permissionsStore.can(Permission.ManageSoundboard) ||
    permissionsStore.can(Permission.ManageEmojis) ||
    permissionsStore.can(Permission.ManageThemes),
)

function handleLoginWithDiscord() {
  userStore.loginWithProvider("discord")
}

function handleLoginWithGoogle() {
  userStore.loginWithProvider("google")
}

/** The admin panel is a full page; settings would cover it. */
function openAdmin(navigate: (e?: MouseEvent) => unknown) {
  modalStore.closeModal()
  void navigate()
}
</script>
