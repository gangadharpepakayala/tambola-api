import { DurableObject } from "cloudflare:workers";
import { generateId, secureRandomInt } from "../lib/auth";
import {
  createTicketsForPlayer,
  getFullGameState,
  getPlayerTickets,
  getTicketById,
  logGameEvent,
} from "../lib/db";
import { validatePrizeClaim } from "../lib/prizeValidator";
import type {
  CalledNumberDTO,
  ClientWSMessage,
  Env,
  GameStateSnapshot,
  PlayerDTO,
  PlayerRole,
  PrizeClaimDTO,
  PrizeCode,
  ServerWSMessage,
  SessionPayload,
  WinnerDTO,
} from "../types";

interface SocketAttachment {
  playerId: string;
  userId: string;
  role: PlayerRole;
  displayName: string;
  roomId: string;
  roomCode: string;
}

export class TambolaRoomDO extends DurableObject<Env> {
  private roomCode: string | null = null;
  private stateCache: GameStateSnapshot | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private async ensureLoaded(roomCode?: string): Promise<GameStateSnapshot | null> {
    if (roomCode && !this.roomCode) {
      this.roomCode = roomCode.toUpperCase();
      await this.ctx.storage.put("roomCode", this.roomCode);
    }
    if (!this.roomCode) {
      this.roomCode = (await this.ctx.storage.get<string>("roomCode")) ?? null;
    }
    if (!this.roomCode) return null;

    if (!this.stateCache) {
      this.stateCache = await getFullGameState(this.env.DB, this.roomCode);
    }
    return this.stateCache;
  }

