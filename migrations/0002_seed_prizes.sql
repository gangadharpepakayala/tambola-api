-- Migration 0002: Seed standard Tambola prize categories
INSERT OR IGNORE INTO prize_categories (id, name, prize_code, description, is_enabled, max_winners, sort_order) VALUES
  ('prize_early_five', 'Early Five', 'EARLY_FIVE', 'First ticket to have any 5 called numbers marked', 1, 1, 1),
  ('prize_top_line', 'Top Line', 'TOP_LINE', 'All 5 numbers in the top row of the ticket', 1, 1, 2),
  ('prize_middle_line', 'Middle Line', 'MIDDLE_LINE', 'All 5 numbers in the middle row of the ticket', 1, 1, 3),
  ('prize_bottom_line', 'Bottom Line', 'BOTTOM_LINE', 'All 5 numbers in the bottom row of the ticket', 1, 1, 4),
  ('prize_four_corners', 'Four Corners', 'FOUR_CORNERS', 'First and last numbers of both the top and bottom rows', 1, 1, 5),
  ('prize_full_house', 'Full House', 'FULL_HOUSE', 'All 15 numbers on the ticket', 1, 1, 6),
  ('prize_second_full_house', 'Second Full House', 'SECOND_FULL_HOUSE', 'Second eligible ticket to complete all 15 numbers', 1, 1, 7),
  ('prize_third_full_house', 'Third Full House', 'THIRD_FULL_HOUSE', 'Third eligible ticket to complete all 15 numbers', 0, 1, 8);
