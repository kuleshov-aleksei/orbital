<template>
  <div class="admin-panel h-full min-h-0 flex flex-col md:flex-row">
    <!-- Section navigation: a sidebar on wide screens, a scrollable strip on narrow ones -->
    <aside
      class="flex-shrink-0 md:w-60 flex flex-col bg-theme-bg-secondary border-b md:border-b-0 md:border-r border-theme-border">
      <div class="flex items-center gap-3 px-4 py-3 md:py-4 md:border-b border-theme-border">
        <button
          type="button"
          class="orb-button orb-button-secondary flex items-center justify-center w-9 h-9 rounded-md bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-muted hover:text-theme-text-primary transition-colors flex-shrink-0"
          title="Back to app"
          aria-label="Back to app"
          data-testid="admin-back"
          @click="goBack">
          <PhArrowLeft class="w-5 h-5" />
        </button>

        <div class="min-w-0 flex-1">
          <h1 class="text-base font-semibold text-theme-text-primary leading-tight">Admin Panel</h1>

          <p class="text-xs text-theme-text-muted">{{ isSuperAdmin ? "Owner" : "Manager" }}</p>
        </div>
      </div>

      <nav
        aria-label="Admin sections"
        class="flex md:flex-col gap-1 overflow-x-auto md:overflow-x-visible md:overflow-y-auto px-2 pb-2 md:py-3 md:flex-1 admin-nav">
        <template v-for="group in tabGroups" :key="group.name">
          <h2
            class="hidden md:block px-3 pt-3 pb-1 first:pt-0 text-[11px] font-semibold uppercase tracking-wider text-theme-text-muted">
            {{ group.name }}
          </h2>

          <button
            v-for="tab in group.tabs"
            :key="tab.id"
            :ref="(el) => setTabRef(tab.id, el)"
            type="button"
            :data-testid="`admin-tab-${tab.id}`"
            :aria-current="activeTab === tab.id ? 'page' : undefined"
            class="flex items-center gap-2.5 flex-shrink-0 md:w-full px-3 py-2 rounded-md text-sm font-medium text-left whitespace-nowrap transition-colors"
            :class="
              activeTab === tab.id
                ? 'bg-theme-accent text-theme-text-on-accent'
                : 'text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary'
            "
            @click="activeTab = tab.id">
            <component :is="tab.icon" class="w-4 h-4 flex-shrink-0" aria-hidden="true" />
            {{ tab.label }}
          </button>
        </template>
      </nav>
    </aside>

    <!-- Selected section -->
    <main class="flex-1 min-w-0 min-h-0 overflow-y-auto">
      <div class="max-w-4xl mx-auto p-4 lg:p-8">
        <!-- Each section renders its own heading -->
        <!-- Roles Section -->
        <div v-if="activeTab === 'roles' && permissionsStore.canManageRoles">
          <RolesAdmin />
        </div>

        <div
          v-if="activeTab === 'users' && isSuperAdmin"
          class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle">
          <div class="p-4 border-b border-theme-border-subtle flex items-center justify-between">
            <h2 class="text-lg font-semibold text-theme-text-primary">Users</h2>

            <div class="flex items-center gap-4">
              <span class="text-sm text-theme-text-muted">{{ users.length }} total</span>

              <button
                v-if="isSuperAdmin"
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

                    <span
                      v-if="user.id === currentUserId"
                      class="text-xs px-2 py-0.5 bg-theme-bg-hover text-theme-text-secondary rounded">
                      You
                    </span>
                  </div>

                  <div class="text-sm text-theme-text-muted flex items-center gap-2">
                    <span>{{ user.auth_provider }}</span>

                    <span class="text-theme-text-faint">•</span>

                    <span :class="getRoleColor(user.role)">{{ formatRole(user.role) }}</span>

                    <span
                      v-for="role in permissionsStore.rolesOf(user.id)"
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

              <!-- Actions (owner only; roles are assigned in the Roles tab or the user context menu) -->
              <div v-if="user.id !== currentUserId" class="flex items-center gap-2">
                <button
                  v-if="user.role !== 'super_admin'"
                  type="button"
                  class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors"
                  :disabled="deletingUserId === user.id"
                  @click="confirmDeleteUser(user)">
                  <span v-if="deletingUserId === user.id">Deleting...</span>

                  <span v-else>Delete</span>
                </button>

                <span
                  v-else
                  class="text-xs px-2 py-1 bg-theme-accent/20 text-theme-text-link rounded">
                  Owner
                </span>
              </div>
            </div>
          </div>

          <!-- Empty State -->
          <div v-if="users.length === 0" class="p-8 text-center">
            <PhUsers class="w-12 h-12 text-theme-text-faint mx-auto mb-4" />

            <p class="text-theme-text-muted">No users found</p>
          </div>
        </div>

        <!-- Logs Section (Super Admin Only) -->
        <div
          v-if="activeTab === 'logs' && isSuperAdmin"
          class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle">
          <div class="p-4 border-b border-theme-border-subtle flex items-center justify-between">
            <h2 class="text-lg font-semibold text-theme-text-primary">Debug Logs</h2>

            <div class="flex items-center gap-4">
              <span class="text-sm text-theme-text-muted">{{ logs.length }} logs</span>

              <button
                type="button"
                class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
                :disabled="loadingLogs"
                @click="loadLogs">
                <span v-if="loadingLogs">Loading...</span>
                <span v-else>Refresh</span>
              </button>
            </div>
          </div>

          <div class="divide-y divide-theme-border-subtle">
            <div
              v-for="log in logs"
              :key="log.id"
              class="p-4 flex items-center justify-between hover:bg-theme-bg-tertiary/50 transition-colors">
              <div>
                <div class="flex items-center gap-2">
                  <span class="font-medium text-theme-text-primary">{{ log.username }}</span>

                  <span
                    class="text-xs px-2 py-0.5 bg-theme-bg-hover text-theme-text-secondary rounded">
                    ID: {{ log.user_id.slice(0, 8) }}...
                  </span>

                  <span
                    v-if="log.version"
                    class="text-xs px-2 py-0.5 bg-theme-accent/20 text-theme-text-link rounded">
                    {{ log.version }}
                  </span>
                </div>

                <div class="text-sm text-theme-text-muted">
                  {{ formatDate(log.created_at) }} • {{ log.log_filename }}
                </div>
              </div>

              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="orb-button orb-button-primary px-3 py-1.5 text-sm bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent rounded transition-colors"
                  @click="viewLog(log.id)">
                  View
                </button>

                <button
                  type="button"
                  class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
                  @click="downloadLog(log)">
                  Download
                </button>

                <button
                  type="button"
                  class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors"
                  :disabled="deletingLogId === log.id"
                  @click="confirmDeleteLog(log.id)">
                  <span v-if="deletingLogId === log.id">Deleting...</span>
                  <span v-else>Delete</span>
                </button>
              </div>
            </div>
          </div>

          <!-- Empty State -->
          <div v-if="logs.length === 0 && !loadingLogs" class="p-8 text-center">
            <PhFileText class="w-12 h-12 text-theme-text-faint mx-auto mb-4" />

            <p class="text-theme-text-muted">No debug logs found</p>
          </div>
        </div>

        <!-- Soundboard Section (manage_soundboard) -->
        <div v-if="activeTab === 'soundboard' && canManageSoundboard">
          <SoundboardAdmin />
        </div>

        <!-- Custom Emojis Section (manage_emojis) -->
        <div v-if="activeTab === 'emojis' && canManageEmojis">
          <EmojiAdmin />
        </div>

        <!-- Theme review (owner only, docs/specs/THEMES.md) -->
        <div v-if="activeTab === 'themes' && isSuperAdmin">
          <ThemeAdmin />
        </div>

        <!-- Bot review (owner only) -->
        <div v-if="activeTab === 'bots' && isSuperAdmin">
          <BotAdmin />
        </div>

        <!-- Badges Section (owner only) -->
        <div v-if="activeTab === 'badges' && isSuperAdmin">
          <BadgeAdmin />
        </div>

        <!-- Audio Section -->
        <div
          v-if="activeTab === 'audio' && canManageAudio"
          class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle">
          <div class="p-4 border-b border-theme-border-subtle flex items-center justify-between">
            <h2 class="text-lg font-semibold text-theme-text-primary">Audio Files</h2>

            <div class="flex items-center gap-4">
              <span class="text-sm text-theme-text-muted">{{ audioFiles.length }} files</span>

              <button
                type="button"
                class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
                :disabled="loadingAudio"
                @click="loadAudio">
                <span v-if="loadingAudio">Loading...</span>
                <span v-else>Refresh</span>
              </button>
            </div>
          </div>

          <div class="divide-y divide-theme-border-subtle">
            <div
              v-for="file in audioFiles"
              :key="file.id"
              class="p-4 flex items-center justify-between hover:bg-theme-bg-tertiary/50 transition-colors">
              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-2">
                  <!-- Inline rename -->
                  <template v-if="renamingAudioId === file.id">
                    <input
                      v-model="renameValue"
                      type="text"
                      class="orb-input bg-theme-bg-tertiary text-theme-text-primary px-2 py-1 rounded text-sm border border-theme-border focus:border-theme-accent outline-none w-48"
                      @keyup.enter="doRenameAudio(file.id)"
                      @keyup.escape="renamingAudioId = null"
                      @blur="doRenameAudio(file.id)" />
                  </template>
                  <span v-else class="font-medium text-theme-text-primary truncate">{{
                    file.display_name
                  }}</span>

                  <span
                    v-if="file.is_system"
                    class="text-xs px-2 py-0.5 bg-theme-accent/20 text-theme-text-link rounded">
                    System
                  </span>
                </div>

                <div class="text-sm text-theme-text-muted flex items-center gap-2 mt-0.5">
                  <span>{{ formatFileSize(file.file_size) }}</span>

                  <span class="text-theme-text-faint">•</span>

                  <span>{{ formatDate(file.created_at) }}</span>
                </div>
              </div>

              <div class="flex items-center gap-2 ml-4 flex-shrink-0">
                <button
                  v-if="!file.is_system && !renamingAudioId && deletingAudioId !== file.id"
                  type="button"
                  class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
                  @click="startRename(file)">
                  Rename
                </button>

                <button
                  type="button"
                  class="orb-button orb-button-danger px-3 py-1.5 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors disabled:opacity-50"
                  :disabled="deletingAudioId === file.id"
                  @click="confirmDeleteAudio(file.id)">
                  <span v-if="deletingAudioId === file.id">Deleting...</span>
                  <span v-else>Delete</span>
                </button>
              </div>
            </div>
          </div>

          <!-- Empty State -->
          <div v-if="audioFiles.length === 0 && !loadingAudio" class="p-8 text-center">
            <PhMusicNote class="w-12 h-12 text-theme-text-faint mx-auto mb-4" />

            <p class="text-theme-text-muted">No audio files found</p>
          </div>
        </div>

        <!-- Security Section (Super Admin Only) -->
        <div v-if="activeTab === 'security' && isSuperAdmin">
          <SecuritySelfCheck />
        </div>

        <!-- Minimum Android app version (Super Admin Only) -->
        <div v-if="activeTab === 'app-versions' && isSuperAdmin">
          <AppVersionsAdmin />
        </div>

        <!-- Outbound proxy for the server's internet calls (Super Admin Only) -->
        <div v-if="activeTab === 'network' && isSuperAdmin">
          <NetworkAdmin />
        </div>

        <!-- Orbital Wrapped outro message -->
        <div v-if="activeTab === 'wrapped' && isSuperAdmin">
          <WrappedAdmin />
        </div>

        <!-- Sent account email log (Super Admin Only) -->
        <div v-if="activeTab === 'emails' && isSuperAdmin">
          <EmailLogAdmin />
        </div>

        <!-- Search indexing of attachments (Super Admin Only, needs S3) -->
        <div v-if="activeTab === 'search-indexing' && isSuperAdmin && configStore.attachments">
          <SearchIndexingAdmin />
        </div>

        <!-- Stats Section (Super Admin Only) -->
        <div v-if="activeTab === 'stats' && isSuperAdmin" class="space-y-4">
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
                  v-model="statsRoomId"
                  class="orb-input w-full bg-theme-bg-tertiary text-theme-text-primary px-3 py-2 rounded border border-theme-border focus:border-theme-accent outline-none"
                  @change="onStatsRoomChange">
                  <option value="" disabled>Select a room...</option>
                  <option v-for="room in adminStats.rooms.value" :key="room.id" :value="room.id">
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
                  adminStats.statsEnabled.value
                    ? 'bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill'
                    : 'bg-theme-accent hover:bg-theme-accent-hover text-theme-text-on-accent'
                "
                :disabled="!statsRoomId || adminStats.toggling.value"
                @click="onStatsToggle(statsRoomId)">
                <span v-if="adminStats.toggling.value">Processing...</span>
                <span v-else-if="adminStats.statsEnabled.value">Disable Stats</span>
                <span v-else>Enable Stats</span>
              </button>
            </div>
          </div>

          <!-- Stats Map -->
          <div v-if="adminStats.statsEnabled.value && statsRoomId">
            <StatsMap
              :reports="adminStats.reports.value"
              :get-latest-rtt="adminStats.getLatestRtt" />
          </div>

          <!-- Stats disabled state -->
          <div
            v-else-if="statsRoomId && !adminStats.statsEnabled.value"
            class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-8 text-center">
            <div class="text-theme-text-muted">Stats collection is disabled for this room</div>
            <div class="text-theme-text-faint text-sm mt-1">
              Click "Enable Stats" above to start receiving connection metrics from participants.
            </div>
          </div>

          <!-- No room selected -->
          <div
            v-if="!statsRoomId"
            class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-8 text-center">
            <div class="text-theme-text-muted">Select a room to get started</div>
          </div>
        </div>

        <!-- Analytics Section (Super Admin Only) -->
        <div v-if="activeTab === 'analytics' && isSuperAdmin">
          <UsageAnalytics />
        </div>

        <!-- Info Section -->
        <div
          v-if="activeTab === 'users'"
          class="mt-6 bg-theme-bg-secondary/50 rounded-lg border border-theme-border-subtle p-4">
          <h3 class="text-sm font-medium text-theme-text-secondary mb-2">Accounts and roles</h3>

          <div class="space-y-2 text-sm text-theme-text-muted">
            <div class="flex items-center gap-2">
              <span class="w-2 h-2 rounded-full bg-theme-accent"></span>

              <span><strong>Owner:</strong> The single account that can do everything</span>
            </div>

            <div class="flex items-center gap-2">
              <span class="w-2 h-2 rounded-full bg-theme-info-fill"></span>

              <span>
                <strong>Everyone else:</strong> Permissions come from <em>@everyone</em>, assigned
                roles (and <em>Guest</em> for guest accounts), plus per-room and per-category
                overrides
              </span>
            </div>
          </div>
        </div>
      </div>
    </main>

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

    <!-- View Log Modal -->
    <div
      v-if="showLogModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
      @click.self="showLogModal = false">
      <div
        class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-6 max-w-4xl w-full mx-4 max-h-[80vh] flex flex-col">
        <div class="flex items-center justify-between mb-4">
          <div>
            <h3 class="text-lg font-semibold text-theme-text-primary">Debug Log</h3>
            <p class="text-sm text-theme-text-muted">
              {{ selectedLog?.username }} ({{ selectedLog?.user_id }}) •
              {{ formatDate(selectedLog?.created_at || "") }}
            </p>
          </div>

          <button
            type="button"
            class="text-theme-text-muted hover:text-theme-text-primary"
            @click="showLogModal = false">
            <PhX class="w-6 h-6" />
          </button>
        </div>

        <div class="flex-1 overflow-auto bg-theme-bg-primary rounded p-4">
          <pre class="text-sm text-theme-success font-mono whitespace-pre-wrap">{{
            logContent
          }}</pre>
        </div>
      </div>
    </div>

    <!-- Delete Log Confirmation Modal -->
    <div
      v-if="showDeleteLogModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
      @click.self="showDeleteLogModal = false">
      <div
        class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-6 max-w-md w-full mx-4">
        <h3 class="text-lg font-semibold text-theme-text-primary mb-4">Delete Log</h3>

        <p class="text-theme-text-secondary mb-6">
          Are you sure you want to delete this debug log? This action cannot be undone.
        </p>

        <div class="flex justify-end gap-3">
          <button
            type="button"
            class="orb-button orb-button-secondary px-4 py-2 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
            @click="showDeleteLogModal = false">
            Cancel
          </button>

          <button
            type="button"
            class="orb-button orb-button-danger px-4 py-2 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors"
            @click="deleteLog">
            Delete
          </button>
        </div>
      </div>
    </div>

    <!-- Delete Audio Confirmation Modal -->
    <div
      v-if="showDeleteAudioModal"
      class="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
      @click.self="showDeleteAudioModal = false">
      <div
        class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-6 max-w-md w-full mx-4">
        <h3 class="text-lg font-semibold text-theme-text-primary mb-4">Delete Audio File</h3>

        <p class="text-theme-text-secondary mb-6">
          Are you sure you want to delete this audio file? This action cannot be undone.
        </p>

        <div class="flex justify-end gap-3">
          <button
            type="button"
            class="orb-button orb-button-secondary px-4 py-2 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
            @click="showDeleteAudioModal = false">
            Cancel
          </button>

          <button
            type="button"
            class="orb-button orb-button-danger px-4 py-2 text-sm bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill rounded transition-colors"
            @click="deleteAudioFile">
            Delete
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import EmojiText from "@/components/common/EmojiText.vue"
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from "vue"
import type { Component, ComponentPublicInstance } from "vue"
import { useRoute, useRouter } from "vue-router"
import { storeToRefs } from "pinia"
import Avatar from "vue-boring-avatars"
import { useUserStore, usePermissionsStore } from "@/stores"
import { Permission } from "@/types/permissions"
import RolesAdmin from "@/components/admin/RolesAdmin.vue"
import SoundboardAdmin from "@/components/admin/SoundboardAdmin.vue"
import EmojiAdmin from "@/components/admin/EmojiAdmin.vue"
import ThemeAdmin from "@/components/admin/ThemeAdmin.vue"
import BadgeAdmin from "@/components/admin/BadgeAdmin.vue"
import BotAdmin from "@/components/admin/BotAdmin.vue"
import { apiService } from "@/services/api"
import { useAdminStats } from "@/composables/useAdminStats"
import StatsMap from "@/components/admin/StatsMap.vue"
import UsageAnalytics from "@/components/admin/UsageAnalytics.vue"
import SecuritySelfCheck from "@/components/admin/SecuritySelfCheck.vue"
import AppVersionsAdmin from "@/components/admin/AppVersionsAdmin.vue"
import NetworkAdmin from "@/components/admin/NetworkAdmin.vue"
import WrappedAdmin from "@/components/admin/WrappedAdmin.vue"
import EmailLogAdmin from "@/components/admin/EmailLogAdmin.vue"
import SearchIndexingAdmin from "@/components/admin/SearchIndexingAdmin.vue"
import { useConfigStore } from "@/stores/config"
import { wsService } from "@/services/websocket"
import type { RoomStatsMessage } from "@/types"
import type { User, DebugLog, AudioFile } from "@/types"
import {
  PhArrowLeft,
  PhUsers,
  PhFileText,
  PhMusicNote,
  PhX,
  PhIdentificationBadge,
  PhBug,
  PhShieldCheck,
  PhDeviceMobile,
  PhGlobe,
  PhPlanet,
  PhEnvelopeSimple,
  PhMagnifyingGlass,
  PhSpeakerHigh,
  PhSmiley,
  PhMedal,
  PhRobot,
  PhChartBar,
  PhPaintBrush,
  PhChartLine,
} from "@phosphor-icons/vue"

