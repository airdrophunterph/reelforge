package main

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/gofiber/fiber/v2"
)

/*
Every scene is drawn from scratch. The AI first directs the whole video (a shared look, then what happens in each scene),
and later writes the animation of each scene as one small JavaScript module, guided by the chosen style's own guide and code.
That module only ever runs in worker/stage.mjs, inside the browser's sandbox, with no network and no files.
*/

const boardSystem = `You are the director of short animated videos. You turn narration into scenes that SHOW the story: characters, places, objects and actions, never slides of text.
Every scene is animated from scratch in code for this video, so ask for exactly what this story needs. Reply with ONE JSON object and nothing else.`

const shotRules = `Rules for "shot" (2 to 4 sentences, up to 90 words):
- Say who or what is on screen, where, what they DO from the first moment to the last, and how the camera moves. Tie the main action to words in the narration.
- Show the meaning of this exact narration with concrete things from the topic. No generic icons, no bullet lists, no talking about "the viewer".
- It must be drawable with simple shapes in the chosen style. One clear idea per scene, one strong action, one small detail that rewards attention.
- Neighbouring scenes must differ in place, distance or angle. The first scene must grab attention within one second. The last one must pay off the first.
Rules for "words": at most 4 words that appear in the picture (a label, a sign, a number), or "" when the picture says it alone. Never repeat the narration: subtitles are added separately. Never invent a number or a fact.`

func (a *App) catalogue(styles []string) (string, []Skill) {
	var usable []Skill
	var sb strings.Builder
	for _, s := range a.scanSkills() {
		if !s.Usable || (len(styles) > 0 && !contains(styles, s.ID)) {
			continue
		}
		usable = append(usable, s)
		fmt.Fprintf(&sb, "- %s: %s\n", s.ID, clip(s.Description, 420))
	}
	return sb.String(), usable
}

func contains(l []string, s string) bool {
	for _, x := range l {
		if x == s {
			return true
		}
	}
	return false
}

func (a *App) aiStoryboard(c *fiber.Ctx) error {
	var in StoryIn
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	user := uid(c)
	return slowly(c, func(ctx context.Context) (any, error) {
		scenes, look, err := a.planScenes(ctx, user, in)
		return fiber.Map{"scenes": scenes, "look": look}, err
	})
}

