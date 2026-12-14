<template>
  <div class="flex items-center justify-center h-full">
    <div class="text-center">
      <div
        class="w-20 h-20 bg-theme-bg-secondary rounded-full flex items-center justify-center mx-auto mb-4">
        <PhMicrophone class="w-10 h-10 text-theme-text-faint" />
      </div>

      <h3 class="text-xl font-semibold text-theme-text-primary mb-2">You're the first one here</h3>

      <p class="text-theme-text-muted mb-4">Start a voice room and invite friends to join you.</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { PhMicrophone } from "@phosphor-icons/vue"
</script>
