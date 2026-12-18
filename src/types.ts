export type RoomStatus = "waiting" | "active" | "paused" | "ended";
export type PlayerRole = "admin" | "player";
export type ConnectionStatus = "connected" | "disconnected";
export type ClaimStatus = "pending" | "approved" | "rejected";

export type PrizeCode =
  | "EARLY_FIVE"
  | "TOP_LINE"
  | "MIDDLE_LINE"
  | "BOTTOM_LINE"
  | "FOUR_CORNERS"
  | "FULL_HOUSE"
  | "SECOND_FULL_HOUSE"
  | "THIRD_FULL_HOUSE";

export interface RoomSettings {
  autoCallEnabled: boolean;
  callIntervalSeconds: number;
  claimValidationMode: "auto" | "manual";
  autoMarkAllowed: boolean;
  tieBreakerRule: "first_claim" | "earliest_sequence";
}

export interface RoomPrizeConfig {
  prizeCategoryId: string;
  prizeCode: PrizeCode;
  name: string;
  description: string;
  isEnabled: boolean;
  maxWinners: number;
  sortOrder: number;
  winnersCount: number;
}

export interface TicketCell {
  row: number;
  col: number;
  number: number | null;
}

export type TicketGrid = (number | null)[][];

export interface TambolaTicketDTO {
  id: string;
  roomId: string;
  playerId: string;
  ticketNumber: number;
  grid: TicketGrid;
  markedNumbers: number[];
  createdAt: string;
}

export interface PlayerDTO {
  id: string;
  roomId: string;
  userId: string;
  displayName: string;
  role: PlayerRole;
  connectionStatus: ConnectionStatus;
  joinedAt: string;
  ticketCount: number;
}

export interface CalledNumberDTO {
  number: number;
  sequenceNumber: number;
  calledAt: string;
}

export interface PrizeClaimDTO {
  id: string;
  roomId: string;
  playerId: string;
  playerName: string;
  ticketId: string;
  ticketNumber: number;
  prizeCategoryId: string;
  prizeCode: PrizeCode;
  prizeName: string;
  status: ClaimStatus;
  rejectionReason: string | null;
  claimedAt: string;
  validatedAt: string | null;
}

export interface WinnerDTO {
  id: string;
  roomId: string;
  playerId: string;
  playerName: string;
  ticketId: string;
  ticketNumber: number;
  prizeCategoryId: string;
  prizeCode: PrizeCode;
  prizeName: string;
  winningSequence: number;
  declaredAt: string;
}

export interface RoomSummaryDTO {
  id: string;
  roomCode: string;
  roomName: string;
  hostName: string;
  status: RoomStatus;
  maxPlayers: number;
  ticketsPerPlayer: number;
  settings: RoomSettings;
  playerCount: number;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export interface GameStateSnapshot {
  room: RoomSummaryDTO;
  players: PlayerDTO[];
  calledNumbers: CalledNumberDTO[];
  latestNumber: CalledNumberDTO | null;
  remainingCount: number;
  prizes: RoomPrizeConfig[];
  claims: PrizeClaimDTO[];
  winners: WinnerDTO[];
  myPlayerId?: string;
  myRole?: PlayerRole;
  myTickets?: TambolaTicketDTO[];
}

export interface SessionPayload {
  userId: string;
  playerId: string;
  roomId: string;
  roomCode: string;
  role: PlayerRole;
  displayName: string;
  exp: number;
}

export interface Env {
  DB: D1Database;
  TAMBOLA_ROOM: DurableObjectNamespace;
  ASSETS: Fetcher;
  ENVIRONMENT?: string;
  SESSION_SECRET?: string;
}

// WebSocket Message Contracts
export type ClientWSMessage =
  | { type: "PLAYER_JOIN" }
  | { type: "PLAYER_RECONNECT" }
  | { type: "CALL_NEXT_NUMBER" }
  | { type: "PAUSE_GAME" }
  | { type: "RESUME_GAME" }
  | { type: "CLAIM_PRIZE"; ticketId: string; prizeCode: PrizeCode }
  | { type: "MARK_TICKET_NUMBER"; ticketId: string; number: number; marked: boolean }
  | { type: "GET_GAME_STATE" }
  | { type: "PING" };

export type ServerWSMessage =
  | { type: "ROOM_UPDATED"; room: RoomSummaryDTO; prizes?: RoomPrizeConfig[] }
  | { type: "PLAYER_JOINED"; player: PlayerDTO; totalPlayers: number }
  | { type: "PLAYER_LEFT"; playerId: string; displayName: string; connectionStatus: ConnectionStatus; totalPlayers: number }
  | { type: "GAME_STARTED"; status: RoomStatus; startedAt: string }
  | { type: "NUMBER_CALLED"; calledNumber: CalledNumberDTO; remainingCount: number }
  | { type: "GAME_PAUSED"; status: RoomStatus }
  | { type: "GAME_RESUMED"; status: RoomStatus }
  | { type: "TICKET_UPDATED"; ticketId: string; markedNumbers: number[] }
  | { type: "PRIZE_CLAIMED"; claim: PrizeClaimDTO }
  | { type: "CLAIM_APPROVED"; claim: PrizeClaimDTO }
  | { type: "CLAIM_REJECTED"; claim: PrizeClaimDTO }
  | { type: "WINNER_DECLARED"; winner: WinnerDTO }
  | { type: "GAME_ENDED"; status: RoomStatus; endedAt: string; reason: string }
  | { type: "GAME_STATE"; state: GameStateSnapshot }
  | { type: "PONG"; ts: number }
  | { type: "ERROR"; code: string; message: string };