func (a *App) planScenes(ctx context.Context, user string, in StoryIn) ([]fiber.Map, fiber.Map, error) {
	var sc struct {
		Title     string                           `json:"title"`
		Sentences []struct{ Text, Speaker string } `json:"sentences"`
	}
	json.Unmarshal(in.Script, &sc)
	if len(sc.Sentences) == 0 {
		return nil, nil, fiber.NewError(400, "Write the script first.")
	}
	ep := a.seriesOf(ctx, user, in.Project)
	if ep != nil && len(in.Styles) == 0 {
		if _, _, skill := ep.look(); skill != "" {
			in.Styles = []string{skill}
		}
	}
	cat, usable := a.catalogue(in.Styles)
	if len(usable) == 0 {
		return nil, nil, fiber.NewError(400, "None of the chosen styles are available.")
	}
	var lines strings.Builder
	var texts []string
	speaks := false
	for i, s := range sc.Sentences {
		who := ""
		if s.Speaker != "" {
			who = "(" + s.Speaker + " says) "
			speaks = true
		}
		fmt.Fprintf(&lines, "%d: %s%s\n", i, who, s.Text)
		texts = append(texts, s.Text)
	}
	size := "about 8 to 20 spoken words (4 to 8 seconds)"
	if spokenSeconds(texts) > longVideo {
		size = "about 26 to 40 spoken words (10 to 14 seconds), never more than 45"
	}
	brand, _ := json.Marshal(in.Brand)
	// a long video is planned in groups: the first one sets the look and the style, and the rest follow it at the same time
	var groups [][2]int
	n := len(sc.Sentences)
	k := max(1, (n+planGroup-1)/planGroup)
	if n <= planGroup*4/3 {
		k = 1
	}
	for i := range k {
		groups = append(groups, [2]int{n * i / k, n*(i+1)/k - 1})
	}
	type board struct {
		Look   json.RawMessage  `json:"look"`
		Scenes []map[string]any `json:"scenes"`
	}
	out := make([]board, k)
	ask := func(g int) error {
		part, note := "", ""
		if k > 1 {
			part = fmt.Sprintf(" from %d to %d", groups[g][0], groups[g][1])
			note = fmt.Sprintf("Part %d of %d", g+1, k)
		}
		prompt := fmt.Sprintf(`Video: %s (%s). Audience: %s. Mood: %s. Shape: %s. Brand kit (may be empty): %s

Narration sentences (index: text):
%s
Animation styles you may use:
%s
1. Choose ONE style for the whole video, the one that fits this story best, unless several styles are listed because the person picked them and the story gains from a change.
2. Decide the shared "look": 4 to 6 palette colours as hex that suit the style and story, the "world" (place, time, light), and the "cast": every person, animal or object that appears in more than one scene, described exactly (shape, proportions, colours, clothing) so that each scene can draw it the same way.
3. Group consecutive sentences into scenes of %s. Every index%s belongs to exactly one scene, in order.
%s
Extra instruction (may be empty): %s

JSON shape:
{"look":{"palette":["#..."],"world":"...","cast":[{"name":"...","design":"..."}]},"scenes":[{"sentences":[0,1],"skill":"<style id>","shot":"...","words":"","transition":"cut|fade"}]}`,
			sc.Title, orDefault(in.Type, "explainer"), cfgStr(in.Config, "audience", "general"), cfgStr(in.Config, "tone", "friendly"), cfgStr(in.Config, "aspect", "9:16"), brand, lines.String(), cat, size, part, shotRules, in.Note)
		if speaks {
			prompt += "\n\nWhere a line says who is speaking, that character is on screen in that scene, facing us enough to see the mouth, and says it. Say so in \"shot\". Use exactly the same names in \"look.cast\"."
		}
		if ep != nil {
			prompt += ep.forScenes()
		}
		if k > 1 {
			prompt += fmt.Sprintf("\n\nTHIS IS A LONG VIDEO, planned in %d parts. Plan scenes ONLY for sentences%s. Read all of the narration first, so that the look and the cast cover the whole video.", k, part)
		}
		if g > 0 {
			first := cleanLook(out[0].Look)
			if ep != nil {
				first = ep.keepLook(first)
			}
			look, _ := json.Marshal(first)
			style := ""
			if len(out[0].Scenes) > 0 {
				style, _ = out[0].Scenes[0]["skill"].(string)
			}
			prompt += fmt.Sprintf(" The look is already decided. Use it exactly, use the names in it for anyone who returns, and leave \"look\" out of your reply: %s The style is %s. Bring new places and new ways of showing things, so that the video does not repeat itself.", look, style)
		}
		return a.timed(ctx, "plan", note, 1, func() (Usage, error) { return a.askJSON(ctx, user, boardSystem, prompt, &out[g]) })
	}
	if err := ask(0); err != nil {
		return nil, nil, err
	}
	if err := together(k-1, func(i int) error { return ask(i + 1) }); err != nil {
		return nil, nil, err
	}
	var all []map[string]any
	for g, b := range out {
		for _, s := range b.Scenes { // a part may only plan its own sentences
			l, _ := s["sentences"].([]any)
			mine := []any{}
			for _, v := range l {
				if f, ok := v.(float64); ok && int(f) >= groups[g][0] && int(f) <= groups[g][1] {
					mine = append(mine, v)
				}
			}
			s["sentences"] = mine
			all = append(all, s)
		}
	}
	scenes, err := cleanScenes(all, usable, len(sc.Sentences))
	if err != nil {
		return nil, nil, fiber.NewError(502, err.Error())
	}
	look := cleanLook(out[0].Look)
	if ep != nil {
		look = ep.keepLook(look)
	}
	return scenes, look, nil
}

