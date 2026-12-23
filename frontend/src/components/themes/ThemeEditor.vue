<template>
  <div data-testid="theme-editor" @keydown.esc="onEscape">
    <!-- In the floating panel the actions stay in view while scrolling. -->
    <div
      class="mb-4 flex flex-wrap items-center gap-2"
      :class="
        floating
          ? 'sticky top-0 z-10 -mx-4 border-b border-theme-border-subtle bg-theme-bg-secondary px-4 py-2'
          : ''
      ">
      <SettingsButton variant="ghost" data-testid="theme-editor-back" @click="back">
        <PhArrowLeft class="h-4 w-4" /> Themes
      </SettingsButton>
      <span class="flex-1" />
      <!-- The narrow panel has no room for the words next to both buttons. -->
      <span
        v-if="dirty && floating"
        class="h-2 w-2 flex-shrink-0 rounded-full bg-theme-warning"
        role="status"
        aria-label="Unsaved changes"
        title="Unsaved changes"
        data-testid="theme-editor-unsaved" />
      <span v-else-if="dirty" class="text-xs text-theme-text-muted">Unsaved changes</span>
      <!-- In use: saving applies it, so one button. Otherwise "Save draft"
           keeps the changes and "Save and use" switches to the theme. -->
      <SettingsButton
        v-if="!isActive"
        :disabled="!!parseError || !dirty"
        title="Keep the changes without switching to this theme"
        data-testid="theme-editor-save"
        @click="save">
        Save draft
      </SettingsButton>
      <SettingsButton
        variant="primary"
        :disabled="!!parseError || (isActive && !dirty)"
        data-testid="theme-editor-apply"
        @click="saveAndApply">
        {{ isActive ? "Save" : "Save and use" }}
      </SettingsButton>
    </div>

    <SettingsCallout
      v-if="parseError"
      tone="danger"
      title="This theme can't be saved yet"
      class="mb-4">
      {{ parseError }}
    </SettingsCallout>

    <SettingsSection id="theme-editor-basics" title="Theme">
      <SettingRow label="Name" :for-id="`${uid}-name`">
        <input
          :id="`${uid}-name`"
          v-model="draft.name"
          type="text"
          :maxlength="MAX_NAME_CHARS"
          class="orb-input h-9 w-56 rounded-lg border border-theme-border bg-theme-bg-input px-3 text-sm text-theme-text-primary focus:border-theme-accent focus:outline-none"
          data-testid="theme-editor-name" />
      </SettingRow>
      <SettingRow label="Description" :for-id="`${uid}-desc`" stacked>
        <input
          :id="`${uid}-desc`"
          v-model="description"
          type="text"
          :maxlength="MAX_DESCRIPTION_CHARS"
          class="orb-input h-9 w-full rounded-lg border border-theme-border bg-theme-bg-input px-3 text-sm text-theme-text-primary focus:border-theme-accent focus:outline-none" />
      </SettingRow>
      <SettingRow
        v-slot="{ labelId }"
        label="Light or dark"
        description="Native controls and scrollbars follow it, and unset colors use readable defaults for it.">
        <SettingSelect
          class="w-36"
          :model-value="draft.base"
          :options="baseOptions"
          :labelledby="labelId"
          @update:model-value="(v) => (draft.base = v as 'dark' | 'light')" />
      </SettingRow>
    </SettingsSection>

    <SettingsSection
      id="theme-editor-colors"
      title="Colors"
      description="Empty fields follow the other colors; the placeholder shows what applies.">
      <details
        v-for="group in TOKEN_GROUPS"
        :key="group.id"
        class="group border-t border-theme-border-subtle first:border-t-0"
        :open="group.id === 'surfaces' || group.id === 'text' || group.id === 'accent'">
        <summary
          class="flex cursor-pointer select-none items-center gap-2 py-2 text-sm font-medium text-theme-text-secondary hover:text-theme-text-primary">
          <PhCaretRight class="h-3.5 w-3.5 transition-transform group-open:rotate-90" />
          {{ group.label }}
        </summary>
        <SettingRow
          v-for="token in tokensOf(group.id)"
          :key="token.name"
          v-slot="{ labelId }"
          :label="token.label"
          :description="token.description">
          <div class="flex items-center gap-1">
            <ThemeLocateButton
              :label="token.label"
              :active="isLocating({ kind: 'token', name: token.name })"
              :describedby="cardId"
              :data-testid="`theme-locate-${token.name}`"
              @show="(el) => showLocate({ kind: 'token', name: token.name }, el)"
              @hide="hideLocate" />
            <ColorInput
              :model-value="draft.tokens[token.name]"
              :placeholder="resolved[token.name]"
              :labelledby="labelId"
              :data-testid="`theme-token-${token.name}`"
              @update:model-value="(v) => setToken(token.name, v)" />
          </div>
        </SettingRow>
      </details>
    </SettingsSection>

    <SettingsSection
      id="theme-editor-gradients"
      title="Gradients"
      description="Painted over the surface color.">
      <SettingRow v-for="slot in gradientSlots" :key="slot.id" :label="slot.label" stacked>
        <template #description>
          <span class="inline-flex items-center gap-1">
            {{ slot.description }}
            <ThemeLocateButton
              class="-my-1.5"
              :label="`the ${slot.label.toLowerCase()} gradient`"
              :active="isLocating({ kind: 'gradient', slot: slot.id })"
              :describedby="cardId"
              @show="(el) => showLocate({ kind: 'gradient', slot: slot.id }, el)"
              @hide="hideLocate" />
          </span>
        </template>
        <GradientInput
          :model-value="draft.gradients?.[slot.id]"
          :label="slot.label"
          @update:model-value="(v) => setGradient(slot.id, v)" />
      </SettingRow>
    </SettingsSection>

    <SettingsSection id="theme-editor-shape" title="Shape and type">
      <SettingRow v-slot="{ labelId }" label="Corners">
        <SettingSelect
          class="w-40"
          :model-value="draft.radius ?? 'default'"
          :options="radiusOptions"
          :labelledby="labelId"
          @update:model-value="(v) => (draft.radius = v as RadiusPreset)" />
      </SettingRow>
      <SettingRow
        v-for="slot in fontSlots"
        :key="slot.id"
        v-slot="{ labelId }"
        :label="slot.label"
        :description="slot.description">
        <SettingSelect
          class="w-44"
          :model-value="draft.fonts?.[slot.id] ?? ''"
          :options="slot.options"
          :labelledby="labelId"
          @update:model-value="(v) => setFont(slot.id, v)" />
      </SettingRow>
    </SettingsSection>

    <ThemeBackgroundSection
      v-if="configStore.themeAssets && canSubmit"
      :model-value="draft.background"
      @update:model-value="(v) => (draft.background = v)" />

    <SettingsSection
      id="theme-editor-css"
      title="Custom CSS"
      description="Style anything the options above can't. Select orb-* hooks and use var(--orb-…) tokens; Tailwind classes change between versions.">
      <SettingsCallout v-if="themeStore.customCssDisabled" tone="warning" class="mb-3">
        Custom CSS is off until the app restarts (safe mode).
      </SettingsCallout>
      <textarea
        v-model="css"
        spellcheck="false"
        rows="14"
        class="orb-input w-full rounded-lg border bg-theme-bg-input p-3 font-mono text-xs leading-relaxed text-theme-text-primary focus:outline-none"
        :class="
          cssIssues.length
            ? 'border-theme-danger-fill'
            : 'border-theme-border focus:border-theme-accent'
        "
        placeholder=".orb-message[data-mention] { border-left: 3px solid var(--orb-accent); }"
        aria-label="Custom CSS"
        data-testid="theme-editor-css"
        @keydown.esc.stop.prevent="($event.target as HTMLTextAreaElement).blur()" />
      <ul
        v-if="cssIssues.length"
        class="mt-2 space-y-1 text-xs text-theme-danger"
        data-testid="theme-editor-css-issues">
        <li v-for="(issue, i) in cssIssues" :key="i">{{ issue.message }}</li>
      </ul>
      <SettingsCallout
        v-if="cssColors"
        tone="info"
        :title="`This CSS sets ${cssColors.count} ${cssColors.count === 1 ? 'color' : 'colors'}`"
        class="mt-2"
        data-testid="theme-editor-css-colors">
        Move them to the color and gradient fields, so the fields, readability warnings and theme
        card match.
        <div class="mt-2">
          <SettingsButton data-testid="theme-editor-move-colors" @click="moveCssColors">
            Move to the fields
          </SettingsButton>
        </div>
      </SettingsCallout>
      <SettingsCallout
        v-if="externalUrls.length"
        tone="info"
        title="Images from other sites"
        class="mt-2"
        data-testid="theme-editor-external">
        The app only loads images from this server, so
        {{ externalUrls.length === 1 ? "this image shows" : "these images show" }} once copied here.
        Submitting copies them automatically.
        <div v-if="configStore.themeAssets && canSubmit" class="mt-2">
          <SettingsButton
            :disabled="copying"
            data-testid="theme-editor-copy-images"
            @click="copyImages">
            {{ copying ? "Copying…" : "Copy images now" }}
          </SettingsButton>
        </div>
        <p v-if="copyError" class="mt-1 text-xs text-theme-danger">{{ copyError }}</p>
      </SettingsCallout>
      <p class="mt-2 text-xs text-theme-text-muted">
        Images: url() to an uploaded theme image or an https address (copied to the server). No
        @import or @font-face. Ctrl+Shift+Alt+X turns custom CSS off if something goes wrong.
      </p>
      <ThemeAgentPrompt class="mt-3" />
      <details class="mt-3 rounded-lg border border-theme-border-subtle px-3 py-2">
        <summary class="cursor-pointer select-none text-sm text-theme-text-secondary">
          Hooks and tokens
        </summary>
        <p class="mt-2 text-xs text-theme-text-muted">
          Hover a hook to see what it selects{{ floating ? ", outlined in the app" : "" }}.
        </p>
        <!-- Two columns only with room for them: the floating panel is narrow. -->
        <dl
          class="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs"
          :class="floating ? '' : 'sm:grid-cols-[auto_1fr]'">
          <template v-for="hook in HOOKS" :key="hook.name">
            <dt class="font-mono text-theme-text-link">
              <ThemeLocateButton
                :label="`.${hook.name}`"
                :active="isLocating({ kind: 'hook', name: hook.name })"
                :describedby="cardId"
                :data-testid="`theme-locate-hook-${hook.name}`"
                @show="(el) => showLocate({ kind: 'hook', name: hook.name }, el)"
                @hide="hideLocate"
                >.{{ hook.name }}</ThemeLocateButton
              ><span v-if="hook.attributes" class="text-theme-text-faint">
                [{{ hook.attributes.join("] [") }}]</span
              >
            </dt>
            <dd class="text-theme-text-muted">{{ hook.description }}</dd>
          </template>
        </dl>
        <p class="mt-3 text-xs text-theme-text-muted">
          Tokens:
          <code v-for="t in TOKENS" :key="t.name" class="mr-1 text-theme-text-secondary"
            >--orb-{{ t.name }}</code
          >
        </p>
      </details>
    </SettingsSection>

    <SettingsSection
      v-if="contrastWarnings.length"
      id="theme-editor-contrast"
      title="Readability"
      description="Text that may be hard to read with these colors.">
      <ul class="space-y-1 text-sm" data-testid="theme-editor-contrast">
        <li
          v-for="w in contrastWarnings"
          :key="w.key"
          class="flex items-center gap-2 text-theme-text-secondary">
          <PhWarning class="h-4 w-4 shrink-0 text-theme-warning" />
          {{ w.text }}
        </li>
      </ul>
    </SettingsSection>

    <ThemeShareSection
      v-if="canSubmit"
      :draft-id="draftId"
      :before-submit="save"
      :can-submit="!parseError"
      :has-css="!!draft.css" />

    <SettingsSection id="theme-editor-danger" title="Delete" danger>
      <SettingRow label="Delete this theme" description="Removes it from this device.">
        <SettingsButton variant="danger-outline" data-testid="theme-editor-delete" @click="remove"
          >Delete</SettingsButton
        >
      </SettingRow>
    </SettingsSection>

    <ThemeSpecimenCard
      v-if="locate"
      :id="cardId"
      :anchor="locate.anchor"
      :specimen="specimenFor(locate.target)"
      :title="locateTitle"
      :note="locateNote"
      :frame-vars="draftVars"
      :scene-vars="sceneVars"
      :outline="hooksFor(locate.target)" />
    <ThemeLocateOverlay
      v-if="floating && liveHooks.length"
      :hooks="liveHooks"
      @count="(n) => (liveCount = n)" />

    <ThemeUnsavedDialog
      v-if="leaveResolve"
      :name="draft.name"
      :error="parseError || undefined"
      :save-label="isActive ? 'Save' : 'Save draft'"
      @save="onLeaveChoice('save')"
      @discard="onLeaveChoice('discard')"
      @cancel="onLeaveChoice('cancel')" />
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, shallowRef, useId, watch } from "vue"
import { PhArrowLeft, PhCaretRight, PhWarning } from "@phosphor-icons/vue"
import { useThemeStore } from "@/stores/theme"
import { TOKENS, TOKEN_GROUPS, type TokenGroup, type TokenName } from "@/services/theme/tokens"
import { HOOKS } from "@/services/theme/hooks"
import {
  FONT_IDS,
  GRADIENT_SLOTS,
  type FontId,
  type GradientSlot,
  type RadiusPreset,
  type ThemeDefinition,
} from "@/services/theme/types"
import { FONT_LABELS } from "@/services/theme/fonts"
import {
  ASSET_PATH_PREFIX,
  MAX_DESCRIPTION_CHARS,
  MAX_NAME_CHARS,
  checkCss,
  cssExternalUrls,
  parseTheme,
} from "@/services/theme/parse"
import { extractRootTokens } from "@/services/theme/rootTokens"
import { resolveTokens, themeVariables } from "@/services/theme/resolve"
import {
  GRADIENT_SLOT_LABELS,
  highlightFor,
  hooksFor,
  specimenFor,
  withTokenHighlight,
  type LocateTarget,
} from "@/services/theme/specimens"
import { CONTRAST_PAIRS, contrastRatio, toRgba } from "@/services/theme/contrast"
import SettingsSection from "@/components/settings/ui/SettingsSection.vue"
import SettingRow from "@/components/settings/ui/SettingRow.vue"
import SettingSelect from "@/components/settings/ui/SettingSelect.vue"
import SettingsButton from "@/components/settings/ui/SettingsButton.vue"
import SettingsCallout from "@/components/settings/ui/SettingsCallout.vue"
import ColorInput from "@/components/settings/ui/ColorInput.vue"
import GradientInput from "@/components/settings/ui/GradientInput.vue"
import ThemeAgentPrompt from "./ThemeAgentPrompt.vue"
import ThemeBackgroundSection from "./ThemeBackgroundSection.vue"
import ThemeShareSection from "./ThemeShareSection.vue"
import ThemeUnsavedDialog from "./ThemeUnsavedDialog.vue"
import ThemeLocateButton from "./ThemeLocateButton.vue"
import ThemeLocateOverlay from "./ThemeLocateOverlay.vue"
import ThemeSpecimenCard from "./ThemeSpecimenCard.vue"
import { setSettingsLeaveGuard } from "@/components/settings/shell/useSettingsNav"
import { apiService } from "@/services/api"
import { Permission } from "@/types/permissions"
import {
  useConfigStore,
  useModalStore,
  usePermissionsStore,
  useThemeEditorStore,
  useUserStore,
} from "@/stores"
import { themeErrorMessage } from "@/stores/themeGallery"

