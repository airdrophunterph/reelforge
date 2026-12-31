package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/valyala/fasthttp"
)

func (a *App) enqueue(ctx context.Context, user, typ string, project *string, payload any) (string, error) {
	b, _ := json.Marshal(payload)
	var id string
	if err := a.db.QueryRow(ctx, `INSERT INTO jobs(user_id,project_id,type,payload) VALUES($1,$2,$3,$4) RETURNING id`, user, project, typ, b).Scan(&id); err != nil {
		return "", err
	}
	if typ == "render_video" {
		a.stepStart(id, "queue", nil, 1, "")
	}
	a.hub.pub("work")
	return id, nil
}

// cancelActive stops whatever is running for these projects.
func (a *App) cancelActive(ctx context.Context, user string, projects []string) {
	ids, _ := a.db.ids(ctx, `UPDATE jobs SET status='canceled', stage='', updated_at=now() WHERE user_id=$1 AND project_id IN (SELECT value FROM json_each($2)) AND status IN ('queued','running') RETURNING id`, user, projects)
	for _, id := range ids {
		a.closeSteps(id)
		a.hub.pub("job:" + id)
	}
}

func (a *App) jobRow(ctx context.Context, user, id string) (fiber.Map, error) {
	var typ, status, stage, errs string
	var prog float32
	var res, pay json.RawMessage
	var att int
	var pid *string
	var up string
	var rev *int
	q := `SELECT type,status,progress,stage,error,result,payload,attempts,project_id,updated_at,payload->>'$.rev' FROM jobs WHERE id=$1`
	args := []any{id}
	if user != "" {
		q += ` AND user_id=$2`
		args = append(args, user)
	}
	if err := a.db.QueryRow(ctx, q, args...).Scan(&typ, &status, &prog, &stage, &errs, &res, &pay, &att, &pid, &up, &rev); err != nil {
		return nil, fiber.NewError(404, "Render not found.")
	}
	return fiber.Map{"id": id, "type": typ, "status": status, "progress": prog, "stage": stage, "error": errs, "result": res, "attempts": att, "projectId": pid, "updatedAt": up, "rev": rev}, nil
}

func (a *App) getJob(c *fiber.Ctx) error {
	j, err := a.jobRow(c.Context(), uid(c), c.Params("id"))
	if err != nil {
		return err
	}
	return c.JSON(j)
}

func (a *App) projectJobs(c *fiber.Ctx) error {
	ids, err := a.db.ids(c.Context(), `SELECT id FROM jobs WHERE project_id=$1 AND user_id=$2 AND type IN ('render_video','make') ORDER BY created_at DESC LIMIT 20`, c.Params("id"), uid(c))
	if err != nil {
		return err
	}
	out := []fiber.Map{}
	for _, id := range ids {
		if j, err := a.jobRow(c.Context(), uid(c), id); err == nil {
			out = append(out, j)
		}
	}
	return c.JSON(out)
}

// jobEvents streams job state over server-sent events: one snapshot, then every update the worker publishes.
func (a *App) jobEvents(c *fiber.Ctx) error {
	id, user := c.Params("id"), uid(c)
	if _, err := a.jobRow(c.Context(), user, id); err != nil {
		return err
	}
	c.Set("Content-Type", "text/event-stream")
	c.Set("Cache-Control", "no-cache")
	c.Set("X-Accel-Buffering", "no")
	c.Context().SetBodyStreamWriter(fasthttp.StreamWriter(func(w *bufio.Writer) {
		send := func(m fiber.Map) bool {
			b, _ := json.Marshal(m)
			if _, err := fmt.Fprintf(w, "data: %s\n\n", b); err != nil || w.Flush() != nil {
				return false
			}
			s := fmt.Sprint(m["status"])
			return !(s == "done" || s == "failed" || s == "canceled")
		}
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Hour)
		defer cancel()
		// subscribe before the snapshot, or an update between the two would be lost
		ch, off := a.hub.sub("job:" + id)
		defer off()
		first, err := a.jobRow(ctx, user, id)
		if err != nil || !send(first) {
			return
		}
		tick := time.NewTicker(15 * time.Second)
		defer tick.Stop()
		for {
			select {
			case <-ch:
				j, err := a.jobRow(ctx, user, id)
				if err != nil || !send(j) {
					return
				}
			case <-tick.C:
				if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil || w.Flush() != nil {
					return
				}
			}
		}
	}))
	return nil
}

func (a *App) cancelJob(c *fiber.Ctx) error {
	id := c.Params("id")
	tag, err := a.db.Exec(c.Context(), `UPDATE jobs SET status='canceled', stage='', updated_at=now() WHERE id=$1 AND user_id=$2 AND status IN ('queued','running')`, id, uid(c))
	if err != nil || tag.RowsAffected() == 0 {
		return fiber.NewError(409, "That render already finished.")
	}
	a.closeSteps(id)
	// stopping an episode also stops the series that would go on after it
	a.db.Exec(c.Context(), `UPDATE series SET data=json_set(data,'$.auto',json('false')) WHERE id IN (SELECT e.series_id FROM episodes e JOIN jobs j ON j.project_id=e.project_id WHERE j.id=$1 AND j.type IN ('make','render_video'))`, id)
	a.hub.pub("job:" + id)
	return c.JSON(fiber.Map{"ok": true})
}

func (a *App) retryJob(c *fiber.Ctx) error {
	id := c.Params("id")
	var pid *string
	if a.db.QueryRow(c.Context(), `SELECT project_id FROM jobs WHERE id=$1 AND user_id=$2 AND type='make' AND status IN ('failed','canceled')`, id, uid(c)).Scan(&pid) == nil && pid != nil {
		tag, err := a.db.Exec(c.Context(), `UPDATE jobs SET status='running', progress=0, stage='Writing the script', error='', attempts=attempts+1, updated_at=now() WHERE id=$1 AND status IN ('failed','canceled')`, id)
		if err != nil || tag.RowsAffected() == 0 {
			return fiber.NewError(409, busyMsg)
		}
		go a.runMake(id, uid(c), *pid)
		return c.JSON(fiber.Map{"ok": true})
	}
	tag, err := a.db.Exec(c.Context(), `UPDATE jobs SET status='queued', worker='', progress=0, stage='', error='', attempts=attempts+1, updated_at=now() WHERE id=$1 AND user_id=$2 AND status IN ('failed','canceled')`, id, uid(c))
	if activeConflict(err) {
		return fiber.NewError(409, busyMsg)
	}
	if err != nil || tag.RowsAffected() == 0 {
		return fiber.NewError(409, "Only a failed or canceled render can be tried again.")
	}
	a.stepStart(id, "queue", nil, 1, "")
	a.hub.pub("work")
	a.hub.pub("job:" + id)
	return c.JSON(fiber.Map{"ok": true})
}

// serveFile only serves files under users/<own id>/ so one account can never read another's output.
func (a *App) serveFile(c *fiber.Ctx) error {
	rel := filepath.ToSlash(filepath.Clean(c.Params("*")))
	if strings.Contains(rel, "..") || !strings.HasPrefix(rel, "users/"+uid(c)+"/") || !filepath.IsLocal(rel) || strings.Contains(rel, ":") {
		return fiber.NewError(404, "That file does not exist.")
	}
	p := filepath.Join(a.dataDir, rel)
	if _, err := os.Stat(p); err != nil {
		return fiber.NewError(404, "That file does not exist.")
	}
	if c.Query("download") == "1" {
		c.Attachment(filepath.Base(p))
	}
	return a.sendMedia(c, p)
}
