package main

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/gofiber/fiber/v2"
)

const demoSkill = "---\nname: Demo\ndescription: a test style\n---\n# Demo\n\n## Spec\n```json\n{\"title\": \"Hi\", \"size\": 3, \"lines\": [\"a\"]}\n```\n"

func testApp(t *testing.T) *App {
	dir := t.TempDir()
	d := filepath.Join(dir, "demo")
	os.MkdirAll(d, 0o755)
	for n, c := range map[string]string{"SKILL.md": demoSkill, "build.py": "duration=lambda s: 4.0", "template.html": "<html>"} {
		os.WriteFile(filepath.Join(d, n), []byte(c), 0o644)
	}
	return &App{hub: newHub(), skillsDir: dir, dataDir: t.TempDir(), secret: []byte("0123456789abcdef")}
}

func TestSplitSentencesKeepsWords(t *testing.T) {
	got := splitSentences("Hello there. It costs 2.5 pesos!\nNo dot here\n\n  Last one?  ")
	want := []string{"Hello there.", "It costs 2.5 pesos!", "No dot here", "Last one?"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%q", got)
	}
}

func TestCleanScript(t *testing.T) {
	m, err := cleanScript(map[string]any{"sentences": []any{"plain", map[string]any{"text": " x ", "emotion": "furious"}, map[string]any{"text": ""}, 5.0}})
	if err != nil {
		t.Fatal(err)
	}
	l := m["sentences"].([]any)
	if len(l) != 2 || l[1].(map[string]any)["text"] != "x" || l[1].(map[string]any)["emotion"] != "conversational" {
		t.Fatalf("%v", l)
	}
	if _, err := cleanScript(map[string]any{"sentences": "no"}); err == nil {
		t.Fatal("an empty script must be refused")
	}
}

func state(mod func(m map[string]any)) json.RawMessage {
	m := map[string]any{
		"script": map[string]any{"sentences": []any{map[string]any{"text": "One."}, map[string]any{"text": "Two."}}},
		"scenes": []any{map[string]any{"id": "s1", "skill": "demo", "sentences": []any{0.0, 1.0}, "shot": " A cat sits. ", "code": "evil()", "template": "/etc/passwd"}},
		"audio":  map[string]any{"provider": "kokoro", "voice": "af_heart", "speed": 9.0},
	}
	if mod != nil {
		mod(m)
	}
	b, _ := json.Marshal(m)
	return b
}

func TestRenderPayloadIsSafe(t *testing.T) {
	p, err := testApp(t).renderPayload("", "T", state(nil), "", "", false)
	if err != nil {
		t.Fatal(err)
	}
	sc := p["scenes"].([]fiber.Map)[0]
	if len(sc) != 10 || sc["shot"] != "A cat sits." {
		t.Fatalf("unknown fields reached the worker: %v", sc)
	}
	if p["audio"].(fiber.Map)["speed"] != 1.3 || p["resolution"] != "720p" {
		t.Fatalf("%v", p)
	}
}

