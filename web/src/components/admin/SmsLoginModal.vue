<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { smsSend, smsVerify } from "@/api/sms";
import { toast } from "@/composables/useToast";
import AppModal from "@/components/base/AppModal.vue";
import AppButton from "@/components/base/AppButton.vue";
import AppInput from "@/components/base/AppInput.vue";

const props = defineProps<{ open: boolean; driverType: string }>();
const emit = defineEmits<{ close: []; success: [credentials: Record<string, string>] }>();

type Phase = "phone" | "sending" | "code" | "verifying" | "success" | "error";

const phase = ref<Phase>("phone");
const phone = ref("");
const code = ref("");
const message = ref("");
const token = ref("");
const hintText = ref("短信验证码已发送，请查收后输入");
const resendIn = ref(0);

let countdownTimer: ReturnType<typeof setInterval> | null = null;

const canSend = computed(() => phone.value.trim().length >= 6 && phase.value !== "sending");
const canVerify = computed(() => code.value.trim().length > 0 && phase.value === "code");
const resendText = computed(() =>
  resendIn.value > 0 ? `重新发送(${resendIn.value}s)` : "重新发送",
);

function clearCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function startResendCountdown(seconds: number) {
  clearCountdown();
  resendIn.value = Math.max(0, seconds || 0);
  if (resendIn.value <= 0) return;
  countdownTimer = setInterval(() => {
    resendIn.value = Math.max(0, resendIn.value - 1);
    if (resendIn.value <= 0) clearCountdown();
  }, 1000);
}

function reset() {
  clearCountdown();
  phase.value = "phone";
  phone.value = "";
  code.value = "";
  message.value = "";
  token.value = "";
  resendIn.value = 0;
  hintText.value = "短信验证码已发送，请查收后输入";
}

async function send() {
  if (!canSend.value) return;
  phase.value = "sending";
  message.value = "";
  try {
    const res = await smsSend(props.driverType, phone.value.trim());
    if (!res.success || !res.data?.token) {
      throw new Error(res.message || "短信发送失败");
    }
    token.value = res.data.token;
    if (res.data.hint?.trim()) hintText.value = res.data.hint.trim();
    phase.value = "code";
    startResendCountdown(60);
  } catch (e) {
    phase.value = "error";
    message.value = e instanceof Error ? e.message : "短信发送失败";
  }
}

async function verify() {
  if (!canVerify.value) return;
  phase.value = "verifying";
  message.value = "";
  try {
    const res = await smsVerify(props.driverType, token.value, code.value.trim());
    if (!res.success || !res.data?.status) {
      throw new Error(res.message || "校验失败");
    }
    const { status, access_token: accessToken, refresh_token: refreshToken, message: msg } = res.data;
    if (status === "success" && accessToken) {
      const credentials: Record<string, string> = { access_token: accessToken };
      if (refreshToken) credentials.refresh_token = refreshToken;
      phase.value = "success";
      clearCountdown();
      toast.success("短信登录成功，访问令牌已自动填入表单");
      emit("success", credentials);
      return;
    }
    phase.value = "error";
    message.value = msg || (status === "expired" ? "验证码已过期，请重新获取" : "短信登录失败");
  } catch (e) {
    phase.value = "error";
    message.value = e instanceof Error ? e.message : "校验失败";
  }
}

function backToPhone() {
  clearCountdown();
  phase.value = "phone";
  code.value = "";
  message.value = "";
  token.value = "";
}

function handleClose() {
  clearCountdown();
  emit("close");
}

watch(
  () => props.open,
  (open) => {
    if (open && props.driverType) {
      reset();
    } else {
      clearCountdown();
    }
  },
);

onUnmounted(() => {
  clearCountdown();
});
</script>

<template>
  <AppModal :open="open" bare @close="handleClose">
    <div class="sms-panel">
      <div class="sms-panel-header">
        <div class="sms-panel-title">
          <i class="fas fa-sms"></i>
          <span>短信登录</span>
        </div>
        <button class="sms-panel-close" type="button" aria-label="关闭" @click="handleClose">×</button>
      </div>

      <div class="sms-panel-body">
        <div v-if="phase === 'phone' || phase === 'sending'" class="sms-form">
          <div class="sms-label">手机号</div>
          <AppInput v-model="phone" placeholder="请输入手机号，如 13800000000" inputmode="tel" />
          <div class="sms-tip">支持 138xxxxxxxx / +86138xxxxxxxx 格式，短信只需验证一次，之后自动用令牌续期</div>
          <AppButton variant="primary" :disabled="!canSend" @click="send">
            {{ phase === "sending" ? "发送中…" : "发送验证码" }}
          </AppButton>
        </div>

        <div v-else-if="phase === 'code' || phase === 'verifying'" class="sms-form">
          <div class="sms-label">短信验证码</div>
          <div class="sms-hint">{{ hintText }}</div>
          <AppInput v-model="code" placeholder="请输入收到的短信验证码" inputmode="numeric" />
          <div class="sms-actions">
            <AppButton variant="primary" :disabled="!canVerify" @click="verify">
              {{ phase === "verifying" ? "校验中…" : "验证并登录" }}
            </AppButton>
            <AppButton variant="secondary" :disabled="resendIn > 0 || phase === 'verifying'" @click="send">
              {{ resendText }}
            </AppButton>
          </div>
          <button class="sms-back" type="button" @click="backToPhone">← 更换手机号</button>
        </div>

        <div v-else-if="phase === 'success'" class="sms-state">
          <i class="fas fa-circle-check"></i>
          <div class="sms-result-title">登录成功</div>
          <div class="sms-hint">访问令牌已自动填入表单</div>
        </div>

        <div v-else class="sms-state sms-state--failed">
          <i class="fas fa-circle-exclamation"></i>
          <div class="sms-result-title">短信登录失败</div>
          <div class="sms-hint">{{ message || "请重试" }}</div>
          <div class="sms-actions">
            <AppButton variant="secondary" @click="backToPhone">重新发送</AppButton>
          </div>
        </div>
      </div>
    </div>
  </AppModal>
</template>

<style scoped>
.sms-panel {
  width: 360px;
  max-width: 92vw;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 16px;
  background: var(--surface);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.2);
}

.sms-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 20px;
  background: var(--panel-head-bg);
  border-bottom: 1px solid var(--border);
  border-top-left-radius: 16px;
  border-top-right-radius: 16px;
}

.sms-panel-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--text);
  font-size: 15px;
  font-weight: 600;
}

.sms-panel-title i {
  color: var(--brand);
  font-size: 15px;
}

.sms-panel-close {
  width: 28px;
  height: 28px;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 24px;
  line-height: 1;
}

.sms-panel-close:hover {
  color: var(--text);
}

.sms-panel-body {
  display: flex;
  align-items: stretch;
  justify-content: center;
  min-height: 280px;
  padding: 24px 20px;
  box-sizing: border-box;
}

.sms-form {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sms-label {
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.sms-hint,
.sms-tip {
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
}

.sms-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.sms-back {
  border: 0;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 12px;
  text-align: left;
  padding: 0;
}

.sms-back:hover {
  color: var(--brand);
}

.sms-state {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  text-align: center;
  color: var(--text);
  font-size: 13px;
}

.sms-state--failed {
  color: #b91c1c;
}

.sms-state i {
  font-size: 40px;
}

.sms-result-title {
  color: var(--text);
  font-size: 15px;
  font-weight: 600;
}
</style>
