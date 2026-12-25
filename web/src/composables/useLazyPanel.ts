import { defineAsyncComponent, type Component } from "vue";
import BusySpinner from "@/components/base/BusySpinner.vue";

/** 后台异步面板统一加载配置，避免各处重复 defineAsyncComponent 样板。 */
export function createLazyPanel(loader: () => Promise<unknown>): Component {
  return defineAsyncComponent({
    loader: loader as never,
    loadingComponent: BusySpinner,
    delay: 200,
    timeout: 15000,
  });
}
