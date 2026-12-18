import { Hono } from "hono";
import { getPlayerTickets, getTicketById } from "../lib/db";
import { type AppVariables, requireAuth } from "../lib/middleware";
import type { Env } from "../types";

const tickets = new Hono<{ Bindings: Env; Variables: AppVariables }>();

tickets.get("/rooms/:roomCode/tickets", requireAuth, async (c) => {
  const session = c.get("session");
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? 50)));
  const offset = Math.max(0, Number(c.req.query("offset") ?? 0));

  const allTickets =
    session.role === "admin"
      ? await getPlayerTickets(c.env.DB, session.roomId)
      : await getPlayerTickets(c.env.DB, session.roomId, session.playerId);

  const paged = allTickets.slice(offset, offset + limit);
  return c.json({ tickets: paged, total: allTickets.length, limit, offset });
});

tickets.get("/tickets/:ticketId", requireAuth, async (c) => {
  const session = c.get("session");
  const ticketId = c.req.param("ticketId");
  if (!ticketId) {
    return c.json({ error: "Ticket ID is required" }, 400);
  }
  const ticket = await getTicketById(c.env.DB, ticketId);

  if (!ticket || ticket.roomId !== session.roomId) {
    return c.json({ error: "Ticket not found" }, 404);
  }
  if (session.role !== "admin" && ticket.playerId !== session.playerId) {
    return c.json({ error: "Forbidden: cannot view another player's ticket" }, 403);
  }

  return c.json({ ticket });
});

export default tickets;
