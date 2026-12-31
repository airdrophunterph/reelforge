package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/hashicorp/yamux"
)

/*
The web version keeps accounts and nothing else. Every other request is passed to the person's own computer, which holds
the projects, keys, videos and files and does all the work.

The computer opens the connection (so nothing has to be opened in a router) and keeps it open. The server sends requests
through it. If the computer is off, there is nothing to show, and the interface says so.
*/

type tunnel struct {
	id, name string
	sess     *yamux.Session
	web      *http.Client
}

type tunnels struct {
	mu sync.Mutex
	m  map[string][]*tunnel // by account, the latest last
}

func (t *tunnels) get(user string) *tunnel {
	t.mu.Lock()
	defer t.mu.Unlock()
	l := t.m[user]
	for i := len(l) - 1; i >= 0; i-- {
		if !l[i].sess.IsClosed() {
			return l[i]
		}
	}
	return nil
}

func (t *tunnels) add(user string, x *tunnel) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.m[user] = append(t.m[user], x)
}

// drop closes the connections of one computer, or removes one finished connection.
func (t *tunnels) drop(user, id string, only *tunnel) {
	t.mu.Lock()
	var keep, gone []*tunnel
	for _, x := range t.m[user] {
		if x == only || (only == nil && x.id == id) {
			gone = append(gone, x)
		} else {
			keep = append(keep, x)
		}
	}
	if t.m[user] = keep; len(keep) == 0 {
		delete(t.m, user)
	}
	t.mu.Unlock()
	for _, x := range gone {
		x.sess.Close()
	}
}

func quietYamux() *yamux.Config {
	c := yamux.DefaultConfig()
	c.LogOutput = io.Discard
	c.KeepAliveInterval = 15 * time.Second
	c.StreamOpenTimeout = 20 * time.Second
	return c
}

// ---------------------------------------------------------------- on the server

