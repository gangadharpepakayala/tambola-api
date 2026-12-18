import type {
  CalledNumberDTO,
  ClaimStatus,
  ConnectionStatus,
  GameStateSnapshot,
  PlayerDTO,
  PlayerRole,
  PrizeClaimDTO,
  PrizeCode,
  RoomPrizeConfig,
  RoomSettings,
  RoomStatus,
  RoomSummaryDTO,
  TambolaTicketDTO,
  TicketGrid,
  WinnerDTO,
} from "../types";
import { generateId } from "./auth";
import { generateTambolaTicket } from "./ticketGenerator";

export async function getRoomSummaryByCode(
  db: D1Database,
  roomCode: string
): Promise<RoomSummaryDTO | null> {
  const row = await db
    .prepare(
      `SELECT r.id, r.room_code, r.room_name, r.status, r.max_players, r.tickets_per_player,
              r.settings_json, r.created_at, r.started_at, r.ended_at,
              u.display_name AS host_name,
              (SELECT COUNT(*) FROM game_players gp WHERE gp.room_id = r.id AND gp.role = 'player') AS player_count
       FROM game_rooms r
       JOIN users u ON u.id = r.host_user_id
       WHERE r.room_code = ?`
    )
    .bind(roomCode.toUpperCase())
    .first<{
      id: string;
      room_code: string;
      room_name: string;
      status: RoomStatus;
      max_players: number;
      tickets_per_player: number;
      settings_json: string;
      created_at: string;
      started_at: string | null;
      ended_at: string | null;
      host_name: string;
      player_count: number;
    }>();

  if (!row) return null;

  return {
    id: row.id,
    roomCode: row.room_code,
    roomName: row.room_name,
    hostName: row.host_name,
    status: row.status,
    maxPlayers: row.max_players,
    ticketsPerPlayer: row.tickets_per_player,
    settings: JSON.parse(row.settings_json) as RoomSettings,
    playerCount: row.player_count,
    createdAt: row.created_at,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  };
}

export async function getRoomPlayers(db: D1Database, roomId: string): Promise<PlayerDTO[]> {
  const { results } = await db
    .prepare(
      `SELECT gp.id, gp.room_id, gp.user_id, gp.display_name, gp.role, gp.connection_status, gp.joined_at,
              (SELECT COUNT(*) FROM tambola_tickets t WHERE t.player_id = gp.id) AS ticket_count
       FROM game_players gp
       WHERE gp.room_id = ?
       ORDER BY gp.joined_at ASC`
    )
    .bind(roomId)
    .all<{
      id: string;
      room_id: string;
      user_id: string;
      display_name: string;
      role: PlayerRole;
      connection_status: ConnectionStatus;
      joined_at: string;
      ticket_count: number;
    }>();

  return (results ?? []).map((r) => ({
    id: r.id,
    roomId: r.room_id,
    userId: r.user_id,
    displayName: r.display_name,
    role: r.role,
    connectionStatus: r.connection_status,
    joinedAt: r.joined_at,
    ticketCount: r.ticket_count,
  }));
}

export async function getPlayerTickets(
  db: D1Database,
  roomId: string,
  playerId?: string
): Promise<TambolaTicketDTO[]> {
  const query = playerId
    ? `SELECT id, room_id, player_id, ticket_number, marked_numbers_json, created_at
       FROM tambola_tickets
       WHERE room_id = ? AND player_id = ?
       ORDER BY ticket_number ASC`
    : `SELECT id, room_id, player_id, ticket_number, marked_numbers_json, created_at
       FROM tambola_tickets
       WHERE room_id = ?
       ORDER BY player_id, ticket_number ASC`;

  const stmt = playerId
    ? db.prepare(query).bind(roomId, playerId)
    : db.prepare(query).bind(roomId);

  const { results: ticketRows } = await stmt.all<{
    id: string;
    room_id: string;
    player_id: string;
    ticket_number: number;
    marked_numbers_json: string;
    created_at: string;
  }>();

  if (!ticketRows || ticketRows.length === 0) return [];

  const tickets: TambolaTicketDTO[] = [];
  for (const t of ticketRows) {
    const { results: cellRows } = await db
      .prepare(
        `SELECT row_number, column_number, number
         FROM ticket_numbers
         WHERE ticket_id = ?`
      )
      .bind(t.id)
      .all<{ row_number: number; column_number: number; number: number }>();

    const grid: TicketGrid = [
      new Array<number | null>(9).fill(null),
      new Array<number | null>(9).fill(null),
      new Array<number | null>(9).fill(null),
    ];

    for (const cell of cellRows ?? []) {
      grid[cell.row_number][cell.column_number] = cell.number;
    }

    tickets.push({
      id: t.id,
      roomId: t.room_id,
      playerId: t.player_id,
      ticketNumber: t.ticket_number,
      grid,
      markedNumbers: JSON.parse(t.marked_numbers_json || "[]") as number[],
      createdAt: t.created_at,
    });
  }

  return tickets;
}

