import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { filesApi } from "@/api/files";
import { publicApi } from "@/api/public";
import { getApiErrorMessage } from "@/api/client";
import type { BrowserFavoriteItem, BrowserFavoritesState, FileItem } from "@/api/types";
import { toast } from "@/composables/useToast";
import { useAccountsStore } from "./accounts";

export interface Crumb {
  id: string;
  name: string;
}

const ROOT: Crumb = { id: "", name: "根目录" };

function cloneCrumbs(crumbs: Crumb[]) {
  return crumbs.map((item) => ({ id: item.id, name: item.name }));
}

export interface LoadFilesOptions {
  silent?: boolean;
  forceRefresh?: boolean;
}

export const useBrowserStore = defineStore("browser", () => {
  const accountsStore = useAccountsStore();
  const currentAccountId = ref<number | null>(null);
  const breadcrumb = ref<Crumb[]>([ROOT]);
  const files = ref<FileItem[]>([]);
  const filesResortTick = ref(0);
  const loading = ref(false);
  const refreshing = ref(false);
  const error = ref("");
  const responseTime = ref("-");
  const cacheRate = ref("-");
  const favorites = ref<BrowserFavoriteItem[]>([]);
  const favoritesOpen = ref(false);
  // 会话内是否已加载过一次全局收藏夹：首次加载恢复历史开合状态
  let favoritesLoadedOnce = false;
  // 普通加载与强制刷新共用单一请求序列和 AbortController，避免旧缓存覆盖最新结果、loading 卡死。
  let listSeq = 0;
  let listAbort: AbortController | null = null;
  let nonSilentInflight = 0;
  let favoritesSaveChain = Promise.resolve();

  const accounts = computed(() => accountsStore.accounts.filter((a) => a.is_active));
  const currentAccount = computed(
    () => accounts.value.find((a) => a.id === currentAccountId.value) ?? null,
  );
  const currentParentId = computed(() => breadcrumb.value[breadcrumb.value.length - 1]?.id ?? "");

  function setCurrentAccount(accountId: number | null) {
    if (currentAccountId.value === accountId) return;
    currentAccountId.value = accountId;
  }

  type FavoritesStateInput =
    | BrowserFavoritesState
    | ((current: BrowserFavoritesState) => BrowserFavoritesState);

  function enqueueFavoritesSave(
    compute: (current: BrowserFavoritesState) => BrowserFavoritesState,
  ) {
    const request = favoritesSaveChain.then(async () => {
      // 队列执行时基于最新已保存状态计算，避免连续快速操作互相覆盖。
      const payload = compute({ open: favoritesOpen.value, items: favorites.value });
      const saved = await filesApi.saveFavorites(payload);
      favorites.value = saved.items;
      favoritesOpen.value = saved.open;
      return saved;
    });
    favoritesSaveChain = request.then(() => undefined, () => undefined);
    return request;
  }

  // 全局收藏夹：启动时加载一次，切换存储盘不再重新加载（各账号共享同一份列表）
  async function loadFavorites(opts?: { silent?: boolean }) {
    try {
      const data = await filesApi.getFavorites();
      favorites.value = data.items;
      // 首次加载恢复历史开合状态；切换存储盘时保留当前状态
      if (!favoritesLoadedOnce) {
        favoritesOpen.value = data.open;
        favoritesLoadedOnce = true;
      }
    } catch (e) {
      if (!opts?.silent) {
        toast.error(getApiErrorMessage(e, "收藏夹加载失败"));
      }
    }
  }

  async function persistFavoritesState(
    nextState: FavoritesStateInput,
    opts?: { successMessage?: string; silent?: boolean },
  ) {
    const compute = typeof nextState === "function" ? nextState : () => nextState;
    const optimistic = compute({ open: favoritesOpen.value, items: favorites.value });
    favorites.value = optimistic.items;
    favoritesOpen.value = optimistic.open;
    try {
      await enqueueFavoritesSave(compute);
      if (opts?.successMessage) {
        toast.success(opts.successMessage);
      }
      return true;
    } catch (e) {
      // 失败时以服务端权威状态为准，避免用旧快照回滚掉后续已成功的操作。
      await loadFavorites({ silent: true });
      if (!opts?.silent) {
        toast.error(getApiErrorMessage(e, "收藏夹保存失败"));
      }
      return false;
    }
  }

  async function setFavoritesOpen(open: boolean) {
    await persistFavoritesState({
      open,
      items: favorites.value,
    }, { silent: true });
  }

  async function toggleFavoritesOpen() {
    await setFavoritesOpen(!favoritesOpen.value);
  }

  // 全局收藏：收藏项跨账号，用 账号+文件夹ID 作为唯一键
  function favoriteKey(item: Pick<BrowserFavoriteItem, "id" | "account_id">) {
    return `${item.account_id ?? 0}:${item.id}`;
  }

  async function addCurrentDirectoryFavorite(customName?: string) {
    if (currentParentId.value === "") {
      toast.info("根目录无需加入收藏夹");
      return;
    }
    const accountId = currentAccountId.value;
    if (accountId == null) return;
    if (
      favorites.value.some(
        (item) => item.account_id === accountId && item.id === currentParentId.value,
      )
    ) {
      toast.info("当前文件夹已在收藏夹中");
      return;
    }
    const lastCrumb = breadcrumb.value[breadcrumb.value.length - 1];
    const nextName = (customName ?? lastCrumb?.name ?? "当前目录").trim();
    if (!nextName) {
      toast.info("收藏名不能为空");
      return;
    }
    const newItem: BrowserFavoriteItem = {
      id: currentParentId.value,
      name: nextName,
      account_id: accountId,
      crumbs: breadcrumb.value.map((item) => ({ id: item.id, name: item.name })),
    };
    await persistFavoritesState(
      (cur) => ({
        open: true,
        items: cur.items.some((it) => favoriteKey(it) === favoriteKey(newItem))
          ? cur.items
          : [...cur.items, newItem],
      }),
      { successMessage: "已加入收藏夹" },
    );
  }

  async function removeFavorite(item: BrowserFavoriteItem) {
    const key = favoriteKey(item);
    await persistFavoritesState((cur) => ({
      open: cur.open,
      items: cur.items.filter((it) => favoriteKey(it) !== key),
    }));
  }

  async function moveFavorite(item: BrowserFavoriteItem, direction: -1 | 1) {
    const key = favoriteKey(item);
    await persistFavoritesState((cur) => {
      const curIdx = cur.items.findIndex((it) => favoriteKey(it) === key);
      if (curIdx < 0 || curIdx + direction < 0 || curIdx + direction >= cur.items.length) return cur;
      const nextItems = [...cur.items];
      [nextItems[curIdx], nextItems[curIdx + direction]] = [
        nextItems[curIdx + direction],
        nextItems[curIdx],
      ];
      return { open: cur.open, items: nextItems };
    }, { silent: true });
  }

  async function renameFavorite(item: BrowserFavoriteItem, name: string) {
    const nextName = name.trim();
    if (!nextName) {
      toast.info("收藏名不能为空");
      return;
    }
    const key = favoriteKey(item);
    await persistFavoritesState((cur) => ({
      open: cur.open,
      items: cur.items.map((it) =>
        favoriteKey(it) === key ? { ...it, name: nextName } : it,
      ),
    }), { successMessage: "收藏名已更新" });
  }

  async function openFavorite(favorite: BrowserFavoriteItem) {
    if (favorite.account_id == null) return;
    if (!accounts.value.some((a) => a.id === favorite.account_id)) {
      toast.warning("收藏所在账号已不可用");
      return;
    }
    await openDirectory(favorite.account_id, favorite.crumbs, { silent: true });
  }

  async function ensureValidCurrentAccount() {
    if (!accounts.value.length) {
      setCurrentAccount(null);
      breadcrumb.value = [ROOT];
      files.value = [];
      return false;
    }
    const current = accounts.value.find((a) => a.id === currentAccountId.value);
    if (currentAccountId.value !== null && current) {
      return false;
    }
    const next = accounts.value.find((a) => a.is_default) ?? accounts.value[0];
    setCurrentAccount(next.id);
    breadcrumb.value = [ROOT];
    return true;
  }

  function primeLocation(accountId: number, crumbs: Crumb[]) {
    setCurrentAccount(accountId);
    breadcrumb.value = crumbs.length ? cloneCrumbs(crumbs) : [ROOT];
  }

  async function loadAccounts(opts?: { reconcile?: boolean }) {
    await accountsStore.loadAccounts();
    if (!accounts.value.length) {
      setCurrentAccount(null);
      breadcrumb.value = [ROOT];
      files.value = [];
      return;
    }
    if (opts?.reconcile !== false) {
      const switched = await ensureValidCurrentAccount();
      if (switched) {
        await loadFiles();
      }
    }
  }

  async function resetToDefaultAccount() {
    const active = accounts.value;
    if (!active.length) {
      setCurrentAccount(null);
      breadcrumb.value = [ROOT];
      files.value = [];
      return;
    }
    const def = active.find((a) => a.is_default) ?? active[0];
    await selectAccount(def.id);
  }

  async function selectAccount(id: number) {
    if (!accounts.value.some((a) => a.id === id)) {
      await ensureValidCurrentAccount();
      if (currentAccountId.value !== null) {
        await loadFiles();
      }
      return;
    }
    setCurrentAccount(id);
    breadcrumb.value = [ROOT];
    await loadFiles();
  }

  async function openDirectory(
    accountId: number,
    crumbs: Crumb[],
    opts?: LoadFilesOptions,
  ) {
    const switched =
      !accounts.value.some((a) => a.id === accountId) && (await ensureValidCurrentAccount());
    if (currentAccountId.value === null) return;
    // 账号回退时不能用旧账号的 crumbs，否则会用默认账号请求旧目录并持久化坏路径。
    if (!switched) {
      setCurrentAccount(accountId);
      breadcrumb.value = crumbs.length ? cloneCrumbs(crumbs) : [ROOT];
    }
    await loadFiles(opts);
  }

  // 后端已把命中率并入 /files/list 响应；缺省（旧后端）时回退到独立接口。
  function applyCacheHitRate(rate?: number) {
    if (typeof rate === "number") {
      cacheRate.value = `${rate}%`;
      return;
    }
    void fetchCacheHitRate();
  }

  async function fetchCacheHitRate() {
    try {
      const data = await publicApi.cacheHitRate();
      cacheRate.value = `${data.hit_rate}%`;
    } catch {
      cacheRate.value = "-";
    }
  }

  async function loadFilesInternal(opts?: LoadFilesOptions, asForceRefresh = false) {
    const accountId = currentAccountId.value;
    if (accountId === null) return;
    const parentId = currentParentId.value;
    listAbort?.abort();
    listAbort = new AbortController();
    const requestSeq = ++listSeq;
    const silent = opts?.silent ?? false;
    if (!silent) {
      nonSilentInflight += 1;
      loading.value = true;
    }
    if (asForceRefresh) refreshing.value = true;
    error.value = "";
    const started = performance.now();
    try {
      const res = await filesApi.list(accountId, parentId, {
        forceRefresh: opts?.forceRefresh,
        signal: listAbort.signal,
      });
      if (isStaleListRequest(requestSeq, accountId, parentId)) return;
      files.value = res.items;
      filesResortTick.value += 1;
      responseTime.value = `${Math.round(performance.now() - started)}ms`;
      applyCacheHitRate(res.hit_rate);
      if (asForceRefresh) toast.success(`强制刷新成功，获取到 ${res.items.length} 个项目`);
    } catch (e) {
      if (isStaleListRequest(requestSeq, accountId, parentId)) return;
      if (!silent) files.value = [];
      error.value = getApiErrorMessage(e, "加载失败");
      responseTime.value = "-";
      if (!silent || asForceRefresh) toast.error(error.value);
    } finally {
      if (!silent) nonSilentInflight = Math.max(0, nonSilentInflight - 1);
      if (asForceRefresh && requestSeq === listSeq) refreshing.value = false;
      // 只有最新请求收尾且无在途非静默请求时才清 loading，避免静默刷新打断前一次收尾。
      if (requestSeq === listSeq && nonSilentInflight === 0) loading.value = false;
    }
  }

  function loadFiles(opts?: LoadFilesOptions) {
    return loadFilesInternal(opts, false);
  }

  function removeFilesLocally(ids: string[]) {
    const drop = new Set(ids.map(String));
    files.value = files.value.filter((f) => !drop.has(String(f.id || f.name)));
  }

  function renameFileLocally(fileId: string, newName: string) {
    const id = String(fileId);
    files.value = files.value.map((f) =>
      String(f.id || f.name) === id ? { ...f, name: newName } : f,
    );
    filesResortTick.value += 1;
  }

  function addFolderLocally(folder: FileItem) {
    if (files.value.some((f) => f.name.toLowerCase() === folder.name.toLowerCase())) return;
    files.value = [folder, ...files.value];
    filesResortTick.value += 1;
  }

  async function refreshFiles() {
    const accountId = currentAccountId.value;
    if (accountId === null) {
      toast.info("请先选择一个账号");
      return;
    }
    await loadFilesInternal({ forceRefresh: true }, true);
  }

  function isCurrentLocation(accountId: number, parentId: string) {
    return currentAccountId.value === accountId && currentParentId.value === parentId;
  }

  function isStaleListRequest(requestSeq: number, accountId: number, parentId: string) {
    return requestSeq !== listSeq || !isCurrentLocation(accountId, parentId);
  }

  async function enterFolder(folder: FileItem) {
    breadcrumb.value.push({ id: folder.id, name: folder.name });
    await loadFiles();
  }

  async function goTo(index: number) {
    if (index >= breadcrumb.value.length - 1) return;
    breadcrumb.value = breadcrumb.value.slice(0, index + 1);
    await loadFiles();
  }

  function downloadURL(file: FileItem): string {
    return filesApi.downloadURL(currentAccountId.value as number, file.id);
  }

  function resetSession() {
    listAbort?.abort();
    listAbort = null;
    listSeq += 1;
    nonSilentInflight = 0;
    currentAccountId.value = null;
    breadcrumb.value = [ROOT];
    files.value = [];
    favorites.value = [];
    favoritesOpen.value = false;
    favoritesLoadedOnce = false;
    loading.value = false;
    refreshing.value = false;
    error.value = "";
    responseTime.value = "-";
    cacheRate.value = "-";
  }

  return {
    accounts,
    currentAccountId,
    currentAccount,
    breadcrumb,
    favorites,
    favoritesOpen,
    files,
    filesResortTick,
    loading,
    refreshing,
    error,
    responseTime,
    cacheRate,
    currentParentId,
    loadAccounts,
    loadFavorites,
    primeLocation,
    resetToDefaultAccount,
    selectAccount,
    openDirectory,
    loadFiles,
    refreshFiles,
    removeFilesLocally,
    renameFileLocally,
    addFolderLocally,
    setFavoritesOpen,
    toggleFavoritesOpen,
    addCurrentDirectoryFavorite,
    removeFavorite,
    moveFavorite,
    renameFavorite,
    openFavorite,
    enterFolder,
    goTo,
    downloadURL,
    resetSession,
  };
});