func cleanScenes(raw []map[string]any, usable []Skill, nsent int) ([]fiber.Map, error) {
	ok := map[string]bool{}
	for _, s := range usable {
		ok[s.ID] = true
	}
	var scenes []fiber.Map
	seen := make([]bool, nsent)
	last := usable[0].ID
	for _, r := range raw {
		if id, _ := r["skill"].(string); ok[id] {
			last = id
		}
		var idx []int
		if l, ok := r["sentences"].([]any); ok {
			for _, v := range l {
				if f, ok := v.(float64); ok && int(f) >= 0 && int(f) < nsent && !seen[int(f)] {
					seen[int(f)] = true
					idx = append(idx, int(f))
				}
			}
		}
		if len(idx) == 0 {
			continue
		}
		scenes = append(scenes, fiber.Map{"id": randToken()[:10], "sentences": idx, "skill": last, "shot": sceneShot(r), "words": text(r["words"]), "take": 0, "transition": transition(r["transition"])})
	}
	if len(scenes) == 0 {
		return nil, errors.New("The AI writer returned no usable scenes. Try again.")
	}
	// sentences the AI forgot: one or two join the scene before them, and a longer run gets scenes of its own, so no
	// narration is lost or out of order
	for i := 0; i < nsent; i++ {
		if seen[i] {
			continue
		}
		end := i
		for end < nsent && !seen[end] {
			end++
		}
		if end-i > 2 {
			for ; i < end; i += 3 {
				var l []int
				for k := i; k < min(end, i+3); k++ {
					l = append(l, k)
				}
				scenes = append(scenes, fiber.Map{"id": randToken()[:10], "sentences": l, "skill": last, "shot": "", "words": "", "take": 0, "transition": "cut"})
			}
			i = end
			continue
		}
		to := 0
		for k, sc := range scenes {
			if slices.Contains(sc["sentences"].([]int), i-1) {
				to = k
			}
		}
		for ; i < end; i++ {
			l := append(scenes[to]["sentences"].([]int), i)
			slices.Sort(l)
			scenes[to]["sentences"] = l
		}
	}
	slices.SortStableFunc(scenes, func(x, y fiber.Map) int { return x["sentences"].([]int)[0] - y["sentences"].([]int)[0] })
	return scenes, nil
}

func transition(v any) string {
	if v == "fade" {
		return "fade"
	}
	return "cut"
}

func text(v any) string { s, _ := v.(string); return clip(strings.TrimSpace(s), 300) }

// sceneShot is what happens in a scene. Videos planned before scenes were drawn from scratch kept a short note instead.
func sceneShot(sc map[string]any) string {
	for _, k := range []string{"shot", "note"} {
		if s, _ := sc[k].(string); strings.TrimSpace(s) != "" {
			return clip(strings.TrimSpace(s), 1200)
		}
	}
	return ""
}

var reHex = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func cleanLook(raw json.RawMessage) fiber.Map {
	var in struct {
		Palette []any
		World   any
		Cast    []map[string]any
	}
	json.Unmarshal(raw, &in)
	pal, cast := []string{}, []fiber.Map{}
	for _, p := range in.Palette {
		if s, _ := p.(string); reHex.MatchString(s) && len(pal) < 8 {
			pal = append(pal, s)
		}
	}
	for _, m := range in.Cast {
		n, _ := m["name"].(string)
		d, _ := m["design"].(string)
		if n != "" && len(cast) < 12 {
			cast = append(cast, fiber.Map{"name": clip(n, 80), "design": clip(d, 600)})
		}
	}
	w, _ := in.World.(string)
	return fiber.Map{"palette": pal, "world": clip(w, 800), "cast": cast}
}

// aiScene suggests another idea for one scene.
func (a *App) aiScene(c *fiber.Ctx) error {
	var in StoryIn
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	var sc struct {
		Sentences         []string
		Skill, Shot, Prev string
	}
	json.Unmarshal(in.Scene, &sc)
	cat, usable := a.catalogue(in.Styles)
	if len(usable) == 0 {
		return fiber.NewError(400, "None of the chosen styles are available.")
	}
	look, _ := json.Marshal(cleanLook(in.Look))
	prompt := fmt.Sprintf(`Re-do ONE scene. Narration for this scene: %q
The video's shared look: %s
Current style: %s. Current shot, which the person wants replaced: %q
Animation styles you may use (keep the current one unless the instruction asks for a change):
%s
%s
Instruction from the person: %s
JSON shape: {"skill":"<style id>","shot":"...","words":""}`, strings.Join(sc.Sentences, " "), look, sc.Skill, clip(sc.Shot, 1200), cat, shotRules, orDefault(in.Note, "a clearly different and stronger idea"))
	user := uid(c)
	return slowly(c, func(ctx context.Context) (any, error) {
		var out map[string]any
		if _, err := a.askJSON(ctx, user, boardSystem, prompt, &out); err != nil {
			return nil, err
		}
		id, _ := out["skill"].(string)
		for _, s := range usable {
			if s.ID == id && sceneShot(out) != "" {
				return fiber.Map{"skill": id, "shot": sceneShot(out), "words": text(out["words"])}, nil
			}
		}
		return nil, fiber.NewError(502, "The AI writer answered without a usable idea. Try again.")
	})
}

