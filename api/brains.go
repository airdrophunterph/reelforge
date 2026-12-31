package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gofiber/fiber/v2"
)

type Conn struct {
	ID, UserID, Kind, Provider, Label, Model, Endpoint, Status, Detail string
	Secret                                                             []byte
	IsDefault                                                          bool
	Tag                                                                string // set while writing a scene: allows a long answer, and lets the worker show how far it is
}

var brainProviders = map[string]string{
	"claude_cli": "Claude Code (your sign-in)", "codex_cli": "OpenAI Codex (your sign-in)",
	"anthropic": "Anthropic API", "openai": "OpenAI API", "ollama": "Ollama (local)",
}

var httpc = &http.Client{Timeout: 600 * time.Second}

type Usage struct{ In, Out int64 }

func jpost(ctx context.Context, url string, hdr map[string]string, body any, out any) error {
	b, _ := json.Marshal(body)
	req, _ := http.NewRequestWithContext(ctx, "POST", url, bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	return doJSON(req, out)
}

func jget(ctx context.Context, url string, hdr map[string]string, out any) error {
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	return doJSON(req, out)
}

func doJSON(req *http.Request, out any) error {
	r, err := httpc.Do(req)
	if err != nil {
		return err
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(r.Body, 8<<20))
	if r.StatusCode >= 300 {
		msg := string(b)
		var e struct {
			Error   any    `json:"error"`
			Message string `json:"message"`
		}
		if json.Unmarshal(b, &e) == nil {
			if m, ok := e.Error.(map[string]any); ok {
				msg, _ = m["message"].(string)
			} else if s, ok := e.Error.(string); ok {
				msg = s
			} else if e.Message != "" {
				msg = e.Message
			}
		}
		return fmt.Errorf("%s returned %d: %s", req.URL.Host, r.StatusCode, strings.TrimSpace(msg))
	}
	return json.Unmarshal(b, out)
}

// Complete sends one prompt to the user's chosen brain and returns the text plus token usage.
func (a *App) Complete(ctx context.Context, cn *Conn, system, prompt string) (string, Usage, error) {
	key := ""
	if cn.Secret != nil {
		key, _ = a.decrypt(cn.Secret)
	}
	switch cn.Provider {
	case "anthropic":
		model := orDefault(cn.Model, "claude-sonnet-5-6")
		var r struct {
			Content []struct{ Text string } `json:"content"`
			Usage   struct{ Input_tokens, Output_tokens int64 }
		}
		err := jpost(ctx, "https://api.anthropic.com/v1/messages", map[string]string{"x-api-key": key, "anthropic-version": "2023-06-01"},
			map[string]any{"model": model, "max_tokens": 24000, "system": system, "messages": []any{studioMessage(ctx, cn.Provider, prompt)}}, &r)
		if err != nil {
			return "", Usage{}, err
		}
		var sb strings.Builder
		for _, c := range r.Content {
			sb.WriteString(c.Text)
		}
		return sb.String(), Usage{r.Usage.Input_tokens, r.Usage.Output_tokens}, nil
	case "openai":
		model := orDefault(cn.Model, "gpt-4o-mini")
		var r struct {
			Choices []struct{ Message struct{ Content string } }
			Usage   struct{ Prompt_tokens, Completion_tokens int64 }
		}
		err := jpost(ctx, "https://api.openai.com/v1/chat/completions", map[string]string{"Authorization": "Bearer " + key},
			map[string]any{"model": model, "messages": []any{map[string]any{"role": "system", "content": system}, studioMessage(ctx, cn.Provider, prompt)}}, &r)
		if err != nil {
			return "", Usage{}, err
		}
		if len(r.Choices) == 0 {
			return "", Usage{}, errors.New("openai returned no choices")
		}
		return r.Choices[0].Message.Content, Usage{r.Usage.Prompt_tokens, r.Usage.Completion_tokens}, nil
	case "ollama":
		ep := orDefault(cn.Endpoint, a.ollama)
		if cn.Model == "" {
			return "", Usage{}, errors.New("Choose an Ollama model in Settings first.")
		}
		var r struct {
			Message                       struct{ Content string }
			Prompt_eval_count, Eval_count int64
		}
		err := jpost(ctx, ep+"/api/chat", nil, map[string]any{"model": cn.Model, "stream": false,
			"messages": []any{map[string]any{"role": "system", "content": system}, studioMessage(ctx, cn.Provider, prompt)}}, &r)
		if err != nil {
			return "", Usage{}, fmt.Errorf("Ollama is not reachable or the model failed: %w", err)
		}
		return r.Message.Content, Usage{r.Prompt_eval_count, r.Eval_count}, nil
	case "claude_cli", "codex_cli":
		return a.askComputer(ctx, cn, system, prompt)
	}
	return "", Usage{}, errors.New("unknown provider " + cn.Provider)
}

func orDefault(s, d string) string {
	if s == "" {
		return d
	}
	return s
}

func (a *App) loadConn(ctx context.Context, user, id string) (*Conn, error) {
	cn := &Conn{}
	q := `SELECT id,user_id,kind,provider,label,model,endpoint,secret,is_default,status,status_detail FROM connections WHERE user_id=$1 AND `
	var row Row
	if id == "" {
		row = a.db.QueryRow(ctx, q+`kind='brain' ORDER BY is_default DESC, created_at LIMIT 1`, user)
	} else {
		row = a.db.QueryRow(ctx, q+`id=$2`, user, id)
	}
	if err := row.Scan(&cn.ID, &cn.UserID, &cn.Kind, &cn.Provider, &cn.Label, &cn.Model, &cn.Endpoint, &cn.Secret, &cn.IsDefault, &cn.Status, &cn.Detail); err != nil {
		if id != "" {
			return nil, fiber.NewError(404, "That connection was removed.")
		}
		return nil, fiber.NewError(409, "Connect an AI writer in Settings first.")
	}
	return cn, nil
}

func (a *App) recordUsage(user, id string, u Usage) {
	a.db.Exec(context.Background(), `UPDATE connections SET tokens_in=tokens_in+$3, tokens_out=tokens_out+$4, calls=calls+1 WHERE id=$1 AND user_id=$2`, id, user, u.In, u.Out)
}

// ---- HTTP handlers for connections ----

func (a *App) listConnections(c *fiber.Ctx) error {
	rows, err := a.db.Query(c.Context(), `SELECT id,kind,provider,label,model,endpoint,is_default,status,status_detail,tokens_in,tokens_out,calls,chars_spoken,(secret IS NOT NULL) FROM connections WHERE user_id=$1 ORDER BY created_at`, uid(c))
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []fiber.Map{}
	for rows.Next() {
		var id, kind, prov, label, model, ep, st, det string
		var def, hasKey bool
		var ti, to, calls, chars int64
		rows.Scan(&id, &kind, &prov, &label, &model, &ep, &def, &st, &det, &ti, &to, &calls, &chars, &hasKey)
		out = append(out, fiber.Map{"id": id, "kind": kind, "provider": prov, "label": label, "model": model, "endpoint": ep, "isDefault": def,
			"status": st, "statusDetail": det, "tokensIn": ti, "tokensOut": to, "calls": calls, "charsSpoken": chars, "hasKey": hasKey})
	}
	return c.JSON(out)
}

func (a *App) saveConnection(c *fiber.Ctx) error {
	var in struct{ Kind, Provider, Label, Model, Endpoint, Secret string }
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	if in.Kind == "brain" {
		if _, ok := brainProviders[in.Provider]; !ok {
			return fiber.NewError(400, "Unknown AI writer.")
		}
	} else if in.Kind == "voice" {
		if in.Provider != "elevenlabs" && in.Provider != "kokoro" {
			return fiber.NewError(400, "Unknown voice service.")
		}
	} else {
		return fiber.NewError(400, "Unknown connection type.")
	}
	if in.Endpoint = strings.TrimRight(strings.TrimSpace(in.Endpoint), "/"); in.Endpoint != "" {
		if u, err := url.Parse(in.Endpoint); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return fiber.NewError(400, "Enter a full address, like http://127.0.0.1:11434.")
		}
	}
	in.Secret = strings.TrimSpace(in.Secret)
	needsKey := contains([]string{"anthropic", "openai", "elevenlabs"}, in.Provider)
	if needsKey && in.Secret == "" {
		var has bool
		a.db.QueryRow(c.Context(), `SELECT secret IS NOT NULL FROM connections WHERE user_id=$1 AND kind=$2 AND provider=$3`, uid(c), in.Kind, in.Provider).Scan(&has)
		if !has {
			return fiber.NewError(400, "Paste the key first.")
		}
	}
	var enc []byte
	if in.Secret != "" {
		var err error
		if enc, err = a.encrypt(in.Secret); err != nil {
			return err
		}
	}
	var id string
	err := a.db.QueryRow(c.Context(), `INSERT INTO connections(user_id,kind,provider,label,model,endpoint,secret,is_default)
	  VALUES($1,$2,$3,$4,$5,$6,$7, NOT EXISTS(SELECT 1 FROM connections WHERE user_id=$1 AND kind=$2))
	  ON CONFLICT (user_id,kind,provider) DO UPDATE SET label=EXCLUDED.label, model=EXCLUDED.model, endpoint=EXCLUDED.endpoint,
	    secret=COALESCE(EXCLUDED.secret, connections.secret), status='untested', status_detail=''
	  RETURNING id`, uid(c), in.Kind, in.Provider, in.Label, in.Model, in.Endpoint, enc).Scan(&id)
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"id": id})
}

