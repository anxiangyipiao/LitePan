<script setup lang="ts">
import { computed, defineAsyncComponent, h, onMounted, type Component } from "vue";
import { useRoute } from "vue-router";
import SettingsPanelHost from "@/components/admin/SettingsPanelHost.vue";
import { useSectionTabRoute } from "@/composables/useSectionTabRoute";
import "@/styles/admin-shared.css";

/**
 * 设置中心：把原本散落在「系统设置 / 任务管理 / 辅助工具 / 文件共享」里的
 * 配置面板收敛到一处。内部直接复用现有面板（各自 load/save），不复制字段、
 * 不重写后端接口，仅用统一的 Section 导航 + 每个面板的保存条把它们串起来。
 */
const props = defineProps<{ forcePasswordChange?: boolean; passwordChangeReason?: string }>();
const emit = defineEmits<{ "password-updated": [] }>();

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
const SystemSettings = lazy(() => import("@/components/admin/SystemSettings.vue"));

interface Section {
  key: string;
  label: string;
  icon: string;
  desc: string;
}
const sections: Section[] = [
  { key: "account", label: "账号与安全", icon: "fa-solid fa-shield-halved", desc: "管理员口令、会话与 API 秘钥" },
  { key: "homepage", label: "首页与访问", icon: "fa-solid fa-house", desc: "匿名首页与 WebDAV 访问" },
  { key: "cache", label: "缓存与性能", icon: "fa-solid fa-gauge-high", desc: "元数据缓存、WebDAV 缓存" },
  { key: "media", label: "媒体库与元数据", icon: "fa-solid fa-film", desc: "TMDB / 代理、命名规则、STRM 刮削数据源" },
  { key: "playback", label: "播放与反代", icon: "fa-solid fa-play", desc: "STRM 生成策略、Emby / 飞牛反代与刷库" },
  { key: "download", label: "下载与订阅", icon: "fa-solid fa-download", desc: "qBittorrent、磁力站点与代理、RSS 默认间隔" },
  { key: "advanced", label: "运维与日志", icon: "fa-solid fa-sliders", desc: "认证刷新与日志保留策略" },
];
const sectionKeys = sections.map((s) => s.key);

const route = useRoute();
// 强制改密时锁定到「账号与安全」分区。
const defaultSection = props.forcePasswordChange ? "account" : "homepage";
const { activeTab, setActiveTab } = useSectionTabRoute(defaultSection, sectionKeys, {
  queryKey: "section",
});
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
  if (props.forcePasswordChange) {
    setActiveTab("account");
    return;
  }
  const legacy = String(route.query.tab ?? "");
  const map: Record<string, string> = {
    security: "account",
    apiKeys: "account",
    homepage: "homepage",
    services: "download",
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
        <template v-if="activeTab === 'account'">
          <SystemSettings
            embedded
            :force-password-change="props.forcePasswordChange"
            :password-change-reason="props.passwordChangeReason"
            @password-updated="emit('password-updated')"
          />
        </template>
        <template v-else-if="activeTab === 'homepage'">
          <WebDAVSettings />
        </template>
        <template v-else-if="activeTab === 'cache'">
          <SettingsPanelHost :panel="CacheSettingsPanel" />
        </template>
        <template v-else-if="activeTab === 'media'">
          <SettingsPanelHost :panel="MediaOrganizeSettings" />
          <SettingsPanelHost :panel="StrmScrapeSettings" :panel-props="{ showSharedReadOnly: false }" />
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