  private broadcast(message: ServerWSMessage, filterRole?: PlayerRole): void {
    const payload = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        if (filterRole) {
          const att = ws.deserializeAttachment() as SocketAttachment | null;
          if (!att || att.role !== filterRole) continue;
        }
        ws.send(payload);
      } catch {
        // Ignore dead sockets; webSocketClose/Error handles cleanup
      }
    }
  }

  private sendToSocket(ws: WebSocket, message: ServerWSMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Ignore send failure on closing socket
    }
  }

  private sendError(ws: WebSocket, code: string, message: string): void {
    this.sendToSocket(ws, { type: "ERROR", code, message });
  }

  private async scheduleAutoCallIfActive(state: GameStateSnapshot): Promise<void> {
    if (
      state.room.status === "active" &&
      state.room.settings.autoCallEnabled &&
      state.remainingCount > 0
    ) {
      const intervalMs = Math.max(2, Math.min(60, state.room.settings.callIntervalSeconds)) * 1000;
      await this.ctx.storage.setAlarm(Date.now() + intervalMs);
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const roomCodeParam = url.searchParams.get("roomCode")?.toUpperCase();

    // WebSocket Upgrade
    if (request.headers.get("Upgrade") === "websocket") {
      const sessionHeader = request.headers.get("X-Tambola-Session");
      if (!sessionHeader) {
        return new Response("Missing session context", { status: 401 });
      }
      const session = JSON.parse(sessionHeader) as SessionPayload;
      const state = await this.ensureLoaded(session.roomCode);
      if (!state) {
        return new Response("Room not found", { status: 404 });
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      const attachment: SocketAttachment = {
        playerId: session.playerId,
        userId: session.userId,
        role: session.role,
        displayName: session.displayName,
        roomId: session.roomId,
        roomCode: session.roomCode,
      };

      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(attachment);

      // Update player connection status in DB and cache
      await this.updateConnectionStatus(state, session.playerId, "connected");

      // Send initial personalized game state immediately
      const personalized = await this.buildPersonalizedState(state, session.playerId, session.role);
      this.sendToSocket(server, { type: "GAME_STATE", state: personalized });

      return new Response(null, { status: 101, webSocket: client });
    }

    // Internal RPC routes from Hono REST API
    const state = await this.ensureLoaded(roomCodeParam);
    if (!state && url.pathname !== "/internal/init") {
      return Response.json({ error: "Room not found" }, { status: 404 });
    }

    try {
      if (request.method === "POST" && url.pathname === "/internal/player-joined") {
        const body = (await request.json()) as { player: PlayerDTO };
        if (state) {
          const exists = state.players.some((p) => p.id === body.player.id);
          if (!exists) {
            state.players.push(body.player);
            state.room.playerCount = state.players.length;
          }
          this.broadcast({
            type: "PLAYER_JOINED",
            player: body.player,
            totalPlayers: state.room.playerCount,
          });
        }
        return Response.json({ ok: true });
      }

      if (request.method === "POST" && url.pathname === "/internal/player-left") {
        const body = (await request.json()) as { playerId: string };
        if (state) {
          await this.updateConnectionStatus(state, body.playerId, "disconnected");
        }
        return Response.json({ ok: true });
      }

      if (request.method === "POST" && url.pathname === "/internal/start") {
        const result = await this.handleStartGame(state!);
        return Response.json(result.body, { status: result.status });
      }

      if (request.method === "POST" && url.pathname === "/internal/pause") {
        const result = await this.handlePauseGame(state!);
        return Response.json(result.body, { status: result.status });
      }

      if (request.method === "POST" && url.pathname === "/internal/resume") {
        const result = await this.handleResumeGame(state!);
        return Response.json(result.body, { status: result.status });
      }

      if (request.method === "POST" && url.pathname === "/internal/call-number") {
        const result = await this.handleCallNextNumber(state!);
        return Response.json(result.body, { status: result.status });
      }

      if (request.method === "POST" && url.pathname === "/internal/end") {
        const body = (await request.json().catch(() => ({}))) as { reason?: string };
        const result = await this.handleEndGame(state!, body.reason || "Ended by host");
        return Response.json(result.body, { status: result.status });
      }

      if (request.method === "POST" && url.pathname === "/internal/new-game") {
        const result = await this.handleNewGame(state!);
        return Response.json(result.body, { status: result.status });
      }

      if (request.method === "POST" && url.pathname === "/internal/claim") {
        const body = (await request.json()) as {
          playerId: string;
          ticketId: string;
          prizeCode: PrizeCode;
        };
        const result = await this.handleClaimPrize(
          state!,
          body.playerId,
          body.ticketId,
          body.prizeCode
        );
        return Response.json(result.body, { status: result.status });
      }

      if (request.method === "POST" && url.pathname === "/internal/approve-claim") {
        const body = (await request.json()) as { claimId: string };
        const result = await this.handleApproveClaim(state!, body.claimId);
        return Response.json(result.body, { status: result.status });
      }

      if (request.method === "POST" && url.pathname === "/internal/reject-claim") {
        const body = (await request.json()) as { claimId: string; reason?: string };
        const result = await this.handleRejectClaim(state!, body.claimId, body.reason);
        return Response.json(result.body, { status: result.status });
      }

      if (request.method === "POST" && url.pathname === "/internal/mark-number") {
        const body = (await request.json()) as {
          playerId: string;
          ticketId: string;
          number: number;
          marked: boolean;
        };
        const result = await this.handleMarkTicketNumber(
          state!,
          body.playerId,
          body.ticketId,
          body.number,
          body.marked
        );
        return Response.json(result.body, { status: result.status });
      }

      return new Response("Not found", { status: 404 });
    } catch (err) {
      console.error("TambolaRoomDO fetch error:", err);
      return Response.json({ error: "Internal room error" }, { status: 500 });
    }
  }

  async alarm(): Promise<void> {
    const state = await this.ensureLoaded();
    if (!state) return;

    if (state.room.status !== "active" || !state.room.settings.autoCallEnabled) {
      return;
    }

    await this.handleCallNextNumber(state);
    await this.scheduleAutoCallIfActive(state);
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (!attachment) {
      this.sendError(ws, "UNAUTHORIZED", "Missing session attachment");
      return;
    }

    const state = await this.ensureLoaded(attachment.roomCode);
    if (!state) {
      this.sendError(ws, "ROOM_NOT_FOUND", "Room no longer exists");
      return;
    }

    let parsed: ClientWSMessage;
    try {
      const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
      parsed = JSON.parse(raw) as ClientWSMessage;
    } catch {
      this.sendError(ws, "INVALID_JSON", "Invalid WebSocket JSON payload");
      return;
    }

    switch (parsed.type) {
      case "PING":
        this.sendToSocket(ws, { type: "PONG", ts: Date.now() });
        break;

      case "PLAYER_JOIN":
      case "PLAYER_RECONNECT": {
        await this.updateConnectionStatus(state, attachment.playerId, "connected");
        const personalized = await this.buildPersonalizedState(
          state,
          attachment.playerId,
          attachment.role
        );
        this.sendToSocket(ws, { type: "GAME_STATE", state: personalized });
        break;
      }

      case "GET_GAME_STATE": {
        const personalized = await this.buildPersonalizedState(
          state,
          attachment.playerId,
          attachment.role
        );
        this.sendToSocket(ws, { type: "GAME_STATE", state: personalized });
        break;
      }

      case "CALL_NEXT_NUMBER": {
        if (attachment.role !== "admin") {
          this.sendError(ws, "FORBIDDEN", "Only the room host can call numbers");
          return;
        }
        const res = await this.handleCallNextNumber(state);
        if (res.status >= 400) {
          this.sendError(ws, "CALL_FAILED", String((res.body as { error?: string }).error ?? "Error"));
        }
        break;
      }

      case "PAUSE_GAME": {
        if (attachment.role !== "admin") {
          this.sendError(ws, "FORBIDDEN", "Only the room host can pause the game");
          return;
        }
        const res = await this.handlePauseGame(state);
        if (res.status >= 400) {
          this.sendError(ws, "PAUSE_FAILED", String((res.body as { error?: string }).error ?? "Error"));
        }
        break;
      }

      case "RESUME_GAME": {
        if (attachment.role !== "admin") {
          this.sendError(ws, "FORBIDDEN", "Only the room host can resume the game");
          return;
        }
        const res = await this.handleResumeGame(state);
        if (res.status >= 400) {
          this.sendError(ws, "RESUME_FAILED", String((res.body as { error?: string }).error ?? "Error"));
        }
        break;
      }

      case "MARK_TICKET_NUMBER": {
        const res = await this.handleMarkTicketNumber(
          state,
          attachment.playerId,
          parsed.ticketId,
          parsed.number,
          parsed.marked
        );
        if (res.status >= 400) {
          this.sendError(ws, "MARK_FAILED", String((res.body as { error?: string }).error ?? "Error"));
        } else {
          this.sendToSocket(ws, {
            type: "TICKET_UPDATED",
            ticketId: parsed.ticketId,
            markedNumbers: (res.body as { markedNumbers: number[] }).markedNumbers,
          });
        }
        break;
      }

      case "CLAIM_PRIZE": {
        const res = await this.handleClaimPrize(
          state,
          attachment.playerId,
          parsed.ticketId,
          parsed.prizeCode
        );
        if (res.status >= 400) {
          this.sendError(ws, "CLAIM_FAILED", String((res.body as { error?: string }).error ?? "Error"));
        }
        break;
      }

      default:
        this.sendError(ws, "UNKNOWN_EVENT", "Unsupported WebSocket event type");
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean): Promise<void> {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (attachment) {
      const state = await this.ensureLoaded(attachment.roomCode);
      if (state) {
        // Only mark disconnected if no other active socket for this player exists
        const stillConnected = this.ctx.getWebSockets().some((other) => {
          if (other === ws) return false;
          const att = other.deserializeAttachment() as SocketAttachment | null;
          return att?.playerId === attachment.playerId;
        });
        if (!stillConnected) {
          await this.updateConnectionStatus(state, attachment.playerId, "disconnected");
        }
      }
    }
    try {
      ws.close(code, reason);
    } catch {
      // Already closed
    }
  }

  async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.error("WebSocket error in TambolaRoomDO:", error);
    await this.webSocketClose(ws, 1011, "WebSocket error", false);
  }

  private async updateConnectionStatus(
    state: GameStateSnapshot,
    playerId: string,
    status: "connected" | "disconnected"
  ): Promise<void> {
    const player = state.players.find((p) => p.id === playerId);
    if (!player || player.connectionStatus === status) return;

    player.connectionStatus = status;
    await this.env.DB.prepare(`UPDATE game_players SET connection_status = ? WHERE id = ?`)
      .bind(status, playerId)
      .run();

    if (status === "disconnected") {
      this.broadcast({
        type: "PLAYER_LEFT",
        playerId: player.id,
        displayName: player.displayName,
        connectionStatus: status,
        totalPlayers: state.room.playerCount,
      });
    } else {
      this.broadcast({
        type: "PLAYER_JOINED",
        player,
        totalPlayers: state.room.playerCount,
      });
    }
  }

  private async buildPersonalizedState(
    state: GameStateSnapshot,
    playerId: string,
    role: PlayerRole
  ): Promise<GameStateSnapshot> {
    const tickets = await getPlayerTickets(this.env.DB, state.room.id, playerId);

    return {
      ...state,
      myPlayerId: playerId,
      myRole: role,
      myTickets: tickets,
    };
  }

  private async handleStartGame(
    state: GameStateSnapshot
  ): Promise<{ status: number; body: unknown }> {
    if (state.room.status !== "waiting") {
      return { status: 400, body: { error: `Cannot start game from status '${state.room.status}'` } };
    }
    const now = new Date().toISOString();
    state.room.status = "active";
    state.room.startedAt = now;

    await this.env.DB.prepare(
      `UPDATE game_rooms SET status = 'active', started_at = ? WHERE id = ?`
    )
      .bind(now, state.room.id)
      .run();

    await logGameEvent(this.env.DB, state.room.id, "GAME_STARTED", { startedAt: now });
    await this.scheduleAutoCallIfActive(state);

    this.broadcast({ type: "GAME_STARTED", status: "active", startedAt: now });
    return { status: 200, body: { status: "active", startedAt: now } };
  }

  private async handlePauseGame(
    state: GameStateSnapshot
  ): Promise<{ status: number; body: unknown }> {
    if (state.room.status !== "active") {
      return { status: 400, body: { error: "Game is not currently active" } };
    }
    state.room.status = "paused";
    await this.env.DB.prepare(`UPDATE game_rooms SET status = 'paused' WHERE id = ?`)
      .bind(state.room.id)
      .run();
    await this.ctx.storage.deleteAlarm();
    await logGameEvent(this.env.DB, state.room.id, "GAME_PAUSED", {});

    this.broadcast({ type: "GAME_PAUSED", status: "paused" });
    return { status: 200, body: { status: "paused" } };
  }

  private async handleResumeGame(
    state: GameStateSnapshot
  ): Promise<{ status: number; body: unknown }> {
    if (state.room.status !== "paused") {
      return { status: 400, body: { error: "Game is not currently paused" } };
    }
    state.room.status = "active";
    await this.env.DB.prepare(`UPDATE game_rooms SET status = 'active' WHERE id = ?`)
      .bind(state.room.id)
      .run();
    await logGameEvent(this.env.DB, state.room.id, "GAME_RESUMED", {});
    await this.scheduleAutoCallIfActive(state);

    this.broadcast({ type: "GAME_RESUMED", status: "active" });
    return { status: 200, body: { status: "active" } };
  }

  private async handleEndGame(
    state: GameStateSnapshot,
    reason: string
  ): Promise<{ status: number; body: unknown }> {
    if (state.room.status === "ended") {
      return { status: 400, body: { error: "Game has already ended" } };
    }
    const now = new Date().toISOString();
    state.room.status = "ended";
    state.room.endedAt = now;

    await this.env.DB.prepare(
      `UPDATE game_rooms SET status = 'ended', ended_at = ? WHERE id = ?`
    )
      .bind(now, state.room.id)
      .run();
    await this.ctx.storage.deleteAlarm();
    await logGameEvent(this.env.DB, state.room.id, "GAME_ENDED", { reason, endedAt: now });

    this.broadcast({ type: "GAME_ENDED", status: "ended", endedAt: now, reason });
    return { status: 200, body: { status: "ended", endedAt: now, reason } };
  }

  private async handleNewGame(
    state: GameStateSnapshot
  ): Promise<{ status: number; body: unknown }> {
    if (state.room.status === "ended") {
      return { status: 400, body: { error: "Cannot start a new game in an ended room" } };
    }

    state.room.status = "waiting";
    state.room.startedAt = null;
    state.room.endedAt = null;
    state.calledNumbers = [];
    state.latestNumber = null;
    state.remainingCount = 90;
    state.claims = [];
    state.winners = [];
    state.prizes.forEach((p) => {
      p.winnersCount = 0;
    });

    await this.env.DB.batch([
      this.env.DB.prepare(`DELETE FROM game_numbers WHERE room_id = ?`).bind(state.room.id),
      this.env.DB.prepare(`DELETE FROM prize_claims WHERE room_id = ?`).bind(state.room.id),
      this.env.DB.prepare(`DELETE FROM game_winners WHERE room_id = ?`).bind(state.room.id),
      this.env.DB.prepare(`DELETE FROM tambola_tickets WHERE room_id = ?`).bind(state.room.id),
      this.env.DB.prepare(
        `UPDATE game_rooms SET status = 'waiting', started_at = NULL, ended_at = NULL WHERE id = ?`
      ).bind(state.room.id),
    ]);

    for (const player of state.players) {
      await createTicketsForPlayer(
        this.env.DB,
        state.room.id,
        player.id,
        state.room.ticketsPerPlayer
      );
    }

    await this.ctx.storage.deleteAlarm();
    await logGameEvent(this.env.DB, state.room.id, "GAME_RESET", {});

    for (const ws of this.ctx.getWebSockets()) {
      try {
        const att = ws.deserializeAttachment() as SocketAttachment | null;
        if (!att) continue;
        const snapshot = await this.buildPersonalizedState(state, att.playerId, att.role);
        this.sendToSocket(ws, { type: "GAME_STATE", state: snapshot });
      } catch {
        // Ignore dead sockets
      }
    }

    return { status: 200, body: { status: "waiting" } };
  }

  private async pauseIfFinalFullHouseClaimed(state: GameStateSnapshot): Promise<void> {
    const fullHousePrizes = state.prizes.filter(
      (p) =>
        p.isEnabled &&
        (p.prizeCode === "FULL_HOUSE" ||
          p.prizeCode === "SECOND_FULL_HOUSE" ||
          p.prizeCode === "THIRD_FULL_HOUSE")
    );
    if (
      fullHousePrizes.length > 0 &&
      fullHousePrizes.every((p) => p.winnersCount >= p.maxWinners) &&
      state.room.status === "active"
    ) {
      state.room.status = "paused";
      await this.env.DB.prepare(`UPDATE game_rooms SET status = 'paused' WHERE id = ?`)
        .bind(state.room.id)
        .run();
      await this.ctx.storage.deleteAlarm();
      await logGameEvent(this.env.DB, state.room.id, "GAME_PAUSED", {
        reason: "Final Full House claimed",
      });
      this.broadcast({ type: "GAME_PAUSED", status: "paused" });
    }
  }

  private async handleCallNextNumber(
    state: GameStateSnapshot
  ): Promise<{ status: number; body: unknown }> {
    if (state.room.status !== "active") {
      return {
        status: 400,
        body: { error: `Cannot call number when game status is '${state.room.status}'` },
      };
    }

    const calledSet = new Set(state.calledNumbers.map((c) => c.number));
    const remaining: number[] = [];
    for (let n = 1; n <= 90; n++) {
      if (!calledSet.has(n)) remaining.push(n);
    }

    if (remaining.length === 0) {
      await this.handleEndGame(state, "All 90 numbers have been called");
      return { status: 400, body: { error: "All 90 numbers have already been called" } };
    }

    const chosenNumber = remaining[secureRandomInt(remaining.length)];
    const sequenceNumber = state.calledNumbers.length + 1;
    const now = new Date().toISOString();

    await this.env.DB.prepare(
      `INSERT INTO game_numbers (id, room_id, number, sequence_number, called_at)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(generateId("num"), state.room.id, chosenNumber, sequenceNumber, now)
      .run();

    const calledNumber: CalledNumberDTO = {
      number: chosenNumber,
      sequenceNumber,
      calledAt: now,
    };

    state.calledNumbers.push(calledNumber);
    state.latestNumber = calledNumber;
    state.remainingCount = 90 - state.calledNumbers.length;

    await logGameEvent(this.env.DB, state.room.id, "NUMBER_CALLED", calledNumber);

    this.broadcast({
      type: "NUMBER_CALLED",
      calledNumber,
      remainingCount: state.remainingCount,
    });

    if (state.remainingCount === 0) {
      await this.handleEndGame(state, "All 90 numbers have been called");
    }

    return {
      status: 200,
      body: { calledNumber, remainingCount: state.remainingCount },
    };
  }

  private async handleMarkTicketNumber(
    state: GameStateSnapshot,
    playerId: string,
    ticketId: string,
    num: number,
    marked: boolean
  ): Promise<{ status: number; body: unknown }> {
    if (!Number.isInteger(num) || num < 1 || num > 90) {
      return { status: 400, body: { error: "Invalid number" } };
    }
    const ticket = await getTicketById(this.env.DB, ticketId);
    if (!ticket || ticket.roomId !== state.room.id || ticket.playerId !== playerId) {
      return { status: 403, body: { error: "Ticket not found or does not belong to player" } };
    }

    const ticketHasNum = ticket.grid.some((row) => row.includes(num));
    if (!ticketHasNum) {
      return { status: 400, body: { error: "Number is not on this ticket" } };
    }

    if (!marked) {
      return { status: 400, body: { error: "Marked numbers cannot be unmarked" } };
    }

    const calledSet = new Set(state.calledNumbers.map((c) => c.number));
    if (!calledSet.has(num)) {
      return { status: 400, body: { error: "Cannot mark a number that has not been called yet" } };
    }

    const markedSet = new Set(ticket.markedNumbers);
    markedSet.add(num);
    const updated = Array.from(markedSet).sort((a, b) => a - b);

    await this.env.DB.prepare(
      `UPDATE tambola_tickets SET marked_numbers_json = ? WHERE id = ?`
    )
      .bind(JSON.stringify(updated), ticketId)
      .run();

    return { status: 200, body: { ticketId, markedNumbers: updated } };
  }

  private async handleClaimPrize(
    state: GameStateSnapshot,
    playerId: string,
    ticketId: string,
    prizeCode: PrizeCode
  ): Promise<{ status: number; body: unknown }> {
    if (state.room.status !== "active" && state.room.status !== "paused") {
      return { status: 400, body: { error: "Claims are only allowed during an active or paused game" } };
    }

    const player = state.players.find((p) => p.id === playerId);
    if (!player) {
      return { status: 403, body: { error: "Player is not a member of this room" } };
    }

    const prize = state.prizes.find((p) => p.prizeCode === prizeCode);
    if (!prize || !prize.isEnabled) {
      return { status: 400, body: { error: "This prize category is not enabled in this room" } };
    }

    if (prize.winnersCount >= prize.maxWinners) {
      return { status: 409, body: { error: `${prize.name} has already been claimed` } };
    }

    // Sequential Full House guard
    if (prizeCode === "SECOND_FULL_HOUSE") {
      const fh = state.prizes.find((p) => p.prizeCode === "FULL_HOUSE");
      if (fh && fh.isEnabled && fh.winnersCount === 0) {
        return { status: 400, body: { error: "First Full House must be won before Second Full House" } };
      }
    }
    if (prizeCode === "THIRD_FULL_HOUSE") {
      const sfh = state.prizes.find((p) => p.prizeCode === "SECOND_FULL_HOUSE");
      if (sfh && sfh.isEnabled && sfh.winnersCount === 0) {
        return { status: 400, body: { error: "Second Full House must be won before Third Full House" } };
      }
    }

    const ticket = await getTicketById(this.env.DB, ticketId);
    if (!ticket || ticket.roomId !== state.room.id || ticket.playerId !== playerId) {
      return { status: 403, body: { error: "Ticket does not belong to you" } };
    }

    // Prevent duplicate pending/approved claim on same ticket + prize
    const duplicate = state.claims.find(
      (c) =>
        c.ticketId === ticketId &&
        c.prizeCode === prizeCode &&
        (c.status === "pending" || c.status === "approved")
    );
    if (duplicate) {
      return { status: 409, body: { error: "You have already claimed this prize on this ticket" } };
    }

    // Server-side mathematical verification against called numbers
    const calledSet = new Set(state.calledNumbers.map((c) => c.number));
    const validation = validatePrizeClaim(prizeCode, ticket.grid, calledSet);

    const now = new Date().toISOString();
    const claimId = generateId("clm");

    if (!validation.valid) {
      const rejectedClaim: PrizeClaimDTO = {
        id: claimId,
        roomId: state.room.id,
        playerId,
        playerName: player.displayName,
        ticketId,
        ticketNumber: ticket.ticketNumber,
        prizeCategoryId: prize.prizeCategoryId,
        prizeCode,
        prizeName: prize.name,
        status: "rejected",
        rejectionReason: validation.reason ?? "Bogie claim",
        claimedAt: now,
        validatedAt: now,
      };

      await this.env.DB.prepare(
        `INSERT INTO prize_claims (id, room_id, player_id, ticket_id, prize_category_id, status, rejection_reason, claimed_at, validated_at)
         VALUES (?, ?, ?, ?, ?, 'rejected', ?, ?, ?)`
      )
        .bind(
          claimId,
          state.room.id,
          playerId,
          ticketId,
          prize.prizeCategoryId,
          rejectedClaim.rejectionReason,
          now,
          now
        )
        .run();

      state.claims.unshift(rejectedClaim);
      this.broadcast({ type: "CLAIM_REJECTED", claim: rejectedClaim });
      return { status: 400, body: { error: rejectedClaim.rejectionReason, claim: rejectedClaim } };
    }

    if (state.room.settings.claimValidationMode === "manual") {
      const pendingClaim: PrizeClaimDTO = {
        id: claimId,
        roomId: state.room.id,
        playerId,
        playerName: player.displayName,
        ticketId,
        ticketNumber: ticket.ticketNumber,
        prizeCategoryId: prize.prizeCategoryId,
        prizeCode,
        prizeName: prize.name,
        status: "pending",
        rejectionReason: null,
        claimedAt: now,
        validatedAt: null,
      };

      await this.env.DB.prepare(
        `INSERT INTO prize_claims (id, room_id, player_id, ticket_id, prize_category_id, status, claimed_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`
      )
        .bind(claimId, state.room.id, playerId, ticketId, prize.prizeCategoryId, now)
        .run();

      state.claims.unshift(pendingClaim);
      this.broadcast({ type: "PRIZE_CLAIMED", claim: pendingClaim });
      return { status: 201, body: { claim: pendingClaim } };
    }

    // Automatic approval mode
    const approvedClaim: PrizeClaimDTO = {
      id: claimId,
      roomId: state.room.id,
      playerId,
      playerName: player.displayName,
      ticketId,
      ticketNumber: ticket.ticketNumber,
      prizeCategoryId: prize.prizeCategoryId,
      prizeCode,
      prizeName: prize.name,
      status: "approved",
      rejectionReason: null,
      claimedAt: now,
      validatedAt: now,
    };

    const winnerId = generateId("win");
    const winningSequence = state.calledNumbers.length;
    const winner: WinnerDTO = {
      id: winnerId,
      roomId: state.room.id,
      playerId,
      playerName: player.displayName,
      ticketId,
      ticketNumber: ticket.ticketNumber,
      prizeCategoryId: prize.prizeCategoryId,
      prizeCode,
      prizeName: prize.name,
      winningSequence,
      declaredAt: now,
    };

    await this.env.DB.batch([
      this.env.DB.prepare(
        `INSERT INTO prize_claims (id, room_id, player_id, ticket_id, prize_category_id, status, claimed_at, validated_at)
         VALUES (?, ?, ?, ?, ?, 'approved', ?, ?)`
      ).bind(claimId, state.room.id, playerId, ticketId, prize.prizeCategoryId, now, now),
      this.env.DB.prepare(
        `INSERT INTO game_winners (id, room_id, player_id, ticket_id, prize_category_id, winning_sequence, declared_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        winnerId,
        state.room.id,
        playerId,
        ticketId,
        prize.prizeCategoryId,
        winningSequence,
        now
      ),
    ]);

    state.claims.unshift(approvedClaim);
    state.winners.push(winner);
    prize.winnersCount++;

    await logGameEvent(this.env.DB, state.room.id, "WINNER_DECLARED", winner);

    this.broadcast({ type: "CLAIM_APPROVED", claim: approvedClaim });
    this.broadcast({ type: "WINNER_DECLARED", winner });
    await this.pauseIfFinalFullHouseClaimed(state);

    return { status: 201, body: { claim: approvedClaim, winner } };
  }

  private async handleApproveClaim(
    state: GameStateSnapshot,
    claimId: string
  ): Promise<{ status: number; body: unknown }> {
    const claim = state.claims.find((c) => c.id === claimId);
    if (!claim) {
      return { status: 404, body: { error: "Claim not found" } };
    }
    if (claim.status !== "pending") {
      return { status: 400, body: { error: `Claim is already '${claim.status}'` } };
    }

    const prize = state.prizes.find((p) => p.prizeCategoryId === claim.prizeCategoryId);
    if (!prize || prize.winnersCount >= prize.maxWinners) {
      return { status: 409, body: { error: "Prize winner limit already reached" } };
    }

    const now = new Date().toISOString();
    claim.status = "approved";
    claim.validatedAt = now;

    const winnerId = generateId("win");
    const winningSequence = state.calledNumbers.length;
    const winner: WinnerDTO = {
      id: winnerId,
      roomId: state.room.id,
      playerId: claim.playerId,
      playerName: claim.playerName,
      ticketId: claim.ticketId,
      ticketNumber: claim.ticketNumber,
      prizeCategoryId: claim.prizeCategoryId,
      prizeCode: claim.prizeCode,
      prizeName: claim.prizeName,
      winningSequence,
      declaredAt: now,
    };

    await this.env.DB.batch([
      this.env.DB.prepare(
        `UPDATE prize_claims SET status = 'approved', validated_at = ? WHERE id = ?`
      ).bind(now, claimId),
      this.env.DB.prepare(
        `INSERT INTO game_winners (id, room_id, player_id, ticket_id, prize_category_id, winning_sequence, declared_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        winnerId,
        state.room.id,
        claim.playerId,
        claim.ticketId,
        claim.prizeCategoryId,
        winningSequence,
        now
      ),
    ]);

    state.winners.push(winner);
    prize.winnersCount++;

    await logGameEvent(this.env.DB, state.room.id, "WINNER_DECLARED", winner);
    this.broadcast({ type: "CLAIM_APPROVED", claim });
    this.broadcast({ type: "WINNER_DECLARED", winner });
    await this.pauseIfFinalFullHouseClaimed(state);

    return { status: 200, body: { claim, winner } };
  }

  private async handleRejectClaim(
    state: GameStateSnapshot,
    claimId: string,
    reason?: string
  ): Promise<{ status: number; body: unknown }> {
    const claim = state.claims.find((c) => c.id === claimId);
    if (!claim) {
      return { status: 404, body: { error: "Claim not found" } };
    }
    if (claim.status !== "pending") {
      return { status: 400, body: { error: `Claim is already '${claim.status}'` } };
    }

    const now = new Date().toISOString();
    claim.status = "rejected";
    claim.rejectionReason = reason?.trim() || "Rejected by host";
    claim.validatedAt = now;

    await this.env.DB.prepare(
      `UPDATE prize_claims SET status = 'rejected', rejection_reason = ?, validated_at = ? WHERE id = ?`
    )
      .bind(claim.rejectionReason, now, claimId)
      .run();

    this.broadcast({ type: "CLAIM_REJECTED", claim });
    return { status: 200, body: { claim } };
  }
}
