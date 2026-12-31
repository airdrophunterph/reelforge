package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/gofiber/fiber/v2"
)

// What each voice engine can really do. The UI greys out or labels everything that is false or "approximate".
var voiceCaps = map[string]fiber.Map{
	"kokoro": {"label": "Kokoro (local, free)", "local": true, "speed": true, "pauses": true, "emotion": "approximate",
		"emotionNote": "Kokoro has no emotion control. Presets change speed and pauses only.", "perSentence": true, "multiSpeaker": true,
		"languages": []string{"English (US/UK)"}, "filipino": "No Tagalog voice. Taglish text will be read with an English accent."},
	"omnivoice-fil": {"label": "Filipino voices (on this computer)", "local": true, "speed": true, "pauses": true, "emotion": "reference", "license": notForSale,
		"emotionNote": "The feeling comes from a recording of the same voice in that feeling. Laughs, sighs and whispers are the model's own. Pitch, emphasis and loudness are added afterwards.", "perSentence": true, "multiSpeaker": true,
		"languages": []string{"Filipino", "Taglish", "English"}, "filipino": "Made for Filipino and Taglish."},
	"omnivoice": {"label": "Many languages (on this computer)", "local": true, "speed": true, "pauses": true, "emotion": "reference", "license": notForSale,
		"emotionNote": "The feeling comes from a recording of the same voice in that feeling. Laughs, sighs and whispers are the model's own. Pitch, emphasis and loudness are added afterwards.", "perSentence": true, "multiSpeaker": true,
		"languages": []string{"Many, including Filipino and English"}, "filipino": "Speaks Filipino, but was not trained further on it."},
	"elevenlabs": {"label": "ElevenLabs (your API key)", "local": false, "speed": true, "pauses": true, "emotion": "settings",
		"emotionNote": "Presets adjust stability and style. Results vary by voice and model.", "perSentence": true, "multiSpeaker": true,
		"languages": []string{"Many, including Filipino on multilingual models (verify per voice)"}, "filipino": "Supported by multilingual models; listen to a preview before rendering.", "costNote": "Billed per character from your ElevenLabs balance."},
}

var kokoroVoices = []fiber.Map{
	{"id": "af_heart", "name": "Heart (US female)", "gender": "female", "age": "adult"}, {"id": "af_bella", "name": "Bella (US female)", "gender": "female", "age": "adult"}, {"id": "af_nicole", "name": "Nicole (US female, soft)", "gender": "female", "age": "adult"},
	{"id": "am_michael", "name": "Michael (US male)", "gender": "male", "age": "adult"}, {"id": "am_adam", "name": "Adam (US male)", "gender": "male", "age": "adult"},
	{"id": "bf_emma", "name": "Emma (UK female)", "gender": "female", "age": "adult"}, {"id": "bm_george", "name": "George (UK male)", "gender": "male", "age": "adult"},
}

func (a *App) listVoices(c *fiber.Ctx) error {
	prov := orDefault(c.Query("provider"), "kokoro")
	caps, ok := voiceCaps[prov]
	if !ok {
		return fiber.NewError(400, "Unknown voice service.")
	}
	out := fiber.Map{"provider": prov, "capabilities": caps, "emotions": emotions}
	switch prov {
	case "kokoro":
		out["voices"] = kokoroVoices
		out["ready"] = a.kokoroReady()
	case "omnivoice-fil", "omnivoice":
		return a.localVoices(c, prov, out)
	case "elevenlabs":
		var enc []byte
		if a.db.QueryRow(c.Context(), `SELECT secret FROM connections WHERE user_id=$1 AND kind='voice' AND provider='elevenlabs'`, uid(c)).Scan(&enc) != nil || enc == nil {
			out["voices"] = []fiber.Map{}
			out["ready"] = false
			out["note"] = "Add your ElevenLabs key in Settings first."
			return c.JSON(out)
		}
		key, _ := a.decrypt(enc)
		var r struct {
			Voices []struct {
				Voice_id, Name, Preview_url string
				Labels                      map[string]string
			}
		}
		if err := jget(c.Context(), "https://api.elevenlabs.io/v1/voices", map[string]string{"xi-api-key": key}, &r); err != nil {
			return fiber.NewError(502, hint("elevenlabs", err.Error()))
		}
		vs := []fiber.Map{}
		for _, v := range r.Voices {
			vs = append(vs, fiber.Map{"id": v.Voice_id, "name": v.Name, "previewUrl": v.Preview_url, "labels": v.Labels})
		}
		out["voices"], out["ready"] = vs, true
	}
	return c.JSON(out)
}

