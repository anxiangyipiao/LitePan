package guangya

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"strings"
	"time"

	"litepan/internal/domain"
	"litepan/internal/driver"
)

const (
	pathAuthVerification      = "/v1/auth/verification"
	pathAuthVerificationVerify = "/v1/auth/verification/verify"
	pathAuthSignin            = "/v1/auth/signin"
	pathShieldCaptchaInit     = "/v1/shield/captcha/init"

	smsSessionTTL = 300
)

type smsSession struct {
	VerificationID string `json:"vid"`
	DeviceID       string `json:"did"`
	Phone          string `json:"phone"`
	Created        int64  `json:"ts"`
}

type verificationResp struct {
	Error          string `json:"error"`
	ErrorDesc      string `json:"error_description"`
	VerificationID string `json:"verification_id"`
}

type verifyResp struct {
	Error             string `json:"error"`
	ErrorDesc         string `json:"error_description"`
	VerificationToken string `json:"verification_token"`
}

type signinResp struct {
	Error        string `json:"error"`
	ErrorDesc    string `json:"error_description"`
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
}

type captchaInitResp struct {
	Error        string `json:"error"`
	ErrorDesc    string `json:"error_description"`
	CaptchaToken string `json:"captcha_token"`
}

func (d *Driver) StartSMSLogin(ctx context.Context, phone string) (*driver.SMSStartResult, error) {
	e164 := normalizePhoneE164(phone)
	if e164 == "" {
		return nil, domain.Errorf(domain.CodeValidation, "请填写正确的手机号")
	}
	if d.client == nil {
		d.client = newAccountClient()
	}
	d.mu.Lock()
	d.deviceIDVal = normalizeDeviceID(d.add.DeviceID)
	if d.deviceIDVal == "" {
		d.deviceIDVal = newDeviceID()
	}
	deviceID := d.deviceIDVal
	d.mu.Unlock()

	vid, err := d.requestVerificationID(ctx, e164, deviceID, false)
	if err != nil {
		return nil, err
	}
	token := encodeSMSSession(smsSession{VerificationID: vid, DeviceID: deviceID, Phone: e164, Created: time.Now().Unix()})
	return &driver.SMSStartResult{
		Token:     token,
		ExpiresIn: smsSessionTTL,
		Hint:      "短信验证码已发送，请查收后输入",
	}, nil
}

func (d *Driver) VerifySMSLogin(ctx context.Context, token, code string) (*driver.QRPollResult, error) {
	sess, err := decodeSMSSession(token)
	if err != nil || strings.TrimSpace(sess.VerificationID) == "" {
		return nil, domain.Errorf(domain.CodeValidation, "短信会话无效，请重新获取验证码")
	}
	if time.Now().Unix()-sess.Created > smsSessionTTL {
		return &driver.QRPollResult{Status: driver.QRExpired, Message: "验证码已过期，请重新获取"}, nil
	}
	code = strings.TrimSpace(code)
	if code == "" {
		return nil, domain.Errorf(domain.CodeValidation, "请填写短信验证码")
	}
	if d.client == nil {
		d.client = newAccountClient()
	}

	verificationToken, err := d.verifyCode(ctx, sess, code)
	if err != nil {
		return &driver.QRPollResult{Status: driver.QRFailed, Message: err.Error()}, nil
	}
	creds, err := d.signin(ctx, sess, code, verificationToken)
	if err != nil {
		return &driver.QRPollResult{Status: driver.QRFailed, Message: err.Error()}, nil
	}
	return &driver.QRPollResult{Status: driver.QRSuccess, Credentials: *creds}, nil
}

func (d *Driver) verifyCode(ctx context.Context, sess smsSession, code string) (string, error) {
	var out verifyResp
	if err := d.smsAccountPOST(ctx, sess.DeviceID, "", pathAuthVerificationVerify, map[string]any{
		"verification_id":   sess.VerificationID,
		"verification_code": code,
		"client_id":         d.clientID(),
	}, &out); err != nil {
		return "", err
	}
	if out.Error != "" || strings.TrimSpace(out.VerificationToken) == "" {
		return "", domain.Errorf(domain.CodeDriverError, "验证码校验失败：%s", firstNonEmpty(out.ErrorDesc, out.Error, "未知错误"))
	}
	return strings.TrimSpace(out.VerificationToken), nil
}

