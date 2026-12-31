package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/gofiber/fiber/v2"
)

/*
The voice library: the voices that come with Reelforge, the ones a person made or copied, how words are said, and the finished
recordings of a video's lines. A voice can only be copied after the person says, in writing, that its owner agreed.
*/

var localModels = map[string]string{"omnivoice-fil": "filipino", "omnivoice": "original"}

func localModel(provider string) string { return localModels[provider] }

const notForSale = "For non-commercial videos only. The people who made this voice model do not allow its use in ads, client work or anything that earns money."

func (a *App) builtinVoices() []fiber.Map {
	var l []fiber.Map
	b, err := os.ReadFile(filepath.Join(home(), "voice/voices/voices.json"))
	if err == nil {
		json.Unmarshal(b, &l)
	}
	return l
}

type voiceRef struct {
	File string `json:"file"`
	Text string `json:"text"`
}

func (a *App) ownVoices(ctx context.Context, user string) map[string]fiber.Map {
	out := map[string]fiber.Map{}
	rows, err := a.db.Query(ctx, `SELECT id,refs FROM voices WHERE user_id=$1`, user)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var raw json.RawMessage
		var refs map[string]voiceRef
		if rows.Scan(&id, &raw) == nil && json.Unmarshal(raw, &refs) == nil {
			out[id] = fiber.Map{"refs": refs}
		}
	}
	return out
}

func (a *App) lexicon(ctx context.Context, user string) (map[string]string, error) {
	rows, err := a.db.Query(ctx, `SELECT name,data->>'$.said' FROM lexicon WHERE user_id=$1 ORDER BY created_at`, user)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var w string
		var s *string
		if rows.Scan(&w, &s) == nil && s != nil {
			if t := clip(strings.TrimSpace(*s), 120); t != "" {
				out[w] = t
			}
		}
	}
	return out, rows.Err()
}

func (a *App) localVoices(c *fiber.Ctx, prov string, out fiber.Map) error {
	vs := []fiber.Map{}
	rows, err := a.db.Query(c.Context(), `SELECT id,name,gender,language,note,refs,consent FROM voices WHERE user_id=$1 ORDER BY created_at DESC`, uid(c))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, name, gender, lang, note string
		var refs map[string]voiceRef
		var r, k json.RawMessage
		var consent struct{ Kind, Who, At string }
		if err := rows.Scan(&id, &name, &gender, &lang, &note, &r, &k); err != nil {
			return err
		}
		json.Unmarshal(r, &refs)
		json.Unmarshal(k, &consent)
		vs = append(vs, fiber.Map{"id": id, "name": name, "gender": gender, "language": lang, "note": note, "feelings": feelingsOf(refs), "own": true, "kind": consent.Kind, "who": consent.Who, "agreedAt": consent.At})
	}
	for _, v := range a.builtinVoices() {
		b, _ := json.Marshal(v["refs"])
		var refs map[string]voiceRef
		json.Unmarshal(b, &refs)
		m := fiber.Map{"feelings": feelingsOf(refs)}
		for k, x := range v {
			if k != "refs" {
				m[k] = x
			}
		}
		vs = append(vs, m)
	}
	w := a.hub.working()
	out["voices"], out["ready"] = vs, w != nil && ((prov == "omnivoice-fil" && w.Filipino) || (prov == "omnivoice" && w.Omni))
	if out["ready"] == false {
		out["note"] = "This voice model is not installed on this computer yet. In the Reelforge folder, run: voice/fetch.sh"
	}
	return c.JSON(out)
}

func feelingsOf(refs map[string]voiceRef) []string {
	out := []string{}
	for _, e := range append([]string{"neutral", "whisper"}, emotions...) {
		if _, ok := refs[e]; ok {
			out = append(out, e)
		}
	}
	return out
}

var soundExt = map[string]bool{".wav": true, ".mp3": true, ".m4a": true, ".aac": true, ".ogg": true, ".flac": true, ".webm": true, ".mp4": true, ".mov": true}
var reRef = regexp.MustCompile(`^r[0-9a-f]{20}\.wav$`)

