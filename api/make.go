package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gofiber/fiber/v2"
)

const (
	maxSentences = 300
	makeShare    = 0.15 // how much of the progress bar the writing takes
)

var emotions = []string{"conversational", "happy", "sad", "excited", "angry", "dramatic", "suspenseful", "disappointed", "sarcastic", "nervous", "romantic", "serious", "motivational", "humorous"}
var reVoice = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// splitSentences turns a pasted script into one sentence per entry, keeping the person's own words.
func splitSentences(s string) []string {
	var out []string
	var cur strings.Builder
	flush := func() {
		if t := strings.TrimSpace(cur.String()); t != "" {
			out = append(out, t)
		}
		cur.Reset()
	}
	rs := []rune(s)
	for i, r := range rs {
		if r == '\n' {
			flush()
			continue
		}
		cur.WriteRune(r)
		if strings.ContainsRune(".!?…", r) && (i+1 == len(rs) || unicode.IsSpace(rs[i+1])) {
			flush()
		}
	}
	flush()
	return out
}

func clip(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

// cleanScript makes whatever the AI returned safe to store: every sentence has text, a known emotion and a take number.
func cleanScript(m map[string]any) (map[string]any, error) {
	var out []any
	l, _ := m["sentences"].([]any)
	for _, v := range l {
		text, emo, who := "", "conversational", ""
		switch x := v.(type) {
		case string:
			text = x
		case map[string]any:
			text, _ = x["text"].(string)
			who, _ = x["speaker"].(string)
			if who = speakerName(who); who != "" && len(text) > len(who) && strings.EqualFold(text[:len(who)+1], who+":") {
				text = text[len(who)+1:]
			}
			if e, _ := x["emotion"].(string); contains(emotions, e) {
				emo = e
			}
		}
		if text = strings.TrimSpace(text); text != "" && len(out) < maxSentences {
			s := map[string]any{"text": clip(text, 600), "emotion": emo, "take": 0}
			if who != "" {
				s["speaker"] = who
			}
			out = append(out, s)
		}
	}
	if len(out) == 0 {
		return nil, fiber.NewError(502, "The AI writer returned a script with no sentences. Try again.")
	}
	m["sentences"] = out
	return m, nil
}

// renderPayload checks a saved project and returns what the worker may run. Nothing from the browser reaches the worker
// unchecked: a style must be one we discovered, and the rest is cut down to known fields and sizes.
// With `every` set, all scenes are included, also those that were cut out of the Studio timeline.
func (a *App) renderPayload(user, title string, raw json.RawMessage, res, aspect string, every bool) (fiber.Map, error) {
	bad := func(s string) (fiber.Map, error) { return nil, fiber.NewError(400, s) }
	var st struct {
		Script struct {
			Sentences []map[string]any `json:"sentences"`
		} `json:"script"`
		Scenes    []map[string]any `json:"scenes"`
		Look      json.RawMessage  `json:"look"`
		Type      string           `json:"type"`
		Audio     map[string]any   `json:"audio"`
		Studio    json.RawMessage  `json:"studio"`
		Subtitles map[string]any   `json:"subtitles"`
		Config    map[string]any   `json:"config"`
	}
	if json.Unmarshal(raw, &st) != nil {
		return bad("This video's saved data could not be read. Restore an earlier version from History.")
	}
	keepScene, own := studioScenes(st.Studio)
	if every {
		keepScene, own = nil, false
	}
	if len(st.Script.Sentences) == 0 && !own {
		return bad("Write the script first.")
	}
	if len(st.Script.Sentences) > maxSentences {
		return bad(fmt.Sprintf("Keep the script to %d sentences or fewer.", maxSentences))
	}
	for i, s := range st.Script.Sentences {
		t, _ := s["text"].(string)
		if strings.TrimSpace(t) == "" {
			return bad(fmt.Sprintf("Sentence %d is empty. Write it or remove it.", i+1))
		}
	}
	if len(st.Scenes) == 0 && !own {
		return bad("Plan the scenes first.")
	}
	var words []string
	for _, s := range st.Script.Sentences {
		words = append(words, s["text"].(string))
	}
	if s := spokenSeconds(words); s > tooLong {
		return bad(lengthMsg(s))
	}
	skills := map[string]Skill{}
	for _, s := range a.scanSkills() {
		if s.Usable {
			skills[s.ID] = s
		}
	}
	used, ids := map[int]bool{}, map[string]bool{}
	scenes := []fiber.Map{}
	for i, sc := range st.Scenes {
		if keepScene != nil && !keepScene(fmt.Sprint(sc["id"])) {
			continue // cut out in Studio, so it is not drawn or voiced
		}
		id, _ := sc["skill"].(string)
		sk, ok := skills[id]
		if !ok {
			return bad(fmt.Sprintf("Scene %d uses a style that is not available. Pick another.", i+1))
		}
		var idx []int
		l, _ := sc["sentences"].([]any)
		for _, v := range l {
			f, ok := v.(float64)
			if !ok || int(f) < 0 || int(f) >= len(st.Script.Sentences) || used[int(f)] {
				return bad(fmt.Sprintf("Scene %d points to narration that no longer exists. Plan the scenes again.", i+1))
			}
			used[int(f)] = true
			idx = append(idx, int(f))
		}
		if len(idx) == 0 {
			return bad(fmt.Sprintf("Scene %d has no narration. Remove it or plan the scenes again.", i+1))
		}
		take, _ := sc["take"].(float64)
		sid := fmt.Sprint(sc["id"])
		if !reVoice.MatchString(sid) || ids[sid] {
			sid = fmt.Sprintf("n%d", i+1)
		}
		ids[sid] = true
		scenes = append(scenes, fiber.Map{"id": sid, "sentences": idx, "skill": sk.ID, "shot": sceneShot(sc), "words": text(sc["words"]), "take": int(take), "fixes": fixes(sc["fixes"]), "transition": transition(sc["transition"])})
	}
	prov, _ := st.Audio["provider"].(string)
	voice, _ := st.Audio["voice"].(string)
	if _, ok := voiceCaps[prov]; !ok && len(scenes) > 0 {
		return bad("Choose a voice first.")
	}
	if !reVoice.MatchString(voice) && len(scenes) > 0 {
		return bad("Choose a voice first.")
	}
	if res = orDefault(res, cfgStr(st.Config, "resolution", "720p")); res != "720p" && res != "1080p" {
		return bad("Choose 720p or 1080p.")
	}
	if aspect = orDefault(aspect, cfgStr(st.Config, "aspect", "9:16")); !contains([]string{"9:16", "1:1", "4:5", "16:9"}, aspect) {
		return bad("Choose one of the listed shapes.")
	}
	num := func(k string, d, lo, hi float64) float64 {
		if f, ok := st.Audio[k].(float64); ok {
			return min(hi, max(lo, f))
		}
		return d
	}
	// narration no scene uses would be recorded (and billed) for nothing
	keep, at := []map[string]any{}, map[int]int{}
	for i, s := range st.Script.Sentences {
		if used[i] {
			at[i] = len(keep)
			keep = append(keep, s)
		}
	}
	for _, sc := range scenes {
		idx := sc["sentences"].([]int)
		for n := range idx {
			idx[n] = at[idx[n]]
		}
	}
	audio := fiber.Map{"provider": prov, "voice": voice, "speed": num("speed", 1, 0.7, 1.3), "pause": num("pause", 0, 0, 1)}
	// videos from before the voice director keep the recordings they have, so nothing is recorded or paid for again
	if language := cfgStr(st.Config, "language", "English"); contains(voiceModes, text(st.Audio["mode"])) || localModel(prov) != "" {
		lines, more, err := a.voiceLines(context.Background(), user, keep, st.Audio, language)
		if err != nil {
			return nil, err
		}
		keep, audio["language"], audio["directed"] = lines, orDefault(tongue(language), language), true
		for k, v := range more {
			audio[k] = v
		}
	}
	pay := fiber.Map{"title": title, "type": st.Type, "look": cleanLook(st.Look), "sentences": keep, "scenes": scenes,
		"audio":      audio,
		"resolution": res, "aspect": aspect, "studio": st.Studio, "subtitles": st.Subtitles, "language": cfgStr(st.Config, "language", "English")}
	stampMedia(pay, scenes)
	return pay, nil
}

func activeConflict(err error) bool {
	return err != nil && strings.Contains(err.Error(), "UNIQUE")
}

const busyMsg = "This video is already being made."

func (a *App) startRender(c *fiber.Ctx) error {
	var in struct{ Resolution, Aspect string }
	c.BodyParser(&in)
	id, err := a.beginRender(c.Context(), uid(c), c.Params("id"), in.Resolution, in.Aspect)
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"jobId": id})
}

