<template>
  <canvas
    v-show="!reducedMotion"
    ref="snowCanvas"
    aria-hidden="true"
    data-testid="snow-overlay"
    class="fixed inset-0 z-[100] w-full h-full pointer-events-none" />
</template>

<script setup lang="ts">
// Winter 2026 seasonal overlay: light snowfall drawn over the whole app.
// It never takes pointer events, and it is kept cheap because it runs during
// calls: ~30 fps, paused while the page is hidden, off for reduced motion.
// Toggled by appSettings.seasonalSnow (Settings → Appearance).
import { onMounted, onUnmounted, ref, useTemplateRef } from "vue"

interface Flake {
  x: number
  y: number
  r: number
  speed: number // px per second, downwards
  drift: number // px per second, sideways
  sway: number // sway amplitude, px
  phase: number
  alpha: number
}

const FRAME_INTERVAL_MS = 1000 / 30
// One flake per this many CSS px² of screen, clamped to [MIN, MAX].
const AREA_PER_FLAKE = 22000
const MIN_FLAKES = 25
const MAX_FLAKES = 80

const canvasRef = useTemplateRef<HTMLCanvasElement>("snowCanvas")
const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
const reducedMotion = ref(motionQuery.matches)

let ctx: CanvasRenderingContext2D | null = null
let flakes: Flake[] = []
let width = 0
let height = 0
let rafId: number | null = null
let lastFrame = 0
let resizePending = false

function randomFlake(atTop: boolean): Flake {
  const r = 0.8 + Math.random() * 2.2
  return {
    x: Math.random() * width,
    y: atTop ? -r - Math.random() * 40 : Math.random() * height,
    r,
    // Bigger flakes look closer, so they fall a bit faster.
    speed: 18 + r * 14 + Math.random() * 12,
    drift: (Math.random() - 0.5) * 12,
    sway: 6 + Math.random() * 18,
    phase: Math.random() * Math.PI * 2,
    alpha: 0.3 + Math.random() * 0.5,
  }
}

function resize(): void {
  resizePending = false
  const canvas = canvasRef.value
  if (!canvas) return
  const dpr = window.devicePixelRatio || 1
  width = window.innerWidth
  height = window.innerHeight
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)
  ctx = canvas.getContext("2d")
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)

  const target = Math.min(
    MAX_FLAKES,
    Math.max(MIN_FLAKES, Math.round((width * height) / AREA_PER_FLAKE)),
  )
  if (flakes.length > target) flakes.length = target
  while (flakes.length < target) flakes.push(randomFlake(false))
  for (const f of flakes) if (f.x > width) f.x = Math.random() * width
}

function onResize(): void {
  if (resizePending) return
  resizePending = true
  requestAnimationFrame(resize)
}

function step(dt: number, time: number): void {
  if (!ctx) return
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = "#fff"
  const t = time / 1000
  for (const f of flakes) {
    f.y += f.speed * dt
    f.x += f.drift * dt
    if (f.y - f.r > height) Object.assign(f, randomFlake(true))
    else if (f.x < -f.r) f.x += width + f.r * 2
    else if (f.x > width + f.r) f.x -= width + f.r * 2
    const x = f.x + Math.sin(t * 0.8 + f.phase) * f.sway
    ctx.globalAlpha = f.alpha
    ctx.beginPath()
    ctx.arc(x, f.y, f.r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

function frame(time: number): void {
  rafId = requestAnimationFrame(frame)
  const elapsed = time - lastFrame
  if (elapsed < FRAME_INTERVAL_MS) return
  // Clamp so a long stall doesn't teleport every flake.
  const dt = Math.min(elapsed, 100) / 1000
  lastFrame = time
  step(dt, time)
}

function start(): void {
  if (rafId !== null || document.hidden || reducedMotion.value) return
  lastFrame = performance.now()
  rafId = requestAnimationFrame(frame)
}

function stop(): void {
  if (rafId !== null) cancelAnimationFrame(rafId)
  rafId = null
}

function onVisibility(): void {
  if (document.hidden) stop()
  else start()
}

function onMotionChange(e: MediaQueryListEvent): void {
  reducedMotion.value = e.matches
  if (e.matches) {
    stop()
    ctx?.clearRect(0, 0, width, height)
  } else {
    start()
  }
}

onMounted(() => {
  resize()
  window.addEventListener("resize", onResize)
  document.addEventListener("visibilitychange", onVisibility)
  motionQuery.addEventListener("change", onMotionChange)
  start()
})

onUnmounted(() => {
  stop()
  window.removeEventListener("resize", onResize)
  document.removeEventListener("visibilitychange", onVisibility)
  motionQuery.removeEventListener("change", onMotionChange)
})
</script>