// ---------------------------------------------------------------- writing the animation itself

const sceneSystem = `You are a senior motion designer who animates by writing JavaScript. You write ONE scene of a narrated video as ONE self-contained ES module, and it must look like the work of a professional animation studio.
Reply with only the module, in one js code block. No explanation.`

const sceneContract = `HOW THE SCENE RUNS
Your module is: export default function scene(S) { /* build once */ return function draw(t) { /* draw the frame at t seconds */ } }
- draw(t) must depend ONLY on t (0 to S.DUR). Frames are drawn in any order: no counters, no +=, no state kept between frames, no timers, no requestAnimationFrame. For physics use closed formulas or a table computed once.
- Allowed: plain JavaScript, S, THREE, and the style modules named below if there are any. There is no network, no DOM page, no image files, no gsap, no other import. Draw everything in code.
- S.W, S.H: the frame in units (%d x %d). Always lay out with these units. S.ctx: a 2D canvas context, cleared before every frame. Anything on it is composited OVER the 3D picture, so a 2D scene must paint its own full background and a 3D scene uses S.ctx only for labels and overlays.
- 3D: const r = S.renderer() once (S.renderer({pixel: 3}) for chunky retro pixels), S.THREE (r169), S.addons = {RoundedBoxGeometry, RoomEnvironment, mergeGeometries}; call r.render(scene, camera) inside draw. Soft shadows and ACES tone mapping are on. Camera aspect is S.W / S.H.
- S.DUR: length in seconds. S.cues: [{text, start, end}], one per narrated sentence. S.when("word", i = 0): the second at which that word is spoken (the i-th time). A cue can also have words: [[word, start, end]], who (the character speaking, "" for the narrator) and emotion. S.talk(t, "Name"): how open the mouth of that character is at t, 0 to 1, from the real sound of the voice; 0 when they are not speaking. When a character on screen is the one speaking, move their mouth with it and let their face and body show the emotion. When the narrator speaks, nobody on screen moves their lips. ALWAYS time actions with S.cues, S.when and fractions of S.DUR, never with fixed seconds only: the voice can change.
- S.seg(t, a, b, ease): 0 to 1 between a and b. S.ease = {linear, in, out, inOut, back, elastic, bounce}. S.lerp, S.clamp, S.smooth(a, b, x), S.rnd() (seeded random, for building once; it restarts the same way each frame inside draw), S.canvas(w, h) for textures and cached layers.
- S.text(string, x, y, {size, font, weight, color, align, maxWidth, stroke, alpha}): centred text that fits itself. Fonts: Poppins, Inter, Archivo Black, Montserrat, Newsreader, Pixelify Sans, JetBrains Mono.

WHAT MAKES IT GOOD
- Tell the story with acting and action. Characters have a body, a face that changes, weight, anticipation, follow-through and overlapping movement; limbs bend at joints; nothing just slides or fades in like a slide show.
- Fill the frame: a real place with foreground, middle and background, light, shadow and texture. Keep the subject large, about half the frame height or more, and centred around 45%% of the height.
- Something is on screen from t = 0, already in motion. A clear main action lands on its word, then a smaller reaction follows. Keep the camera alive with a slow push, pan or parallax. End on a strong picture that still moves a little.
- Subtitles are added later between 75%% and 90%% of the height: put no text and nothing important there. Do not write the narration on screen. Text in the picture is only the words given below, at 44 units or larger, or none.
- Keep every shape inside the frame unless it leaves on purpose. Check overlaps, layering and which way things face.
- In 3D, nothing may come right in front of the camera: posts, doors and people stay out of its whole path, also while it moves.
- Keep it to about 150 to 300 lines, and fast: under 60 ms a frame, at most 150,000 triangles, heavy textures drawn once.`

