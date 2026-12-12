package service

import (
	"bytes"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// MPEG-1 Layer III, 128 kbit/s, 44.1 kHz, no CRC, no padding: 417-byte frames
// of 1152 samples.
var testMP3Header = []byte{0xFF, 0xFB, 0x90, 0x00}

const testMP3FrameSize = 417

// testMP3 builds an ID3v2-tagged MP3 of n audio frames (plus an optional
// leading Xing frame) and a trailing ID3v1 tag.
func testMP3(n int, xing bool) []byte {
	var b bytes.Buffer
	b.Write([]byte{'I', 'D', '3', 3, 0, 0, 0, 0, 0, 20}) // 20-byte tag body
	b.Write(make([]byte, 20))
	frame := func(marker string) {
		f := make([]byte, testMP3FrameSize)
		copy(f, testMP3Header)
		copy(f[36:], marker)
		b.Write(f)
	}
	if xing {
		frame("Xing")
	}
	for i := 0; i < n; i++ {
		frame("")
	}
	b.WriteString("TAG")
	b.Write(make([]byte, 125))
	return b.Bytes()
}

func TestMP3Duration(t *testing.T) {
	want := 100 * 1152 * time.Second / 44100 // ~2.612s
	if got := mp3Duration(testMP3(100, false)); got != want {
		t.Errorf("CBR: got %v, want %v", got, want)
	}
	if got := mp3Duration(testMP3(100, true)); got != want {
		t.Errorf("with a Xing frame: got %v, want %v", got, want)
	}
	if got := mp3Duration([]byte("ID3 but nothing else useful")); got != 0 {
		t.Errorf("garbage: got %v, want 0", got)
	}
	if got := mp3Duration(nil); got != 0 {
		t.Errorf("empty: got %v, want 0", got)
	}
}

func TestOggDurationOfEncodedClip(t *testing.T) {
	for _, seconds := range []float64{0.5, 2.5, 5, 10} {
		ogg, err := encodeWAVToOpus(testWAV(1, 48000, 16, seconds))
		if err != nil {
			t.Fatal(err)
		}
		got := oggDuration(ogg).Seconds()
		if math.Abs(got-seconds) > 0.05 {
			t.Errorf("%.1fs clip: oggDuration = %.3fs", seconds, got)
		}
	}
	if d := oggDuration([]byte("ID3 not an ogg file at all, just bytes")); d != 0 {
		t.Errorf("non-ogg data: got %v, want 0", d)
	}
	if d := oggDuration(nil); d != 0 {
		t.Errorf("empty data: got %v, want 0", d)
	}
}

func newSoundboardTestService(t *testing.T) (*SoundboardService, *repository.SoundboardRepository, string) {
	t.Helper()
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("NewDB: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.RunMigrations(); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}
	repo := repository.NewSoundboardRepository(db)
	dir := t.TempDir()
	return NewSoundboardService(repo, dir), repo, dir
}

func TestSoundboardStoresDurationOnUpload(t *testing.T) {
	svc, _, _ := newSoundboardTestService(t)
	const user = "qkUrdzLDoqslx8EEy2cM7Q=="

	mp3, err := svc.Create(user, testMP3(100, false), "Horn", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if mp3.DurationMs == nil || *mp3.DurationMs != 2612 {
		t.Fatalf("mp3 duration_ms = %v, want 2612", mp3.DurationMs)
	}
	if d, ok := svc.SoundDuration(mp3.ID); !ok || d != 2612*time.Millisecond {
		t.Fatalf("SoundDuration = %v %v", d, ok)
	}

	ogg, err := svc.ReplaceAudio(mp3.ID, testWAV(1, 48000, 16, 4))
	if err != nil {
		t.Fatal(err)
	}
	if ogg.DurationMs == nil || math.Abs(float64(*ogg.DurationMs)-4000) > 50 {
		t.Fatalf("replaced duration_ms = %v, want ~4000", ogg.DurationMs)
	}
	if _, ok := svc.SoundDuration("missing"); ok {
		t.Fatal("unknown sound reported as existing")
	}
}

func TestSoundboardBackfillsDurationOnFirstPlay(t *testing.T) {
	svc, repo, dir := newSoundboardTestService(t)
	// A row from before migration 69: no duration stored.
	if err := os.MkdirAll(filepath.Join(dir, "soundboard"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "soundboard", "old.mp3"), testMP3(100, false), 0644); err != nil {
		t.Fatal(err)
	}
	if err := repo.Create(&models.SoundboardSound{
		ID: "old", Name: "Old", Aliases: []string{}, Filename: "old.mp3", Format: "mp3", CreatedAt: time.Now(),
	}); err != nil {
		t.Fatal(err)
	}

	if d, ok := svc.SoundDuration("old"); !ok || d != 2612*time.Millisecond {
		t.Fatalf("SoundDuration = %v %v, want 2.612s", d, ok)
	}
	stored, err := repo.GetByID("old")
	if err != nil || stored.DurationMs == nil || *stored.DurationMs != 2612 {
		t.Fatalf("backfill not stored: %+v %v", stored, err)
	}
}
