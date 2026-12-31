package main

import (
	"context"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// toolPath adds the usual install folders, because an app opened from Finder starts with an almost empty PATH.
func toolPath() string {
	h, _ := os.UserHomeDir()
	if runtime.GOOS == "windows" {
		return strings.Join([]string{os.Getenv("PATH"), filepath.Join(h, ".local", "bin"), filepath.Join(os.Getenv("APPDATA"), "npm")}, string(os.PathListSeparator))
	}
	return strings.Join([]string{os.Getenv("PATH"), h + "/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", h + "/.npm-global/bin", h + "/.bun/bin", "/usr/bin", "/bin", "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS"}, ":")
}

func pythonPath() string {
	exe := "bin/python"
	if runtime.GOOS == "windows" {
		exe = "Scripts/python.exe"
	}
	return env("REELFORGE_PYTHON", filepath.Join(home(), "vendor/claude-animation-skills/kit/.venv", exe))
}

// superviseWorker keeps the worker running and restarts it if it stops. It returns once the worker is down.
func superviseWorker(ctx context.Context, server, token string) {
	wait := time.Second
	for ctx.Err() == nil {
		start := time.Now()
		cmd := exec.CommandContext(ctx, pythonPath(), "-u", filepath.Join(home(), "worker", "worker.py"))
		cmd.Cancel = func() error {
			if runtime.GOOS == "windows" {
				return exec.Command("taskkill.exe", "/T", "/F", "/PID", strconv.Itoa(cmd.Process.Pid)).Run()
			}
			return cmd.Process.Signal(syscall.SIGTERM)
		} // lets it take its renders down too
		cmd.WaitDelay = 8 * time.Second
		cmd.Env = append(os.Environ(), "PATH="+toolPath(), "PYTHONUTF8=1", "REELFORGE_SERVER="+server, "REELFORGE_TOKEN="+token)
		cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
		// the worker never needs the key that opens saved secrets
		for i := 0; i < len(cmd.Env); i++ {
			if strings.HasPrefix(cmd.Env[i], "SECRET_KEY=") {
				cmd.Env = append(cmd.Env[:i], cmd.Env[i+1:]...)
				i--
			}
		}
		err := cmd.Run()
		if ctx.Err() != nil {
			return
		}
		log.Printf("the worker stopped (%v); starting it again", err)
		if time.Since(start) > time.Minute {
			wait = time.Second
		}
		select {
		case <-time.After(wait):
		case <-ctx.Done():
		}
		wait = min(wait*2, 30*time.Second)
	}
}
