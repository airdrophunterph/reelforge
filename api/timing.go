package main

import (
	"context"
	"encoding/json"
	"sort"
	"time"

	"github.com/gofiber/fiber/v2"
)

/*
Every part of making a video is timed while it happens and kept with the video. The times come from the work itself:
a step is opened when it starts and closed when it ends, so the numbers are never estimates.
*/

// what a step can be; waits are steps in which nothing is done for that scene
var stepKinds = []string{"script", "plan", "direct", "queue", "voice", "write", "fix", "check", "draw", "wait", "limit", "join", "save"}
var waits = map[string]bool{"queue": true, "wait": true, "limit": true}

func nowMs() int64 { return time.Now().UnixMilli() }

func (a *App) stepStart(job, kind string, scene *int, try int, note string) (id int64) {
	a.db.QueryRow(context.Background(), `INSERT INTO steps(job_id,kind,scene,try,note,t0) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, job, kind, scene, max(1, try), clip(note, 200), nowMs()).Scan(&id)
	a.hub.pub("job:" + job)
	return
}

func (a *App) stepEnd(job string, id int64, ok bool, u Usage, note string) {
	a.db.Exec(context.Background(), `UPDATE steps SET t1=$3, ok=$4, tokens_in=$5, tokens_out=$6, note=CASE WHEN $7='' THEN note ELSE $7 END WHERE id=$1 AND job_id=$2 AND t1 IS NULL`, id, job, nowMs(), ok, u.In, u.Out, clip(note, 200))
}

// closeSteps ends whatever was still open when a job ended or was stopped.
func (a *App) closeSteps(job string) {
	a.db.Exec(context.Background(), `UPDATE steps SET t1=$2, ok=0 WHERE job_id=$1 AND t1 IS NULL`, job, nowMs())
}

// closeLost ends steps that were open when the program or the computer went down, at the last moment the job was heard from.
func (a *App) closeLost(job string) {
	a.db.Exec(context.Background(), `UPDATE steps SET ok=0, t1=max(t0, (SELECT CAST((julianday(max(COALESCE(beat_at,updated_at),updated_at))-2440587.5)*86400000 AS INTEGER) FROM jobs WHERE id=$1)) WHERE job_id=$1 AND t1 IS NULL`, job)
}

// workerStep opens a step, or closes it when an id is given.
func (a *App) workerStep(c *fiber.Ctx) error {
	var in struct {
		ID                  int64
		Kind, Note          string
		Scene               *int
		Try                 int
		OK                  bool
		TokensIn, TokensOut int64
	}
	job := c.Params("id")
	if json.Unmarshal(c.Body(), &in) != nil || (in.ID == 0 && !contains(stepKinds, in.Kind)) {
		return fiber.NewError(400, "bad request")
	}
	var one int
	if a.db.QueryRow(c.Context(), `SELECT 1 FROM jobs WHERE id=$1`+myJob, job).Scan(&one) != nil {
		return fiber.NewError(409, "That job is no longer running.")
	}
	if in.ID == 0 {
		return c.JSON(fiber.Map{"id": a.stepStart(job, in.Kind, in.Scene, in.Try, in.Note)})
	}
	a.stepEnd(job, in.ID, in.OK, Usage{in.TokensIn, in.TokensOut}, in.Note)
	return c.JSON(fiber.Map{"id": in.ID})
}

type step struct {
	Kind      string `json:"kind"`
	Scene     *int   `json:"scene"`
	Try       int    `json:"try"`
	Note      string `json:"note"`
	T0        int64  `json:"t0"`
	T1        *int64 `json:"t1"`
	OK        *bool  `json:"ok"`
	TokensIn  int64  `json:"tokensIn"`
	TokensOut int64  `json:"tokensOut"`
}

func (s step) end(now int64) int64 {
	if s.T1 != nil {
		return max(s.T0, *s.T1)
	}
	return max(s.T0, now)
}

const stopped = 10_000 // a longer hole between steps means the video was stopped, not being made

// share splits the time a video took over its steps, so the parts add up to the whole. When several steps run at once
// the moment is divided between them, and a scene that only waits for another one takes no share.
func share(steps []step, now int64) (elapsed int64, parts map[string]int64) {
	parts = map[string]int64{}
	type edge struct {
		t    int64
		kind string
		d    int
	}
	var es []edge
	for _, s := range steps {
		if e := s.end(now); e > s.T0 {
			es = append(es, edge{s.T0, s.Kind, 1}, edge{e, s.Kind, -1})
		}
	}
	sort.SliceStable(es, func(i, j int) bool { return es[i].t < es[j].t })
	open, frac := map[string]int{}, map[string]float64{}
	for i, e := range es {
		if i > 0 {
			if d := e.t - es[i-1].t; d > 0 {
				busy, idle := 0, 0
				for k, n := range open {
					if waits[k] {
						idle += n
					} else {
						busy += n
					}
				}
				switch {
				case busy+idle > 0:
					elapsed += d
					for k, n := range open {
						if busy == 0 {
							frac[k] += float64(d) * float64(n) / float64(idle)
						} else if !waits[k] {
							frac[k] += float64(d) * float64(n) / float64(busy)
						}
					}
				case d <= stopped:
					elapsed += d
					frac["other"] += float64(d)
				}
			}
		}
		open[e.kind] += e.d
	}
	for k, f := range frac {
		if f >= 1 {
			parts[k] = int64(f + .5)
		}
	}
	return
}

func (a *App) steps(ctx context.Context, job string) ([]step, error) {
	rows, err := a.db.Query(ctx, `SELECT kind,scene,try,note,t0,t1,ok,tokens_in,tokens_out FROM steps WHERE job_id=$1 ORDER BY t0,id`, job)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []step{}
	for rows.Next() {
		var s step
		if err := rows.Scan(&s.Kind, &s.Scene, &s.Try, &s.Note, &s.T0, &s.T1, &s.OK, &s.TokensIn, &s.TokensOut); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

type run struct {
	ID        string           `json:"id"`
	ProjectID string           `json:"projectId"`
	Title     string           `json:"title"`
	Status    string           `json:"status"`
	Stage     string           `json:"stage"`
	Progress  float64          `json:"progress"`
	Seconds   float64          `json:"seconds"` // length of the finished video
	Scenes    int              `json:"scenes"`
	Written   int              `json:"written"` // scenes the AI animated in this run; the others were reused
	Started   int64            `json:"started"`
	Elapsed   int64            `json:"elapsed"`
	Parts     map[string]int64 `json:"parts"`
	TokensOut int64            `json:"tokensOut"`
	Steps     []step           `json:"steps,omitempty"`
	Now       int64            `json:"now"`
}

func (r *run) fill(steps []step) {
	r.Now = nowMs()
	r.Elapsed, r.Parts = share(steps, r.Now)
	seen := map[int]bool{}
	for i, s := range steps {
		if i == 0 {
			r.Started = s.T0
		}
		r.TokensOut += s.TokensOut
		if s.Kind == "write" && s.Scene != nil && s.Note != "Reused" {
			seen[*s.Scene] = true
		}
	}
	r.Written = len(seen)
}

const runCols = `SELECT j.id,p.id,p.title,j.status,j.stage,j.progress,COALESCE(j.result->>'$.seconds',0),COALESCE(json_array_length(j.payload,'$.scenes'),0) FROM jobs j JOIN projects p ON p.id=j.project_id WHERE j.user_id=$1 AND j.type IN ('render_video','make') AND p.deleted_at IS NULL AND `

func (r *run) dest() []any {
	return []any{&r.ID, &r.ProjectID, &r.Title, &r.Status, &r.Stage, &r.Progress, &r.Seconds, &r.Scenes}
}

// analytics lists the videos whose making was timed, newest first, with the time split over the steps.
func (a *App) analytics(c *fiber.Ctx) error {
	rows, err := a.db.Query(c.Context(), runCols+`EXISTS (SELECT 1 FROM steps WHERE job_id=j.id) ORDER BY j.created_at DESC LIMIT 60`, uid(c))
	if err != nil {
		return err
	}
	runs := []*run{}
	for rows.Next() {
		r := &run{}
		if err = rows.Scan(r.dest()...); err != nil {
			break
		}
		runs = append(runs, r)
	}
	rows.Close()
	if err != nil {
		return err
	}
	for _, r := range runs {
		st, err := a.steps(c.Context(), r.ID)
		if err != nil {
			return err
		}
		r.fill(st)
	}
	return c.JSON(fiber.Map{"runs": runs, "pace": a.pace(c.Context(), uid(c))})
}

func (a *App) jobTiming(c *fiber.Ctx) error {
	r := &run{}
	if a.db.QueryRow(c.Context(), runCols+`j.id=$2`, uid(c), c.Params("id")).Scan(r.dest()...) != nil {
		return fiber.NewError(404, "Render not found.")
	}
	st, err := a.steps(c.Context(), r.ID)
	if err != nil {
		return err
	}
	r.fill(st)
	r.Steps = st
	return c.JSON(r)
}

// pace is how long one scene really takes on this computer with this AI writer, from the latest scenes. It is what the
// estimates before a video starts are based on; with fewer than 3 measured scenes the interface uses its own default.
func (a *App) pace(ctx context.Context, user string) fiber.Map {
	rows, err := a.db.Query(ctx, `SELECT s.job_id,s.scene,CASE WHEN s.note='Reused' THEN 'reused' ELSE s.kind END,s.t0,s.t1 FROM steps s JOIN jobs j ON j.id=s.job_id WHERE j.user_id=$1 AND s.scene IS NOT NULL AND s.t1 IS NOT NULL AND s.kind<>'limit' ORDER BY s.id DESC LIMIT 600`, user)
	if err != nil {
		return fiber.Map{"scenes": 0, "minutes": 0}
	}
	defer rows.Close()
	type key struct {
		job string
		n   int
	}
	sum, wrote, drew := map[key]int64{}, map[key]bool{}, map[key]bool{}
	order := []key{}
	for rows.Next() {
		var k key
		var kind string
		var t0, t1 int64
		if rows.Scan(&k.job, &k.n, &kind, &t0, &t1) != nil {
			break
		}
		if _, ok := sum[k]; !ok {
			order = append(order, k)
		}
		sum[k] += t1 - t0
		wrote[k], drew[k] = wrote[k] || kind == "write", drew[k] || kind == "draw"
	}
	var l []int64
	for _, k := range order {
		if wrote[k] && drew[k] && len(l) < 40 {
			l = append(l, sum[k])
		}
	}
	if len(l) == 0 {
		return fiber.Map{"scenes": 0, "minutes": 0}
	}
	sort.Slice(l, func(i, j int) bool { return l[i] < l[j] })
	return fiber.Map{"scenes": len(l), "minutes": float64(l[len(l)/2]) / 60000}
}

func (a *App) getPace(c *fiber.Ctx) error { return c.JSON(a.pace(c.Context(), uid(c))) }
