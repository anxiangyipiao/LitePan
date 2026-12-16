<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { getApiErrorMessage } from "@/api/client";
import { fetchSettings, saveSettings, type SettingItem } from "@/api/settings";
import SettingsCard from "@/components/admin/SettingsCard.vue";
import SettingsFormRow from "@/components/admin/SettingsFormRow.vue";
import { bindSettingsPanelExpose, useSettingsKVForm } from "@/composables/useSettingsForm";
import { useSettingsLoad } from "@/composables/useSettingsLoad";
import { toast } from "@/composables/useToast";
import "@/styles/admin-shared.css";

/**
 * 按 key 集合通用渲染一组设置项，供设置中心复用。
 * 只提交 changed keys，避免敏感字段掩码覆盖真实密钥。
 */
const props = withDefaults(
  defineProps<{
    keys: string[];
    title?: string;
    accent?: string;
    help?: Record<string, string>;
  }>(),
  { title: "设置", accent: "var(--brand)", help: () => ({}) },
);

const { loading, runLoad } = useSettingsLoad(false);
const saving = ref(false);
const items = ref<SettingItem[]>([]);
const { values: form, assignEntry, revertEntries, isEntryChanged } = useSettingsKVForm();
const keySet = computed(() => new Set(props.keys));

const visibleItems = computed(() =>
  items.value.filter((it) => keySet.value.has(it.key) && !it.sensitive),
);

function isChanged(it: SettingItem): boolean {
  return isEntryChanged(it.key, it.type);
}
const settingsChanged = computed(() => visibleItems.value.some((it) => isChanged(it)));

function revertSettings() {
  revertEntries(visibleItems.value.map((it) => it.key));
}

async function loadSettings() {
  await runLoad(async () => {
    const payload = await fetchSettings();
    items.value = payload.items ?? [];
    for (const it of visibleItems.value) assignEntry(it.key, it.value, it.type);
  }, "加载设置失败");
}

async function save() {
  if (!settingsChanged.value) return;
  const changed: Record<string, string> = {};
  for (const it of visibleItems.value) {
    if (isChanged(it)) changed[it.key] = form[it.key];
  }
  saving.value = true;
  try {
    const payload = await saveSettings(changed);
    items.value = payload.items ?? [];
    for (const it of visibleItems.value) assignEntry(it.key, it.value, it.type);
    toast.success("设置已保存");
  } catch (e) {
    toast.error(getApiErrorMessage(e, "保存失败"));
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  void loadSettings();
});

defineExpose(
  bindSettingsPanelExpose({
    isDirty: settingsChanged,
    saving,
    save,
    reload: loadSettings,
    revert: revertSettings,
  }),
);
</script>

<template>
  <SettingsCard v-if="loading" :title="title" :accent="accent">
    <div class="settings-card__loading">加载中…</div>
  </SettingsCard>
  <SettingsCard v-else-if="visibleItems.length" :title="title" :accent="accent">
    <SettingsFormRow
      v-for="it in visibleItems"
      :key="it.key"
      :item="it"
      :model-value="form[it.key]"
      :changed="isChanged(it)"
      :help-title="help[it.key]"
      @update:model-value="form[it.key] = $event"
    />
  </SettingsCard>
</template>
