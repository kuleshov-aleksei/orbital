<template>
  <div>
    <!-- Link a new device -->
    <SettingsSection
      id="link-device"
      title="Sign in another device"
      description="Show a QR code on the new device, then scan it here to sign it in, no password needed. Only approve codes from devices you recognize.">
      <div class="py-3">
        <SettingsButton
          v-if="userStore.isLoggedIn && !userStore.isGuest"
          variant="primary"
          @click="showScanner = true">
          <PhQrCode class="w-5 h-5" />
          Scan QR code
        </SettingsButton>
        <p v-else class="text-[13px] text-theme-text-muted">
          Sign in with a full account to link new devices. Guest sessions cannot approve sign-ins.
        </p>
      </div>
    </SettingsSection>

    <template v-if="userStore.isAuthenticated && userStore.authProvider === 'password'">
      <SettingsSection id="password" title="Password">
        <PasswordChangeCard @changed="load" />
      </SettingsSection>
      <SettingsSection id="email" title="Email">
        <EmailChangeCard />
      </SettingsSection>
    </template>

    <!-- Active sessions -->
    <SettingsSection
      v-if="userStore.isLoggedIn"
      id="sessions"
      title="Active sessions"
      description="Devices signed in to your account. Sign out any you don't recognize.">
      <div class="py-2">
        <div v-if="loading && sessions.length === 0" class="py-3 text-sm text-theme-text-muted">
          Loading sessions…
        </div>
        <div v-else-if="loadError" class="py-3 text-sm text-theme-danger">
          {{ loadError }}
          <button
            type="button"
            class="ml-2 underline text-theme-text-secondary hover:text-theme-text-primary"
            @click="load">
            Retry
          </button>
        </div>

        <ul
          v-else
          class="divide-y divide-theme-border/60 rounded-lg border border-theme-border bg-theme-bg-secondary/60"
          data-testid="session-list">
          <li
            v-for="session in sessions"
            :key="session.id"
            class="flex items-center gap-3 px-3 py-3">
            <span
              class="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-theme-bg-tertiary">
              <component
                :is="platformIcon(session.platform)"
                class="w-5 h-5 text-theme-text-secondary" />
            </span>
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2 min-w-0">
                <span class="text-sm font-medium text-theme-text-primary truncate">
                  {{ session.device_name }}
                </span>
                <span
                  v-if="session.current"
                  class="flex-shrink-0 px-1.5 py-0.5 rounded text-[11px] font-medium bg-theme-accent text-theme-text-on-accent">
                  This device
                </span>
              </div>
              <div class="text-xs text-theme-text-muted truncate">
                <span :title="formatDate(session.last_active_at)">
                  {{ session.current ? "Active now" : lastActiveLabel(session.last_active_at) }}
                </span>
                <template v-if="session.ip"> · {{ session.ip }}</template>
                · signed in {{ formatDay(session.created_at) }}
              </div>
            </div>
            <button
              v-if="!session.current"
              type="button"
              class="flex-shrink-0 flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md text-theme-text-secondary hover:text-theme-text-on-fill hover:bg-theme-danger-fill transition-colors duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
              :disabled="busy || !connectionStore.isOnline"
              :aria-label="`Sign out ${session.device_name}`"
              @click="revoke(session)">
              <PhSignOut class="w-4 h-4" />
              Sign out
            </button>
          </li>
        </ul>

        <p v-if="actionError" class="mt-2 text-xs text-theme-danger">{{ actionError }}</p>

        <div v-if="otherSessionCount > 0" class="pt-3">
          <div v-if="confirmingRevokeAll" class="space-y-2">
            <p class="text-sm text-theme-text-secondary">
              Sign out {{ otherSessionCount }} other
              {{ otherSessionCount === 1 ? "session" : "sessions" }}? This device stays signed in.
            </p>
            <div class="flex gap-2">
              <SettingsButton
                variant="danger"
                :disabled="busy || !connectionStore.isOnline"
                data-testid="confirm-revoke-others"
                @click="revokeOthers">
                Sign out
              </SettingsButton>
              <SettingsButton variant="ghost" @click="confirmingRevokeAll = false">
                Cancel
              </SettingsButton>
            </div>
          </div>
          <SettingsButton
            v-else
            variant="danger-outline"
            :disabled="busy || !connectionStore.isOnline"
            data-testid="revoke-others"
            @click="confirmingRevokeAll = true">
            <PhSignOut class="w-4 h-4" />
            Sign out of all other sessions
          </SettingsButton>
        </div>
      </div>
    </SettingsSection>

    <!-- Trusted sites: links that skip the "Leaving Orbital" prompt (services/linkTrust.ts) -->
    <SettingsSection
      id="trusted-sites"
      title="Trusted sites"
      description="Links to these sites open without asking, on this device. Popular sites such as YouTube, Twitch and Steam are always trusted.">
      <div class="py-2" data-testid="trusted-sites">
        <p
          v-if="appSettingsStore.trustedDomains.length === 0"
          class="py-3 text-[13px] text-theme-text-muted"
          data-testid="trusted-sites-empty">
          No sites yet. Tick “Always trust” when opening a link to add one.
        </p>
        <ul
          v-else
          class="divide-y divide-theme-border/60 rounded-lg border border-theme-border bg-theme-bg-secondary/60">
          <li
            v-for="domain in appSettingsStore.trustedDomains"
            :key="domain"
            class="flex items-center gap-3 px-3 py-2"
            data-testid="trusted-site">
            <PhGlobe class="w-4 h-4 flex-shrink-0 text-theme-text-muted" />
            <span class="min-w-0 flex-1 truncate text-sm text-theme-text-primary">{{
              domain
            }}</span>
            <SettingsButton
              variant="ghost"
              :aria-label="`Stop trusting ${domain}`"
              data-testid="trusted-site-remove"
              @click="appSettingsStore.untrustDomain(domain)">
              <PhTrash class="w-4 h-4" />
              Remove
            </SettingsButton>
          </li>
        </ul>
      </div>
    </SettingsSection>

    <!-- Delete account -->
    <SettingsSection
      v-if="userStore.isAuthenticated"
      id="delete-account"
      title="Delete account"
      danger
      data-testid="delete-account-section">
      <div class="py-3">
        <SettingsCard danger>
          <p class="text-[13px] leading-snug text-theme-text-secondary mb-3">
            Your profile, sign-in sessions, settings and uploaded files are deleted for good.
            Messages you posted stay visible as written by "Deleted user". This can't be undone.
          </p>

          <p v-if="userStore.isSuperAdmin" class="text-theme-text-muted text-sm">
            You own this server, so this account can't be deleted.
          </p>

          <form v-else-if="confirmingDelete" class="space-y-2" @submit.prevent="deleteAccount">
            <label class="block text-sm text-theme-text-secondary" for="delete-account-confirm">
              <template v-if="usesPassword">Enter your password to confirm.</template>
              <template v-else>
                Type your nickname
                <strong class="text-theme-text-primary">{{ userStore.nickname }}</strong>
                to confirm.
              </template>
            </label>
            <input
              id="delete-account-confirm"
              v-model="deleteConfirm"
              :type="usesPassword ? 'password' : 'text'"
              :autocomplete="usesPassword ? 'current-password' : 'off'"
              class="orb-input h-10 w-full px-3 bg-theme-bg-tertiary border border-theme-border rounded-lg text-theme-text-primary text-sm focus:outline-none focus:border-theme-danger-fill"
              data-testid="delete-account-input" />
            <p v-if="deleteError" class="text-xs text-theme-danger">{{ deleteError }}</p>
            <div class="flex gap-2">
              <SettingsButton
                type="submit"
                variant="danger"
                :disabled="deleting || !deleteConfirm || !connectionStore.isOnline"
                data-testid="confirm-delete-account">
                {{ deleting ? "Deleting…" : "Delete my account" }}
              </SettingsButton>
              <SettingsButton variant="ghost" :disabled="deleting" @click="cancelDelete">
                Cancel
              </SettingsButton>
            </div>
          </form>

          <SettingsButton
            v-else
            variant="danger-outline"
            :disabled="!connectionStore.isOnline"
            data-testid="delete-account"
            @click="confirmingDelete = true">
            <PhTrash class="w-4 h-4" />
            Delete account
          </SettingsButton>
        </SettingsCard>
      </div>
    </SettingsSection>

    <QRScanModal :is-open="showScanner" @close="showScanner = false" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, type Component } from "vue"
