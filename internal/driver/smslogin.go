package driver

import (
	"context"

	"litepan/internal/domain"
)

// SMSStartResult 是短信发送成功后的返回；Token 为不透明会话令牌，由前端持有并在校验时回传。
type SMSStartResult struct {
	Token     string // 不透明会话令牌（base64(JSON)，含 verification_id 等）
	ExpiresIn int    // 会话有效期（秒）
	Hint      string // 提示文案（驱动文案，前端不特判）
}

// SMSLoginProvider 可选：短信验证码登录获取运行凭证。
type SMSLoginProvider interface {
	StartSMSLogin(ctx context.Context, phone string) (*SMSStartResult, error)
	VerifySMSLogin(ctx context.Context, token, code string) (*QRPollResult, error)
}

// VerifySMSCredentials 是 VerifySMSLogin 成功时的凭证别名，复用 QRPollResult 的 Credentials 结构。
type SMSCredentials = domain.AuthCredentials
