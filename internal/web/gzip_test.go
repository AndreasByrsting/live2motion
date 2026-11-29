package web

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func gunzip(t *testing.T, r io.Reader) string {
	t.Helper()
	zr, err := gzip.NewReader(r)
	if err != nil {
		t.Fatalf("gzip.NewReader: %v", err)
	}
	defer zr.Close()
	b, err := io.ReadAll(zr)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	return string(b)
}

func TestGzipCompressesHTML(t *testing.T) {
	body := strings.Repeat("<div class=\"log-row\">日志行内容</div>", 200)
	h := gzipMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// 模拟 http.FileServer：先给长度，再写正文
		w.Header().Set("Content-Length", "12345")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, body)
	}))

	req := httptest.NewRequest(http.MethodGet, "/logs", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, 期望 gzip", got)
	}
	if rec.Header().Get("Content-Length") != "" {
		t.Fatalf("压缩后必须删掉 Content-Length，实际 %q", rec.Header().Get("Content-Length"))
	}
	if got := gunzip(t, rec.Body); got != body {
		t.Fatalf("解压后内容不一致：%d vs %d 字节", len(got), len(body))
	}
	if rec.Body.Len() >= len(body) {
		t.Fatalf("压缩没有变小：%d >= %d", rec.Body.Len(), len(body))
	}
}

func TestGzipSkipsSSE(t *testing.T) {
	h := gzipMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "event: log\ndata: {}\n\n")
	}))
	req := httptest.NewRequest(http.MethodGet, "/api/events", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if enc := rec.Header().Get("Content-Encoding"); enc != "" {
		t.Fatalf("SSE 不能压缩，实际 Content-Encoding=%q", enc)
	}
	if !strings.Contains(rec.Body.String(), "event: log") {
		t.Fatalf("SSE 正文被破坏：%q", rec.Body.String())
	}
}

func TestGzipSkipsEmptyBody(t *testing.T) {
	h := gzipMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotModified)
	}))
	req := httptest.NewRequest(http.MethodGet, "/logs", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if enc := rec.Header().Get("Content-Encoding"); enc != "" {
		t.Fatalf("304 不该带 Content-Encoding，实际 %q", enc)
	}
	if rec.Body.Len() != 0 {
		t.Fatalf("304 不该有正文，实际 %d 字节", rec.Body.Len())
	}
}

func TestGzipRespectsNoAcceptEncoding(t *testing.T) {
	h := gzipMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "plain")
	}))
	req := httptest.NewRequest(http.MethodGet, "/logs", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if enc := rec.Header().Get("Content-Encoding"); enc != "" {
		t.Fatalf("客户端不支持 gzip 时不该压缩，实际 %q", enc)
	}
	if rec.Body.String() != "plain" {
		t.Fatalf("正文 = %q", rec.Body.String())
	}
}