// voiceUpload takes a recording to copy a voice from. It is cleaned up and written down first; nothing is copied yet.
func (a *App) voiceUpload(c *fiber.Ctx) error {
	ext := strings.ToLower(filepath.Ext(c.Query("name")))
	if !soundExt[ext] {
		return fiber.NewError(400, "Use a sound file: WAV, MP3, M4A, OGG or FLAC.")
	}
	dir := filepath.Join(a.dataDir, "users", uid(c), "voices")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".part-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	var body io.Reader = c.Context().RequestBodyStream()
	if body == nil {
		body = strings.NewReader(string(c.Body()))
	}
	sum := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, sum), io.LimitReader(body, 60<<20+1))
	if e := tmp.Close(); err == nil {
		err = e
	}
	if err != nil {
		return fiber.NewError(400, "The file did not arrive completely. Try again.")
	}
	if n == 0 || n > 60<<20 {
		return fiber.NewError(413, "Use a recording smaller than 60 MB. About 10 seconds of clear speech is enough.")
	}
	file := "u" + hex.EncodeToString(sum.Sum(nil))[:20] + ext
	if err := os.Rename(tmp.Name(), filepath.Join(dir, file)); err != nil {
		return err
	}
	lang := oneOf(tongues, c.Query("language"), "Taglish")
	id, err := a.enqueue(c.Context(), uid(c), "voice_ref", nil, fiber.Map{"file": file, "language": lang})
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"jobId": id})
}

// voiceDesign makes a new voice that belongs to nobody, from a description.
func (a *App) voiceDesign(c *fiber.Ctx) error {
	var in struct {
		Gender, Age, Pitch string
		Seed               int
	}
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	in.Gender, in.Age, in.Pitch = oneOf([]string{"female", "male"}, in.Gender, ""), oneOf([]string{"teenager", "young adult", "middle-aged", "elderly"}, in.Age, ""), oneOf(pitches, in.Pitch, "normal")
	if in.Gender == "" || in.Age == "" {
		return fiber.NewError(400, "Choose who should speak.")
	}
	id, err := a.enqueue(c.Context(), uid(c), "voice_ref", nil, fiber.Map{"design": fiber.Map{"gender": in.Gender, "age": in.Age, "pitch": in.Pitch}, "seed": min(99999, max(0, in.Seed))})
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"jobId": id})
}

type voiceIn struct {
	Name, Gender, Language, Note string
	Refs                         map[string]voiceRef
	Kind, Who                    string
	Agreed                       bool
}

func (a *App) readVoice(c *fiber.Ctx) (*voiceIn, error) {
	bad := func(s string) (*voiceIn, error) { return nil, fiber.NewError(400, s) }
	in := &voiceIn{}
	if c.BodyParser(in) != nil {
		return bad("That request could not be read.")
	}
	if in.Name = clip(strings.TrimSpace(in.Name), 60); in.Name == "" {
		return bad("Give the voice a name.")
	}
	if len(in.Refs) == 0 {
		return bad("Add a recording first.")
	}
	for f, r := range in.Refs {
		if f != "neutral" && f != "whisper" && !contains(emotions, f) {
			return bad("That feeling is not one Reelforge knows.")
		}
		if !reRef.MatchString(r.File) || strings.TrimSpace(r.Text) == "" {
			return bad("Write down what is said in the recording.")
		}
		if _, err := os.Stat(filepath.Join(a.dataDir, "users", uid(c), "voices", r.File)); err != nil {
			return bad("That recording is no longer here. Add it again.")
		}
		in.Refs[f] = voiceRef{r.File, clip(strings.TrimSpace(r.Text), 600)}
	}
	if _, ok := in.Refs["neutral"]; !ok {
		return bad("Add one recording in a normal voice first.")
	}
	in.Gender, in.Language, in.Note = oneOf([]string{"female", "male"}, in.Gender, ""), oneOf(tongues, in.Language, "Taglish"), clip(strings.TrimSpace(in.Note), 160)
	if in.Who = clip(strings.TrimSpace(in.Who), 80); in.Kind != "designed" {
		in.Kind = "copied"
		if !in.Agreed || in.Who == "" {
			return bad("Say whose voice this is, and confirm that they agreed to it being copied.")
		}
	}
	// a voice may only be called designed when it was made here, not from an uploaded recording
	if in.Kind == "designed" {
		for _, r := range in.Refs {
			var one int
			if a.db.QueryRow(c.Context(), `SELECT 1 FROM jobs WHERE user_id=$1 AND type='voice_ref' AND status='done' AND result->>'$.ref'=$2 AND payload->>'$.design' IS NOT NULL LIMIT 1`, uid(c), r.File).Scan(&one) != nil {
				return bad("Say whose voice this is, and confirm that they agreed to it being copied.")
			}
		}
	}
	return in, nil
}

