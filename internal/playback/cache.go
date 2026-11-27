package playback

import (
	"time"

	"litepan/internal/domain"
)

const (
	defaultLinkTTL  = 5 * time.Minute
	defaultPartSize = 8 << 20
	// streamingPartSize 普通代理播放分片；fusePartSize FUSE 窗口分片。
	streamingPartSize = 2 << 20
	fusePartSize      = 4 << 20
)

type Resolved struct {
	File domain.FileItem
	Link domain.DownloadInfo
	Mode domain.DownloadMode
}
