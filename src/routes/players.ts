import { Hono } from "hono";
import { getRoomPlayers } from "../lib/db";
import { type AppVariables, requireAuth } from "../lib/middleware";
import type { Env } from "../types";

const players = new Hono<{ Bindings: Env; Variables: AppVariables }>();

players.get("/:roomCode/players", requireAuth, async (c) => {
  const session = c.get("session");
  const list = await getRoomPlayers(c.env.DB, session.roomId);
  return c.json({ players: list, total: list.length });
});

export default players;
