<template>
  <div data-testid="data-usage-settings">
    <SettingsSection id="media" title="Chat media">
      <SettingRow
        label="Data saver"
        description="Images, GIFs, link previews and videos in chat wait for a tap instead of loading by themselves. Files already saved on this device still show."
        setting="data-saver"
        stacked>
        <RadioCardGroup
          :model-value="appSettingsStore.dataSaver"
          :options="options"
          label="Data saver"
          test-id-prefix="data-saver-"
          @update:model-value="(v) => appSettingsStore.setDataSaver(v as DataSaverMode)" />
      </SettingRow>
    </SettingsSection>
  </div>
</template>

<script setup lang="ts">
import SettingsSection from "./ui/SettingsSection.vue"
import SettingRow from "./ui/SettingRow.vue"
import RadioCardGroup from "./ui/RadioCardGroup.vue"
import { useAppSettingsStore, type DataSaverMode } from "@/stores/appSettings"
import { cellularDetectable } from "@/composables/useDataSaver"

const appSettingsStore = useAppSettingsStore()

const options: { value: DataSaverMode; label: string; description: string }[] = [
  { value: "off", label: "Off", description: "Load chat media automatically." },
  {
    value: "cellular",
    label: "On mobile data",
    description: cellularDetectable()
      ? "Wait for a tap while on mobile data; load automatically on Wi-Fi."
      : "This device doesn't report mobile data, so media loads automatically here.",
  },
  { value: "always", label: "Always", description: "Always wait for a tap." },
]
</script>
