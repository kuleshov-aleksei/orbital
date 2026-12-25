<template>
  <AdminLayout title="Admin Panel" :tabs="tabs">
    <template #action>
      <button
        type="button"
        class="orb-button orb-button-secondary flex items-center justify-center w-9 h-9 rounded-md bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-muted hover:text-theme-text-primary transition-colors flex-shrink-0"
        title="Back to app"
        aria-label="Back to app"
        data-testid="admin-back"
        @click="goBack">
        <PhArrowLeft class="w-5 h-5" />
      </button>
    </template>

    <template #default="{ tab }">
      <RolesAdmin v-if="tab === 'roles'" :source="rolesSource" />
      <AudioAdmin v-else-if="tab === 'audio'" />
      <SoundboardAdmin v-else-if="tab === 'soundboard'" />
      <EmojiAdmin v-else-if="tab === 'emojis'" />
      <ThemeAdmin v-else-if="tab === 'themes'" />
    </template>
  </AdminLayout>
</template>

<script setup lang="ts">
import { computed, onMounted } from "vue"
import { useRouter } from "vue-router"
import {
  PhArrowLeft,
  PhIdentificationBadge,
  PhMusicNote,
  PhPaintBrush,
  PhSmiley,
  PhSpeakerHigh,
} from "@phosphor-icons/vue"
import AdminLayout from "@/components/admin/AdminLayout.vue"
import AudioAdmin from "@/components/admin/AudioAdmin.vue"
import EmojiAdmin from "@/components/admin/EmojiAdmin.vue"
import RolesAdmin from "@/components/admin/RolesAdmin.vue"
import SoundboardAdmin from "@/components/admin/SoundboardAdmin.vue"
import ThemeAdmin from "@/components/admin/ThemeAdmin.vue"
import { useMemberRolesSource } from "@/composables/useRolesSource"
import { usePermissionsStore } from "@/stores"
import { Permission } from "@/types/permissions"

/**
 * What members with a management permission look after in their server.
 * Everything that runs the instance is in SuperadminConsole.vue.
 */
const router = useRouter()
const permissionsStore = usePermissionsStore()
const rolesSource = useMemberRolesSource()

// The permission only hides an entry; the backend authorizes every call itself.
const tabs = computed(() =>
  [
    {
      id: "roles",
      label: "Roles",
      icon: PhIdentificationBadge,
      group: "Members",
      needs: Permission.ManageRoles,
    },
    {
      id: "audio",
      label: "Audio",
      icon: PhMusicNote,
      group: "Content",
      needs: Permission.ManageAudio,
    },
    {
      id: "soundboard",
      label: "Soundboard",
      icon: PhSpeakerHigh,
      group: "Content",
      needs: Permission.ManageSoundboard,
    },
    {
      id: "emojis",
      label: "Emojis",
      icon: PhSmiley,
      group: "Content",
      needs: Permission.ManageEmojis,
    },
    {
      id: "themes",
      label: "Themes",
      icon: PhPaintBrush,
      group: "Content",
      needs: Permission.ManageThemes,
    },
  ].filter((t) => permissionsStore.can(t.needs)),
)

// Back to where the user came from in the app; after a reload or a directly
// opened /admin there is no in-app history entry, so go to the root.
function goBack() {
  if (window.history.state?.back) router.back()
  else void router.push("/")
}

onMounted(() => void permissionsStore.refresh())
</script>
