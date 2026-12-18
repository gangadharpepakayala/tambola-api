import { Hono } from "hono";
import { getRoomPrizes, getRoomWinners } from "../lib/db";
import {
  type AppVariables,
  forwardToRoomDO,
  requireAdmin,
  requireAuth,
} from "../lib/middleware";
import { checkRateLimit } from "../lib/rateLimit";
import type { Env, PrizeCode } from "../types";

const prizes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

prizes.use("/:roomCode/*", requireAuth);

prizes.get("/:roomCode/prizes", async (c) => {
  const session = c.get("session");
  const [roomPrizes, winners] = await Promise.all([
    getRoomPrizes(c.env.DB, session.roomId),
    getRoomWinners(c.env.DB, session.roomId),
  ]);
  return c.json({ prizes: roomPrizes, winners });
});

prizes.post("/:roomCode/claims", async (c) => {
  const session = c.get("session");
  const rl = checkRateLimit(`claim:${session.playerId}`, 15, 30_000);
  if (!rl.allowed) {
    return c.json({ error: "Too many claim attempts. Please wait." }, 429);
  }

  const body = (await c.req.json().catch(() => null)) as {
    ticketId?: string;
    prizeCode?: PrizeCode;
  } | null;

  if (!body?.ticketId || !body?.prizeCode) {
    return c.json({ error: "ticketId and prizeCode are required" }, 400);
  }

  const res = await forwardToRoomDO(c.env, session.roomCode, "/internal/claim", {
    playerId: session.playerId,
    ticketId: body.ticketId,
    prizeCode: body.prizeCode,
  });
  const data = await res.json();
  return c.json(data, res.status as 200);
});

prizes.post("/:roomCode/claims/:claimId/approve", requireAdmin, async (c) => {
  const session = c.get("session");
  const claimId = c.req.param("claimId");
  const res = await forwardToRoomDO(c.env, session.roomCode, "/internal/approve-claim", {
    claimId,
  });
  const data = await res.json();
  return c.json(data, res.status as 200);
});

prizes.post("/:roomCode/claims/:claimId/reject", requireAdmin, async (c) => {
  const session = c.get("session");
  const claimId = c.req.param("claimId");
  const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
  const res = await forwardToRoomDO(c.env, session.roomCode, "/internal/reject-claim", {
    claimId,
    reason: body.reason,
  });
  const data = await res.json();
  return c.json(data, res.status as 200);
});

export default prizes;
