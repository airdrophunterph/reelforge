package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/gofiber/fiber/v2"
)

func extractJSON(s string, out any) error {
	i, j := strings.Index(s, "{"), strings.LastIndex(s, "}")
	if i < 0 || j <= i {
		return errors.New("the AI did not return JSON")
	}
	return json.Unmarshal([]byte(s[i:j+1]), out)
}

// askJSON calls the brain, parses JSON, and retries once with the parse error so a flaky reply does not fail the user.
func (a *App) askJSON(ctx context.Context, user string, system, prompt string, out any) (used Usage, err error) {
	cn, err := a.loadConn(ctx, user, "")
	if err != nil {
		return used, err
	}
	var last error
	p := prompt
	for try := 0; try < 2; try++ {
		txt, u, err := a.Complete(ctx, cn, system, p)
		for l := asLimit(err); l != nil; l = asLimit(err) {
			if e := a.waitForPlan(ctx, l); e != nil {
				return Usage{}, e
			}
			txt, u, err = a.Complete(ctx, cn, system, p)
		}
		used.In, used.Out = used.In+u.In, used.Out+u.Out
		if err != nil {
			a.setStatus(user, cn.ID, "failed", err.Error())
			return used, fiber.NewError(502, "The AI writer did not answer. "+hint(cn.Provider, err.Error()))
		}
		a.recordUsage(user, cn.ID, u)
		if cn.Status != "ok" {
			a.setStatus(user, cn.ID, "ok", "Answered a request.")
		}
		if last = extractJSON(txt, out); last == nil {
			return used, nil
		}
		p = prompt + "\n\nYour previous reply was not valid JSON (" + last.Error() + "). Reply with ONLY one JSON object."
	}
	return used, fiber.NewError(502, "The AI writer answered in a form Reelforge could not read. Try again.")
}

type StoryIn struct {
	Type   string          `json:"type"`
	Topic  json.RawMessage `json:"topic"`
	Config map[string]any  `json:"config"`
	Brand  map[string]any  `json:"brand"`
	Script json.RawMessage `json:"script"`
	Styles []string        `json:"styles"`
	Scene  json.RawMessage `json:"scene"`
	Look   json.RawMessage `json:"look"`
	Audio  map[string]any  `json:"audio"`
	Note   string          `json:"note"`
	// the saved video this belongs to, so that an episode knows its series
	Project string `json:"project"`
	series  *inSeries
}

const scriptSystem = `You are a senior short-form video scriptwriter. You write narration that sounds spoken, specific and honest.
Rules: no fabricated statistics or quotes; no misleading clickbait; no filler introductions; each sentence 6 to 16 words so it can be voiced one sentence at a time.
If the language is Taglish, mix Tagalog and English the way Filipinos actually talk. Reply with ONE JSON object and nothing else.`

func (a *App) topicText(ctx context.Context, raw json.RawMessage) (string, error) {
	var t struct{ Mode, Text, URL string }
	json.Unmarshal(raw, &t)
	txt := strings.TrimSpace(t.Text)
	if t.URL != "" {
		page, err := fetchPage(ctx, t.URL)
		if err != nil {
			return "", fiber.NewError(400, "Could not read that web page. "+pageProblem(err))
		}
		txt += "\n\nSOURCE PAGE TEXT (" + t.URL + "):\n" + page
	}
	if txt == "" {
		return "", fiber.NewError(400, "Say what the video is about first.")
	}
	return txt, nil
}

func pageProblem(err error) string {
	switch {
	case strings.Contains(err.Error(), "not public"):
		return "Only public pages work."
	case strings.Contains(err.Error(), "http and https"):
		return "Use a link that starts with https://."
	}
	return "Check the link, or paste the text instead."
}

var reTags = regexp.MustCompile(`(?s)<(script|style)[^>]*>.*?</(script|style)>|<[^>]+>`)

