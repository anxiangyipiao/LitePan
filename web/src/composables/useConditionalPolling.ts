import { onActivated, onDeactivated, onUnmounted, watchEffect } from "vue";

export function useConditionalPolling(options: {
  intervalMs: number;
  shouldPoll: () => boolean;
  onTick: () => void | Promise<void>;
  tickWhen?: () => boolean;
}) {
  let timer: number | null = null;
  let scopeActive = true;
  let pausedByHidden = false;
  let inflightTick = false;

  function start() {
    if (!scopeActive || timer !== null) return;
    pausedByHidden = false;
    timer = window.setInterval(() => {
      if (document.hidden) return;
      if (options.tickWhen && !options.tickWhen()) return;
      // 单 inflight 保护：慢响应未回来前不再叠加同轮询请求，降低乱序覆盖风险。
      if (inflightTick) return;
      const result = options.onTick();
      if (result && typeof (result as Promise<void>).finally === "function") {
        inflightTick = true;
        void Promise.resolve(result).finally(() => {
          inflightTick = false;
        });
      }
    }, options.intervalMs);
  }

  function stop() {
    if (timer === null) return;
    window.clearInterval(timer);
    timer = null;
  }

  function sync() {
    if (options.shouldPoll()) start();
    else stop();
  }

  function isActive() {
    return timer !== null;
  }

  function onVisibilityChange() {
    if (document.hidden) {
      pausedByHidden = timer !== null;
      stop();
    } else if (pausedByHidden && scopeActive) {
      pausedByHidden = false;
      sync();
    }
  }

  document.addEventListener("visibilitychange", onVisibilityChange);

  // 自动响应 shouldPoll 依赖状态变化，不必依赖每个调用方手工 sync。
  watchEffect(() => {
    if (options.shouldPoll()) start();
    else stop();
  });

  onActivated(() => {
    scopeActive = true;
    sync();
  });
  onDeactivated(() => {
    scopeActive = false;
    pausedByHidden = false;
    stop();
  });
  onUnmounted(() => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    stop();
  });

  return { start, stop, sync, isActive };
}
