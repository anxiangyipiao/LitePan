import type { ApiResp } from "./types";

export interface SmsSendResult {
  token: string;
  expires_in: number;
  hint?: string;
}

export type SmsStatus = "waiting" | "success" | "failed" | "expired";

export interface SmsVerifyResult {
  status: SmsStatus;
  access_token?: string;
  refresh_token?: string;
  message?: string;
}

async function smsFetch<T>(path: string, body: unknown): Promise<ApiResp<T>> {
  const resp = await fetch(`/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await resp.json()) as ApiResp<T>;
}

export async function smsSend(driverType: string, phone: string) {
  return smsFetch<SmsSendResult>("/sms/send", { driver_type: driverType, phone });
}

export async function smsVerify(driverType: string, token: string, code: string) {
  return smsFetch<SmsVerifyResult>("/sms/verify", { driver_type: driverType, token, code });
}
