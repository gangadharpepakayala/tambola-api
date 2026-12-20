import { Hono } from "hono";
import {
  generateId,
  generateRoomCode,
  getSessionSecret,
  signSessionToken,
} from "../lib/auth";
import {
  createTicketsForPlayer,
  getRoomPlayers,
  getRoomPrizes,
  getRoomSummaryByCode,
  logGameEvent,
} from "../lib/db";
import {
  type AppVariables,
  forwardToRoomDO,
  requireAuth,
} from "../lib/middleware";
import { checkRateLimit } from "../lib/rateLimit";
import type { Env, PrizeCode, RoomSettings } from "../types";

const rooms = new Hono<{ Bindings: Env; Variables: AppVariables }>();

interface CreateRoomBody {
  hostName?: string;
  roomName?: string;
  maxPlayers?: number;
  ticketsPerPlayer?: number;
  settings?: Partial<RoomSettings>;
  enabledPrizes?: { prizeCode: PrizeCode; isEnabled: boolean; maxWinners?: number }[];
}

rooms.post("/", async (c) => {
  const clientIp = c.req.header("CF-Connecting-IP") || "local";
  const rl = checkRateLimit(`create_room:${clientIp}`, 15, 60_000);
  if (!rl.allowed) {
    return c.json(
      { error: `Too many rooms created. Retry in ${rl.retryAfterSeconds}s` },
      429
    );
  }

  const body = (await c.req.json().catch(() => null)) as CreateRoomBody | null;
  if (!body) {
    return c.json({ error: "Invalid JSON request body" }, 400);
  }

  const hostName = body.hostName?.trim();
  const roomName = body.roomName?.trim();
  if (!hostName || hostName.length < 2 || hostName.length > 32) {
    return c.json({ error: "Host name must be between 2 and 32 characters" }, 400);
  }
  if (!roomName || roomName.length < 2 || roomName.length > 50) {
    return c.json({ error: "Room name must be between 2 and 50 characters" }, 400);
  }

  const maxPlayers = Number(body.maxPlayers ?? 50);
  if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 500) {
    return c.json({ error: "maxPlayers must be an integer between 2 and 500" }, 400);
  }

  const ticketsPerPlayer = Number(body.ticketsPerPlayer ?? 1);
  if (!Number.isInteger(ticketsPerPlayer) || ticketsPerPlayer < 1 || ticketsPerPlayer > 6) {
    return c.json({ error: "ticketsPerPlayer must be an integer between 1 and 6" }, 400);
  }

  const callIntervalSeconds = Number(body.settings?.callIntervalSeconds ?? 5);
  if (!Number.isInteger(callIntervalSeconds) || callIntervalSeconds < 2 || callIntervalSeconds > 60) {
    return c.json({ error: "callIntervalSeconds must be between 2 and 60" }, 400);
  }

  const settings: RoomSettings = {
    autoCallEnabled: Boolean(body.settings?.autoCallEnabled ?? false),
    callIntervalSeconds,
    claimValidationMode: body.settings?.claimValidationMode === "manual" ? "manual" : "auto",
    autoMarkAllowed: Boolean(body.settings?.autoMarkAllowed ?? true),
    tieBreakerRule:
      body.settings?.tieBreakerRule === "earliest_sequence" ? "earliest_sequence" : "first_claim",
  };

  // Generate unique 6-character room code
  let roomCode = generateRoomCode(6);
  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await getRoomSummaryByCode(c.env.DB, roomCode);
    if (!existing) break;
    roomCode = generateRoomCode(6);
  }

  const hostUserId = generateId("usr");
  const roomId = generateId("rm");
  const adminPlayerId = generateId("ply");
  const now = new Date().toISOString();

  // Fetch global prize categories to initialize room_prizes
  const { results: categories } = await c.env.DB.prepare(
    `SELECT id, prize_code, is_enabled, max_winners FROM prize_categories ORDER BY sort_order ASC`
  ).all<{ id: string; prize_code: PrizeCode; is_enabled: number; max_winners: number }>();

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(`INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)`).bind(
      hostUserId,
      hostName,
      now
    ),
    c.env.DB.prepare(
      `INSERT INTO game_rooms (id, room_code, host_user_id, room_name, status, max_players, tickets_per_player, settings_json, created_at)
       VALUES (?, ?, ?, ?, 'waiting', ?, ?, ?, ?)`
    ).bind(
      roomId,
      roomCode,
      hostUserId,
      roomName,
      maxPlayers,
      ticketsPerPlayer,
      JSON.stringify(settings),
      now
    ),
    c.env.DB.prepare(
      `INSERT INTO game_players (id, room_id, user_id, display_name, role, connection_status, joined_at)
       VALUES (?, ?, ?, ?, 'admin', 'connected', ?)`
    ).bind(adminPlayerId, roomId, hostUserId, hostName, now),
  ];

  const overrideMap = new Map(
    (body.enabledPrizes ?? []).map((p) => [p.prizeCode, p])
  );

  for (const cat of categories ?? []) {
    const override = overrideMap.get(cat.prize_code);
    const isEnabled = override ? (override.isEnabled ? 1 : 0) : cat.is_enabled;
    const maxWinners = override?.maxWinners
      ? Math.max(1, Math.min(10, Math.floor(override.maxWinners)))
      : cat.max_winners;

    statements.push(
      c.env.DB.prepare(
        `INSERT INTO room_prizes (id, room_id, prize_category_id, is_enabled, max_winners)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(generateId("rpz"), roomId, cat.id, isEnabled, maxWinners)
    );
  }

  await c.env.DB.batch(statements);
  const tickets = await createTicketsForPlayer(
    c.env.DB,
    roomId,
    adminPlayerId,
    ticketsPerPlayer
  );
  await logGameEvent(c.env.DB, roomId, "ROOM_CREATED", { roomCode, hostName });

  const room = await getRoomSummaryByCode(c.env.DB, roomCode);
  const prizes = await getRoomPrizes(c.env.DB, roomId);

  const token = await signSessionToken(
    {
      userId: hostUserId,
      playerId: adminPlayerId,
      roomId,
      roomCode,
      role: "admin",
      displayName: hostName,
    },
    getSessionSecret(c.env.SESSION_SECRET)
  );

  return c.json({ room, prizes, tickets, token, playerId: adminPlayerId, role: "admin" }, 201);
});

rooms.get("/:roomCode", async (c) => {
  const clientIp = c.req.header("CF-Connecting-IP") || "local";
  const rl = checkRateLimit(`lookup_room:${clientIp}`, 40, 60_000);
  if (!rl.allowed) {
    return c.json({ error: "Too many room lookups. Please slow down." }, 429);
  }

  const roomCode = c.req.param("roomCode").trim().toUpperCase();
  const room = await getRoomSummaryByCode(c.env.DB, roomCode);
  if (!room) {
    return c.json({ error: "Room not found. Please check the room code." }, 404);
  }
  const prizes = await getRoomPrizes(c.env.DB, room.id);
  return c.json({ room, prizes });
});

rooms.post("/:roomCode/join", async (c) => {
  const clientIp = c.req.header("CF-Connecting-IP") || "local";
  const rl = checkRateLimit(`join_room:${clientIp}`, 25, 60_000);
  if (!rl.allowed) {
    return c.json({ error: "Too many join attempts. Please wait a moment." }, 429);
  }

  const roomCode = c.req.param("roomCode").trim().toUpperCase();
  const body = (await c.req.json().catch(() => null)) as { playerName?: string } | null;
  const playerName = body?.playerName?.trim();

  if (!playerName || playerName.length < 2 || playerName.length > 32) {
    return c.json({ error: "Display name must be between 2 and 32 characters" }, 400);
  }

  const room = await getRoomSummaryByCode(c.env.DB, roomCode);
  if (!room) {
    return c.json({ error: "Invalid room code. Room does not exist." }, 404);
  }

  if (room.status === "ended") {
    return c.json({ error: "This game has already ended." }, 400);
  }
  if (room.status !== "waiting") {
    return c.json({ error: "Game has already started. Joining is closed." }, 400);
  }

  const existingPlayers = await getRoomPlayers(c.env.DB, room.id);

  if (existingPlayers.length >= room.maxPlayers) {
    return c.json({ error: "Room is full. Maximum player limit reached." }, 400);
  }

  const duplicateName = existingPlayers.some(
    (p) => p.displayName.toLowerCase() === playerName.toLowerCase()
  );
  if (duplicateName) {
    return c.json(
      { error: `A player named "${playerName}" is already in this room. Choose another name.` },
      409
    );
  }

  const userId = generateId("usr");
  const playerId = generateId("ply");
  const now = new Date().toISOString();

  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)`).bind(
      userId,
      playerName,
      now
    ),
    c.env.DB.prepare(
      `INSERT INTO game_players (id, room_id, user_id, display_name, role, connection_status, joined_at)
       VALUES (?, ?, ?, ?, 'player', 'connected', ?)`
    ).bind(playerId, room.id, userId, playerName, now),
  ]);

  const tickets = await createTicketsForPlayer(
    c.env.DB,
    room.id,
    playerId,
    room.ticketsPerPlayer
  );

  const playerDTO = {
    id: playerId,
    roomId: room.id,
    userId,
    displayName: playerName,
    role: "player" as const,
    connectionStatus: "connected" as const,
    joinedAt: now,
    ticketCount: tickets.length,
  };

  await logGameEvent(c.env.DB, room.id, "PLAYER_JOINED", { playerId, playerName });
  await forwardToRoomDO(c.env, roomCode, "/internal/player-joined", { player: playerDTO });

  const token = await signSessionToken(
    {
      userId,
      playerId,
      roomId: room.id,
      roomCode,
      role: "player",
      displayName: playerName,
    },
    getSessionSecret(c.env.SESSION_SECRET)
  );

  return c.json({ room, player: playerDTO, tickets, token, playerId, role: "player" }, 201);
});

rooms.post("/:roomCode/leave", requireAuth, async (c) => {
  const session = c.get("session");
  await forwardToRoomDO(c.env, session.roomCode, "/internal/player-left", {
    playerId: session.playerId,
  });
  return c.json({ ok: true });
});

export default rooms;
