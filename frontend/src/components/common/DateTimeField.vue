<template>
  <!-- Date + time entry in a fixed dd.MM.yyyy / 24 h HH:mm format. Native
       date inputs follow the browser locale and can't be made to do that. -->
  <div ref="root" class="relative" @keydown.escape="onEscape">
    <div class="flex gap-2">
      <div class="relative flex-1 min-w-0">
        <input
          :id="id"
          ref="dateInput"
          v-model="dateText"
          class="orb-input"
          type="text"
          inputmode="numeric"
          autocomplete="off"
          placeholder="dd.MM.yyyy"
          maxlength="10"
          :aria-label="id ? undefined : 'Date (dd.MM.yyyy)'"
          :aria-invalid="dateText !== '' && !parseDate(dateText)"
          :class="[inputClass, 'w-full pr-9']"
          data-testid="datetime-date"
          @input="commit" />
        <button
          type="button"
          class="absolute right-1 top-1/2 -translate-y-1/2 p-1.5 rounded text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-bg-hover transition-colors"
          :aria-label="open ? 'Close calendar' : 'Open calendar'"
          :aria-expanded="open"
          data-testid="datetime-calendar-toggle"
          @click="toggleCalendar">
          <PhCalendarBlank class="w-4 h-4" />
        </button>
      </div>
      <input
        v-model="timeText"
        class="orb-input"
        type="text"
        inputmode="numeric"
        autocomplete="off"
        placeholder="HH:mm"
        maxlength="5"
        aria-label="Time (HH:mm)"
        :aria-invalid="timeText !== '' && !parseTime(timeText)"
        :class="[inputClass, 'w-24 flex-none text-center']"
        data-testid="datetime-time"
        @input="commit" />
    </div>

    <div
      v-if="open"
      class="orb-popover absolute left-0 top-full mt-1 z-10 w-72 p-3 rounded-lg border border-theme-border bg-theme-bg-secondary shadow-xl"
      role="dialog"
      aria-label="Choose a date"
      data-testid="datetime-calendar">
      <div class="flex items-center justify-between mb-2">
        <button
          type="button"
          :class="navBtn"
          aria-label="Previous month"
          :disabled="!canPrev"
          @click="shiftMonth(-1)">
          <PhCaretLeft class="w-4 h-4" />
        </button>
        <span class="text-sm font-semibold text-theme-text-primary tabular-nums">
          {{ monthTitle }}
        </span>
        <button
          type="button"
          :class="navBtn"
          aria-label="Next month"
          :disabled="!canNext"
          @click="shiftMonth(1)">
          <PhCaretRight class="w-4 h-4" />
        </button>
      </div>
      <div class="grid grid-cols-7 gap-0.5 text-center">
        <span v-for="d in WEEKDAYS" :key="d" class="text-[11px] text-theme-text-muted py-1">
          {{ d }}
        </span>
        <button
          v-for="day in days"
          :key="day.ts"
          type="button"
          class="h-8 rounded text-sm tabular-nums transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
          :class="[
            day.selected
              ? 'bg-theme-accent text-theme-text-on-accent'
              : day.inMonth
                ? 'text-theme-text-primary hover:bg-theme-bg-hover'
                : 'text-theme-text-muted hover:bg-theme-bg-hover',
            day.today && !day.selected ? 'ring-1 ring-theme-accent' : '',
          ]"
          :disabled="day.disabled"
          :aria-label="formatDate(day.ts)"
          :aria-pressed="day.selected"
          @click="pickDay(day.ts)">
          {{ day.date }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, useTemplateRef, watch } from "vue"
import { PhCalendarBlank, PhCaretLeft, PhCaretRight } from "@phosphor-icons/vue"
import {
  formatDate,
  formatTime,
  monthGrid,
  parseDate,
  parseDateTime,
  parseTime,
  startOfDay,
} from "./dateTimeField"