// fetchPage reads a public web page for the topic step. Private, loopback and link-local addresses are refused (SSRF).
func fetchPage(ctx context.Context, raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return "", errors.New("only http and https links work")
	}
	d := &net.Dialer{Timeout: 8 * time.Second, Control: func(_, addr string, _ syscall.RawConn) error {
		h, _, _ := net.SplitHostPort(addr)
		ip := net.ParseIP(h)
		if ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsUnspecified() || ip.IsLinkLocalMulticast() {
			return errors.New("that address is not public")
		}
		return nil
	}}
	cl := &http.Client{Timeout: 12 * time.Second, Transport: &http.Transport{DialContext: d.DialContext}}
	req, _ := http.NewRequestWithContext(ctx, "GET", raw, nil)
	req.Header.Set("User-Agent", "ReelforgeBot/0.1")
	r, err := cl.Do(req)
	if err != nil {
		return "", err
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	t := strings.Join(strings.Fields(reTags.ReplaceAllString(string(b), " ")), " ")
	if len(t) > 6000 {
		t = strings.ToValidUTF8(t[:6000], "")
	}
	return t, nil
}

func cfgStr(m map[string]any, k, d string) string {
	if v, ok := m[k]; ok {
		if s, ok := v.(string); ok && s != "" {
			return s
		}
		if f, ok := v.(float64); ok {
			return fmt.Sprint(f)
		}
	}
	return d
}

func (a *App) aiScript(c *fiber.Ctx) error {
	var in StoryIn
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	user := uid(c)
	return slowly(c, func(ctx context.Context) (any, error) { return a.writeScript(ctx, user, in) })
}

// writeScript writes the narration. For an episode of a series it also notes which version of the episode before it follows.
func (a *App) writeScript(ctx context.Context, user string, in StoryIn) (map[string]any, error) {
	in.series = a.seriesOf(ctx, user, in.Project)
	out, err := a.writeNarration(ctx, user, in)
	if err == nil && in.series != nil {
		if prev := in.series.before(); prev != nil && prev.N == in.series.N-1 {
			out["after"] = wordsHash(prev.Lines)
		}
	}
	return out, err
}

func (a *App) writeNarration(ctx context.Context, user string, in StoryIn) (map[string]any, error) {
	var t struct{ Mode, Text string }
	json.Unmarshal(in.Topic, &t)
	if t.Mode == "script" { // the person's own words: split, never rewritten
		l := splitSentences(t.Text)
		if len(l) == 0 {
			return nil, fiber.NewError(400, "Paste your script first.")
		}
		if len(l) > maxSentences {
			return nil, fiber.NewError(400, fmt.Sprintf("That script has %d sentences. Keep it to %d or fewer.", len(l), maxSentences))
		}
		if s := spokenSeconds(l); s > tooLong {
			return nil, fiber.NewError(400, lengthMsg(s))
		}
		sents := []any{}
		for _, x := range l {
			sents = append(sents, map[string]any{"text": x})
		}
		return cleanScript(map[string]any{"sentences": sents})
	}
	topic, err := a.topicText(ctx, in.Topic)
	if err != nil {
		return nil, err
	}
	if in.series != nil {
		topic += "\n\n" + in.series.forScript()
	}
	dur := cfgStr(in.Config, "duration", "30")
	var secs float64
	fmt.Sscanf(dur, "%f", &secs)
	if secs < 10 {
		secs = 30
	}
	if secs = min(secs, maxSeconds); secs > longVideo {
		return a.writeLongScript(ctx, user, in, topic, secs)
	}
	words := int(secs * 2.3)
	speaker, actors := a.actors(in)
	brand, _ := json.Marshal(in.Brand)
	prompt := fmt.Sprintf(`Video type: %s
Topic / material:
%s

Language: %s | Audience: %s | Tone: %s | Platform: %s | Target length: %.0f seconds (about %d spoken words)
Brand kit (may be empty): %s
Previous script to improve (may be empty): %s
Extra instruction (may be empty): %s

Do this in order:
1. Write 10 genuinely different hooks (different mechanisms: question, contrast, number-free specific claim, story-start, myth-bust, ...).
2. Choose the strongest one by index, with a one-line reason.
3. Write the narration as an array of sentences that starts with the chosen hook, builds with cause and effect, and ends with a payoff and a call to action.%s
4. Optionally give a loop_ending line that echoes the hook so the video loops.
Give each sentence an "emotion" from: conversational, happy, sad, excited, angry, dramatic, suspenseful, disappointed, sarcastic, nervous, romantic, serious, motivational, humorous.

JSON shape:
{"title":"...","hooks":[{"text":"...","mechanism":"..."}],"chosen":0,"why":"...","sentences":[{%s"text":"...","emotion":"conversational"}],"cta":"...","loop_ending":"..."}`,
		orDefault(in.Type, "explainer"), topic, cfgStr(in.Config, "language", "English"), cfgStr(in.Config, "audience", "general"),
		cfgStr(in.Config, "tone", "friendly"), cfgStr(in.Config, "platform", "TikTok / Reels / Shorts"), secs, words, brand, string(in.Script), in.Note, actors, speaker)
	var out map[string]any
	if err := a.timed(ctx, "script", "", 1, func() (Usage, error) { return a.askJSON(ctx, user, scriptSystem, prompt, &out) }); err != nil {
		return nil, err
	}
	script, err := cleanScript(out)
	if err != nil {
		return nil, err
	}
	return a.tighten(ctx, user, script, words, secs), nil
}

