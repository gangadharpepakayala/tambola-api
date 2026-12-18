-- Migration 0001: Initial Tambola D1 Schema
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS game_rooms (
  id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL UNIQUE,
  host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  room_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting', 'active', 'paused', 'ended')) DEFAULT 'waiting',
  max_players INTEGER NOT NULL DEFAULT 50 CHECK (max_players BETWEEN 2 AND 500),
  tickets_per_player INTEGER NOT NULL DEFAULT 1 CHECK (tickets_per_player BETWEEN 1 AND 6),
  settings_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  started_at TEXT,
  ended_at TEXT
);

CREATE TABLE IF NOT EXISTS game_players (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES game_rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'player')),
  connection_status TEXT NOT NULL CHECK (connection_status IN ('connected', 'disconnected')) DEFAULT 'connected',
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(room_id, user_id)
);

CREATE TABLE IF NOT EXISTS tambola_tickets (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES game_rooms(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  ticket_number INTEGER NOT NULL CHECK (ticket_number >= 1),
  marked_numbers_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(room_id, player_id, ticket_number)
);

CREATE TABLE IF NOT EXISTS ticket_numbers (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tambola_tickets(id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL CHECK (row_number BETWEEN 0 AND 2),
  column_number INTEGER NOT NULL CHECK (column_number BETWEEN 0 AND 8),
  number INTEGER NOT NULL CHECK (number BETWEEN 1 AND 90),
  UNIQUE(ticket_id, row_number, column_number),
  UNIQUE(ticket_id, number)
);

CREATE TABLE IF NOT EXISTS game_numbers (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES game_rooms(id) ON DELETE CASCADE,
  number INTEGER NOT NULL CHECK (number BETWEEN 1 AND 90),
  sequence_number INTEGER NOT NULL CHECK (sequence_number BETWEEN 1 AND 90),
  called_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(room_id, number),
  UNIQUE(room_id, sequence_number)
);

CREATE TABLE IF NOT EXISTS prize_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prize_code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  max_winners INTEGER NOT NULL DEFAULT 1 CHECK (max_winners >= 1),
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS room_prizes (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES game_rooms(id) ON DELETE CASCADE,
  prize_category_id TEXT NOT NULL REFERENCES prize_categories(id) ON DELETE CASCADE,
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  max_winners INTEGER NOT NULL DEFAULT 1 CHECK (max_winners >= 1),
  UNIQUE(room_id, prize_category_id)
);

CREATE TABLE IF NOT EXISTS prize_claims (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES game_rooms(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  ticket_id TEXT NOT NULL REFERENCES tambola_tickets(id) ON DELETE CASCADE,
  prize_category_id TEXT NOT NULL REFERENCES prize_categories(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
  rejection_reason TEXT,
  claimed_at TEXT NOT NULL DEFAULT (datetime('now')),
  validated_at TEXT
);

CREATE TABLE IF NOT EXISTS game_winners (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES game_rooms(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  ticket_id TEXT NOT NULL REFERENCES tambola_tickets(id) ON DELETE CASCADE,
  prize_category_id TEXT NOT NULL REFERENCES prize_categories(id) ON DELETE RESTRICT,
  winning_sequence INTEGER NOT NULL,
  declared_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(room_id, ticket_id, prize_category_id)
);

CREATE TABLE IF NOT EXISTS game_events (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES game_rooms(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  event_data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Indexes for fast lookups
CREATE INDEX IF NOT EXISTS idx_game_rooms_room_code ON game_rooms(room_code);
CREATE INDEX IF NOT EXISTS idx_game_rooms_status ON game_rooms(status);
CREATE INDEX IF NOT EXISTS idx_game_players_room_id ON game_players(room_id);
CREATE INDEX IF NOT EXISTS idx_game_players_user_id ON game_players(user_id);
CREATE INDEX IF NOT EXISTS idx_tambola_tickets_room_id ON tambola_tickets(room_id);
CREATE INDEX IF NOT EXISTS idx_tambola_tickets_player_id ON tambola_tickets(player_id);
CREATE INDEX IF NOT EXISTS idx_ticket_numbers_ticket_id ON ticket_numbers(ticket_id);
CREATE INDEX IF NOT EXISTS idx_game_numbers_room_id ON game_numbers(room_id);
CREATE INDEX IF NOT EXISTS idx_game_numbers_room_number ON game_numbers(room_id, number);
CREATE INDEX IF NOT EXISTS idx_room_prizes_room_id ON room_prizes(room_id);
CREATE INDEX IF NOT EXISTS idx_prize_claims_room_id ON prize_claims(room_id);
CREATE INDEX IF NOT EXISTS idx_prize_claims_room_status ON prize_claims(room_id, status);
CREATE INDEX IF NOT EXISTS idx_prize_claims_player_id ON prize_claims(player_id);
CREATE INDEX IF NOT EXISTS idx_prize_claims_ticket_id ON prize_claims(ticket_id);
CREATE INDEX IF NOT EXISTS idx_game_winners_room_id ON game_winners(room_id);
CREATE INDEX IF NOT EXISTS idx_game_events_room_id ON game_events(room_id);
