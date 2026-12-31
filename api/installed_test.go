package main

import (
	"net"
	"net/http"
	"testing"
	"time"
)

func TestDesktopLaunch(t *testing.T) {
	a := newApp(t.TempDir())
	defer a.db.Close()
	token := randToken()
	start, err := a.desktopEntry(token)
	if err != nil {
		t.Fatal(err)
	}
	server := a.server("")
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go server.Listener(l)
	defer server.Shutdown()
	client := http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for _, tc := range []struct {
		target string
		status int
	}{{"/api/desktop/open?ticket=bad", 404}, {start, 302}, {start, 404}} {
		res, err := client.Get("http://" + l.Addr().String() + tc.target)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != tc.status {
			t.Fatalf("status %d want %d", res.StatusCode, tc.status)
		}
		if res.StatusCode == 302 && (len(res.Cookies()) != 1 || res.Header.Get("Location") != "/welcome") {
			t.Fatal("missing profile session")
		}
	}
}
func TestDesktopPreservesAccounts(t *testing.T) {
	a := newApp(t.TempDir())
	defer a.db.Close()
	_, err := a.db.Exec(t.Context(), `INSERT INTO users(email,password_hash,is_owner) VALUES('existing@example.com','test',1)`)
	if err != nil {
		t.Fatal(err)
	}
	entry, err := a.desktopEntry(randToken())
	if err != nil || entry != "/" || a.entry != nil {
		t.Fatal("Existing users must sign in normally")
	}
}
