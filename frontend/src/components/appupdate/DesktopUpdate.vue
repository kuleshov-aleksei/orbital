<template>
  <UpdateOverlay
    v-if="showUpdateOverlay"
    :update-state="appStore.updateState"
    :update-error="appStore.updateError"
    :update-progress="appStore.updateProgress"
    @retry="retryUpdate" />
</template>

<script setup lang="ts">
// Desktop installer updates (docs/LIFECYCLE.md, path 4). Mounted once in App.vue,
// not in AppLayout: the shell sends each event only once, starting at launch, and
// AppLayout isn't there on the login screen.
import { computed, onMounted } from "vue"
import { useAppStore } from "@/stores"
import {
  isElectron,
  isElectronDev,
  onUpdateChecking,
  onUpdateAvailable,
  onUpdateProgress,
  onUpdateDownloaded,
  onUpdateError,
  onUpdateNotAvailable,
} from "@/services/electron"
import { cancelAutoInstall, startAutoInstall } from "@/services/autoInstall"
import { wouldLoseWork } from "@/services/reloadSafety"
import UpdateOverlay from "@/components/UpdateOverlay.vue"

const appStore = useAppStore()

const showUpdateOverlay = computed(() => {
  if (!isElectron() || isElectronDev()) return false
  // The restart waits for a call or unsaved work to end: don't cover it.
  if (appStore.updateState === "ready" && wouldLoseWork()) return false
  const showStates = ["checking", "available", "downloading", "ready", "installing"]
  return showStates.includes(appStore.updateState)
})

function retryUpdate() {
  appStore.setUpdateState("checking")
}

onMounted(() => {
  onUpdateChecking(() => {
    appStore.setUpdateState("checking")
  })

  onUpdateAvailable(() => {
    appStore.setUpdateState("available")
  })

  onUpdateProgress((info) => {
    appStore.setUpdateState("downloading")
    appStore.setUpdateProgress(info.percent, info.transferred, info.total)
  })

  onUpdateDownloaded((info) => {
    startAutoInstall(info.version, (state) => appStore.setUpdateState(state))
  })

  onUpdateError((info) => {
    cancelAutoInstall()
    appStore.setUpdateState("error", info.message)
  })

  onUpdateNotAvailable(() => {
    appStore.setUpdateState("not-available")
    setTimeout(() => {
      appStore.setUpdateState("idle")
    }, 2000)
  })
})
</script>
