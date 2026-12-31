package main

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"slices"
	"strings"

	"github.com/gofiber/fiber/v2"
)

/*
The voice director. The AI writer reads the whole script and says how every line should be performed. What it answers is
checked and cut down here to values the voices can follow; worker/voice.py turns those into what each voice really supports.
*/

type direction struct {
	Language    string   `json:"language"`
	Intensity   float64  `json:"intensity"`
	Speed       float64  `json:"speed"` // 0: the usual pace of the feeling
	Pitch       string   `json:"pitch"`
	PauseBefore int      `json:"pause_before_ms"`
	PauseAfter  *int     `json:"pause_after_ms"`
	Expression  string   `json:"expression"`
	Emphasis    []string `json:"emphasis"`
	Delivery    string   `json:"delivery"`
	Target      float64  `json:"target_duration_seconds"`
	By          string   `json:"by"` // ai, or you: a line the person changed is never directed over
	OK          bool     `json:"ok,omitempty"`
}

type directedLine struct {
	N       int    `json:"n"`
	Scene   int    `json:"scene"`
	Speaker string `json:"speaker"`
	Emotion string `json:"emotion"`
	direction
}

var (
	pitches     = []string{"very low", "low", "normal", "high", "very high"}
	expressions = []string{"", "laugh", "sigh", "surprise", "gasp", "wow", "hmm", "question", "whisper"}
	tongues     = []string{"Filipino", "Taglish", "English"}
	voiceModes  = []string{"auto", "assisted", "manual"}
)

// tongue is the short name of a language that the local voices know. The app calls Taglish "Taglish (Tagalog + English)".
func tongue(language string) string {
	l := strings.ToLower(language)
	switch {
	case strings.Contains(l, "taglish"):
		return "Taglish"
	case strings.Contains(l, "filipino"), strings.Contains(l, "tagalog"):
		return "Filipino"
	case strings.HasPrefix(l, "english"):
		return "English"
	}
	return ""
}

func oneOf(l []string, s, d string) string {
	for _, x := range l {
		if strings.EqualFold(x, strings.TrimSpace(s)) {
			return x
		}
	}
	return d
}

func bareWord(s string) string {
	return strings.ToLower(strings.Trim(s, " \t\"'“”‘’.,!?…:;()[]"))
}

func lineText(s map[string]any) string {
	t, _ := s["text"].(string)
	return clip(strings.TrimSpace(t), 600)
}

// tidy keeps a direction inside what sounds natural, whoever wrote it.
func (d direction) tidy(line, language string) direction {
	num := func(f, lo, hi float64) float64 {
		if math.IsNaN(f) {
			return lo
		}
		return math.Round(min(hi, max(lo, f))*100) / 100
	}
	d.Language = oneOf(tongues, d.Language, tongue(language))
	d.Intensity = num(d.Intensity, 0, 1)
	if d.Speed != 0 {
		d.Speed = num(d.Speed, 0.75, 1.3)
	}
	d.Pitch, d.Expression = oneOf(pitches, d.Pitch, "normal"), oneOf(expressions, d.Expression, "")
	d.PauseBefore = min(2000, max(0, d.PauseBefore))
	if d.PauseAfter != nil {
		p := min(3000, max(0, *d.PauseAfter))
		d.PauseAfter = &p
	}
	words, have := strings.Fields(line), map[string]bool{}
	for _, w := range words {
		have[bareWord(w)] = true
	}
	keep := []string{}
	for _, e := range d.Emphasis {
		for _, w := range strings.Fields(e) {
			if b := bareWord(w); b != "" && have[b] && !contains(keep, b) && len(keep) < 4 {
				keep = append(keep, b)
			}
		}
	}
	d.Emphasis, d.Delivery = keep, clip(strings.TrimSpace(d.Delivery), 160)
	if d.Target != 0 { // nobody speaks faster than about 4 words a second, or slower than 1.5, and still sounds natural
		n := float64(len(words))
		d.Target = num(d.Target, n/4+.2, n/1.5+1)
	}
	d.By = oneOf([]string{"ai", "you"}, d.By, "you")
	return d
}

