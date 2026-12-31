package main

import (
	"archive/zip"
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"time"

	"github.com/gofiber/fiber/v2"
)

// Set by the installer build only. Source builds keep their normal layout.
var desktopVersion string
var installingWriter atomic.Bool

func desktopStorage() (string, error) {
	if root := os.Getenv("REELFORGE_STORAGE"); root != "" {
		return filepath.Abs(root)
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	if runtime.GOOS == "windows" {
		dir = env("LOCALAPPDATA", dir)
	}
	return filepath.Join(dir, "ReelForge"), nil
}

func deployPayload(file, root string) error {
	z, err := zip.OpenReader(file)
	if err != nil {
		return err
	}
	defer z.Close()
	for _, entry := range z.File {
		if !filepath.IsLocal(entry.Name) || !entry.Mode().IsRegular() {
			return fmt.Errorf("unexpected payload entry %q", entry.Name)
		}
		dst := filepath.Join(root, entry.Name)
		if err := os.MkdirAll(filepath.Dir(dst), 0700); err != nil {
			return err
		}
		src, err := entry.Open()
		if err != nil {
			return err
		}
		f, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0600)
		if err != nil {
			src.Close()
			return err
		}
		_, err = io.Copy(f, src)
		src.Close()
		if e := f.Close(); err == nil {
			err = e
		}
		if err != nil {
			return err
		}
	}
	return nil
}

func prepareDesktop(root string, repair bool) error {
	work := filepath.Join(root, "runtime-"+desktopVersion+"-"+runtime.GOARCH)
	if err := os.MkdirAll(work, 0700); err != nil {
		return err
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	tools := filepath.Join(filepath.Dir(exe), "tools")
	uv, py, suffix := "uv", "bin/python", ""
	if runtime.GOOS == "darwin" {
		tools = filepath.Join(filepath.Dir(exe), "../Resources/tools")
	}
	if runtime.GOOS == "windows" {
		uv, py, suffix = "uv.exe", "Scripts/python.exe", ".exe"
	}
	python := filepath.Join(work, ".venv", py)
	for k, v := range map[string]string{
		"REELFORGE_HOME": work, "REELFORGE_PYTHON": python, "REELFORGE_CACHE": filepath.Join(root, "cache"),
		"PLAYWRIGHT_BROWSERS_PATH": filepath.Join(root, "browsers"),
		"PATH":                     filepath.Join(work, "bin") + string(os.PathListSeparator) + toolPath(),
		"UV_CACHE_DIR":             filepath.Join(root, "downloads"), "UV_PYTHON_INSTALL_DIR": filepath.Join(root, "python"),
		"PYTHONUTF8": "1",
	} {
		if err := os.Setenv(k, v); err != nil {
			return err
		}
	}
	ready := filepath.Join(work, "ready")
	if !repair {
		ok := true
		for _, file := range []string{ready, python, filepath.Join(work, "worker/worker.py"), filepath.Join(work, "vendor/claude-animation-skills/kit/models/kokoro-v1.0.onnx"), filepath.Join(work, "vendor/claude-animation-skills/kit/models/voices-v1.0.bin"), filepath.Join(root, "browsers"), filepath.Join(work, "bin", "node"+suffix), filepath.Join(work, "bin", "ffmpeg"+suffix), filepath.Join(work, "bin", "ffprobe"+suffix)} {
			if _, err := os.Stat(file); err != nil {
				ok = false
				break
			}
		}
		if ok {
			return nil
		}
	}
	status := func(s string) {
		fmt.Println(s)
		_ = os.WriteFile(filepath.Join(root, "setup-status.txt"), []byte(s), 0600)
	}
	status("Unpacking ReelForge")
	if err := deployPayload(filepath.Join(tools, "runtime.zip"), work); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Minute)
	defer cancel()
	run := func(name string, args ...string) error {
		c := exec.CommandContext(ctx, name, args...)
		c.Dir = work
		c.Stderr = os.Stderr
		p, err := c.StdoutPipe()
		if err != nil {
			return err
		}
		if err = c.Start(); err != nil {
			return err
		}
		lines := bufio.NewScanner(p)
		for lines.Scan() {
			s := lines.Text()
			if strings.HasPrefix(s, "Downloading ") || s == "Installing the animation browser" || s == "Preparing local narration" {
				if !strings.Contains(s, "https://") {
					status(s)
				}
			}
		}
		return c.Wait()
	}
	manager := filepath.Join(tools, uv)
	status("Installing Python")
	if _, err := os.Stat(python); err != nil {
		if err := run(manager, "venv", "--no-config", "--managed-python", "--python", "3.12.16", ".venv"); err != nil {
			return fmt.Errorf("Python setup: %w", err)
		}
	}
	lock := "installer/requirements.lock"
	if runtime.GOOS == "darwin" && runtime.GOARCH == "amd64" {
		lock = "installer/requirements-intel.lock"
	}
	status("Installing voice and image tools")
	if err := run(manager, "pip", "install", "--no-config", "--python", python, "--require-hashes", "--only-binary", ":all:", "-r", lock); err != nil {
		return fmt.Errorf("voice dependencies: %w", err)
	}
	if err := run(python, "-I", "-u", "installer/bootstrap.py"); err != nil {
		return fmt.Errorf("renderer setup: %w", err)
	}
	status("ReelForge is ready")
	return os.WriteFile(ready, []byte(desktopVersion), 0600)
}

