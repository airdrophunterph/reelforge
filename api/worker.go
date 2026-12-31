package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
)

/*
The part that does the work is a separate process this program starts (see worker/worker.py). It asks for jobs over HTTP,
reports progress, and hands back the finished files, so a crash while rendering never takes the app down.
*/

type worker struct {
	Seen time.Time
	Caps caps
}

type caps struct {
	Claude bool `json:"claude"`
	Codex  bool `json:"codex"`
	Kokoro bool `json:"kokoro"`
	// the local Filipino voice, the original many-language one, and the part that checks what was said
	Filipino bool     `json:"filipino"`
	Omni     bool     `json:"omni"`
	Checker  bool     `json:"checker"`
	Ollama   []string `json:"ollama"`
}

// hub tells listeners that a job changed or that new work arrived, and remembers when the worker was last heard.
type hub struct {
	mu     sync.Mutex
	subs   map[string]map[chan struct{}]bool
	worker worker
}

func newHub() *hub {
	return &hub{subs: map[string]map[chan struct{}]bool{}}
}

func (h *hub) sub(key string) (chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.subs[key] == nil {
		h.subs[key] = map[chan struct{}]bool{}
	}
	h.subs[key][ch] = true
	return ch, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		delete(h.subs[key], ch)
		if len(h.subs[key]) == 0 {
			delete(h.subs, key)
		}
	}
}

func (h *hub) pub(key string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs[key] {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

// working returns what the worker can do, or nil while it is not running.
func (h *hub) working() *caps {
	h.mu.Lock()
	defer h.mu.Unlock()
	if time.Since(h.worker.Seen) > 25*time.Second {
		return nil
	}
	c := h.worker.Caps
	return &c
}

func hashToken(t string) string { s := sha256.Sum256([]byte(t)); return hex.EncodeToString(s[:]) }

func randToken() string {
	b := make([]byte, 24)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func (a *App) requireWorker(c *fiber.Ctx) error {
	if subtle.ConstantTimeCompare([]byte(strings.TrimPrefix(c.Get("Authorization"), "Bearer ")), []byte(a.internal)) != 1 {
		return fiber.NewError(403, "Only Reelforge's own worker may do that.")
	}
	return c.Next()
}

// myJob makes sure a late report never touches a job that was canceled.
const myJob = ` AND worker<>'' AND status='running'`

// workerHello runs when a worker starts: whatever it had claimed before goes back in line.
// A job that already took it down three times is failed instead of looping.
func (a *App) workerHello(c *fiber.Ctx) error {
	n, err := a.requeue(c.Context(), `worker=$1`, "local")
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"requeued": n})
}

func (a *App) requeue(ctx context.Context, where string, arg any) (int, error) {
	lost, _ := a.db.ids(ctx, `SELECT id FROM jobs WHERE type='render_video' AND status='running' AND `+where, arg)
	for _, id := range lost {
		a.closeLost(id)
	}
	gone, err := a.db.ids(ctx, `UPDATE jobs SET status='failed', stage='', error='It stopped three times. Try a simpler style.', updated_at=now() WHERE status='running' AND type<>'make' AND attempts>=3 AND `+where+` RETURNING id`, arg)
	if err != nil {
		return 0, err
	}
	back, err := a.db.ids(ctx, `UPDATE jobs SET status='queued', worker='', attempts=attempts+1, updated_at=now() WHERE status='running' AND type<>'make' AND `+where+` RETURNING id`, arg)
	for _, id := range back {
		if contains(lost, id) {
			a.stepStart(id, "queue", nil, 1, "")
		}
	}
	for _, id := range append(gone, back...) {
		a.hub.pub("job:" + id)
	}
	a.hub.pub("work")
	return len(back), err
}

// sweep puts back the work of computers that went to sleep or lost their connection.
func (a *App) sweep(ctx context.Context) {
	for range time.Tick(20 * time.Second) {
		a.requeue(ctx, `worker<>'' AND beat_at<strftime('%Y-%m-%dT%H:%M:%fZ','now',$1)`, "-90 seconds")
	}
}

func (a *App) workerBeat(c *fiber.Ctx) error {
	var in struct {
		Jobs []string `json:"jobs"`
		Caps *caps    `json:"caps"`
	}
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "bad request")
	}
	a.hub.mu.Lock()
	a.hub.worker.Seen = time.Now()
	if in.Caps != nil {
		a.hub.worker.Caps = *in.Caps
	}
	a.hub.mu.Unlock()
	stop := []string{}
	if len(in.Jobs) > 0 {
		a.db.Exec(c.Context(), `UPDATE jobs SET beat_at=now() WHERE worker<>'' AND status='running' AND id IN (SELECT value FROM json_each($1))`, in.Jobs)
		mine, err := a.db.ids(c.Context(), `SELECT id FROM jobs WHERE worker<>'' AND status='running' AND id IN (SELECT value FROM json_each($1))`, in.Jobs)
		if err != nil {
			return err
		}
		for _, j := range in.Jobs {
			if !contains(mine, j) {
				stop = append(stop, j)
			}
		}
	}
	return c.JSON(fiber.Map{"stop": stop})
}