var reFence = regexp.MustCompile("(?s)```[a-zA-Z]*\\s*\\n(.*?)(?:```|$)")

func extractCode(s string) (string, error) {
	best := ""
	for _, m := range reFence.FindAllStringSubmatch(s, -1) {
		if len(m[1]) > len(best) {
			best = m[1]
		}
	}
	if best == "" {
		best = s
	}
	if !strings.Contains(best, "export default") {
		return "", errors.New("The reply had no scene in it.")
	}
	if len(best) > 200_000 {
		return "", errors.New("The scene is too long.")
	}
	return strings.TrimSpace(best) + "\n", nil
}

func readHead(p string, n int) string {
	b, _ := os.ReadFile(p)
	s := string(b)
	if i := strings.Index(s, "<script type=\"module\">"); i > 0 && strings.HasSuffix(p, ".html") {
		s = s[i:]
	}
	if len(s) > n {
		s = strings.ToValidUTF8(s[:n], "") + "\n/* … the rest is left out */"
	}
	return s
}

var reExport = regexp.MustCompile(`(?m)^(?:export )?(?:function|const) (\w+)(\([^\n]*\)|\s*=\s*\([^)\n]*\)\s*=>)?`)

func signatures(dir string, files ...string) string {
	var sb strings.Builder
	for _, f := range files {
		b, _ := os.ReadFile(filepath.Join(dir, f))
		fmt.Fprintf(&sb, "%s:", f)
		for _, m := range reExport.FindAllStringSubmatch(string(b), -1) {
			if m[2] != "" {
				sb.WriteString(" " + m[1] + strings.TrimSuffix(strings.TrimLeft(m[2], " ="), " =>") + ";")
			}
		}
		sb.WriteString("\n")
	}
	return sb.String()
}

func between(s, a, b string) string {
	i := strings.Index(s, a)
	if i < 0 {
		return ""
	}
	if j := strings.Index(s[i+len(a):], b); j >= 0 {
		return s[i : i+len(a)+j]
	}
	return s[i:]
}

// styleGuide is what the AI learns from a style: its description, its taste rules, and its own drawing code as a reference.
func styleGuide(s Skill) string {
	b, _ := os.ReadFile(filepath.Join(s.Dir, "SKILL.md"))
	md := string(b)
	var sb strings.Builder
	fmt.Fprintf(&sb, "STYLE: %s\n%s\n\n", s.Name, s.Description)
	for _, h := range []string{"## Look", "## Style", "## Taste", "## Design", "## Rules"} {
		if sec := between(md, h, "\n## "); sec != "" {
			sb.WriteString(sec + "\n")
		}
	}
	eng := filepath.Join(s.Dir, "engine")
	switch {
	case s.Kind == "quick":
		sb.WriteString("\nREFERENCE CODE of this style, from ANOTHER video. Learn its colours, line work, materials, lighting, shaders, textures and way of moving, and reuse its small helpers where they help. Do NOT reproduce its subject, its story or its layout: draw this video's own scene. It runs in a different page (gsap timeline, its own canvas, SPEC); yours must follow the rules above.\n```html\n" + readHead(filepath.Join(s.Dir, "template.html"), 44000) + "\n```\n")
	case exists(filepath.Join(eng, "src", "human.js")):
		src := filepath.Join(eng, "src")
		sb.WriteString("\nSTYLE MODULES you can import, for example: import { makeHuman } from 'style/human.js'. Use them for people and props, and build anything else this scene needs yourself in the same look.\n" +
			signatures(src, "human.js", "props.js", "anim.js", "materials.js", "textures.js") +
			"\nhuman.js:\n```js\n" + readHead(filepath.Join(src, "human.js"), 20000) + "\n```\nanim.js:\n```js\n" + readHead(filepath.Join(src, "anim.js"), 4000) +
			"\n```\nThe style's sky, light and stage (main.js, not importable: copy what you need):\n```js\n" + clip(between(string(must(filepath.Join(src, "main.js"))), "export function skyMaterial", "const composer"), 5000) +
			"\n```\nExample shots from ANOTHER video, to learn the craft and not to copy:\n```js\n" + readHead(filepath.Join(src, "shots.js"), 12000) + "\n```\n")
	case exists(filepath.Join(eng, "template", "web", "chars.js")):
		web := filepath.Join(eng, "template", "web")
		sb.WriteString("\nSTYLE MODULE you can import: import { drawStick, drawCloud, puff, kf } from 'style/stick.js'. It holds everything listed here (all take the 2D context first; pass S.ctx). It assumes a 1080 x 1920 frame.\n" +
			signatures(web, "lib.js", "chars.js", "env.js") +
			"\nchars.js:\n```js\n" + readHead(filepath.Join(web, "chars.js"), 15500) + "\n```\nExample shots from ANOTHER video, to learn the craft and not to copy:\n```js\n" + readHead(filepath.Join(web, "shots.js"), 14000) + "\n```\n")
	}
	return sb.String()
}

