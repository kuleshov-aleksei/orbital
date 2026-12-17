<template>
  <!-- A dialog over its dimmed backdrop, with the app behind. -->
  <div class="relative h-44 overflow-hidden bg-theme-bg-primary text-[11px]">
    <div class="space-y-1.5 p-3 text-theme-text-secondary">
      <p><span class="font-semibold text-theme-text-primary">Mira</span> Anyone up for a game?</p>
      <p><span class="font-semibold text-theme-text-primary">Jon</span> Sure, after nine.</p>
      <p><span class="font-semibold text-theme-text-primary">Ana</span> Count me in.</p>
    </div>
    <div
      class="orb-modal-backdrop absolute inset-0 flex items-center justify-center bg-theme-backdrop">
      <div class="w-52 rounded-lg border border-theme-border bg-theme-bg-secondary p-3 shadow-xl">
        <h3 class="text-xs font-semibold text-theme-text-primary">Leave the room?</h3>
        <p class="mt-1 text-[10px] text-theme-text-muted">You can join again at any time.</p>
        <div class="mt-2.5 flex justify-end gap-1.5">
          <span
            class="orb-button orb-button-secondary rounded-md border border-theme-border bg-theme-bg-tertiary px-2 py-1 text-theme-text-primary"
            >Cancel</span
          >
          <span
            class="orb-button orb-button-danger rounded-md bg-theme-danger-fill px-2 py-1 text-theme-text-on-fill"
            >Leave</span
          >
        </div>
      </div>
    </div>
  </div>
</template>
