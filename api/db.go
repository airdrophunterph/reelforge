package main

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"

	_ "modernc.org/sqlite"
)

//go:embed migrations/*.sql
var migFS embed.FS

const now = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`

// DB is a thin layer over SQLite: numbered $1 parameters, and JSON columns read straight into json.RawMessage.
type DB struct{ *sql.DB }

func openDB(path string) (*DB, error) {
	q := url.Values{"_txlock": {"immediate"}, "_pragma": {"busy_timeout(10000)", "journal_mode(WAL)", "foreign_keys(1)", "synchronous(NORMAL)"}}
	d, err := sql.Open("sqlite", "file:"+(&url.URL{Path: filepath.ToSlash(path)}).EscapedPath()+"?"+q.Encode())
	if err != nil {
		return nil, err
	}
	d.SetMaxOpenConns(8)
	db := &DB{d}
	files, _ := migFS.ReadDir("migrations") // sorted by name; every file is safe to run again
	for _, f := range files {
		b, _ := migFS.ReadFile("migrations/" + f.Name())
		if _, err := d.Exec(string(b)); err != nil {
			return nil, errors.New("migrate " + f.Name() + ": " + err.Error())
		}
	}
	return db, nil
}

var reParam = regexp.MustCompile(`\$(\d+)`)

func fix(q string, args []any) (string, []any) {
	out := make([]any, len(args))
	for i, a := range args {
		switch v := a.(type) {
		case json.RawMessage:
			out[i] = string(v)
		case []string:
			b, _ := json.Marshal(v)
			out[i] = string(b)
		default:
			out[i] = a
		}
	}
	return strings.ReplaceAll(reParam.ReplaceAllString(q, "?$1"), "now()", now), out
}

type rawJSON struct{ to *json.RawMessage }

func (r rawJSON) Scan(v any) error {
	switch x := v.(type) {
	case string:
		*r.to = json.RawMessage(x)
	case []byte:
		*r.to = append(json.RawMessage{}, x...)
	default:
		*r.to = nil
	}
	return nil
}

func dests(d []any) []any {
	for i, x := range d {
		if p, ok := x.(*json.RawMessage); ok {
			d[i] = rawJSON{p}
		}
	}
	return d
}

type Row struct{ *sql.Row }

func (r Row) Scan(d ...any) error { return r.Row.Scan(dests(d)...) }

type Rows struct{ *sql.Rows }

func (r Rows) Scan(d ...any) error { return r.Rows.Scan(dests(d)...) }

type Tag struct{ n int64 }

func (t Tag) RowsAffected() int64 { return t.n }

func (d *DB) QueryRow(ctx context.Context, q string, args ...any) Row {
	q, args = fix(q, args)
	return Row{d.DB.QueryRowContext(ctx, q, args...)}
}

func (d *DB) Query(ctx context.Context, q string, args ...any) (Rows, error) {
	q, args = fix(q, args)
	r, err := d.DB.QueryContext(ctx, q, args...)
	return Rows{r}, err
}

func (d *DB) Exec(ctx context.Context, q string, args ...any) (Tag, error) {
	q, args = fix(q, args)
	r, err := d.DB.ExecContext(ctx, q, args...)
	if err != nil {
		return Tag{}, err
	}
	n, _ := r.RowsAffected()
	return Tag{n}, nil
}

// ids collects a one-column result.
func (d *DB) ids(ctx context.Context, q string, args ...any) ([]string, error) {
	rows, err := d.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}