func directionOf(s map[string]any) (direction, bool) {
	raw, ok := s["direct"].(map[string]any)
	if !ok {
		return direction{}, false
	}
	b, _ := json.Marshal(raw)
	d := direction{Intensity: .6}
	return d, json.Unmarshal(b, &d) == nil
}

const directorSystem = `You are a voice director who has recorded hundreds of Filipino storytellers, comedians and dramatic narrators. You read the whole script, understand what each line does to the listener, and say exactly how it must be performed.
You know how Filipinos really talk: casual Taglish, teasing, sudden seriousness, the little pause before a punchline, dragging one word for effect, dropping the voice before a reveal.
Reply with ONE JSON object and nothing else.`

const directorRules = `Direct EVERY line listed under LINES TO DIRECT. For each line:
- "speaker": "Narrator", or the character who says the line. Use a character only when the line itself is spoken by that character. Use the same name every time. Where a line is marked [said by ...], that is the speaker.
- "language": the main language of the line: Filipino, Taglish or English.
- "emotion": one of: %s. Choose what the listener should feel, not what the words name.
- "intensity": 0 to 1. Most lines are 0.4 to 0.6. Save 0.8 and up for the one or two peaks of the story, or nothing stands out.
- "speed": 0.75 to 1.3. Vary it: quicker in lists, excitement and banter, slower for reveals, sadness and numbers that must land.
- "pitch": very low, low, normal, high or very high. Mostly normal.
- "pause_before_ms": 0 to 2000. Usually 0. Use 300 to 900 only before a punchline, a reveal or a change of mood.
- "pause_after_ms": 0 to 3000. 120 to 300 when the thought runs on, 400 to 900 after a hard fact, a question or an ending.
- "expression": "" for most lines. Otherwise one of: laugh, sigh, surprise, gasp, wow, hmm, question, whisper. At most one line in six, and only where a real person would do it.
- "emphasis": 0 to 2 single words from the line that carry the meaning.
- "delivery": how to say it, in up to 12 words, as you would tell an actor.
- "target_duration_seconds": 0, unless the line must fit a moment.
The first line has to stop someone from scrolling. Build up, let it breathe, and pay it off. Neighbouring lines should not all sound the same.`

