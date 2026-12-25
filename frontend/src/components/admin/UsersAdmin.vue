<template>
  <div>
    <div class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle">
      <div class="p-4 border-b border-theme-border-subtle flex items-center justify-between">
        <h2 class="text-lg font-semibold text-theme-text-primary">Users</h2>

        <div class="flex items-center gap-4">
          <span class="text-sm text-theme-text-muted">{{ users.length }} total</span>

          <button
            type="button"
            class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors"
            :disabled="deletingGuests"
            @click="deleteAllGuests">
            <span v-if="deletingGuests">Deleting...</span>
            <span v-else>Delete All Guests</span>
          </button>
        </div>
      </div>

      <div class="divide-y divide-theme-border-subtle">
        <div
          v-for="user in users"
          :key="user.id"
          class="p-4 flex items-center justify-between hover:bg-theme-bg-tertiary/50 transition-colors">
          <div class="flex items-center gap-4">
            <!-- Avatar -->
            <div
              class="w-10 h-10 rounded-full bg-theme-bg-hover flex items-center justify-center overflow-hidden flex-shrink-0">
              <img
                v-if="user.avatar_url && !avatarErrors.has(user.id)"
                :src="user.avatar_url"
                :alt="user.nickname"
                class="w-full h-full object-cover"
                @error="avatarErrors.add(user.id)" />

              <Avatar
                v-else
                :name="user.nickname"
                :colors="['#E8F5E9', '#C8E6C9', '#A5D6A7', '#81C784', '#66BB6A']"
                variant="beam"
                :size="40" />
            </div>

            <!-- User Info -->
            <div>
              <div class="flex items-center gap-2">
                <span class="font-medium text-theme-text-primary">{{ user.nickname }}</span>

                <span
                  v-if="user.original_nickname && user.original_nickname !== user.nickname"
                  class="text-sm text-theme-text-faint">
                  ({{ user.original_nickname }})
                </span>
              </div>

              <div class="text-sm text-theme-text-muted flex items-center gap-2">
                <span>{{ user.auth_provider }}</span>

                <span class="text-theme-text-faint">•</span>

                <span>{{ user.is_bot ? "Bot" : user.role === "guest" ? "Guest" : "User" }}</span>

                <span
                  v-for="role in rolesOf(user.id)"
                  :key="role.id"
                  class="text-xs px-2 py-0.5 rounded-full border"
                  :style="{
                    borderColor: role.color || '#4b5563',
                    color: role.color || '#d1d5db',
                  }">
                  {{ role.name }}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors"
            :disabled="deletingUserId === user.id"
            @click="confirmDeleteUser(user)">
            {{ deletingUserId === user.id ? "Deleting..." : "Delete" }}
          </button>
        </div>
      </div>

      <!-- Empty State -->
      <div v-if="users.length === 0" class="p-8 text-center">
        <PhUsers class="w-12 h-12 text-theme-text-faint mx-auto mb-4" />

        <p class="text-theme-text-muted">No users found</p>
      </div>
    </div>

    <p v-if="error" class="mt-3 text-sm text-theme-danger" role="alert">{{ error }}</p>

    <!-- Delete User Confirmation Modal -->
    <div
      v-if="showDeleteModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
      @click.self="showDeleteModal = false">
      <div
        class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-6 max-w-md w-full mx-4">
        <h3 class="text-lg font-semibold text-theme-text-primary mb-4">Delete User</h3>

        <p class="text-theme-text-secondary mb-6">
          Are you sure you want to delete <strong>{{ userToDelete?.nickname }}</strong>? This action
          cannot be undone.
        </p>

        <div class="flex justify-end gap-3">
          <button
            type="button"
            class="orb-button orb-button-secondary px-4 py-2 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
            @click="showDeleteModal = false">
            Cancel
          </button>

          <button
            type="button"
            class="orb-button orb-button-danger px-4 py-2 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors"
            @click="deleteUser">
            Delete
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import Avatar from "vue-boring-avatars"
import { PhUsers } from "@phosphor-icons/vue"
import { useSuperadminStore } from "@/stores"
import { superadminApi, type InstanceUser } from "@/services/superadminApi"

/** Superadmin console → Users: every account on the instance. */
const superadmin = useSuperadminStore()
const users = computed(() => superadmin.sortedUsers)

const deletingUserId = ref<string | null>(null)
const deletingGuests = ref(false)
const avatarErrors = ref<Set<string>>(new Set())
const showDeleteModal = ref(false)
const userToDelete = ref<InstanceUser | null>(null)
const error = ref("")

const rolesOf = (userId: string) => {
  const ids = superadmin.userRoles[userId] ?? []
  return superadmin.roles.filter((r) => ids.includes(r.id)).sort((a, b) => b.position - a.position)
}

async function run(fn: () => Promise<unknown>, fallback: string) {
  error.value = ""
  try {
    await fn()
  } catch (e) {
    console.error(fallback, e)
    error.value = fallback
  }
}

const confirmDeleteUser = (user: InstanceUser) => {
  userToDelete.value = user
  if (user.role === "guest") void deleteUser()
  else showDeleteModal.value = true
}

const deleteUser = async () => {
  const user = userToDelete.value
  if (!user) return
  deletingUserId.value = user.id
  showDeleteModal.value = false
  await run(async () => {
    await superadminApi.deleteUser(user.id)
    await superadmin.loadUsers()
  }, `Couldn't delete ${user.nickname}.`)
  deletingUserId.value = null
  userToDelete.value = null
}

const deleteAllGuests = async () => {
  deletingGuests.value = true
  await run(async () => {
    await superadminApi.deleteAllGuests()
    await superadmin.loadUsers()
  }, "Couldn't delete the guests.")
  deletingGuests.value = false
}

onMounted(() =>
  run(() => Promise.all([superadmin.loadUsers(), superadmin.loadRoles()]), "Couldn't load users."),
)
</script>
