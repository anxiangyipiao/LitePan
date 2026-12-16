// 后端 internal/settings/registry.go 设置键的前端统一导出。
// 新增 key 常量只加这里，禁止在组件里手写 key 字符串。

export const WEBDAV_CACHE_SETTING_KEY = "webdav_cache_enabled";

// FUSE 读缓存：唯一编辑入口在「文件共享 → 本地挂载」，缓存设置面板不再重复渲染。
export const FUSE_READ_CACHE_KEYS = new Set([
  "fuse_read_cache_enabled",
  "fuse_read_cache_max_gb",
  "fuse_read_cache_retention_days",
  "fuse_read_cache_eviction_policy",
]);

// 缓存设置分组（后端 Category=cache）。
export const CACHE_SETTING_KEYS = new Set([
  "cache_enabled",
  "cache_ttl",
  "cache_max_items",
  "cache_memory_limit_mb",
  "cache_persistence_enabled",
  "cache_persistence_interval_minutes",
  WEBDAV_CACHE_SETTING_KEY,
]);

export function isCacheSettingKey(key: string): boolean {
  return CACHE_SETTING_KEYS.has(key);
}

export function isFuseReadCacheKey(key: string): boolean {
  return FUSE_READ_CACHE_KEYS.has(key);
}

// qB 下载分组。
export const QB_KEYS = [
  "qb_url",
  "qb_username",
  "qb_password",
  "qb_save_path",
  "qb_category",
] as const;

// TMDB 缓存时长（目录整理拥有，系统设置不再手写卡片）。
export const TMDB_CACHE_KEYS = [
  "mo_tmdb_image_cache_hours",
  "mo_tmdb_list_cache_hours",
  "mo_tmdb_search_cache_hours",
  "mo_tmdb_detail_cache_hours",
] as const;

// TMDB + 代理共享配置（目录整理唯一可编辑，刮削页只读引用）。
export const SHARED_TMDB_PROXY_KEYS = [
  "mo_proxy_enabled",
  "mo_proxy_url",
  "mo_proxy_username",
  "mo_proxy_password",
  "mo_tmdb_api_key",
  "mo_tmdb_language",
  "mo_tmdb_request_interval_ms",
] as const;
