package main

import (
	"context"
	"encoding/json"
	"os/exec"
	"path/filepath"
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
)

type quotaKey struct {
	ID      string
	Minutes int
}

var claudeLimits sync.Map

type quotaWindow struct {
	Used    float64 `json:"usedPercent"`
	Minutes int     `json:"windowDurationMins"`
	Reset   int64   `json:"resetsAt"`
}

func codexQuota(ctx context.Context) []quotaWindow {
	for _, dir := range filepath.SplitList(toolPath()) {
		path, err := exec.LookPath(filepath.Join(dir, "codex"))
		if err != nil || !filepath.IsAbs(path) {
			continue
		}
		cmd := exec.CommandContext(ctx, path, "app-server")
		in, _ := cmd.StdinPipe()
		out, _ := cmd.StdoutPipe()
		if cmd.Start() != nil {
			continue
		}
		defer func() { in.Close(); cmd.Process.Kill(); cmd.Wait() }()
		dec := json.NewDecoder(out)
		for i, method := range []string{"initialize", "account/rateLimits/read"} {
			params := fiber.Map{}
			if i == 0 {
				params["clientInfo"] = fiber.Map{"name": "reelforge", "version": "1"}
			}
			if json.NewEncoder(in).Encode(fiber.Map{"id": i, "method": method, "params": params}) != nil {
				return nil
			}
			for {
				var msg struct {
					ID     *int
					Result struct {
						RateLimits struct{ Primary, Secondary quotaWindow }
					}
				}
				if dec.Decode(&msg) != nil {
					return nil
				}
				if msg.ID == nil || *msg.ID != i {
					continue
				}
				if i == 1 {
					r := msg.Result.RateLimits
					return []quotaWindow{r.Primary, r.Secondary}
				}
				break
			}
		}
	}
	return nil
}
func (a *App) studioPlan(c *fiber.Ctx) error {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	cn, err := a.loadConn(ctx, uid(c), c.Query("id"))
	if err != nil {
		return err
	}
	var owner bool
	a.db.QueryRow(ctx, "SELECT is_owner FROM users WHERE id=$1", uid(c)).Scan(&owner)
	var windows []quotaWindow
	if owner && cn.Provider == "claude_cli" {
		for _, m := range []int{300, 10080} {
			if val, ok := claudeLimits.Load(quotaKey{cn.ID, m}); ok {
				windows = append(windows, val.(quotaWindow))
			}
		}
	}
	if owner && cn.Provider == "codex_cli" {
		windows = codexQuota(ctx)
	}
	return c.JSON(fiber.Map{"provider": brainProviders[cn.Provider], "model": cn.Model, "windows": windows})
}
