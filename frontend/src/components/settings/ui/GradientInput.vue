<template>
  <div class="space-y-2">
    <div class="flex flex-wrap items-center gap-2">
      <div
        class="h-8 w-28 shrink-0 rounded-md border border-theme-border"
        :style="{ background: preview }" />
      <SettingSelect
        class="w-32"
        :model-value="mode"
        :options="modeOptions"
        :label="`${label ?? 'Gradient'} type`"
        @update:model-value="setMode" />
      <button
        v-if="modelValue"
        type="button"
        class="rounded-md p-1.5 text-theme-text-muted transition-colors hover:bg-theme-bg-hover hover:text-theme-text-primary"
        :aria-label="`Remove ${label ?? 'gradient'}`"
        :title="`Remove ${label ?? 'gradient'}`"
        @click="emit('update:modelValue', undefined)">
        <PhX class="h-4 w-4" />
      </button>
    </div>

    <template v-if="mode === 'linear' || mode === 'radial'">
      <SettingSlider
        v-if="mode === 'linear'"
        :model-value="state.angle"
        :min="0"
        :max="360"
        :step="5"
        :format="(v) => `${v}°`"
        :label="`${label ?? 'Gradient'} angle`"
        @update:model-value="(v) => update({ angle: v })" />
      <div v-for="(stop, i) in state.stops" :key="i" class="flex items-center gap-2">
        <ColorInput
          :model-value="stop.color"
          :label="`Stop ${i + 1} color`"
          placeholder="#000000"
          @update:model-value="(c) => setStop(i, { color: c ?? '#000000' })" />
        <input
          type="number"
          min="0"
          max="100"
          class="orb-input h-8 w-16 rounded-md border border-theme-border bg-theme-bg-input px-2 text-xs text-theme-text-primary"
          :value="stop.at"
          :aria-label="`Stop ${i + 1} position (%)`"
          @input="setStop(i, { at: clampPct(($event.target as HTMLInputElement).value) })" />
        <span class="text-xs text-theme-text-muted">%</span>
        <button
          v-if="state.stops.length > 2"
          type="button"
          class="rounded-md p-1.5 text-theme-text-muted hover:bg-theme-bg-hover hover:text-theme-text-primary"
          :aria-label="`Remove stop ${i + 1}`"
          @click="removeStop(i)">
          <PhMinus class="h-3.5 w-3.5" />
        </button>
      </div>
      <button
        v-if="state.stops.length < 5"
        type="button"
        class="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary"
        @click="addStop">
        <PhPlus class="h-3.5 w-3.5" /> Add color stop
      </button>
    </template>

    <div v-if="mode === 'custom'">
      <input
        type="text"
        spellcheck="false"
        class="orb-input h-8 w-full rounded-md border bg-theme-bg-input px-2 font-mono text-xs text-theme-text-primary focus:outline-none"
        :class="
          customInvalid
            ? 'border-theme-danger-fill'
            : 'border-theme-border focus:border-theme-accent'
        "
        :value="customText"
        placeholder="linear-gradient(135deg, #1e3a8a 0%, #9d174d 100%)"
        :aria-label="`${label ?? 'Gradient'} CSS`"
        :aria-invalid="customInvalid || undefined"
        @input="onCustom(($event.target as HTMLInputElement).value)" />
      <p v-if="customInvalid" class="mt-1 text-xs text-theme-danger">
        Only linear-, radial- and conic-gradient() with colors, angles and positions.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue"
import { PhMinus, PhPlus, PhX } from "@phosphor-icons/vue"
import { isGradient } from "@/services/theme/parse"
import ColorInput from "./ColorInput.vue"
import SettingSelect from "./SettingSelect.vue"
import SettingSlider from "./SettingSlider.vue"

/**
 * A theme gradient. Simple linear/radial gradients are edited with controls;
 * anything else (several layers, conic…) as CSS text. The theme stores the
 * CSS string either way.
 */
const props = defineProps<{ modelValue: string | undefined; label?: string }>()
const emit = defineEmits<{ "update:modelValue": [value: string | undefined] }>()

type Mode = "none" | "linear" | "radial" | "custom"
interface Stop {
  color: string
  at: number
}

const modeOptions = [
  { value: "none", label: "None" },
  { value: "linear", label: "Linear" },
  { value: "radial", label: "Radial" },
  { value: "custom", label: "CSS" },
]

const state = reactive<{ angle: number; stops: Stop[] }>({
  angle: 135,
  stops: [
    { color: "#1e3a8a", at: 0 },
    { color: "#9d174d", at: 100 },
  ],
})
const mode = ref<Mode>("none")
const customText = ref("")

const SIMPLE_RE = /^(linear|radial)-gradient\((?:(\d{1,3})deg|circle),\s*(.+)\)$/i
const STOP_RE = /^(#[0-9a-f]{3,8})\s+(\d{1,3})%$/i

/** Reads a value written by this control back into the controls. */
function load(value: string | undefined) {
  if (!value) {
    mode.value = "none"
    return
  }
  const m = SIMPLE_RE.exec(value.trim())
  const stops = m?.[3].split(/\s*,\s*/).map((s) => STOP_RE.exec(s))
  if (m && stops && stops.every(Boolean) && stops.length >= 2 && stops.length <= 5) {
    mode.value = m[1].toLowerCase() as "linear" | "radial"
    if (m[2]) state.angle = Number(m[2])
    state.stops = stops.map((s) => ({ color: s![1], at: Number(s![2]) }))
  } else {
    mode.value = "custom"
    customText.value = value
  }
}
load(props.modelValue)

let lastEmitted: string | undefined = props.modelValue
watch(
  () => props.modelValue,
  (v) => {
    if (v !== lastEmitted) load(v)
  },
)

function build(): string {
  const stops = state.stops.map((s) => `${s.color} ${s.at}%`).join(", ")
  return mode.value === "radial"
    ? `radial-gradient(circle, ${stops})`
    : `linear-gradient(${state.angle}deg, ${stops})`
}

function commit(value: string | undefined) {
  lastEmitted = value
  emit("update:modelValue", value)
}

function setMode(next: string) {
  mode.value = next as Mode
  if (next === "none") commit(undefined)
  else if (next === "custom") {
    customText.value = props.modelValue ?? build()
    if (isGradient(customText.value)) commit(customText.value)
  } else commit(build())
}

function update(patch: Partial<{ angle: number }>) {
  Object.assign(state, patch)
  commit(build())
}

function setStop(i: number, patch: Partial<Stop>) {
  state.stops[i] = { ...state.stops[i], ...patch }
  // Only hex colors round-trip through the controls.
  if (!/^#[0-9a-f]{3,8}$/i.test(state.stops[i].color)) return
  commit(build())
}

function addStop() {
  const last = state.stops[state.stops.length - 1]
  state.stops.push({ color: last.color, at: 100 })
  commit(build())
}

function removeStop(i: number) {
  state.stops.splice(i, 1)
  commit(build())
}

function clampPct(v: string): number {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 100) : 0
}

const customInvalid = computed(
  () => mode.value === "custom" && customText.value !== "" && !isGradient(customText.value),
)

function onCustom(v: string) {
  customText.value = v
  if (v.trim() === "") commit(undefined)
  else if (isGradient(v)) commit(v.trim())
}

const preview = computed(
  () =>
    props.modelValue ??
    "repeating-linear-gradient(45deg, transparent 0 6px, rgba(127,127,127,0.25) 6px 12px)",
)
</script>
