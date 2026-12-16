<script setup lang="ts">
import { onMounted, ref } from "vue";
import { getApiErrorMessage } from "@/api/client";
import {
  fetchStrmScrapeSettings,
  saveStrmScrapeSettings,
  testStrmScrape,
  type StrmScrapeSettings,
  type StrmScrapeSource,
  type StrmScrapeWriteMode,
} from "@/api/strmScrape";
import { fetchMediaOrganizeSettings } from "@/api/mediaOrganize";
import AppButton from "@/components/base/AppButton.vue";
import AppInput from "@/components/base/AppInput.vue";
import AppSelect from "@/components/base/AppSelect.vue";
import AppStateBlock from "@/components/base/AppStateBlock.vue";
import SettingsBoolSegment from "@/components/admin/SettingsBoolSegment.vue";
import SettingsCard from "@/components/admin/SettingsCard.vue";
import SettingsHelpTooltip from "@/components/admin/SettingsHelpTooltip.vue";
import SettingsRow from "@/components/admin/SettingsRow.vue";
import { useSettingsForm, bindSettingsPanelExpose } from "@/composables/useSettingsForm";
import { useSettingsLoad } from "@/composables/useSettingsLoad";
import { toast } from "@/composables/useToast";
import "@/styles/admin-shared.css";

const SCRAPE_SETTINGS_ACCENT = "#38bdf8";

// 在设置中心内，TMDB/代理已由同页的「媒体库与元数据」面板直接编辑，
// 因此隐藏这里的只读副本，避免同页出现两份相同配置。
const props = withDefaults(
  defineProps<{ showSharedReadOnly?: boolean }>(),
  { showSharedReadOnly: true },
);

const writeModeOptions = [
  { value: "missing_only", label: "仅补缺（推荐）" },
  { value: "overwrite", label: "覆盖已有 nfo / 海报" },
];

const sourceOptions = [
  { value: "tmdb", label: "TMDB" },
  { value: "metatube", label: "MetaTube" },
];

const { loading, loaded, runLoad } = useSettingsLoad();
const saving = ref(false);
const testing = ref(false);

const shared = ref({
  proxy_enabled: false,
  proxy_url: "",
  proxy_username: "",
  tmdb_api_key: "",
  tmdb_language: "zh-CN",
  tmdb_request_interval_ms: 250,
});
const sharedLoaded = ref(false);

const {
  settings,
  isDirty: settingsChanged,
  isFieldChanged,
  snapshotBaseline,
  applyBaseline,
  revert: revertToBaseline,
} = useSettingsForm<Pick<StrmScrapeSettings, "write_mode" | "source" | "metatube_url">>({
  write_mode: "missing_only",
  source: "tmdb",
  metatube_url: "",
});

async function loadShared() {
  try {
    const data = await fetchMediaOrganizeSettings();
    shared.value = {
      proxy_enabled: Boolean(data.proxy_enabled),
      proxy_url: data.proxy_url || "",
      proxy_username: data.proxy_username || "",
      tmdb_api_key: data.tmdb_api_key ? "******" : "",
      tmdb_language: data.tmdb_language || "zh-CN",
      tmdb_request_interval_ms: Number(data.tmdb_request_interval_ms) || 250,
    };
    sharedLoaded.value = true;
  } catch {
    sharedLoaded.value = false;
  }
}

async function loadSettings(opts?: { silent?: boolean }) {
  await runLoad(
    async () => {
      const data = await fetchStrmScrapeSettings();
      applyBaseline({
        write_mode: (data.write_mode as StrmScrapeWriteMode) || "missing_only",
        source: (data.source as StrmScrapeSource) || "tmdb",
        metatube_url: data.metatube_url || "",
      });
      await loadShared();
    },
    "加载 STRM 刮削设置失败",
    { silent: opts?.silent },
  );
}

async function saveSettings() {
  if (saving.value) return;
  saving.value = true;
  try {
    const data = await saveStrmScrapeSettings({
      write_mode: settings.write_mode,
      source: settings.source,
      metatube_url: settings.metatube_url,
    });
    applyBaseline({
      write_mode: (data.write_mode as StrmScrapeWriteMode) || settings.write_mode,
      source: (data.source as StrmScrapeSource) || settings.source,
      metatube_url: data.metatube_url || settings.metatube_url,
    });
    snapshotBaseline();
    toast.success("刮削设置已保存");
  } catch (e) {
    toast.error(getApiErrorMessage(e, "保存失败"));
  } finally {
    saving.value = false;
  }
}

async function testProvider() {
  if (testing.value) return;
  testing.value = true;
  try {
    if (settings.source === "metatube") {
      const url = String(settings.metatube_url || "").trim();
      if (!url) {
        toast.error("请先填写 MetaTube API 地址");
        return;
      }
      const result = await testStrmScrape({ metatube_url: url });
      if (result.ok) {
        toast.success("MetaTube 连通正常");
      } else {
        toast.error("MetaTube 测试未通过");
      }
    } else {
      const result = await testStrmScrape();
      if (result.ok) {
        toast.success("TMDB 连通正常");
      } else {
        toast.error("TMDB 测试未通过");
      }
    }
  } catch (e) {
    toast.error(getApiErrorMessage(e, settings.source === "metatube" ? "MetaTube 测试失败" : "TMDB 测试失败"));
  } finally {
    testing.value = false;
  }
}

