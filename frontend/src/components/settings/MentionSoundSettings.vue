<template>
  <div data-testid="mention-sound-settings">
    <SettingRow
      id="mention-sound-label"
      label="Mention sound"
      description="Play a sound when someone mentions you in a text channel. Per-channel settings (mute, mentions off) still apply."
      setting="mention-sound">
      <ToggleSwitch
        :model-value="enabled"
        labelledby="mention-sound-label"
        data-testid="mention-sound-toggle"
        @update:model-value="appSettingsStore.setMentionSound" />
    </SettingRow>

    <SettingRow v-if="enabled" label="Mention volume" stacked>
      <div class="flex items-center gap-2">
        <SettingSlider
          id="mention-volume"
          class="flex-1"
          :model-value="Math.round(volume * 100)"
          :default-value="60"
          label="Mention volume"
          @update:model-value="(v) => appSettingsStore.setMentionSoundVolume(v / 100)"
          @commit="preview" />
        <SettingsButton variant="ghost" @click="preview">
          <PhPlay class="w-4 h-4" weight="fill" />
          Test
        </SettingsButton>
      </div>
    </SettingRow>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { PhPlay } from "@phosphor-icons/vue"
import { useAppSettingsStore } from "@/stores/appSettings"
import { playMention } from "@/services/sounds"
import SettingRow from "./ui/SettingRow.vue"
import ToggleSwitch from "./ui/ToggleSwitch.vue"
import SettingSlider from "./ui/SettingSlider.vue"
import SettingsButton from "./ui/SettingsButton.vue"

const appSettingsStore = useAppSettingsStore()
const enabled = computed(() => appSettingsStore.mentionSound)
const volume = computed(() => appSettingsStore.mentionSoundVolume)

function preview() {
  playMention(volume.value)
}
</script>
