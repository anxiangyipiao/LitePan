package playback

import (
	"context"
	"sync"
)

const maximumRangeConcurrency = 8

// accountRangeLimiter 让同一账号的本地代理与 FUSE Range 请求共享驱动声明的并发上限。
// key 为 (accountID, limit)：驱动返回的 Concurrency 变化时不沿用旧桶，避免首见冻结。
type accountRangeLimiter struct {
	mu       sync.Mutex
	accounts map[rangeLimiterKey]chan struct{}
}

type rangeLimiterKey struct {
	accountID int64
	limit     int
}

func (l *accountRangeLimiter) acquire(ctx context.Context, accountID int64, limit int) (func(), error) {
	if accountID <= 0 || limit <= 0 {
		return func() {}, nil
	}
	if limit > maximumRangeConcurrency {
		limit = maximumRangeConcurrency
	}

	l.mu.Lock()
	if l.accounts == nil {
		l.accounts = make(map[rangeLimiterKey]chan struct{})
	}
	key := rangeLimiterKey{accountID: accountID, limit: limit}
	sem := l.accounts[key]
	if sem == nil {
		sem = make(chan struct{}, limit)
		l.accounts[key] = sem
	}
	l.mu.Unlock()

	select {
	case sem <- struct{}{}:
		var once sync.Once
		return func() {
			once.Do(func() { <-sem })
		}, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// RemoveAccount 账号删除/禁用时清理其限流桶，避免 map 无限增长。
func (l *accountRangeLimiter) RemoveAccount(accountID int64) {
	if accountID <= 0 {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	for key := range l.accounts {
		if key.accountID == accountID {
			delete(l.accounts, key)
		}
	}
}
