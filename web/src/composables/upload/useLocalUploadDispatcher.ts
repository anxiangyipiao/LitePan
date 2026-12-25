import { uploadApi } from "@/api/upload";
import { getApiErrorMessage } from "@/api/client";
import { isLocalUploadTask } from "@/composables/upload/uploadTaskFormatters";
import type { LocalUploadPayload, UploadTaskDeps } from "@/composables/upload/uploadTaskTypes";
import {
  getActiveUploadSlotUsage,
  getNextUploadTaskCandidate,
  type UploadTaskStream,
} from "@/composables/upload/useUploadTaskStream";
import type { UploadTaskStore } from "@/composables/upload/useUploadTaskStore";
import type { UploadTask } from "@/types/upload";

export function useLocalUploadDispatcher(
  deps: UploadTaskDeps,
  store: UploadTaskStore,
  stream: UploadTaskStream,
) {
  let uploadTaskSchedulerRunning = false;

  async function createSingleUploadTask(
    selectedFile: File,
    conflictPolicy = "overwrite",
    localTask?: UploadTask,
    options: Partial<LocalUploadPayload> = {},
  ) {
    const task = localTask || store.createLocalUploadTask(selectedFile);
    const targetPath = options.targetPath || task.target_path || deps.currentPath.value;
    const displayName = options.displayName || task.file_name || selectedFile.name;
    const targetDisplayPath =
      options.targetDisplayPath || task.target_display_path || buildUploadTargetDisplayPath();
    if (!localTask) store.addLocalUploadTask(task);
    store.localUploadTaskPayloads.set(task.task_id, {
      file: selectedFile,
      conflictPolicy,
      targetPath,
      displayName,
      targetDisplayPath,
    });

    if (store.canceledLocalUploadTaskIds.has(task.task_id)) {
      store.removeLocalUploadTask(task.task_id);
      store.localUploadTaskPayloads.delete(task.task_id);
      return { success: false, canceled: true };
    }
    if (store.batchPauseInProgress.value || store.pausedLocalUploadTaskIds.has(task.task_id)) {
      store.updateLocalUploadTask(task.task_id, { status: "paused", message: "上传已暂停", error: "" });
      return { success: false, paused: true };
    }

    const formData = new FormData();
    // 使用任务创建时固化的账号，避免排队期间切换账号导致文件上传到错误网盘。
    formData.append("account_id", String(task.account_id ?? deps.selectedAccountId.value));
    formData.append("path", targetPath);
    formData.append("file", selectedFile);
    formData.append("conflict_policy", conflictPolicy);
    formData.append("client_task_id", task.task_id);
    formData.append("display_name", displayName);
    formData.append("target_display_path", targetDisplayPath);

    const controller = new AbortController();
    store.localUploadTaskControllers.set(task.task_id, controller);
    try {
      const created = await uploadApi.createTask(formData, {
        signal: controller.signal,
        onProgress: (loaded, total) => {
          const progress = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
          const message =
            total > 0 && loaded >= total
              ? "文件已发送到 LitePan 服务器，正在创建上传任务"
              : `正在将文件发送给 LitePan 服务器 ${progress}%`;
          store.updateLocalUploadTask(task.task_id, { status: "pending", progress, message });
        },
      });
      if (store.canceledLocalUploadTaskIds.has(task.task_id)) {
        try {
          await uploadApi.deleteTask(created.task_id);
        } catch {}
        store.removeLocalUploadTask(task.task_id);
        store.localUploadTaskPayloads.delete(task.task_id);
        return { success: false, canceled: true };
      }
      store.removeLocalUploadTask(task.task_id);
      store.localUploadTaskPayloads.delete(task.task_id);
      await stream.fetchUploadTasks();
      stream.startUploadTaskPolling();
      return { success: true };
    } catch (e) {
      if (controller.signal.aborted || store.canceledLocalUploadTaskIds.has(task.task_id)) {
        store.removeLocalUploadTask(task.task_id);
        store.localUploadTaskPayloads.delete(task.task_id);
        return { success: false, canceled: true };
      }
      const msg = getApiErrorMessage(e, "创建上传任务失败");
      store.updateLocalUploadTask(task.task_id, { status: "failed", message: "创建上传任务失败", error: msg });
      return { success: false };
    } finally {
      store.localUploadTaskControllers.delete(task.task_id);
      void startUploadTaskScheduler();
    }
  }

  async function activateQueuedUploadTask(task: UploadTask) {
    if (isLocalUploadTask(task)) {
      const payload = store.localUploadTaskPayloads.get(task.task_id);
      if (!payload?.file) return false;
      store.localDispatchingTaskIds.add(task.task_id);
      void createSingleUploadTask(payload.file, payload.conflictPolicy, task, payload).finally(() => {
        store.localDispatchingTaskIds.delete(task.task_id);
        void startUploadTaskScheduler();
      });
      return true;
    }
    store.pendingRemoteResumeTaskIds.delete(String(task.task_id));
    void uploadApi
      .resumeTask(task.task_id)
      .then(() => stream.fetchUploadTasks())
      .catch((e) => {
        store.pendingRemoteResumeTaskIds.add(String(task.task_id));
        store.patchRemoteUploadTask(task.task_id, {
          message: getApiErrorMessage(e, "继续上传任务失败"),
        });
      })
      .finally(() => void startUploadTaskScheduler());
    return true;
  }

  async function startUploadTaskScheduler() {
    if (uploadTaskSchedulerRunning) return;
    uploadTaskSchedulerRunning = true;
    try {
      await stream.refreshUploadTaskServerConcurrency();
      while (true) {
        const capacity = Math.max(0, store.uploadTaskServerConcurrency.value - getActiveUploadSlotUsage(store));
        if (capacity <= 0) break;
        const next = getNextUploadTaskCandidate(store);
        if (!next) break;
        const ok = await activateQueuedUploadTask(next);
        if (!ok) break;
      }
    } finally {
      uploadTaskSchedulerRunning = false;
    }
  }

  function buildUploadTargetDisplayPath(relativeDirectory = "") {
    const parts = [...deps.getCurrentBreadcrumbNameParts(), ...relativeDirectory.split("/").filter(Boolean)];
    return parts.join("/");
  }

  return {
    createSingleUploadTask,
    activateQueuedUploadTask,
    startUploadTaskScheduler,
    buildUploadTargetDisplayPath,
  };
}

export type LocalUploadDispatcher = ReturnType<typeof useLocalUploadDispatcher>;
