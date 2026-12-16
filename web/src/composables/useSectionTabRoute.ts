import { ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

export function useSectionTabRoute(
  defaultTab: string,
  validTabs: readonly string[],
  options?: {
    beforeTabChange?: (from: string, to: string) => Promise<boolean>;
    // 与之同步的 query 参数名，默认 tab。嵌套 tab（如设置中心内嵌账号设置）改用独立 key 避免互相覆盖。
    queryKey?: string;
  },
) {
  const route = useRoute();
  const router = useRouter();
  const queryKey = options?.queryKey ?? "tab";

  function readQuery(): unknown {
    return route.query[queryKey];
  }

  function normalizeTabId(tab: string): string {
    const trimmed = tab.trim();
    if (!trimmed) return defaultTab;
    return validTabs.includes(trimmed) ? trimmed : defaultTab;
  }

  const activeTab = ref(normalizeTabId(String(readQuery() ?? "")));
  let syncingFromRoute = false;

  async function setActiveTab(next: string): Promise<boolean> {
    const target = normalizeTabId(next);
    const from = activeTab.value;
    if (target === from) return true;
    if (options?.beforeTabChange) {
      const ok = await options.beforeTabChange(from, target);
      if (!ok) return false;
    }
    activeTab.value = target;
    return true;
  }

  watch(activeTab, (val) => {
    if (syncingFromRoute) return;
    const normalized = normalizeTabId(val);
    if (normalized !== val) {
      activeTab.value = normalized;
      return;
    }
    if (!val || String(readQuery() ?? "") === val) return;
    // 用户主动切换 Tab 应写入浏览器历史，使前进/后退能还原上一个视图。
    void router.push({ query: { ...route.query, [queryKey]: val } });
  });

  watch(
    () => readQuery(),
    (q) => {
      const target = normalizeTabId(String(q ?? ""));
      if (target === activeTab.value) return;
      syncingFromRoute = true;
      void (async () => {
        const changed = await setActiveTab(target);
        syncingFromRoute = false;
        if (!changed && String(readQuery() ?? "") !== activeTab.value) {
          await router.replace({ query: { ...route.query, [queryKey]: activeTab.value } });
        }
      })();
    },
  );

  return { activeTab, setActiveTab };
}
