<template>
  <div>
    <ThemeEditor
      v-if="editingDraftId"
      :key="editingDraftId"
      :draft-id="editingDraftId"
      @close="editingDraftId = null" />
    <template v-else>
      <SettingsSection id="theme" title="Theme" description="Saved on this device.">
        <div
          class="grid grid-cols-2 gap-3 py-3 sm:grid-cols-3"
          role="radiogroup"
          aria-label="Color theme">
          <template
            v-for="card in themeStore.cards"
            :key="card.kind === 'single' ? card.builtin.id : `family:${card.family.id}`">
            <button
              v-if="card.kind === 'single'"
              type="button"
              role="radio"
              :aria-checked="themeStore.activeKey === `builtin:${card.builtin.id}`"
              :data-testid="`theme-option-${card.builtin.id}`"
              class="group flex flex-col overflow-hidden rounded-xl border-2 text-left transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent"
              :class="
                themeStore.activeKey === `builtin:${card.builtin.id}`
                  ? 'border-theme-accent'
                  : 'border-theme-border hover:border-theme-text-muted'
              "
              @click="themeStore.setBuiltin(card.builtin.id)">
              <ThemePreviewCard :theme="card.builtin.theme">
                <span
                  v-if="themeStore.activeKey === `builtin:${card.builtin.id}`"
                  class="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-theme-accent">
                  <PhCheck class="h-3 w-3 text-theme-text-on-accent" weight="bold" />
                </span>
              </ThemePreviewCard>
              <div class="flex-1 bg-theme-bg-secondary px-3 py-2">
                <div class="text-sm font-medium text-theme-text-primary">
                  {{ card.builtin.theme.name }}
                </div>
                <div class="truncate text-xs text-theme-text-muted">
                  {{ card.builtin.theme.description }}
                </div>
              </div>
            </button>
            <!-- A family: the card applies a variant, the swatches pick one. -->
            <div
              v-else
              class="flex flex-col overflow-hidden rounded-xl border-2 transition-colors duration-150"
              :class="
                familyActiveId(card)
                  ? 'border-theme-accent'
                  : 'border-theme-border hover:border-theme-text-muted'
              ">
              <button
                type="button"
                role="radio"
                :aria-checked="!!familyActiveId(card)"
                :data-testid="`theme-option-${card.family.id}`"
                class="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-theme-accent"
                @click="themeStore.setBuiltin(familyActiveId(card) ?? card.members[0].id)">
                <ThemePreviewCard :theme="shownMember(card).theme">
                  <span
                    v-if="familyActiveId(card)"
                    class="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-theme-accent">
                    <PhCheck class="h-3 w-3 text-theme-text-on-accent" weight="bold" />
                  </span>
                </ThemePreviewCard>
                <div class="bg-theme-bg-secondary px-3 pt-2">
                  <div class="text-sm font-medium text-theme-text-primary">
                    {{ card.family.name }}
                  </div>
                  <div class="truncate text-xs text-theme-text-muted">
                    {{ card.family.description }}
                  </div>
                </div>
              </button>
              <div class="flex-1 bg-theme-bg-secondary px-2 pb-2 pt-1">
                <ThemeVariantSwatches
                  :family="card.family"
                  :members="card.members"
                  :active-id="familyActiveId(card)"
                  @select="themeStore.setBuiltin" />
                <div
                  class="truncate px-1 text-[11px] text-theme-text-muted"
                  :data-testid="`theme-variant-label-${card.family.id}`">
                  {{ shownLabel(card) }}
                </div>
              </div>
            </div>
          </template>
        </div>
      </SettingsSection>

      <SettingsSection
        id="my-themes"
        title="My themes"
        description="Your own colors, gradients, fonts and CSS. Start from the current theme and change what you like.">
        <div
          v-if="themeStore.drafts.length"
          class="grid grid-cols-2 gap-3 pb-3 sm:grid-cols-3"
          data-testid="my-themes">
          <div
            v-for="d in themeStore.drafts"
            :key="d.id"
            class="overflow-hidden rounded-xl border-2"
            :class="
              themeStore.activeKey === `draft:${d.id}`
                ? 'border-theme-accent'
                : 'border-theme-border'
            "
            :data-testid="`my-theme-${d.id}`">
            <ThemePreviewCard :theme="d.theme">
              <span
                v-if="themeStore.activeKey === `draft:${d.id}`"
                class="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-theme-accent">
                <PhCheck class="h-3 w-3 text-theme-text-on-accent" weight="bold" />
              </span>
            </ThemePreviewCard>
            <div class="flex items-center gap-1 bg-theme-bg-secondary px-3 py-2">
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-medium text-theme-text-primary">
                  {{ d.theme.name }}
                </div>
                <div
                  v-if="shareStatus(d.serverId)"
                  class="truncate text-[11px] text-theme-text-muted"
                  :data-testid="`my-theme-status-${d.id}`">
                  {{ shareStatus(d.serverId) }}
                </div>
              </div>
              <button
                v-if="themeStore.activeKey !== `draft:${d.id}`"
                type="button"
                class="rounded-md px-2 py-1 text-xs text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary"
                :data-testid="`my-theme-use-${d.id}`"
                @click="themeStore.applyDraft(d.id)">
                Use
              </button>
              <button
                type="button"
                class="rounded-md p-1 text-theme-text-muted hover:bg-theme-bg-hover hover:text-theme-text-primary"
                :aria-label="`Edit ${d.theme.name}`"
                :title="`Edit ${d.theme.name}`"
                :data-testid="`my-theme-edit-${d.id}`"
                @click="edit(d.id)">
                <PhPencilSimple class="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
        <SettingRow
          label="Create a theme"
          description="Copies the theme you use now into the editor."
          setting="create-theme">
          <SettingsButton data-testid="theme-new" @click="newTheme">
            <PhPlus class="h-4 w-4" /> New theme
          </SettingsButton>
        </SettingRow>
      </SettingsSection>

      <SettingsSection
        id="gallery"
        title="Gallery"
        description="Themes shared on this server. Every one was checked by the server owner before it appeared here.">
        <div class="mb-3 flex flex-wrap items-center gap-2">
          <input
            v-model="galleryQuery"
            type="search"
            placeholder="Search themes"
            aria-label="Search themes"
            class="orb-input h-9 min-w-0 flex-1 rounded-lg border border-theme-border bg-theme-bg-input px-3 text-sm text-theme-text-primary focus:border-theme-accent focus:outline-none"
            data-testid="theme-gallery-search"
            @keydown.enter="loadGallery" />
          <SettingSelect
            class="w-36"
            :model-value="gallerySort"
            :options="sortOptions"
            label="Sort themes"
            @update:model-value="(v) => ((gallerySort = v as 'popular' | 'new'), loadGallery())" />
        </div>
        <p v-if="gallery.galleryError" class="text-sm text-theme-danger">
          {{ gallery.galleryError }}
        </p>
        <p
          v-else-if="!gallery.galleryLoading && !galleryCards.length"
          class="py-4 text-sm text-theme-text-muted"
          data-testid="theme-gallery-empty">
          No shared themes yet.
        </p>
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="theme-gallery">
          <div
            v-for="card in galleryCards"
            :key="card.server.id"
            class="overflow-hidden rounded-xl border-2"
            :class="isActiveGallery(card.server.id) ? 'border-theme-accent' : 'border-theme-border'"
            :data-testid="`gallery-theme-${card.server.id}`">
            <ThemePreviewCard :theme="card.theme" :css="card.server.has_css" />
            <div class="bg-theme-bg-secondary px-3 py-2">
              <div class="flex items-center gap-1">
                <div class="min-w-0 flex-1 truncate text-sm font-medium text-theme-text-primary">
                  {{ card.theme.name }}
                </div>
                <button
                  v-if="!isActiveGallery(card.server.id) || hasUpdate(card.server)"
                  type="button"
                  class="rounded-md px-2 py-1 text-xs text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary disabled:opacity-50"
                  :disabled="applying === card.server.id"
                  :data-testid="`gallery-theme-use-${card.server.id}`"
                  @click="useGallery(card.server.id)">
                  {{ hasUpdate(card.server) ? "Update" : "Use" }}
                </button>
                <PhCheck
                  v-else
                  class="h-4 w-4 text-theme-accent"
                  weight="bold"
                  aria-label="In use" />
                <button
                  type="button"
                  class="rounded-md p-1 text-theme-text-muted hover:bg-theme-bg-hover hover:text-theme-text-primary"
                  :aria-label="
                    copied === card.server.id ? 'Link copied' : `Copy link to ${card.theme.name}`
                  "
                  :title="
                    copied === card.server.id ? 'Link copied' : 'Copy link (paste it in chat)'
                  "
                  :data-testid="`gallery-theme-link-${card.server.id}`"
                  @click="copyLink(card.server.id)">
                  <PhCheck v-if="copied === card.server.id" class="h-4 w-4" />
                  <PhLink v-else class="h-4 w-4" />
                </button>
              </div>
              <div class="truncate text-[11px] text-theme-text-muted">
                by {{ usersStore.knownName(card.server.owner_id) ?? "someone" }} ·
                {{ card.server.installs }} {{ card.server.installs === 1 ? "install" : "installs" }}
              </div>
            </div>
          </div>
        </div>
        <p v-if="galleryApplyError" class="mt-2 text-sm text-theme-danger">
          {{ galleryApplyError }}
        </p>
      </SettingsSection>

      <SettingsSection id="motion" title="Motion">
        <SettingRow
          id="reduce-emoji-motion-label"
          label="Reduce emoji motion"
          description="Pause animated emojis in room names and user statuses until you hover over them, and show GIFs as stills until you press play."
          setting="reduce-emoji-motion">
          <ToggleSwitch
            :model-value="appSettingsStore.reduceEmojiMotion"
            labelledby="reduce-emoji-motion-label"
            data-testid="reduce-emoji-motion-toggle"
            @update:model-value="appSettingsStore.setReduceEmojiMotion" />
        </SettingRow>
      </SettingsSection>

      <!-- Winter 2026 seasonal overlay (components/ny2026/SnowOverlay.vue); never shown on mobile -->
      <SettingsSection v-if="!appStore.isMobile" id="seasonal" title="Seasonal">
        <SettingRow
          id="seasonal-snow-label"
          label="Falling snow"
          description="Winter seasonal effect: snowflakes drifting over the app."
          setting="snow">
          <ToggleSwitch
            :model-value="appSettingsStore.seasonalSnow"
            labelledby="seasonal-snow-label"
            data-testid="seasonal-snow-toggle"
            @update:model-value="appSettingsStore.setSeasonalSnow" />
        </SettingRow>
      </SettingsSection>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { PhCheck, PhLink, PhPencilSimple, PhPlus } from "@phosphor-icons/vue"
