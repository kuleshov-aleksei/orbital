import { computed, onUnmounted, ref, watch, type ComputedRef } from "vue"
import type { TextCommand } from "@/types/textChat"

/** A /remindme that still waits to fire: not cancelled and due after now. */
export function isReminderPending(c: TextCommand | undefined, now: number): boolean {
  return c?.name === "remindme" && !c.cancelled && !!c.due_at_ts && c.due_at_ts > now
}

/**
 * isReminderPending, kept current: a 30 s ticker runs only while the reminder
 * is pending, so the Edit/Cancel controls disappear once it is due.
 */
export function useReminderPending(command: () => TextCommand | undefined): ComputedRef<boolean> {
  const now = ref(Date.now())
  const pending = computed(() => isReminderPending(command(), now.value))
  let timer: ReturnType<typeof setInterval> | null = null
  const stop = () => {
    if (timer) clearInterval(timer)
    timer = null
  }
  watch(
    pending,
    (p) => {
      if (p && !timer) timer = setInterval(() => (now.value = Date.now()), 30_000)
      else if (!p) stop()
    },
    { immediate: true },
  )
  onUnmounted(stop)
  return pending
}
