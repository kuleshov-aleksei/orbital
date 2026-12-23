<template>
  <dl class="grid gap-[5cqh]">
    <div v-for="s in stats" :key="s.label" class="flex flex-col-reverse">
      <dt class="note">{{ s.label }}</dt>
      <dd class="figure">{{ s.value }}</dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
defineProps<{ stats: { label: string; value: string }[] }>()
</script>