function goOrganizeSettings() {
  window.location.hash = "#/admin?page=tasks&tab=organize";
}

onMounted(() => {
  void loadSettings();
});

defineExpose(
  bindSettingsPanelExpose({
    isDirty: settingsChanged,
    saving,
    save: saveSettings,
    reload: () => loadSettings({ silent: loaded.value }),
    revert: revertToBaseline,
  }),
);
</script>

<template>
  <div class="settings-panel" :style="{ '--settings-accent': SCRAPE_SETTINGS_ACCENT }">
    <AppStateBlock v-if="loading && !loaded" message="加载中…" loading min-height="120px" />
    <template v-else>
      <SettingsCard title="刮削策略" :accent="SCRAPE_SETTINGS_ACCENT">
        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('write_mode')">
          <template #info>
            <div class="settings-row__label">写入策略</div>
          </template>
          <template #control>
            <AppSelect v-model="settings.write_mode" :options="writeModeOptions" />
          </template>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard title="数据源" :accent="SCRAPE_SETTINGS_ACCENT">
        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('source')">
          <template #info>
            <div class="settings-row__label">刮削数据源</div>
          </template>
          <template #control>
            <AppSelect v-model="settings.source" :options="sourceOptions" />
          </template>
        </SettingsRow>
        <template v-if="settings.source === 'metatube'">
          <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('metatube_url')">
            <template #info>
              <div class="settings-row__label">
                <span>MetaTube API 地址</span>
                <SettingsHelpTooltip title="MetaTube API 地址">
                  <p>自托管 MetaTube 服务的地址（无需 TMDB API Key），例如 https://your-metatube.example.com/。</p>
                  <p>默认地址为示例实例，请替换为你自己的部署。</p>
                </SettingsHelpTooltip>
              </div>
            </template>
            <template #control>
              <AppInput v-model="settings.metatube_url" placeholder="https://your-metatube.example.com/" autocomplete="off" />
            </template>
          </SettingsRow>
          <SettingsRow>
            <template #info>
              <div class="settings-row__label">测试连通性</div>
            </template>
            <template #control>
              <AppButton type="button" variant="secondary" size="sm" :disabled="testing" @click="testProvider">
                {{ testing ? "测试中…" : "测试 MetaTube" }}
              </AppButton>
            </template>
          </SettingsRow>
        </template>
      </SettingsCard>

      <template v-if="settings.source === 'tmdb' && props.showSharedReadOnly">
        <SettingsCard title="TMDB / 代理（共享，只读）" :accent="SCRAPE_SETTINGS_ACCENT">
          <template #head-aside>
            <p class="scrape-settings-tip">由「任务管理 → 目录整理 → 设置」统一管理，修改后全局生效。</p>
          </template>
          <template #head-actions>
            <AppButton type="button" variant="secondary" size="sm" @click="goOrganizeSettings">
              去目录整理修改
            </AppButton>
            <AppButton type="button" variant="secondary" size="sm" :disabled="testing" @click="testProvider">
              {{ testing ? "测试中…" : "测试连通性" }}
            </AppButton>
          </template>
          <SettingsRow>
            <template #info>
              <div class="settings-row__label">TMDB API Key</div>
            </template>
            <template #control>
              <AppInput :model-value="shared.tmdb_api_key" readonly placeholder="未配置" autocomplete="off" />
            </template>
          </SettingsRow>
          <SettingsRow>
            <template #info>
              <div class="settings-row__label">搜索语言</div>
            </template>
            <template #control>
              <AppInput :model-value="shared.tmdb_language" readonly />
            </template>
          </SettingsRow>
          <SettingsRow>
            <template #info>
              <div class="settings-row__label">请求间隔（毫秒）</div>
            </template>
            <template #control>
              <AppInput :model-value="String(shared.tmdb_request_interval_ms)" readonly />
            </template>
          </SettingsRow>
          <SettingsRow>
            <template #info>
              <div class="settings-row__label">代理</div>
            </template>
            <template #control>
              <SettingsBoolSegment :model-value="shared.proxy_enabled" label="启用代理访问 TMDB" disabled />
            </template>
          </SettingsRow>
          <template v-if="shared.proxy_enabled">
            <SettingsRow>
              <template #info>
                <div class="settings-row__label">代理地址</div>
              </template>
              <template #control>
                <AppInput :model-value="shared.proxy_url" readonly />
              </template>
            </SettingsRow>
            <SettingsRow>
              <template #info>
                <div class="settings-row__label">用户名</div>
              </template>
              <template #control>
                <AppInput :model-value="shared.proxy_username" readonly />
              </template>
            </SettingsRow>
          </template>
        </SettingsCard>
      </template>
    </template>
  </div>
</template>

<style scoped>
.scrape-settings-tip {
  margin: 0;
  padding: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.45;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.settings-row__label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
</style>