func (a *App) saveVoice(c *fiber.Ctx) error {
	in, err := a.readVoice(c)
	if err != nil {
		return err
	}
	refs, _ := json.Marshal(in.Refs)
	consent := fiber.Map{"kind": in.Kind}
	if in.Kind == "copied" {
		consent = fiber.Map{"kind": in.Kind, "who": in.Who, "statement": "This is my own voice, or its owner gave me permission to copy it and use it in my videos."}
	}
	k, _ := json.Marshal(consent)
	id := c.Params("id")
	if id == "" {
		err = a.db.QueryRow(c.Context(), `INSERT INTO voices(user_id,name,gender,language,note,refs,consent) VALUES($1,$2,$3,$4,$5,$6,json_set($7,'$.at',now())) RETURNING id`, uid(c), in.Name, in.Gender, in.Language, in.Note, string(refs), string(k)).Scan(&id)
	} else {
		err = a.db.QueryRow(c.Context(), `UPDATE voices SET name=$3,gender=$4,language=$5,note=$6,refs=$7,consent=json_set($8,'$.at',now()) WHERE id=$1 AND user_id=$2 RETURNING id`, id, uid(c), in.Name, in.Gender, in.Language, in.Note, string(refs), string(k)).Scan(&id)
		if noRows(err) {
			return fiber.NewError(404, "That voice was already deleted.")
		}
	}
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"id": id})
}

func (a *App) getVoice(c *fiber.Ctx) error {
	var name, gender, lang, note string
	var refs, consent json.RawMessage
	if a.db.QueryRow(c.Context(), `SELECT name,gender,language,note,refs,consent FROM voices WHERE id=$1 AND user_id=$2`, c.Params("id"), uid(c)).Scan(&name, &gender, &lang, &note, &refs, &consent) != nil {
		return fiber.NewError(404, "That voice was already deleted.")
	}
	return c.JSON(fiber.Map{"id": c.Params("id"), "name": name, "gender": gender, "language": lang, "note": note, "refs": refs, "consent": consent, "dir": "users/" + uid(c) + "/voices/"})
}

func (a *App) deleteVoice(c *fiber.Ctx) error {
	var raw json.RawMessage
	if a.db.QueryRow(c.Context(), `DELETE FROM voices WHERE id=$1 AND user_id=$2 RETURNING refs`, c.Params("id"), uid(c)).Scan(&raw) != nil {
		return fiber.NewError(404, "That voice was already deleted.")
	}
	var refs map[string]voiceRef
	json.Unmarshal(raw, &refs)
	left := a.ownVoices(c.Context(), uid(c))
	b, _ := json.Marshal(left)
	for _, r := range refs { // the recordings of a person's voice go with it
		if reRef.MatchString(r.File) && !strings.Contains(string(b), r.File) {
			os.Remove(filepath.Join(a.dataDir, "users", uid(c), "voices", r.File))
		}
	}
	return c.JSON(fiber.Map{"ok": true})
}

// workerVoice hands the worker one recording of the person whose job it is working on.
func (a *App) workerVoice(c *fiber.Ctx) error {
	var user string
	name := c.Params("name")
	if !regexp.MustCompile(`^[ru][0-9a-f]{20}\.[a-z0-9]{3,4}$`).MatchString(name) || a.db.QueryRow(c.Context(), `SELECT user_id FROM jobs WHERE id=$1`+myJob, c.Params("id")).Scan(&user) != nil {
		return fiber.ErrNotFound
	}
	p := filepath.Join(a.dataDir, "users", user, "voices", name)
	if _, err := os.Stat(p); err != nil {
		return fiber.ErrNotFound
	}
	return a.sendMedia(c, p)
}

// ---------------------------------------------------------------- the lines of one video

var reKey = regexp.MustCompile(`^[0-9a-f]{20}$`)

// workerLine keeps one finished recording as soon as it is ready, so the screen fills in while the rest is recorded.
func (a *App) workerLine(c *fiber.Ctx) error {
	var in struct {
		Key  string          `json:"key"`
		File string          `json:"file"`
		Info json.RawMessage `json:"info"`
	}
	if c.BodyParser(&in) != nil || !reKey.MatchString(in.Key) || len(in.Info) > 60000 {
		return fiber.NewError(400, "bad request")
	}
	var user string
	var pid *string
	if a.db.QueryRow(c.Context(), `SELECT user_id,project_id FROM jobs WHERE id=$1`+myJob, c.Params("id")).Scan(&user, &pid) != nil || pid == nil {
		return fiber.NewError(409, "That job is no longer running.")
	}
	if !strings.HasPrefix(in.File, "users/"+user+"/audio/") || strings.Contains(in.File, "..") {
		return fiber.NewError(400, "bad file")
	}
	if _, err := a.db.Exec(c.Context(), `INSERT INTO lines(project_id,key,file,info) VALUES($1,$2,$3,$4) ON CONFLICT DO UPDATE SET file=excluded.file, info=excluded.info, created_at=now()`, *pid, in.Key, in.File, string(in.Info)); err != nil {
		return err
	}
	a.hub.pub("job:" + c.Params("id"))
	return c.JSON(fiber.Map{"ok": true})
}

