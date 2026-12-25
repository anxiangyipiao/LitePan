<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import AppButton from "@/components/base/AppButton.vue";
import BusySpinner from "@/components/base/BusySpinner.vue";
import { searchMagnet, type MagnetSearchResult } from "@/api/magnetSearch";
import "@/styles/magnet.css";
import { addToQB } from "@/api/qb";
import { getApiErrorMessage } from "@/api/client";
import { formatSize } from "@/utils/format";
import { toast, copyTextToClipboard } from "@/composables/useToast";
import MagnetOfflineModal from "@/components/common/MagnetOfflineModal.vue";
import { useMagnetFavorites } from "@/composables/useMagnetFavorites";
import { useMagnetSites } from "@/composables/useMagnetSites";

const { refresh: refreshFavorites, isFavorited, toggle: toggleFavorite } = useMagnetFavorites();
const { sites, load: loadSites } = useMagnetSites();

const keyword = ref("");
const results = ref<MagnetSearchResult[]>([]);
const loading = ref(false);
const error = ref("");
const searched = ref(false);
const qbPushing = ref<Record<string, boolean>>({});
const offlineOpen = ref(false);
const offlineMagnet = ref("");
const offlineName = ref("");
const activeSite = ref(""); // 当前选中的站点 URL
let searchSeq = 0;

onMounted(async () => {
  void refreshFavorites();
  try {
    await loadSites();
  } catch {
    toast.error("磁力站点加载失败，请稍后重试");
  }
  if (!activeSite.value && sites.value.length > 0) {
    activeSite.value = sites.value[0].url;
  }
});

// 切换 tab 时清空旧结果（避免误以为还是上一个站的结果）
watch(activeSite, () => {
  searchSeq += 1;
  if (searched.value) {
    results.value = [];
    searched.value = false;
    error.value = "";
  }
});

async function search() {
  const q = keyword.value.trim();
  if (!q) {
    toast.warning("请输入搜索关键词");
    return;
  }
  if (!activeSite.value) {
    toast.warning("暂无可用的磁力镜像");
    return;
  }
  loading.value = true;
  error.value = "";
  const seq = ++searchSeq;
  try {
    const next = (await searchMagnet(q, activeSite.value)) ?? [];
    if (seq !== searchSeq) return;
    results.value = next;
    searched.value = true;
  } catch (e) {
    if (seq !== searchSeq) return;
    error.value = getApiErrorMessage(e, "搜索失败，请检查站点地址或代理配置");
    results.value = [];
  } finally {
    if (seq === searchSeq) loading.value = false;
  }
}

async function copyMagnet(r: MagnetSearchResult) {
  if (!r.magnet) {
    toast.warning("该结果没有磁力链");
    return;
  }
  await copyTextToClipboard(r.magnet, { successMessage: "磁力链已复制" });
}

async function pushToQB(r: MagnetSearchResult) {
  if (!r.magnet) {
    toast.warning("该结果没有磁力链");
    return;
  }
  const trackKey = String(r.hash || r.magnet || r.id || "");
  if (!trackKey) return;
  qbPushing.value[trackKey] = true;
  try {
    await addToQB(r.magnet);
    toast.success("已推送到 qBittorrent");
  } catch (e) {
    toast.error(getApiErrorMessage(e, "推送到 qB 失败，请检查 qB 地址与账号配置"));
  } finally {
    qbPushing.value[trackKey] = false;
  }
}

function openOffline(r: MagnetSearchResult) {
  if (!r.magnet) {
    toast.warning("该结果没有磁力链");
    return;
  }
  offlineMagnet.value = r.magnet;
  offlineName.value = r.name;
  offlineOpen.value = true;
}

async function toggleFav(r: MagnetSearchResult) {
  if (!r.hash) {
    toast.warning("该结果没有磁力 hash，无法收藏");
    return;
  }
  await toggleFavorite({
    hash: r.hash,
    name: r.name,
    size: r.size,
    seeders: r.seeders,
    leechers: r.leechers,
    date: r.date,
    category: r.category,
    magnet: r.magnet,
    view_url: r.view_url,
  });
}

