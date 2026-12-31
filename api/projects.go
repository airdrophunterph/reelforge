package main

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"

	"github.com/gofiber/fiber/v2"
)

const notFound = "That video does not exist, or it was deleted."

func cleanTitle(s string) string { return clip(strings.TrimSpace(s), 120) }

func (a *App) listProjects(c *fiber.Ctx) error {
	where := "p.deleted_at IS NULL"
	if c.Query("deleted") == "1" {
		where = "p.deleted_at IS NOT NULL"
	}
	out, err := a.videoRows(c.Context(), `p.user_id=$1 AND `+where+` ORDER BY COALESCE(p.deleted_at,p.updated_at) DESC`, uid(c))
	if err != nil {
		return err
	}
	return c.JSON(out)
}

func (a *App) videoRows(ctx context.Context, where string, args ...any) ([]fiber.Map, error) {
	rows, err := a.db.Query(ctx, `SELECT p.id,p.title,p.rev,p.updated_at,p.created_at,p.deleted_at,
	  COALESCE(p.state->>'$.type',''), COALESCE(json_array_length(p.state,'$.scenes'),0), COALESCE(json_array_length(p.state,'$.script.sentences'),0),
	  COALESCE(p.state->>'$.topic.text',''), l.id, l.status, l.progress, l.stage, l.error, d.result, s.id, s.title, e.n
	  FROM projects p
	  LEFT JOIN jobs l ON l.id=(SELECT id FROM jobs WHERE project_id=p.id AND type IN ('render_video','make') ORDER BY created_at DESC LIMIT 1)
	  LEFT JOIN jobs d ON d.id=(SELECT id FROM jobs WHERE project_id=p.id AND type='render_video' AND status='done' ORDER BY updated_at DESC LIMIT 1)
	  LEFT JOIN episodes e ON e.project_id=p.id LEFT JOIN series s ON s.id=e.series_id
	  WHERE `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []fiber.Map{}
	for rows.Next() {
		var id, title, typ, topic string
		var rev, scenes, sents int
		var up, cr, del any
		var jid, jst, jstage, jerr, sid, stitle *string
		var sn *int
		var jprog *float32
		var res json.RawMessage
		if err := rows.Scan(&id, &title, &rev, &up, &cr, &del, &typ, &scenes, &sents, &topic, &jid, &jst, &jprog, &jstage, &jerr, &res, &sid, &stitle, &sn); err != nil {
			return nil, err
		}
		m := fiber.Map{"id": id, "title": title, "rev": rev, "updatedAt": up, "createdAt": cr, "deletedAt": del, "type": typ, "scenes": scenes, "sentences": sents, "topic": clip(topic, 200)}
		if sid != nil {
			m["series"] = fiber.Map{"id": *sid, "title": *stitle, "n": *sn}
		}
		if jid != nil {
			m["job"] = fiber.Map{"id": *jid, "status": *jst, "progress": *jprog, "stage": *jstage, "error": *jerr}
		}
		if res != nil {
			var v struct {
				Video   string  `json:"video"`
				Poster  string  `json:"poster"`
				Seconds float64 `json:"seconds"`
			}
			if json.Unmarshal(res, &v) == nil && v.Video != "" {
				m["video"] = v
			}
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (a *App) createProject(c *fiber.Ctx) error {
	var in struct {
		Title string         `json:"title"`
		State map[string]any `json:"state"`
	}
	if len(c.Body()) > 0 && c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	title := orDefault(cleanTitle(in.Title), "Untitled video")
	state, _ := json.Marshal(a.newState(c.Context(), uid(c), in.State))
	var id string
	if err := a.db.QueryRow(c.Context(), `INSERT INTO projects(user_id,title,state) VALUES($1,$2,$3) RETURNING id`, uid(c), title, string(state)).Scan(&id); err != nil {
		return err
	}
	a.db.Exec(c.Context(), `INSERT INTO project_versions(project_id,rev,label,state) VALUES($1,1,'Created',$2)`, id, string(state))
	return c.JSON(fiber.Map{"id": id})
}

func (a *App) getProject(c *fiber.Ctx) error {
	var id, title string
	var rev int
	var state json.RawMessage
	var up any
	err := a.db.QueryRow(c.Context(), `SELECT id,title,rev,state,updated_at FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, c.Params("id"), uid(c)).Scan(&id, &title, &rev, &state, &up)
	if err != nil {
		return fiber.NewError(404, notFound)
	}
	out := fiber.Map{"id": id, "title": title, "rev": rev, "state": state, "updatedAt": up}
	if s := a.seriesOf(c.Context(), uid(c), id); s != nil {
		out["series"] = fiber.Map{"id": s.ID, "title": s.Title, "n": s.N, "episodes": len(s.D.Episodes), "auto": s.D.Auto}
	}
	return c.JSON(out)
}

// patchProject is the autosave endpoint. rev is the revision the client last saw; a mismatch means another tab saved first.
func (a *App) patchProject(c *fiber.Ctx) error {
	var in struct {
		Title    *string         `json:"title"`
		State    json.RawMessage `json:"state"`
		Rev      int             `json:"rev"`
		Snapshot string          `json:"snapshot"`
	}
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	if in.Title != nil {
		t := orDefault(cleanTitle(*in.Title), "Untitled video")
		in.Title = &t
	}
	if in.State != nil && !strings.HasPrefix(strings.TrimSpace(string(in.State)), "{") {
		return fiber.NewError(400, "That request could not be read.")
	}
	var newRev int
	err := a.db.QueryRow(c.Context(), `UPDATE projects SET title=COALESCE($3,title),
	   state=COALESCE($4,state), rev=rev+1, updated_at=now() WHERE id=$1 AND user_id=$2 AND rev=$5 AND deleted_at IS NULL RETURNING rev`,
		c.Params("id"), uid(c), in.Title, nullJSON(in.State), in.Rev).Scan(&newRev)
	if noRows(err) {
		var one int
		if a.db.QueryRow(c.Context(), `SELECT 1 FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, c.Params("id"), uid(c)).Scan(&one) != nil {
			return fiber.NewError(404, notFound)
		}
		return fiber.NewError(409, "This video was changed somewhere else.")
	}
	if err != nil {
		return err
	}
	if in.State != nil {
		a.db.Exec(c.Context(), `INSERT INTO project_versions(project_id,rev,label,state)
		  SELECT $1,$2,$3,$4 WHERE $3<>'' OR NOT EXISTS (SELECT 1 FROM project_versions WHERE project_id=$1 AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 minutes'))`,
			c.Params("id"), newRev, clip(in.Snapshot, 80), string(in.State))
	}
	return c.JSON(fiber.Map{"rev": newRev})
}

func nullJSON(r json.RawMessage) any {
	if r == nil {
		return nil
	}
	return string(r)
}

// projectAction moves videos to Recently deleted, brings them back, or removes them for good. Only the owner's rows match.
func (a *App) projectAction(ctx context.Context, user, action string, ids []string) (int64, error) {
	switch action {
	case "delete":
		a.cancelActive(ctx, user, ids)
		a.db.Exec(ctx, `UPDATE series SET data=json_set(data,'$.auto',json('false')) WHERE user_id=$1 AND id IN (SELECT series_id FROM episodes WHERE project_id IN (SELECT value FROM json_each($2)))`, user, ids)
		t, err := a.db.Exec(ctx, `UPDATE projects SET deleted_at=now() WHERE user_id=$1 AND id IN (SELECT value FROM json_each($2)) AND deleted_at IS NULL`, user, ids)
		return t.RowsAffected(), err
	case "restore":
		t, err := a.db.Exec(ctx, `UPDATE projects SET deleted_at=NULL, updated_at=now() WHERE user_id=$1 AND id IN (SELECT value FROM json_each($2)) AND deleted_at IS NOT NULL`, user, ids)
		return t.RowsAffected(), err
	case "purge": // only from Recently deleted, so one wrong call cannot destroy live work
		gone, err := a.db.ids(ctx, `DELETE FROM projects WHERE user_id=$1 AND id IN (SELECT value FROM json_each($2)) AND deleted_at IS NOT NULL RETURNING id`, user, ids)
		for _, id := range gone {
			a.removeProjectFiles(user, id)
		}
		return int64(len(gone)), err
	}
	return 0, fiber.NewError(400, "Unknown action.")
}

func (a *App) bulkProjects(c *fiber.Ctx) error {
	var in struct {
		Action string   `json:"action"`
		IDs    []string `json:"ids"`
	}
	if c.BodyParser(&in) != nil || len(in.IDs) == 0 || len(in.IDs) > 500 {
		return fiber.NewError(400, "Select at least one video.")
	}
	n, err := a.projectAction(c.Context(), uid(c), in.Action, in.IDs)
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"count": n})
}

func (a *App) deleteProject(c *fiber.Ctx) error {
	n, err := a.projectAction(c.Context(), uid(c), "delete", []string{c.Params("id")})
	if err != nil {
		return err
	}
	if n == 0 {
		return fiber.NewError(404, notFound)
	}
	return c.JSON(fiber.Map{"ok": true})
}

func (a *App) duplicateProject(c *fiber.Ctx) error {
	var id string
	err := a.db.QueryRow(c.Context(), `INSERT INTO projects(user_id,title,state) SELECT user_id,substr(title,1,112)||' (copy)',json_remove(state,'$.title') FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL RETURNING id`, c.Params("id"), uid(c)).Scan(&id)
	if err != nil {
		return fiber.NewError(404, notFound)
	}
	a.db.Exec(c.Context(), `INSERT INTO scenes(project_id,key,code) SELECT $1,key,code FROM scenes WHERE project_id=$2`, id, c.Params("id")) // so the copy is not animated from nothing
	a.db.Exec(c.Context(), `INSERT INTO project_versions(project_id,rev,label,state) SELECT id,1,'Duplicated',state FROM projects WHERE id=$1`, id)
	return c.JSON(fiber.Map{"id": id})
}

func (a *App) listVersions(c *fiber.Ctx) error {
	rows, err := a.db.Query(c.Context(), `SELECT v.rev,v.label,v.created_at FROM project_versions v JOIN projects p ON p.id=v.project_id WHERE p.id=$1 AND p.user_id=$2 AND p.deleted_at IS NULL ORDER BY v.rev DESC LIMIT 100`, c.Params("id"), uid(c))
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []fiber.Map{}
	for rows.Next() {
		var rev int
		var label string
		var at any
		rows.Scan(&rev, &label, &at)
		out = append(out, fiber.Map{"rev": rev, "label": label, "createdAt": at})
	}
	return c.JSON(out)
}

// restoreVersion first saves the current state as its own version, so a restore can always be undone.
func (a *App) restoreVersion(c *fiber.Ctx) error {
	rev, err := strconv.Atoi(c.Params("rev"))
	if err != nil {
		return fiber.NewError(404, "That version does not exist.")
	}
	ctx, id := c.Context(), c.Params("id")
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	exec := func(q string, args ...any) error {
		q, args = fix(q, args)
		_, e := tx.ExecContext(ctx, q, args...)
		return e
	}
	if err := exec(`INSERT OR IGNORE INTO project_versions(project_id,rev,label,state) SELECT id,rev,'Before restoring',state FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, id, uid(c)); err != nil {
		return err
	}
	var newRev int
	q, args := fix(`UPDATE projects SET state=(SELECT state FROM project_versions WHERE project_id=$1 AND rev=$3), rev=rev+1, updated_at=now()
	  WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM project_versions WHERE project_id=$1 AND rev=$3) RETURNING rev`, []any{id, uid(c), rev})
	if err := tx.QueryRowContext(ctx, q, args...).Scan(&newRev); err != nil {
		return fiber.NewError(404, "That version does not exist.")
	}
	if err := exec(`INSERT INTO project_versions(project_id,rev,label,state) SELECT id,rev,'Restored',state FROM projects WHERE id=$1`, id); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return c.JSON(fiber.Map{"rev": newRev})
}
