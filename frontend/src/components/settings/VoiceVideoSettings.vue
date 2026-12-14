<template>
  <div>
    <SettingsSection id="devices" title="Devices">
      <SettingRow v-slot="{ labelId }" label="Input device" stacked setting="input-device">
        <SettingSelect
          :model-value="audioStore.inputDeviceId ?? ''"
          :options="inputOptions"
          :labelledby="labelId"
          data-testid="settings-input-device"
          @update:model-value="setInputDevice" />
      </SettingRow>

      <SettingRow
        v-if="audioStore.supportsOutputSelection"
        v-slot="{ labelId }"
        label="Output device"
        description="Where you hear voice, screen share audio and app sounds."
        stacked
        setting="output-device">
        <SettingSelect
          :model-value="audioStore.outputDeviceId ?? ''"
          :options="outputOptions"
          :labelledby="labelId"
          data-testid="settings-output-device"
          @update:model-value="setOutputDevice" />
      </SettingRow>
      <SettingRow
        v-else
        label="Output device"
        :description="
          isCapacitor()
            ? 'Android plays calls on the speaker or headphones you pick in the system volume panel.'
            : 'This browser always plays on the system default output. Use Chrome, Edge or the desktop app to choose a device.'
        "
        setting="output-device" />
    </SettingsSection>

    <SettingsSection id="volume" title="Volume">
      <SettingRow
        v-slot="{ labelId }"
        label="Output volume"
        description="How loud everyone in a call sounds. Per-person volume is in the member list."
        stacked
        setting="output-volume">
        <SettingSlider
          :model-value="audioStore.outputVolume"
          :default-value="100"
          :labelledby="labelId"
          data-testid="settings-output-volume"
          @update:model-value="audioStore.setOutputVolume" />
      </SettingRow>
    </SettingsSection>

    <SettingsSection
      id="mic-test"
      title="Mic test"
      description="Check that your microphone picks you up. Only you see the level, nobody hears it.">
      <MicTestPanel :device-id="audioStore.inputDeviceId ?? ''" />
    </SettingsSection>

    <SettingsSection id="processing" title="Voice processing">
      <template #actions>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-theme-text-muted transition-colors hover:bg-theme-bg-hover hover:text-theme-text-primary"
          @click="resetProcessing">
          <PhArrowCounterClockwise class="h-3.5 w-3.5" />
          Reset to defaults
        </button>
      </template>

      <div>
        <SettingRow
          v-slot="{ labelId }"
          label="Noise suppression"
          description="Filter out background noise like typing, fans or traffic."
          setting="noise-suppression">
          <ToggleSwitch
            :model-value="audioStore.noiseSuppressionEnabled"
            :labelledby="labelId"
            @update:model-value="audioStore.toggleNoiseSuppression" />
        </SettingRow>

        <div
          v-if="audioStore.noiseSuppressionEnabled"
          class="mb-3 ml-1 space-y-2 border-l-2 border-theme-border pl-4">
          <SettingRow
            v-slot="{ labelId }"
            label="Algorithm"
            :description="currentAlgorithmInfo?.description"
            stacked>
            <SettingSelect
              :model-value="audioStore.noiseSuppressionAlgorithm"
              :options="algorithmOptions"
              :labelledby="labelId"
              @update:model-value="onAlgorithmChange" />
          </SettingRow>

          <SettingsCallout
            v-if="currentAlgorithmInfo && !currentAlgorithmInfo.isSupported"
            tone="danger"
            title="Not available here">
            {{ currentAlgorithmInfo.notSupportedReason || "This algorithm isn't supported." }}
          </SettingsCallout>
        </div>
      </div>

      <SettingRow
        v-slot="{ labelId }"
        label="Echo cancellation"
        description="Stop your speakers from being picked up by your microphone."
        setting="echo-cancellation">
        <ToggleSwitch
          :model-value="audioStore.echoCancellationEnabled"
          :labelledby="labelId"
          @update:model-value="audioStore.toggleEchoCancellation" />
      </SettingRow>

      <SettingRow
        v-slot="{ labelId }"
        label="Automatic gain control"
        description="Keep your voice at a steady volume."
        setting="auto-gain">
        <ToggleSwitch
          :model-value="audioStore.autoGainControlEnabled"
          :labelledby="labelId"
          @update:model-value="audioStore.toggleAutoGainControl" />
      </SettingRow>
    </SettingsSection>

    <SettingsSection id="camera" title="Camera">
      <SettingRow v-slot="{ labelId }" label="Camera" stacked setting="camera">
        <SettingSelect
          :model-value="videoStore.selectedDeviceId ?? ''"
          :options="cameraOptions"
          :labelledby="labelId"
          @update:model-value="setCamera" />
      </SettingRow>

      <SettingRow
        v-slot="{ labelId }"
        label="Mirror my video"
        description="Flip your own preview like a mirror. Others always see you unflipped."
        setting="mirror">
        <ToggleSwitch
          :model-value="videoStore.isMirrored"
          :labelledby="labelId"
          @update:model-value="videoStore.setIsMirrored" />
      </SettingRow>

      <div class="py-3">
        <div
          class="relative aspect-video w-full max-w-md overflow-hidden rounded-lg border border-theme-border bg-theme-bg-secondary">
          <video
            ref="videoRef"
            autoplay
            playsinline
            muted
            class="h-full w-full object-cover"
            :class="{ 'scale-x-[-1]': previewShouldMirror }" />

          <div
            v-if="!isPreviewActive"
            class="absolute inset-0 flex flex-col items-center justify-center gap-3 text-theme-text-muted">
            <PhVideoCamera class="h-8 w-8 opacity-60" />
            <p v-if="previewError" class="px-4 text-center text-sm text-theme-danger">
              {{ previewError }}
            </p>
            <SettingsButton
              variant="primary"
              :disabled="isStartingPreview"
              data-testid="settings-camera-preview"
              @click="startPreview">
              {{ isStartingPreview ? "Starting…" : "Test video" }}
            </SettingsButton>
          </div>

          <button
            v-else
            type="button"
            class="absolute bottom-2 right-2 rounded-lg bg-black/60 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-black/80"
            @click="stopPreview">
            Stop video
          </button>
        </div>
      </div>
    </SettingsSection>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue"