const userStore = useUserStore()
const { currentUser, isSuperAdmin } = storeToRefs(userStore)
const permissionsStore = usePermissionsStore()
const configStore = useConfigStore()
const canManageAudio = computed(() => permissionsStore.can(Permission.ManageAudio))
const canManageSoundboard = computed(() => permissionsStore.can(Permission.ManageSoundboard))
const canManageEmojis = computed(() => permissionsStore.can(Permission.ManageEmojis))

const users = ref<User[]>([])
const logs = ref<DebugLog[]>([])
const loading = ref(false)
const loadingLogs = ref(false)
const deletingUserId = ref<string | null>(null)
const deletingLogId = ref<number | null>(null)
const deletingGuests = ref(false)
const avatarErrors = ref<Set<string>>(new Set())

type AdminTab =
  | "users"
  | "roles"
  | "logs"
  | "security"
  | "app-versions"
  | "network"
  | "wrapped"
  | "emails"
  | "search-indexing"
  | "audio"
  | "soundboard"
  | "emojis"
  | "badges"
  | "themes"
  | "stats"
  | "analytics"
  | "bots"

interface AdminTabDef {
  id: AdminTab
  label: string
  icon: Component
  group: string
  visible: boolean
}

// Single source of truth for the navigation: order here is the order on screen.
// `visible` only hides entries; the backend authorizes every admin call itself.
const tabs = computed<AdminTabDef[]>(() => {
  const owner = isSuperAdmin.value
  return [
    {
      id: "users",
      label: "Users",
      icon: PhUsers,
      group: "Members",
      visible: owner,
    },
    {
      id: "roles",
      label: "Roles",
      icon: PhIdentificationBadge,
      group: "Members",
      visible: permissionsStore.canManageRoles,
    },
    {
      id: "badges",
      label: "Badges",
      icon: PhMedal,
      group: "Members",
      visible: owner,
    },
    {
      id: "bots",
      label: "Bots",
      icon: PhRobot,
      group: "Members",
      visible: owner,
    },
    {
      id: "audio",
      label: "Audio",
      icon: PhMusicNote,
      group: "Content",
      visible: canManageAudio.value,
    },
    {
      id: "soundboard",
      label: "Soundboard",
      icon: PhSpeakerHigh,
      group: "Content",
      visible: canManageSoundboard.value,
    },
    {
      id: "emojis",
      label: "Emojis",
      icon: PhSmiley,
      group: "Content",
      visible: canManageEmojis.value,
    },
    {
      id: "themes",
      label: "Themes",
      icon: PhPaintBrush,
      group: "Content",
      visible: owner,
    },
    {
      id: "stats",
      label: "Stats",
      icon: PhChartBar,
      group: "Insights",
      visible: owner,
    },
    {
      id: "analytics",
      label: "Analytics",
      icon: PhChartLine,
      group: "Insights",
      visible: owner,
    },
    {
      id: "logs",
      label: "Debug logs",
      icon: PhBug,
      group: "Insights",
      visible: owner,
    },
    {
      id: "security",
      label: "Security",
      icon: PhShieldCheck,
      group: "System",
      visible: owner,
    },
    {
      id: "network",
      label: "Network",
      icon: PhGlobe,
      group: "System",
      visible: owner,
    },
    {
      id: "wrapped",
      label: "Wrapped",
      icon: PhPlanet,
      group: "System",
      visible: owner,
    },
    {
      id: "emails",
      label: "Emails",
      icon: PhEnvelopeSimple,
      group: "System",
      visible: owner,
    },
    {
      id: "app-versions",
      label: "App versions",
      icon: PhDeviceMobile,
      group: "System",
      visible: owner,
    },
    {
      id: "search-indexing",
      label: "Search indexing",
      icon: PhMagnifyingGlass,
      group: "System",
      visible: owner && !!configStore.attachments,
    },
  ]
})

