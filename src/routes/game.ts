import { Hono } from "hono";
import { getFullGameState } from "../lib/db";
import {
  type AppVariables,
  forwardToRoomDO,
  requireAdmin,
  requireAuth,
} from "../lib/middleware";
import type { Env } from "../types";

const game = new Hono<{ Bindings: Env; Variables: AppVariables }>();

game.use("/:roomCode/*", requireAuth);

game.get("/:roomCode/state", async (c) => {
  const session = c.get("session");
  const state = await getFullGameState(
    c.env.DB,
    session.roomCode,
    session.playerId,
    session.role
  );
  if (!state) {
    return c.json({ error: "Room not found" }, 404);
  }
  return c.json(state);
});

game.post("/:roomCode/start", requireAdmin, async (c) => {
  const session = c.get("session");
  const res = await forwardToRoomDO(c.env, session.roomCode, "/internal/start");
  const data = await res.json();
  return c.json(data, res.status as 200);
});

game.post("/:roomCode/pause", requireAdmin, async (c) => {
  const session = c.get("session");
  const res = await forwardToRoomDO(c.env, session.roomCode, "/internal/pause");
  const data = await res.json();
  return c.json(data, res.status as 200);
});

game.post("/:roomCode/resume", requireAdmin, async (c) => {
  const session = c.get("session");
  const res = await forwardToRoomDO(c.env, session.roomCode, "/internal/resume");
  const data = await res.json();
  return c.json(data, res.status as 200);
});

game.post("/:roomCode/call-number", requireAdmin, async (c) => {
  const session = c.get("session");
  const res = await forwardToRoomDO(c.env, session.roomCode, "/internal/call-number");
  const data = await res.json();
  return c.json(data, res.status as 200);
});

game.post("/:roomCode/end", requireAdmin, async (c) => {
  const session = c.get("session");
  const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
  const res = await forwardToRoomDO(c.env, session.roomCode, "/internal/end", body);
  const data = await res.json();
  return c.json(data, res.status as 200);
});

game.post("/:roomCode/new-game", requireAdmin, async (c) => {
  const session = c.get("session");
  const res = await forwardToRoomDO(c.env, session.roomCode, "/internal/new-game");
  const data = await res.json();
  return c.json(data, res.status as 200);
});

export default game;
