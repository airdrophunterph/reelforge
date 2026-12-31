package main

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

// importOld loads a JSON export of the PostgreSQL version. Everything goes in at once or not at all, and rows that
// are already here are left alone, so running it twice is safe.
func (a *App) importOld(file string) (string, error) {
	b, err := os.ReadFile(file)
	if err != nil {
		return "", err
	}
	var in map[string][]map[string]json.RawMessage
	if err := json.Unmarshal(b, &in); err != nil {
		return "", err
	}
	tx, err := a.db.BeginTx(context.Background(), nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	cols := map[string][]string{
		"users":            {"id", "email", "name", "password_hash", "theme", "created_at"},
		"connections":      {"id", "user_id", "kind", "provider", "label", "model", "endpoint", "secret", "is_default", "status", "status_detail", "tokens_in", "tokens_out", "calls", "chars_spoken", "created_at"},
		"projects":         {"id", "user_id", "title", "state", "rev", "created_at", "updated_at"},
		"project_versions": {"project_id", "rev", "label", "state", "created_at"},
		"jobs":             {"id", "user_id", "project_id", "type", "payload", "status", "progress", "stage", "error", "result", "attempts", "created_at", "updated_at"},
		"brand_kits":       {"id", "user_id", "name", "data", "created_at"},
		"presets":          {"id", "user_id", "name", "data", "created_at"},
	}
	var sum []string
	for _, t := range []string{"users", "connections", "projects", "project_versions", "jobs", "brand_kits", "presets"} {
		n := int64(0)
		for _, row := range in[t] {
			var names, marks []string
			var args []any
			for _, c := range cols[t] {
				raw, ok := row[c]
				if !ok || bytes.Equal(raw, []byte("null")) {
					continue
				}
				var v any
				json.Unmarshal(raw, &v)
				switch x := v.(type) {
				case map[string]any, []any:
					v = string(raw)
				case string:
					if c == "secret" {
						s, err := hex.DecodeString(strings.TrimPrefix(x, `\x`))
						if err != nil {
							return "", fmt.Errorf("connections: %w", err)
						}
						v = s
					}
					if t == "jobs" && c == "status" && (x == "queued" || x == "running") {
						v = "canceled"
					}
				}
				names, marks, args = append(names, c), append(marks, "?"), append(args, v)
			}
			r, err := tx.Exec(`INSERT OR IGNORE INTO `+t+`(`+strings.Join(names, ",")+`) VALUES(`+strings.Join(marks, ",")+`)`, args...)
			if err != nil {
				return "", fmt.Errorf("%s: %w", t, err)
			}
			k, _ := r.RowsAffected()
			n += k
		}
		sum = append(sum, fmt.Sprintf("%s %d of %d", t, n, len(in[t])))
	}
	if _, err := tx.Exec(`UPDATE users SET is_owner=1 WHERE id=(SELECT id FROM users ORDER BY created_at LIMIT 1) AND NOT EXISTS (SELECT 1 FROM users WHERE is_owner)`); err != nil {
		return "", err
	}
	return strings.Join(sum, ", "), tx.Commit()
}
