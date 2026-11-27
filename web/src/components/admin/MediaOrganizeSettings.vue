<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { getApiErrorMessage } from "@/api/client";
import {
  fetchMediaOrganizeSettings,
  saveMediaOrganizeSettings,
  testMediaOrganizeTmdb,
  type MediaOrganizeSettings,
} from "@/api/mediaOrganize";
import AppButton from "@/components/base/AppButton.vue";
import AppInput from "@/components/base/AppInput.vue";
import AppSelect from "@/components/base/AppSelect.vue";
import SettingsBoolSegment from "@/components/admin/SettingsBoolSegment.vue";
import SettingsCard from "@/components/admin/SettingsCard.vue";
import SettingsHelpTooltip from "@/components/admin/SettingsHelpTooltip.vue";
import SettingsRow from "@/components/admin/SettingsRow.vue";
import TmdbHostsHelpTip from "@/components/admin/TmdbHostsHelpTip.vue";
import { useSettingsForm, bindSettingsPanelExpose } from "@/composables/useSettingsForm";
import { useSettingsLoad } from "@/composables/useSettingsLoad";
import { toast } from "@/composables/useToast";
import "@/styles/admin-shared.css";

const ORGANIZE_SETTINGS_ACCENT = "#10b981";
const ALL_TAG_KEYS = ["screen_size", "frame_rate", "video_codec", "audio_codec", "audio_channels"] as const;
const TAG_LABELS: Record<string, string> = {
  screen_size: "分辨率",
  frame_rate: "帧率",
  video_codec: "视频编码",
  audio_codec: "音频编码",
  audio_channels: "声道数",
};

const tmdbLanguageOptions = [
  { value: "zh-CN", label: "简体中文" },
  { value: "zh-TW", label: "繁体中文" },
  { value: "en-US", label: "English" },
];

const conflictPolicyOptions = [
  { value: "skip", label: "跳过（推荐）" },
  { value: "overwrite", label: "覆盖" },
];

const { loading, loaded, runLoad } = useSettingsLoad();
const saving = ref(false);
const tmdbTesting = ref(false);
const draggingTagIndex = ref<number | null>(null);
const insertIndex = ref<number | null>(null);
const tagEditorRef = ref<HTMLElement | null>(null);

const tagGhost = reactive({
  visible: false,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  label: "",
});

let pendingTagDrag: {
  index: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
} | null = null;

const tagGhostStyle = computed(() => ({
  left: `${tagGhost.x}px`,
  top: `${tagGhost.y}px`,
  width: `${tagGhost.width}px`,
  height: `${tagGhost.height}px`,
}));

const {
  settings,
  isDirty: settingsChanged,
  isFieldChanged,
  snapshotBaseline,
  revert: revertToBaseline,
} = useSettingsForm<MediaOrganizeSettings>({
  proxy_enabled: false,
  proxy_url: "",
  proxy_username: "",
  proxy_password: "",
  tmdb_api_key: "",
  tmdb_language: "zh-CN",
  api_request_interval_ms: 300,
  tmdb_request_interval_ms: 250,
  tmdb_image_cache_hours: 168,
  tmdb_list_cache_hours: 1,
  tmdb_search_cache_hours: 1,
  tmdb_detail_cache_hours: 24,
  file_extensions: "",
  metadata_extensions: "",
  media_tag_order: "",
  align_media_tags: false,
  max_works_per_run: 50,
  overwrite_existing: false,
});
const tagOrder = reactive<string[]>([...ALL_TAG_KEYS]);

const disabledTags = computed(() => ALL_TAG_KEYS.filter((k) => !tagOrder.includes(k)));

const conflictPolicy = computed({
  get: () => (settings.overwrite_existing ? "overwrite" : "skip"),
  set: (val: string) => {
    settings.overwrite_existing = val === "overwrite";
  },
});

function parseMediaTagOrder(raw: MediaOrganizeSettings["media_tag_order"]): string[] | null {
  if (Array.isArray(raw)) return raw.filter((k) => ALL_TAG_KEYS.includes(k as (typeof ALL_TAG_KEYS)[number]));
  if (typeof raw === "string" && raw.trim()) {
    try {
      let parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "string") parsed = JSON.parse(parsed);
      if (Array.isArray(parsed)) {
        return parsed.filter((k) => ALL_TAG_KEYS.includes(k as (typeof ALL_TAG_KEYS)[number]));
      }
    } catch {
      return null;
    }
  }
  return null;
}