func (a *App) deleteConnection(c *fiber.Ctx) error {
	t, err := a.db.Exec(c.Context(), `DELETE FROM connections WHERE id=$1 AND user_id=$2`, c.Params("id"), uid(c))
	if err != nil {
		return err
	}
	if t.RowsAffected() == 0 {
		return fiber.NewError(404, "That connection was already removed.")
	}
	// keep one default per kind, otherwise the app would say nothing is connected
	for _, k := range []string{"brain", "voice"} {
		a.db.Exec(c.Context(), `UPDATE connections SET is_default=1 WHERE id=(SELECT id FROM connections WHERE user_id=$1 AND kind=$2 ORDER BY created_at LIMIT 1)
		  AND NOT EXISTS (SELECT 1 FROM connections WHERE user_id=$1 AND kind=$2 AND is_default)`, uid(c), k)
	}
	return c.JSON(fiber.Map{"ok": true})
}

func (a *App) setDefaultConnection(c *fiber.Ctx) error {
	cn, err := a.loadConn(c.Context(), uid(c), c.Params("id"))
	if err != nil {
		return err
	}
	a.db.Exec(c.Context(), `UPDATE connections SET is_default=(id=$3) WHERE user_id=$1 AND kind=$2`, uid(c), cn.Kind, cn.ID)
	return c.JSON(fiber.Map{"ok": true})
}