func TestRenderPayloadRefusesBadInput(t *testing.T) {
	a := testApp(t)
	scene := func(m map[string]any) map[string]any { return m["scenes"].([]any)[0].(map[string]any) }
	for name, c := range map[string]struct {
		mod  func(map[string]any)
		res  string
		want string
	}{
		"path as style":  {func(m map[string]any) { scene(m)["skill"] = "../../evil" }, "", "not available"},
		"index outside":  {func(m map[string]any) { scene(m)["sentences"] = []any{0.0, 7.0} }, "", "no longer exists"},
		"index twice":    {func(m map[string]any) { scene(m)["sentences"] = []any{0.0, 0.0} }, "", "no longer exists"},
		"no narration":   {func(m map[string]any) { scene(m)["sentences"] = []any{} }, "", "has no narration"},
		"empty sentence": {func(m map[string]any) { m["script"] = map[string]any{"sentences": []any{map[string]any{"text": " "}}} }, "", "is empty"},
		"no script":      {func(m map[string]any) { delete(m, "script") }, "", "Write the script"},
		"voice path":     {func(m map[string]any) { m["audio"] = map[string]any{"provider": "elevenlabs", "voice": "../user"} }, "", "Choose a voice"},
		"4K":             {nil, "4K", "720p or 1080p"},
	} {
		_, err := a.renderPayload("", "T", state(c.mod), c.res, "", false)
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestCleanScenesCoversEverySentence(t *testing.T) {
	a := testApp(t)
	_, usable := a.catalogue(nil)
	got, err := cleanScenes([]map[string]any{{"skill": "nope", "sentences": []any{0.0, 0.0, 9.0}, "transition": "spin"}}, usable, 3)
	if err != nil || len(got) != 1 {
		t.Fatalf("%v %v", got, err)
	}
	if long, _ := cleanScenes([]map[string]any{{"sentences": []any{0.0}}, {"sentences": []any{5.0}}}, usable, 6); len(long) != 4 || !reflect.DeepEqual(long[1]["sentences"], []int{1, 2, 3}) || !reflect.DeepEqual(long[2]["sentences"], []int{4}) {
		t.Fatalf("%v", long)
	}
	if !reflect.DeepEqual(got[0]["sentences"], []int{0, 1, 2}) || got[0]["transition"] != "cut" {
		t.Fatalf("%v", got)
	}
}

func TestSceneKeyChangesOnlyWithItsOwnScene(t *testing.T) {
	p := renderIn{Look: json.RawMessage(`{}`), Sentences: []struct{ Text, Speaker string }{{Text: "One."}, {Text: "Two."}}, Scenes: []sceneRow{{Skill: "a", Shot: "x", Sentences: []int{0}}, {Skill: "a", Shot: "y", Sentences: []int{1}}}}
	k0, k1 := p.sceneKey(0, 1080, 1920), p.sceneKey(1, 1080, 1920)
	p.Scenes[1].Take = 1
	if p.sceneKey(0, 1080, 1920) != k0 || p.sceneKey(1, 1080, 1920) == k1 || p.sceneKey(0, 1920, 1080) == k0 {
		t.Fatal("a scene must be written again when it changed, and only then")
	}
}

func TestExtractCode(t *testing.T) {
	for in, ok := range map[string]bool{"Sure!\n```js\nexport default function scene(S) { return (t) => {} }\n```\nDone": true, "export default (S) => (t) => {}": true, "I cannot do that": false, "```js\nconst a = 1\n```": false} {
		if got, err := extractCode(in); (err == nil) != ok || strings.Contains(got, "```") {
			t.Errorf("%q: %q %v", in, got, err)
		}
	}
}

func TestCleanLook(t *testing.T) {
	l := cleanLook(json.RawMessage(`{"palette":["#ff0000","red",5],"world":"a roof","cast":[{"name":"Cat","design":"round"},{"design":"x"}]}`))
	if len(l["palette"].([]string)) != 1 || len(l["cast"].([]fiber.Map)) != 1 || cleanLook(nil)["world"] != "" {
		t.Fatalf("%v", l)
	}
}

func TestFetchPageRefusesPrivateAddresses(t *testing.T) {
	for _, u := range []string{"http://127.0.0.1:8787/api/health", "http://localhost/", "http://10.0.0.1/", "http://169.254.169.254/latest", "http://[::1]/", "file:///etc/passwd"} {
		if _, err := fetchPage(context.Background(), u); err == nil {
			t.Errorf("%s was read", u)
		}
	}
}

func TestEncryptRoundTrip(t *testing.T) {
	a := testApp(t)
	b, _ := a.encrypt("sk-test")
	if strings.Contains(string(b), "sk-test") {
		t.Fatal("stored in the clear")
	}
	if p, err := a.decrypt(b); err != nil || p != "sk-test" {
		t.Fatal(p, err)
	}
	b[len(b)-1] ^= 1
	if _, err := a.decrypt(b); err == nil {
		t.Fatal("tampering was not noticed")
	}
}

func TestPasswordRules(t *testing.T) {
	if checkPassword("short") == nil || checkPassword(strings.Repeat("a", 73)) == nil || checkPassword("long enough") != nil {
		t.Fatal("wrong password rules")
	}
}

func TestRenderPayloadSkipsUnusedNarration(t *testing.T) {
	p, err := testApp(t).renderPayload("", "T", state(func(m map[string]any) {
		m["scenes"].([]any)[0].(map[string]any)["sentences"] = []any{1.0}
	}), "", "", false)
	if err != nil {
		t.Fatal(err)
	}
	if l := p["sentences"].([]map[string]any); len(l) != 1 || l[0]["text"] != "Two." || p["scenes"].([]fiber.Map)[0]["sentences"].([]int)[0] != 0 {
		t.Fatalf("%v", p)
	}
}

func st(kind string, t0, t1 int64) step {
	s := step{Kind: kind, T0: t0}
	if t1 >= 0 {
		s.T1 = &t1
	}
	return s
}

func TestShareAddsUp(t *testing.T) {
	// two scenes at once share the time, a waiting scene takes none, and the hours a video was stopped are left out
	el, p := share([]step{st("voice", 0, 1000), st("write", 1000, 5000), st("draw", 3000, 5000), st("wait", 3000, 5000), st("limit", 5000, 6000), st("write", 9_000_000, -1)}, 9_001_000)
	if el != 7000 || p["write"] != 4000 || p["draw"] != 1000 || p["wait"] != 0 || p["limit"] != 1000 || p["voice"] != 1000 {
		t.Fatal(el, p)
	}
	if el, p = share(nil, 5); el != 0 || len(p) != 0 {
		t.Fatal(el, p)
	}
}

func TestLimitIsRecognized(t *testing.T) {
	l := asLimit(errors.New("LIMIT:1700000000|You've hit your limit"))
	if l == nil || l.At.Unix() != 1700000000 || l.Msg != "You've hit your limit" {
		t.Fatal(l)
	}
	if asLimit(errors.New("api.anthropic.com returned 429: slow down")) == nil || asLimit(errors.New("no such model")) != nil || asLimit(nil) != nil {
		t.Fatal("wrong")
	}
}

func TestForgottenSentenceStaysInOrder(t *testing.T) {
	sc, err := cleanScenes([]map[string]any{{"sentences": []any{4.0, 5.0}}, {"sentences": []any{0.0, 1.0}}}, []Skill{{ID: "x"}}, 7)
	if err != nil || len(sc) != 2 || !reflect.DeepEqual(sc[0]["sentences"], []int{0, 1, 2, 3}) || !reflect.DeepEqual(sc[1]["sentences"], []int{4, 5, 6}) {
		t.Fatal(sc, err)
	}
}

func TestRelativesShareTheCast(t *testing.T) {
	p := renderIn{Look: json.RawMessage(`{"cast":[{"name":"Miso"},{"name":"Old Ben"}]}`), Scenes: []sceneRow{{Skill: "a", Shot: "A street."}, {Skill: "a", Shot: "Old Ben waves."}, {Skill: "b", Shot: "old ben"}, {Skill: "a", Shot: "old ben and Miso"}}}
	if got := p.relatives(3); !reflect.DeepEqual(got, []int{1, 0}) {
		t.Fatal(got)
	}
}

func TestSceneNamesOnlyChangeWithTheScene(t *testing.T) {
	p := renderIn{Look: json.RawMessage(`{}`), Sentences: []struct{ Text, Speaker string }{{Text: "Hi."}}, Scenes: []sceneRow{{Skill: "a", Shot: "b", Sentences: []int{0}}}}
	b, _ := json.Marshal([]any{"a", "b", "", 0, "Hi.", "{}", 1080, 1920})
	x := sha1.Sum(b)
	if p.sceneKey(0, 1080, 1920) != hex.EncodeToString(x[:])[:24] {
		t.Fatal("scenes saved before Studio would be drawn again")
	}
	p.Scenes[0].Fixes = []string{"Move the cat"}
	if p.sceneKey(0, 1080, 1920) == p.keyWith(0, 1080, 1920, nil) {
		t.Fatal("a change asked for must give a new scene")
	}
	if s := changes([]string{"Move the cat"}, "OLD", true); !strings.Contains(s, "Move the cat") || !strings.Contains(s, "OLD") || changes(nil, "OLD", true) != "" {
		t.Fatal(s)
	}
}

func TestScenesCutInStudioAreNotDrawn(t *testing.T) {
	st := state(func(m map[string]any) {
		m["studio"] = map[string]any{"v": 2, "known": []string{"s1"}, "items": []any{map[string]any{"kind": "video", "src": "m"}}}
	})
	p, err := testApp(t).renderPayload("", "T", st, "", "", false)
	if err != nil || len(p["scenes"].([]fiber.Map)) != 0 || len(p["sentences"].([]map[string]any)) != 0 {
		t.Fatal(p, err)
	}
	if p, err = testApp(t).renderPayload("", "T", st, "", "", true); err != nil || len(p["scenes"].([]fiber.Map)) != 1 {
		t.Fatal(p, err)
	}
	if keep, own := studioScenes(json.RawMessage(`{"clips":[{"start":0}]}`)); keep != nil || own {
		t.Fatal("the first Studio's data must not hide scenes")
	}
}

func TestTongue(t *testing.T) {
	for in, want := range map[string]string{"Taglish (Tagalog + English)": "Taglish", "Taglish": "Taglish", "Filipino": "Filipino", "Tagalog": "Filipino", "English": "English", "Spanish": "", "": ""} {
		if got := tongue(in); got != want {
			t.Errorf("tongue(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSpeakerStaysOutOfTheText(t *testing.T) {
	m, err := cleanScript(map[string]any{"sentences": []any{map[string]any{"speaker": "Nanay", "text": "Nanay: Kumain ka na?"}, map[string]any{"speaker": "Narrator", "text": "Tahimik siya."}, map[string]any{"speaker": "Marco", "text": "Opo."}}})
	if err != nil {
		t.Fatal(err)
	}
	l := m["sentences"].([]any)
	a, b := l[0].(map[string]any), l[1].(map[string]any)
	if a["text"] != "Kumain ka na?" || a["speaker"] != "Nanay" || b["speaker"] != nil {
		t.Fatalf("%v %v", a, b)
	}
}

func TestSpeakersChangeTheScene(t *testing.T) {
	mk := func(who string) renderIn {
		return renderIn{Look: json.RawMessage(`{}`), Sentences: []struct{ Text, Speaker string }{{"Hi.", who}}, Scenes: []sceneRow{{Skill: "a", Shot: "b", Sentences: []int{0}}}}
	}
	if mk("").sceneKey(0, 1, 1) == mk("Marco").sceneKey(0, 1, 1) {
		t.Fatal("a scene must be drawn again when somebody else says its line")
	}
	if p := scenePrompt(mk("Marco"), sceneAsk{W: 1, H: 1, Seconds: 3}, "", "", 0, 0); !strings.Contains(p, "- Marco says:") {
		t.Fatal("the scene writer must know who speaks")
	}
}