import {
  PhDesktop,
  PhDeviceMobile,
  PhGlobe,
  PhQrCode,
  PhSignOut,
  PhTrash,
} from "@phosphor-icons/vue"
import { useConnectionStore, useModalStore, useUserStore } from "@/stores"
import { useAppSettingsStore } from "@/stores/appSettings"
import { apiService, type AuthSessionInfo } from "@/services/api"
import QRScanModal from "@/components/auth/QRScanModal.vue"
import PasswordChangeCard from "./PasswordChangeCard.vue"
import EmailChangeCard from "./EmailChangeCard.vue"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingsButton from "./ui/SettingsButton.vue"
import SettingsCard from "./ui/SettingsCard.vue"

const modalStore = useModalStore()

const userStore = useUserStore()
const connectionStore = useConnectionStore()
const appSettingsStore = useAppSettingsStore()
const showScanner = ref(false)

const sessions = ref<AuthSessionInfo[]>([])
const loading = ref(false)
const busy = ref(false)
const loadError = ref("")
const actionError = ref("")
const confirmingRevokeAll = ref(false)

const otherSessionCount = computed(() => sessions.value.filter((s) => !s.current).length)

function platformIcon(platform: AuthSessionInfo["platform"]): Component {
  if (platform === "android") return PhDeviceMobile
  if (platform === "desktop") return PhDesktop
  return PhGlobe
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString()
}

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