// directLines asks for the performance of the lines numbered in `want` and returns what came back, checked.
func (a *App) directLines(ctx context.Context, user string, in StoryIn, title string, sents, scenes []map[string]any, want []int, audio map[string]any) (map[int]directedLine, []map[string]string, error) {
	where := map[int]int{}
	var story strings.Builder
	for i, sc := range scenes {
		l, _ := sc["sentences"].([]any)
		for _, v := range l {
			if f, ok := v.(float64); ok {
				where[int(f)] = i + 1
			}
		}
		fmt.Fprintf(&story, "Scene %d: %s\n", i+1, clip(sceneShot(sc), 220))
	}
	var full strings.Builder
	for i, s := range sents {
		fmt.Fprintf(&full, "%d. %s%s\n", i, lineText(s), saidBy(s))
	}
	var look struct {
		Cast []struct{ Name, Design string }
	}
	json.Unmarshal(in.Look, &look)
	cast, _ := json.Marshal(look.Cast)
	var topic struct{ Text string }
	json.Unmarshal(in.Topic, &topic)
	lang := cfgStr(in.Config, "language", "English")
	about := fmt.Sprintf("Video: %s | Type: %s | Language: %s | Audience: %s | Tone: %s | Platform: %s\nTopic: %s\n", title, orDefault(in.Type, "explainer"), lang, cfgStr(in.Config, "audience", "general"),
		cfgStr(in.Config, "tone", "friendly"), cfgStr(in.Config, "platform", "TikTok, Reels and Shorts"), clip(topic.Text, 1500))
	if in.series != nil {
		about += in.series.castForVoice()
	}
	about += fmt.Sprintf("Characters seen in it: %s\n\nWHAT HAPPENS ON SCREEN\n%s\nTHE WHOLE SCRIPT\n%s\n", cast, story.String(), full.String())
	groups := slices.Collect(slices.Chunk(want, planGroup))
	out, people := map[int]directedLine{}, []map[string]string{}
	got := make([]struct {
		Lines []directedLine      `json:"lines"`
		Cast  []map[string]string `json:"cast"`
	}, len(groups))
	ask := func(i int) error {
		var l strings.Builder
		for _, n := range groups[i] {
			fmt.Fprintf(&l, "%d. (scene %d) %s%s\n", n, where[n], lineText(sents[n]), saidBy(sents[n]))
		}
		known := ""
		if i > 0 {
			b, _ := json.Marshal(got[0].Cast)
			known = "\nThe speakers are already chosen. Use these names: " + string(b)
		}
		p := about + "\nLINES TO DIRECT\n" + l.String() + "\n" + fmt.Sprintf(directorRules, strings.Join(emotions, ", ")) + known + `

Also list every speaker in "cast", with "gender" (female or male), "age" (young, adult or old) and "personality" in up to 10 words.` + a.voiceMenu(audio) + `

JSON shape:
{"cast":[{"name":"Narrator","gender":"female","age":"adult","personality":"...","voice":""}],"lines":[{"n":0,"scene":1,"speaker":"Narrator","language":"Taglish","emotion":"conversational","intensity":0.5,"speed":1,"pitch":"normal","pause_before_ms":0,"pause_after_ms":250,"expression":"","emphasis":["word"],"delivery":"...","target_duration_seconds":0}]}`
		note := ""
		if len(groups) > 1 {
			note = fmt.Sprintf("Part %d of %d", i+1, len(groups))
		}
		return a.timed(ctx, "direct", note, 1, func() (Usage, error) { return a.askJSON(ctx, user, directorSystem, p, &got[i]) })
	}
	if err := ask(0); err != nil { // the first part names the speakers, so the others can follow it
		return nil, nil, err
	}
	if err := together(len(groups)-1, func(i int) error { return ask(i + 1) }); err != nil {
		return nil, nil, err
	}
	for i, g := range got {
		for _, p := range g.Cast { // the first part names the speakers; later parts only add newcomers
			if !slices.ContainsFunc(people, func(o map[string]string) bool { return strings.EqualFold(o["name"], p["name"]) }) {
				people = append(people, p)
			}
		}
		for _, l := range g.Lines {
			if !slices.Contains(groups[i], l.N) {
				continue
			}
			l.Emotion, l.Scene, l.Speaker = oneOf(emotions, l.Emotion, "conversational"), where[l.N], speakerName(l.Speaker)
			l.By = "ai"
			l.direction = l.direction.tidy(lineText(sents[l.N]), lang)
			out[l.N] = l
		}
	}
	if len(out) == 0 {
		return nil, nil, fiber.NewError(502, "The voice director answered without any lines. Try again.")
	}
	return out, people, nil
}

func speakerName(s string) string {
	if s = clip(strings.TrimSpace(s), 40); strings.EqualFold(s, "narrator") {
		return ""
	}
	return s
}

func saidBy(s map[string]any) string {
	if who := text(s["speaker"]); who != "" {
		return " [said by " + who + "]"
	}
	return ""
}

func directedIn(s map[string]any) bool { _, ok := s["direct"].(map[string]any); return ok }