function formatDate(unix: number): string {
  if (!unix) return "-";
  const d = new Date(unix * 1000);
  if (Number.isNaN(d.getTime())) return "-";
  const diff = Date.now() - d.getTime();
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
</script>

<template>
  <div class="magnet-page">
    <header class="magnet-page__head">
      <div class="magnet-page__hero">
        <!-- 左侧：标识 + 标题 + 描述 -->
        <div class="magnet-page__hero-info">
          <div class="magnet-page__icon">
            <i class="fa-solid fa-magnet" aria-hidden="true"></i>
          </div>
          <div class="magnet-page__hero-text">
            <h1 class="magnet-page__title">磁力搜索</h1>
            <p class="magnet-page__desc">输入番号或关键词，搜索磁力资源</p>
          </div>
        </div>

        <!-- 右侧：搜索框内嵌进横幅，消除右侧留白 -->
        <div class="magnet-page__hero-search">
          <div class="magnet-page__input-wrap">
            <i class="fa-solid fa-search magnet-page__input-icon" aria-hidden="true"></i>
            <input
              v-model="keyword"
              class="magnet-page__input"
              type="search"
              placeholder="输入番号或关键词，回车搜索"
              @keydown.enter="search"
            />
          </div>
          <AppButton type="button" variant="primary" :disabled="loading" @click="search">
            <i v-if="!loading" class="fa-solid fa-search" aria-hidden="true"></i>
            {{ loading ? "搜索中…" : "搜索" }}
          </AppButton>
        </div>
      </div>

      <!-- 镜像 tab 栏：选择本次搜索走哪个站 -->
      <div v-if="sites.length > 1" class="magnet-page__site-tabs" role="tablist">
        <button
          v-for="s in sites"
          :key="s.url"
          type="button"
          role="tab"
          :aria-selected="activeSite === s.url"
          :class="['magnet-page__site-tab', { 'magnet-page__site-tab--active': activeSite === s.url }]"
          @click="activeSite = s.url"
        >
          <i class="fa-solid fa-server" aria-hidden="true"></i>
          {{ s.label }}
        </button>
      </div>
      <div v-else-if="sites.length === 1" class="magnet-page__site-tabs magnet-page__site-tabs--single">
        <i class="fa-solid fa-server" aria-hidden="true"></i>
        当前镜像：<strong>{{ sites[0].label }}</strong>
      </div>
    </header>

    <p v-if="error" class="magnet-page__error">
      <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
      {{ error }}
    </p>

    <div v-if="!loading && !error && !searched" class="magnet-page__empty">
      <i class="fa-solid fa-magnet" aria-hidden="true"></i>
      <p>输入番号或关键词，搜索磁力资源</p>
    </div>
    <div v-else-if="!loading && !error && searched && results.length === 0" class="magnet-page__empty">
      <i class="fa-solid fa-inbox" aria-hidden="true"></i>
      <p>没有找到结果，换个关键词试试</p>
    </div>

    <div v-if="loading" class="magnet-page__loading">
      <BusySpinner :size="22" />
      <span>正在搜索…</span>
    </div>

    <div v-if="results.length" class="magnet-page__stats">
      <span class="magnet-page__stats-item">
        <i class="fa-solid fa-list" aria-hidden="true"></i>
        共 {{ results.length }} 条结果
      </span>
    </div>

    <ul v-if="results.length" class="magnet-page__list">
      <li v-for="r in results" :key="r.id" class="magnet-page__row">
        <div class="magnet-page__main">
          <div class="magnet-page__name" :title="r.name">{{ r.name }}</div>
          <div class="magnet-page__meta">
            <span v-if="r.category" class="magnet-page__tag magnet-page__tag--cat">
              <i class="fa-solid fa-folder-open" aria-hidden="true"></i>{{ r.category }}
            </span>
            <span class="magnet-page__tag magnet-page__tag--size">
              <i class="fa-solid fa-database" aria-hidden="true"></i>{{ formatSize(r.size) }}
            </span>
            <span class="magnet-page__tag magnet-page__tag--seed">
              <i class="fa-solid fa-arrow-up" aria-hidden="true"></i>{{ r.seeders }}
            </span>
            <span class="magnet-page__tag magnet-page__tag--leech">
              <i class="fa-solid fa-arrow-down" aria-hidden="true"></i>{{ r.leechers }}
            </span>
            <span class="magnet-page__tag magnet-page__tag--date">
              <i class="fa-regular fa-clock" aria-hidden="true"></i>{{ formatDate(r.date) }}
            </span>
          </div>
        </div>
        <div class="magnet-page__actions">
          <AppButton
            type="button"
            :variant="isFavorited(r.hash) ? 'primary' : 'secondary'"
            size="sm"
            :title="isFavorited(r.hash) ? '取消收藏' : '加入收藏'"
            :aria-label="isFavorited(r.hash) ? '取消收藏' : '加入收藏'"
            @click="toggleFav(r)"
          >
            <i :class="isFavorited(r.hash) ? 'fa-solid fa-star' : 'fa-regular fa-star'" aria-hidden="true"></i>
            {{ isFavorited(r.hash) ? "已收藏" : "收藏" }}
          </AppButton>
          <AppButton type="button" variant="secondary" size="sm" @click="copyMagnet(r)">
            <i class="fa-solid fa-copy" aria-hidden="true"></i>复制
          </AppButton>
          <AppButton
            type="button"
            variant="primary"
            size="sm"
            :disabled="!!qbPushing[String(r.hash || r.magnet || r.id || '')]"
            @click="pushToQB(r)"
          >
            <i class="fa-solid fa-download" aria-hidden="true"></i>
            {{ qbPushing[String(r.hash || r.magnet || r.id || '')] ? "推送中…" : "下载到 qB" }}
          </AppButton>
          <AppButton type="button" variant="secondary" size="sm" @click="openOffline(r)">
            <i class="fa-solid fa-cloud-arrow-down" aria-hidden="true"></i>离线
          </AppButton>
          <a
            v-if="r.view_url"
            :href="r.view_url"
            target="_blank"
            rel="noopener"
            class="magnet-page__link"
          >
            <i class="fa-solid fa-external-link-alt" aria-hidden="true"></i>详情
          </a>
        </div>
      </li>
    </ul>
    <MagnetOfflineModal :open="offlineOpen" :magnet="offlineMagnet" :magnet-name="offlineName" @close="offlineOpen = false" />
  </div>
</template>

<style scoped>
/* search 页容器（favorites 共享 @/styles/magnet.css 通用样式） */
.magnet-page {
  max-width: 960px;
  margin: 0 auto;
  padding: 28px 20px calc(20px + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
}

/* 内嵌搜索区：占据横幅剩余宽度 */
.magnet-page__hero-search {
  position: relative;
  z-index: 1;
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 10px;
  min-width: 280px;
  max-width: 560px;
  margin-left: auto;
}

.magnet-page__input-wrap {
  flex: 1 1 auto;
  min-width: 0;
  position: relative;
}

.magnet-page__input-icon {
  position: absolute;
  left: 14px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-muted);
  font-size: 14px;
  pointer-events: none;
}

.magnet-page__input {
  width: 100%;
  height: 44px;
  padding: 0 14px 0 38px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font-size: 14px;
  outline: none;
  box-shadow: var(--shadow-soft);
  transition: border-color 0.2s ease, box-shadow 0.2s ease, background-color 0.2s ease;
}
.magnet-page__input:focus {
  border-color: var(--brand);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

/* 横幅内的输入框/按钮：半透明玻璃质感 + 白色按钮，与渐变底色形成对比 */
.magnet-page__hero-search .magnet-page__input {
  border-color: rgba(255, 255, 255, 0.35);
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
  box-shadow: none;
  height: 46px;
}
.magnet-page__hero-search .magnet-page__input::placeholder {
  color: rgba(255, 255, 255, 0.78);
}
.magnet-page__hero-search .magnet-page__input:focus {
  border-color: #fff;
  background: rgba(255, 255, 255, 0.24);
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.18);
}
.magnet-page__hero-search .magnet-page__input-icon {
  color: rgba(255, 255, 255, 0.88);
}
.magnet-page__hero-search .btn--primary {
  background: #fff;
  color: var(--brand-strong);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.12);
  height: 46px;
  padding-left: 18px;
  padding-right: 18px;
}
.magnet-page__hero-search .btn--primary:not(:disabled):hover {
  background: rgba(255, 255, 255, 0.92);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
}
.magnet-page__hero-search .btn--primary:disabled {
  background: #fff;
  color: var(--brand-strong);
  opacity: 0.6;
}

/* search 页专属：768px 时 .magnet-page 自身的 padding 调整 */
@media (max-width: 768px) {
  .magnet-page {
    padding: 22px 16px calc(18px + env(safe-area-inset-bottom, 0px));
  }
}

@media (max-width: 640px) {
  .magnet-page {
    padding: 18px 12px calc(16px + env(safe-area-inset-bottom, 0px));
  }
}

/* 镜像 tab 栏 */
.magnet-page__site-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 12px 0 0;
}
.magnet-page__site-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-muted);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
}
.magnet-page__site-tab:hover {
  border-color: var(--brand);
  color: var(--text);
}
.magnet-page__site-tab--active {
  background: var(--brand);
  border-color: var(--brand);
  color: #fff;
}
.magnet-page__site-tabs--single {
  font-size: 12px;
  color: var(--text-muted);
  padding: 6px 0;
}
.magnet-page__site-tabs--single strong {
  color: var(--text);
  margin-left: 4px;
}
</style>
