package playback

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"sync"

	"litepan/internal/domain"
)

const upstreamCopyChunk = 1024 * 1024

var copyBufPool = sync.Pool{
	New: func() any {
		b := make([]byte, upstreamCopyChunk)
		return &b
	},
}

type linkHolder struct {
	svc         *Service
	mu          sync.Mutex
	link        domain.DownloadInfo
	accountID   int64
	fileID      string
	ua          string
	refreshLeft int
}

func (lh *linkHolder) snapshot() domain.DownloadInfo {
	lh.mu.Lock()
	defer lh.mu.Unlock()
	return lh.link
}

// refreshAfterFailure 避免同一个过期链接的并发 Range 各自重复刷新。
func (lh *linkHolder) refreshAfterFailure(ctx context.Context, failed domain.DownloadInfo) (domain.DownloadInfo, bool, error) {
	lh.mu.Lock()
	defer lh.mu.Unlock()
	if lh.link.URL != failed.URL {
		return lh.link, true, nil
	}
	if lh.refreshLeft <= 0 {
		return lh.link, false, nil
	}
	lh.refreshLeft--
	res, err := lh.svc.Resolve(ctx, lh.accountID, lh.fileID, lh.ua, true)
	if err != nil {
		return lh.link, false, err
	}
	lh.link = res.Link
	return lh.link, true, nil
}

func (s *Service) streamUpstreamBody(ctx context.Context, w io.Writer, lh *linkHolder, start, end, partSize int64) error {
	if end < start {
		return nil
	}
	if partSize <= 0 {
		partSize = defaultPartSize
	}
	concurrency := lh.snapshot().Concurrency
	if concurrency <= 1 {
		return s.streamUpstreamSpan(ctx, w, lh, start, end, partSize)
	}
	// 上限 4：8 并发 × 8MB 常驻堆上太高，2MB 分片下 4 并发足够跑满带宽。
	if concurrency > 4 {
		concurrency = 4
	}
	if concurrency > maximumRangeConcurrency {
		concurrency = maximumRangeConcurrency
	}
	parts := int((end - start + partSize) / partSize)
	if concurrency > parts {
		concurrency = parts
	}
	if concurrency <= 1 {
		return s.streamUpstreamSpan(ctx, w, lh, start, end, partSize)
	}
	return s.streamUpstreamSpanParallel(ctx, w, lh, start, end, partSize, concurrency)
}