function syncTagsFromSettings() {
  const order = parseMediaTagOrder(settings.media_tag_order);
  tagOrder.splice(0, tagOrder.length, ...(order ?? [...ALL_TAG_KEYS]));
}

function flushTagOrderToSettings() {
  settings.media_tag_order = JSON.stringify([...tagOrder]);
}

function removeTag(key: string) {
  const idx = tagOrder.indexOf(key);
  if (idx >= 0) tagOrder.splice(idx, 1);
  flushTagOrderToSettings();
}

function addTag(key: string) {
  if (!tagOrder.includes(key)) tagOrder.push(key);
  flushTagOrderToSettings();
}

function startTagPointerDrag(index: number, e: PointerEvent) {
  if (e.button !== 0 || draggingTagIndex.value !== null) return;
  if ((e.target as HTMLElement | null)?.closest(".tag-chip__remove")) return;
  const chip = e.currentTarget as HTMLElement;
  const rect = chip.getBoundingClientRect();
  pendingTagDrag = {
    index,
    startX: e.clientX,
    startY: e.clientY,
    offsetX: e.clientX - rect.left,
    offsetY: e.clientY - rect.top,
    width: rect.width,
    height: rect.height,
  };
  document.addEventListener("pointermove", handleTagPointerMove);
  document.addEventListener("pointerup", finishTagPointerDrag);
  document.addEventListener("pointercancel", cancelTagPointerDrag);
}

function beginTagDrag(e: PointerEvent) {
  if (!pendingTagDrag) return;
  const index = pendingTagDrag.index;
  draggingTagIndex.value = index;
  insertIndex.value = index;
  tagGhost.visible = true;
  tagGhost.label = TAG_LABELS[tagOrder[index]] ?? tagOrder[index];
  tagGhost.width = pendingTagDrag.width;
  tagGhost.height = pendingTagDrag.height;
  tagGhost.x = e.clientX - pendingTagDrag.offsetX;
  tagGhost.y = e.clientY - pendingTagDrag.offsetY;
  document.body.classList.add("mo-tag-dragging");
}

function handleTagPointerMove(e: PointerEvent) {
  if (!pendingTagDrag) return;
  const dx = Math.abs(e.clientX - pendingTagDrag.startX);
  const dy = Math.abs(e.clientY - pendingTagDrag.startY);
  if (draggingTagIndex.value === null) {
    if (dx < 4 && dy < 4) return;
    beginTagDrag(e);
  }
  e.preventDefault();
  tagGhost.x = e.clientX - pendingTagDrag.offsetX;
  tagGhost.y = e.clientY - pendingTagDrag.offsetY;
  updateInsertIndex(e.clientX, e.clientY);
}

