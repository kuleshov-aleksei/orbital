<template>
  <div class="space-y-4">
    <!-- Room Selector & Controls -->
    <div class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-4">
      <div class="flex items-center justify-between mb-2">
        <h2 class="text-lg font-semibold text-theme-text-primary">Stats Map</h2>
        <span class="text-sm text-theme-text-muted">
          {{ enabledRoomsCount }} room{{ enabledRoomsCount !== 1 ? "s" : "" }} collecting
        </span>
      </div>
      <p class="text-sm text-theme-text-muted mb-4">
        Hover over an avatar to see per-pair connection metrics.
      </p>

      <div class="flex items-center gap-4">
        <div class="flex-1">
          <select
            :value="activeRoomId"
            class="orb-input w-full bg-theme-bg-tertiary text-theme-text-primary px-3 py-2 rounded border border-theme-border focus:border-theme-accent outline-none"
            @change="selectRoom(($event.target as HTMLSelectElement).value)">
            <option value="" disabled>Select a room...</option>
            <option v-for="room in rooms" :key="room.id" :value="room.id">
              <EmojiText :text="room.name" /> ({{ room.user_count }} user{{
                room.user_count !== 1 ? "s" : ""
              }})
            </option>
          </select>
        </div>

        <button
          type="button"
          class="px-4 py-2 rounded text-sm font-medium transition-colors disabled:opacity-50"
          :class="
            statsEnabled
              ? 'bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill'
              : 'bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent'
          "
          :disabled="!activeRoomId || toggling"
          @click="toggleStats">
          <span v-if="toggling">Processing...</span>
          <span v-else-if="statsEnabled">Disable Stats</span>
          <span v-else>Enable Stats</span>
        </button>
      </div>
    </div>

    <!-- Stats Map -->
    <div v-if="statsEnabled && activeRoomId">
      <StatsMap :reports="reports" :get-latest-rtt="getLatestRtt" />
    </div>

    <!-- Stats disabled state -->
    <div
      v-else-if="activeRoomId && !statsEnabled"
      class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-8 text-center">
      <div class="text-theme-text-muted">Stats collection is disabled for this room</div>
      <div class="text-theme-text-faint text-sm mt-1">
        Click "Enable Stats" above to start receiving connection metrics from participants.
      </div>
    </div>

    <!-- No room selected -->
    <div
      v-if="!activeRoomId"
      class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-8 text-center">
      <div class="text-theme-text-muted">Select a room to get started</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from "vue"
import EmojiText from "@/components/common/EmojiText.vue"
import StatsMap from "@/components/admin/StatsMap.vue"
import { useAdminStats } from "@/composables/useAdminStats"
import { useSuperadminStore } from "@/stores"

/** Superadmin console → Stats: live connection metrics of one voice room. */
const superadmin = useSuperadminStore()
const {
  rooms,
  activeRoomId,
  statsEnabled,
  enabledRoomsCount,
  reports,
  toggling,
  load,
  selectRoom,
  toggleStats,
  getLatestRtt,
} = useAdminStats()

onMounted(() => {
  void load()
  // Names on the map.
  superadmin.loadUsers().catch((e) => console.error("Failed to load users:", e))
})
</script>