// directState adds direction to a video's saved state. Lines a person set or approved stay as they are; `only` limits it to some lines.
func (a *App) directState(ctx context.Context, user, title string, in StoryIn, state map[string]any, only []int, again bool) (int, error) {
	script, _ := state["script"].(map[string]any)
	sents, scenes := maps_(script["sentences"]), maps_(state["scenes"])
	audio, _ := state["audio"].(map[string]any)
	if audio == nil {
		audio = map[string]any{}
	}
	want := []int{}
	for i, s := range sents {
		d, has := directionOf(s)
		if strings.TrimSpace(lineText(s)) == "" || (only != nil && !slices.Contains(only, i)) || (has && (!again || d.OK || (d.By == "you" && only == nil))) {
			continue
		}
		want = append(want, i)
	}
	if len(want) == 0 {
		return 0, nil
	}
	a.autoVoices(audio, cfgStr(in.Config, "language", "English"), in.Type)
	lines, people, err := a.directLines(ctx, user, in, title, sents, scenes, want, audio)
	if err != nil {
		return 0, err
	}
	for n, l := range lines {
		b, _ := json.Marshal(l.direction)
		var d map[string]any
		json.Unmarshal(b, &d)
		sents[n]["direct"], sents[n]["emotion"] = d, l.Emotion
		if text(sents[n]["speaker"]) == "" && l.Speaker != "" { // who says a line was decided by the script, or by the person
			sents[n]["speaker"] = l.Speaker
		}
	}
	a.giveVoices(audio, sents, people)
	state["audio"] = audio
	return len(lines), nil
}

func maps_(v any) []map[string]any {
	l, _ := v.([]any)
	out := []map[string]any{}
	for _, x := range l {
		m, _ := x.(map[string]any)
		if m == nil {
			m = map[string]any{}
		}
		out = append(out, m)
	}
	return out
}

// sells tells whether a video is made to sell something, which the free Filipino voices may not be used for.
func sells(kind string) bool { return contains([]string{"Promotional", "Product demo"}, kind) }

// autoVoices gives a Filipino or Taglish video the Filipino voices of this computer when Auto Director is on. A service or
// voice that the person picked for this video stays, and so does everything when those voices are not installed or not allowed.
func (a *App) autoVoices(audio map[string]any, language, kind string) {
	w, l := a.hub.working(), tongue(language)
	picked, _ := audio["picked"].(bool)
	if text(audio["mode"]) != "auto" || (l != "Taglish" && l != "Filipino") || picked || sells(kind) || localModel(text(audio["provider"])) != "" || w == nil || !w.Filipino {
		return
	}
	audio["provider"], audio["voice"] = "omnivoice-fil", "" // the director chooses the narrator too
	delete(audio, "cast")
}

func (a *App) voicePool(prov string) []fiber.Map {
	switch {
	case localModel(prov) != "":
		return a.builtinVoices()
	case prov == "kokoro":
		return kokoroVoices
	}
	return nil
}

// speaksInVoices tells whether characters can have voices of their own, so that a script may let them speak.
func (a *App) speaksInVoices(audio map[string]any) bool {
	return contains([]string{"auto", "assisted"}, text(audio["mode"])) && len(a.voicePool(text(audio["provider"]))) > 0
}

// voiceMenu lists the voices the director can give to the speakers, and those that are given already.
func (a *App) voiceMenu(audio map[string]any) string {
	pool := a.voicePool(text(audio["provider"]))
	if len(pool) == 0 {
		return ""
	}
	var sb strings.Builder
	sb.WriteString("\nAlso give every speaker in \"cast\" a \"voice\": the id from this list that fits their gender, age and personality best. Every speaker gets a different voice, and the narrator's must be easy to tell from the characters'.\n")
	for _, v := range pool {
		fmt.Fprintf(&sb, "- %s: %s, %s, %s. %s\n", v["id"], v["name"], v["gender"], v["age"], text(v["note"]))
	}
	given := []string{}
	if v := text(audio["voice"]); v != "" {
		given = append(given, "Narrator has "+v)
	}
	cast, _ := audio["cast"].(map[string]any)
	for who, x := range cast {
		if m, ok := x.(map[string]any); ok && text(m["voice"]) != "" {
			given = append(given, who+" has "+text(m["voice"]))
		}
	}
	if len(given) > 0 {
		slices.Sort(given)
		sb.WriteString("Already given, so leave these and give the others something else: " + strings.Join(given, "; ") + ".\n")
	}
	return sb.String()
}

