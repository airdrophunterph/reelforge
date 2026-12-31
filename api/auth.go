package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
)

func (a *App) encrypt(plain string) ([]byte, error) {
	k := sha256.Sum256(a.secret)
	blk, _ := aes.NewCipher(k[:])
	g, _ := cipher.NewGCM(blk)
	n := make([]byte, g.NonceSize())
	rand.Read(n)
	return g.Seal(n, n, []byte(plain), nil), nil
}

func (a *App) decrypt(b []byte) (string, error) {
	k := sha256.Sum256(a.secret)
	blk, _ := aes.NewCipher(k[:])
	g, _ := cipher.NewGCM(blk)
	if len(b) < g.NonceSize() {
		return "", errors.New("bad ciphertext")
	}
	p, err := g.Open(nil, b[:g.NonceSize()], b[g.NonceSize():], nil)
	return string(p), err
}

func (a *App) issue(c *fiber.Ctx, uid string) error {
	var epoch int
	if err := a.db.QueryRow(c.Context(), `SELECT session_epoch FROM users WHERE id=$1`, uid).Scan(&epoch); err != nil {
		return err
	}
	t := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"sub": uid, "ep": epoch, "exp": time.Now().Add(30 * 24 * time.Hour).Unix()})
	s, err := t.SignedString(a.secret)
	if err != nil {
		return err
	}
	c.Cookie(&fiber.Cookie{Name: "rf_session", Value: s, HTTPOnly: true, SameSite: "Lax", Path: "/", Secure: a.hosted, Expires: time.Now().Add(30 * 24 * time.Hour)})
	return nil
}

func (a *App) requireAuth(c *fiber.Ctx) error {
	tok := c.Cookies("rf_session")
	if tok == "" {
		return fiber.NewError(401, "Sign in to continue.")
	}
	t, err := jwt.Parse(tok, func(*jwt.Token) (any, error) { return a.secret, nil }, jwt.WithValidMethods([]string{"HS256"}))
	if err != nil || !t.Valid {
		return fiber.NewError(401, "Your session ended. Sign in again.")
	}
	cl := t.Claims.(jwt.MapClaims)
	sub, _ := cl["sub"].(string)
	ep, _ := cl["ep"].(float64) // sessions from before this check count as 0
	var epoch int
	if err := a.db.QueryRow(c.Context(), `SELECT session_epoch FROM users WHERE id=$1`, sub).Scan(&epoch); err != nil {
		if noRows(err) {
			return fiber.NewError(401, "Your session ended. Sign in again.")
		}
		return err
	}
	if epoch != int(ep) {
		return fiber.NewError(401, "Your password changed. Sign in again.")
	}
	c.Locals("uid", sub)
	return c.Next()
}

func uid(c *fiber.Ctx) string { return c.Locals("uid").(string) }

// a real bcrypt hash of a random value nobody knows
var decoyHash = func() string {
	b := make([]byte, 24)
	rand.Read(b)
	h, _ := bcrypt.GenerateFromPassword(b, 12)
	return string(h)
}()

func checkPassword(p string) error {
	if utf8.RuneCountInString(p) < 8 {
		return fiber.NewError(400, "Use at least 8 characters for the password.")
	}
	if len(p) > 72 { // bcrypt cannot read further than this
		return fiber.NewError(400, "Use 72 characters or fewer for the password.")
	}
	return nil
}

type creds struct {
	Email    string `json:"email"`
	Password string `json:"password"`
	Name     string `json:"name"`
	Token    string `json:"token"`
}

func (a *App) register(c *fiber.Ctx) error {
	var in creds
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	in.Email = strings.ToLower(strings.TrimSpace(in.Email))
	if m, err := mail.ParseAddress(in.Email); err != nil || m.Address != in.Email || len(in.Email) > 254 {
		return fiber.NewError(400, "Enter a full email address, like ana@example.com.")
	}
	if err := checkPassword(in.Password); err != nil {
		return err
	}
	in.Name = clip(strings.TrimSpace(in.Name), 80)
	h, _ := bcrypt.GenerateFromPassword([]byte(in.Password), 12)
	var id string
	// an account the web version made on this computer has no password yet; signing up here gives it one
	err := a.db.QueryRow(c.Context(), `UPDATE users SET password_hash=$2 WHERE email=$1 AND password_hash='!' RETURNING id`, in.Email, string(h)).Scan(&id)
	if err == nil {
		if err := a.issue(c, id); err != nil {
			return err
		}
		return a.meAs(c, id)
	}
	err = a.db.QueryRow(c.Context(), `INSERT INTO users(email,name,password_hash,is_owner) VALUES($1,$2,$3,NOT EXISTS(SELECT 1 FROM users)) RETURNING id`, in.Email, in.Name, string(h)).Scan(&id)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			return fiber.NewError(409, "That email already has an account. Sign in instead.")
		}
		return err
	}
	if err := a.issue(c, id); err != nil {
		return err
	}
	return c.JSON(fiber.Map{"id": id, "email": in.Email, "name": in.Name})
}

func (a *App) login(c *fiber.Ctx) error {
	var in creds
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	var id, hash, name string
	err := a.db.QueryRow(c.Context(), `SELECT id,password_hash,name FROM users WHERE email=$1`, strings.ToLower(strings.TrimSpace(in.Email))).Scan(&id, &hash, &name)
	if err != nil {
		hash = decoyHash // same work either way, so timing does not reveal which emails exist
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Password)) != nil || err != nil {
		return fiber.NewError(401, "That email and password do not match.")
	}
	if err := a.issue(c, id); err != nil {
		return err
	}
	return c.JSON(fiber.Map{"id": id, "email": in.Email, "name": name})
}

