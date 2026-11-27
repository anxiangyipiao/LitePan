package playback

import (
	"net/http"
)

func writeRedirect(w http.ResponseWriter, r *http.Request, res Resolved, intent Intent) {
	writeDynamicRedirectHeaders(w.Header())
	url := res.Link.URL
	// WebDAV Range 播放强制走代理：多数播放器忽略 302 上的 Content-Range，
	// 会从 0 重拉造成双倍计费。调用方应在 intent.WebDAV + Range 时选 ActionStream。
	http.Redirect(w, r, url, http.StatusFound)
}

// 禁止缓存 302，避免过期直链
func writeDynamicRedirectHeaders(header http.Header) {
	header.Set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
	header.Set("Pragma", "no-cache")
	header.Set("Expires", "0")
	header.Set("Referrer-Policy", "no-referrer")
}
