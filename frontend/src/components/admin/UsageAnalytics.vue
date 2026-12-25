<template>
  <div class="space-y-4">
    <!-- Summary -->
    <div class="flex items-center justify-between">
      <h2 class="text-lg font-semibold text-theme-text-primary">Usage Analytics</h2>

      <div class="flex items-center gap-4">
        <span class="text-sm text-theme-text-muted">{{ report?.total_users ?? 0 }} users</span>

        <button
          type="button"
          class="orb-button orb-button-secondary px-3 py-1.5 text-sm bg-theme-bg-hover hover:bg-theme-bg-strong text-theme-text-primary rounded transition-colors"
          :disabled="loading"
          @click="loadReport">
          <span v-if="loading">Loading...</span>
          <span v-else>Refresh</span>
        </button>
      </div>
    </div>
    <!-- Summary cards -->
    <div v-if="report" class="grid grid-cols-1 sm:grid-cols-3 gap-4">
      <div class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-4">
        <p class="text-sm text-theme-text-muted">Total users</p>

        <p class="text-2xl font-bold text-theme-text-primary mt-1">{{ report.total_users }}</p>
      </div>

      <div class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-4">
        <p class="text-sm text-theme-text-muted">Total time in calls</p>

        <p class="text-2xl font-bold text-theme-text-primary mt-1">
          {{ formatDuration(report.total_duration_seconds) }}
        </p>
      </div>

      <div class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-4">
        <p class="text-sm text-theme-text-muted">Average session length</p>

        <p class="text-2xl font-bold text-theme-text-primary mt-1">
          {{
            report.total_sessions > 0
              ? formatDuration(Math.round(report.total_duration_seconds / report.total_sessions))
              : "—"
          }}
        </p>
      </div>
    </div>

    <!-- Platform distribution pie chart -->
    <div
      v-if="systemPie.values.length > 0"
      class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-4">
      <div class="flex items-center justify-between mb-3">
        <h3 class="text-sm font-medium text-theme-text-secondary">Users by system</h3>

        <span class="text-xs text-theme-text-faint">Distinct users per browser / OS</span>
      </div>

      <div class="mx-auto max-w-md" style="height: 220px">
        <PieChart
          :labels="systemPie.labels"
          :values="systemPie.values"
          :colors="systemPie.colors"
          :height="220"
          :format-value="formatUsers" />
      </div>
    </div>

    <!-- Sankey diagrams -->
    <div v-if="report && report.total_sessions > 0" class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-4">
        <SankeyDiagram
          title="Users per platform"
          :subtitle="usersSankeySubtitle"
          :nodes="report.users_sankey.nodes"
          :links="report.users_sankey.links"
          :height="320"
          :format-value="formatUsers" />
      </div>

      <div class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-4">
        <SankeyDiagram
          title="Time in calls per platform"
          subtitle="Total time spent connected"
          :nodes="report.time_sankey.nodes"
          :links="report.time_sankey.links"
          :height="320"
          :format-value="formatDuration" />
      </div>
    </div>

    <!-- Daily time distribution -->
    <div
      v-if="report && report.daily_time_sankey.entries.length > 0"
      class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-4">
      <div class="flex items-center justify-between mb-3">
        <div>
          <h3 class="text-sm font-medium text-theme-text-secondary">Daily time in calls</h3>
          <p class="text-xs text-theme-text-faint mt-0.5">Total time spent connected per day</p>
        </div>

        <div class="flex items-center gap-2">
          <select
            v-model="timeRangePreset"
            class="orb-input bg-theme-bg-tertiary text-theme-text-primary text-sm px-2 py-1 rounded border border-theme-border focus:border-theme-accent focus:outline-none">
            <option value="7d">Last 7 days</option>
            <option value="14d">Last 14 days</option>
            <option value="30d">Last 30 days</option>
            <option value="year">This year</option>
            <option value="custom">Custom range</option>
          </select>

          <template v-if="timeRangePreset === 'custom'">
            <input
              v-model="customStartDate"
              type="date"
              class="orb-input bg-theme-bg-tertiary text-theme-text-primary text-sm px-2 py-1 rounded border border-theme-border focus:border-theme-accent focus:outline-none" />
            <span class="text-theme-text-faint text-sm">to</span>
            <input
              v-model="customEndDate"
              type="date"
              class="orb-input bg-theme-bg-tertiary text-theme-text-primary text-sm px-2 py-1 rounded border border-theme-border focus:border-theme-accent focus:outline-none" />
          </template>
        </div>
      </div>

      <div style="height: 240px">
        <BarChart
          v-if="dailyTimeChartData.labels.length > 0"
          :data="dailyTimeChartData"
          :height="240"
          :format-value="formatHours" />
        <div v-else class="flex items-center justify-center h-full text-theme-text-faint text-sm">
          No data for selected time range
        </div>
      </div>
    </div>

    <!-- Electron app versions -->
    <div
      v-if="report && report.electron_versions.length > 0"
      class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle">
      <div class="p-4 border-b border-theme-border-subtle">
        <h2 class="text-lg font-semibold text-theme-text-primary">Electron app versions</h2>

        <p class="text-xs text-theme-text-faint mt-0.5">
          Latest deployment version run by each Electron user
        </p>
      </div>

      <table class="w-full text-sm">
        <thead>
          <tr class="text-left text-theme-text-muted border-b border-theme-border-subtle">
            <th class="px-4 py-2 font-medium">Version</th>

            <th class="px-4 py-2 font-medium text-right">User count</th>

            <th class="px-4 py-2 font-medium text-right">Last used</th>
          </tr>
        </thead>

        <tbody class="divide-y divide-theme-border-subtle">
          <tr v-for="v in report.electron_versions" :key="v.version">
            <td class="px-4 py-2 text-theme-text-primary font-mono">{{ v.version }}</td>

            <td class="px-4 py-2 text-right">
              <div class="relative inline-block group">
                <span
                  class="text-theme-text-link border-b border-dashed border-theme-accent/50 cursor-default">
                  {{ v.user_count }}
                </span>

                <div
                  class="orb-tooltip pointer-events-none absolute right-0 bottom-full z-10 mb-2 hidden group-hover:block w-max max-w-xs rounded-lg border border-theme-border bg-theme-bg-primary px-3 py-2 text-left text-xs text-theme-text-secondary shadow-lg">
                  <div v-for="(name, i) in v.users" :key="i" class="whitespace-nowrap">
                    {{ name }}
                  </div>

                  <div v-if="v.user_count > v.users.length" class="mt-1 text-theme-text-faint">
                    and {{ v.user_count - v.users.length }} more
                  </div>
                </div>
              </div>
            </td>

            <td class="px-4 py-2 text-theme-text-secondary text-right">
              {{ formatVersionDate(v.last_used) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Platform breakdown table -->
    <div
      v-if="report && report.platforms.length > 0"
      class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle">
      <div class="p-4 border-b border-theme-border-subtle flex items-center justify-between">
        <h2 class="text-lg font-semibold text-theme-text-primary">Platform breakdown</h2>
      </div>

      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left text-theme-text-muted border-b border-theme-border-subtle">
              <th class="px-4 py-2 font-medium">Platform</th>

              <th class="px-4 py-2 font-medium">System</th>

              <th class="px-4 py-2 font-medium text-right">Users</th>

              <th class="px-4 py-2 font-medium text-right">Sessions</th>

              <th class="px-4 py-2 font-medium text-right">Total time</th>
            </tr>
          </thead>

          <tbody class="divide-y divide-theme-border-subtle">
            <tr v-for="stat in report.platforms" :key="`${stat.platform}:${stat.system_name}`">
              <td class="px-4 py-2 text-theme-text-secondary">
                <span
                  class="px-2 py-0.5 text-xs rounded"
                  :class="
                    stat.platform === 'electron'
                      ? 'bg-theme-info/20 text-theme-info'
                      : stat.platform.startsWith('web')
                        ? 'bg-theme-accent/20 text-theme-text-link'
                        : 'bg-theme-bg-hover/20 text-theme-text-muted'
                  ">
                  {{ displayName(stat.platform) }}
                </span>
              </td>

              <td class="px-4 py-2 text-theme-text-primary">{{ displayName(stat.system_name) }}</td>

              <td class="px-4 py-2 text-theme-text-secondary text-right">{{ stat.users }}</td>

              <td class="px-4 py-2 text-theme-text-secondary text-right">{{ stat.sessions }}</td>

              <td class="px-4 py-2 text-theme-text-secondary text-right">
                {{ formatDuration(stat.duration_seconds) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Empty state -->
    <div
      v-else-if="report && !loading"
      class="bg-theme-bg-secondary rounded-lg border border-theme-border-subtle p-8 text-center">
      <PhChartBar class="w-12 h-12 text-theme-text-faint mx-auto mb-4" />

      <p class="text-theme-text-muted">No session data yet</p>

      <p class="text-theme-text-faint text-sm mt-1">
        Sessions are recorded when users join a call.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from "vue"
import { superadminApi } from "@/services/superadminApi"
import { PhChartBar } from "@phosphor-icons/vue"
import type { AnalyticsReport } from "@/types"
import SankeyDiagram from "@/components/admin/SankeyDiagram.vue"
import PieChart from "@/components/admin/PieChart.vue"
import BarChart from "@/components/admin/BarChart.vue"

const report = ref<AnalyticsReport | null>(null)
const loading = ref(false)

type TimeRangePreset = "7d" | "14d" | "30d" | "year" | "custom"
const timeRangePreset = ref<TimeRangePreset>("7d")
const customStartDate = ref("")
const customEndDate = ref("")

const usersSankeySubtitle = computed(() => {
  if (!report.value || report.value.both_platforms_users === 0) {
    return "Distinct users by platform"
  }
  return `${report.value.both_platforms_users} user${report.value.both_platforms_users === 1 ? "" : "s"} active on multiple platforms or devices`
})

const pieColorPalette = [
  "#818cf8",
  "#34d399",
  "#f472b6",
  "#fbbf24",
  "#60a5fa",
  "#a78bfa",
  "#f87171",
  "#2dd4bf",
  "#fb923c",
  "#e879f9",
  "#94a3b8",
  "#4ade80",
]

const colorForNode = (key: string): string => {
  let hash = 0
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  }
  return pieColorPalette[hash % pieColorPalette.length]
}

const systemPie = computed(() => {
  const reportData = report.value
  if (!reportData) {
    return { labels: [] as string[], values: [] as number[], colors: [] as string[] }
  }

  const byLabel = new Map<string, number>()

  for (const link of reportData.users_sankey.links) {
    if (link.source === "all") continue

    const node = reportData.users_sankey.nodes.find((n) => n.id === link.target)
    const label = node?.name ?? link.target
    byLabel.set(label, (byLabel.get(label) ?? 0) + Math.round(link.value))
  }

  const labels: string[] = []
  const values: number[] = []
  const colors: string[] = []

  for (const [label, value] of byLabel) {
    labels.push(label)
    values.push(value)
    colors.push(colorForNode(label))
  }

  return { labels, values, colors }
})

const toLocalDateStr = (utcDateStr: string): string => {
  const [year, month, day] = utcDateStr.split("-").map(Number)
  const date = new Date(year, month - 1, day)
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

const isDateInRange = (utcDateStr: string, startDate: Date, endDate: Date): boolean => {
  const [year, month, day] = utcDateStr.split("-").map(Number)
  const date = new Date(year, month - 1, day)
  return date >= startDate && date <= endDate
}

const dailyTimeChartData = computed(() => {
  const reportData = report.value
  if (!reportData || reportData.daily_time_sankey.entries.length === 0) {
    return {
      labels: [] as string[],
      datasets: [] as { label: string; data: number[]; backgroundColor: string }[],
    }
  }

  const now = new Date()
  let startDate: Date
  let endDate: Date

  if (timeRangePreset.value === "custom") {
    if (!customStartDate.value || !customEndDate.value) {
      return {
        labels: [] as string[],
        datasets: [] as { label: string; data: number[]; backgroundColor: string }[],
      }
    }
    const [startYear, startMonth, startDay] = customStartDate.value.split("-").map(Number)
    const [endYear, endMonth, endDay] = customEndDate.value.split("-").map(Number)
    startDate = new Date(startYear, startMonth - 1, startDay)
    endDate = new Date(endYear, endMonth - 1, endDay, 23, 59, 59)
  } else {
    endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59)
    switch (timeRangePreset.value) {
      case "7d":
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)
        break
      case "14d":
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13)
        break
      case "30d":
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29)
        break
      case "year":
        startDate = new Date(now.getFullYear(), 0, 1)
        break
    }
  }

  const filtered = reportData.daily_time_sankey.entries.filter((e) =>
    isDateInRange(e.date, startDate!, endDate!),
  )

  const labels = filtered.map((e) => toLocalDateStr(e.date))
  const values = filtered.map((e) => e.seconds / 3600)

  return {
    labels,
    datasets: [
      {
        label: "Time in calls (hours)",
        data: values,
        backgroundColor: "#818cf8",
        borderRadius: 4,
      },
    ],
  }
})