func (a *App) beginRender(ctx context.Context, user, pid, res, aspect string) (string, error) {
	var title string
	var raw json.RawMessage
	var rev int
	if err := a.db.QueryRow(ctx, `SELECT title,state,rev FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, pid, user).Scan(&title, &raw, &rev); err != nil {
		return "", fiber.NewError(404, "Video not found.")
	}
	pay, err := a.renderPayload(user, title, raw, res, aspect, false)
	if err != nil {
		return "", err
	}
	if needsDirector(raw) { // the voice comes first; the video goes on by itself after that
		b, _ := json.Marshal(making_{true, res, aspect})
		return a.startMake(ctx, user, pid, "Directing the voice", string(b))
	}
	pay["rev"] = rev // so the editor can tell whether anything changed since
	id, err := a.enqueue(ctx, user, "render_video", &pid, pay)
	if activeConflict(err) {
		return "", fiber.NewError(409, busyMsg)
	}
	if err != nil {
		return "", err
	}
	a.db.Exec(ctx, `INSERT OR IGNORE INTO project_versions(project_id,rev,label,state) SELECT id,rev,'Before render',state FROM projects WHERE id=$1`, pid)
	return id, nil
}

// makeVideo writes, plans and renders in the background, so the person can close the page. One job row carries the whole run.
func (a *App) makeVideo(c *fiber.Ctx) error {
	id, err := a.beginMake(c.Context(), uid(c), c.Params("id"))
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"jobId": id})
}

func (a *App) beginMake(ctx context.Context, user, pid string) (string, error) {
	var raw json.RawMessage
	if err := a.db.QueryRow(ctx, `SELECT state FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, pid, user).Scan(&raw); err != nil {
		return "", fiber.NewError(404, "Video not found.")
	}
	var in StoryIn
	json.Unmarshal(raw, &in)
	var t struct{ Text, URL string }
	json.Unmarshal(in.Topic, &t)
	if strings.TrimSpace(t.Text) == "" && strings.TrimSpace(t.URL) == "" {
		return "", fiber.NewError(400, "Say what the video is about first.")
	}
	if _, err := a.loadConn(ctx, user, ""); err != nil {
		return "", err
	}
	return a.startMake(ctx, user, pid, "Writing the script", "{}")
}