// The backend writes last_active_at at most once a minute, so anything within
// two minutes reads as "now".
function lastActiveLabel(iso: string): string {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000)
  if (minutes < 2) return "Active now"
  if (minutes < 60) return `Active ${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `Active ${hours} h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `Active ${days} ${days === 1 ? "day" : "days"} ago`
  return `Active ${formatDay(iso)}`
}

async function load() {
  loading.value = true
  loadError.value = ""
  try {
    sessions.value = await apiService.listSessions()
  } catch (error) {
    console.warn("[Security] Failed to load sessions:", error)
    loadError.value = connectionStore.isOnline
      ? "Couldn't load sessions."
      : "You're offline. Sessions will load when you reconnect."
  } finally {
    loading.value = false
  }
}

async function revoke(session: AuthSessionInfo) {
  busy.value = true
  actionError.value = ""
  try {
    await apiService.revokeSession(session.id)
    sessions.value = sessions.value.filter((s) => s.id !== session.id)
  } catch (error) {
    console.warn("[Security] Failed to sign out session:", error)
    actionError.value = `Couldn't sign out ${session.device_name}.`
    await load()
  } finally {
    busy.value = false
  }
}

async function revokeOthers() {
  busy.value = true
  actionError.value = ""
  try {
    await apiService.revokeOtherSessions()
    confirmingRevokeAll.value = false
    await load()
  } catch (error) {
    console.warn("[Security] Failed to sign out other sessions:", error)
    actionError.value = "Couldn't sign out the other sessions."
  } finally {
    busy.value = false
  }
}

// Delete account: password accounts confirm with the password, every other
// kind (OAuth, guest) by typing the nickname.
const confirmingDelete = ref(false)
const deleteConfirm = ref("")
const deleteError = ref("")
const deleting = ref(false)
const usesPassword = computed(() => userStore.authProvider === "password")

function cancelDelete() {
  confirmingDelete.value = false
  deleteConfirm.value = ""
  deleteError.value = ""
}

async function deleteAccount() {
  deleting.value = true
  deleteError.value = ""
  try {
    await userStore.deleteAccount(
      usesPassword.value ? { password: deleteConfirm.value } : { nickname: deleteConfirm.value },
    )
    modalStore.closeModal()
  } catch (error) {
    console.warn("[Security] Failed to delete account:", error)
    const status = (error as { status?: number }).status
    deleteError.value =
      status === 403
        ? usesPassword.value
          ? "Wrong password."
          : "The nickname doesn't match."
        : "Couldn't delete the account. Try again."
  } finally {
    deleting.value = false
  }
}

onMounted(() => {
  if (userStore.isLoggedIn) void load()
})
</script>