export async function getTicketById(
  db: D1Database,
  ticketId: string
): Promise<TambolaTicketDTO | null> {
  const t = await db
    .prepare(
      `SELECT id, room_id, player_id, ticket_number, marked_numbers_json, created_at
       FROM tambola_tickets
       WHERE id = ?`
    )
    .bind(ticketId)
    .first<{
      id: string;
      room_id: string;
      player_id: string;
      ticket_number: number;
      marked_numbers_json: string;
      created_at: string;
    }>();

  if (!t) return null;

  const { results: cellRows } = await db
    .prepare(
      `SELECT row_number, column_number, number
       FROM ticket_numbers
       WHERE ticket_id = ?`
    )
    .bind(t.id)
    .all<{ row_number: number; column_number: number; number: number }>();

  const grid: TicketGrid = [
    new Array<number | null>(9).fill(null),
    new Array<number | null>(9).fill(null),
    new Array<number | null>(9).fill(null),
  ];

  for (const cell of cellRows ?? []) {
    grid[cell.row_number][cell.column_number] = cell.number;
  }

  return {
    id: t.id,
    roomId: t.room_id,
    playerId: t.player_id,
    ticketNumber: t.ticket_number,
    grid,
    markedNumbers: JSON.parse(t.marked_numbers_json || "[]") as number[],
    createdAt: t.created_at,
  };
}

export async function createTicketsForPlayer(
  db: D1Database,
  roomId: string,
  playerId: string,
  count: number
): Promise<TambolaTicketDTO[]> {
  const statements: D1PreparedStatement[] = [];
  const createdTickets: TambolaTicketDTO[] = [];
  const now = new Date().toISOString();

  for (let i = 1; i <= count; i++) {
    const ticketId = generateId("tkt");
    const grid = generateTambolaTicket();

    statements.push(
      db
        .prepare(
          `INSERT INTO tambola_tickets (id, room_id, player_id, ticket_number, marked_numbers_json, created_at)
           VALUES (?, ?, ?, ?, '[]', ?)`
        )
        .bind(ticketId, roomId, playerId, i, now)
    );

    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 9; c++) {
        const val = grid[r][c];
        if (val !== null) {
          statements.push(
            db
              .prepare(
                `INSERT INTO ticket_numbers (id, ticket_id, row_number, column_number, number)
                 VALUES (?, ?, ?, ?, ?)`
              )
              .bind(generateId("cell"), ticketId, r, c, val)
          );
        }
      }
    }

    createdTickets.push({
      id: ticketId,
      roomId,
      playerId,
      ticketNumber: i,
      grid,
      markedNumbers: [],
      createdAt: now,
    });
  }

  await db.batch(statements);
  return createdTickets;
}

export async function getRoomPrizes(db: D1Database, roomId: string): Promise<RoomPrizeConfig[]> {
  const { results } = await db
    .prepare(
      `SELECT pc.id AS prize_category_id, pc.prize_code, pc.name, pc.description, pc.sort_order,
              rp.is_enabled, rp.max_winners,
              (SELECT COUNT(*) FROM game_winners gw WHERE gw.room_id = rp.room_id AND gw.prize_category_id = pc.id) AS winners_count
       FROM room_prizes rp
       JOIN prize_categories pc ON pc.id = rp.prize_category_id
       WHERE rp.room_id = ?
       ORDER BY pc.sort_order ASC`
    )
    .bind(roomId)
    .all<{
      prize_category_id: string;
      prize_code: PrizeCode;
      name: string;
      description: string;
      sort_order: number;
      is_enabled: number;
      max_winners: number;
      winners_count: number;
    }>();

  return (results ?? []).map((r) => ({
    prizeCategoryId: r.prize_category_id,
    prizeCode: r.prize_code,
    name: r.name,
    description: r.description,
    isEnabled: r.is_enabled === 1,
    maxWinners: r.max_winners,
    sortOrder: r.sort_order,
    winnersCount: r.winners_count,
  }));
}

export async function getCalledNumbers(db: D1Database, roomId: string): Promise<CalledNumberDTO[]> {
  const { results } = await db
    .prepare(
      `SELECT number, sequence_number, called_at
       FROM game_numbers
       WHERE room_id = ?
       ORDER BY sequence_number ASC`
    )
    .bind(roomId)
    .all<{ number: number; sequence_number: number; called_at: string }>();

  return (results ?? []).map((r) => ({
    number: r.number,
    sequenceNumber: r.sequence_number,
    calledAt: r.called_at,
  }));
}

