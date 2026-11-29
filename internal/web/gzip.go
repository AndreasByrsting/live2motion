package web

import (
	"compress/gzip"
	"io"
	"net/http"
	"strings"
	"sync"
)

// 页面与局部片段都是「几千字日志 / 整张表格」的重复度很高的 HTML，
// 不压缩时 /logs 一页 100 KB 上下，走 Wi-Fi 明显拖慢首屏。
var gzPool = sync.Pool{New: func() any { return gzip.NewWriter(io.Discard) }}

// compressible 判断该请求是否值得压缩。
// 只压缩服务端自己生成的文本资源；SSE 是长连接绝对不能压在 gzip 后面
// （不 flush 就永远攒在缓冲区里，实时推送会彻底卡死）。
func compressible(path string) bool {
	switch path {
	case "", "/", "/jobs", "/logs", "/settings":
		return true
	}
	if strings.HasPrefix(path, "/partials/") {
		return true
	}
	if strings.HasPrefix(path, "/static/") {
		for _, ext := range []string{".css", ".js", ".svg", ".json", ".map"} {
			if strings.HasSuffix(path, ext) {
				return true
			}
		}
	}
	return false
}

func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		name := strings.TrimSpace(strings.SplitN(part, ";", 2)[0])
		if strings.EqualFold(name, "gzip") {
			return true
		}
	}
	return false
}

// gzipMiddleware 对 HTML / CSS / JS 做 gzip。
// 关键点：Content-Encoding 与 Content-Length 只能在确定要写正文时设置，
// 否则 304 / 204 这类无正文响应带上 gzip 头会让浏览器一直等正文。
func gzipMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Range 请求交给原样处理，避免和分片语义打架
		if !compressible(r.URL.Path) || r.Header.Get("Range") != "" || !acceptsGzip(r) {
			next.ServeHTTP(w, r)
			return
		}

		gz := gzPool.Get().(*gzip.Writer)
		gz.Reset(w)
		cw := &gzipResponseWriter{ResponseWriter: w, gz: gz}

		next.ServeHTTP(cw, r)

		// 只有真正压过正文才收尾；没压过就保持干净的空响应
		if cw.compressing {
			_ = gz.Close()
		}
		gz.Reset(io.Discard)
		gzPool.Put(gz)
	})
}

type gzipResponseWriter struct {
	http.ResponseWriter
	gz          *gzip.Writer
	wroteHeader bool
	compressing bool
}

func (w *gzipResponseWriter) WriteHeader(code int) {
	if w.wroteHeader {
		return
	}
	w.wroteHeader = true

	// 无正文的状态码：不压缩，原样放过
	if code == http.StatusNoContent || code == http.StatusNotModified {
		w.ResponseWriter.WriteHeader(code)
		return
	}

	h := w.ResponseWriter.Header()
	h.Del("Content-Length")
	h.Set("Content-Encoding", "gzip")
	h.Add("Vary", "Accept-Encoding")
	w.compressing = true
	w.ResponseWriter.WriteHeader(code)
}

func (w *gzipResponseWriter) Write(b []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	if !w.compressing {
		return w.ResponseWriter.Write(b)
	}
	return w.gz.Write(b)
}

// Flush 让 htmx / 流式分段仍能及时看到数据。
func (w *gzipResponseWriter) Flush() {
	if w.compressing {
		_ = w.gz.Flush()
	}
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}