const props = defineProps<{
  /** Unix ms in the viewer's zone; null while the fields can't be read. */
  modelValue: number | null
  /** Earliest / latest allowed moment (days outside are disabled). */
  min?: number
  max?: number
  /** id for the date input, so a <label for> can point at it. */
  id?: string
}>()
const emit = defineEmits<{ "update:modelValue": [value: number | null] }>()

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]
// No width here: each input sets its own (w-full would beat the time's w-24).
const inputClass =
  "px-3 py-2 tabular-nums rounded-lg bg-theme-bg-tertiary border border-theme-border text-theme-text-primary focus:outline-none focus:border-theme-accent aria-[invalid=true]:border-theme-danger"
const navBtn =
  "p-1.5 rounded text-theme-text-secondary hover:bg-theme-bg-hover disabled:opacity-30 disabled:cursor-not-allowed"

const dateText = ref(props.modelValue !== null ? formatDate(props.modelValue) : "")
const timeText = ref(props.modelValue !== null ? formatTime(props.modelValue) : "")

function commit() {
  emit("update:modelValue", parseDateTime(dateText.value, timeText.value))
}

// Outside changes (quick chips) rewrite the fields; our own echo doesn't, so
// typing is never reformatted under the caret.
watch(
  () => props.modelValue,
  (v) => {
    if (v === null || v === parseDateTime(dateText.value, timeText.value)) return
    dateText.value = formatDate(v)
    timeText.value = formatTime(v)
    viewMonth.value = monthOf(v)
  },
)

// Calendar
const open = ref(false)
const monthOf = (ts: number) => {
  const d = new Date(ts)
  return { year: d.getFullYear(), month: d.getMonth() }
}
const viewMonth = ref(monthOf(props.modelValue ?? Date.now()))

const monthTitle = computed(() => {
  const { year, month } = viewMonth.value
  return `${String(month + 1).padStart(2, "0")}.${year}`
})

const minDay = computed(() => (props.min !== undefined ? startOfDay(props.min) : -Infinity))
const maxDay = computed(() => (props.max !== undefined ? startOfDay(props.max) : Infinity))
const selectedDay = computed(() => {
  const d = parseDate(dateText.value)
  return d ? new Date(d[0], d[1], d[2]).getTime() : null
})

const days = computed(() => {
  const today = startOfDay(Date.now())
  return monthGrid(viewMonth.value.year, viewMonth.value.month).map((d) => {
    const ts = d.getTime()
    return {
      ts,
      date: d.getDate(),
      inMonth: d.getMonth() === viewMonth.value.month,
      today: ts === today,
      selected: ts === selectedDay.value,
      disabled: ts < minDay.value || ts > maxDay.value,
    }
  })
})

const canPrev = computed(() => {
  const { year, month } = viewMonth.value
  return new Date(year, month, 0).getTime() >= minDay.value // last day of the previous month
})
const canNext = computed(() => {
  const { year, month } = viewMonth.value
  return new Date(year, month + 1, 1).getTime() <= maxDay.value
})

function shiftMonth(delta: number) {
  const d = new Date(viewMonth.value.year, viewMonth.value.month + delta, 1)
  viewMonth.value = { year: d.getFullYear(), month: d.getMonth() }
}

function toggleCalendar() {
  if (!open.value) {
    const d = parseDate(dateText.value)
    viewMonth.value = d ? { year: d[0], month: d[1] } : monthOf(props.modelValue ?? Date.now())
  }
  open.value = !open.value
}

const dateInput = useTemplateRef<HTMLInputElement>("dateInput")

/** Picks a day, keeping the typed time (or the earliest allowed one that day). */
function pickDay(ts: number) {
  dateText.value = formatDate(ts)
  if (!parseTime(timeText.value)) {
    timeText.value =
      props.min !== undefined && startOfDay(props.min) === ts ? formatTime(props.min) : "09:00"
  }
  open.value = false
  commit()
  dateInput.value?.focus()
}

// Escape closes the calendar first, and only then the surrounding modal.
function onEscape(e: KeyboardEvent) {
  if (!open.value) return
  e.stopPropagation()
  open.value = false
}

const root = useTemplateRef<HTMLDivElement>("root")
function onPointerDown(e: PointerEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
document.addEventListener("pointerdown", onPointerDown, true)
onUnmounted(() => document.removeEventListener("pointerdown", onPointerDown, true))

defineExpose({ focus: () => dateInput.value?.focus() })
</script>