// making_ is what a run was started with. With Voice set, the script and scenes are ready and only the voice needs direction.
type making_ struct {
	Voice      bool   `json:"voice"`
	Resolution string `json:"resolution"`
	Aspect     string `json:"aspect"`
}

func (a *App) startMake(ctx context.Context, user, pid, stage, plan string) (string, error) {
	var id string
	err := a.db.QueryRow(ctx, `INSERT INTO jobs(user_id,project_id,type,status,stage,payload) VALUES($1,$2,'make','running',$3,$4) RETURNING id`, user, pid, stage, plan).Scan(&id)
	if activeConflict(err) {
		return "", fiber.NewError(409, busyMsg)
	}
	if err != nil {
		return "", err
	}
	go a.runMake(id, user, pid)
	return id, nil
}

func (a *App) runMake(job, user, pid string) {
	ctx, cancel := a.whileRunning(job)
	defer cancel()
	defer func() {
		if r := recover(); r != nil {
			log.Printf("make %s panic: %v", job, r)
			a.failMake(job, "Something went wrong while writing. Try again.")
		}
	}()
	// false when the person canceled
	stage := func(s string, p float64) bool {
		tag, err := a.db.Exec(ctx, `UPDATE jobs SET stage=$2, progress=$3, updated_at=now() WHERE id=$1 AND status='running'`, job, s, p)
		a.hub.pub("job:" + job)
		return err == nil && tag.RowsAffected() == 1
	}
	ctx = context.WithValue(ctx, makingKey{}, &making{job, func(s string) { // a word about waiting, without moving the bar
		a.db.Exec(ctx, `UPDATE jobs SET stage=$2, updated_at=now() WHERE id=$1 AND status='running'`, job, s)
		a.hub.pub("job:" + job)
	}})
	var raw json.RawMessage
	var title string
	if err := a.db.QueryRow(ctx, `SELECT title,state FROM projects WHERE id=$1 AND user_id=$2`, pid, user).Scan(&title, &raw); err != nil {
		a.failMake(job, "The video was deleted.")
		return
	}
	var plan making_
	var pj json.RawMessage
	a.db.QueryRow(ctx, `SELECT payload FROM jobs WHERE id=$1`, job).Scan(&pj)
	json.Unmarshal(pj, &plan)
	if !plan.Voice && !a.writeDraft(ctx, job, user, pid, title, raw, stage) {
		return
	}
	if needsDirector(a.stateOf(ctx, pid)) {
		if !stage("Directing the voice", makeShare*.8) {
			return
		}
		a.directQuietly(ctx, user, pid)
	}
	if !stage("Waiting to render", makeShare) {
		return
	}
	var state json.RawMessage
	var rev int
	if err := a.db.QueryRow(ctx, `SELECT title,state,rev FROM projects WHERE id=$1`, pid).Scan(&title, &state, &rev); err != nil {
		a.failMake(job, "The video was deleted.")
		return
	}
	a.db.Exec(ctx, `INSERT OR IGNORE INTO project_versions(project_id,rev,label,state) SELECT id,rev,'First draft',state FROM projects WHERE id=$1`, pid)
	pay, err := a.renderPayload(user, title, state, plan.Resolution, plan.Aspect, false)
	if err != nil {
		a.failMake(job, err.Error())
		return
	}
	pay["base"], pay["rev"] = makeShare, rev
	b, _ := json.Marshal(pay)
	tag, err := a.db.Exec(ctx, `UPDATE jobs SET type='render_video', payload=$2, status='queued', worker='', updated_at=now() WHERE id=$1 AND status='running'`, job, string(b))
	if err != nil || tag.RowsAffected() == 0 {
		return
	}
	a.stepStart(job, "queue", nil, 1, "")
	a.hub.pub("work")
	a.hub.pub("job:" + job)
}