// actors asks for characters who speak for themselves, when the voices of this video can play them. It answers with the extra
// field in the reply's shape and the rules for it.
func (a *App) actors(in StoryIn) (string, string) {
	audio := map[string]any{}
	for k, v := range in.Audio {
		audio[k] = v
	}
	a.autoVoices(audio, cfgStr(in.Config, "language", "English"), in.Type)
	if !a.speaksInVoices(audio) {
		return "", ""
	}
	return `"speaker":"",`, `
   DIFFERENT VOICES. Every character is played by a voice of their own, so when there are people in the story, let them speak:
   - What a character says is a sentence of its own, in their own words as they would really talk, with "speaker" set to their name. The narrator's sentences have "speaker" "".
   - Use one short name per character, always the same: "Nanay", "Marco", "Aling Rosel". Two to four characters at most.
   - Let characters say about a third to half of the sentences, so that people hear them talk and answer each other. The first sentence and the ending may be theirs too.
   - "text" holds only what is said out loud. No name in front, no quotation marks around it, and no "sabi niya" or "he said" from the narrator, because the voice shows who speaks.
   - Characters are invented. Never make up words for a real person.
   - A topic without people, such as pure facts or steps, is told by the narrator alone. Do not force a character into it.`
}

func scriptWords(script map[string]any) int {
	n := 0
	l, _ := script["sentences"].([]any)
	for _, x := range l {
		if m, ok := x.(map[string]any); ok {
			t, _ := m["text"].(string)
			n += len(strings.Fields(t))
		}
	}
	return n
}

// tighten asks once for a shorter script when it came out clearly longer than asked, so a 2-minute video does not last
// 2 and a half. The first script stays when the second is not closer to the wished length, or does not come.
func (a *App) tighten(ctx context.Context, user string, script map[string]any, words int, secs float64) map[string]any {
	have := scriptWords(script)
	if float64(have) <= float64(words)*1.12 {
		return script
	}
	now, _ := json.Marshal(map[string]any{"title": script["title"], "sentences": script["sentences"]})
	prompt := fmt.Sprintf(`THIS SCRIPT IS TOO LONG: it has %d spoken words, and a video of %.0f seconds has room for %d.
Shorten it to between %d and %d words. Cut or join the least needed sentences and tighten the rest. Keep the first sentence, the story in its order, the facts, names and numbers, the payoff, the last sentence, the language and the voice. Add nothing new. Keep each sentence's emotion, and its "speaker" where it has one: characters keep speaking for themselves.

%s

JSON shape:
{"title":"...","sentences":[{"speaker":"","text":"...","emotion":"conversational"}]}`, have, secs, words, int(float64(words)*.92), int(float64(words)*1.05), now)
	var out map[string]any
	if a.timed(ctx, "script", "", 2, func() (Usage, error) { return a.askJSON(ctx, user, scriptSystem, prompt, &out) }) != nil {
		return script
	}
	short, err := cleanScript(map[string]any{"title": out["title"], "sentences": out["sentences"]})
	if err != nil {
		return script
	}
	if n := scriptWords(short); n >= have || n < words*7/10 {
		return script
	}
	script["sentences"] = short["sentences"]
	return script
}