func exists(p string) bool { _, err := os.Stat(p); return err == nil }
func must(p string) []byte { b, _ := os.ReadFile(p); return b }

type sceneAsk struct {
	N        int      `json:"n"`
	Seconds  float64  `json:"seconds"`
	W        int      `json:"w"`
	H        int      `json:"h"`
	Code     string   `json:"code"`
	Problems []string `json:"problems"`
}

type sceneRow struct {
	ID, Skill, Shot, Words string
	Sentences              []int
	Take                   int
	Fixes                  []string // changes asked for on the animation that is there, oldest first
}

type renderIn struct {
	Title, Type string
	Look        json.RawMessage
	Sentences   []struct{ Text, Speaker string }
	Scenes      []sceneRow
}

func (p renderIn) narration(i int) string {
	var l []string
	for _, k := range p.Scenes[i].Sentences {
		l = append(l, p.Sentences[k].Text)
	}
	return strings.Join(l, " ")
}

// speakers says which characters speak in a scene, and what.
func (p renderIn) speakers(i int) string {
	var sb strings.Builder
	for _, k := range p.Scenes[i].Sentences {
		if s := p.Sentences[k]; s.Speaker != "" {
			fmt.Fprintf(&sb, "- %s says: %q\n", s.Speaker, s.Text)
		}
	}
	return sb.String()
}

// sceneKey names a finished scene by everything it was written from, so only a changed scene is written again.
// The voice is left out on purpose: scenes read their timing when they are drawn.
func (p renderIn) sceneKey(i, w, h int) string { return p.keyWith(i, w, h, p.Scenes[i].Fixes) }

func (p renderIn) keyWith(i, w, h int, fixes []string) string {
	s := p.Scenes[i]
	all := []any{s.Skill, s.Shot, s.Words, s.Take, p.narration(i), string(p.Look), w, h}
	if len(fixes) > 0 {
		all = append(all, fixes)
	}
	if who := p.speakers(i); who != "" {
		all = append(all, who)
	}
	b, _ := json.Marshal(all)
	x := sha1.Sum(b)
	return hex.EncodeToString(x[:])[:24]
}

