package main

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"

	"github.com/gofiber/fiber/v2"
)

/*
Videos over a minute and a half. One request for ten minutes of narration comes back short and thin, so the AI first plans the
whole story in parts and then writes each part to its own length. Scenes are longer too, because every scene costs minutes.
*/

const (
	maxSeconds = 600.0
	longVideo  = 100.0 // above this a script is written in parts, and scenes hold more narration
	tooLong    = 720.0 // spoken length is only an estimate before the voice is recorded, so there is some room
	atOnce     = 3     // as many requests as the worker answers at the same time
	planGroup  = 30    // sentences whose scenes are planned in one request
)

// spokenSeconds estimates how long sentences take to say. It fits videos made with the local voice within about 10%.
// wordsPace is how many words fit in a second, pauses included. Filipino and Taglish were measured on whole directed videos.
func wordsPace(language string) float64 {
	if l := tongue(language); l != "Taglish" && l != "Filipino" {
		return 2.55
	}
	return 2.35
}

func spokenSeconds(l []string) float64 {
	n := 0
	for _, s := range l {
		n += len(strings.Fields(s))
	}
	return float64(n)/2.9 + 0.3*float64(len(l))
}

func lengthMsg(s float64) string {
	return fmt.Sprintf("That script takes about %.0f minutes to say. The longest video is %.0f minutes.", s/60, maxSeconds/60)
}