const visibleTabs = computed(() => tabs.value.filter((t) => t.visible))

const tabGroups = computed(() => {
  const groups: { name: string; tabs: AdminTabDef[] }[] = []
  for (const tab of visibleTabs.value) {
    const last = groups[groups.length - 1]
    if (last?.name === tab.group) last.tabs.push(tab)
    else groups.push({ name: tab.group, tabs: [tab] })
  }
  return groups
})

// The open section lives in the URL (?tab=) so a reload or a shared link
// lands on the same section.
const route = useRoute()
const router = useRouter()
const queryTab = typeof route.query.tab === "string" ? route.query.tab : ""
const activeTab = ref<AdminTab>(
  visibleTabs.value.find((t) => t.id === queryTab)?.id ?? visibleTabs.value[0]?.id ?? "audio",
)

// Permissions can change live (role edits); never leave a hidden section open.
watch(visibleTabs, (list) => {
  if (list.length > 0 && !list.some((t) => t.id === activeTab.value)) {
    activeTab.value = list[0].id
  }
})

// On the narrow layout the nav scrolls horizontally: keep the open section in view.
const tabRefs = new Map<AdminTab, HTMLElement>()
function setTabRef(id: AdminTab, el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLElement) tabRefs.set(id, el)
  else tabRefs.delete(id)
}

