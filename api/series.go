package main

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"slices"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
)

/*
A series tells one topic over several videos. The AI plans it once: who and where stay the same, and for every episode what
it opens with, what happens, what it solves and what it leaves open. Each episode is an ordinary video. When it is written,
the AI reads the narration of the episodes before it, so it continues from what was really said, also after a person changed
it. When it is drawn, the characters are copied from the animation of the earlier episodes.
*/

const (
	maxEpisodes = 60 // in one series
	maxAtOnce   = 20 // planned in one request
)

type member struct {
	Name   string `json:"name"`
	Role   string `json:"role"`
	Design string `json:"design"`
}

type episode struct {
	Title   string `json:"title"`
	Opens   string `json:"opens"`
	Happens string `json:"happens"`
	Solves  string `json:"solves"`
	Leaves  string `json:"leaves"`
}

type planAsk struct {
	From  int    `json:"from"` // the first episode to plan
	Count int    `json:"count"`
	Note  string `json:"note"`
}

type seriesData struct {
	Kind     string         `json:"kind"` // story: one story that continues. daily: a new problem in every episode
	Topic    string         `json:"topic"`
	URL      string         `json:"url,omitempty"`
	Main     string         `json:"main"` // the question that carries the whole series
	World    string         `json:"world"`
	Cast     []member       `json:"cast"`
	Episodes []episode      `json:"episodes"`
	Start    map[string]any `json:"start"`  // length, language, shape and style of the first video
	Status   string         `json:"status"` // planning, ready or failed
	Error    string         `json:"error"`
	Ask      planAsk        `json:"ask"`
	Auto     bool           `json:"auto"` // makes the next episode when one is finished
}

const noSeries = "That series does not exist, or it was deleted."

func (e episode) clean() episode {
	c := func(s string, n int) string { return clip(strings.TrimSpace(s), n) }
	return episode{c(e.Title, 120), c(e.Opens, 500), c(e.Happens, 1500), c(e.Solves, 500), c(e.Leaves, 500)}
}

func cleanCast(l []member) []member {
	out := []member{}
	for _, m := range l {
		m = member{clip(strings.TrimSpace(m.Name), 80), clip(strings.TrimSpace(m.Role), 200), clip(strings.TrimSpace(m.Design), 600)}
		if m.Name != "" && !slices.ContainsFunc(out, func(x member) bool { return strings.EqualFold(x.Name, m.Name) }) && len(out) < 12 {
			out = append(out, m)
		}
	}
	return out
}

func (a *App) loadSeries(ctx context.Context, user, id string) (title string, d seriesData, err error) {
	var raw json.RawMessage
	if a.db.QueryRow(ctx, `SELECT title,data FROM series WHERE id=$1 AND user_id=$2`, id, user).Scan(&title, &raw) != nil {
		return "", d, fiber.NewError(404, noSeries)
	}
	return title, d, json.Unmarshal(raw, &d)
}

// editSeries changes a series in one step, so that two changes at the same moment are both kept.
func (a *App) editSeries(ctx context.Context, user, id string, f func(title *string, d *seriesData) error) error {
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var title, raw string
	if tx.QueryRowContext(ctx, `SELECT title,data FROM series WHERE id=?1 AND user_id=?2`, id, user).Scan(&title, &raw) != nil {
		return fiber.NewError(404, noSeries)
	}
	var d seriesData
	if err := json.Unmarshal([]byte(raw), &d); err != nil {
		return err
	}
	if err := f(&title, &d); err != nil {
		return err
	}
	b, _ := json.Marshal(d)
	q, args := fix(`UPDATE series SET title=$2, data=$3, updated_at=now() WHERE id=$1`, []any{id, title, string(b)})
	if _, err := tx.ExecContext(ctx, q, args...); err != nil {
		return err
	}
	return tx.Commit()
}

// ---------------------------------------------------------------- what earlier episodes contain

// told is one episode that exists as a video.
type told struct {
	N     int
	ID    string
	Title string
	Lines []string
	Skill string
	State json.RawMessage
}

func (t told) text() string { return strings.Join(t.Lines, " ") }

