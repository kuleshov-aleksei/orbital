<template>
  <div>
    <SettingsSection
      id="sound-pack"
      title="Sound pack"
      description="Sounds for joining, leaving, muting and more. Others hear your pack too.">
      <SettingRow
        v-slot="{ labelId }"
        label="Your sound pack"
        :description="currentPack?.description"
        stacked
        setting="sound-pack">
        <SettingSelect
          :model-value="selectedPackId"
          :options="packOptions"
          :labelledby="labelId"
          @update:model-value="soundPackStore.setSelectedPack" />
      </SettingRow>

      <SettingRow
        v-slot="{ labelId }"
        label="UI sound volume"
        description="Applies to sound pack sounds only."
        stacked
        setting="ui-volume">
        <SettingSlider
          :model-value="volume * 100"
          :default-value="25"
          :step="5"
          :labelledby="labelId"
          @update:model-value="(v) => soundPackStore.setVolume(v / 100)"
          @commit="previewVolume" />
      </SettingRow>

      <SoundPreview />

      <SettingRow
        label="Create your own sound pack"
        description="Build and share custom sound packs with AudioSpriter.">
        <SettingsButton variant="ghost" @click="openExternal('https://audiospriter.encamy.com/')">
          <PhArrowSquareOut class="w-4 h-4" />
          Open
        </SettingsButton>
      </SettingRow>
    </SettingsSection>

    <SettingsSection
      id="incoming"
      title="Other people's sounds"
      description="Everyone picks their own pack, and you hear theirs when they mute, join or leave.">
      <SettingRow
        v-slot="{ labelId }"
        label="Use default sounds for everyone"
        description="Hear the default pack instead of other people's custom packs."
        setting="override-all">
        <ToggleSwitch
          :model-value="soundPackStore.overrideIncomingAudioPacksWithDefault"
          :labelledby="labelId"
          @update:model-value="soundPackStore.setOverrideIncomingWithDefault" />
      </SettingRow>

      <div v-if="!soundPackStore.overrideIncomingAudioPacksWithDefault" class="py-3">
        <div class="mb-2 text-sm font-medium text-theme-text-primary">People in your room</div>
        <ul
          v-if="roomUsers.length > 0"
          class="max-h-64 divide-y divide-theme-border/60 overflow-y-auto rounded-lg border border-theme-border bg-theme-bg-secondary/60">
          <li
            v-for="user in roomUsers"
            :key="user.id"
            class="flex items-center justify-between gap-3 px-3 py-2">
            <span
              :id="`sound-override-${user.id}`"
              class="truncate text-sm text-theme-text-primary">
              {{ user.nickname }}
            </span>
            <span class="flex items-center gap-2 text-xs text-theme-text-muted">
              Default sounds
              <ToggleSwitch
                :model-value="soundPackStore.isOverridden(user.id)"
                :label="`Use default sounds for ${user.nickname}`"
                @update:model-value="toggleOverride(user.id)" />
            </span>
          </li>
        </ul>
        <p v-else class="text-[13px] text-theme-text-muted">
          Join a room to pick default sounds for individual people.
        </p>
      </div>
    </SettingsSection>

    <SettingsSection id="soundboard" title="Soundboard" data-testid="soundboard-settings">
      <SettingRow
        v-slot="{ labelId }"
        label="Hear soundboard clips"
        description="Play clips that others trigger in your call."
        setting="soundboard">
        <ToggleSwitch
          :model-value="soundboardStore.enabled"
          :labelledby="labelId"
          @update:model-value="soundboardStore.setEnabled" />
      </SettingRow>

      <SettingRow
        v-slot="{ labelId }"
        label="Soundboard volume"
        stacked
        setting="soundboard-volume">
        <SettingSlider
          :model-value="soundboardStore.volume * 100"
          :default-value="50"
          :step="5"
          :disabled="!soundboardStore.enabled"
          :labelledby="labelId"
          label="Soundboard volume"
          @update:model-value="(v) => soundboardStore.setVolume(v / 100)" />
      </SettingRow>
    </SettingsSection>

    <SettingsSection id="mentions" title="Mentions">
      <MentionSoundSettings />
    </SettingsSection>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import { storeToRefs } from "pinia"
import { PhArrowSquareOut } from "@phosphor-icons/vue"
import { useSoundPackStore, useRoomStore, useSoundboardStore } from "@/stores"
import { openExternal } from "@/services/platform"
import { playLocalSound } from "@/services/sounds"
import SoundPreview from "./SoundPreview.vue"
import MentionSoundSettings from "./MentionSoundSettings.vue"
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import SettingSelect from "./ui/SettingSelect.vue"
import SettingSlider from "./ui/SettingSlider.vue"
import ToggleSwitch from "./ui/ToggleSwitch.vue"
import SettingsButton from "./ui/SettingsButton.vue"

const soundPackStore = useSoundPackStore()
const roomStore = useRoomStore()
const soundboardStore = useSoundboardStore()
const { selectedPackId, availablePacks, volume } = storeToRefs(soundPackStore)

const packOptions = computed(() =>
  availablePacks.value.map((p) => ({ value: p.id, label: p.name })),
)
const currentPack = computed(() => availablePacks.value.find((p) => p.id === selectedPackId.value))
const roomUsers = computed(() => roomStore.currentRoomUsers || [])

function toggleOverride(userId: string) {
  if (soundPackStore.isOverridden(userId)) {
    soundPackStore.clearOverride(userId)
  } else {
    soundPackStore.setOverride(userId, true)
  }
}

/** Lets people hear the new level as soon as they let go of the slider. */
function previewVolume() {
  playLocalSound("unmute")
}
</script>
