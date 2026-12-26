<template>
  <span
    class="orb-webhook-badge inline-flex items-center flex-shrink-0 rounded px-1 py-px text-[10px] font-semibold leading-tight tracking-wide bg-theme-bg-strong text-theme-text-primary"
    title="Webhook: posted by an outside service, not by a member"
    data-testid="webhook-badge">
    WEBHOOK
  </span>
</template>

<script setup lang="ts">
/**
 * The tag next to a webhook's name. The sender picks that name freely, so
 * show this wherever the name could pass for a member's. `orb-webhook-badge`
 * is a theme hook: keep the class.
 */
</script>