func (s *Service) streamUpstreamSpan(ctx context.Context, w io.Writer, lh *linkHolder, start, end, partSize int64) error {
	for pos := start; pos <= end; pos += partSize {
		pe := pos + partSize - 1
		if pe > end {
			pe = end
		}
		if err := s.pipeUpstreamRange(ctx, w, lh, pos, pe); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) streamUpstreamSpanParallel(ctx context.Context, w io.Writer, lh *linkHolder, start, end, partSize int64, concurrency int) error {
	type result struct {
		index int
		bufp  *[]byte
		n     int
		err   error
	}

	partCount := int((end - start + partSize) / partSize)
	workerCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	results := make(chan result, concurrency)
	var wg sync.WaitGroup

	launch := func(index int) {
		partStart := start + int64(index)*partSize
		partEnd := partStart + partSize - 1
		if partEnd > end {
			partEnd = end
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			// 池化 buffer，避免每分片 make(0, 8MB) 常驻堆上。
			partLen := partEnd - partStart + 1
			bufp := partBufPool.Get().(*[]byte)
			if int64(cap(*bufp)) < partLen {
				*bufp = make([]byte, partLen)
			}
			buf := (*bufp)[:partLen]
			err := s.pipeUpstreamRangeTo(workerCtx, buf, lh, partStart, partEnd)
			select {
			case results <- result{index: index, bufp: bufp, n: int(partLen), err: err}:
			case <-workerCtx.Done():
				partBufPool.Put(bufp)
			}
		}()
	}

	// 第一片直写以缩短首字节，其余分片有界预取并按原顺序输出。
	nextLaunch := 1
	nextWrite := 1
	pending := make(map[int]result, concurrency)
	for nextLaunch < partCount && nextLaunch < concurrency {
		launch(nextLaunch)
		nextLaunch++
	}

	waitWorkers := func() {
		cancel()
		wg.Wait()
	}
	firstEnd := start + partSize - 1
	if firstEnd > end {
		firstEnd = end
	}
	if err := s.pipeUpstreamRange(workerCtx, w, lh, start, firstEnd); err != nil {
		waitWorkers()
		return err
	}
	for nextLaunch < partCount && nextLaunch-nextWrite < concurrency {
		launch(nextLaunch)
		nextLaunch++
	}
	for nextWrite < partCount {
		var got result
		select {
		case got = <-results:
		case <-ctx.Done():
			waitWorkers()
			return ctx.Err()
		}
		if got.err != nil {
			waitWorkers()
			return got.err
		}
		pending[got.index] = got
		for {
			ready, ok := pending[nextWrite]
			if !ok {
				break
			}
			if err := writeAll(w, (*ready.bufp)[:ready.n]); err != nil {
				partBufPool.Put(ready.bufp)
				waitWorkers()
				return err
			}
			partBufPool.Put(ready.bufp)
			delete(pending, nextWrite)
			nextWrite++
			for nextLaunch < partCount && nextLaunch-nextWrite < concurrency {
				launch(nextLaunch)
				nextLaunch++
			}
		}
	}
	wg.Wait()
	return nil
}

func writeAll(w io.Writer, data []byte) error {
	for len(data) > 0 {
		n, err := w.Write(data)
		if n > 0 {
			data = data[n:]
		}
		if err != nil {
			return err
		}
		if n == 0 {
			return io.ErrShortWrite
		}
	}
	return nil
}

func (s *Service) pipeUpstreamRange(ctx context.Context, w io.Writer, lh *linkHolder, start, end int64) error {
	want := end - start + 1
	resp, err := s.fetchRange(ctx, lh, start, end)
	if err != nil {
		return err
	}
	bufp := copyBufPool.Get().(*[]byte)
	written, err := io.CopyBuffer(w, io.LimitReader(resp.Body, want), *bufp)
	copyBufPool.Put(bufp)
	if err != nil {
		resp.Body.Close()
		return err
	}
	if written == want {
		var extra [1]byte
		n, extraErr := resp.Body.Read(extra[:])
		resp.Body.Close()
		if n > 0 {
			return domain.Errorf(domain.CodeDriverError, "上游未按 Range 返回数据")
		}
		if extraErr != nil && extraErr != io.EOF {
			return extraErr
		}
		return nil
	}
	resp.Body.Close()
	return domain.Errorf(domain.CodeDriverError, "上游 Range 数据不完整：收到 %d，期望 %d", written, want)
}

// pipeUpstreamRangeTo 把 [start,end] 精确写入定长 buf，用于并行分片的池化 buffer。
func (s *Service) pipeUpstreamRangeTo(ctx context.Context, buf []byte, lh *linkHolder, start, end int64) error {
	want := end - start + 1
	if int64(len(buf)) < want {
		return domain.Errorf(domain.CodeDriverError, "分片 buffer 不足")
	}
	resp, err := s.fetchRange(ctx, lh, start, end)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if _, err := io.ReadFull(io.LimitReader(resp.Body, want), buf[:want]); err != nil {
		return domain.Wrap(domain.CodeDriverError, err)
	}
	return nil
}

// fetchRange 统一 Range 请求：401/403 刷新一次 + 206/200 校验，返回可读 body。
func (s *Service) fetchRange(ctx context.Context, lh *linkHolder, start, end int64) (*http.Response, error) {
	link := lh.snapshot()
	want := end - start + 1
	for try := 0; try < 2; try++ {
		resp, err := s.doRangeRequest(ctx, lh.accountID, link, start, end)
		if err != nil {
			return nil, err
		}
		if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
			resp.Body.Close()
			newLink, refreshed, rerr := lh.refreshAfterFailure(ctx, link)
			if rerr != nil {
				return nil, rerr
			}
			if !refreshed {
				return nil, domain.Errorf(domain.CodeDriverError, "上游认证失败")
			}
			link = newLink
			continue
		}
		validFullResponse := resp.StatusCode == http.StatusOK && start == 0 && resp.ContentLength == want
		if resp.StatusCode == http.StatusPartialContent || validFullResponse {
			return resp, nil
		}
		resp.Body.Close()
		if try == 0 {
			newLink, refreshed, rerr := lh.refreshAfterFailure(ctx, link)
			if rerr == nil && refreshed {
				link = newLink
				continue
			}
		}
		return nil, domain.Errorf(domain.CodeDriverError, "上游 Range 返回 %d", resp.StatusCode)
	}
	return nil, domain.Errorf(domain.CodeDriverError, "上游 Range 数据不完整")
}