// A fresh desktop profile belongs to the current OS user. Only the launching
// process gets a one-use ticket. Existing password-based profiles stay intact.
func (a *App) desktopEntry(ticket string) (string, error) {
	if len(ticket) < 32 {
		return "", errors.New("missing desktop ticket")
	}
	ctx := context.Background()
	if _, err := a.db.Exec(ctx, `INSERT INTO users(email,name,password_hash,is_owner) SELECT 'desktop@reelforge.local','Creator','desktop-only',1 WHERE NOT EXISTS(SELECT 1 FROM users)`); err != nil {
		return "", err
	}
	var id string
	if err := a.db.QueryRow(ctx, `SELECT id FROM users WHERE password_hash='desktop-only' AND is_owner=1`).Scan(&id); err != nil {
		if noRows(err) {
			return "/", nil
		}
		return "", err
	}
	var used atomic.Bool
	expires := time.Now().Add(time.Minute)
	// The launch URL is consumed by the route installed before the static UI.
	a.entry = func(c *fiber.Ctx) error {
		if !net.ParseIP(c.IP()).IsLoopback() || time.Now().After(expires) || c.Query("ticket") != ticket || !used.CompareAndSwap(false, true) {
			return fiber.ErrNotFound
		}
		if err := a.issue(c, id); err != nil {
			return err
		}
		c.Set("Referrer-Policy", "no-referrer")
		c.Set("Cache-Control", "no-store")
		var connected int
		a.db.QueryRow(ctx, `SELECT count(*) FROM connections WHERE user_id=$1 AND kind='brain' AND status='ok'`, id).Scan(&connected)
		if connected == 0 {
			return c.Redirect("/welcome")
		}
		return c.Redirect("/create")
	}
	return "/api/desktop/open?ticket=" + ticket, nil
}

// The browser can request one of two predefined login commands. No credential
// is supplied to ReelForge, and remote relay sessions cannot access this route.
func (a *App) signInWriter(c *fiber.Ctx) error {
	var owner bool
	if desktopVersion == "" || !net.ParseIP(c.IP()).IsLoopback() || a.db.QueryRow(c.Context(), `SELECT is_owner FROM users WHERE id=$1`, uid(c)).Scan(&owner) != nil || !owner {
		return fiber.ErrForbidden
	}
	var name string
	var args []string
	switch c.Params("provider") {
	case "codex_cli":
		name, args = "codex", []string{"login"}
	case "claude_cli":
		name, args = "claude", []string{"auth", "login", "--claudeai"}
	default:
		return fiber.ErrBadRequest
	}
	if !installingWriter.CompareAndSwap(false, true) {
		return fiber.NewError(409, "A sign-in is already running. Finish it in your browser.")
	}
	return slowly(c, func(ctx context.Context) (any, error) {
		defer installingWriter.Store(false)
		ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
		defer cancel()
		path, err := exec.LookPath(name)
		if err != nil || !filepath.IsAbs(path) || strings.HasSuffix(strings.ToLower(path), ".cmd") {
			setup := exec.CommandContext(ctx, pythonPath(), "-I", filepath.Join(home(), "installer/bootstrap.py"), name)
			setup.Dir = home()
			if setup.Run() != nil {
				return nil, fiber.NewError(502, "Could not install the AI tool. Check your connection and try again.")
			}
			path, err = exec.LookPath(name)
			if err != nil {
				return nil, fiber.NewError(502, "The AI tool could not be found.")
			}
		}
		cmd := exec.CommandContext(ctx, path, args...)
		cmd.Dir = home()
		if cmd.Run() != nil {
			return nil, fiber.NewError(502, "Sign-in did not finish. Retry in your browser or test an existing sign-in.")
		}
		return fiber.Map{"ok": true}, nil
	})
}
