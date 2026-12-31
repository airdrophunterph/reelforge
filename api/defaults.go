package main

import (
	"context"
	"encoding/json"
)

// newState fills a new video with the person's saved defaults, so nothing has to be chosen before the first draft.
func (a *App) newState(ctx context.Context, user string, in map[string]any) map[string]any {
	var prefs struct {
		Defaults map[string]any `json:"defaults"`
	}
	var raw json.RawMessage
	a.db.QueryRow(ctx, `SELECT prefs FROM users WHERE id=$1`, user).Scan(&raw)
	json.Unmarshal(raw, &prefs)
	cfg := map[string]any{"language": "English", "audience": "", "tone": "friendly", "duration": "30", "aspect": "9:16", "resolution": "720p", "platform": "TikTok, Reels and Shorts"}
	out := map[string]any{"type": "Explainer", "topic": map[string]any{"mode": "idea", "text": ""}, "styles": []any{}, "scenes": []any{}, "subtitles": map[string]any{"style": "classic"},
		"audio": map[string]any{"provider": "kokoro", "voice": "af_heart", "speed": 1, "pause": 0}}
	merge := func(src map[string]any) {
		for k, v := range src {
			if k == "config" {
				if m, ok := v.(map[string]any); ok {
					for x, y := range m {
						cfg[x] = y
					}
				}
				continue
			}
			if v != nil {
				out[k] = v
			}
		}
	}
	merge(prefs.Defaults)
	merge(in)
	if au, ok := out["audio"].(map[string]any); ok && !contains(voiceModes, text(au["mode"])) {
		m := map[string]any{}
		for k, v := range au {
			m[k] = v
		}
		m["mode"] = "auto"
		out["audio"] = m
	}
	out["config"] = cfg
	return out
}
