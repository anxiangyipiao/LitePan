<script setup lang="ts">
import { computed, ref } from "vue";
import { ApiError } from "@/api/client";
import AppButton from "@/components/base/AppButton.vue";
import SectionTabBar from "@/components/admin/SectionTabBar.vue";
import WebDAVSettings from "@/components/admin/WebDAVSettings.vue";
// 本地挂载面板较大且非默认 tab，按需加载；type-only import 仅用于 ref 类型，不引入代码。
import type FuseManagementComponent from "@/components/admin/FuseManagement.vue";
import { createLazyPanel } from "@/composables/useLazyPanel";
const FuseManagement = createLazyPanel(() => import("@/components/admin/FuseManagement.vue"));
import { useSectionTabRoute } from "@/composables/useSectionTabRoute";
import { useSettingsPageDirty } from "@/composables/useSettingsPageDirty";
import { toast } from "@/composables/useToast";
import "@/styles/admin-shared.css";

const WEBDAV_TAB = "webdav";
const FUSE_TAB = "fuse";
const VALID_TABS = [WEBDAV_TAB, FUSE_TAB] as const;

const tabs = [
  { key: WEBDAV_TAB, label: "WebDAV" },
  { key: FUSE_TAB, label: "本地挂载" },
];

const webdavSettingsRef = ref<InstanceType<typeof WebDAVSettings> | null>(null);
const fuseMgmtRef = ref<InstanceType<typeof FuseManagementComponent> | null>(null);
const savingWebdav = ref(false);

const webdavDirty = computed(() => Boolean(webdavSettingsRef.value?.getDirty?.()));
const fuseDirty = computed(() => Boolean(fuseMgmtRef.value?.getDirty?.()));

// 历史导航时 route.query.tab 已是目标 tab，因此脏判定/撤销必须以 activeTab（离开前的 tab）为准。
let confirmDiscardRef: ((check?: () => boolean) => Promise<boolean>) | null = null;
const { activeTab, setActiveTab } = useSectionTabRoute(WEBDAV_TAB, VALID_TABS, {
  beforeTabChange: async (from, to) => {
    if (from === to) return true;
    const leavingDirty =
      (from === WEBDAV_TAB && webdavDirty.value) ||
      (from === FUSE_TAB && fuseDirty.value);
    if (!leavingDirty) return true;
    return (await confirmDiscardRef?.(() => leavingDirty)) ?? false;
  },
});

const pageDirty = computed(() =>
  activeTab.value === WEBDAV_TAB ? webdavDirty.value : fuseDirty.value,
);

function revertPageSettings() {
  const tab = activeTab.value;
  if (tab === WEBDAV_TAB) {
    webdavSettingsRef.value?.revert?.();
    return;
  }
  if (tab === FUSE_TAB) {
    fuseMgmtRef.value?.revertDrawer?.();
    fuseMgmtRef.value?.closeSettingsDrawerSilent?.();
  }
}

const { confirmDiscardChanges } = useSettingsPageDirty(pageDirty, revertPageSettings);
confirmDiscardRef = confirmDiscardChanges;

async function saveWebdav() {
  if (!webdavDirty.value || !webdavSettingsRef.value) return;
  savingWebdav.value = true;
  try {
    await webdavSettingsRef.value.saveSettings(false);
  } catch (e) {
    if (!(e instanceof ApiError)) {
      toast.error("保存失败");
    }
  } finally {
    savingWebdav.value = false;
  }
}
</script>

<template>
  <div class="settings file-share-page">
    <SectionTabBar :model-value="activeTab" :tabs="tabs" @update:model-value="setActiveTab">
      <template #actions>
        <AppButton
          v-if="activeTab === WEBDAV_TAB"
          type="button"
          variant="primary"
          :disabled="!webdavDirty || savingWebdav"
          @click="saveWebdav"
        >
          {{ savingWebdav ? "保存中…" : "保存设置" }}
        </AppButton>
        <AppButton v-else-if="activeTab === FUSE_TAB" type="button" variant="primary" @click="fuseMgmtRef?.openCreate()">
          添加挂载点
        </AppButton>
      </template>
    </SectionTabBar>

    <keep-alive>
      <WebDAVSettings v-if="activeTab === WEBDAV_TAB" ref="webdavSettingsRef" accent="#10b981" />

      <FuseManagement v-else-if="activeTab === FUSE_TAB" ref="fuseMgmtRef" />
    </keep-alive>
  </div>
</template>

<style scoped>
.file-share-page {
  display: flex;
  flex-direction: column;
}
</style>