var lanes = map[string]string{"heavy": `('render_video','studio','voice')`, "light": `('tts_sentence','import','voice_ref')`, "ai": `('ai')`}

// workerClaim waits up to 20 seconds for work, then answers with a job or nothing.
func (a *App) workerClaim(c *fiber.Ctx) error {
	types, ok := lanes[c.Query("lane")]
	if !ok {
		return fiber.NewError(400, "unknown lane")
	}
	ch, off := a.hub.sub("work")
	defer off()
	end := time.After(20 * time.Second)
	for {
		var jid, typ, owner string
		var pay json.RawMessage
		var pid *string
		err := a.db.QueryRow(c.Context(), `UPDATE jobs SET status='running', worker='local', beat_at=now(), updated_at=now() WHERE status='queued' AND id=(
		  SELECT id FROM jobs WHERE status='queued' AND type IN `+types+` ORDER BY created_at LIMIT 1) RETURNING id,type,payload,project_id,user_id`).Scan(&jid, &typ, &pay, &pid, &owner)
		if err == nil {
			if typ == "render_video" {
				a.db.Exec(c.Context(), `UPDATE steps SET t1=$2, ok=1 WHERE job_id=$1 AND kind='queue' AND t1 IS NULL`, jid, nowMs())
			}
			a.hub.pub("job:" + jid)
			secrets := fiber.Map{}
			if typ != "ai" {
				var enc []byte
				if a.db.QueryRow(c.Context(), `SELECT secret FROM connections WHERE user_id=$1 AND kind='voice' AND provider='elevenlabs' AND secret IS NOT NULL`, owner).Scan(&enc) == nil {
					if k, e := a.decrypt(enc); e == nil {
						secrets["elevenlabs"] = k
					}
				}
			}
			return c.JSON(fiber.Map{"job": fiber.Map{"id": jid, "type": typ, "payload": pay, "projectId": pid, "userId": owner, "secrets": secrets}})
		}
		if !noRows(err) {
			return err
		}
		select {
		case <-ch:
		case <-end:
			return c.JSON(fiber.Map{"job": nil})
		}
	}
}

func (a *App) workerPatch(c *fiber.Ctx) error {
	id := c.Params("id")
	var in struct {
		Status   *string         `json:"status"`
		Progress *float64        `json:"progress"`
		Stage    *string         `json:"stage"`
		Error    *string         `json:"error"`
		Result   json.RawMessage `json:"result"`
		Usage    struct {
			Chars    int64  `json:"chars"`
			Provider string `json:"provider"`
		} `json:"usage"`
	}
	if c.BodyParser(&in) != nil || (in.Status != nil && !contains([]string{"running", "done", "failed"}, *in.Status)) {
		return fiber.NewError(400, "bad request")
	}
	if in.Error != nil {
		e := clip(*in.Error, 2000)
		in.Error = &e
	}
	// a canceled job stays canceled even if the worker reports late
	var user string
	err := a.db.QueryRow(c.Context(), `UPDATE jobs SET status=COALESCE($2,status), progress=COALESCE($3,progress), stage=COALESCE($4,stage), error=COALESCE($5,error),
	  result=COALESCE($6,result), beat_at=now(), updated_at=now() WHERE id=$1`+myJob+` RETURNING user_id`, id, in.Status, in.Progress, in.Stage, in.Error, nullJSON(in.Result)).Scan(&user)
	if noRows(err) {
		return c.JSON(fiber.Map{"ok": false})
	}
	if err != nil {
		return err
	}
	if in.Status != nil && *in.Status != "running" {
		a.closeSteps(id)
	}
	if in.Status != nil && *in.Status == "done" {
		go a.afterVideo(id)
	}
	if in.Usage.Chars > 0 {
		a.db.Exec(c.Context(), `UPDATE connections SET chars_spoken=chars_spoken+$3 WHERE user_id=$1 AND kind='voice' AND provider=$2`, user, in.Usage.Provider, in.Usage.Chars)
	}
	a.hub.pub("job:" + id)
	return c.JSON(fiber.Map{"ok": true})
}

