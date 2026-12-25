import { defineStore } from "pinia";
import { ref } from "vue";
import { accountsApi } from "@/api/accounts";
import { publicApi } from "@/api/public";
import { driversApi } from "@/api/drivers";
import { useAuthStore } from "@/stores/auth";
import type { Account, AccountPayload, DriverInfo } from "@/api/types";

export const useAccountsStore = defineStore("accounts", () => {
  const accounts = ref<Account[]>([]);
  const drivers = ref<DriverInfo[]>([]);
  const loading = ref(false);
  // 进行中去重：多个面板同时挂载时共享同一次 /accounts 请求，避免并发重复拉取。
  let inflightLoad: Promise<void> | null = null;
  let inflightLoadEpoch = -1;
  let inflightDrivers: Promise<void> | null = null;

  function loadAccounts(opts?: { force?: boolean }): Promise<void> {
    const auth = useAuthStore();
    // 写操作后强制失效写操作之前发起的 inflight，避免读回旧列表。
    if (inflightLoad && (opts?.force || inflightLoadEpoch !== auth.sessionEpoch)) {
      inflightLoad = null;
    }
    if (inflightLoad) return inflightLoad;
    const epoch = auth.sessionEpoch;
    inflightLoadEpoch = epoch;
    const isAdmin = auth.isAdmin;
    loading.value = true;
    inflightLoad = (async () => {
      try {
        const list = isAdmin ? await accountsApi.list() : await publicApi.listAccounts();
        // 会话已切换时丢弃过期响应，防止注销后把管理员数据写回公开首页。
        if (epoch !== auth.sessionEpoch) return;
        accounts.value = list;
      } finally {
        loading.value = false;
        if (inflightLoadEpoch === epoch) inflightLoad = null;
      }
    })();
    return inflightLoad;
  }

  function loadDrivers(): Promise<void> {
    if (drivers.value.length) return Promise.resolve();
    if (inflightDrivers) return inflightDrivers;
    inflightDrivers = driversApi
      .list()
      .then((list) => {
        drivers.value = list;
      })
      .finally(() => {
        inflightDrivers = null;
      });
    return inflightDrivers;
  }

  async function create(payload: AccountPayload) {
    await accountsApi.create(payload);
    await loadAccounts({ force: true });
  }

  async function update(id: number, payload: AccountPayload) {
    await accountsApi.update(id, payload);
    await loadAccounts({ force: true });
  }

  async function remove(id: number) {
    await accountsApi.remove(id);
    await loadAccounts({ force: true });
  }

  async function toggle(id: number) {
    await accountsApi.toggle(id);
    await loadAccounts({ force: true });
  }

  async function setDefault(id: number) {
    await accountsApi.setDefault(id);
    await loadAccounts({ force: true });
  }

  function driverOf(name: string): DriverInfo | undefined {
    return drivers.value.find((d) => d.name === name);
  }

  function resetSession() {
    accounts.value = [];
    drivers.value = [];
    loading.value = false;
    inflightLoad = null;
    inflightLoadEpoch = -1;
    inflightDrivers = null;
  }

  return {
    accounts,
    drivers,
    loading,
    loadAccounts,
    loadDrivers,
    create,
    update,
    remove,
    toggle,
    setDefault,
    driverOf,
    resetSession,
  };
});
