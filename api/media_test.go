package main

import (
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/gofiber/fiber/v2"
)

func TestMediaResponse(t *testing.T) {
	a := testApp(t)
	file := filepath.Join(a.dataDir, "test clip.mp4")
	if err := os.WriteFile(file, []byte("0123456789"), 0600); err != nil {
		t.Fatal(err)
	}
	app := fiber.New()
	app.Get("/movie", func(c *fiber.Ctx) error { return a.sendMedia(c, file) })
	for _, tc := range []struct {
		r      string
		status int
		data   string
	}{
		{"", 200, "0123456789"}, {"bytes=1-3", 206, "123"}, {"bytes=-2", 206, "89"}, {"bytes=30-", 416, ""},
	} {
		req := httptest.NewRequest("GET", "/movie", nil)
		req.Header.Set("Range", tc.r)
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil || res.StatusCode != tc.status || tc.status != 416 && (string(b) != tc.data || res.Header.Get("Content-Type") != "video/mp4") {
			t.Errorf("%s: %d %q %s %v", tc.r, res.StatusCode, b, res.Header, err)
		}
	}
}