func (d *Driver) signin(ctx context.Context, sess smsSession, code, verificationToken string) (*domain.AuthCredentials, error) {
	var out signinResp
	if err := d.smsAccountPOST(ctx, sess.DeviceID, "", pathAuthSignin, map[string]any{
		"verification_code":  code,
		"verification_token": verificationToken,
		"username":           sess.Phone,
		"client_id":          d.clientID(),
	}, &out); err != nil {
		return nil, err
	}
	if out.Error != "" || strings.TrimSpace(out.AccessToken) == "" {
		return nil, domain.Errorf(domain.CodeDriverError, "光鸭登录失败：%s", firstNonEmpty(out.ErrorDesc, out.Error, "未知错误"))
	}
	return &domain.AuthCredentials{
		AccessToken:  strings.TrimSpace(out.AccessToken),
		RefreshToken: strings.TrimSpace(out.RefreshToken),
	}, nil
}

func (d *Driver) requestVerificationID(ctx context.Context, e164, deviceID string, forceCaptcha bool) (string, error) {
	captchaToken, err := d.ensureCaptchaToken(ctx, e164, deviceID, forceCaptcha)
	if err != nil {
		return "", err
	}
	var out verificationResp
	if err := d.smsAccountPOST(ctx, deviceID, captchaToken, pathAuthVerification, map[string]any{
		"phone_number": e164,
		"target":       "ANY",
		"client_id":    d.clientID(),
	}, &out); err != nil {
		return "", err
	}
	if out.Error == "" && strings.TrimSpace(out.VerificationID) != "" {
		return strings.TrimSpace(out.VerificationID), nil
	}
	if !forceCaptcha && (strings.Contains(out.Error, "captcha_invalid") || strings.Contains(out.ErrorDesc, "captcha_token expired")) {
		return d.requestVerificationID(ctx, e164, deviceID, true)
	}
	return "", domain.Errorf(domain.CodeDriverError, "短信发送失败：%s", firstNonEmpty(out.ErrorDesc, out.Error, "未知错误"))
}

func (d *Driver) ensureCaptchaToken(ctx context.Context, e164, deviceID string, force bool) (string, error) {
	d.mu.Lock()
	cached := strings.TrimSpace(d.captchaToken)
	d.mu.Unlock()
	if !force && cached != "" {
		return cached, nil
	}
	plain := normalizeCaptchaUsername(e164)
	var out captchaInitResp
	if err := d.smsAccountPOST(ctx, deviceID, cached, pathShieldCaptchaInit, map[string]any{
		"client_id": d.clientID(),
		"action":    "POST:" + pathAuthVerification,
		"device_id": deviceID,
		"meta": map[string]any{
			"username":           e164,
			"phone_number":       e164,
			"VERIFICATION_PHONE": plain,
		},
	}, &out); err != nil {
		return "", err
	}
	if out.Error != "" || strings.TrimSpace(out.CaptchaToken) == "" {
		return "", domain.Errorf(domain.CodeDriverError, "初始化验证码令牌失败：%s", firstNonEmpty(out.ErrorDesc, out.Error, "未知错误"))
	}
	token := strings.TrimSpace(out.CaptchaToken)
	d.mu.Lock()
	d.captchaToken = token
	d.mu.Unlock()
	return token, nil
}

func normalizePhoneE164(phone string) string {
	p := strings.TrimSpace(phone)
	if p == "" {
		return ""
	}
	p = strings.ReplaceAll(p, " ", "")
	p = strings.ReplaceAll(p, "-", "")
	if strings.HasPrefix(p, "+") {
		if strings.HasPrefix(p, "+86") && len(p) > 3 {
			rest := strings.TrimPrefix(p, "+86")
			if !isDigits(rest) || len(rest) != 11 {
				return ""
			}
			return "+86 " + rest
		}
		return p
	}
	digits := normalizeCaptchaUsername(p)
	if len(digits) == 11 {
		return "+86 " + digits
	}
	return ""
}

func normalizeCaptchaUsername(phone string) string {
	p := strings.TrimSpace(phone)
	p = strings.ReplaceAll(p, " ", "")
	p = strings.ReplaceAll(p, "-", "")
	p = strings.TrimPrefix(p, "+")
	var b strings.Builder
	for _, ch := range p {
		if ch >= '0' && ch <= '9' {
			b.WriteRune(ch)
		}
	}
	digits := b.String()
	if strings.HasPrefix(digits, "86") && len(digits) > 11 {
		digits = digits[2:]
	}
	return digits
}

func isDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, ch := range s {
		if ch < '0' || ch > '9' {
			return false
		}
	}
	return true
}

func encodeSMSSession(s smsSession) string {
	b, _ := json.Marshal(s)
	return base64.RawURLEncoding.EncodeToString(b)
}

func decodeSMSSession(s string) (smsSession, error) {
	var out smsSession
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimSpace(s))
	if err != nil {
		return out, err
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return out, err
	}
	return out, nil
}
