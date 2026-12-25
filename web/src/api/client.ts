import type { ApiResp } from "./types";

export class ApiError extends Error {
  readonly errorType: string;
  readonly status: number;
  constructor(message: string, errorType: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.errorType = errorType;
    this.status = status;
  }
}

export function getApiErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

type Query = Record<string, string | number | boolean | undefined>;

interface RequestOptions {
  query?: Query;
  body?: unknown;
  form?: URLSearchParams;
  skipAuthRedirect?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

function buildURL(path: string, query?: Query): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined) params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

let authRedirectAt = 0;

function maybeRedirectLogin(status: number, skip?: boolean) {
  if (skip || status !== 401) return;
  // 带时间窗的防重入锁，避免跳转被拦截后永久失去 401 处理能力。
  const now = Date.now();
  if (now - authRedirectAt < 5000) return;
  const path = window.location.pathname;
  if (path === "/login" || path.startsWith("/login")) return;
  authRedirectAt = now;
  const redirect = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.assign(`/login?redirect=${redirect}`);
}

function shouldSkipAuthRedirect(path: string): boolean {
  return path.startsWith("/auth/") || path.startsWith("/public/");
}

const defaultRequestTimeoutMs = 90_000;
const getTimeoutMs = 15_000;

async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;
  const timeout = opts.timeoutMs ?? (method === "GET" ? getTimeoutMs : defaultRequestTimeoutMs);
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeout);
  const onAbort = () => {
    cancelled = true;
    controller.abort();
  };
  if (opts.signal?.aborted) {
    onAbort();
  } else {
    opts.signal?.addEventListener("abort", onAbort, { once: true });
  }
  const init: RequestInit = {
    method,
    credentials: "include",
    headers: {},
    signal: controller.signal,
  };
  if (opts.form) {
    init.body = opts.form;
  } else if (opts.body !== undefined) {
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
    init.body = JSON.stringify(opts.body);
  }
  if (method !== "GET" && method !== "HEAD") {
    // Origin 是 fetch 禁止头，浏览器会忽略，无需手工设置。
  }

  const toNetworkError = (e: unknown): ApiError => {
    if (e instanceof DOMException && e.name === "AbortError") {
      if (cancelled || opts.signal?.aborted) return new ApiError("请求已取消", "aborted", 0);
      return new ApiError("请求超时，请稍后重试", "timeout", 0);
    }
    if (e instanceof ApiError) return e;
    return new ApiError("网络请求失败，请检查后端是否在运行", "network_error", 0);
  };

  let resp: Response;
  try {
    resp = await fetch(buildURL(`/api${path}`, opts.query), init);
  } catch (e) {
    throw toNetworkError(e);
  }

  let payload: ApiResp<T> | null = null;
  try {
    payload = (await resp.json()) as ApiResp<T>;
  } catch (e) {
    if (timedOut || cancelled || opts.signal?.aborted) throw toNetworkError(e);
    /* 非 JSON 响应由调用方另行处理 */
  } finally {
    // 超时计时覆盖响应体读取，避免流挂起时无限等待。
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }

  if (!payload) {
    maybeRedirectLogin(resp.status, opts.skipAuthRedirect || shouldSkipAuthRedirect(path));
    if (!resp.ok) throw new ApiError(`请求失败 (${resp.status})`, "http_error", resp.status);
    return undefined as T;
  }

  if (!payload.success) {
    const errorType = payload.error_type || "unknown";
    maybeRedirectLogin(resp.status, opts.skipAuthRedirect || shouldSkipAuthRedirect(path));
    throw new ApiError(payload.message || "请求失败", errorType, resp.status);
  }
  return payload.data as T;
}

export const http = {
  get: <T>(path: string, query?: Query, timeoutMs?: number, signal?: AbortSignal) =>
    request<T>("GET", path, { query, timeoutMs, signal }),
  post: <T>(path: string, body?: unknown, query?: Query, signal?: AbortSignal) =>
    request<T>("POST", path, { body, query, signal }),
  put: <T>(path: string, body?: unknown, query?: Query, signal?: AbortSignal) =>
    request<T>("PUT", path, { body, query, signal }),
  del: <T>(path: string, body?: unknown, query?: Query, signal?: AbortSignal) =>
    request<T>("DELETE", path, { body, query, signal }),
  form: <T>(path: string, form: URLSearchParams, signal?: AbortSignal) =>
    request<T>("POST", path, { form, signal, skipAuthRedirect: path.startsWith("/auth/") }),
};