function updateInsertIndex(clientX: number, clientY: number) {
  const root = tagEditorRef.value;
  if (!root || draggingTagIndex.value === null) return;

  const chips = Array.from(root.querySelectorAll<HTMLElement>(".tag-chip[data-tag-index]"));
  if (!chips.length) {
    insertIndex.value = 0;
    return;
  }

  const rowChips = chips.filter((el) => {
    const rect = el.getBoundingClientRect();
    return clientY >= rect.top - 12 && clientY <= rect.bottom + 12;
  });
  const targets = (rowChips.length ? rowChips : chips).sort(
    (a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left,
  );

  for (const el of targets) {
    const rect = el.getBoundingClientRect();
    const tagIndex = Number(el.dataset.tagIndex);
    if (Number.isNaN(tagIndex)) continue;
    if (clientX < rect.left + rect.width / 2) {
      insertIndex.value = tagIndex;
      return;
    }
  }

  const lastIndex = Number(targets[targets.length - 1].dataset.tagIndex);
  insertIndex.value = Number.isNaN(lastIndex) ? tagOrder.length : lastIndex + 1;
}

function applyTagMove(from: number, insert: number) {
  if (insert === from || insert === from + 1) return;
  const item = tagOrder.splice(from, 1)[0];
  const target = from < insert ? insert - 1 : insert;
  tagOrder.splice(target, 0, item);
  flushTagOrderToSettings();
}

function finishTagPointerDrag() {
  if (draggingTagIndex.value !== null && insertIndex.value !== null) {
    applyTagMove(draggingTagIndex.value, insertIndex.value);
  }
  endTagDrag();
  cleanupTagPointerListeners();
}

function cancelTagPointerDrag() {
  endTagDrag();
  cleanupTagPointerListeners();
}

function cleanupTagPointerListeners() {
  pendingTagDrag = null;
  document.removeEventListener("pointermove", handleTagPointerMove);
  document.removeEventListener("pointerup", finishTagPointerDrag);
  document.removeEventListener("pointercancel", cancelTagPointerDrag);
}

function endTagDrag() {
  draggingTagIndex.value = null;
  insertIndex.value = null;
  tagGhost.visible = false;
  document.body.classList.remove("mo-tag-dragging");
}

onBeforeUnmount(() => {
  cleanupTagPointerListeners();
  endTagDrag();
});

async function loadSettings(options?: { silent?: boolean }) {
  await runLoad(async () => {
    const data = await fetchMediaOrganizeSettings();
    Object.assign(settings, data);
    if (settings.max_works_per_run == null) settings.max_works_per_run = 50;
    syncTagsFromSettings();
    snapshotBaseline();
  }, "加载整理设置失败", options);
}

async function saveSettings() {
  if (!settingsChanged.value) return;
  saving.value = true;
  try {
    flushTagOrderToSettings();
    const data = await saveMediaOrganizeSettings({ ...settings });
    Object.assign(settings, data);
    syncTagsFromSettings();
    snapshotBaseline();
    toast.success("整理设置已保存");
  } catch (e) {
    toast.error(getApiErrorMessage(e, "保存整理设置失败"));
  } finally {
    saving.value = false;
  }
}

async function testTmdb() {
  tmdbTesting.value = true;
  try {
    const result = await testMediaOrganizeTmdb({
      tmdb_api_key: settings.tmdb_api_key,
      tmdb_language: settings.tmdb_language,
      proxy_enabled: settings.proxy_enabled,
      proxy_url: settings.proxy_url,
      proxy_username: settings.proxy_username,
      proxy_password: settings.proxy_password,
    });
    if (result.ok) {
      toast.success(`TMDB 连通正常（语言：${result.language ?? settings.tmdb_language}）。请确认已点击「保存设置」，再重新生成整理计划。`);
    } else {
      toast.error("TMDB 连通测试失败");
    }
  } catch (e) {
    toast.error(getApiErrorMessage(e, "TMDB 测试失败"));
  } finally {
    tmdbTesting.value = false;
  }
}

onMounted(() => {
  void loadSettings();
});

function revertPanelSettings() {
  revertToBaseline();
  syncTagsFromSettings();
}

defineExpose(
  bindSettingsPanelExpose({
    isDirty: settingsChanged,
    saving,
    save: saveSettings,
    reload: () => loadSettings({ silent: loaded.value }),
    revert: revertPanelSettings,
  }),
);
</script>

<template>
  <div class="mo-settings">
    <div v-if="loading" class="settings-card__loading">加载中…</div>

    <template v-else>
      <SettingsCard title="代理设置" :accent="ORGANIZE_SETTINGS_ACCENT">
        <template #head-aside>
          <div class="mo-settings-aside">
            <p class="mo-settings-tip">刮削、目录整理、影视海报墙共用此配置；修改后全局生效。</p>
            <TmdbHostsHelpTip />
          </div>
        </template>
        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('proxy_enabled')">
          <template #info>
            <div class="settings-row__label"><span>启用代理</span></div>
          </template>
          <template #control>
            <SettingsBoolSegment v-model="settings.proxy_enabled" label="启用代理" />
          </template>
        </SettingsRow>

        <template v-if="settings.proxy_enabled">
          <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('proxy_url')">
            <template #info>
              <div class="settings-row__label"><span>代理地址</span></div>
            </template>
            <template #control>
              <AppInput v-model="settings.proxy_url" placeholder="http://127.0.0.1:1080 或 socks5://127.0.0.1:1080" />
            </template>
          </SettingsRow>

          <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('proxy_username')">
            <template #info>
              <div class="settings-row__label"><span>代理用户名</span></div>
            </template>
            <template #control>
              <AppInput
                v-model="settings.proxy_username"
                autocomplete="off"
                placeholder="可选"
              />
            </template>
          </SettingsRow>

          <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('proxy_password')">
            <template #info>
              <div class="settings-row__label"><span>代理密码</span></div>
            </template>
            <template #control>
              <AppInput v-model="settings.proxy_password" type="password" autocomplete="new-password" placeholder="可选" />
            </template>
          </SettingsRow>
        </template>
      </SettingsCard>

      <SettingsCard title="TMDB 设置" :accent="ORGANIZE_SETTINGS_ACCENT">
        <template #head-aside>
          <p class="mo-settings-tip">刮削、目录整理、影视海报墙共用此配置；修改后全局生效。</p>
        </template>
        <template #head-actions>
          <AppButton type="button" variant="secondary" size="sm" :disabled="tmdbTesting" @click="testTmdb">
            {{ tmdbTesting ? "测试中…" : "测试连通性" }}
          </AppButton>
        </template>

        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('tmdb_api_key')">
          <template #info>
            <div class="settings-row__label"><span>TMDB API Key</span></div>
          </template>
          <template #control>
            <AppInput v-model="settings.tmdb_api_key" placeholder="请填写 TMDB API Key（必填）" />
          </template>
        </SettingsRow>

        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('tmdb_language')">
          <template #info>
            <div class="settings-row__label"><span>TMDB 语言（影响搜索和命名）</span></div>
          </template>
          <template #control>
            <AppSelect v-model="settings.tmdb_language" :options="tmdbLanguageOptions" />
          </template>
        </SettingsRow>

        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('tmdb_image_cache_hours')">
          <template #info>
            <div class="settings-row__label"><span>TMDB 图片缓存（小时）</span></div>
          </template>
          <template #control>
            <AppInput v-model="settings.tmdb_image_cache_hours" type="number" min="0" max="2160" />
          </template>
        </SettingsRow>

        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('tmdb_list_cache_hours')">
          <template #info>
            <div class="settings-row__label"><span>TMDB 榜单缓存（小时）</span></div>
          </template>
          <template #control>
            <AppInput v-model="settings.tmdb_list_cache_hours" type="number" min="0" max="2160" />
          </template>
        </SettingsRow>

        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('tmdb_search_cache_hours')">
          <template #info>
            <div class="settings-row__label"><span>TMDB 搜索缓存（小时）</span></div>
          </template>
          <template #control>
            <AppInput v-model="settings.tmdb_search_cache_hours" type="number" min="0" max="2160" />
          </template>
        </SettingsRow>

        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('tmdb_detail_cache_hours')">
          <template #info>
            <div class="settings-row__label"><span>TMDB 详情缓存（小时）</span></div>
          </template>
          <template #control>
            <AppInput v-model="settings.tmdb_detail_cache_hours" type="number" min="0" max="2160" />
          </template>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard title="API 请求节流" :accent="ORGANIZE_SETTINGS_ACCENT">
        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('api_request_interval_ms')">
          <template #info>
            <div class="settings-row__label"><span>API 额外补偿间隔（毫秒）</span></div>
          </template>
          <template #control>
            <AppInput v-model="settings.api_request_interval_ms" type="number" min="100" max="10000" />
          </template>
        </SettingsRow>

        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('tmdb_request_interval_ms')">
          <template #info>
            <div class="settings-row__label"><span>TMDB 请求间隔（毫秒）</span></div>
          </template>
          <template #control>
            <AppInput v-model="settings.tmdb_request_interval_ms" type="number" min="100" max="5000" />
          </template>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard title="文件识别与整理规则" :accent="ORGANIZE_SETTINGS_ACCENT">
        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('file_extensions')">
          <template #info>
            <div class="settings-row__label"><span>媒体文件后缀（分号分隔）</span></div>
          </template>
          <template #control>
            <AppInput v-model="settings.file_extensions" placeholder="mkv;mp4;avi;ts;mov…" />
          </template>
        </SettingsRow>

        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('metadata_extensions')">
          <template #info>
            <div class="settings-row__label"><span>元数据文件后缀（分号分隔）</span></div>
          </template>
          <template #control>
            <AppInput v-model="settings.metadata_extensions" placeholder="nfo;ass;srt;sub…" />
          </template>
        </SettingsRow>

        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('max_works_per_run')">
          <template #info>
            <div class="settings-row__label">
              <span>每次最多整理作品数</span>
              <SettingsHelpTooltip title="分批整理说明">
                <p>每次生成计划最多包含这么多部作品（一部电影或一部剧集算 1 部），达到上限后停止扫描。</p>
                <p>已整理过的（带 tmdb 标识）不计入此数。</p>
                <p>执行完后再次生成计划即可处理剩余作品。0 表示不限制（不推荐用于大库）。</p>
              </SettingsHelpTooltip>
            </div>
          </template>
          <template #control>
            <AppInput v-model="settings.max_works_per_run" type="number" min="0" max="10000" placeholder="50" />
          </template>
        </SettingsRow>

        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('overwrite_existing')">
          <template #info>
            <div class="settings-row__label">
              <span>同名冲突处理</span>
              <SettingsHelpTooltip title="同名冲突处理说明">
                <p>执行整理时，若目标目录已存在同名文件：</p>
                <p><b>跳过</b>：保留目标已有文件，跳过该项（推荐，更安全）</p>
                <p><b>覆盖</b>：先删除目标已有同名文件，再写入新文件</p>
              </SettingsHelpTooltip>
            </div>
          </template>
          <template #control>
            <AppSelect v-model="conflictPolicy" :options="conflictPolicyOptions" />
          </template>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard title="媒体信息标签排序" :accent="ORGANIZE_SETTINGS_ACCENT">
        <SettingsRow :show-changed-badge="true" :changed="isFieldChanged('align_media_tags')">
          <template #info>
            <div class="settings-row__label">
              <span>强迫症模式</span>
              <SettingsHelpTooltip title="强迫症模式说明">
                <p>开启后，同一后缀文件将保持媒体信息一致。</p>
              </SettingsHelpTooltip>
            </div>
          </template>
          <template #control>
            <SettingsBoolSegment v-model="settings.align_media_tags" label="强迫症模式" />
          </template>
        </SettingsRow>

        <div class="mo-tag-row">
          <SettingsRow
            :show-changed-badge="true"
            :changed="isFieldChanged('media_tag_order')"
          >
            <template #info>
              <div class="settings-row__label">
                <span>媒体信息顺序</span>
                <SettingsHelpTooltip title="媒体信息顺序说明">
                  <p>拖拽标签调整顺序，点击 × 移除。文件名按此顺序生成媒体信息。</p>
                </SettingsHelpTooltip>
              </div>
            </template>
            <template #control>
              <div class="mo-tag-editor">
                <div
                  ref="tagEditorRef"
                  class="mo-tag-editor__active"
                  :class="{ 'mo-tag-editor__active--dragging': draggingTagIndex !== null }"
                >
                  <template v-if="draggingTagIndex === null">
                    <span
                      v-for="(key, index) in tagOrder"
                      :key="key"
                      class="tag-chip"
                      :data-tag-index="index"
                      @pointerdown="startTagPointerDrag(index, $event)"
                    >
                      <span class="tag-chip__text">{{ TAG_LABELS[key] }}</span>
                      <span class="tag-chip__remove" @click.stop="removeTag(key)">×</span>
                    </span>
                    <span v-if="tagOrder.length === 0" class="mo-tag-editor__placeholder">点击下方标签添加</span>
                  </template>
                  <template v-else>
                    <template v-for="slot in tagOrder.length + 1" :key="`tag-slot-${slot - 1}`">
                      <span
                        v-if="insertIndex === slot - 1"
                        class="tag-insert-preview"
                        :data-insert-index="slot - 1"
                      />
                      <span
                        v-if="slot - 1 < tagOrder.length && slot - 1 !== draggingTagIndex"
                        :key="tagOrder[slot - 1]"
                        class="tag-chip"
                        :data-tag-index="slot - 1"
                      >
                        <span class="tag-chip__text">{{ TAG_LABELS[tagOrder[slot - 1]] }}</span>
                        <span class="tag-chip__remove" @click.stop="removeTag(tagOrder[slot - 1])">×</span>
                      </span>
                    </template>
                  </template>
                </div>
                <Teleport to="body">
                  <span
                    v-if="tagGhost.visible"
                    class="tag-chip tag-chip--ghost"
                    :style="tagGhostStyle"
                  >
                    <span class="tag-chip__text">{{ tagGhost.label }}</span>
                    <span class="tag-chip__remove tag-chip__remove--ghost" aria-hidden="true">×</span>
                  </span>
                </Teleport>
                <div v-if="disabledTags.length" class="mo-tag-editor__pool">
                  <span
                    v-for="key in disabledTags"
                    :key="key"
                    class="tag-chip tag-chip--add"
                    @click="addTag(key)"
                  >
                    <span class="tag-chip__addon">+</span>
                    <span class="tag-chip__text">{{ TAG_LABELS[key] }}</span>
                  </span>
                </div>
              </div>
            </template>
          </SettingsRow>
        </div>
      </SettingsCard>
    </template>
  </div>
</template>

<style scoped>
.mo-settings {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.mo-settings-aside {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.mo-settings-tip {
  margin: 0;
  padding: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.45;
}

.mo-settings__card-head {
  display: flex;
  justify-content: flex-end;
  margin: -4px 0 8px;
}

.mo-tag-row :deep(.settings-row) {
  align-items: flex-start;
}

.mo-tag-row :deep(.settings-row__info) {
  padding-top: 4px;
}

.mo-tag-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.mo-tag-editor__active {
  --tag-chip-width: calc(4em + 40px);
  --tag-chip-height: 32px;
}

.mo-tag-editor__active,
.mo-tag-editor__pool {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.mo-tag-editor__active--dragging {
  flex-wrap: nowrap;
}

:global(body.mo-tag-dragging) {
  cursor: grabbing;
  user-select: none;
}

.mo-tag-editor__placeholder {
  font-size: 13px;
  color: var(--text-muted);
}

.tag-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  box-sizing: border-box;
  flex: 0 0 var(--tag-chip-width, calc(4em + 40px));
  width: var(--tag-chip-width, calc(4em + 40px));
  min-height: var(--tag-chip-height, 32px);
  padding: 6px 10px;
  background: color-mix(in srgb, var(--brand) 10%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--brand) 25%, var(--border));
  border-radius: 6px;
  font-size: 13px;
  line-height: 1.2;
  color: var(--brand);
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.tag-chip:active {
  cursor: grabbing;
}

.tag-insert-preview {
  display: inline-flex;
  box-sizing: border-box;
  flex: 0 0 var(--tag-chip-width, calc(4em + 40px));
  width: var(--tag-chip-width, calc(4em + 40px));
  height: var(--tag-chip-height, 32px);
  min-height: var(--tag-chip-height, 32px);
  border: 1px dashed var(--brand);
  border-radius: 6px;
  background: color-mix(in srgb, var(--brand) 6%, transparent);
}

.tag-chip--ghost {
  position: fixed;
  z-index: 10000;
  margin: 0;
  pointer-events: none;
  cursor: grabbing;
  box-sizing: border-box;
  box-shadow: 0 8px 20px color-mix(in srgb, var(--brand) 22%, transparent);
}

.tag-chip__text {
  flex: 0 0 4em;
  width: 4em;
  text-align: center;
  font-weight: 500;
}

.tag-chip__addon {
  flex: 0 0 12px;
  width: 12px;
  text-align: center;
  font-weight: 500;
}

.tag-chip__remove {
  flex: 0 0 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  font-size: 12px;
  cursor: pointer;
}

.tag-chip__remove:hover {
  background: color-mix(in srgb, var(--brand) 20%, transparent);
}

.tag-chip__remove--ghost {
  visibility: hidden;
  pointer-events: none;
}

.tag-chip--add {
  cursor: pointer;
  flex: 0 0 calc(4em + 28px);
  width: calc(4em + 28px);
  min-height: var(--tag-chip-height, 32px);
  background: var(--surface-sunken);
  border: 1px dashed var(--border-soft);
  color: var(--text-muted);
}

.tag-chip--add .tag-chip__text {
  color: var(--text-muted);
}

.tag-chip--add:hover {
  background: color-mix(in srgb, var(--brand) 8%, var(--surface));
  border-color: color-mix(in srgb, var(--brand) 40%, var(--border));
  color: var(--brand);
}
</style>