const showDeleteModal = ref(false)
const userToDelete = ref<User | null>(null)

const showLogModal = ref(false)
const selectedLog = ref<DebugLog | null>(null)
const logContent = ref("")

const showDeleteLogModal = ref(false)
const logToDelete = ref<number | null>(null)

const audioFiles = ref<AudioFile[]>([])
const loadingAudio = ref(false)
const renamingAudioId = ref<string | null>(null)
const renameValue = ref("")
const deletingAudioId = ref<string | null>(null)
const showDeleteAudioModal = ref(false)
const audioToDelete = ref<string | null>(null)

const currentUserId = computed(() => currentUser.value?.id)

// Admin Stats
const adminStats = useAdminStats()
const statsRoomId = ref("")
const enabledRoomsCount = computed(
  () => adminStats.statsStatuses.value.filter((s) => s.enabled).length,
)

const handleRoomStatsMessage = (message: { type: string; data: unknown }) => {
  if (message.type === "room_stats") {
    const msg = message.data as RoomStatsMessage
    if (msg.room_id === statsRoomId.value) {
      adminStats.reports.value = msg.reports
    }
  }
}

const activateStatsTab = async () => {
  wsService.onGlobal("room_stats", handleRoomStatsMessage)
  await Promise.all([adminStats.loadRooms(), adminStats.loadStatsStatus()])
}