import { PhArrowCounterClockwise, PhVideoCamera } from "@phosphor-icons/vue"
import { useAudioSettingsStore, useModalStore, useVideoSettingsStore } from "@/stores"
import { isMonitorDevice } from "@/stores/audioSettings"
import type { NoiseSuppressionAlgorithm } from "@/types/audio"
import { isCapacitor } from "@/services/platform"
import { syncSoundsOutputDevice } from "@/services/sounds"
import { isRearCamera } from "@/utils/camera"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import SettingSelect from "./ui/SettingSelect.vue"
import type { SelectOption } from "./ui/types"
import SettingSlider from "./ui/SettingSlider.vue"
import ToggleSwitch from "./ui/ToggleSwitch.vue"
import SettingsCallout from "./ui/SettingsCallout.vue"
import SettingsButton from "./ui/SettingsButton.vue"
import MicTestPanel from "./MicTestPanel.vue"

const audioStore = useAudioSettingsStore()
const videoStore = useVideoSettingsStore()
const modalStore = useModalStore()

// ---- Devices ---------------------------------------------------------------

/** Keeps a saved device that is unplugged right now selectable instead of showing a blank select. */
function withMissing(options: SelectOption[], savedId: string | null): SelectOption[] {
  if (!savedId || options.some((o) => o.value === savedId)) return options
  return [...options, { value: savedId, label: "Disconnected device", disabled: true }]
}

const inputOptions = computed<SelectOption[]>(() =>
  withMissing(
    [
      { value: "", label: "System default" },
      ...audioStore.availableInputDevices
        .filter((d) => !isMonitorDevice(d.label))
        .map((d) => ({ value: d.deviceId, label: d.label })),
    ],
    audioStore.inputDeviceId,
  ),
)

const outputOptions = computed<SelectOption[]>(() =>
  withMissing(
    [
      { value: "", label: "System default" },
      ...audioStore.availableOutputDevices.map((d) => ({ value: d.deviceId, label: d.label })),
    ],
    audioStore.outputDeviceId,
  ),
)