func (a *App) projectVoice(ctx context.Context, user, pid string) ([]map[string]any, map[string]any, fiber.Map, error) {
	var raw json.RawMessage
	if a.db.QueryRow(ctx, `SELECT state FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, pid, user).Scan(&raw) != nil {
		return nil, nil, nil, fiber.NewError(404, notFound)
	}
	var st struct {
		Script struct{ Sentences []map[string]any }
		Audio  map[string]any
		Config map[string]any
	}
	if json.Unmarshal(raw, &st) != nil {
		return nil, nil, nil, fiber.NewError(400, "This video's saved data could not be read. Restore an earlier version from History.")
	}
	if len(st.Script.Sentences) > maxSentences {
		return nil, nil, nil, fiber.NewError(400, fmt.Sprintf("Keep the script to %d sentences or fewer.", maxSentences))
	}
	audio, err := cleanAudio(st.Audio, cfgStr(st.Config, "language", "English"))
	if err != nil {
		return nil, nil, nil, err
	}
	lines, more, err := a.voiceLines(ctx, user, st.Script.Sentences, st.Audio, cfgStr(st.Config, "language", "English"))
	if err != nil {
		return nil, nil, nil, err
	}
	for k, v := range more {
		audio[k] = v
	}
	return lines, st.Audio, audio, nil
}

// cleanAudio is the part of a video's voice settings the worker may see.
func cleanAudio(m map[string]any, language string) (fiber.Map, error) {
	prov, voice := text(m["provider"]), text(m["voice"])
	if _, ok := voiceCaps[prov]; !ok || !reVoice.MatchString(voice) {
		return nil, fiber.NewError(400, "Choose a voice first.")
	}
	num := func(k string, d, lo, hi float64) float64 {
		if f, ok := m[k].(float64); ok {
			return min(hi, max(lo, f))
		}
		return d
	}
	return fiber.Map{"provider": prov, "voice": voice, "speed": num("speed", 1, 0.7, 1.3), "pause": num("pause", 0, 0, 1), "language": orDefault(tongue(language), language)}, nil
}

// openVoice answers with the recording of every line that still fits it, and with the recording that is going on.
func (a *App) openVoice(c *fiber.Ctx) error {
	pid := c.Params("id")
	lines, _, _, err := a.projectVoice(c.Context(), uid(c), pid)
	if err != nil {
		return err
	}
	have := map[string]fiber.Map{}
	rows, err := a.db.Query(c.Context(), `SELECT key,file,info FROM lines WHERE project_id=$1`, pid)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var k, f string
		var i json.RawMessage
		if rows.Scan(&k, &f, &i) == nil {
			if _, e := os.Stat(filepath.Join(a.dataDir, f)); e == nil {
				have[k] = fiber.Map{"file": f, "info": i}
			}
		}
	}
	out := []any{}
	for _, l := range lines {
		if h, ok := have[text(l["key"])]; ok {
			out = append(out, h)
		} else {
			out = append(out, nil)
		}
	}
	var job any
	var jid string
	if a.db.QueryRow(c.Context(), `SELECT id FROM jobs WHERE project_id=$1 AND type='voice' ORDER BY created_at DESC LIMIT 1`, pid).Scan(&jid) == nil {
		job, _ = a.jobRow(c.Context(), uid(c), jid)
	}
	return c.JSON(fiber.Map{"lines": out, "job": job})
}

// recordVoice records one line for listening, or every line that has no recording yet.
func (a *App) recordVoice(c *fiber.Ctx) error {
	var in struct {
		Line *int `json:"line"`
	}
	c.BodyParser(&in)
	pid := c.Params("id")
	lines, _, audio, err := a.projectVoice(c.Context(), uid(c), pid)
	if err != nil {
		return err
	}
	typ := "voice"
	if in.Line != nil {
		if *in.Line < 0 || *in.Line >= len(lines) {
			return fiber.NewError(404, "That line is no longer there.")
		}
		typ, lines = "tts_sentence", lines[*in.Line:*in.Line+1]
	}
	for i, l := range lines {
		if lineText(l) == "" {
			return fiber.NewError(400, fmt.Sprintf("Sentence %d is empty. Write it or remove it.", i+1))
		}
	}
	if len(lines) == 0 {
		return fiber.NewError(400, "Write the script first.")
	}
	id, err := a.enqueue(c.Context(), uid(c), typ, &pid, fiber.Map{"lines": lines, "audio": audio})
	if activeConflict(err) {
		return fiber.NewError(409, "The voice of this video is already being recorded.")
	}
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"jobId": id})
}