import { themeLink } from "@/services/theme/links"
import { useThemeStore } from "@/stores/theme"
import { useThemeGalleryStore, themeErrorMessage } from "@/stores/themeGallery"
import { useAppSettingsStore } from "@/stores/appSettings"
import { useAppStore } from "@/stores/app"
import { useModalStore, useThemeEditorStore, useUsersStore } from "@/stores"
import type { ServerTheme } from "@/services/api"
import { parseTheme } from "@/services/theme/parse"
import {
  autoId,
  familyOf,
  resolveBuiltin,
  type BuiltinCard,
  type BuiltinTheme,
} from "@/services/theme/builtins"
import type { ThemeDefinition } from "@/services/theme/types"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import SettingSelect from "./ui/SettingSelect.vue"
import SettingsButton from "./ui/SettingsButton.vue"
import ToggleSwitch from "./ui/ToggleSwitch.vue"
import ThemePreviewCard from "@/components/themes/ThemePreviewCard.vue"
import ThemeEditor from "@/components/themes/ThemeEditor.vue"
import ThemeVariantSwatches from "@/components/themes/ThemeVariantSwatches.vue"

const themeStore = useThemeStore()
const gallery = useThemeGalleryStore()
const usersStore = useUsersStore()
const appSettingsStore = useAppSettingsStore()
const appStore = useAppStore()