// giveVoices gives the narrator and every character without a voice the one the director chose, or else the best fitting
// one that nobody has yet. A voice that was chosen before is never changed.
func (a *App) giveVoices(audio map[string]any, sents []map[string]any, people []map[string]string) {
	cast, _ := audio["cast"].(map[string]any)
	if cast == nil {
		cast = map[string]any{}
	}
	pool := a.voicePool(text(audio["provider"]))
	taken := map[string]bool{text(audio["voice"]): true}
	for _, v := range cast {
		if m, ok := v.(map[string]any); ok {
			taken[text(m["voice"])] = true
		}
	}
	choose := func(who string) (string, string) {
		p := map[string]string{}
		for _, x := range people {
			if strings.EqualFold(x["name"], who) {
				p = x
			}
		}
		gender, age := strings.ToLower(p["gender"]), strings.ToLower(p["age"])
		best, score := text(audio["voice"]), -1
		for _, v := range pool {
			n := 0
			if v["gender"] == gender {
				n += 8
			}
			if !taken[text(v["id"])] {
				n += 4
			}
			if v["age"] == age {
				n += 2
			}
			if text(v["id"]) == p["voice"] && n >= 4 && !taken[p["voice"]] && (gender == "" || v["gender"] == gender) {
				n += 16 // the director's own choice
			}
			if n > score {
				best, score = text(v["id"]), n
			}
		}
		taken[best] = true
		return best, clip(p["personality"], 100)
	}
	if text(audio["voice"]) == "" && len(pool) > 0 {
		audio["voice"], _ = choose("Narrator")
	}
	for _, s := range sents {
		who := text(s["speaker"])
		if who == "" {
			continue
		}
		if m, ok := cast[who].(map[string]any); ok && text(m["voice"]) != "" {
			continue
		}
		voice, note := choose(who)
		cast[who] = map[string]any{"voice": voice, "note": note}
	}
	if len(cast) > 0 {
		audio["cast"] = cast
	}
}

// needsDirector tells whether a video is set to be directed by itself and has lines that were not directed yet.
func needsDirector(raw json.RawMessage) bool {
	var st struct {
		Audio  struct{ Mode string }
		Script struct{ Sentences []map[string]any }
	}
	json.Unmarshal(raw, &st)
	if st.Audio.Mode != "auto" {
		return false
	}
	return slices.ContainsFunc(st.Script.Sentences, func(s map[string]any) bool { return !directedIn(s) })
}

// directProject directs a video on request. The result is saved here, so it is not lost when the window closes.
func (a *App) directProject(c *fiber.Ctx) error {
	var in struct {
		Only []int `json:"only"`
		All  bool  `json:"all"`
	}
	c.BodyParser(&in)
	user, pid := uid(c), c.Params("id")
	var one int
	if a.db.QueryRow(c.Context(), `SELECT 1 FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, pid, user).Scan(&one) != nil {
		return fiber.NewError(404, notFound)
	}
	if a.db.QueryRow(c.Context(), `SELECT 1 FROM jobs WHERE project_id=$1 AND type='make' AND status IN ('queued','running')`, pid).Scan(&one) == nil {
		return fiber.NewError(409, busyMsg)
	}
	return slowly(c, func(ctx context.Context) (any, error) {
		n, rev, err := a.directSaved(ctx, user, pid, in.Only, in.All || in.Only != nil)
		if err != nil {
			return nil, err
		}
		return fiber.Map{"lines": n, "rev": rev}, nil
	})
}

const changedMsg = "The video changed while its voice was being directed. Try again."

func (a *App) directSaved(ctx context.Context, user, pid string, only []int, again bool) (int, int, error) {
	var raw json.RawMessage
	var title string
	var rev int
	if err := a.db.QueryRow(ctx, `SELECT title,state,rev FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, pid, user).Scan(&title, &raw, &rev); err != nil {
		return 0, 0, fiber.NewError(404, notFound)
	}
	var in StoryIn
	var state map[string]any
	json.Unmarshal(raw, &in)
	if json.Unmarshal(raw, &state) != nil {
		return 0, 0, fiber.NewError(400, "This video's saved data could not be read. Restore an earlier version from History.")
	}
	in.Project = pid
	in.series = a.seriesOf(ctx, user, pid)
	n, err := a.directState(ctx, user, title, in, state, only, again)
	if err != nil || n == 0 {
		return n, rev, err
	}
	b, _ := json.Marshal(state)
	a.db.Exec(ctx, `INSERT OR IGNORE INTO project_versions(project_id,rev,label,state) VALUES($1,$2,'Before the voice was directed',$3)`, pid, rev, string(raw))
	t, err := a.db.Exec(ctx, `UPDATE projects SET state=$2, rev=rev+1, updated_at=now() WHERE id=$1 AND rev=$3`, pid, string(b), rev)
	if err != nil {
		return 0, 0, err
	}
	if t.RowsAffected() == 0 {
		return 0, 0, fiber.NewError(409, changedMsg)
	}
	return n, rev + 1, nil
}

