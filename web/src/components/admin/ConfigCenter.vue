<script setup lang="ts">
import { computed, defineAsyncComponent, h, onMounted, type Component } from "vue";
import { useRoute, useRouter } from "vue-router";
import SettingsPanelHost from "@/components/admin/SettingsPanelHost.vue";
import { useSectionTabRoute } from "@/composables/useSectionTabRoute";
import "@/styles/admin-shared.css";

/**
 * 设置中心：把原本散落在「系统设置 / 任务管理 / 辅助工具 / 文件共享」里的
 * 配置面板收敛到一处。内部直接复用现有面板（各自 load/save），不复制字段、
 * 不重写后端接口，仅用统一的 Section 导航 + 每个面板的保存条把它们串起来。
 */
defineProps<{ forcePasswordChange?: boolean; passwordChangeReason?: string }>();

function lazy(loader: () => Promise<unknown>): Component {
  return defineAsyncComponent({
    loader: loader as never,
    // loading 由各面板自身的骨架态承担，不额外插 spinner，避免布局抖动。
    delay: 200,
    timeout: 15000,
  });
}

const StrmSettingsPanel = lazy(() => import("@/components/admin/StrmSettingsPanel.vue"));
const CacheSettingsPanel = lazy(() => import("@/components/admin/CacheSettingsPanel.vue"));
const MediaOrganizeSettings = lazy(() => import("@/components/admin/MediaOrganizeSettings.vue"));
const StrmScrapeSettings = lazy(() => import("@/components/admin/StrmScrapeSettings.vue"));
const ProxyToolsPanel = lazy(() => import("@/components/admin/ProxyToolsPanel.vue"));
const WebDAVSettings = lazy(() => import("@/components/admin/WebDAVSettings.vue"));
const SettingsCategoryPanel = lazy(() => import("@/components/admin/SettingsCategoryPanel.vue"));

interface Section {
  key: string;
  label: string;
  icon: string;
  desc: string;
}
const sections: Section[] = [
  { key: "homepage", label: "首页与访问", icon: "fa-solid fa-house", desc: "WebDAV 访问与匿名首页" },
  { key: "cache", label: "缓存与性能", icon: "fa-solid fa-gauge-high", desc: "元数据缓存、WebDAV 缓存" },
  { key: "media", label: "媒体库与元数据", icon: "fa-solid fa-film", desc: "TMDB / 代理、命名规则、STRM 刮削数据源" },
  { key: "playback", label: "播放与反代", icon: "fa-solid fa-play", desc: "STRM 生成策略、Emby / 飞牛反代与刷库" },
  { key: "download", label: "下载与订阅", icon: "fa-solid fa-download", desc: "qBittorrent、磁力站点与代理、RSS 默认间隔" },
  { key: "advanced", label: "高级与账号", icon: "fa-solid fa-sliders", desc: "运维日志设置；安全与 API 秘钥" },
];
const sectionKeys = sections.map((s) => s.key);

const route = useRoute();
const router = useRouter();
const { activeTab, setActiveTab } = useSectionTabRoute("homepage", sectionKeys);
const current = computed(() => sections.find((s) => s.key === activeTab.value) ?? sections[0]);

const DOWNLOAD_KEYS = [
  "qb_url", "qb_username", "qb_password", "qb_save_path", "qb_category",
  "magnet_search_sites", "magnet_search_proxy_url", "magnet_search_proxy_username", "magnet_search_proxy_password",
  "rss_default_fetch_interval_minutes",
];
const ADVANCED_KEYS = ["auth_active_refresh_enabled", "log_level", "log_retention_days"];
const helpText: Record<string, string> = {
  magnet_search_sites: "磁力站点 JSON 数组。nyaa 站点不可直连时请在下方配置代理。",
  rss_default_fetch_interval_minutes: "新建 RSS 订阅未单独指定间隔时采用的默认值。",
  log_retention_days: "超过天数的日志将在启动时自动清理。",
};

function categoryPanel(keys: string[], title: string, accent: string): Component {
  return {
    name: "CategoryPanel",
    setup() {
      return () => h(SettingsCategoryPanel, { keys, title, accent, help: helpText });
    },
  };
}
// 组件定义必须在 setup 期只创建一次，否则每次渲染都是新类型导致面板反复重挂载。
const DownloadPanel = categoryPanel(DOWNLOAD_KEYS, "下载与磁力", "#10b981");
const AdvancedPanel = categoryPanel(ADVANCED_KEYS, "运维与日志", "#f59e0b");
// 旧入口 ?page=settings&tab=xxx 重定向到设置中心对应分区。
onMounted(() => {
  const legacy = String(route.query.tab ?? "");
  const map: Record<string, string> = {
    homepage: "homepage",
    services: "download",
    apiKeys: "advanced",
    security: "advanced",
  };
  if (legacy && map[legacy] && map[legacy] !== activeTab.value) setActiveTab(map[legacy]);
});
</script>