watch(
  activeTab,
  (tab) => {
    if (route.query.tab !== tab) {
      void router.replace({ query: { ...route.query, tab } })
    }
    if (tab === "stats") void activateStatsTab()
    void nextTick(() => tabRefs.get(tab)?.scrollIntoView({ block: "nearest", inline: "nearest" }))
  },
  { immediate: true },
)

const onStatsRoomChange = async () => {
  if (statsRoomId.value) {
    await adminStats.selectRoom(statsRoomId.value)
  }
}

const onStatsToggle = async (roomId: string) => {
  await adminStats.toggleStats(roomId)
}

onUnmounted(() => {
  wsService.offGlobal("room_stats", handleRoomStatsMessage)
})

const getRoleColor = (role: string): string => {
  switch (role) {
    case "super_admin":
      return "text-theme-text-link"
    case "user":
      return "text-theme-info"
    case "guest":
    default:
      return "text-theme-text-muted"
  }
}

const formatRole = (role: string): string => {
  switch (role) {
    case "super_admin":
      return "Owner"
    case "user":
      return "User"
    case "guest":
      return "Guest"
    default:
      return role
  }
}

const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return "0 B"
  const units = ["B", "KB", "MB"]
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

const formatDate = (dateStr: string): string => {
  if (!dateStr) return ""
  const date = new Date(dateStr)
  return date.toLocaleString()
}

