import { reactive, readonly, ref, watch } from "vue";
import type { ConfirmDialogResult, ConfirmOptions, ConfirmState } from "@/types/confirm";

type Resolver = (value: ConfirmDialogResult) => void;
type Rejecter = (reason?: unknown) => void;
type PendingConfirm = { options: ConfirmOptions; resolve: Resolver; reject: Rejecter };

const defaultState = (): ConfirmState & {
  _resolve?: Resolver;
  _reject?: Rejecter;
} => ({
  open: false,
  loading: false,
  title: "",
  message: "",
  icon: "warning",
  confirmText: "确定",
  cancelText: "取消",
  danger: true,
  size: "md",
  hint: undefined,
  checkboxLabel: undefined,
  checkboxDefault: false,
  actions: undefined,
  showCancel: true,
  preset: undefined,
  presetData: undefined,
});

const state = reactive(defaultState());
export const confirmChecked = ref(false);

// 并发确认按 FIFO 排队，避免后一次 showConfirm 覆盖前一次的 resolver 导致 Promise 永不 settle。
const queue: PendingConfirm[] = [];

function reset() {
  Object.assign(state, defaultState());
  delete state._resolve;
  delete state._reject;
  confirmChecked.value = false;
}

function presentNext() {
  const next = queue.shift();
  if (!next) return;
  applyOptions(next.options);
  state._resolve = next.resolve;
  state._reject = next.reject;
}

function settleCurrent(result?: ConfirmDialogResult, reason?: unknown) {
  const resolve = state._resolve;
  const reject = state._reject;
  reset();
  if (result !== undefined) resolve?.(result);
  else reject?.(reason);
  presentNext();
}

function close() {
  if (state.loading) return;
  settleCurrent(undefined, new Error("Modal closed"));
}

function finish(result: ConfirmDialogResult) {
  settleCurrent(result);
}

function confirmAction() {
  finish({ action: "confirm", checked: confirmChecked.value });
}

function emitAction(actionId: string) {
  finish({ action: actionId, checked: confirmChecked.value });
}

function setLoading(loading: boolean) {
  state.loading = loading;
}

function applyOptions(options: ConfirmOptions) {
  Object.assign(state, {
    open: true,
    loading: false,
    title: options.title,
    message: options.message ?? "",
    icon: options.icon ?? "warning",
    confirmText: options.confirmText ?? "确定",
    cancelText: options.cancelText ?? "取消",
    danger: options.danger ?? true,
    size: options.size ?? "md",
    hint: options.hint,
    checkboxLabel: options.checkboxLabel,
    checkboxDefault: options.checkboxDefault ?? false,
    actions: options.actions,
    showCancel: options.showCancel ?? true,
    preset: options.preset,
    presetData: options.presetData,
  });
  confirmChecked.value = options.checkboxDefault ?? false;
}

export function showConfirm(options: ConfirmOptions): Promise<ConfirmDialogResult> {
  return new Promise((resolve, reject) => {
    queue.push({ options, resolve, reject });
    if (!state.open) presentNext();
  });
}

export function confirm(options: ConfirmOptions): Promise<boolean> {
  return showConfirm(options).then(
    (result) => {
      if (result.action === "confirm") return true;
      throw new Error("cancelled");
    },
    (err) => Promise.reject(err),
  );
}

watch(
  () => state.open,
  (open) => {
    if (!open) confirmChecked.value = false;
  },
);

export function useConfirm() {
  return {
    state: readonly(state),
    confirmChecked,
    close,
    confirmAction,
    emitAction,
    setLoading,
    confirm,
    showConfirm,
  };
}

export { state as confirmState };
export { setLoading as setConfirmLoading };
