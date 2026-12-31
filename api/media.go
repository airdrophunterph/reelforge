package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/gofiber/fiber/v2"
	"github.com/valyala/fasthttp"
)

// Keep drive letters out of request URLs. The caller authorizes the path before
// we open it under the data root. Fiber closes the stream after the response.
func (a *App) sendMedia(c *fiber.Ctx, file string) error {
	rel, err := filepath.Rel(a.dataDir, file)
	if err != nil || !filepath.IsLocal(rel) {
		return fiber.ErrNotFound
	}
	f, err := os.OpenInRoot(a.dataDir, rel)
	if err != nil {
		return fiber.ErrNotFound
	}
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		f.Close()
		return fiber.ErrNotFound
	}
	size := int(info.Size())
	c.Type(filepath.Ext(file))
	c.Set("Accept-Ranges", "bytes")
	c.Set("X-Content-Type-Options", "nosniff")
	if h := c.Get("Range"); h != "" {
		start, end, err := fasthttp.ParseByteRange([]byte(h), size)
		if err != nil {
			f.Close()
			c.Set("Content-Range", fmt.Sprintf("bytes */%d", size))
			return c.SendStatus(416)
		}
		c.Status(206)
		c.Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, size))
		return c.SendStream(struct {
			io.Reader
			io.Closer
		}{io.NewSectionReader(f, int64(start), int64(end-start+1)), f}, end-start+1)
	}
	return c.SendStream(f, size)
}