var partBufPool = sync.Pool{
	New: func() any {
		b := make([]byte, streamingPartSize)
		return &b
	},
}

func (s *Service) probeSizeViaRange0(ctx context.Context, lh *linkHolder) (int64, error) {
	resp, err := s.doRangeRequest(ctx, lh.accountID, lh.snapshot(), 0, 0)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusPartialContent {
		return 0, fmt.Errorf("upstream status %d", resp.StatusCode)
	}
	return parseContentRangeTotal(resp.Header.Get("Content-Range"))
}

func parseContentRangeTotal(v string) (int64, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		return 0, fmt.Errorf("empty content-range")
	}
	parts := strings.Split(v, "/")
	if len(parts) != 2 {
		return 0, fmt.Errorf("invalid content-range")
	}
	total := strings.TrimSpace(parts[1])
	if total == "*" {
		return 0, fmt.Errorf("unknown total")
	}
	n, err := strconv.ParseInt(total, 10, 64)
	if err != nil || n <= 0 {
		return 0, fmt.Errorf("invalid total")
	}
	return n, nil
}

func (s *Service) doRangeRequest(ctx context.Context, accountID int64, link domain.DownloadInfo, start, end int64) (*http.Response, error) {
	release, err := s.rangeLimits.acquire(ctx, accountID, link.Concurrency)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link.URL, nil)
	if err != nil {
		release()
		return nil, err
	}
	for k, vs := range link.Headers {
		for _, v := range vs {
			req.Header.Set(k, v)
		}
	}
	req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, end))
	if benchUpstreamHeaders() || benchForwardClientHeaders() {
		req.Header.Set("Accept", "*/*")
		req.Header.Set("Connection", "keep-alive")
		req.Header.Set("Accept-Encoding", "identity")
	}
	if benchForwardClientHeaders() {
		req.Header.Set("Origin", "http://127.0.0.1:5211")
		req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9")
		req.Header.Set("Sec-Fetch-Site", "same-origin")
		req.Header.Set("Sec-Fetch-Mode", "no-cors")
		req.Header.Set("Sec-Fetch-Dest", "empty")
	}
	resp, err := s.upstreamClient(link).Do(req)
	if err != nil {
		release()
		return nil, err
	}
	resp.Body = &rangeLimitBody{ReadCloser: resp.Body, release: release}
	return resp, nil
}

type rangeLimitBody struct {
	io.ReadCloser
	release func()
	once    sync.Once
}

func (b *rangeLimitBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if err != nil {
		b.once.Do(b.release)
	}
	return n, err
}

func (b *rangeLimitBody) Close() error {
	err := b.ReadCloser.Close()
	b.once.Do(b.release)
	return err
}

func (s *Service) passthrough(w http.ResponseWriter, r *http.Request, req Request, res Resolved, ua string) error {
	target, err := url.Parse(res.Link.URL)
	if err != nil {
		return domain.Errorf(domain.CodeDriverError, "无效下载地址")
	}
	transport := s.upstreamClient(res.Link).Transport
	proxy := &httputil.ReverseProxy{
		Transport: transport,
		Director: func(out *http.Request) {
			out.URL = target
			out.Host = target.Host
			out.Method = r.Method
			out.Header = r.Header.Clone()
			for k, vs := range res.Link.Headers {
				for _, v := range vs {
					out.Header.Set(k, v)
				}
			}
			// 不把客户端认证头透传给上游 CDN。
			out.Header.Del("Host")
			out.Header.Del("Authorization")
			out.Header.Del("Cookie")
			out.Header.Del("X-Admin-Token")
		},
	}
	proxy.ServeHTTP(w, r)
	return nil
}