const props = defineProps<{
  draftId: string
  /** In the floating panel over the app (desktop), not in settings. */
  floating?: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const themeStore = useThemeStore()
const themeEditorStore = useThemeEditorStore()
const modalStore = useModalStore()
const configStore = useConfigStore()
const permissionsStore = usePermissionsStore()
const userStore = useUserStore()
/** Sharing and theme images need submit_themes (enforced by the server). */
const canSubmit = computed(
  () => !userStore.isGuest && permissionsStore.can(Permission.SubmitThemes),
)
const uid = useId()

function clone(t: ThemeDefinition): ThemeDefinition {
  return JSON.parse(JSON.stringify(t)) as ThemeDefinition
}

const stored = themeStore.draftById(props.draftId)
const draft = reactive<ThemeDefinition>(clone(stored?.theme ?? themeStore.activeTheme))
let savedJson = JSON.stringify(draft)

const isActive = computed(
  () => themeStore.active.kind === "draft" && themeStore.active.id === props.draftId,
)
const dirty = ref(false)
// Holds off update reloads while edits are unsaved (AppLayout, stores/ota.ts).
watch(dirty, (d) => themeEditorStore.setUnsaved(uid, d))

const description = computed({
  get: () => draft.description ?? "",
  set: (v: string) => (draft.description = v || undefined),
})
const css = computed({
  get: () => draft.css ?? "",
  set: (v: string) => (draft.css = v || undefined),
})

const baseOptions = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
]
const radiusOptions = [
  { value: "default", label: "Default" },
  { value: "square", label: "Square" },
  { value: "round", label: "Extra round" },
]
const fontOptions = [
  { value: "", label: "Default" },
  ...FONT_IDS.map((id) => ({ value: id, label: FONT_LABELS[id] })),
]
const fontSlots = [
  {
    id: "sans" as const,
    label: "Text font",
    description: "Everything except headings and code.",
    options: fontOptions,
  },
  {
    id: "heading" as const,
    label: "Heading font",
    description: "Page and section titles.",
    options: fontOptions,
  },
  {
    id: "mono" as const,
    label: "Code font",
    description: "Code blocks and inline code.",
    options: fontOptions,
  },
]
const gradientSlots: { id: GradientSlot; label: string; description: string }[] = [
  { id: "app", label: GRADIENT_SLOT_LABELS.app, description: "Behind the whole app." },
  { id: "sidebar", label: GRADIENT_SLOT_LABELS.sidebar, description: "Room list and member list." },
  {
    id: "header",
    label: GRADIENT_SLOT_LABELS.header,
    description: "Top bar of rooms and channels.",
  },
  {
    id: "accent",
    label: GRADIENT_SLOT_LABELS.accent,
    description: "Accent-colored buttons.",
  },
]

