import { useAuthStore } from "@/stores/auth";
import { useAccountsStore } from "@/stores/accounts";
import { useBrowserStore } from "@/stores/browser";
import { useMagnetFavorites } from "@/composables/useMagnetFavorites";
import { useMagnetSites } from "@/composables/useMagnetSites";
import { useTransferBadge } from "@/composables/upload/useTransferBadge";
import { discardChanges } from "@/composables/useUnsavedChanges";

/**
 * 统一清理登录态及其派生状态：logout 后不能让在途请求或旧缓存回写管理员数据。
 * 应在所有 logout 入口调用，替代零散的 auth.clear()。
 */
export function resetSession() {
  const auth = useAuthStore();
  // 先递增会话代次，使在途的 accounts 等请求响应失效。
  auth.clear();
  discardChanges();
  useAccountsStore().resetSession();
  useBrowserStore().resetSession();
  useMagnetFavorites().reset();
  useMagnetSites().reset();
  const badge = useTransferBadge();
  badge.setBadge(0, "");
  badge.setOpen(false);
}

export function useSessionReset() {
  return { resetSession };
}