func (a *App) setStatus(user, id, st, detail string) {
	a.db.Exec(context.Background(), `UPDATE connections SET status=$3,status_detail=$4 WHERE id=$1 AND user_id=$2`, id, user, st, detail)
}

func (a *App) testConnection(c *fiber.Ctx) error {
	cn, err := a.loadConn(c.Context(), uid(c), c.Params("id"))
	if err != nil {
		return err
	}
	start := time.Now()
	var detail string
	var terr error
	if cn.Kind == "brain" {
		var txt string
		var u Usage
		txt, u, terr = a.Complete(c.Context(), cn, "You are a connection test. Reply with exactly: OK", "ping")
		if terr == nil {
			a.recordUsage(uid(c), cn.ID, u)
			detail = fmt.Sprintf("Replied in %.1fs: %q", time.Since(start).Seconds(), strings.TrimSpace(truncate(txt, 40)))
		}
	} else {
		detail, terr = a.testVoice(c.Context(), cn)
	}
	if terr != nil {
		a.setStatus(uid(c), cn.ID, "failed", terr.Error())
		return c.JSON(fiber.Map{"ok": false, "error": hint(cn.Provider, terr.Error())})
	}
	a.setStatus(uid(c), cn.ID, "ok", detail)
	return c.JSON(fiber.Map{"ok": true, "detail": detail})
}

