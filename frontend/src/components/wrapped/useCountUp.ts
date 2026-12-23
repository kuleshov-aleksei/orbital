import { onUnmounted, ref, watch, type Ref } from "vue"

const DURATION_MS = 1100

/** Counts from 0 to `target` the first time `active` turns true. */
export function useCountUp(target: () => number, active: () => boolean): Ref<number> {
  const value = ref(0)
  let frame = 0
  let done = false

  const run = () => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      done = true
      value.value = target()
      return
    }
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min((now - start) / DURATION_MS, 1)
      value.value = target() * (1 - (1 - t) ** 4)
      if (t < 1) frame = requestAnimationFrame(step)
      else done = true
    }
    frame = requestAnimationFrame(step)
  }

  watch(
    active,
    (on) => {
      if (!on || done) return
      cancelAnimationFrame(frame)
      run()
    },
    { immediate: true },
  )
  watch(target, (next) => {
    if (done) value.value = next
  })
  onUnmounted(() => cancelAnimationFrame(frame))
  return value
}