const modalStore = useModalStore()
const themeEditorStore = useThemeEditorStore()

/** Mobile: the draft open in the editor (replaces the page while open). */
const editingDraftId = ref<string | null>(null)

/**
 * Desktop edits in the floating panel over the app, so the preview shows on
 * the real app: settings closes first (stores/themeEditor.ts).
 */
function openEditor(target: string | (() => string)) {
  if (appStore.isMobile) {
    editingDraftId.value = typeof target === "function" ? target() : target
    return
  }
  modalStore.closeModal()
  void themeEditorStore.open(target)
}

// Theme families (variants)

type FamilyCard = Extract<BuiltinCard, { kind: "family" }>

/** The active built-in id (a member or the Auto id) when it is in this family. */
function familyActiveId(card: FamilyCard): string | null {
  const a = themeStore.active
  return a.kind === "builtin" && familyOf(a.id)?.id === card.family.id ? a.id : null
}

/** The member the card shows: the active one (Auto resolved), else the first. */
function shownMember(card: FamilyCard): BuiltinTheme {
  const id = familyActiveId(card)
  return (id && resolveBuiltin(id, themeStore.prefersDark)) || card.members[0]
}

function shownLabel(card: FamilyCard): string {
  const member = shownMember(card)
  const label = member.variant ?? member.theme.name
  return card.family.auto && familyActiveId(card) === autoId(card.family)
    ? `Auto · ${label}`
    : label
}