// together runs f for 0 to n-1, a few at a time, and returns the first error.
func together(n int, f func(i int) error) error {
	var wg sync.WaitGroup
	var mu sync.Mutex
	var first error
	room := make(chan struct{}, atOnce)
	for i := range n {
		room <- struct{}{}
		mu.Lock()
		bad := first != nil
		mu.Unlock()
		if bad {
			break
		}
		wg.Add(1)
		go func() {
			defer func() {
				if r := recover(); r != nil {
					mu.Lock()
					first = fmt.Errorf("panic: %v", r)
					mu.Unlock()
				}
				<-room
				wg.Done()
			}()
			if err := f(i); err != nil {
				mu.Lock()
				if first == nil {
					first = err
				}
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	return first
}

type storyPart struct {
	Beats string `json:"beats"`
	Opens string `json:"opens"`
	Ends  string `json:"ends"`
}

func (a *App) writeLongScript(ctx context.Context, user string, in StoryIn, topic string, secs float64) (map[string]any, error) {
	parts := min(6, max(2, int(secs/110+.5)))
	pace := wordsPace(cfgStr(in.Config, "language", "English"))
	words := int(secs*pace) / parts
	brand, _ := json.Marshal(in.Brand)
	about := fmt.Sprintf(`Video type: %s
Topic / material:
%s

Language: %s | Audience: %s | Tone: %s | Platform: %s | Length: %.0f seconds
Brand kit (may be empty): %s
Extra instruction (may be empty): %s`, orDefault(in.Type, "explainer"), topic, cfgStr(in.Config, "language", "English"), cfgStr(in.Config, "audience", "general"),
		cfgStr(in.Config, "tone", "friendly"), cfgStr(in.Config, "platform", "YouTube"), secs, brand, in.Note)
	var plan struct {
		Title  string           `json:"title"`
		Hooks  []map[string]any `json:"hooks"`
		Chosen int              `json:"chosen"`
		Why    string           `json:"why"`
		Parts  []storyPart      `json:"parts"`
		CTA    string           `json:"cta"`
		Loop   string           `json:"loop_ending"`
	}
	speaker, actors := a.actors(in)
	old := ""
	if len(in.Script) > 2 {
		old = "\nPrevious script to improve: " + clip(string(in.Script), 14000)
	}
	err := a.timed(ctx, "script", "Story plan", 1, func() (Usage, error) {
		return a.askJSON(ctx, user, scriptSystem, about+old+fmt.Sprintf(`

PLAN a story for a long video. The narration itself is written later, part by part, by someone who sees only this plan.
1. Write 10 genuinely different hooks (different mechanisms). Choose the strongest by index, with a one-line reason.
2. Plan exactly %d parts of about %d spoken words each. The whole must build: every part raises a question or a problem that the next one answers, the stakes grow, and the last part pays off the hook.
For each part give "beats": 5 to 8 concrete things that happen or are explained, in order, with the exact facts to use (up to 140 words; no invented numbers or quotes), and the names of the characters in it; "opens": the idea of its first line, which must follow from the part before; "ends": the idea of its last line, which must make people want the next part. No beat may appear in two parts.

JSON shape:
{"title":"...","hooks":[{"text":"...","mechanism":"..."}],"chosen":0,"why":"...","parts":[{"beats":"...","opens":"...","ends":"..."}],"cta":"...","loop_ending":""}`, parts, words), &plan)
	})
	if err != nil {
		return nil, err
	}
	if len(plan.Parts) < 2 {
		return nil, fiber.NewError(502, "The AI writer did not plan the story. Try again.")
	}
	plan.Parts = plan.Parts[:min(len(plan.Parts), 8)]
	n := len(plan.Parts)
	words = int(secs*pace) / n
	hook := ""
	if plan.Chosen >= 0 && plan.Chosen < len(plan.Hooks) {
		hook, _ = plan.Hooks[plan.Chosen]["text"].(string)
	}
	outline, _ := json.Marshal(plan.Parts)
	got := make([][]any, n)
	err = together(n, func(i int) error {
		role := "It continues straight from the part before: no greeting, no recap, no \"in this part\"."
		if i == 0 {
			role = fmt.Sprintf("It opens the video. The first sentence is this hook, word for word: %q", hook)
		}
		if i == n-1 {
			role += fmt.Sprintf(" It ends the video: pay off the hook, then one short call to action: %q", plan.CTA)
			if in.series != nil {
				role += " Follow the rules above for how an episode ends."
			}
		}
		ask := fmt.Sprintf(`%s

THE STORY PLAN, %d parts: %s

WRITE ONLY PART %d OF %d as narration. %s
Length: %d to %d spoken words, which is about %d sentences. Cover its beats in order, with concrete detail, and leave the other parts' beats alone.
Vary the rhythm, keep cause and effect clear, and never pad.%s
Give each sentence an "emotion" from: conversational, happy, sad, excited, angry, dramatic, suspenseful, disappointed, sarcastic, nervous, romantic, serious, motivational, humorous.

JSON shape:
{"sentences":[{%s"text":"...","emotion":"conversational"}]}`, about, n, outline, i+1, n, role, words*9/10, words*11/10, words/11, actors, speaker)
		best := 0
		for try := 1; ; try++ {
			var out map[string]any
			if err := a.timed(ctx, "script", fmt.Sprintf("Part %d of %d", i+1, n), try, func() (Usage, error) { return a.askJSON(ctx, user, scriptSystem, ask, &out) }); err != nil {
				return err
			}
			m, err := cleanScript(out)
			if err != nil {
				return err
			}
			l := m["sentences"].([]any)
			w := 0
			for _, s := range l {
				w += len(strings.Fields(s.(map[string]any)["text"].(string)))
			}
			if off := max(w-words, words-w); try == 1 || off < best { // the version closest to the wished length is kept
				got[i], best = l, off
			}
			if try == 2 || (w >= words*17/20 && w <= words*56/50) {
				return nil
			}
			ask += fmt.Sprintf("\n\nYour last version had %d spoken words. It must have %d to %d. Last version: %s", w, words*9/10, words*11/10, clip(fmt.Sprint(textOf(l)), 6000))
		}
	})
	if err != nil {
		return nil, err
	}
	all := []any{}
	for _, l := range got {
		all = append(all, l...)
	}
	hooks := []any{}
	for _, h := range plan.Hooks {
		hooks = append(hooks, h)
	}
	return cleanScript(map[string]any{"title": plan.Title, "hooks": hooks, "chosen": plan.Chosen, "why": plan.Why, "sentences": all, "cta": plan.CTA, "loop_ending": plan.Loop})
}

func textOf(l []any) string {
	var out []string
	for _, s := range l {
		m, _ := s.(map[string]any)
		t, _ := m["text"].(string)
		out = append(out, t)
	}
	return strings.Join(out, " ")
}
