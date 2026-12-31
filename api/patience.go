package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/valyala/fasthttp"
)

// limitError means the AI plan or key has no room left for now. At is when it opens again, or zero when the AI did not say.
type limitError struct {
	Msg string
	At  time.Time
}

func (e *limitError) Error() string { return e.Msg }

const maxWait = 8 * time.Hour // a plan that opens later than this (a weekly limit) stops the video instead

// The worker marks a plan limit as "LIMIT:<unix seconds or 0>|message". Keys answer with HTTP 429.
var reLimit = regexp.MustCompile(`^LIMIT:(\d+)\|`)

func asLimit(err error) *limitError {
	var l *limitError
	if err == nil || errors.As(err, &l) {
		return l
	}
	msg := err.Error()
	if m := reLimit.FindStringSubmatch(msg); m != nil {
		l = &limitError{Msg: strings.TrimSpace(msg[len(m[0]):])}
		if n, _ := strconv.ParseInt(m[1], 10, 64); n > 0 {
			l.At = time.Unix(n, 0)
		}
		return l
	}
	if strings.Contains(msg, " returned 429") {
		return &limitError{Msg: msg}
	}
	return nil
}

func (e *limitError) explain() string {
	if e.At.IsZero() {
		return "Your AI writer has reached its limit for now. Everything finished so far is kept. Try again later."
	}
	return "Your AI writer has reached its limit until " + e.At.Local().Format("Monday 3:04 PM") + ". Everything finished so far is kept. Try again then."
}

// making is the video a background request belongs to. Requests made for one are timed, and they wait when the AI plan
// is used up instead of failing the video.
type making struct {
	job string
	say func(string)
}
type makingKey struct{}

func (a *App) timed(ctx context.Context, kind, note string, try int, f func() (Usage, error)) error {
	m, _ := ctx.Value(makingKey{}).(*making)
	if m == nil {
		_, err := f()
		return err
	}
	id := a.stepStart(m.job, kind, nil, try, note)
	u, err := f()
	a.stepEnd(m.job, id, err == nil, u, "")
	return err
}

// waitForPlan returns nil once it is worth asking again, or an error when it is not worth waiting.
func (a *App) waitForPlan(ctx context.Context, l *limitError) error {
	m, _ := ctx.Value(makingKey{}).(*making)
	at := l.At
	if at.IsZero() {
		at = time.Now().Add(10 * time.Minute)
	}
	if m == nil || time.Until(at) > maxWait {
		return fiber.NewError(502, l.explain())
	}
	if time.Until(at) < 15*time.Second {
		at = time.Now().Add(15 * time.Second)
	}
	m.say("Waiting for your AI plan. Carries on at " + at.Local().Format("3:04 PM"))
	id := a.stepStart(m.job, "limit", nil, 1, "")
	defer func() { a.stepEnd(m.job, id, true, Usage{}, "") }()
	for time.Now().Before(at) { // short sleeps, so the clock is right again after the computer slept
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(min(5*time.Second, max(time.Millisecond, time.Until(at)))):
		}
	}
	return nil
}

// whileRunning gives a context that ends when the job is no longer running, so work stops soon after a person cancels.
func (a *App) whileRunning(job string) (context.Context, context.CancelFunc) {
	ctx, cancel := context.WithCancel(context.Background())
	ch, off := a.hub.sub("job:" + job)
	go func() {
		defer off()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ch:
				var st string
				if a.db.QueryRow(ctx, `SELECT status FROM jobs WHERE id=$1`, job).Scan(&st) != nil || st != "running" {
					cancel()
					return
				}
			}
		}
	}()
	return ctx, cancel
}

const quietFor = 12 * time.Second

// slowly answers a request that may take minutes. After a few quiet seconds it starts the answer with blank space, which
// JSON allows, so that no browser gives up on it. An error after that point is sent inside the answer, with its status.
func slowly(c *fiber.Ctx, f func(ctx context.Context) (any, error)) error {
	type res struct {
		v   any
		err error
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	ch := make(chan res, 1)
	go func() {
		defer func() {
			if r := recover(); r != nil {
				ch <- res{nil, fmt.Errorf("panic: %v", r)}
			}
		}()
		v, err := f(ctx)
		ch <- res{v, err}
	}()
	select {
	case r := <-ch:
		cancel()
		if r.err != nil {
			return r.err
		}
		return c.JSON(r.v)
	case <-time.After(quietFor):
	}
	c.Set("Content-Type", "application/json")
	c.Set("Cache-Control", "no-cache")
	c.Set("X-Accel-Buffering", "no")
	c.Context().SetBodyStreamWriter(fasthttp.StreamWriter(func(w *bufio.Writer) {
		defer cancel()
		w.WriteString(" ")
		w.Flush()
		for {
			select {
			case r := <-ch:
				if r.err != nil {
					code, msg := 500, "Something went wrong in Reelforge. Try again."
					var fe *fiber.Error
					if errors.As(r.err, &fe) {
						code, msg = fe.Code, fe.Message
					}
					r.v = fiber.Map{"error": msg, "failed": code}
				}
				b, _ := json.Marshal(r.v)
				w.Write(b)
				w.Flush()
				return
			case <-time.After(5 * time.Second):
				if _, err := w.WriteString(" "); err != nil || w.Flush() != nil {
					return // the person left
				}
			}
		}
	}))
	return nil
}