function tokensOf(group: TokenGroup) {
  return TOKENS.filter((t) => t.group === group)
}

function setToken(name: TokenName, value: string | undefined) {
  if (value === undefined) delete draft.tokens[name]
  else draft.tokens[name] = value
}

function setGradient(slot: GradientSlot, value: string | undefined) {
  const next = { ...(draft.gradients ?? {}) }
  if (value === undefined) delete next[slot]
  else next[slot] = value
  draft.gradients = Object.keys(next).length ? next : undefined
}

function setFont(slot: "sans" | "heading" | "mono", value: string) {
  const next = { ...(draft.fonts ?? {}) }
  if (value) next[slot] = value as FontId
  else delete next[slot]
  draft.fonts = Object.keys(next).length ? next : undefined
}

const resolved = computed(() => resolveTokens(draft))
const cssIssues = computed(() => (draft.css ? checkCss(draft.css) : []))
const externalUrls = computed(() => (draft.css ? cssExternalUrls(draft.css) : []))
/** Colors the CSS sets on :root, which the fields could hold instead. */
const cssColors = computed(() => {
  if (!draft.css || cssIssues.value.length) return null
  const found = extractRootTokens(draft.css)
  return found.count ? found : null
})

function moveCssColors() {
  const found = cssColors.value
  if (!found) return
  if (found.base) draft.base = found.base
  Object.assign(draft.tokens, found.tokens)
  for (const slot of GRADIENT_SLOTS) {
    const value = found.gradients[slot]
    if (value !== undefined) setGradient(slot, value ?? undefined)
  }
  draft.css = found.css || undefined
}