const formatHours = (value: number): string => {
  if (value < 1) return `${Math.round(value * 60)}m`
  return `${value.toFixed(1)}h`
}

const loadReport = async () => {
  loading.value = true
  try {
    report.value = await superadminApi.getAnalyticsReport()
  } catch (error) {
    console.error("Failed to load analytics report:", error)
  } finally {
    loading.value = false
  }
}

const formatDuration = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes}m ${total % 60}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}

const formatUsers = (value: number): string => {
  const count = Math.round(value)
  return `${count} user${count === 1 ? "" : "s"}`
}

const formatVersionDate = (iso: string): string => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "—"
  const day = String(date.getDate()).padStart(2, "0")
  const month = String(date.getMonth() + 1).padStart(2, "0")
  return `${day}.${month}.${date.getFullYear()}`
}

const displayNames: Record<string, string> = {
  web: "Web",
  "web-desktop": "Web Desktop",
  "web-mobile": "Web Mobile",
  electron: "Electron",
  windows: "Windows",
  windows_nt: "Windows",
  win32: "Windows",
  darwin: "macOS",
  macos: "macOS",
  mac: "macOS",
  linux: "Linux",
  android: "Android",
  ios: "iOS",
}

const displayName = (key: string): string => {
  if (!key) return "Unknown"
  return displayNames[key] ?? key.charAt(0).toUpperCase() + key.slice(1)
}

onMounted(() => {
  void loadReport()
})
</script>
