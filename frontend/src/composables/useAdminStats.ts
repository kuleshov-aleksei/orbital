import { computed, onUnmounted, ref } from "vue"
import type { ClientStatsBatch, StatsStatus } from "@/types"
import { superadminApi, type StatsRoom } from "@/services/superadminApi"

const POLL_INTERVAL_MS = 2000

/** Live connection stats of one room, polled while collection is on. */
export function useAdminStats() {
  const rooms = ref<StatsRoom[]>([])
  const activeRoomId = ref("")
  const statsStatuses = ref<StatsStatus[]>([])
  const reports = ref<Record<string, ClientStatsBatch>>({})
  const toggling = ref(false)
  let timer: ReturnType<typeof setTimeout> | null = null
  /** Bumped to drop the answer of a poll that was replaced meanwhile. */
  let generation = 0

  const isRoomEnabled = (roomId: string) =>
    statsStatuses.value.some((s) => s.room_id === roomId && s.enabled)
  const statsEnabled = computed(() => isRoomEnabled(activeRoomId.value))
  const enabledRoomsCount = computed(() => statsStatuses.value.filter((s) => s.enabled).length)

  async function load() {
    try {
      const [roomList, statuses] = await Promise.all([
        superadminApi.getStatsRooms(),
        superadminApi.getStatsStatus(),
      ])
      rooms.value = roomList
      statsStatuses.value = statuses
    } catch (error) {
      console.error("Failed to load stats rooms:", error)
    }
  }

  function stop() {
    generation++
    if (timer) clearTimeout(timer)
    timer = null
  }

  async function poll(current: number) {
    try {
      const stats = await superadminApi.getRoomStats(activeRoomId.value)
      if (current !== generation) return
      reports.value = stats.reports ?? {}
    } catch (error) {
      console.error("Failed to load room stats:", error)
    }
    // Asked again only after the answer, so a slow server is never flooded.
    if (current === generation) timer = setTimeout(() => void poll(current), POLL_INTERVAL_MS)
  }

  function restart() {
    stop()
    reports.value = {}
    if (statsEnabled.value) void poll(generation)
  }

  function selectRoom(roomId: string) {
    activeRoomId.value = roomId
    restart()
  }

  async function toggleStats() {
    const roomId = activeRoomId.value
    if (!roomId) return
    toggling.value = true
    try {
      if (statsEnabled.value) await superadminApi.disableRoomStats(roomId)
      else await superadminApi.enableRoomStats(roomId)
      statsStatuses.value = await superadminApi.getStatsStatus()
      restart()
    } catch (error) {
      console.error("Failed to toggle stats:", error)
    } finally {
      toggling.value = false
    }
  }

  const getLatestRtt = (reporterId: string): number => reports.value[reporterId]?.rtt ?? 0

  onUnmounted(stop)

  return {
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
  }
}