const copying = ref(false)
const copyError = ref("")

/** Copies the CSS's external images into theme images and points the CSS at them. */
async function copyImages() {
  copying.value = true
  copyError.value = ""
  const failed: string[] = []
  for (const url of externalUrls.value) {
    try {
      const asset = await apiService.importThemeImage(url)
      draft.css = (draft.css ?? "").split(url).join(`${ASSET_PATH_PREFIX}${asset.id}`)
    } catch (e) {
      failed.push(themeErrorMessage(e))
    }
  }
  if (failed.length) copyError.value = failed.join("; ")
  copying.value = false
}

const parseError = computed(() => {
  try {
    parseTheme(draft)
    return null
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
})

const contrastWarnings = computed(() => {
  const out: { key: string; text: string }[] = []
  const tokens = resolved.value
  for (const pair of CONTRAST_PAIRS) {
    const fg = toRgba(tokens[pair.fg])
    const bg = toRgba(tokens[pair.bg])
    if (!fg || !bg) continue
    const ratio = contrastRatio(fg, bg)
    if (ratio < pair.min) {
      const fgLabel = TOKENS.find((t) => t.name === pair.fg)?.label ?? pair.fg
      const bgLabel = TOKENS.find((t) => t.name === pair.bg)?.label ?? pair.bg
      out.push({
        key: `${pair.fg}/${pair.bg}`,
        text: `${fgLabel} on ${bgLabel}: ${ratio.toFixed(1)}:1 (aim for ${pair.min}:1)`,
      })
    }
  }
  return out
})

// "Where is this used?" (docs/specs/THEMES.md "Editor"). Hovering or
// focusing a locate button shows a mock of the part of the app that uses the
// setting (ThemeSpecimenCard). A token is swapped for a highlight color, in
// the card and, in the floating editor, on the real app for a few pulses; a
// hook or gradient is outlined instead (ThemeLocateOverlay on the app).
const cardId = `theme-specimen-${uid}`
/** A short pause, so sweeping the pointer down the list doesn't flash each row. */
const LOCATE_DELAY_MS = 150
/** Highlight on/off durations; ≤ 3 flashes a second, then it stays on. */
const PULSE_MS = [450, 300, 450, 300] as const

const locate = shallowRef<{ target: LocateTarget; anchor: HTMLElement } | null>(null)
let pendingKey: string | null = null
const pulseOn = ref(false)
const liveCount = ref<number | null>(null)
let locateTimer: ReturnType<typeof setTimeout> | undefined
let pulseTimer: ReturnType<typeof setTimeout> | undefined

function targetKey(t: LocateTarget): string {
  return t.kind === "gradient" ? `gradient:${t.slot}` : `${t.kind}:${t.name}`
}

function isLocating(t: LocateTarget): boolean {
  return !!locate.value && targetKey(locate.value.target) === targetKey(t)
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
}

function pulse(step = 0) {
  pulseOn.value = step % 2 === 0
  if (step < PULSE_MS.length) pulseTimer = setTimeout(() => pulse(step + 1), PULSE_MS[step])
}

function showLocate(target: LocateTarget, anchor: HTMLElement) {
  const key = targetKey(target)
  if (pendingKey === key) return
  hideLocate()
  pendingKey = key
  locateTimer = setTimeout(() => {
    if (!anchor.isConnected) return
    locate.value = { target, anchor }
    if (target.kind !== "token") return
    if (prefersReducedMotion()) pulseOn.value = true
    else pulse()
  }, LOCATE_DELAY_MS)
}

function hideLocate() {
  clearTimeout(locateTimer)
  clearTimeout(pulseTimer)
  pendingKey = null
  locate.value = null
  pulseOn.value = false
  liveCount.value = null
}

const highlightColor = computed(() => {
  const t = locate.value?.target
  return t?.kind === "token" ? highlightFor(toRgba(resolved.value[t.name])) : ""
})

/** The draft with the located token highlighted, while the pulse is on. */
const highlighted = computed<ThemeDefinition | null>(() => {
  const t = locate.value?.target
  if (t?.kind !== "token" || !pulseOn.value) return null
  return withTokenHighlight(clone(draft), t.name, highlightColor.value)
})

const draftVars = computed(() => (locate.value ? themeVariables(clone(draft)) : {}))
const sceneVars = computed(() =>
  highlighted.value ? themeVariables(highlighted.value) : draftVars.value,
)

/** Hooks outlined on the real app: only the floating editor has it in view. */
const liveHooks = computed(() => (locate.value ? hooksFor(locate.value.target) : []))

const locateTitle = computed(() => {
  const t = locate.value?.target
  if (!t) return ""
  if (t.kind === "token") return TOKENS.find((x) => x.name === t.name)?.label ?? t.name
  if (t.kind === "hook") return `.${t.name}`
  return `${GRADIENT_SLOT_LABELS[t.slot]} gradient`
})

const locateNote = computed(() => {
  const t = locate.value?.target
  if (!t || !props.floating) return ""
  if (t.kind === "token") return "Highlighted in the app"
  if (liveCount.value === null) return ""
  return liveCount.value === 0 ? "Not on screen now" : `${liveCount.value} on screen`
})

// Live preview of valid states; the stored theme comes back on close. In the
// floating editor a located token flashes on the app too, while the panel
// keeps the draft's own colors (pinnedVars) so it stays readable.
const appHighlight = computed(() => (props.floating ? highlighted.value : null))
watch(
  [draft, appHighlight],
  () => {
    dirty.value = JSON.stringify(draft) !== savedJson
    if (!parseError.value) themeStore.preview(appHighlight.value ?? clone(draft))
  },
  { deep: true, immediate: true },
)
watch(
  () => props.floating && locate.value?.target.kind === "token",
  (pin) => (themeEditorStore.pinnedVars = pin ? themeVariables(clone(draft)) : null),
)

function save(): boolean {
  if (parseError.value) return false
  themeStore.saveDraft(props.draftId, clone(draft))
  savedJson = JSON.stringify(draft)
  dirty.value = false
  return true
}

function saveAndApply() {
  if (!save()) return
  themeStore.preview(null)
  if (!isActive.value) themeStore.applyDraft(props.draftId)
}

// Leaving with unsaved changes asks first: the editor's back button and
// Escape, and closing settings or switching page (the settings leave guard);
// in the floating panel, its close button and opening another draft.
const leaveResolve = shallowRef<((mayLeave: boolean) => void) | null>(null)

function confirmLeave(): Promise<boolean> {
  if (!dirty.value) return Promise.resolve(true)
  leaveResolve.value?.(false)
  return new Promise((resolve) => {
    leaveResolve.value = resolve
  })
}

function onLeaveChoice(choice: "save" | "discard" | "cancel") {
  const resolve = leaveResolve.value
  leaveResolve.value = null
  if (choice === "save" && !save()) {
    resolve?.(false)
    return
  }
  resolve?.(choice !== "cancel")
}

const stopLeaveGuard = props.floating
  ? themeEditorStore.setGuard(confirmLeave)
  : setSettingsLeaveGuard(confirmLeave)

async function close() {
  if (await confirmLeave()) emit("close")
}

/** Back to the theme list: in settings, or reopened from the floating panel. */
async function back() {
  if (!(await confirmLeave())) return
  emit("close")
  if (props.floating) modalStore.openUserSettingsModal("appearance")
}

function onEscape(e: KeyboardEvent) {
  // Escape leaves the editor, not settings (docs/specs/SETTINGS.md), and
  // over the app it must not reach the app's own Escape handlers.
  e.preventDefault()
  if (props.floating) e.stopPropagation()
  close()
}

function remove() {
  if (!window.confirm(`Delete "${draft.name}"?`)) return
  themeStore.deleteDraft(props.draftId)
  dirty.value = false
  emit("close")
}

onUnmounted(() => {
  hideLocate()
  if (props.floating) themeEditorStore.pinnedVars = null
  stopLeaveGuard()
  themeEditorStore.setUnsaved(uid, false)
  leaveResolve.value?.(false)
  themeStore.preview(null)
})
</script>