func (a *App) logout(c *fiber.Ctx) error {
	c.Cookie(&fiber.Cookie{Name: "rf_session", Value: "", Expires: time.Unix(0, 0), Path: "/"})
	return c.JSON(fiber.Map{"ok": true})
}

func (a *App) meAs(c *fiber.Ctx, id string) error { c.Locals("uid", id); return a.me(c) }

func (a *App) me(c *fiber.Ctx) error {
	m, err := a.account(c)
	if err != nil {
		return err
	}
	return c.JSON(m)
}

func (a *App) account(c *fiber.Ctx) (fiber.Map, error) {
	var email, name, theme string
	var prefs json.RawMessage
	var desktop bool
	if err := a.db.QueryRow(c.Context(), `SELECT email,name,theme,prefs,password_hash='desktop-only' FROM users WHERE id=$1`, uid(c)).Scan(&email, &name, &theme, &prefs, &desktop); err != nil {
		return nil, err
	}
	return fiber.Map{"id": uid(c), "email": email, "name": name, "theme": theme, "prefs": prefs, "hosted": a.hosted, "desktop": desktop}, nil
}

func (a *App) updateMe(c *fiber.Ctx) error {
	var in struct {
		Name, Theme *string
		Prefs       map[string]any
	}
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	if in.Theme != nil && !contains([]string{"dark", "light", "system"}, *in.Theme) {
		return fiber.NewError(400, "Choose light, dark or system.")
	}
	if in.Name != nil {
		n := clip(strings.TrimSpace(*in.Name), 80)
		in.Name = &n
	}
	var prefs any
	if in.Prefs != nil && !a.hosted { // the web version passes these on to the person's computer instead
		b, _ := json.Marshal(in.Prefs)
		if len(b) > 20000 {
			return fiber.NewError(400, "Those settings are too large to save.")
		}
		prefs = string(b)
	}
	if _, err := a.db.Exec(c.Context(), `UPDATE users SET name=COALESCE($2,name), theme=COALESCE($3,theme), prefs=json_patch(prefs,COALESCE($4,'{}')) WHERE id=$1`, uid(c), in.Name, in.Theme, prefs); err != nil {
		return err
	}
	if a.hosted {
		return a.hostedMe(c)
	}
	return a.me(c)
}

func (a *App) changePassword(c *fiber.Ctx) error {
	var in struct{ Current, New string }
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	if err := checkPassword(in.New); err != nil {
		return err
	}
	var hash string
	a.db.QueryRow(c.Context(), `SELECT password_hash FROM users WHERE id=$1`, uid(c)).Scan(&hash)
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Current)) != nil {
		return fiber.NewError(403, "That is not your current password.")
	}
	h, _ := bcrypt.GenerateFromPassword([]byte(in.New), 12)
	if _, err := a.db.Exec(c.Context(), `UPDATE users SET password_hash=$2, session_epoch=session_epoch+1 WHERE id=$1`, uid(c), string(h)); err != nil {
		return err
	}
	if err := a.issue(c, uid(c)); err != nil { // this device stays signed in; every other one is signed out
		return err
	}
	return c.JSON(fiber.Map{"ok": true})
}

// forgot always answers the same way (no account enumeration). No SMTP is configured in local mode,
// so the reset link is written to the API log; see docs for wiring SMTP.
func (a *App) forgot(c *fiber.Ctx) error {
	var in creds
	c.BodyParser(&in)
	var id string
	if a.db.QueryRow(c.Context(), `SELECT id FROM users WHERE email=$1`, strings.ToLower(strings.TrimSpace(in.Email))).Scan(&id) == nil {
		raw := make([]byte, 24)
		rand.Read(raw)
		tok := hex.EncodeToString(raw)
		sum := sha256.Sum256([]byte(tok))
		a.db.Exec(c.Context(), `INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES($1,$2,strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 hour'))`, hex.EncodeToString(sum[:]), id)
		log.Printf("PASSWORD RESET LINK for this account: %s/reset?token=%s", a.publicURL, tok)
	}
	return c.JSON(fiber.Map{"ok": true, "message": "If that email has an account, a reset link is ready."})
}

func (a *App) reset(c *fiber.Ctx) error {
	var in creds
	if c.BodyParser(&in) != nil {
		return fiber.NewError(400, "That request could not be read.")
	}
	if err := checkPassword(in.Password); err != nil {
		return err
	}
	sum := sha256.Sum256([]byte(in.Token))
	var u string
	err := a.db.QueryRow(c.Context(), `UPDATE password_resets SET used=1 WHERE token_hash=$1 AND NOT used AND expires_at>now() RETURNING user_id`, hex.EncodeToString(sum[:])).Scan(&u)
	if err != nil {
		return fiber.NewError(400, "That reset link was already used or is more than an hour old. Ask for a new one.")
	}
	h, _ := bcrypt.GenerateFromPassword([]byte(in.Password), 12)
	if _, err := a.db.Exec(c.Context(), `UPDATE users SET password_hash=$2, session_epoch=session_epoch+1 WHERE id=$1`, u, string(h)); err != nil {
		return err
	}
	a.db.Exec(c.Context(), `UPDATE password_resets SET used=1 WHERE user_id=$1`, u)
	return c.JSON(fiber.Map{"ok": true})
}