var reUpload = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,90}(\.project)?\.(mp4|m4a|jpg|png|wav|srt|vtt|json)$`)

var reLine = regexp.MustCompile(`^l[0-9a-f]{20}\.wav$`)

const maxUpload = 4 << 30 // ten minutes at 1080p is well under this

// workerUpload stores one finished file. Its place is decided here, from the job, never by the worker.
func (a *App) workerUpload(c *fiber.Ctx) error {
	name := c.Params("name")
	if !reUpload.MatchString(name) {
		return fiber.NewError(400, "bad file name")
	}
	var user, typ string
	var pid *string
	if err := a.db.QueryRow(c.Context(), `SELECT user_id,type,project_id FROM jobs WHERE id=$1`+myJob, c.Params("id")).Scan(&user, &typ, &pid); err != nil {
		return fiber.NewError(409, "That job is no longer running.")
	}
	rel := filepath.Join("users", user, "audio", name)
	switch {
	case reLine.MatchString(name): // a line recorded for a video, whatever else the job makes
	case (typ == "render_video" || typ == "studio") && pid != nil:
		rel = filepath.Join("users", user, "renders", *pid, name)
	case typ == "import":
		rel = filepath.Join("users", user, "studio", name)
	case typ == "voice_ref":
		rel = filepath.Join("users", user, "voices", name)
	case typ != "tts_sentence" && typ != "voice":
		return fiber.NewError(400, "this job has no files")
	}
	dst := filepath.Join(a.dataDir, rel)
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(dst), ".part-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	var body io.Reader = c.Context().RequestBodyStream()
	if body == nil {
		body = strings.NewReader(string(c.Body()))
	}
	n, err := io.Copy(tmp, io.LimitReader(body, maxUpload+1))
	if e := tmp.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	if n > maxUpload {
		return fiber.NewError(413, "That file is too large.")
	}
	os.Chmod(tmp.Name(), 0o644)
	if err := os.Rename(tmp.Name(), dst); err != nil {
		return err
	}
	return c.JSON(fiber.Map{"path": filepath.ToSlash(rel)})
}

// askComputer sends a prompt to the AI signed in on the person's own computer and waits for the answer.
func (a *App) askComputer(ctx context.Context, cn *Conn, system, prompt string) (string, Usage, error) {
	if a.hub.working() == nil {
		return "", Usage{}, errors.New(notReady)
	}
	// the sign-in belongs to whoever owns this computer: other accounts on it may not spend that plan
	var owner bool
	a.db.QueryRow(ctx, `SELECT is_owner FROM users WHERE id=$1`, cn.UserID).Scan(&owner)
	if !owner {
		return "", Usage{}, errors.New("Only the owner of this computer can use its Claude or Codex sign-in. Connect a key or Ollama instead.")
	}
	limit := 420
	if cn.Tag != "" {
		limit = 600
	}
	var image string
	if cn.Provider == "codex_cli" || cn.Provider == "claude_cli" {
		image, _ = ctx.Value(previewFrame{}).(string)
	}
	pay, _ := json.Marshal(fiber.Map{"image": image, "provider": cn.Provider, "model": cn.Model, "endpoint": cn.Endpoint, "system": system, "prompt": prompt, "limit": limit, "tag": cn.Tag})
	var id string
	if err := a.db.QueryRow(ctx, `INSERT INTO jobs(user_id,type,payload) VALUES($1,'ai',$2) RETURNING id`, cn.UserID, string(pay)).Scan(&id); err != nil {
		return "", Usage{}, err
	}
	defer a.db.Exec(context.Background(), `DELETE FROM jobs WHERE id=$1`, id) // prompts are not kept
	ch, off := a.hub.sub("job:" + id)
	defer off()
	a.hub.pub("work")
	end := time.After(time.Duration(limit+20) * time.Second)
	for {
		var st, e string
		var res json.RawMessage
		if err := a.db.QueryRow(ctx, `SELECT status,error,result FROM jobs WHERE id=$1`, id).Scan(&st, &e, &res); err != nil {
			return "", Usage{}, err
		}
		switch st {
		case "done":
			var r struct {
				Windows []quotaWindow
				Text    string
				In, Out int64
			}
			json.Unmarshal(res, &r)
			if cn.Provider == "claude_cli" {
				for _, w := range r.Windows {
					claudeLimits.Store(quotaKey{cn.ID, w.Minutes}, w)
				}
			}
			return r.Text, Usage{r.In, r.Out}, nil
		case "failed", "canceled":
			err := errors.New(orDefault(e, "It was stopped."))
			if l := asLimit(err); cn.Provider == "claude_cli" && l != nil && !l.At.IsZero() {
				minutes := 0
				switch {
				case strings.Contains(l.Msg, "5-hour limit"):
					minutes = 300
				case strings.Contains(l.Msg, "weekly limit"):
					minutes = 10080
				}
				if minutes != 0 {
					claudeLimits.Store(quotaKey{cn.ID, minutes}, quotaWindow{100, minutes, l.At.Unix()})
				}
			}
			return "", Usage{}, err
		}
		select {
		case <-ch:
		case <-time.After(5 * time.Second):
		case <-ctx.Done():
			return "", Usage{}, ctx.Err()
		case <-end:
			return "", Usage{}, fmt.Errorf("It took longer than %d minutes to answer.", limit/60)
		}
	}
}

const notReady = "The part of Reelforge that does the work is still starting. Try again in a moment."

// computerStatus tells the interface what this computer can do.
func (a *App) computerStatus(c *fiber.Ctx) error {
	out := fiber.Map{"hosted": false, "connected": false, "caps": caps{Ollama: []string{}}, "link": a.linked.Load()}
	if cp := a.hub.working(); cp != nil {
		if cp.Ollama == nil {
			cp.Ollama = []string{}
		}
		var owner bool
		a.db.QueryRow(c.Context(), `SELECT is_owner FROM users WHERE id=$1`, uid(c)).Scan(&owner)
		out["canSignIn"] = owner && desktopVersion != ""
		if !owner {
			cp.Claude, cp.Codex = false, false
		}
		out["connected"], out["caps"] = true, cp
	}
	return c.JSON(out)
}