// directQuietly is the director's part in making a video. A video is not stopped because its voice could not be directed:
// its lines keep their feelings, and the voice screen shows that they were not directed.
func (a *App) directQuietly(ctx context.Context, user, pid string) {
	for range 2 {
		_, _, err := a.directSaved(ctx, user, pid, nil, false)
		if err == nil {
			return
		}
		log.Printf("directing %s: %v", pid, err)
		if err.Error() != changedMsg {
			return
		}
	}
}

// ---------------------------------------------------------------- what the worker gets for each line

// lineFor is everything one line's recording depends on. Its key changes when any of it changes.
func (a *App) voiceLines(ctx context.Context, user string, sents []map[string]any, audio map[string]any, language string) ([]map[string]any, fiber.Map, error) {
	prov, voice := text(audio["provider"]), text(audio["voice"])
	cast, _ := audio["cast"].(map[string]any)
	words, err := a.lexicon(ctx, user)
	if err != nil {
		return nil, nil, err
	}
	own := a.ownVoices(ctx, user)
	voices, said := fiber.Map{}, map[string]string{}
	out := []map[string]any{}
	for _, s := range sents {
		l := map[string]any{"text": lineText(s), "emotion": oneOf(emotions, text(s["emotion"]), "conversational"), "take": s["take"], "voice": voice}
		if m, ok := cast[text(s["speaker"])].(map[string]any); ok && reVoice.MatchString(text(m["voice"])) {
			l["voice"] = m["voice"]
		}
		if who := text(s["speaker"]); who != "" && strings.HasPrefix(strings.ToLower(lineText(s)), strings.ToLower(who)+":") {
			l["speaker"] = who // "Nanay: Diyos ko!" shows the name, and the voice does not read it out
		}
		if d, ok := directionOf(s); ok {
			d = d.tidy(lineText(s), language)
			d.OK, d.By = false, "" // neither changes the sound
			l["direct"] = d
		}
		id := text(l["voice"])
		if v, ok := own[id]; ok {
			voices[id] = v
		}
		mine := map[string]string{}
		low := " " + strings.Join(strings.FieldsFunc(strings.ToLower(lineText(s)), func(r rune) bool { return strings.ContainsRune(" \t\n\"'“”‘’.,!?…:;()[]", r) }), " ") + " "
		for w, x := range words {
			if strings.Contains(low, " "+strings.ToLower(strings.Trim(w, " .,!?"))+" ") {
				mine[w], said[w] = x, x
			}
		}
		b, _ := json.Marshal([]any{4, prov, l, mine, own[id], audio["speed"], audio["pause"], language})
		h := sha1.Sum(b)
		l["key"] = hex.EncodeToString(h[:])[:20]
		if who := text(s["speaker"]); who != "" {
			l["speaker"] = who // the animation moves this character's mouth
		}
		out = append(out, l)
	}
	return out, fiber.Map{"voices": voices, "lexicon": said}, nil
}