// tunnelIn accepts a computer: it proves itself with its token, then the connection is turned around.
func (a *App) tunnelIn(c *fiber.Ctx) error {
	if !strings.EqualFold(c.Get("Upgrade"), "reelforge") {
		return fiber.NewError(426, "This address is for the Reelforge app.")
	}
	var id, user, name string
	tok := strings.TrimPrefix(c.Get("Authorization"), "Bearer ")
	if tok == "" || a.db.QueryRow(c.Context(), `SELECT id,user_id,name FROM devices WHERE token_hash=$1`, hashToken(tok)).Scan(&id, &user, &name) != nil {
		return fiber.NewError(403, "This computer is not connected to that account.")
	}
	a.db.Exec(c.Context(), `UPDATE devices SET seen_at=now() WHERE id=$1`, id)
	c.Set("Upgrade", "reelforge")
	c.Set("Connection", "Upgrade")
	c.Status(101)
	c.Context().Hijack(func(conn net.Conn) {
		s, err := yamux.Client(conn, quietYamux())
		if err != nil {
			return
		}
		t := &tunnel{id: id, name: name, sess: s, web: &http.Client{Transport: &http.Transport{DisableCompression: true, MaxIdleConnsPerHost: 8, IdleConnTimeout: time.Minute,
			DialContext: func(context.Context, string, string) (net.Conn, error) { return s.Open() }}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
		a.tunnels.add(user, t)
		<-s.CloseChan()
		a.tunnels.drop(user, "", t)
		a.db.Exec(context.Background(), `UPDATE devices SET seen_at=now() WHERE id=$1`, id)
	})
	return nil
}

const notConnected = "Your computer is not connected. Open Reelforge on it, then try again."

var errGone = fiber.NewError(503, notConnected)

// ask sends one request to the person's computer.
func (t *tunnel) ask(method, uri string, h map[string]string, body []byte) (*http.Response, error) {
	req, err := http.NewRequest(method, "http://computer"+uri, strings.NewReader(string(body)))
	if err != nil {
		return nil, err
	}
	for k, v := range h {
		if v != "" {
			req.Header.Set(k, v)
		}
	}
	return t.web.Do(req)
}

// relay passes a request on and streams the answer back without keeping any of it.
func (a *App) relay(c *fiber.Ctx) error {
	t := a.tunnels.get(uid(c))
	if t == nil {
		return errGone
	}
	r, err := t.ask(c.Method(), c.OriginalURL(), map[string]string{"Content-Type": c.Get("Content-Type"), "Range": c.Get("Range"), "If-Range": c.Get("If-Range"), "Accept": c.Get("Accept"), "If-Modified-Since": c.Get("If-Modified-Since")}, c.Body())
	if err != nil {
		log.Printf("relay: %v", err)
		return errGone
	}
	for _, k := range []string{"Content-Type", "Content-Range", "Accept-Ranges", "Content-Disposition", "Cache-Control", "Last-Modified", "Location"} {
		if v := r.Header.Get(k); v != "" {
			c.Set(k, v)
		}
	}
	c.Set("X-Accel-Buffering", "no")
	c.Status(r.StatusCode)
	if r.ContentLength >= 0 {
		c.Context().SetBodyStream(r.Body, int(r.ContentLength))
		return nil
	}
	c.Context().SetBodyStreamWriter(func(w *bufio.Writer) { // live progress: send each piece as it comes
		defer r.Body.Close()
		b := make([]byte, 16<<10)
		for {
			n, err := r.Body.Read(b)
			if n > 0 {
				if _, e := w.Write(b[:n]); e != nil || w.Flush() != nil {
					return
				}
			}
			if err != nil {
				return
			}
		}
	})
	return nil
}

func (a *App) relayJSON(c *fiber.Ctx, method, uri string, body []byte) (fiber.Map, error) {
	t := a.tunnels.get(uid(c))
	if t == nil {
		return nil, errGone
	}
	r, err := t.ask(method, uri, map[string]string{"Content-Type": "application/json"}, body)
	if err != nil {
		return nil, errGone
	}
	defer r.Body.Close()
	var out fiber.Map
	if json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&out) != nil {
		return nil, errGone
	}
	if r.StatusCode >= 300 {
		m, _ := out["error"].(string)
		return nil, fiber.NewError(r.StatusCode, orDefault(m, notConnected))
	}
	return out, nil
}

// hostedMe joins the account, which lives here, with the person's preferences, which live on their computer.
func (a *App) hostedMe(c *fiber.Ctx) error {
	if c.Method() == "PATCH" {
		var in struct{ Prefs json.RawMessage }
		json.Unmarshal(c.Body(), &in)
		if len(in.Prefs) > 0 && string(in.Prefs) != "null" {
			b, _ := json.Marshal(fiber.Map{"prefs": in.Prefs})
			if _, err := a.relayJSON(c, "PATCH", "/api/me", b); err != nil {
				return err
			}
		}
	}
	m, err := a.account(c)
	if err != nil {
		return err
	}
	far, err := a.relayJSON(c, "GET", "/api/me", nil)
	if m["connected"] = err == nil; err == nil {
		m["prefs"] = far["prefs"]
	}
	return c.JSON(m)
}

func (a *App) hostedComputer(c *fiber.Ctx) error {
	out := fiber.Map{"connected": false, "caps": caps{Ollama: []string{}}}
	if far, err := a.relayJSON(c, "GET", "/api/computer", nil); err == nil {
		out = far
		if t := a.tunnels.get(uid(c)); t != nil {
			out["name"], out["current"] = t.name, t.id
		}
	}
	rows, err := a.db.Query(c.Context(), `SELECT id,name,seen_at FROM devices WHERE user_id=$1 ORDER BY created_at`, uid(c))
	if err != nil {
		return err
	}
	defer rows.Close()
	l := []fiber.Map{}
	for rows.Next() {
		var id, name string
		var seen *string
		rows.Scan(&id, &name, &seen)
		l = append(l, fiber.Map{"id": id, "name": name, "seenAt": seen})
	}
	out["hosted"], out["devices"] = true, l
	delete(out, "link")
	return c.JSON(out)
}

// pairStart makes a one-time code. The Connect button hands it to the Reelforge app through a reelforge:// link.
func (a *App) pairStart(c *fiber.Ctx) error {
	code := randToken()
	a.db.Exec(c.Context(), `DELETE FROM pair_codes WHERE expires_at<now()`)
	if _, err := a.db.Exec(c.Context(), `INSERT INTO pair_codes(code_hash,user_id,expires_at) VALUES($1,$2,strftime('%Y-%m-%dT%H:%M:%fZ','now','+10 minutes'))`, hashToken(code), uid(c)); err != nil {
		return err
	}
	return c.JSON(fiber.Map{"code": code})
}

func (a *App) pairFinish(c *fiber.Ctx) error {
	var in struct{ Code, Name string }
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "bad request")
	}
	var user, email, uname string
	if err := a.db.QueryRow(c.Context(), `DELETE FROM pair_codes WHERE code_hash=$1 AND expires_at>now() RETURNING user_id`, hashToken(in.Code)).Scan(&user); err != nil {
		return fiber.NewError(400, "That link was already used or is more than ten minutes old. Press Connect again.")
	}
	a.db.QueryRow(c.Context(), `SELECT email,name FROM users WHERE id=$1`, user).Scan(&email, &uname)
	tok := randToken()
	if _, err := a.db.Exec(c.Context(), `INSERT INTO devices(user_id,name,token_hash) VALUES($1,$2,$3)`, user, clip(orDefault(strings.TrimSpace(in.Name), "My computer"), 80), hashToken(tok)); err != nil {
		return err
	}
	return c.JSON(fiber.Map{"token": tok, "email": email, "name": uname})
}