func hint(prov, msg string) string {
	l := strings.ToLower(msg)
	switch {
	case prov == "claude_cli" && (strings.Contains(l, "oauth") || strings.Contains(l, "expired") || strings.Contains(l, "authenticate") || strings.Contains(l, "/login")):
		return "Claude Code is signed out on this computer. Open Claude Code, sign in, then test again."
	case strings.Contains(l, "401") || strings.Contains(l, "invalid x-api-key") || strings.Contains(l, "incorrect api key"):
		return "The key was not accepted. Paste it again in Settings."
	}
	return msg
}

func truncate(s string, n int) string {
	if utf8.RuneCountInString(s) > n {
		return clip(s, n) + "…"
	}
	return s
}

func (a *App) connectionModels(c *fiber.Ctx) error {
	cn, err := a.loadConn(c.Context(), uid(c), c.Params("id"))
	if err != nil {
		return err
	}
	key := ""
	if cn.Secret != nil {
		key, _ = a.decrypt(cn.Secret)
	}
	models := []string{}
	switch cn.Provider {
	case "anthropic":
		var r struct{ Data []struct{ ID string } }
		if e := jget(c.Context(), "https://api.anthropic.com/v1/models?limit=50", map[string]string{"x-api-key": key, "anthropic-version": "2023-06-01"}, &r); e != nil {
			return fiber.NewError(502, e.Error())
		}
		for _, m := range r.Data {
			models = append(models, m.ID)
		}
	case "openai":
		var r struct{ Data []struct{ ID string } }
		if e := jget(c.Context(), "https://api.openai.com/v1/models", map[string]string{"Authorization": "Bearer " + key}, &r); e != nil {
			return fiber.NewError(502, e.Error())
		}
		for _, m := range r.Data {
			if strings.HasPrefix(m.ID, "gpt") || strings.HasPrefix(m.ID, "o") {
				models = append(models, m.ID)
			}
		}
	case "ollama":
		var r struct{ Models []struct{ Name string } }
		if e := jget(c.Context(), orDefault(cn.Endpoint, a.ollama)+"/api/tags", nil, &r); e != nil {
			return fiber.NewError(502, "Ollama is not reachable: "+e.Error())
		}
		for _, m := range r.Models {
			models = append(models, m.Name)
		}
	case "claude_cli":
		models = []string{"", "sonnet", "opus", "haiku"} // aliases accepted by `claude --model`; empty = CLI default
	case "codex_cli":
		models = []string{""}
	}
	return c.JSON(models)
}

func studioMessage(ctx context.Context, provider, prompt string) map[string]any {
	m := map[string]any{"role": "user", "content": prompt}
	frame, _ := ctx.Value(previewFrame{}).(string)
	if frame == "" {
		return m
	}
	text := fiber.Map{"type": "text", "text": prompt}
	switch provider {
	case "openai":
		m["content"] = []any{text, fiber.Map{"type": "image_url", "image_url": fiber.Map{"url": "data:image/jpeg;base64," + frame}}}
	case "anthropic":
		m["content"] = []any{fiber.Map{"type": "image", "source": fiber.Map{"type": "base64", "media_type": "image/jpeg", "data": frame}}, text}
	case "ollama":
		m["images"] = []string{frame}
	}
	return m
}