// workerScene gives the worker one scene's code: the saved one, a new one, or a corrected one when it reports problems.
func (a *App) workerScene(c *fiber.Ctx) error {
	job := c.Params("id")
	var in sceneAsk
	if json.Unmarshal(c.Body(), &in) != nil {
		return fiber.NewError(400, "bad request")
	}
	var user, pid string
	var raw json.RawMessage
	if err := a.db.QueryRow(c.Context(), `SELECT user_id,project_id,payload FROM jobs WHERE id=$1`+myJob+` AND type IN ('render_video','studio')`, job).Scan(&user, &pid, &raw); err != nil {
		return fiber.NewError(409, "That job is no longer running.")
	}
	var p renderIn
	if json.Unmarshal(raw, &p) != nil || in.N < 0 || in.N >= len(p.Scenes) || in.W < 100 || in.H < 100 || in.W > 4000 || in.H > 4000 {
		return fiber.NewError(400, "bad request")
	}
	key := p.sceneKey(in.N, in.W, in.H)
	load := func(k string) (code string) {
		a.db.QueryRow(c.Context(), `SELECT code FROM scenes WHERE project_id=$1 AND key=$2`, pid, k).Scan(&code)
		return
	}
	if len(in.Problems) == 0 {
		if code := load(key); code != "" {
			return c.JSON(fiber.Map{"code": code, "saved": true})
		}
	}
	sk := a.findSkill(p.Scenes[in.N].Skill)
	if sk == nil || !sk.Usable {
		return fiber.NewError(400, fmt.Sprintf("Scene %d uses a style that is not available. Pick another.", in.N+1))
	}
	sibling := ""
	from := -1
	for _, i := range p.relatives(in.N) {
		if sibling = load(p.sceneKey(i, in.W, in.H)); sibling != "" {
			from = i
			break
		}
	}
	have := 0
	if from >= 0 {
		for _, m := range castOn(p.Look, p.Scenes[from].Shot) {
			if contains(castOn(p.Look, p.Scenes[in.N].Shot), m) {
				have++
			}
		}
	}
	earlier := 0
	if code, ep := a.earlierScene(c.Context(), pid, p, in.N, have); code != "" {
		sibling, earlier = code, ep
	}
	// a scene with changes asked for starts from the newest version that is already drawn
	ask := p.Scenes[in.N].Fixes
	base := ""
	for n := len(ask) - 1; n >= 0 && base == ""; n-- {
		if base = load(p.keyWith(in.N, in.W, in.H, ask[:n])); base != "" {
			ask = ask[n:]
		}
	}
	// writing stops when the person cancels, instead of running on for minutes
	ctx, cancel := a.whileRunning(job)
	defer cancel()
	cn, err := a.loadConn(ctx, user, "")
	if err != nil {
		return err
	}
	cn.Tag = fmt.Sprintf("%s:%d", job, in.N)
	txt, u, err := a.Complete(ctx, cn, sceneSystem, scenePrompt(p, in, styleGuide(*sk), sibling, from, earlier)+changes(ask, base, in.Code == ""))
	if ctx.Err() != nil {
		return fiber.NewError(409, "That job is no longer running.")
	}
	if l := asLimit(err); l != nil {
		at := int64(0)
		if !l.At.IsZero() {
			at = l.At.Unix()
		}
		return c.Status(429).JSON(fiber.Map{"error": l.explain(), "resetsAt": at})
	}
	if err != nil {
		a.setStatus(user, cn.ID, "failed", err.Error())
		return fiber.NewError(502, "The AI writer did not answer. "+hint(cn.Provider, err.Error()))
	}
	a.recordUsage(user, cn.ID, u)
	by := strings.TrimSpace(cn.Provider + " " + cn.Model)
	code, err := extractCode(txt)
	if err != nil {
		return c.JSON(fiber.Map{"code": "", "problem": err.Error(), "in": u.In, "out": u.Out, "by": by})
	}
	return c.JSON(fiber.Map{"code": code, "saved": false, "in": u.In, "out": u.Out, "by": by})
}

// workerSceneSave keeps a scene once it passed its checks, so the next render reuses it.
func (a *App) workerSceneSave(c *fiber.Ctx) error {
	var in sceneAsk
	var pid string
	var raw json.RawMessage
	var p renderIn
	if json.Unmarshal(c.Body(), &in) != nil || in.Code == "" || len(in.Code) > 200_000 {
		return fiber.NewError(400, "bad request")
	}
	if err := a.db.QueryRow(c.Context(), `SELECT project_id,payload FROM jobs WHERE id=$1`+myJob+` AND type IN ('render_video','studio')`, c.Params("id")).Scan(&pid, &raw); err != nil {
		return fiber.NewError(409, "That job is no longer running.")
	}
	if json.Unmarshal(raw, &p) != nil || in.N < 0 || in.N >= len(p.Scenes) {
		return fiber.NewError(400, "bad request")
	}
	if _, err := a.db.Exec(c.Context(), `INSERT INTO scenes(project_id,key,code) VALUES($1,$2,$3) ON CONFLICT(project_id,key) DO UPDATE SET code=excluded.code`, pid, p.sceneKey(in.N, in.W, in.H), in.Code); err != nil {
		return err
	}
	a.db.Exec(c.Context(), `UPDATE jobs SET attempts=0 WHERE id=$1`, c.Params("id")) // it gets further each time, so stops do not add up
	return c.JSON(fiber.Map{"ok": true})
}

