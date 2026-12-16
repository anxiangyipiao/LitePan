<script setup lang="ts">
import { ref, watchEffect, type Component } from "vue";
import SettingsSaveBar from "@/components/admin/SettingsSaveBar.vue";
import { readPanelSaving, type SettingsPanelExpose } from "@/composables/useSettingsForm";
import { toast } from "@/composables/useToast";

const props = defineProps<{ panel: Component; label?: string; panelProps?: Record<string, unknown> }>();

const panelRef = ref<SettingsPanelExpose | null>(null);
const dirty = ref(false);
const busy = ref(false);

function onReady(el: unknown) {
  panelRef.value = (el as SettingsPanelExpose | null) ?? null;
}

// isDirty()/saving 内部读取响应式状态，watchEffect 会自动追踪其变化。
watchEffect(() => {
  dirty.value = panelRef.value?.isDirty?.() ?? false;
  busy.value = readPanelSaving(panelRef.value?.saving);
});

async function save() {
  if (!panelRef.value?.save) return;
  busy.value = true;
  try {
    await panelRef.value.save();
    toast.success("设置已保存");
  } finally {
    busy.value = false;
  }
}
function revert() {
  panelRef.value?.revert?.();
}
</script>

<template>
  <div class="settings-panel-host">
    <component :is="panel" :ref="onReady" v-bind="panelProps" />
    <SettingsSaveBar :dirty="dirty" :saving="busy" :label="label" @save="save" @revert="revert" />
  </div>
</template>

<style scoped>
.settings-panel-host {
  display: flex;
  flex-direction: column;
}
</style>