func (a *App) removeDevice(c *fiber.Ctx) error {
	t, err := a.db.Exec(c.Context(), `DELETE FROM devices WHERE id=$1 AND user_id=$2`, c.Params("id"), uid(c))
	if err != nil {
		return err
	}
	if t.RowsAffected() == 0 {
		return fiber.NewError(404, "That computer was already removed.")
	}
	a.tunnels.drop(uid(c), c.Params("id"), nil)
	return c.JSON(fiber.Map{"ok": true})
}

// ---------------------------------------------------------------- on the person's computer

type link struct{ Server, Token, Email, Name string }

func linkFile() string {
	h, _ := os.UserHomeDir()
	return env("REELFORGE_LINK_FILE", filepath.Join(h, ".reelforge", "link.json"))
}

func readLink() (l link, ok bool) {
	b, err := os.ReadFile(linkFile())
	return l, err == nil && json.Unmarshal(b, &l) == nil && l.Token != "" && l.Server != ""
}

func parseLink(raw string) (server, code string, err error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "reelforge" {
		return "", "", fmt.Errorf("that is not a Reelforge link")
	}
	s, err := url.Parse(u.Query().Get("server"))
	h := ""
	if err == nil {
		h = s.Hostname()
	}
	if err != nil || h == "" || (s.Scheme != "https" && !(s.Scheme == "http" && (h == "127.0.0.1" || h == "localhost"))) {
		return "", "", fmt.Errorf("the link does not name a safe address")
	}
	if code = u.Query().Get("code"); code == "" {
		return "", "", fmt.Errorf("the link has no code")
	}
	return s.Scheme + "://" + s.Host, code, nil
}

// connectTo swaps the one-time code for this computer's own token and saves it; the running app picks it up. The Mac app
// asks the person first, because a stranger's page could also open such a link, and connecting gives that site this data.
func connectTo(raw string) error {
	server, code, err := parseLink(raw)
	if err != nil {
		return err
	}
	name, _ := os.Hostname()
	b, _ := json.Marshal(fiber.Map{"code": code, "name": strings.TrimSuffix(name, ".local")})
	r, err := (&http.Client{Timeout: 20 * time.Second}).Post(server+"/api/pair", "application/json", strings.NewReader(string(b)))
	if err != nil {
		return errors.New("the web version did not answer")
	}
	defer r.Body.Close()
	var out struct{ Token, Email, Name, Error string }
	json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&out)
	if r.StatusCode >= 300 || out.Token == "" {
		return errors.New(orDefault(out.Error, r.Status))
	}
	b, _ = json.Marshal(link{server, out.Token, out.Email, out.Name})
	os.MkdirAll(filepath.Dir(linkFile()), 0o700)
	return os.WriteFile(linkFile(), b, 0o600)
}