// episodesOf lists the videos of a series in order. Deleted videos are left out.
func (a *App) episodesOf(ctx context.Context, id string) ([]told, error) {
	rows, err := a.db.Query(ctx, `SELECT e.n,p.id,p.title,p.state FROM episodes e JOIN projects p ON p.id=e.project_id WHERE e.series_id=$1 AND p.deleted_at IS NULL ORDER BY e.n`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []told
	for rows.Next() {
		var t told
		if err := rows.Scan(&t.N, &t.ID, &t.Title, &t.State); err != nil {
			return nil, err
		}
		var st struct {
			Script struct{ Sentences []struct{ Text string } }
			Scenes []struct{ Skill string }
		}
		json.Unmarshal(t.State, &st)
		for _, s := range st.Script.Sentences {
			if s.Text = strings.TrimSpace(s.Text); s.Text != "" {
				t.Lines = append(t.Lines, s.Text)
			}
		}
		if len(st.Scenes) > 0 {
			t.Skill = st.Scenes[0].Skill
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func wordsHash(l []string) string {
	x := sha1.Sum([]byte(strings.Join(l, "\n")))
	return hex.EncodeToString(x[:])[:16]
}

// gist shortens a long narration to its beginning and its end, where a story is set up and left open.
func gist(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n/3]) + " (…) " + string(r[len(r)-n*2/3:])
}

func heard(l []told, before int) string {
	var sb strings.Builder
	for i, t := range l {
		if t.N >= before || len(t.Lines) == 0 {
			continue
		}
		n := 1800
		if i == len(l)-1 || l[i+1].N >= before {
			n = 6000
		}
		fmt.Fprintf(&sb, "Episode %d, %q: %s\n", t.N, t.Title, gist(t.text(), n))
	}
	return sb.String()
}

// inSeries is everything a video needs to know about the series it belongs to.
type inSeries struct {
	ID, Title string
	N         int
	D         seriesData
	Told      []told
}

// seriesOf returns nil for a video that is not part of a series.
func (a *App) seriesOf(ctx context.Context, user, pid string) *inSeries {
	if pid == "" {
		return nil
	}
	s := &inSeries{}
	if a.db.QueryRow(ctx, `SELECT s.id,e.n FROM episodes e JOIN series s ON s.id=e.series_id WHERE e.project_id=$1 AND s.user_id=$2`, pid, user).Scan(&s.ID, &s.N) != nil {
		return nil
	}
	var err error
	if s.Title, s.D, err = a.loadSeries(ctx, user, s.ID); err != nil {
		return nil
	}
	if s.Told, err = a.episodesOf(ctx, s.ID); err != nil {
		return nil
	}
	return s
}

// before is the newest episode with a script that comes before this one.
func (s *inSeries) before() *told {
	var out *told
	for i := range s.Told {
		if s.Told[i].N < s.N && len(s.Told[i].Lines) > 0 {
			out = &s.Told[i]
		}
	}
	return out
}

func (s *inSeries) after() *told {
	for i := range s.Told {
		if s.Told[i].N == s.N+1 && len(s.Told[i].Lines) > 0 {
			return &s.Told[i]
		}
	}
	return nil
}

const kindStory = "One story that continues. Every episode moves it on, makes it harder or turns it around, and breaks off at the moment people most want to know more."
const kindDaily = "The same people and the same subject, with a new small problem in every episode. Each episode solves its own problem, and then its last seconds show the problem of the next one."

func kindLine(k string) string {
	if k == "daily" {
		return kindDaily
	}
	return kindStory
}

func castLines(l []member) string {
	var sb strings.Builder
	for _, m := range l {
		fmt.Fprintf(&sb, "- %s (%s): %s\n", m.Name, orDefault(m.Role, "recurring"), m.Design)
	}
	return orDefault(sb.String(), "(nobody recurring)\n")
}

func outline(d seriesData, at int) string {
	var sb strings.Builder
	for i, e := range d.Episodes {
		if i+1 < at-1 || i+1 > at+2 { // the neighbours in full, the rest by name
			fmt.Fprintf(&sb, "%d. %s\n", i+1, e.Title)
			continue
		}
		fmt.Fprintf(&sb, "%d. %s. Opens: %s Happens: %s Solves: %s Leaves open: %s\n", i+1, e.Title, e.Opens, clip(e.Happens, 500), e.Solves, e.Leaves)
	}
	return sb.String()
}

// forScript tells the writer how this episode continues the one before and leads into the next.
// castForVoice helps the director give the people of a series the same way of speaking in every episode.
func (s *inSeries) castForVoice() string {
	b, _ := json.Marshal(s.D.Cast)
	return fmt.Sprintf("This is episode %d of the series %q. Its people: %s\n", s.N, s.Title, b)
}

func (s *inSeries) forScript() string {
	var sb strings.Builder
	total := max(len(s.D.Episodes), s.N)
	fmt.Fprintf(&sb, `THIS IS EPISODE %d OF %d in the series %q. The topic above is the plan for this episode only.
Kind of series: %s
What carries the whole series: %s
Where: %s
The same people in every episode. Use these names, and never contradict what is known about them:
%s
The plan of the series:
%s`, s.N, total, s.Title, kindLine(s.D.Kind), s.D.Main, s.D.World, castLines(s.D.Cast), outline(s.D, s.N))
	prev := s.before()
	if prev != nil {
		fmt.Fprintf(&sb, "\nWHAT PEOPLE HAVE ALREADY HEARD, word for word. Where it differs from the plan, this is what is true:\n%s\nThe last lines they heard: %q\n", heard(s.Told, s.N), strings.Join(prev.Lines[max(0, len(prev.Lines)-3):], " "))
	}
	sb.WriteString("\nRULES FOR THIS EPISODE. They win over any general instruction about hooks, endings and loops.\n")
	sb.WriteString("- \"title\" names this episode only, without its number and without the name of the series.\n")
	if prev != nil {
		sb.WriteString(`- The first sentence answers, or reacts to, what the last episode left open. All 10 hooks do this, each in a different way.
- No greeting, no "last time", no "in this episode", no recap. Somebody who missed the earlier episodes must still understand: name the person and the problem in passing within the first three sentences.
- Do not repeat a joke, an example, a kind of opening or a turn that an earlier episode used.
`)
	} else {
		sb.WriteString("- This is where people meet everyone. Show who they are through what they do, and get to the trouble at once.\n")
	}
	if s.D.Kind == "daily" {
		sb.WriteString("- Solve this episode's own problem before the end, in a way people can use or laugh at.\n")
	}
	if next := s.after(); next != nil {
		fmt.Fprintf(&sb, "- The next episode is already written and starts with %q. The end of this episode must lead straight into that line.\n", next.Lines[0])
	}
	if s.N < total {
		fmt.Fprintf(&sb, `- The end of the episode opens the next one with something concrete: a line somebody says, a thing that is found, a call, a door. Never a vague "but there is more". Planned: %q. Do not answer it.
- The very last sentence is one short, natural line that says to watch for episode %d, in the language of the narration. It may carry the call to action. Leave "loop_ending" empty.
`, s.D.Episodes[s.N-1].Leaves, s.N+1)
	} else {
		sb.WriteString("- This is the last episode. Answer the question that carries the series, close what is still open, and let the end touch the very first scene. Do not promise another episode.\n")
	}
	return sb.String()
}

// look is what the drawings must keep: the colours and the style of the first episode, and everyone who appeared so far.
func (s *inSeries) look() (palette []string, cast []member, skill string) {
	cast = slices.Clone(s.D.Cast)
	for _, t := range s.Told {
		if t.N >= s.N {
			break
		}
		var st struct {
			Look struct {
				Palette []string
				Cast    []member
			}
		}
		json.Unmarshal(t.State, &st)
		if len(palette) == 0 {
			palette = st.Look.Palette
		}
		cast = append(cast, st.Look.Cast...)
		if skill == "" {
			skill = t.Skill
		}
	}
	return palette, cleanCast(cast), skill
}

func (s *inSeries) forScenes() string {
	palette, cast, skill := s.look()
	var sb strings.Builder
	fmt.Fprintf(&sb, `

THIS IS EPISODE %d OF %d in the series %q. People must recognise it at once.
The recurring cast. Whoever appears keeps this name and this design word for word, in "look.cast" and in every "shot":
%sIn "look.cast" also describe newcomers who appear in more than one scene.
The home of the series: %s "look.world" says where this episode takes place. A place that returns looks the same as before.
`, s.N, max(len(s.D.Episodes), s.N), s.Title, castLines(cast), s.D.World)
	if len(palette) > 0 {
		fmt.Fprintf(&sb, "The colours are decided. \"look.palette\" is exactly: %s\n", strings.Join(palette, ", "))
	}
	if skill != "" {
		fmt.Fprintf(&sb, "The earlier episodes are drawn in the style %s. Keep it whenever it is in the list above.\n", skill)
	}
	if prev := s.before(); prev != nil {
		var st struct{ Scenes []map[string]any }
		json.Unmarshal(prev.State, &st)
		if n := len(st.Scenes); n > 0 {
			fmt.Fprintf(&sb, "The last scene of the episode before showed: %s\nThe first scene here picks up from that picture: the same people, clothes, objects and light, one moment later or from another angle.\n", clip(sceneShot(st.Scenes[n-1]), 700))
		}
	}
	if s.N < len(s.D.Episodes) {
		sb.WriteString("The last scene shows the thing that the narration leaves open, and holds on it. It does not pay it off.\n")
	}
	return sb.String()
}

// keepLook puts the series' own colours and people back, whatever the AI made of them.
func (s *inSeries) keepLook(look fiber.Map) fiber.Map {
	palette, cast, _ := s.look()
	if len(palette) > 0 {
		look["palette"] = palette
	}
	out := []fiber.Map{}
	for _, m := range cast {
		out = append(out, fiber.Map{"name": m.Name, "design": m.Design})
	}
	for _, m := range look["cast"].([]fiber.Map) {
		n, _ := m["name"].(string)
		if !slices.ContainsFunc(cast, func(x member) bool { return strings.EqualFold(x.Name, n) }) && len(out) < 12 {
			out = append(out, m)
		}
	}
	look["cast"] = out
	return look
}

var frames = map[string][2]int{"9:16": {1080, 1920}, "16:9": {1920, 1080}, "1:1": {1080, 1080}, "4:5": {1080, 1350}} // the same as in worker.py

// castOn lists who of the cast a shot mentions.
func castOn(look json.RawMessage, shot string) (l []string) {
	var x struct{ Cast []struct{ Name string } }
	json.Unmarshal(look, &x)
	shot = strings.ToLower(shot)
	for _, c := range x.Cast {
		if c.Name != "" && strings.Contains(shot, strings.ToLower(c.Name)) {
			l = append(l, c.Name)
		}
	}
	return
}

// earlierScene finds finished animation from an earlier episode that shows more of this scene's people than `have` of them.
func (a *App) earlierScene(ctx context.Context, pid string, p renderIn, n, have int) (code string, ep int) {
	rows, err := a.db.Query(ctx, `SELECT o.n,o.project_id,(SELECT payload FROM jobs WHERE project_id=o.project_id AND type='render_video' AND status='done' ORDER BY updated_at DESC LIMIT 1)
	  FROM episodes e JOIN episodes o ON o.series_id=e.series_id AND o.n<e.n WHERE e.project_id=$1 ORDER BY o.n`, pid)
	if err != nil {
		return "", 0
	}
	type old struct {
		n   int
		pid string
		raw json.RawMessage
	}
	var all []old
	for rows.Next() {
		var o old
		if rows.Scan(&o.n, &o.pid, &o.raw) == nil && o.raw != nil {
			all = append(all, o)
		}
	}
	rows.Close()
	mine := castOn(p.Look, p.Scenes[n].Shot)
	best := have
	if len(mine) == 0 && n == 0 && have == 0 {
		best = -1 // nobody recurring is in the opening scene: any earlier scene still shows the look
	}
	for _, o := range all {
		var q renderIn
		if json.Unmarshal(o.raw, &q) != nil {
			continue
		}
		var shape struct{ Aspect string }
		json.Unmarshal(o.raw, &shape)
		f, ok := frames[shape.Aspect]
		if !ok {
			continue
		}
		for i := range q.Scenes {
			if q.Scenes[i].Skill != p.Scenes[n].Skill {
				continue
			}
			score := 0
			for _, c := range castOn(p.Look, q.Scenes[i].Shot) {
				if contains(mine, c) {
					score++
				}
			}
			if score <= best {
				continue
			}
			var got string
			if a.db.QueryRow(ctx, `SELECT code FROM scenes WHERE project_id=$1 AND key=$2`, o.pid, q.sceneKey(i, f[0], f[1])).Scan(&got) == nil && got != "" {
				code, ep, best = got, o.n, score
			}
		}
	}
	return code, ep
}

// ---------------------------------------------------------------- planning

const seriesSystem = `You are the head writer of short animated series that people follow from episode to episode. You plan stories in which every episode is worth watching alone and impossible to stop after.
Rules: no fabricated statistics, quotes or news about real people. No misleading clickbait. When the topic is factual, use true facts only and carry the series with questions; when it is a story, it is fiction with believable people. Reply with ONE JSON object and nothing else.`

func (a *App) planSeries(id, user string) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()
	fail := func(msg string) {
		a.editSeries(context.Background(), user, id, func(_ *string, d *seriesData) error { d.Status, d.Error = "failed", msg; return nil })
	}
	defer func() {
		if r := recover(); r != nil {
			log.Printf("series %s panic: %v", id, r)
			fail("Something went wrong while planning. Try again.")
		}
	}()
	if err := a.writePlan(ctx, id, user); err != nil {
		var fe *fiber.Error
		if !errors.As(err, &fe) {
			log.Printf("series %s: %v", id, err)
			err = errors.New("Something went wrong while planning. Try again.")
		}
		fail(err.Error())
	}
}

func (a *App) writePlan(ctx context.Context, id, user string) error {
	title, d, err := a.loadSeries(ctx, user, id)
	if err != nil {
		return err
	}
	all, err := a.episodesOf(ctx, id)
	if err != nil {
		return err
	}
	topic := d.Topic
	if d.URL != "" {
		raw, _ := json.Marshal(map[string]string{"text": d.Topic, "url": d.URL})
		if topic, err = a.topicText(ctx, raw); err != nil {
			return err
		}
	}
	from, count := d.Ask.From, d.Ask.Count
	last := from + count - 1
	state := a.newState(ctx, user, d.Start)
	cfg, _ := state["config"].(map[string]any)
	brand, _ := json.Marshal(state["brand"])
	fresh := len(d.Episodes) == 0 // nothing planned yet, so the title and the people are decided now
	var sb strings.Builder
	fmt.Fprintf(&sb, `The series is about:
%s

Kind of series: %s
Type: %v | Language: %s | Audience: %s | Tone: %s | Platform: %s | Each episode: %s seconds
Brand kit (may be empty): %s
Wish of the person (may be empty): %s
`, topic, kindLine(d.Kind), state["type"], cfgStr(cfg, "language", "English"), cfgStr(cfg, "audience", "general"), cfgStr(cfg, "tone", "friendly"), cfgStr(cfg, "platform", "TikTok, Reels and Shorts"), cfgStr(cfg, "duration", "30"), brand, d.Ask.Note)
	if !fresh {
		fmt.Fprintf(&sb, "\nThe series is called %q. What carries it: %s\nWhere: %s\nThe people:\n%s", title, d.Main, d.World, castLines(d.Cast))
		sb.WriteString("The episodes that stay as they are:\n")
		for i, e := range d.Episodes[:min(from-1, len(d.Episodes))] {
			fmt.Fprintf(&sb, "%d. %s. Solves: %s Leaves open: %s\n", i+1, e.Title, e.Solves, e.Leaves)
		}
	} else if from > 1 {
		sb.WriteString("\nEpisode 1 exists already, and the person wants it continued. Take its people, places and tone exactly as they are.\n")
		if len(all) > 0 {
			var st struct{ Look json.RawMessage }
			json.Unmarshal(all[0].State, &st)
			if len(st.Look) > 0 {
				look, _ := json.Marshal(cleanLook(st.Look))
				fmt.Fprintf(&sb, "How it looks: %s\n", look)
			}
		}
	}
	if h := heard(all, from); h != "" {
		fmt.Fprintf(&sb, "\nWhat people have already heard, word for word. Where it differs from the plan, this is what is true:\n%s", h)
	}
	fmt.Fprintf(&sb, "\nPLAN EPISODES %d TO %d of the series, %d in all.\n", from, last, count)
	if d.Kind == "daily" {
		sb.WriteString(`- Every episode has its own small, recognisable problem, and solves it. No two episodes use the same kind of problem, place or joke.
- "leaves": in the last seconds the problem of the next episode shows itself as something concrete (an object, a message, a person at the door). The next episode "opens" on exactly that thing.
- Let something grow across the episodes too: a relationship, a skill, a running joke that changes.
`)
	} else {
		sb.WriteString(`- Together they are one story: the start, complications that each change what we thought, the discovery, and an ending. Spread these over the episodes, so that something irreversible happens in each one.
- "leaves": every episode breaks off on something concrete that somebody says, finds or sees. The next episode "opens" with the direct answer or reaction to it, and that answer brings a new trouble.
- Plant early what pays off late. No coincidence may solve the main problem.
`)
	}
	fmt.Fprintf(&sb, `- Episode %d answers the question that carries the series and closes what is open. Its "leaves" may be a small wink, or "".
- What happens in one episode must fit its length: about %s seconds of narration, one place or two, one clear turn.
- Facts, names, amounts and places stay the same from one episode to the next.
- It is all animated. Plan things that can be SEEN: actions, objects, faces, not thoughts.
`, last, cfgStr(cfg, "duration", "30"))
	shape := `"episodes":[{"title":"a short title","opens":"the first moment, and what it answers","happens":"3 to 5 concrete things in order, up to 80 words","solves":"what is settled by the end","leaves":"the exact thing that is left open"}]`
	if fresh {
		sb.WriteString(`Also decide, once for the whole series:
- "title": the name of the series, up to 6 words. "main": the one question that carries it.
- "world": where it lives (place, time, light), so that it can be drawn the same way every time.
- "cast": the 1 to 4 who return. "design" describes exactly how each one is drawn (shape, proportions, colours, hair, one outfit that never changes, one object they are known by). Use distinct first names.
`)
		shape = `"title":"...","main":"...","world":"...","cast":[{"name":"...","role":"...","design":"..."}],` + shape
	} else {
		sb.WriteString("\"cast\" lists only people who are new and will return, or [].\n")
		shape = `"cast":[{"name":"...","role":"...","design":"..."}],` + shape
	}
	fmt.Fprintf(&sb, "Write everything a person reads in the language of the narration, and \"design\" and \"world\" in English.\n\nJSON shape:\n{%s}", shape)

	type plan struct {
		Title, Main, World string
		Cast               []member
		Episodes           []episode
	}
	var out plan
	ask := sb.String()
	for try := 0; ; try++ {
		out = plan{}
		if _, err := a.askJSON(ctx, user, seriesSystem, ask, &out); err != nil {
			return err
		}
		good := []episode{}
		for _, e := range out.Episodes {
			if e = e.clean(); e.Title != "" && e.Happens != "" {
				good = append(good, e)
			}
		}
		if out.Episodes = good; len(good) >= count {
			out.Episodes = good[:count]
			break
		}
		if try == 1 {
			return fiber.NewError(502, "The AI writer did not plan every episode. Try again, or ask for fewer.")
		}
		ask += fmt.Sprintf("\n\nYour last answer had %d usable episodes. Plan all %d, each with a title and what happens.", len(good), count)
	}
	return a.editSeries(ctx, user, id, func(t *string, d *seriesData) error {
		if fresh {
			*t = orDefault(cleanTitle(out.Title), *t)
			d.Main, d.World = clip(strings.TrimSpace(out.Main), 500), clip(strings.TrimSpace(out.World), 800)
			if from > 1 && len(all) > 0 { // the video that is continued becomes episode 1, with its people as they were drawn
				var st struct{ Look struct{ Cast []member } }
				json.Unmarshal(all[0].State, &st)
				d.Cast = append(d.Cast, st.Look.Cast...)
				d.Episodes = []episode{episode{Title: all[0].Title, Happens: gist(all[0].text(), 1200)}.clean()}
			}
		}
		roles := d.Cast
		d.Cast = cleanCast(append(d.Cast, out.Cast...))
		for i, m := range d.Cast { // people who were only drawn so far get the role the plan gives them
			if m.Role == "" && len(roles) > i {
				for _, x := range out.Cast {
					if strings.EqualFold(strings.TrimSpace(x.Name), m.Name) {
						d.Cast[i].Role = clip(strings.TrimSpace(x.Role), 200)
					}
				}
			}
		}
		d.Episodes = append(d.Episodes[:min(from-1, len(d.Episodes))], out.Episodes...)
		d.Status, d.Error = "ready", ""
		return nil
	})
}

// recoverSeries runs at start-up: a plan that was being written is offered again, and a series that makes itself carries on.
func (a *App) recoverSeries(ctx context.Context) {
	a.db.Exec(ctx, `UPDATE series SET data=json_set(data,'$.status','failed','$.error','Reelforge was closed while it planned this. Try again.') WHERE data->>'$.status'='planning'`)
	rows, err := a.db.Query(ctx, `SELECT id,user_id FROM series WHERE data->>'$.auto'=1`)
	if err != nil {
		return
	}
	var all [][2]string
	for rows.Next() {
		var x [2]string
		if rows.Scan(&x[0], &x[1]) == nil {
			all = append(all, x)
		}
	}
	rows.Close()
	for _, x := range all {
		a.carryOn(ctx, x[1], x[0], false)
	}
}

// ---------------------------------------------------------------- making episodes

// openEpisode returns the video of an episode, and makes it when there is none yet. It takes the voice, subtitles, length
// and styles from the episode before, so a change made once is kept from then on.
func (a *App) openEpisode(ctx context.Context, user, id string, n int) (string, error) {
	title, d, err := a.loadSeries(ctx, user, id)
	if err != nil {
		return "", err
	}
	if n < 1 || n > len(d.Episodes) {
		return "", fiber.NewError(404, "That episode is not planned yet.")
	}
	all, err := a.episodesOf(ctx, id)
	if err != nil {
		return "", err
	}
	var prev *told
	for i := range all {
		if all[i].N == n {
			return all[i].ID, nil
		}
		if all[i].N < n {
			prev = &all[i]
		}
	}
	if n > 1 && (prev == nil || prev.N != n-1 || len(prev.Lines) == 0) {
		return "", fiber.NewError(409, fmt.Sprintf("Write episode %d first, so that episode %d can continue from it.", n-1, n))
	}
	from := map[string]any{}
	for k, v := range d.Start {
		from[k] = v
	}
	if prev != nil {
		var st map[string]any
		json.Unmarshal(prev.State, &st)
		for _, k := range []string{"type", "config", "audio", "subtitles", "brand", "styles"} {
			if v, ok := st[k]; ok {
				from[k] = v
			}
		}
	}
	e := d.Episodes[n-1]
	var text []string
	for _, x := range [][2]string{{"", e.Title}, {"Opens: ", e.Opens}, {"What happens: ", e.Happens}, {"Solves: ", e.Solves}, {"Leaves open: ", e.Leaves}} {
		if x[1] != "" {
			text = append(text, x[0]+x[1])
		}
	}
	from["topic"] = map[string]any{"mode": "idea", "text": strings.Join(text, "\n")}
	state, _ := json.Marshal(a.newState(ctx, user, from))
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var pid string
	// another window may have opened the same episode a moment ago
	if tx.QueryRowContext(ctx, `SELECT p.id FROM episodes e JOIN projects p ON p.id=e.project_id WHERE e.series_id=?1 AND e.n=?2 AND p.deleted_at IS NULL`, id, n).Scan(&pid) == nil {
		return pid, nil
	}
	if err := tx.QueryRowContext(ctx, `INSERT INTO projects(user_id,title,state) VALUES(?1,?2,?3) RETURNING id`, user, orDefault(e.Title, clip(title, 100)), string(state)).Scan(&pid); err != nil {
		return "", err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO project_versions(project_id,rev,label,state) VALUES(?1,1,'Created',?2)`, pid, string(state)); err != nil {
		return "", err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO episodes(series_id,n,project_id) VALUES(?1,?2,?3) ON CONFLICT(series_id,n) DO UPDATE SET project_id=excluded.project_id`, id, n, pid); err != nil {
		return "", err
	}
	return pid, tx.Commit()
}

// makeEpisode starts whatever an episode still needs: everything, or only the drawing when the scenes are planned.
func (a *App) makeEpisode(ctx context.Context, user, id string, n int) (pid string, err error) {
	if pid, err = a.openEpisode(ctx, user, id, n); err != nil {
		return "", err
	}
	var scenes int
	a.db.QueryRow(ctx, `SELECT COALESCE(json_array_length(state,'$.scenes'),0) FROM projects WHERE id=$1`, pid).Scan(&scenes)
	if scenes > 0 {
		_, err = a.beginRender(ctx, user, pid, "", "")
	} else {
		_, err = a.beginMake(ctx, user, pid)
	}
	return pid, err
}

// carryOn makes the next episode of a series that makes itself, one at a time. After an episode that failed or was stopped
// it waits, unless the person just asked for it.
func (a *App) carryOn(ctx context.Context, user, id string, asked bool) error {
	_, d, err := a.loadSeries(ctx, user, id)
	if err != nil || !d.Auto || d.Status != "ready" {
		return err
	}
	for n := 1; n <= len(d.Episodes); n++ {
		var last *string
		var done int
		a.db.QueryRow(ctx, `SELECT (SELECT status FROM jobs WHERE project_id=p.id AND type IN ('make','render_video') ORDER BY created_at DESC LIMIT 1),
		  (SELECT count(*) FROM jobs WHERE project_id=p.id AND type='render_video' AND status='done')
		  FROM episodes e JOIN projects p ON p.id=e.project_id WHERE e.series_id=$1 AND e.n=$2 AND p.deleted_at IS NULL`, id, n).Scan(&last, &done)
		if last != nil && (*last == "queued" || *last == "running") {
			return nil
		}
		if done > 0 {
			continue
		}
		if last != nil && !asked {
			return nil
		}
		_, err := a.makeEpisode(ctx, user, id, n)
		return err
	}
	return a.editSeries(ctx, user, id, func(_ *string, d *seriesData) error { d.Auto = false; return nil })
}

// afterVideo runs when a video is finished.
func (a *App) afterVideo(job string) {
	ctx := context.Background()
	var id, user string
	if a.db.QueryRow(ctx, `SELECT s.id,s.user_id FROM jobs j JOIN episodes e ON e.project_id=j.project_id JOIN series s ON s.id=e.series_id WHERE j.id=$1 AND j.type='render_video'`, job).Scan(&id, &user) != nil {
		return
	}
	if err := a.carryOn(ctx, user, id, false); err != nil {
		log.Printf("series %s did not carry on: %v", id, err)
	}
}

// ---------------------------------------------------------------- requests

func (a *App) listSeries(c *fiber.Ctx) error {
	rows, err := a.db.Query(c.Context(), `SELECT s.id,s.title,s.data->>'$.status',COALESCE(json_array_length(s.data,'$.episodes'),0),s.updated_at,
	  (SELECT count(*) FROM episodes e JOIN projects p ON p.id=e.project_id WHERE e.series_id=s.id AND p.deleted_at IS NULL AND EXISTS (SELECT 1 FROM jobs WHERE project_id=p.id AND type='render_video' AND status='done')),
	  (SELECT j.result->>'$.poster' FROM episodes e JOIN projects p ON p.id=e.project_id JOIN jobs j ON j.project_id=p.id WHERE e.series_id=s.id AND p.deleted_at IS NULL AND j.type='render_video' AND j.status='done' ORDER BY e.n, j.updated_at DESC LIMIT 1)
	  FROM series s WHERE s.user_id=$1 ORDER BY s.updated_at DESC`, uid(c))
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []fiber.Map{}
	for rows.Next() {
		var id, title, status, up string
		var total, made int
		var poster *string
		if err := rows.Scan(&id, &title, &status, &total, &up, &made, &poster); err != nil {
			return err
		}
		out = append(out, fiber.Map{"id": id, "title": title, "status": status, "episodes": total, "made": made, "updatedAt": up, "poster": poster})
	}
	return c.JSON(out)
}

func checkCount(n, have int) error {
	if n < 1 || n > maxAtOnce {
		return fiber.NewError(400, fmt.Sprintf("Plan 1 to %d episodes at a time.", maxAtOnce))
	}
	if have+n > maxEpisodes {
		return fiber.NewError(400, fmt.Sprintf("A series can have up to %d episodes.", maxEpisodes))
	}
	return nil
}

// createSeries starts a series from a topic, or from a video that is already written.
func (a *App) createSeries(c *fiber.Ctx) error {
	var in struct {
		Topic    struct{ Text, URL string }
		Kind     string
		Episodes int
		Start    map[string]any
		Video    string
		Note     string
	}
	if json.Unmarshal(c.Body(), &in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	user, ctx := uid(c), c.Context()
	if err := checkCount(in.Episodes, 0); err != nil {
		return err
	}
	if _, err := a.loadConn(ctx, user, ""); err != nil {
		return err
	}
	d := seriesData{Kind: "story", Topic: clip(strings.TrimSpace(in.Topic.Text), 8000), URL: strings.TrimSpace(in.Topic.URL), Status: "planning", Cast: []member{}, Episodes: []episode{}, Start: map[string]any{},
		Ask: planAsk{From: 1, Count: in.Episodes, Note: clip(strings.TrimSpace(in.Note), 2000)}}
	if in.Kind == "daily" {
		d.Kind = "daily"
	}
	title := clip(strings.SplitN(orDefault(d.Topic, d.URL), "\n", 2)[0], 70)
	if in.Video != "" {
		var raw json.RawMessage
		var taken int
		if a.db.QueryRow(ctx, `SELECT title,state,(SELECT count(*) FROM episodes WHERE project_id=projects.id) FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, in.Video, user).Scan(&title, &raw, &taken) != nil {
			return fiber.NewError(404, notFound)
		}
		if taken > 0 {
			return fiber.NewError(409, "This video is already part of a series.")
		}
		var st map[string]any
		json.Unmarshal(raw, &st)
		script, _ := st["script"].(map[string]any)
		if l, _ := script["sentences"].([]any); len(l) == 0 {
			return fiber.NewError(400, "Write the script of this video first, so there is something to continue.")
		}
		topic, _ := st["topic"].(map[string]any)
		words, _ := topic["text"].(string)
		d.Topic = orDefault(clip(strings.TrimSpace(words), 8000), title)
		d.Ask.From = 2
		for _, k := range []string{"type", "config", "audio", "subtitles", "brand", "styles"} {
			if v, ok := st[k]; ok {
				d.Start[k] = v
			}
		}
	} else {
		if d.Topic == "" && d.URL == "" {
			return fiber.NewError(400, "Say what the series is about first.")
		}
		for _, k := range []string{"type", "config", "audio", "subtitles", "brand", "styles"} {
			if v, ok := in.Start[k]; ok {
				d.Start[k] = v
			}
		}
	}
	b, _ := json.Marshal(d)
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id string
	if err := tx.QueryRowContext(ctx, `INSERT INTO series(user_id,title,data) VALUES(?1,?2,?3) RETURNING id`, user, title, string(b)).Scan(&id); err != nil {
		return err
	}
	if in.Video != "" {
		if _, err := tx.ExecContext(ctx, `INSERT INTO episodes(series_id,n,project_id) VALUES(?1,1,?2)`, id, in.Video); err != nil {
			return fiber.NewError(409, "This video is already part of a series.")
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	go a.planSeries(id, user)
	return c.JSON(fiber.Map{"id": id})
}

func (a *App) getSeries(c *fiber.Ctx) error {
	id, user, ctx := c.Params("id"), uid(c), c.Context()
	title, d, err := a.loadSeries(ctx, user, id)
	if err != nil {
		return err
	}
	all, err := a.episodesOf(ctx, id)
	if err != nil {
		return err
	}
	videos, err := a.videoRows(ctx, `p.user_id=$1 AND p.deleted_at IS NULL AND e.series_id=$2 ORDER BY e.n`, user, id)
	if err != nil {
		return err
	}
	list := []fiber.Map{}
	for i := range d.Episodes {
		list = append(list, fiber.Map{"n": i + 1, "plan": d.Episodes[i]})
	}
	for i, t := range all {
		if t.N > len(list) { // the plan of a video that is being continued is not there yet
			list = append(list, fiber.Map{"n": t.N, "plan": episode{Title: t.Title}})
		}
		m := list[t.N-1]
		for _, v := range videos {
			if v["id"] == t.ID {
				m["video"] = v
			}
		}
		// written from an older version of the episode before
		var st struct{ Script struct{ After string } }
		json.Unmarshal(t.State, &st)
		m["behind"] = st.Script.After != "" && i > 0 && all[i-1].N == t.N-1 && len(all[i-1].Lines) > 0 && st.Script.After != wordsHash(all[i-1].Lines)
	}
	return c.JSON(fiber.Map{"id": id, "title": title, "kind": d.Kind, "topic": d.Topic, "main": d.Main, "world": d.World, "cast": d.Cast, "status": d.Status, "error": d.Error, "auto": d.Auto, "asked": d.Ask, "episodes": list})
}

// patchSeries changes the parts of the plan that are sent. Episodes that already exist as videos are changed in the editor.
func (a *App) patchSeries(c *fiber.Ctx) error {
	var in struct {
		Title, Main, World *string
		Cast               []member
		Episode            *struct {
			N int
			episode
		}
		Remove int
	}
	if json.Unmarshal(c.Body(), &in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	id, user := c.Params("id"), uid(c)
	var last int
	a.db.QueryRow(c.Context(), `SELECT COALESCE(max(e.n),0) FROM episodes e JOIN projects p ON p.id=e.project_id WHERE e.series_id=$1 AND p.deleted_at IS NULL`, id).Scan(&last)
	err := a.editSeries(c.Context(), user, id, func(title *string, d *seriesData) error {
		if d.Status == "planning" {
			return fiber.NewError(409, "The series is still being planned.")
		}
		if in.Title != nil {
			if *title = cleanTitle(*in.Title); *title == "" {
				return fiber.NewError(400, "Give it a name.")
			}
		}
		if in.Main != nil {
			d.Main = clip(strings.TrimSpace(*in.Main), 500)
		}
		if in.World != nil {
			d.World = clip(strings.TrimSpace(*in.World), 800)
		}
		if in.Cast != nil {
			d.Cast = cleanCast(in.Cast)
		}
		if e := in.Episode; e != nil {
			if e.N < 1 || e.N > len(d.Episodes) {
				return fiber.NewError(404, "That episode is not planned yet.")
			}
			if e.N <= last {
				return fiber.NewError(409, "This episode has started. Change it in its own video.")
			}
			if d.Episodes[e.N-1] = e.episode.clean(); d.Episodes[e.N-1].Title == "" || d.Episodes[e.N-1].Happens == "" {
				return fiber.NewError(400, "Give the episode a title, and say what happens.")
			}
		}
		if n := in.Remove; n != 0 {
			if n <= last || n > len(d.Episodes) {
				return fiber.NewError(409, "Only an episode that has not started can be removed from the plan.")
			}
			d.Episodes = slices.Delete(d.Episodes, n-1, n)
		}
		return nil
	})
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"ok": true})
}

// replanSeries plans more episodes, plans the ones that have not started again, or repeats a plan that failed.
func (a *App) replanSeries(c *fiber.Ctx) error {
	var in struct {
		More int
		Note string
	}
	if len(c.Body()) > 0 && json.Unmarshal(c.Body(), &in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	id, user := c.Params("id"), uid(c)
	if _, err := a.loadConn(c.Context(), user, ""); err != nil {
		return err
	}
	var last int
	a.db.QueryRow(c.Context(), `SELECT COALESCE(max(e.n),0) FROM episodes e JOIN projects p ON p.id=e.project_id WHERE e.series_id=$1 AND p.deleted_at IS NULL`, id).Scan(&last)
	err := a.editSeries(c.Context(), user, id, func(_ *string, d *seriesData) error {
		have := len(d.Episodes)
		switch {
		case d.Status == "planning":
			return fiber.NewError(409, "The series is still being planned.")
		case in.More > 0:
			if have == 0 {
				return fiber.NewError(409, "Plan the series first.")
			}
			if err := checkCount(in.More, have); err != nil {
				return err
			}
			d.Ask = planAsk{From: have + 1, Count: in.More, Note: clip(strings.TrimSpace(in.Note), 2000)}
		case d.Status == "failed": // the same again
		case have > last:
			if have-last > maxAtOnce {
				have = last + maxAtOnce
			}
			d.Ask = planAsk{From: last + 1, Count: have - last, Note: clip(strings.TrimSpace(in.Note), 2000)}
		default:
			return fiber.NewError(409, "Every planned episode has started. Add more episodes instead.")
		}
		d.Status, d.Error = "planning", ""
		return nil
	})
	if err != nil {
		return err
	}
	go a.planSeries(id, user)
	return c.JSON(fiber.Map{"ok": true})
}

func (a *App) startEpisode(c *fiber.Ctx) error {
	var in struct {
		N    int
		Make bool
	}
	if json.Unmarshal(c.Body(), &in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	f := a.openEpisode
	if in.Make {
		f = a.makeEpisode
	}
	pid, err := f(c.Context(), uid(c), c.Params("id"), in.N)
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"id": pid})
}

func (a *App) autoSeries(c *fiber.Ctx) error {
	var in struct{ On bool }
	if json.Unmarshal(c.Body(), &in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	id, user := c.Params("id"), uid(c)
	set := func(on bool) error {
		return a.editSeries(c.Context(), user, id, func(_ *string, d *seriesData) error {
			if on && d.Status != "ready" {
				return fiber.NewError(409, "Plan the series first.")
			}
			d.Auto = on
			return nil
		})
	}
	if err := set(in.On); err != nil {
		return err
	}
	if in.On {
		if err := a.carryOn(c.Context(), user, id, true); err != nil {
			set(false)
			return err
		}
	}
	return c.JSON(fiber.Map{"ok": true})
}

// deleteSeries removes the plan. The videos stay.
func (a *App) deleteSeries(c *fiber.Ctx) error {
	t, err := a.db.Exec(c.Context(), `DELETE FROM series WHERE id=$1 AND user_id=$2`, c.Params("id"), uid(c))
	if err != nil {
		return err
	}
	if t.RowsAffected() == 0 {
		return fiber.NewError(404, noSeries)
	}
	return c.JSON(fiber.Map{"ok": true})
}
