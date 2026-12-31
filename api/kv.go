package main

import (
	"encoding/json"
	"strings"

	"github.com/gofiber/fiber/v2"
)

func (a *App) listKV(table string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		rows, err := a.db.Query(c.Context(), `SELECT id,name,data FROM `+table+` WHERE user_id=$1 ORDER BY created_at DESC`, uid(c))
		if err != nil {
			return err
		}
		defer rows.Close()
		out := []fiber.Map{}
		for rows.Next() {
			var id, name string
			var d json.RawMessage
			rows.Scan(&id, &name, &d)
			out = append(out, fiber.Map{"id": id, "name": name, "data": d})
		}
		return c.JSON(out)
	}
}

func (a *App) createKV(table string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		var in struct {
			Name string          `json:"name"`
			Data json.RawMessage `json:"data"`
		}
		if c.BodyParser(&in) != nil {
			return fiber.NewError(400, "That request could not be read.")
		}
		if in.Name = clip(strings.TrimSpace(in.Name), 80); in.Name == "" {
			return fiber.NewError(400, "Give it a name.")
		}
		if in.Data == nil {
			in.Data = json.RawMessage(`{}`)
		}
		var id string
		if err := a.db.QueryRow(c.Context(), `INSERT INTO `+table+`(user_id,name,data) VALUES($1,$2,$3) RETURNING id`, uid(c), in.Name, in.Data).Scan(&id); err != nil {
			return err
		}
		return c.JSON(fiber.Map{"id": id})
	}
}

func (a *App) updateKV(table string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		var in struct {
			Name *string         `json:"name"`
			Data json.RawMessage `json:"data"`
		}
		if c.BodyParser(&in) != nil {
			return fiber.NewError(400, "That request could not be read.")
		}
		if in.Name != nil {
			n := clip(strings.TrimSpace(*in.Name), 80)
			if n == "" {
				return fiber.NewError(400, "Give it a name.")
			}
			in.Name = &n
		}
		t, err := a.db.Exec(c.Context(), `UPDATE `+table+` SET name=COALESCE($3,name), data=COALESCE($4,data) WHERE id=$1 AND user_id=$2`, c.Params("id"), uid(c), in.Name, nullJSON(in.Data))
		if err != nil {
			return err
		}
		if t.RowsAffected() == 0 {
			return fiber.NewError(404, "That was already deleted.")
		}
		return c.JSON(fiber.Map{"ok": true})
	}
}

func (a *App) deleteKV(table string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		t, err := a.db.Exec(c.Context(), `DELETE FROM `+table+` WHERE id=$1 AND user_id=$2`, c.Params("id"), uid(c))
		if err != nil {
			return err
		}
		if t.RowsAffected() == 0 {
			return fiber.NewError(404, "That was already deleted.")
		}
		return c.JSON(fiber.Map{"ok": true})
	}
}
