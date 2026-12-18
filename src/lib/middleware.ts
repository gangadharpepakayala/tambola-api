import type { Context, Next } from "hono";
import { getSessionSecret, verifySessionToken } from "./auth";
import type { Env, SessionPayload } from "../types";

export interface AppVariables {
  session: SessionPayload;
}

export function getRoomDOStub(env: Env, roomCode: string): DurableObjectStub {
  const id = env.TAMBOLA_ROOM.idFromName(roomCode.toUpperCase());
  return env.TAMBOLA_ROOM.get(id);
}

export async function forwardToRoomDO(
  env: Env,
  roomCode: string,
  path: string,
  body?: unknown
): Promise<Response> {
  const stub = getRoomDOStub(env, roomCode);
  const url = `https://do.internal${path}?roomCode=${encodeURIComponent(roomCode.toUpperCase())}`;
  return stub.fetch(
    new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  );
}

export async function requireAuth(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: Next
) {
  const authHeader = c.req.header("Authorization");
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const session = await verifySessionToken(token, getSessionSecret(c.env.SESSION_SECRET));
  if (!session) {
    return c.json({ error: "Unauthorized: invalid or expired session token" }, 401);
  }
  const roomCodeParam = c.req.param("roomCode");
  if (roomCodeParam && roomCodeParam.toUpperCase() !== session.roomCode.toUpperCase()) {
    return c.json({ error: "Forbidden: session does not belong to this room" }, 403);
  }
  c.set("session", session);
  await next();
}

export async function requireAdmin(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: Next
) {
  const session = c.get("session");
  if (!session || session.role !== "admin") {
    return c.json({ error: "Forbidden: host/admin privileges required" }, 403);
  }
  await next();
}