const cameraOptions = computed<SelectOption[]>(() =>
  withMissing(
    [
      { value: "", label: "Default camera" },
      ...videoStore.switchableDevices.map((d) => ({ value: d.deviceId, label: d.label })),
    ],
    videoStore.selectedDeviceId,
  ),
)

function setInputDevice(deviceId: string) {
  audioStore.setInputDeviceId(deviceId || null)
}

function setOutputDevice(deviceId: string) {
  audioStore.setOutputDeviceId(deviceId || null)
  syncSoundsOutputDevice()
}

function setCamera(deviceId: string) {
  videoStore.setSelectedDeviceId(deviceId || null)
  if (isPreviewActive.value) void restartPreview()
}

async function refreshDevices() {
  await Promise.all([audioStore.enumerateInputDevices(), videoStore.enumerateDevices()])
}

// ---- Voice processing ------------------------------------------------------

const currentAlgorithmInfo = computed(() =>
  audioStore.availableNoiseSuppressionAlgorithms.find(
    (a) => a.id === audioStore.noiseSuppressionAlgorithm,
  ),
)

const algorithmOptions = computed<SelectOption[]>(() =>
  audioStore.availableNoiseSuppressionAlgorithms.map((a) => ({
    value: a.id,
    label: a.isSupported ? a.name : `${a.name} (${a.notSupportedReason || "not supported"})`,
    disabled: !a.isSupported || !a.isAvailable,
  })),
)

function onAlgorithmChange(value: string) {
  audioStore.setNoiseSuppressionAlgorithm(value as NoiseSuppressionAlgorithm)
}

function resetProcessing() {
  if (confirm("Reset noise suppression, echo cancellation and gain control to their defaults?")) {
    audioStore.resetProcessing()
  }
}

// ---- Camera preview --------------------------------------------------------

const videoRef = useTemplateRef<HTMLVideoElement>("videoRef")
const previewStream = shallowRef<MediaStream | null>(null)
const isPreviewActive = computed(() => previewStream.value !== null)
const isStartingPreview = ref(false)
const previewError = ref("")
const previewTrack = computed(() => previewStream.value?.getVideoTracks()[0] ?? null)
const previewShouldMirror = computed(
  () => videoStore.isMirrored && !isRearCamera(previewTrack.value),
)

async function startPreview() {
  if (isStartingPreview.value) return
  isStartingPreview.value = true
  previewError.value = ""
  try {
    const deviceId = videoStore.selectedDeviceId
    const stream = await navigator.mediaDevices.getUserMedia({
      video: deviceId ? { deviceId: { exact: deviceId } } : true,
    })
    stopPreview()
    previewStream.value = stream
    if (videoRef.value) videoRef.value.srcObject = stream
    // Camera names are only exposed once permission is granted.
    void videoStore.enumerateDevices()
  } catch (e) {
    const name = e instanceof DOMException ? e.name : ""
    previewError.value =
      name === "NotAllowedError"
        ? "Camera access was blocked. Allow it in your browser settings."
        : name === "NotFoundError" || name === "OverconstrainedError"
          ? "No camera found."
          : "Couldn't start the camera."
  } finally {
    isStartingPreview.value = false
  }
}

function stopPreview() {
  previewStream.value?.getTracks().forEach((t) => t.stop())
  previewStream.value = null
  if (videoRef.value) videoRef.value.srcObject = null
}

async function restartPreview() {
  stopPreview()
  await startPreview()
}

// ---- Lifecycle -------------------------------------------------------------

function onDeviceChange() {
  void refreshDevices()
}

function onVisibility() {
  if (document.hidden) stopPreview()
}

watch(
  () => modalStore.isUserSettingsModal,
  (open) => {
    if (!open) stopPreview()
  },
)

onMounted(async () => {
  navigator.mediaDevices?.addEventListener("devicechange", onDeviceChange)
  document.addEventListener("visibilitychange", onVisibility)
  // Needs mic permission for device names; the stream is released right away.
  await audioStore.requestPermissionsAndEnumerate()
  await videoStore.enumerateDevices()
})

onBeforeUnmount(() => {
  navigator.mediaDevices?.removeEventListener("devicechange", onDeviceChange)
  document.removeEventListener("visibilitychange", onVisibility)
  stopPreview()
})
</script>