const loadUsers = async () => {
  loading.value = true
  try {
    const response = await apiService.getUsers()
    users.value = response
  } catch (error) {
    console.error("Failed to load users:", error)
  } finally {
    loading.value = false
  }
}

const loadLogs = async () => {
  loadingLogs.value = true
  try {
    const response = await apiService.getLogs()
    logs.value = response
  } catch (error) {
    console.error("Failed to load logs:", error)
  } finally {
    loadingLogs.value = false
  }
}

const confirmDeleteUser = (user: User) => {
  userToDelete.value = user

  if (user.role === "guest") {
    deleteUser()
  } else {
    showDeleteModal.value = true
  }
}

const deleteUser = async () => {
  if (!userToDelete.value) return

  deletingUserId.value = userToDelete.value.id
  showDeleteModal.value = false

  try {
    await apiService.deleteUser(userToDelete.value.id)
    await loadUsers()
  } catch (error) {
    console.error("Failed to delete user:", error)
  } finally {
    deletingUserId.value = null
    userToDelete.value = null
  }
}

const deleteAllGuests = async () => {
  deletingGuests.value = true
  try {
    await apiService.deleteAllGuests()
    await loadUsers()
  } catch (error) {
    console.error("Failed to delete guests:", error)
  } finally {
    deletingGuests.value = false
  }
}