func (a *App) stateOf(ctx context.Context, pid string) json.RawMessage {
	var s json.RawMessage
	a.db.QueryRow(ctx, `SELECT state FROM projects WHERE id=$1`, pid).Scan(&s)
	return s
}

// writeDraft writes the script and plans the scenes. It answers false when the run is over.
func (a *App) writeDraft(ctx context.Context, job, user, pid, title string, raw json.RawMessage, stage func(string, float64) bool) bool {
	var in StoryIn
	json.Unmarshal(raw, &in)
	in.Project = pid
	// a script that is already there was written or checked by a person, so it stays
	var script map[string]any
	var err error
	json.Unmarshal(in.Script, &script)
	if l, _ := script["sentences"].([]any); len(l) == 0 {
		if script, err = a.writeScript(ctx, user, in); err != nil {
			a.failMake(job, err.Error())
			return false
		}
		if t, _ := script["title"].(string); t != "" {
			title = clip(t, 120)
		}
	}
	if !stage("Planning the scenes", makeShare/2) {
		return false
	}
	in.Script, _ = json.Marshal(script)
	scenes, look, err := a.planScenes(ctx, user, in)
	if err != nil {
		a.failMake(job, err.Error())
		return false
	}
	// only the script and scenes are written, so an edit made meanwhile to anything else is kept
	sj, _ := json.Marshal(script)
	cj, _ := json.Marshal(scenes)
	lj, _ := json.Marshal(look)
	tag, err := a.db.Exec(ctx, `UPDATE projects SET state=json_set(state,'$.script',json($2),'$.scenes',json($4),'$.look',json($5)), title=$3, rev=rev+1, updated_at=now() WHERE id=$1`, pid, string(sj), title, string(cj), string(lj))
	if err != nil || tag.RowsAffected() == 0 {
		log.Printf("make %s: %v", job, err)
		a.failMake(job, "The video was deleted.")
		return false
	}
	return true
}

func (a *App) failMake(job, msg string) {
	a.db.Exec(context.Background(), `UPDATE jobs SET status='failed', stage='', error=$2, updated_at=now() WHERE id=$1 AND status='running'`, job, msg)
	a.closeSteps(job)
	a.hub.pub("job:" + job)
}

// recoverMakes runs at start-up. Videos that were being written carry on: the writing starts over, at most three times.
// The questions the old run had put to the AI are dropped, because nobody is waiting for those answers any more.
func (a *App) recoverMakes(ctx context.Context) {
	a.db.Exec(ctx, `DELETE FROM jobs WHERE type='ai'`)
	open, _ := a.db.ids(ctx, `SELECT id FROM jobs WHERE type='make' AND status IN ('queued','running')`)
	for _, id := range open {
		a.closeLost(id)
	}
	a.db.Exec(ctx, `UPDATE jobs SET status='failed', stage='', error='Reelforge stopped three times while writing this. Try again.', updated_at=now() WHERE type='make' AND status IN ('queued','running') AND attempts>=3`)
	ids, err := a.db.ids(ctx, `UPDATE jobs SET status='running', stage='Starting again', progress=0, attempts=attempts+1, updated_at=now() WHERE type='make' AND status IN ('queued','running') RETURNING id`)
	if err != nil || len(ids) == 0 {
		return
	}
	go func() {
		for i := 0; a.hub.working() == nil && i < 240; i++ { // the worker needs a few seconds to start
			select {
			case <-ctx.Done():
				return
			case <-time.After(250 * time.Millisecond):
			}
		}
		for _, id := range ids {
			var user, pid string
			if a.db.QueryRow(ctx, `SELECT user_id,project_id FROM jobs WHERE id=$1`, id).Scan(&user, &pid) == nil {
				go a.runMake(id, user, pid)
			}
		}
	}()
}

func (a *App) projectDir(user, pid string) string {
	return a.dataDir + "/users/" + user + "/renders/" + pid
}

func (a *App) removeProjectFiles(user, pid string) {
	if reVoice.MatchString(user) && reVoice.MatchString(pid) {
		os.RemoveAll(a.projectDir(user, pid))
	}
}
