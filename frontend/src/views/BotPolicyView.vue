<template>
  <div
    class="legal-view h-full overflow-y-auto bg-theme-bg-primary text-theme-text-primary p-4 lg:p-8"
    data-testid="bot-policy-view">
    <div class="w-full max-w-3xl mx-auto">
      <router-link
        to="/legal/privacy"
        class="inline-flex items-center gap-1.5 text-sm text-theme-text-muted hover:text-theme-text-primary transition-colors">
        <PhArrowLeft class="w-4 h-4" />
        <span>Orbital Privacy Policy</span>
      </router-link>

      <template v-if="policy">
        <h1 class="mt-6 mb-1 text-3xl font-bold text-theme-text-primary">{{ policy.title }}</h1>
        <LegalDocument :component="policy.component" class="pb-8" />
      </template>
      <p v-else class="mt-6 text-theme-text-secondary" data-testid="bot-policy-missing">
        There is no privacy policy here. Official bots link theirs from their profile.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, watchEffect } from "vue"
import { useRoute } from "vue-router"
import { PhArrowLeft } from "@phosphor-icons/vue"
import LegalDocument from "@/components/legal/LegalDocument.vue"
import { BOT_POLICIES, isBotPolicyId } from "@/components/legal/bots/bots"

const route = useRoute()
const policy = computed(() =>
  isBotPolicyId(route.params.bot) ? BOT_POLICIES[route.params.bot] : null,
)

watchEffect(() => {
  document.title = `${policy.value?.title ?? "Privacy policy"} · Orbital`
})
</script>
