import { onActivated, onBeforeUnmount, onDeactivated, ref } from "vue";

export function useStartupCountdown() {
  const remainingDisplay = ref(0);
  let readyAtMs = 0;
  let timer: number | null = null;
  let pausedRemainingSec = 0;
  let scopeActive = true;

  function tick() {
    if (!readyAtMs) {
      remainingDisplay.value = 0;
      return;
    }
    const remaining = Math.ceil((readyAtMs - Date.now()) / 1000);
    remainingDisplay.value = Math.max(0, remaining);
    if (remainingDisplay.value <= 0) {
      readyAtMs = 0;
      stop();
    }
  }

  function start() {
    if (timer || !scopeActive) return;
    timer = window.setInterval(tick, 1000);
  }

  function stop() {
    if (timer) {
      window.clearInterval(timer);
      timer = null;
    }
  }

  function onVisibilityChange() {
    if (document.hidden) {
      if (timer && readyAtMs > 0) {
        pausedRemainingSec = Math.max(0, Math.ceil((readyAtMs - Date.now()) / 1000));
        stop();
      }
    } else if (pausedRemainingSec > 0) {
      if (pausedRemainingSec > 0) {
        readyAtMs = Date.now() + pausedRemainingSec * 1000;
        start();
      } else {
        remainingDisplay.value = 0;
        readyAtMs = 0;
      }
      pausedRemainingSec = 0;
    }
  }

  document.addEventListener("visibilitychange", onVisibilityChange);

  function applyStartupRemaining(seconds: number) {
    const sec = Math.max(0, Math.floor(seconds));
    if (sec <= 0) {
      readyAtMs = 0;
      remainingDisplay.value = 0;
      stop();
      return;
    }
    const localRemaining = readyAtMs
      ? Math.max(0, Math.ceil((readyAtMs - Date.now()) / 1000))
      : 0;
    if (!readyAtMs || sec > localRemaining + 1) {
      readyAtMs = Date.now() + sec * 1000;
    }
    tick();
    start();
  }

  onBeforeUnmount(() => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    stop();
  });

  onActivated(() => {
    scopeActive = true;
    if (readyAtMs > 0) start();
  });
  onDeactivated(() => {
    scopeActive = false;
    stop();
  });

  return { remainingDisplay, applyStartupRemaining, stopStartupCountdown: stop };
}