// relatives lists the scenes this one could take its characters from, best first: those that show the same members of the
// cast, then the earliest. Only scenes in the same style count.
func (p renderIn) relatives(n int) []int {
	shows := func(i int) []string { return castOn(p.Look, p.Scenes[i].Shot) }
	mine, score, out := shows(n), map[int]int{}, []int{}
	for i := range p.Scenes {
		if i == n || p.Scenes[i].Skill != p.Scenes[n].Skill {
			continue
		}
		for _, c := range shows(i) {
			if contains(mine, c) {
				score[i]++
			}
		}
		out = append(out, i)
	}
	slices.SortStableFunc(out, func(a, b int) int { return score[b] - score[a] })
	return out
}

func scenePrompt(p renderIn, in sceneAsk, guide, sibling string, from, earlier int) string {
	s := p.Scenes[in.N]
	var sb strings.Builder
	fmt.Fprintf(&sb, sceneContract, in.W, in.H)
	sb.WriteString("\n\n" + guide)
	fmt.Fprintf(&sb, "\nTHE VIDEO: %q (%s), scene %d of %d, about %.1f seconds.\nShared look, the same in every scene: %s\n", p.Title, p.Type, in.N+1, len(p.Scenes), in.Seconds, p.Look)
	for i := range p.Scenes {
		if len(p.Scenes) > 14 && i > 0 && (i < in.N-3 || i > in.N+3) { // a long video: only the opening and the neighbours
			continue
		}
		mark := ""
		if i == in.N {
			mark = "  <- YOU ANIMATE THIS ONE"
		}
		fmt.Fprintf(&sb, "Scene %d says %q and shows: %s%s\n", i+1, p.narration(i), orDefault(p.Scenes[i].Shot, "(your choice: show the meaning of the words)"), mark)
	}
	if sibling != "" && earlier > 0 {
		fmt.Fprintf(&sb, "\nA SCENE OF EPISODE %d of the same series is shown here. People follow these characters from episode to episode, so anyone who also appears in your scene must look exactly the same: copy those drawing functions, with their colours and proportions. Its frame may have another shape. Everything else (place, camera, action) must be your own.\n```js\n%s\n```\n", earlier, clip(sibling, 24000))
	} else if sibling != "" {
		fmt.Fprintf(&sb, "\nSCENE %d OF THIS VIDEO is already animated. Anyone or anything that also appears in your scene must look the same: copy those drawing functions. Everything else (place, camera, action) must be your own.\n```js\n%s\n```\n", from+1, clip(sibling, 24000))
	}
	fmt.Fprintf(&sb, "\nYOUR SCENE\nNarration, which is the scene's own voice: %q\nWhat happens: %s\nWords allowed in the picture: %s\n", p.narration(in.N), orDefault(s.Shot, "You decide: show the meaning of the narration with characters, objects and action."), orDefault(s.Words, "none"))
	if who := p.speakers(in.N); who != "" {
		sb.WriteString("Characters who speak here, each in their own voice. Show the one who is speaking, and move their mouth with S.talk(t, name), using exactly this name:\n" + who)
	}
	if in.Seconds > 9 {
		sb.WriteString("This is a long scene. Give it two or three beats that follow the sentences, each with its own action, distance or camera setup, all from the same set and the same drawing functions. It must never repeat a loop or stand still.\n")
	}
	if len(in.Problems) > 0 && in.Code != "" {
		sb.WriteString("\nYOUR PREVIOUS VERSION was drawn and checked. Fix every problem listed, keep what works, and reply with the whole corrected module.\nProblems:\n- " + clip(strings.Join(in.Problems, "\n- "), 4000) + "\n```js\n" + clip(in.Code, 120000) + "\n```\n")
	} else if len(in.Problems) > 0 {
		sb.WriteString("\nYour previous reply could not be used: " + clip(strings.Join(in.Problems, " "), 600) + "\n")
	}
	return sb.String()
}
