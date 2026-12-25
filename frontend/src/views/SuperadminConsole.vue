<template>
  <AdminLayout
    v-if="superadmin.unlocked"
    title="Superadmin"
    subtitle="Runs this Orbital instance"
    :tabs="tabs"
    data-testid="superadmin-console">
    <template #action>
      <button
        type="button"
        class="orb-button orb-button-secondary flex items-center justify-center w-9 h-9 rounded-md bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-muted hover:text-theme-text-primary transition-colors flex-shrink-0"
        title="Lock"
        aria-label="Lock"
        data-testid="superadmin-lock"
        @click="superadmin.lock()">
        <PhLock class="w-5 h-5" />
      </button>
    </template>

    <template #default="{ tab }">
      <UsersAdmin v-if="tab === 'users'" />
      <RolesAdmin v-else-if="tab === 'roles'" :source="rolesSource" />
      <BadgeAdmin v-else-if="tab === 'badges'" />
      <BotAdmin v-else-if="tab === 'bots'" />
      <StatsAdmin v-else-if="tab === 'stats'" />
      <UsageAnalytics v-else-if="tab === 'analytics'" />
      <LogsAdmin v-else-if="tab === 'logs'" />
      <SecuritySelfCheck v-else-if="tab === 'security'" />
      <NetworkAdmin v-else-if="tab === 'network'" />
      <WrappedAdmin v-else-if="tab === 'wrapped'" />
      <EmailLogAdmin v-else-if="tab === 'emails'" />
      <AppVersionsAdmin v-else-if="tab === 'app-versions'" />
      <SearchIndexingAdmin v-else-if="tab === 'search-indexing'" />
    </template>
  </AdminLayout>

  <div v-else class="h-full overflow-y-auto flex items-center justify-center p-4">
    <form
      class="w-full max-w-sm bg-theme-bg-secondary border border-theme-border rounded-lg p-6"
      data-testid="superadmin-unlock"
      @submit.prevent="submit">
      <PhKey class="w-8 h-8 text-theme-accent mb-3" aria-hidden="true" />
      <h1 class="text-lg font-semibold text-theme-text-primary">Superadmin</h1>
      <p class="mt-1 mb-4 text-sm text-theme-text-muted">
        Enter this instance's superadmin key. It is printed once in the server log on the first
        start, or set with SUPERADMIN_KEY.
      </p>

      <label class="block text-sm text-theme-text-secondary mb-1" for="superadmin-key">Key</label>
      <input
        id="superadmin-key"
        v-model="key"
        type="password"
        autocomplete="off"
        autofocus
        :disabled="checking"
        class="orb-input w-full h-10 px-3 bg-theme-bg-tertiary border border-theme-border rounded text-theme-text-primary text-sm focus:outline-none focus:border-theme-accent"
        data-testid="superadmin-key" />
      <p
        v-if="error"
        class="mt-2 text-sm text-theme-danger"
        role="alert"
        data-testid="superadmin-error">
        {{ error }}
      </p>

      <button
        type="submit"
        class="orb-button orb-button-primary mt-4 w-full h-10 rounded text-sm font-medium bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent disabled:opacity-50"
        :disabled="checking || !key.trim()"
        data-testid="superadmin-submit">
        {{ checking ? "Checking…" : "Unlock" }}
      </button>
      <p class="mt-3 text-xs text-theme-text-faint">
        The key stays in this browser tab until you lock the console or close the tab.
      </p>
    </form>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import {
  PhBug,
  PhChartBar,
  PhChartLine,
  PhDeviceMobile,
  PhEnvelopeSimple,
  PhGlobe,
  PhIdentificationBadge,
  PhKey,
  PhLock,
  PhMagnifyingGlass,
  PhMedal,
  PhPlanet,
  PhRobot,
  PhShieldCheck,
  PhUsers,
} from "@phosphor-icons/vue"
import AdminLayout from "@/components/admin/AdminLayout.vue"
import UsersAdmin from "@/components/admin/UsersAdmin.vue"
import RolesAdmin from "@/components/admin/RolesAdmin.vue"
import BadgeAdmin from "@/components/admin/BadgeAdmin.vue"
import BotAdmin from "@/components/admin/BotAdmin.vue"
import StatsAdmin from "@/components/admin/StatsAdmin.vue"
import UsageAnalytics from "@/components/admin/UsageAnalytics.vue"
import LogsAdmin from "@/components/admin/LogsAdmin.vue"
import SecuritySelfCheck from "@/components/admin/SecuritySelfCheck.vue"
import NetworkAdmin from "@/components/admin/NetworkAdmin.vue"
import WrappedAdmin from "@/components/admin/WrappedAdmin.vue"
import EmailLogAdmin from "@/components/admin/EmailLogAdmin.vue"
import AppVersionsAdmin from "@/components/admin/AppVersionsAdmin.vue"
import SearchIndexingAdmin from "@/components/admin/SearchIndexingAdmin.vue"
import { useSuperadminRolesSource } from "@/composables/useRolesSource"
import { useConfigStore, useSuperadminStore } from "@/stores"
import type { ApiError } from "@/services/api"

/**
 * Runs the instance. Opened by the superadmin key and independent of any
 * signed-in account (docs/adr/0002-superadmin-is-a-key-not-a-user.md).
 */
const superadmin = useSuperadminStore()
const configStore = useConfigStore()
const rolesSource = useSuperadminRolesSource()

const key = ref("")
const checking = ref(false)
const error = ref("")

const tabs = computed(() => [
  { id: "users", label: "Users", icon: PhUsers, group: "Members" },
  { id: "roles", label: "Roles", icon: PhIdentificationBadge, group: "Members" },
  { id: "badges", label: "Badges", icon: PhMedal, group: "Members" },
  { id: "bots", label: "Bots", icon: PhRobot, group: "Members" },
  { id: "stats", label: "Stats", icon: PhChartBar, group: "Insights" },
  { id: "analytics", label: "Analytics", icon: PhChartLine, group: "Insights" },
  { id: "logs", label: "Debug logs", icon: PhBug, group: "Insights" },
  { id: "security", label: "Security", icon: PhShieldCheck, group: "System" },
  { id: "network", label: "Network", icon: PhGlobe, group: "System" },
  { id: "wrapped", label: "Wrapped", icon: PhPlanet, group: "System" },
  { id: "emails", label: "Emails", icon: PhEnvelopeSimple, group: "System" },
  { id: "app-versions", label: "App versions", icon: PhDeviceMobile, group: "System" },
  // Needs S3 on the backend.
  ...(configStore.attachments
    ? [
        {
          id: "search-indexing",
          label: "Search indexing",
          icon: PhMagnifyingGlass,
          group: "System",
        },
      ]
    : []),
])

async function open(fn: () => Promise<void>) {
  checking.value = true
  error.value = ""
  try {
    await fn()
    key.value = ""
  } catch (e) {
    const status = (e as Partial<ApiError>).status
    error.value =
      status === 401
        ? "This key is not right."
        : status === 429
          ? "Too many wrong keys. Wait a minute and try again."
          : "Couldn't reach the server. Try again."
  } finally {
    checking.value = false
  }
}

const submit = () => open(() => superadmin.unlock(key.value.trim()))

onMounted(() => {
  void configStore.loadConfig()
  void open(superadmin.resume)
})
</script>