const viewLog = async (logId: number) => {
  try {
    const response = await apiService.getLog(logId)
    selectedLog.value = response.log
    logContent.value = response.content
    showLogModal.value = true
  } catch (error) {
    console.error("Failed to load log:", error)
  }
}

const downloadLog = async (log: DebugLog) => {
  try {
    const response = await apiService.getLog(log.id)
    const blob = new Blob([response.content], { type: "text/plain" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = response.log.log_filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  } catch (error) {
    console.error("Failed to download log:", error)
  }
}

const confirmDeleteLog = (logId: number) => {
  logToDelete.value = logId
  showDeleteLogModal.value = true
}

const loadAudio = async () => {
  loadingAudio.value = true
  try {
    audioFiles.value = await apiService.getAudioFiles()
  } catch (error) {
    console.error("Failed to load audio files:", error)
  } finally {
    loadingAudio.value = false
  }
}

const startRename = (file: AudioFile) => {
  renamingAudioId.value = file.id
  renameValue.value = file.display_name
}

const doRenameAudio = async (id: string) => {
  const name = renameValue.value.trim()
  if (!name || renamingAudioId.value !== id) {
    renamingAudioId.value = null
    return
  }

  renamingAudioId.value = null
  try {
    await apiService.renameAudio(id, name)
    await loadAudio()
  } catch (error) {
    console.error("Failed to rename audio:", error)
  }
}

const confirmDeleteAudio = (id: string) => {
  audioToDelete.value = id
  showDeleteAudioModal.value = true
}

const deleteAudioFile = async () => {
  if (!audioToDelete.value) return

  deletingAudioId.value = audioToDelete.value
  showDeleteAudioModal.value = false

  try {
    await apiService.deleteAudio(audioToDelete.value)
    await loadAudio()
  } catch (error) {
    console.error("Failed to delete audio:", error)
  } finally {
    deletingAudioId.value = null
    audioToDelete.value = null
  }
}

const deleteLog = async () => {
  if (!logToDelete.value) return

  deletingLogId.value = logToDelete.value
  showDeleteLogModal.value = false

  try {
    await apiService.deleteLog(logToDelete.value)
    await loadLogs()
  } catch (error) {
    console.error("Failed to delete log:", error)
  } finally {
    deletingLogId.value = null
    logToDelete.value = null
  }
}

// Back to where the user came from in the app; after a reload or a directly
// opened /admin there is no in-app history entry, so go to the root.
function goBack() {
  if (window.history.state?.back) router.back()
  else void router.push("/")
}

onMounted(() => {
  void permissionsStore.refresh()
  if (canManageAudio.value) {
    void loadAudio()
  }
  if (isSuperAdmin.value) {
    void loadUsers()
    void loadLogs()
    void adminStats.loadRooms()
    void adminStats.loadStatsStatus()
  }
})
</script>

<style scoped>
/* A thin scrollbar keeps the narrow horizontal strip from growing a tall gutter. */
.admin-nav {
  scrollbar-width: thin;
}
</style>
