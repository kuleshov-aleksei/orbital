import { computed, reactive } from "vue"
import { usePermissionsStore, useSuperadminStore, useUsersStore, useUserStore } from "@/stores"
import { apiService, type RoleUpdate } from "@/services/api"
import { superadminApi } from "@/services/superadminApi"
import type { Role } from "@/types/permissions"

/**
 * What the roles editor works on. The Admin Panel edits as the signed-in user,
 * within their rank and permissions; the superadmin console edits any role
 * with the key, without a user.
 */
export interface RolesSource {
  readonly isSuperadmin: boolean
  readonly roles: Role[]
  readonly users: { id: string; nickname: string; is_bot?: boolean }[]
  /** Name for the colour preview when nobody holds the role. */
  readonly previewName: string
  readonly canManageRoles: boolean
  /** Permission bits that may be toggled. */
  readonly grantable: number
  roleIdsOf(userId: string): string[]
  canManageRole(role: Role): boolean
  refresh(): Promise<void>
  createRole(data: { name: string }): Promise<Role>
  updateRole(roleId: string, data: RoleUpdate): Promise<unknown>
  deleteRole(roleId: string): Promise<unknown>
  reorderRoles(positions: Record<string, number>): Promise<unknown>
  setUserRoles(userId: string, roleIds: string[]): Promise<unknown>
}

export function useMemberRolesSource(): RolesSource {
  const permissions = usePermissionsStore()
  const usersStore = useUsersStore()
  const userStore = useUserStore()
  return reactive({
    isSuperadmin: false,
    roles: computed(() => permissions.roles),
    users: computed(() => usersStore.allUsers),
    previewName: computed(() => userStore.nickname || "Nickname"),
    canManageRoles: computed(() => permissions.canManageRoles),
    grantable: computed(() => permissions.grantable()),
    roleIdsOf: permissions.roleIdsOf,
    canManageRole: permissions.canManageRole,
    refresh: async () => {
      await Promise.all([permissions.refresh(), usersStore.fetchAllUsers()])
    },
    createRole: apiService.createRole,
    updateRole: apiService.updateRole,
    deleteRole: apiService.deleteRole,
    reorderRoles: apiService.reorderRoles,
    setUserRoles: apiService.setUserRoles,
  })
}

export function useSuperadminRolesSource(): RolesSource {
  const store = useSuperadminStore()
  return reactive({
    isSuperadmin: true,
    roles: computed(() => store.roles),
    users: computed(() => store.users),
    previewName: "Nickname",
    canManageRoles: true,
    grantable: 0x7fffffff,
    roleIdsOf: (userId: string) => store.userRoles[userId] ?? [],
    canManageRole: () => true,
    refresh: async () => {
      await Promise.all([store.loadRoles(), store.loadUsers()])
    },
    createRole: superadminApi.createRole,
    updateRole: superadminApi.updateRole,
    deleteRole: superadminApi.deleteRole,
    reorderRoles: superadminApi.reorderRoles,
    setUserRoles: superadminApi.setUserRoles,
  })
}
