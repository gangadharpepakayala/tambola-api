import { Hono } from "hono";
import { cors } from "hono/cors";
import { getSessionSecret, verifySessionToken } from "./lib/auth";
import { getRoomDOStub } from "./lib/middleware";
import gameRoutes from "./routes/game";
import playersRoutes from "./routes/players";
import prizesRoutes from "./routes/prizes";
import roomsRoutes from "./routes/rooms";
import ticketsRoutes from "./routes/tickets";
import type { Env } from "./types";

export { TambolaRoomDO } from "./durable-objects/TambolaRoomDO";

const app = new Hono<{ Bindings: Env }>();

app.use(
  "/api/*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
  })
);

app.onError((err, c) => {
  console.error("Unhandled API error:", err);
  return c.json(
    { error: err instanceof Error ? err.message : "Internal server error" },
    500
  );
});

app.get("/api/health", (c) => {
  return c.json({ status: "ok", service: "tambola-api", timestamp: new Date().toISOString() });
});

app.route("/api/rooms", roomsRoutes);
app.route("/api/rooms", gameRoutes);
app.route("/api/rooms", prizesRoutes);
app.route("/api/rooms", playersRoutes);
app.route("/api", ticketsRoutes);

// WebSocket endpoint: /ws/:roomCode?token=<sessionToken>
app.get("/ws/:roomCode", async (c) => {
  if (c.req.header("Upgrade") !== "websocket") {
    return c.json({ error: "Expected Upgrade: websocket" }, 426);
  }

  const roomCode = c.req.param("roomCode").trim().toUpperCase();
  const token = c.req.query("token");
  const session = await verifySessionToken(token, getSessionSecret(c.env.SESSION_SECRET));

  if (!session || session.roomCode.toUpperCase() !== roomCode) {
    return c.json({ error: "Unauthorized WebSocket connection" }, 401);
  }

  const stub = getRoomDOStub(c.env, roomCode);
  const headers = new Headers(c.req.raw.headers);
  headers.set("X-Tambola-Session", JSON.stringify(session));

  return stub.fetch(
    new Request(c.req.url, {
      method: "GET",
      headers,
    })
  );
});

// Fallback to Cloudflare Workers Static Assets for the React SPA
app.all("*", async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.json({ error: "Not found" }, 404);
});

export default app;