<template>
  <div class="config-center">
    <aside class="config-center__nav" aria-label="设置分类">
      <h2 class="config-center__nav-title">设置中心</h2>
      <button
        v-for="s in sections"
        :key="s.key"
        type="button"
        class="config-center__nav-item"
        :class="{ 'is-active': activeTab === s.key }"
        @click="setActiveTab(s.key)"
      >
        <i :class="s.icon" aria-hidden="true"></i>
        <span>{{ s.label }}</span>
      </button>
    </aside>

    <section class="config-center__content">
      <header class="config-center__head">
        <h1>{{ current.label }}</h1>
        <p>{{ current.desc }}</p>
      </header>

      <div class="config-center__body">
        <template v-if="activeTab === 'homepage'">
          <WebDAVSettings />
        </template>
        <template v-else-if="activeTab === 'cache'">
          <SettingsPanelHost :panel="CacheSettingsPanel" />
        </template>
        <template v-else-if="activeTab === 'media'">
          <SettingsPanelHost :panel="MediaOrganizeSettings" />
          <SettingsPanelHost :panel="StrmScrapeSettings" />
        </template>
        <template v-else-if="activeTab === 'playback'">
          <SettingsPanelHost :panel="StrmSettingsPanel" />
          <ProxyToolsPanel />
        </template>
        <template v-else-if="activeTab === 'download'">
          <SettingsPanelHost :panel="DownloadPanel" />
        </template>
        <template v-else>
          <SettingsPanelHost :panel="AdvancedPanel" />
          <div class="config-center__redirect">
            <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
            <div>
              <h3>账号安全与 API 秘钥</h3>
              <p>为不与强制改密流程冲突，这两项仍保留在「系统设置」中。</p>
            </div>
            <button type="button" class="config-center__link" @click="router.push({ path: '/admin', query: { page: 'settings' } })">
              前往系统设置
            </button>
          </div>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.config-center { display: flex; gap: 20px; align-items: flex-start; }
.config-center__nav {
  flex: 0 0 200px; position: sticky; top: 16px; display: flex; flex-direction: column; gap: 4px;
  padding: 14px 10px; border: 1px solid var(--border-soft); border-radius: var(--radius-md);
  background: var(--surface); box-shadow: var(--shadow-card);
}
.config-center__nav-title {
  margin: 2px 8px 12px; font-size: var(--font-size-sm); font-weight: var(--font-weight-bold);
  color: var(--text-muted); letter-spacing: 0.04em;
}
.config-center__nav-item {
  display: flex; align-items: center; gap: 10px; padding: 9px 12px; border: none;
  border-radius: var(--radius-sm); background: transparent; color: var(--text-regular);
  font-size: var(--font-size-sm); text-align: left; cursor: pointer;
  transition: background var(--transition), color var(--transition);
}
.config-center__nav-item:hover { background: var(--surface-sunken); color: var(--text); }
.config-center__nav-item.is-active {
  background: color-mix(in srgb, var(--brand) 12%, var(--surface));
  color: var(--brand-strong, var(--brand)); font-weight: var(--font-weight-medium);
}
.config-center__nav-item i { width: 18px; text-align: center; }
.config-center__content { flex: 1; min-width: 0; }
.config-center__head { margin-bottom: 16px; }
.config-center__head h1 { margin: 0 0 4px; font-size: var(--font-size-xl); font-weight: var(--font-weight-bold); color: var(--text); }
.config-center__head p { margin: 0; font-size: var(--font-size-sm); color: var(--text-muted); }
.config-center__body { display: flex; flex-direction: column; gap: 16px; }
.config-center__body > * { min-width: 0; }
.config-center__redirect {
  display: flex; align-items: center; gap: 16px; padding: 24px; border: 1px dashed var(--border);
  border-radius: var(--radius-md); background: var(--surface);
}
.config-center__redirect i { font-size: 28px; color: var(--brand); }
.config-center__redirect h3 { margin: 0 0 4px; font-size: var(--font-size-md); color: var(--text); }
.config-center__redirect p { margin: 0; font-size: var(--font-size-sm); color: var(--text-muted); }
.config-center__link {
  margin-left: auto; flex-shrink: 0; padding: 8px 16px; border: none; border-radius: var(--radius-sm);
  background: var(--brand); color: var(--text-on-brand); font-weight: var(--font-weight-medium); cursor: pointer;
}
@media (max-width: 900px) {
  .config-center { flex-direction: column; }
  .config-center__nav { position: static; flex: 1 1 auto; width: 100%; flex-direction: row; flex-wrap: wrap; }
  .config-center__nav-title { width: 100%; margin: 2px 8px 4px; }
  .config-center__nav-item { flex: 1 1 auto; }
}
</style>
