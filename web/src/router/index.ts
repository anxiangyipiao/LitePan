import { createRouter, createWebHistory, type RouteRecordRaw } from "vue-router";
import { useAuthStore } from "@/stores/auth";
import AppShell from "@/components/layout/AppShell.vue";

// 主框架：左侧导航（网盘/影视/管理）包裹三个页面；登录页独立无导航。
const routes: RouteRecordRaw[] = [
  {
    path: "/",
    component: AppShell,
    children: [
      {
        path: "",
        name: "home",
        component: () => import("@/views/IndexView.vue"),
        meta: { title: "文件浏览" },
      },
      {
        path: "movies",
        name: "movies",
        component: () => import("@/views/MediaLibraryView.vue"),
        meta: { title: "影视" },
      },
      {
        path: "movies/:id",
        name: "movie-detail",
        component: () => import("@/views/MovieDetailView.vue"),
        meta: { title: "影视详情" },
      },
      {
        path: "online-movies/:id",
        name: "online-movie-detail",
        component: () => import("@/views/OnlineMovieDetailView.vue"),
        meta: { title: "影视详情" },
      },
      {
        path: "magnet",
        name: "magnet",
        component: () => import("@/views/MagnetHubView.vue"),
        meta: { title: "磁力 · 追番", requiresAuth: true },
      },
      {
        path: "admin",
        name: "admin",
        component: () => import("@/views/AdminView.vue"),
        meta: { title: "管理后台", requiresAuth: true },
      },
    ],
  },
  {
    path: "/login",
    name: "login",
    component: () => import("@/views/LoginView.vue"),
    meta: { title: "管理员登录", guestOnly: true },
  },
  { path: "/:pathMatch(.*)*", redirect: "/" },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  if (to.meta.title) {
    document.title = `${String(to.meta.title)} - LitePan`;
  }

  const auth = useAuthStore();

  if (to.meta.requiresAuth) {
    if (auth.loaded && auth.sessionAdmin) {
      return true;
    }
    await auth.load();
    if (!auth.sessionAdmin) {
      return { path: "/login", query: { redirect: to.fullPath } };
    }
    return true;
  }

  if (to.meta.guestOnly) {
    if (!auth.loaded) await auth.load();
    if (auth.sessionAdmin) return "/admin";
  }

  if (to.name === "home" || to.name === "movies") {
    if (!auth.loaded) await auth.load();
    // auth.load() 失败时 publicIndexEnabled 保持默认 true，网络异常仍允许访问首页。
    if (auth.sessionAdmin || auth.publicIndexEnabled) return true;
    return { path: "/login", query: { redirect: to.fullPath } };
  }

  return true;
});
