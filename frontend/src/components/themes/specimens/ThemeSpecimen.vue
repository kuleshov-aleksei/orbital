<template>
  <component :is="SCENES[id]" />
</template>

<script setup lang="ts">
import type { Component } from "vue"
import type { SpecimenId } from "@/services/theme/specimens"
import SpecimenChat from "./SpecimenChat.vue"
import SpecimenControls from "./SpecimenControls.vue"
import SpecimenDialog from "./SpecimenDialog.vue"
import SpecimenLayout from "./SpecimenLayout.vue"
import SpecimenMenus from "./SpecimenMenus.vue"
import SpecimenNotices from "./SpecimenNotices.vue"
import SpecimenSettings from "./SpecimenSettings.vue"
import SpecimenStatus from "./SpecimenStatus.vue"
import SpecimenVoice from "./SpecimenVoice.vue"

defineProps<{ id: SpecimenId }>()

// One mock per SpecimenId (services/theme/specimens.ts). File names follow
// the id (`chat` → SpecimenChat.vue): theme.test.ts reads them by that name.
const SCENES: Record<SpecimenId, Component> = {
  layout: SpecimenLayout,
  chat: SpecimenChat,
  controls: SpecimenControls,
  status: SpecimenStatus,
  menus: SpecimenMenus,
  dialog: SpecimenDialog,
  voice: SpecimenVoice,
  notices: SpecimenNotices,
  settings: SpecimenSettings,
}
</script>
