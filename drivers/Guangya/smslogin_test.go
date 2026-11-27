package guangya

import (
	"testing"
	"time"
)

func TestNormalizePhoneE164(t *testing.T) {
	got := normalizePhoneE164("13800000000")
	if got != "+86 13800000000" {
		t.Fatalf("normalizePhoneE164 plain = %q", got)
	}
	if got := normalizePhoneE164("+8613800000000"); got != "+86 13800000000" {
		t.Fatalf("normalizePhoneE164 +86 = %q", got)
	}
	if got := normalizePhoneE164(""); got != "" {
		t.Fatalf("normalizePhoneE164 empty = %q", got)
	}
	if got := normalizePhoneE164("123"); got != "" {
		t.Fatalf("normalizePhoneE164 invalid = %q", got)
	}
}

func TestSMSSessionRoundTrip(t *testing.T) {
	s := smsSession{VerificationID: "vid-123", DeviceID: "dev-abc", Phone: "+86 13800000000", Created: time.Now().Unix()}
	token := encodeSMSSession(s)
	back, err := decodeSMSSession(token)
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	if back != s {
		t.Fatalf("roundtrip mismatch: %+v != %+v", back, s)
	}
	if _, err := decodeSMSSession("!!!"); err == nil {
		t.Fatalf("expected error for bad token")
	}
}
