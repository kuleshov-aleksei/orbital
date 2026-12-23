<template>
  <canvas
    ref="canvas"
    role="img"
    :aria-label="`Lines of code from ${formatDay(devStats.first_commit)} to ${formatDay(devStats.as_of)}, by language`"></canvas>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, useTemplateRef } from "vue"
import {
  Chart,
  Filler,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from "chart.js"
import devStats from "./devStats.json"
import { formatDay, formatNumber } from "./format"
import { LANGUAGE_COLORS } from "./languageColors"

Chart.register(Filler, LinearScale, LineController, LineElement, PointElement, Tooltip)

const canvas = useTemplateRef<HTMLCanvasElement>("canvas")
let chart: Chart | null = null

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const first = Date.parse(devStats.points[0].date)
const last = Date.parse(devStats.as_of)
/** The first of every second month: the time axis is linear in ms. */
const monthTicks = Array.from({ length: 24 }, (_, i) =>
  Date.UTC(Number(devStats.first_commit.slice(0, 4)), i * 2 + 1, 1),
).filter((ms) => ms >= first && ms <= last)

onMounted(() => {
  if (!canvas.value) return
  // The deck pins the Default theme on its root, so read the tokens there.
  const css = getComputedStyle(canvas.value)
  const token = (name: string) => css.getPropertyValue(`--orb-${name}`).trim()
  const font = { family: css.fontFamily, size: 14 }

  chart = new Chart(canvas.value, {
    type: "line",
    data: {
      datasets: devStats.languages.map((label, i) => ({
        label,
        data: devStats.points.map((p) => ({ x: Date.parse(p.date), y: p.lines[i] })),
        backgroundColor: LANGUAGE_COLORS[i],
        // The gap between bands is drawn in the background colour.
        borderColor: token("bg-primary"),
        borderWidth: 2,
        fill: i === 0 ? "origin" : "-1",
        pointRadius: 0,
        pointHoverRadius: 0,
      })),
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? false
        : { duration: 900, easing: "easeOutQuart" },
      interaction: { mode: "index", intersect: false },
      scales: {
        x: {
          type: "linear",
          min: first,
          max: last,
          afterBuildTicks: (axis) => {
            axis.ticks = monthTicks.map((value) => ({ value }))
          },
          ticks: {
            color: token("text-muted"),
            font,
            maxRotation: 0,
            callback: (value) =>
              new Date(Number(value)).toLocaleDateString("en-GB", {
                month: "short",
                timeZone: "UTC",
              }),
          },
          grid: { display: false },
          border: { color: token("bg-hover") },
        },
        y: {
          stacked: true,
          ticks: {
            color: token("text-muted"),
            font,
            maxTicksLimit: 5,
            callback: (value) => (Number(value) === 0 ? "0" : `${Number(value) / 1000}K`),
          },
          grid: { color: token("bg-tertiary") },
          border: { display: false },
        },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: token("bg-tertiary"),
          titleColor: token("text-primary"),
          bodyColor: token("text-secondary"),
          footerColor: token("text-primary"),
          titleFont: { ...font, weight: "bold" },
          bodyFont: font,
          footerFont: { ...font, weight: "bold" },
          padding: 12,
          boxPadding: 6,
          multiKeyBackground: "transparent",
          // Top band first, like the legend.
          itemSort: (a, b) => b.datasetIndex - a.datasetIndex,
          callbacks: {
            title: (items) => formatDay(isoDay(items[0].parsed.x ?? 0)),
            label: (item) => ` ${formatNumber(item.parsed.y ?? 0)}  ${item.dataset.label}`,
            labelColor: (item) => ({
              borderColor: "transparent",
              backgroundColor: LANGUAGE_COLORS[item.datasetIndex],
            }),
            footer: (items) =>
              `${formatNumber(items.reduce((sum, i) => sum + (i.parsed.y ?? 0), 0))} in total`,
          },
        },
      },
    },
  })
})
onUnmounted(() => chart?.destroy())
</script>
