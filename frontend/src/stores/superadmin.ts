import { defineStore } from "pinia"
import { computed, ref } from "vue"
import type { BadgeDto, UserBadgeDto } from "@/types"
import type { Role } from "@/types/permissions"
import {
  getSuperadminKey,
  setOnSuperadminRefused,
  setSuperadminKey,
  superadminApi,
  type InstanceUser,
} from "@/services/superadminApi"
import { toBadge } from "./badges"

/**
 * State of the superadmin console: the key and what it shows. It never touches
 * the stores of the signed-in user, who may be using the app in another tab.
 */
export const useSuperadminStore = defineStore("superadmin", () => {
  const unlocked = ref(false)
  const users = ref<InstanceUser[]>([])
  const roles = ref<Role[]>([])
  const userRoles = ref<Record<string, string[]>>({})
  const badgeDefinitions = ref<BadgeDto[]>([])
  const badgeAssignments = ref<Record<string, UserBadgeDto[]>>({})

  const sortedUsers = computed(() =>
    [...users.value].sort((a, b) => a.nickname.localeCompare(b.nickname)),
  )
  const badges = computed(() => badgeDefinitions.value.map(toBadge))

  const nicknameOf = (userId: string) => users.value.find((u) => u.id === userId)?.nickname

  function lock() {
    setSuperadminKey(null)
    unlocked.value = false
    users.value = []
    roles.value = []
    userRoles.value = {}
    badgeDefinitions.value = []
    badgeAssignments.value = {}
  }

  setOnSuperadminRefused(lock)

  /** Checks a key and keeps it for this tab. Throws when it can't be used. */
  async function unlock(key: string) {
    setSuperadminKey(key)
    try {
      await superadminApi.checkKey()
    } catch (error) {
      setSuperadminKey(null)
      throw error
    }
    unlocked.value = true
  }

  /** Picks up the key this tab already had (a reload). */
  async function resume() {
    const key = getSuperadminKey()
    if (key) await unlock(key)
  }

  async function loadUsers() {
    users.value = await superadminApi.getUsers()
  }

  async function loadRoles() {
    const res = await superadminApi.getRoles()
    roles.value = res.roles
    userRoles.value = res.user_roles ?? {}
  }

  async function loadBadges() {
    const [definitions, assigned] = await Promise.all([
      superadminApi.getBadges(),
      superadminApi.getBadgeAssignments(),
    ])
    badgeDefinitions.value = definitions
    badgeAssignments.value = assigned.assignments ?? {}
  }

  const badgeHolderIds = (badgeId: string) =>
    Object.entries(badgeAssignments.value)
      .filter(([, held]) => held.some((b) => b.badge_id === badgeId))
      .map(([userId]) => userId)

  async function setUserBadges(userId: string, badgeIds: string[]) {
    const res = await superadminApi.setUserBadges(userId, badgeIds)
    badgeAssignments.value = { ...badgeAssignments.value, [userId]: res.badges ?? [] }
  }

  return {
    unlocked,
    users,
    sortedUsers,
    roles,
    userRoles,
    badges,
    badgeDefinitions,
    badgeAssignments,
    nicknameOf,
    unlock,
    resume,
    lock,
    loadUsers,
    loadRoles,
    loadBadges,
    badgeHolderIds,
    setUserBadges,
  }
})