// localOwner is the account whose videos the web version shows: this computer's owner, made on the spot on a new computer.
// An account made this way has no password; registering here with the same email sets one.
func (a *App) localOwner(ctx context.Context, l link) (id string, err error) {
	err = a.db.QueryRow(ctx, `SELECT id FROM users WHERE is_owner=1`).Scan(&id)
	if noRows(err) {
		err = a.db.QueryRow(ctx, `INSERT INTO users(email,name,password_hash,is_owner) VALUES($1,$2,'!',1) RETURNING id`, strings.ToLower(l.Email), l.Name).Scan(&id)
	}
	return
}

// keepLinked holds the connection to the web version while a link file exists, and drops it when the file goes.
func (a *App) keepLinked(ctx context.Context) {
	wait := time.Second
	for ctx.Err() == nil {
		l, ok := readLink()
		if !ok {
			a.linked.Store("")
			time.Sleep(1500 * time.Millisecond)
			continue
		}
		start := time.Now()
		err := a.tunnelOut(ctx, l)
		a.linked.Store("")
		if errors.Is(err, errRefused) { // removed on the web version
			if now, ok := readLink(); ok && now.Token == l.Token {
				os.Remove(linkFile())
			}
			log.Print("the web version no longer knows this computer; press Connect there to link it again")
			continue
		}
		if ctx.Err() == nil && err != nil {
			log.Printf("web version: %v", err)
		}
		if time.Since(start) > time.Minute {
			wait = time.Second
		}
		select {
		case <-time.After(wait):
		case <-ctx.Done():
		}
		wait = min(wait*2, 30*time.Second)
	}
}

var errRefused = errors.New("refused")

func (a *App) tunnelOut(ctx context.Context, l link) error {
	u, err := url.Parse(l.Server)
	if err != nil {
		return err
	}
	host := u.Host
	if u.Port() == "" {
		host = net.JoinHostPort(u.Hostname(), map[bool]string{true: "443", false: "80"}[u.Scheme == "https"])
	}
	d := &net.Dialer{Timeout: 15 * time.Second, KeepAlive: 15 * time.Second}
	var conn net.Conn
	if u.Scheme == "https" {
		conn, err = tls.DialWithDialer(d, "tcp", host, &tls.Config{ServerName: u.Hostname(), NextProtos: []string{"http/1.1"}})
	} else {
		conn, err = d.DialContext(ctx, "tcp", host)
	}
	if err != nil {
		return err
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(20 * time.Second))
	fmt.Fprintf(conn, "GET /api/tunnel HTTP/1.1\r\nHost: %s\r\nConnection: Upgrade\r\nUpgrade: reelforge\r\nAuthorization: Bearer %s\r\n\r\n", u.Host, l.Token)
	br := bufio.NewReader(conn)
	r, err := http.ReadResponse(br, nil)
	if err != nil {
		return err
	}
	if r.StatusCode == 403 {
		return errRefused
	}
	if r.StatusCode != 101 {
		return errors.New("the web version answered " + strconv.Itoa(r.StatusCode))
	}
	conn.SetDeadline(time.Time{})
	s, err := yamux.Server(buffered{conn, br}, quietYamux())
	if err != nil {
		return err
	}
	defer s.Close()
	owner, err := a.localOwner(ctx, l)
	if err != nil {
		return err
	}
	far := a.server(owner)
	go far.Listener(s)
	a.linked.Store(l.Server)
	log.Print("connected to ", l.Server)
	tick := time.NewTicker(1500 * time.Millisecond)
	defer tick.Stop()
	defer far.ShutdownWithTimeout(time.Second)
	for {
		select {
		case <-s.CloseChan():
			return errors.New("the connection closed; trying again")
		case <-ctx.Done():
			return nil
		case <-tick.C:
			if now, ok := readLink(); !ok || now.Token != l.Token {
				return nil
			}
		}
	}
}

type buffered struct {
	net.Conn
	r *bufio.Reader
}

func (b buffered) Read(p []byte) (int, error) { return b.r.Read(p) }

// unlink disconnects this computer from the web version. Nothing here is deleted.
func (a *App) unlink(c *fiber.Ctx) error {
	if err := os.Remove(linkFile()); err != nil && !os.IsNotExist(err) {
		return err
	}
	return c.JSON(fiber.Map{"ok": true})
}
