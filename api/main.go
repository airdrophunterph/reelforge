// Reelforge: one program with the interface, the API, the database (SQLite) and the render queue.
//
//	reelforge                       run the app on this computer; it renders here
//	REELFORGE_MODE=hosted reelforge the web version: keeps accounts, passes everything else to each person's computer
//	reelforge connect <link>        show this computer's videos in the web version (opened by the Connect button)
//	reelforge import <file>         bring in projects from the older PostgreSQL version
package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/compress"
	"github.com/gofiber/fiber/v2/middleware/limiter"
	recovermw "github.com/gofiber/fiber/v2/middleware/recover"
)

type App struct {
	entry     fiber.Handler
	db        *DB
	hub       *hub
	secret    []byte
	internal  string // the built-in worker's token, new on every start
	dataDir   string
	skillsDir string
	ollama    string
	publicURL string
	hosted    bool // the web version: accounts only; see relay.go
	tunnels   tunnels
	linked    atomic.Value // on a computer: the web version it is connected to, or ""
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func atoi(s string) int { n, _ := strconv.Atoi(s); return n }

func noRows(err error) bool { return errors.Is(err, sql.ErrNoRows) }

func main() {
	cmd := ""
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	switch cmd {
	case "connect":
		if len(os.Args) < 3 {
			log.Fatal("reelforge connect needs the link from the Connect button")
		}
		if err := connectTo(os.Args[2]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	data := filepath.Join(home(), "data")
	if desktopVersion != "" {
		root, err := desktopStorage()
		if err != nil {
			log.Fatal(err)
		}
		if err := prepareDesktop(root, cmd == "--repair"); err != nil {
			log.Printf("Setup failed (%v). Check your internet connection and free space, then reopen ReelForge to retry.", err)
			if runtime.GOOS == "windows" && cmd == "" {
				fmt.Println("Press Enter to close.")
				fmt.Scanln()
			}
			os.Exit(78)
		}
		if cmd == "--prepare" || cmd == "--repair" {
			return
		}
		data = filepath.Join(root, "data")
	}
	a := newApp(env("DATA_DIR", data))
	defer a.db.Close()
	if cmd == "import" {
		if len(os.Args) < 3 {
			log.Fatal("reelforge import needs a file")
		}
		n, err := a.importOld(os.Args[2])
		if err != nil {
			log.Fatal(err)
		}
		fmt.Println(n)
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	port := env("PORT", "3100")
	addr := env("LISTEN", "127.0.0.1:"+port)
	entry := "/"
	if desktopVersion != "" && !a.hosted && cmd == "" && os.Getenv("REELFORGE_NO_BROWSER") == "" {
		ticket := env("REELFORGE_TICKET", randToken())
		os.Unsetenv("REELFORGE_TICKET")
		var err error
		entry, err = a.desktopEntry(ticket)
		if err != nil {
			log.Fatal(err)
		}
	}
	app := a.server("")
	if !a.hosted && cmd == "" {
		app.Hooks().OnListen(func(fiber.ListenData) error { launchDesktop(port, entry); return nil })
	}
	workerDone := make(chan struct{})
	if a.hosted {
		close(workerDone)
	} else {
		a.recoverMakes(ctx)
		a.recoverSeries(ctx)
		go a.sweep(ctx)
		go a.keepLinked(ctx)
		go func() {
			defer close(workerDone)
			superviseWorker(ctx, "http://127.0.0.1:"+port, a.internal)
		}()
	}
	go func() {
		<-ctx.Done()
		<-workerDone
		app.ShutdownWithTimeout(3 * time.Second)
	}()
	log.Printf("Reelforge is at http://%s (web version: %v)", addr, a.hosted)
	if err := app.Listen(addr); err != nil {
		stop()
		<-workerDone
		log.Fatal(err)
	}
}

// home is the folder with the worker, the kit and the data: where the program was built, unless REELFORGE_HOME says otherwise.
func home() string {
	if v := os.Getenv("REELFORGE_HOME"); v != "" {
		return v
	}
	if exe, err := os.Executable(); err == nil {
		if exe, err = filepath.EvalSymlinks(exe); err == nil {
			for d := filepath.Dir(exe); d != filepath.Dir(d); d = filepath.Dir(d) {
				if _, e := os.Stat(filepath.Join(d, "worker", "worker.py")); e == nil {
					return d
				}
			}
		}
	}
	wd, _ := os.Getwd()
	return wd
}

func newApp(dir string) *App {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		log.Fatal(err)
	}
	a := &App{hub: newHub(), tunnels: tunnels{m: map[string][]*tunnel{}}, internal: randToken(), dataDir: dir, skillsDir: env("SKILLS_DIR", filepath.Join(home(), "vendor/claude-animation-skills/skills")),
		ollama: env("OLLAMA_URL", "http://127.0.0.1:11434"), publicURL: strings.TrimRight(env("PUBLIC_URL", "http://127.0.0.1:"+env("PORT", "3100")), "/"), hosted: env("REELFORGE_MODE", "local") == "hosted"}
	a.linked.Store("")
	a.secret = secretKey(filepath.Join(dir, "app.key"))
	var err error
	if a.db, err = openDB(filepath.Join(dir, "reelforge.db")); err != nil {
		log.Fatal(err)
	}
	os.Chmod(filepath.Join(dir, "reelforge.db"), 0o600)
	return a
}

// secretKey signs sessions and encrypts saved keys. It is made on first run and kept next to the database.
func secretKey(file string) []byte {
	if v := os.Getenv("SECRET_KEY"); v != "" {
		if len(v) < 16 {
			log.Fatal("SECRET_KEY needs 16 characters or more")
		}
		return []byte(v)
	}
	if b, err := os.ReadFile(file); err == nil && len(strings.TrimSpace(string(b))) >= 16 {
		return []byte(strings.TrimSpace(string(b)))
	}
	k := randToken()
	if err := os.WriteFile(file, []byte(k+"\n"), 0o600); err != nil {
		log.Fatal(err)
	}
	return []byte(k)
}

const maxBody = 20 << 20

// server builds the routes. With `far` set it answers requests that came through the web version, as that account: no
// sign-in pages, no worker routes, nothing about passwords.
func (a *App) server(far string) *fiber.App {
	app := fiber.New(fiber.Config{Immutable: true, BodyLimit: maxBody, StreamRequestBody: true, DisableStartupMessage: true, ErrorHandler: func(c *fiber.Ctx, e error) error {
		var fe *fiber.Error
		if errors.As(e, &fe) {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		log.Printf("%s %s: %v", c.Method(), c.Path(), e) // details stay in the log
		return c.Status(500).JSON(fiber.Map{"error": "Something went wrong in Reelforge. Try again."})
	}})
	app.Use(recovermw.New())
	app.Use(guard(!a.hosted && far == ""))
	api := app.Group("/api")
	api.Get("/health", a.health)
	if far == "" && !a.hosted && a.entry != nil {
		api.Get("/desktop/open", a.entry)
	}
	limit := limiter.New(limiter.Config{Max: atoi(env("AUTH_RATE_MAX", "20")), Expiration: time.Minute, LimitReached: func(c *fiber.Ctx) error {
		return fiber.NewError(429, "Too many tries. Wait a minute, then try again.")
	}})
	if far == "" {
		api.Post("/auth/register", limit, a.register)
		api.Post("/auth/login", limit, a.login)
		api.Post("/auth/forgot", limit, a.forgot)
		api.Post("/auth/reset", limit, a.reset)
		api.Post("/auth/logout", a.logout)
	}
	api.Get("/skill-previews/:id", a.serveSkillPreview)
	who := a.requireAuth
	if far != "" {
		who = func(c *fiber.Ctx) error { c.Locals("uid", far); return c.Next() }
	}
	if a.hosted {
		api.Post("/pair", limit, a.pairFinish)
		api.Get("/tunnel", a.tunnelIn)
		h := api.Group("", who)
		h.Get("/me", a.hostedMe)
		h.Patch("/me", a.updateMe)
		h.Post("/me/password", a.changePassword)
		h.Get("/computer", a.hostedComputer)
		h.Post("/devices/pair", a.pairStart)
		h.Delete("/devices/:id", a.removeDevice)
		h.Use(a.relay)
		ui(app)
		return app
	}
	if far == "" {
		w := api.Group("/worker", a.requireWorker)
		w.Post("/hello", a.workerHello)
		w.Get("/jobs/:id/studio/:name", a.studioAsset)
		w.Get("/jobs/:id/voice/:name", a.workerVoice)
		w.Post("/jobs/:id/line", a.workerLine)
		w.Post("/beat", a.workerBeat)
		w.Post("/claim", a.workerClaim)
		w.Patch("/jobs/:id", a.workerPatch)
		w.Put("/jobs/:id/files/:name", a.workerUpload)
		w.Post("/jobs/:id/steps", a.workerStep)
		w.Post("/jobs/:id/scene", a.workerScene)
		w.Put("/jobs/:id/scene", a.workerSceneSave)
	}

	p := api.Group("", who)
	p.Get("/system/stats", a.systemStats)
	p.Get("/computer", a.computerStatus)
	if far == "" && desktopVersion != "" {
		p.Post("/computer/signin/:provider", a.signInWriter)
	}
	p.Get("/me", a.me)
	p.Patch("/me", a.updateMe)
	if far == "" {
		p.Post("/me/password", a.changePassword)
		p.Delete("/link", a.unlink)
	}
	p.Get("/skills", a.listSkills)
	p.Get("/skills/:id", a.getSkill)
	p.Get("/connections", a.listConnections)
	p.Post("/connections", a.saveConnection)
	p.Delete("/connections/:id", a.deleteConnection)
	p.Post("/connections/:id/test", a.testConnection)
	p.Get("/connections/:id/models", a.connectionModels)
	p.Post("/connections/:id/default", a.setDefaultConnection)
	p.Get("/projects", a.listProjects)
	p.Post("/projects", a.createProject)
	p.Post("/projects/bulk", a.bulkProjects)
	p.Get("/projects/:id", a.getProject)
	p.Patch("/projects/:id", a.patchProject)
	p.Delete("/projects/:id", a.deleteProject)
	p.Post("/projects/:id/duplicate", a.duplicateProject)
	p.Get("/projects/:id/versions", a.listVersions)
	p.Post("/projects/:id/versions/:rev/restore", a.restoreVersion)
	p.Get("/series", a.listSeries)
	p.Post("/series", a.createSeries)
	p.Get("/series/:id", a.getSeries)
	p.Patch("/series/:id", a.patchSeries)
	p.Delete("/series/:id", a.deleteSeries)
	p.Post("/series/:id/plan", a.replanSeries)
	p.Post("/series/:id/episode", a.startEpisode)
	p.Post("/series/:id/auto", a.autoSeries)
	p.Post("/ai/script", a.aiScript)
	p.Post("/ai/storyboard", a.aiStoryboard)
	p.Post("/ai/scene", a.aiScene)
	p.Post("/ai/studio", a.studioEdit)
	p.Post("/ai/studio/:ask/cancel", a.studioStop)
	p.Put("/studio/media", a.studioUpload)
	p.Get("/projects/:id/studio", a.studioOpen)
	p.Post("/projects/:id/studio", a.studioPrepare)
	p.Post("/projects/:id/studio/finished", a.studioFinished)
	p.Get("/ai/plan", a.studioPlan)
	p.Get("/voices", a.listVoices)
	p.Post("/voice/preview", a.voicePreview)
	p.Put("/voice/recording", a.voiceUpload)
	p.Post("/voice/design", a.voiceDesign)
	p.Post("/voice/own", a.saveVoice)
	p.Get("/voice/own/:id", a.getVoice)
	p.Put("/voice/own/:id", a.saveVoice)
	p.Delete("/voice/own/:id", a.deleteVoice)
	p.Get("/projects/:id/voice", a.openVoice)
	p.Post("/projects/:id/voice", a.recordVoice)
	p.Post("/projects/:id/direct", a.directProject)
	p.Post("/projects/:id/render", a.startRender)
	p.Post("/projects/:id/make", a.makeVideo)
	p.Get("/projects/:id/jobs", a.projectJobs)
	p.Get("/jobs/:id", a.getJob)
	p.Get("/jobs/:id/timing", a.jobTiming)
	p.Get("/analytics", a.analytics)
	p.Get("/pace", a.getPace)
	p.Get("/jobs/:id/events", a.jobEvents)
	p.Post("/jobs/:id/cancel", a.cancelJob)
	p.Post("/jobs/:id/retry", a.retryJob)
	for path, table := range map[string]string{"/brand-kits": "brand_kits", "/presets": "presets", "/lexicon": "lexicon", "/voice-presets": "voice_presets"} {
		p.Get(path, a.listKV(table))
		p.Post(path, a.createKV(table))
		p.Patch(path+"/:id", a.updateKV(table))
		p.Delete(path+"/:id", a.deleteKV(table))
	}
	p.Get("/files/*", a.serveFile)
	api.Use(func(c *fiber.Ctx) error { return fiber.NewError(404, "That does not exist.") })
	if far == "" {
		ui(app)
	}
	return app
}

func ui(app *fiber.App) {
	app.Use(compress.New(compress.Config{Next: func(c *fiber.Ctx) bool { return c.Get("Range") != "" || strings.HasSuffix(c.Path(), ".mp4") }}), serveUI())
}

func (a *App) health(c *fiber.Ctx) error {
	if err := a.db.PingContext(c.Context()); err != nil {
		return c.Status(http.StatusServiceUnavailable).JSON(fiber.Map{"ok": false})
	}
	return c.JSON(fiber.Map{"ok": true})
}

// guard refuses changes started by another site (SameSite cookies do not cover other ports on localhost, so the
// browser's own Sec-Fetch-Site header is checked), and keeps large bodies to the one route that needs them.
func guard(large bool) fiber.Handler {
	return func(c *fiber.Ctx) error { return guarded(c, large) }
}

func guarded(c *fiber.Ctx, large bool) error {
	c.Set("X-Content-Type-Options", "nosniff")
	if m := c.Method(); m != "GET" && m != "HEAD" {
		if s := c.Get("Sec-Fetch-Site"); s != "" && s != "same-origin" && s != "none" {
			return fiber.NewError(403, "That request came from another site.")
		}
		upload := m == "PUT" && (strings.HasPrefix(c.Path(), "/api/worker/jobs/") || large && (c.Path() == "/api/studio/media" || c.Path() == "/api/voice/recording"))
		n := c.Request().Header.ContentLength()
		if !upload && (n > maxBody || n == -1) {
			return fiber.NewError(413, "That is too large to save.")
		}
	}
	return c.Next()
}