function edit(id: string) {
  openEditor(id)
}

function newTheme() {
  openEditor(() => themeStore.createDraft())
}

function shareStatus(serverId: string | undefined): string {
  const t = serverId ? gallery.mineById.get(serverId) : undefined
  if (!t) return ""
  if (t.review === "pending") return "In review"
  if (t.review === "denied") return t.definition ? "Published · update denied" : "Denied"
  return t.definition ? `Published · ${t.installs} installs` : ""
}

// Gallery

const galleryQuery = ref("")
const gallerySort = ref<"popular" | "new">("popular")
const sortOptions = [
  { value: "popular", label: "Popular" },
  { value: "new", label: "Newest" },
]
const applying = ref<string | null>(null)
const galleryApplyError = ref("")

/** Server themes with a definition this client can read. */
const galleryCards = computed(() => {
  const out: { server: ServerTheme; theme: ThemeDefinition }[] = []
  for (const server of gallery.gallery) {
    try {
      if (server.definition) out.push({ server, theme: parseTheme(server.definition) })
    } catch {
      // A theme from a newer app version: skip it.
    }
  }
  return out
})

function isActiveGallery(id: string) {
  return themeStore.activeKey === `gallery:${id}`
}

function hasUpdate(t: ServerTheme) {
  const a = themeStore.active
  return a.kind === "gallery" && a.id === t.id && a.version < t.version
}

function loadGallery() {
  void gallery.loadGallery({ q: galleryQuery.value, sort: gallerySort.value })
}

const copied = ref<string | null>(null)
async function copyLink(id: string) {
  try {
    await navigator.clipboard.writeText(themeLink(id))
    copied.value = id
    setTimeout(() => {
      if (copied.value === id) copied.value = null
    }, 1500)
  } catch {
    galleryApplyError.value = "Could not copy the link"
  }
}

async function useGallery(id: string) {
  applying.value = id
  galleryApplyError.value = ""
  try {
    await gallery.apply(id)
  } catch (e) {
    galleryApplyError.value = themeErrorMessage(e)
  } finally {
    applying.value = null
  }
}

onMounted(() => {
  loadGallery()
  void gallery.loadMine()
})
</script>
