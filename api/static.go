package main

import (
	"bytes"
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/adaptor"
)

// The whole interface is built to plain files and packed into the program, so nothing else has to run.
//
//go:embed all:ui
var uiFS embed.FS

var bootTime = time.Now()

func serveUI() fiber.Handler {
	ui, _ := fs.Sub(uiFS, "ui")
	read := func(p string) ([]byte, string) {
		for _, n := range []string{p, p + ".html"} {
			if b, err := fs.ReadFile(ui, strings.TrimPrefix(n, "/")); err == nil {
				return b, n
			}
		}
		return nil, ""
	}
	return adaptor.HTTPHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := path.Clean("/" + r.URL.Path)
		signedIn := false
		if k, err := r.Cookie("rf_session"); err == nil && k.Value != "" {
			signedIn = true
		}
		go_ := func(to string) { http.Redirect(w, r, to, http.StatusTemporaryRedirect) }
		switch { // addresses from before the redesign keep working
		case p == "/" && signedIn && r.URL.Query().Get("about") == "":
			go_("/create")
			return
		case p == "/":
			p = "/index"
		case p == "/projects":
			go_("/videos")
			return
		case strings.HasPrefix(p, "/projects/"):
			go_("/edit?id=" + path.Base(p))
			return
		}
		b, name := read(p)
		if b == nil {
			b, _ = read("/404")
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(404)
			w.Write(b)
			return
		}
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'")
		switch {
		case strings.HasPrefix(name, "/_next/static/"):
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		case strings.HasSuffix(name, ".html") || strings.HasSuffix(name, ".txt"):
			h.Set("Cache-Control", "no-cache")
		default:
			h.Set("Cache-Control", "public, max-age=86400")
		}
		http.ServeContent(w, r, name, bootTime, bytes.NewReader(b))
	}))
}