func (a *App) kokoroReady() bool {
	_, err := os.Stat(filepath.Join(a.skillsDir, "..", "kit", "models", "kokoro-v1.0.onnx"))
	return err == nil
}

func (a *App) testVoice(ctx context.Context, cn *Conn) (string, error) {
	if cn.Provider == "kokoro" {
		if !a.kokoroReady() {
			return "", fmt.Errorf("Kokoro models are missing. Run Setup.command on Mac or Setup.cmd on Windows.")
		}
		return "Kokoro models found on disk (runs locally, no key needed).", nil
	}
	key, _ := a.decrypt(cn.Secret)
	var r struct {
		Character_count, Character_limit int64
		Tier                             string
	}
	if err := jget(ctx, "https://api.elevenlabs.io/v1/user/subscription", map[string]string{"xi-api-key": key}, &r); err != nil {
		return "", err
	}
	return fmt.Sprintf("Connected. %d of %d characters used this period (%s plan).", r.Character_count, r.Character_limit, r.Tier), nil
}

func (a *App) voicePreview(c *fiber.Ctx) error {
	var in struct {
		Provider, Voice, Text, Emotion string
		Speed                          float64
		Take                           int
		Language                       string
		Direct                         map[string]any
	}
	if c.BodyParser(&in) != nil || strings.TrimSpace(in.Text) == "" || utf8.RuneCountInString(in.Text) > 600 {
		return fiber.NewError(400, "Write 1 to 600 characters to hear.")
	}
	if _, ok := voiceCaps[in.Provider]; !ok {
		return fiber.NewError(400, "Choose a voice first.")
	}
	if !reVoice.MatchString(in.Voice) { // the id ends up in a web address
		return fiber.NewError(400, "Choose a voice first.")
	}
	if localModel(in.Provider) != "" || in.Direct != nil {
		lines, more, err := a.voiceLines(c.Context(), uid(c), []map[string]any{{"text": in.Text, "emotion": in.Emotion, "take": in.Take, "direct": orAny(in.Direct)}}, map[string]any{"provider": in.Provider, "voice": in.Voice}, orDefault(in.Language, "Taglish"))
		if err != nil {
			return err
		}
		audio := fiber.Map{"provider": in.Provider, "voice": in.Voice, "speed": min(1.3, max(0.7, orOne(in.Speed))), "pause": 0, "language": orDefault(tongue(in.Language), orDefault(in.Language, "Taglish"))}
		for k, v := range more {
			audio[k] = v
		}
		id, err := a.enqueue(c.Context(), uid(c), "tts_sentence", nil, fiber.Map{"lines": lines, "audio": audio})
		if err != nil {
			return err
		}
		return c.JSON(fiber.Map{"jobId": id})
	}
	id, err := a.enqueue(c.Context(), uid(c), "tts_sentence", nil, fiber.Map{"provider": in.Provider, "voice": in.Voice, "text": in.Text,
		"emotion": orDefault(in.Emotion, "conversational"), "speed": in.Speed, "take": in.Take})
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"jobId": id})
}

func orOne(f float64) float64 {
	if f == 0 {
		return 1
	}
	return f
}

func orAny(m map[string]any) any {
	if m == nil {
		return nil
	}
	return m
}
