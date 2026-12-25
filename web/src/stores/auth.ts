import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { fetchAuthStatus, type AuthStatus, type LoginResult } from "@/api/auth";

function syncAdminBodyClass(isAdmin: boolean) {
  if (isAdmin) {
    document.body.classList.add("admin-mode");
  } else {
    document.body.classList.remove("admin-mode");
  }
}

export const useAuthStore = defineStore("auth", () => {
  const sessionAdmin = ref(false);
  const username = ref("");
  const mustChangePassword = ref(false);
  const passwordChangeReason = ref("");
  const publicIndexEnabled = ref(true);
  const loaded = ref(false);
  // 登录态代次：logout / login 时递增，供异步请求判断响应是否已过期。
  const sessionEpoch = ref(0);
  let inflightLoad: Promise<void> | null = null;

  const isAdmin = computed(() => sessionAdmin.value && !mustChangePassword.value);

  function applyStatus(data: AuthStatus) {
    sessionAdmin.value = Boolean(data.is_admin);
    username.value = data.username ?? "";
    mustChangePassword.value = Boolean(data.must_change_password);
    passwordChangeReason.value = data.password_change_reason ?? "";
    publicIndexEnabled.value = data.public_index_enabled ?? true;
    syncAdminBodyClass(isAdmin.value);
    loaded.value = true;
  }

  async function applyLogin(result: LoginResult) {
    sessionEpoch.value += 1;
    sessionAdmin.value = Boolean(result.is_admin);
    username.value = result.username ?? "";
    mustChangePassword.value = Boolean(result.must_change_password);
    passwordChangeReason.value = result.password_change_reason ?? "";
    loaded.value = true;
    syncAdminBodyClass(isAdmin.value);
  }

  function clear() {
    sessionEpoch.value += 1;
    sessionAdmin.value = false;
    username.value = "";
    mustChangePassword.value = false;
    passwordChangeReason.value = "";
    syncAdminBodyClass(false);
  }

  function load(): Promise<void> {
    if (inflightLoad) return inflightLoad;
    inflightLoad = (async () => {
      try {
        applyStatus(await fetchAuthStatus());
      } catch {
        clear();
      } finally {
        loaded.value = true;
        inflightLoad = null;
      }
    })();
    return inflightLoad;
  }

  return {
    sessionAdmin,
    username,
    mustChangePassword,
    passwordChangeReason,
    publicIndexEnabled,
    isAdmin,
    loaded,
    sessionEpoch,
    load,
    applyStatus,
    applyLogin,
    clear,
  };
});
