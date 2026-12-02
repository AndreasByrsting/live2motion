package engine_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/AndreasByrsting/live2motion/internal/config"
	"github.com/AndreasByrsting/live2motion/internal/engine"
	"github.com/AndreasByrsting/live2motion/internal/store"
)

// 启动时不自动扫描：容器重启（自动更新镜像、宿主机重启）很频繁，
// 每次启动都遍历整库既费磁盘 IO，又正好撞上用户打开面板的时刻，
// 看起来就像「一登录后台就又扫了一遍」。
// 首次自动扫描交给定时器，或由用户手动触发。
func TestStartupDoesNotScan(t *testing.T) {
	dir := t.TempDir()
	srcDir := filepath.Join(dir, "source")
	outDir := filepath.Join(dir, "output")
	if err := os.MkdirAll(srcDir, 0o755); err != nil {
		t.Fatal(err)
	}

	st, err := store.Open(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	cfg := config.Config{
		DataDir:  dir,
		ExifBin:  "l2m-definitely-missing-exiftool",
		HeifBin:  "l2m-definitely-missing-heif",
		LogLevel: "error",
	}
	settings := config.DefaultSettings()
	settings.SourceDir = srcDir
	settings.OutputDir = outDir
	settings.AutoScan = true
	settings.SetupDone = true // 已确认过设置的老实例，启动同样不该扫
	settings.ScanIntervalSec = 3600

	eng := engine.New(cfg, st, settings)
	if err := eng.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer eng.Stop()

	// 给扫描循环充分的时间去「试图」启动扫描
	time.Sleep(1500 * time.Millisecond)

	run, err := st.LastScan(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if run != nil {
		t.Fatalf("启动时不应自动扫描，却记录了扫描：trigger=%s started_at=%d", run.Trigger, run.StartedAt)
	}

	// 手动触发必须照常工作：启动不扫描不代表扫描坏了
	if !eng.TriggerScan("manual") {
		t.Fatal("手动触发扫描应成功入队")
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		run, err = st.LastScan(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if run != nil {
			if run.Trigger != "manual" {
				t.Fatalf("扫描触发来源应为 manual，实际 %s", run.Trigger)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("手动触发后 5 秒内没有产生扫描记录")
		}
		time.Sleep(100 * time.Millisecond)
	}
}