export async function getRoomClaims(db: D1Database, roomId: string): Promise<PrizeClaimDTO[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.room_id, c.player_id, gp.display_name AS player_name,
              c.ticket_id, t.ticket_number, c.prize_category_id,
              pc.prize_code, pc.name AS prize_name,
              c.status, c.rejection_reason, c.claimed_at, c.validated_at
       FROM prize_claims c
       JOIN game_players gp ON gp.id = c.player_id
       JOIN tambola_tickets t ON t.id = c.ticket_id
       JOIN prize_categories pc ON pc.id = c.prize_category_id
       WHERE c.room_id = ?
       ORDER BY c.claimed_at DESC`
    )
    .bind(roomId)
    .all<{
      id: string;
      room_id: string;
      player_id: string;
      player_name: string;
      ticket_id: string;
      ticket_number: number;
      prize_category_id: string;
      prize_code: PrizeCode;
      prize_name: string;
      status: ClaimStatus;
      rejection_reason: string | null;
      claimed_at: string;
      validated_at: string | null;
    }>();

  return (results ?? []).map((r) => ({
    id: r.id,
    roomId: r.room_id,
    playerId: r.player_id,
    playerName: r.player_name,
    ticketId: r.ticket_id,
    ticketNumber: r.ticket_number,
    prizeCategoryId: r.prize_category_id,
    prizeCode: r.prize_code,
    prizeName: r.prize_name,
    status: r.status,
    rejectionReason: r.rejection_reason,
    claimedAt: r.claimed_at,
    validatedAt: r.validated_at,
  }));
}

export async function getRoomWinners(db: D1Database, roomId: string): Promise<WinnerDTO[]> {
  const { results } = await db
    .prepare(
      `SELECT w.id, w.room_id, w.player_id, gp.display_name AS player_name,
              w.ticket_id, t.ticket_number, w.prize_category_id,
              pc.prize_code, pc.name AS prize_name,
              w.winning_sequence, w.declared_at
       FROM game_winners w
       JOIN game_players gp ON gp.id = w.player_id
       JOIN tambola_tickets t ON t.id = w.ticket_id
       JOIN prize_categories pc ON pc.id = w.prize_category_id
       WHERE w.room_id = ?
       ORDER BY w.declared_at ASC`
    )
    .bind(roomId)
    .all<{
      id: string;
      room_id: string;
      player_id: string;
      player_name: string;
      ticket_id: string;
      ticket_number: number;
      prize_category_id: string;
      prize_code: PrizeCode;
      prize_name: string;
      winning_sequence: number;
      declared_at: string;
    }>();

  return (results ?? []).map((r) => ({
    id: r.id,
    roomId: r.room_id,
    playerId: r.player_id,
    playerName: r.player_name,
    ticketId: r.ticket_id,
    ticketNumber: r.ticket_number,
    prizeCategoryId: r.prize_category_id,
    prizeCode: r.prize_code,
    prizeName: r.prize_name,
    winningSequence: r.winning_sequence,
    declaredAt: r.declared_at,
  }));
}

export async function getFullGameState(
  db: D1Database,
  roomCode: string,
  requesterPlayerId?: string,
  requesterRole?: PlayerRole
): Promise<GameStateSnapshot | null> {
  const room = await getRoomSummaryByCode(db, roomCode);
  if (!room) return null;

  const [players, calledNumbers, prizes, claims, winners] = await Promise.all([
    getRoomPlayers(db, room.id),
    getCalledNumbers(db, room.id),
    getRoomPrizes(db, room.id),
    getRoomClaims(db, room.id),
    getRoomWinners(db, room.id),
  ]);

  let myTickets: TambolaTicketDTO[] | undefined;
  if (requesterPlayerId && requesterRole === "player") {
    myTickets = await getPlayerTickets(db, room.id, requesterPlayerId);
  } else if (requesterRole === "admin") {
    myTickets = await getPlayerTickets(db, room.id);
  }

  return {
    room,
    players,
    calledNumbers,
    latestNumber: calledNumbers.length > 0 ? calledNumbers[calledNumbers.length - 1] : null,
    remainingCount: 90 - calledNumbers.length,
    prizes,
    claims,
    winners,
    myPlayerId: requesterPlayerId,
    myRole: requesterRole,
    myTickets,
  };
}

export async function logGameEvent(
  db: D1Database,
  roomId: string,
  eventType: string,
  eventData: unknown
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO game_events (id, room_id, event_type, event_data)
       VALUES (?, ?, ?, ?)`
    )
    .bind(generateId("evt"), roomId, eventType, JSON.stringify(eventData))
    .run();
}
