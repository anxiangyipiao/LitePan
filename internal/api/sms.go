package api

import (
	"context"
	"net/http"
	"strings"

	"litepan/internal/domain"
	"litepan/internal/driver"
)

type smsSendReq struct {
	DriverType string `json:"driver_type"`
	Phone      string `json:"phone"`
}

type smsSendResp struct {
	Token     string `json:"token"`
	ExpiresIn int    `json:"expires_in"`
	Hint      string `json:"hint,omitempty"`
}

type smsVerifyReq struct {
	DriverType string `json:"driver_type"`
	Token      string `json:"token"`
	Code       string `json:"code"`
}

type smsVerifyResp struct {
	Status       string `json:"status"`
	AccessToken  string `json:"access_token,omitempty"`
	RefreshToken string `json:"refresh_token,omitempty"`
	Message      string `json:"message,omitempty"`
}

func smsProvider(ctx context.Context, driverType string) (driver.SMSLoginProvider, func(context.Context), error) {
	dt := strings.TrimSpace(driverType)
	if dt == "" {
		return nil, nil, domain.Errorf(domain.CodeValidation, "缺少 driver_type")
	}
	drv, release, err := driver.OpenEphemeral(ctx, dt, "", driver.EphemeralConfig{})
	if err != nil {
		return nil, nil, err
	}
	p, ok := drv.(driver.SMSLoginProvider)
	if !ok {
		release(ctx)
		return nil, nil, domain.Errorf(domain.CodeValidation, "该驱动不支持短信登录")
	}
	return p, release, nil
}

func (h *Handler) sendSMSCode(w http.ResponseWriter, r *http.Request) {
	var in smsSendReq
	if err := decodeJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if strings.TrimSpace(in.Phone) == "" {
		writeErr(w, domain.Errorf(domain.CodeValidation, "请填写手机号"))
		return
	}
	p, release, err := smsProvider(r.Context(), in.DriverType)
	if err != nil {
		writeErr(w, err)
		return
	}
	defer release(r.Context())

	res, err := p.StartSMSLogin(r.Context(), in.Phone)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeOK(w, smsSendResp{
		Token:     res.Token,
		ExpiresIn: res.ExpiresIn,
		Hint:      res.Hint,
	})
}

func (h *Handler) verifySMSCode(w http.ResponseWriter, r *http.Request) {
	var in smsVerifyReq
	if err := decodeJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if strings.TrimSpace(in.Token) == "" {
		writeErr(w, domain.Errorf(domain.CodeValidation, "缺少短信会话 token"))
		return
	}
	if strings.TrimSpace(in.Code) == "" {
		writeErr(w, domain.Errorf(domain.CodeValidation, "请填写短信验证码"))
		return
	}
	p, release, err := smsProvider(r.Context(), in.DriverType)
	if err != nil {
		writeErr(w, err)
		return
	}
	defer release(r.Context())

	res, err := p.VerifySMSLogin(r.Context(), in.Token, in.Code)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeOK(w, smsVerifyResp{
		Status:       string(res.Status),
		AccessToken:  res.Credentials.AccessToken,
		RefreshToken: res.Credentials.RefreshToken,
		Message:      res.Message,
	})
}
