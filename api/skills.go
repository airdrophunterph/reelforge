package main

import (
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
)

type Skill struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Kind        string `json:"kind"` // quick | engine | guide | alias
	Usable      bool   `json:"usable"`
	Why         string `json:"why,omitempty"`
	ThreeD      bool   `json:"threeD"`
	HasPreview  bool   `json:"hasPreview"`
	Dir         string `json:"-"`
}

var (
	reFront = regexp.MustCompile(`(?s)^---\n(.*?)\n---`)
)

// scanSkills reads the skills folder on every call, so a skill dropped into the folder appears without a rebuild.
func (a *App) scanSkills() []Skill {
	var out []Skill
	ents, _ := os.ReadDir(a.skillsDir)
	for _, e := range ents {
		dir := filepath.Join(a.skillsDir, e.Name())
		b, err := os.ReadFile(filepath.Join(dir, "SKILL.md"))
		if err != nil {
			continue
		}
		s := Skill{ID: e.Name(), Dir: dir, Name: e.Name()}
		md := string(b)
		if m := reFront.FindStringSubmatch(md); m != nil {
			for _, ln := range strings.Split(m[1], "\n") {
				if k, v, ok := strings.Cut(ln, ":"); ok {
					switch strings.TrimSpace(k) {
					case "name":
						s.Name = strings.TrimSpace(v)
					case "description":
						s.Description = strings.TrimSpace(v)
					}
				}
			}
			md = md[len(m[0]):]
		}
		tb, errT := os.ReadFile(filepath.Join(dir, "template.html"))
		main, errE := os.ReadFile(filepath.Join(dir, "engine", "src", "human.js"))
		s.Usable = true
		switch {
		case errT == nil:
			s.Kind, s.ThreeD = "quick", strings.Contains(string(tb), "three")
		case errE == nil:
			s.Kind, s.ThreeD = "engine", strings.Contains(string(main), "three")
		case strings.Contains(md, "under another name"):
			s.Kind, s.Usable, s.Why = "alias", false, "The same style as another one, under a second name."
		default:
			s.Kind = "guide" // only a written guide: the AI works from that
		}
		_, err = os.Stat(a.previewPath(s.ID))
		s.HasPreview = err == nil || packedPreview(s.ID) != nil
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func (a *App) previewPath(id string) string {
	return filepath.Join(a.dataDir, "shared", "skill-previews", filepath.Base(id)+".mp4")
}

// packedPreview is the clip that ships inside the program for the styles in the kit, so they show on first run.
func packedPreview(id string) []byte {
	b, err := uiFS.ReadFile("ui/media/" + filepath.Base(id) + ".mp4")
	if err != nil {
		return nil
	}
	return b
}

func (a *App) findSkill(id string) *Skill {
	for _, s := range a.scanSkills() {
		if s.ID == id {
			c := s
			return &c
		}
	}
	return nil
}

func (a *App) listSkills(c *fiber.Ctx) error { return c.JSON(a.scanSkills()) }

func (a *App) getSkill(c *fiber.Ctx) error {
	s := a.findSkill(c.Params("id"))
	if s == nil {
		return fiber.NewError(404, "That style does not exist.")
	}
	return c.JSON(s)
}

func (a *App) serveSkillPreview(c *fiber.Ctx) error {
	p := a.previewPath(strings.TrimSuffix(c.Params("id"), ".mp4"))
	if _, err := os.Stat(p); err != nil {
		if packedPreview(strings.TrimSuffix(c.Params("id"), ".mp4")) == nil {
			return fiber.NewError(404, "No preview yet.")
		}
		return c.Redirect("/media/" + url.PathEscape(strings.TrimSuffix(c.Params("id"), ".mp4")) + ".mp4")
	}
	c.Set("Cache-Control", "public, max-age="+strconv.Itoa(int(time.Hour.Seconds())))
	return a.sendMedia(c, p)
}
