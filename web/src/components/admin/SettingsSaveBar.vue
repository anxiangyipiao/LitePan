<script setup lang="ts">
import AppButton from "@/components/base/AppButton.vue";

withDefaults(
  defineProps<{
    dirty?: boolean;
    saving?: boolean;
    label?: string;
  }>(),
  { dirty: false, saving: false, label: "" },
);

const emit = defineEmits<{ save: []; revert: [] }>();
</script>

<template>
  <div class="settings-save-bar" :class="{ 'settings-save-bar--visible': dirty }">
    <span class="settings-save-bar__hint">
      {{ label || (dirty ? "有未保存的更改" : "全部更改已保存") }}
    </span>
    <div class="settings-save-bar__actions">
      <AppButton type="button" variant="ghost" size="sm" :disabled="!dirty || saving" @click="emit('revert')">
        撤销
      </AppButton>
      <AppButton type="button" variant="primary" size="sm" :disabled="!dirty || saving" @click="emit('save')">
        {{ saving ? "保存中…" : "保存更改" }}
      </AppButton>
    </div>
  </div>
</template>

<style scoped>
.settings-save-bar {
  position: sticky;
  bottom: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 14px;
  padding: 10px 14px;
  border: 1px solid var(--border-soft);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--surface) 92%, transparent);
  backdrop-filter: blur(8px);
}
.settings-save-bar--visible {
  border-color: color-mix(in srgb, var(--brand) 35%, transparent);
  box-shadow: var(--shadow-brand);
}
.settings-save-bar__hint {
  font-size: var(--font-size-sm);
  color: var(--text-muted);
}
.settings-save-bar--visible .settings-save-bar__hint {
  color: var(--brand);
  font-weight: var(--font-weight-medium);
}
.settings-save-bar__actions {
  display: flex;
  gap: 8px;
}
</style>
