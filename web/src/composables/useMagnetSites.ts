import { ref } from "vue";
import { http } from "@/api/client";

export interface MagnetSite {
  url: string;
  label: string;
}

const sites = ref<MagnetSite[]>([]);
const loading = ref(false);
let loadPromise: Promise<MagnetSite[]> | null = null;

async function fetchSites(): Promise<MagnetSite[]> {
  loading.value = true;
  try {
    const res = (await http.get<MagnetSite[]>("/magnet-search/sites")) ?? [];
    sites.value = res;
    return res;
  } finally {
    loading.value = false;
  }
}

export function useMagnetSites() {
  function load(force = false): Promise<MagnetSite[]> {
    if (force) loadPromise = null;
    if (!loadPromise) {
      // 失败时清空缓存，避免一次后端抖动导致站点永久不可用。
      loadPromise = fetchSites().catch((e) => {
        loadPromise = null;
        throw e;
      });
    }
    return loadPromise;
  }
  function reset() {
    sites.value = [];
    loadPromise = null;
  }
  return { sites, loading, load, reset };
}
