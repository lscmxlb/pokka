CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('guest', 'registered')),
  identifier TEXT UNIQUE,
  display_name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT 'spade',
  role TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'admin')),
  banned BOOLEAN NOT NULL DEFAULT FALSE,
  balance BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS otp_codes (
  identifier TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallet_ledger (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta BIGINT NOT NULL,
  balance_after BIGINT NOT NULL,
  reason TEXT NOT NULL,
  ref_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wallet_ledger_user ON wallet_ledger (user_id, id DESC);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  host_id TEXT NOT NULL REFERENCES users(id),
  host_name TEXT NOT NULL,
  small_blind INTEGER NOT NULL,
  big_blind INTEGER NOT NULL,
  starting_chips INTEGER NOT NULL,
  max_players INTEGER NOT NULL,
  turn_timeout_sec INTEGER NOT NULL,
  allow_rebuy BOOLEAN NOT NULL DEFAULT TRUE,
  is_private BOOLEAN NOT NULL DEFAULT FALSE,
  password_hash TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hands (
  id BIGSERIAL PRIMARY KEY,
  room_id TEXT NOT NULL,
  room_name TEXT NOT NULL,
  hand_number INTEGER NOT NULL,
  community_cards JSONB NOT NULL DEFAULT '[]'::jsonb,
  players JSONB NOT NULL DEFAULT '[]'::jsonb,
  events JSONB NOT NULL DEFAULT '[]'::jsonb,
  pots JSONB NOT NULL DEFAULT '[]'::jsonb,
  message TEXT NOT NULL DEFAULT '',
  played_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hands_room ON hands (room_id, hand_number);

CREATE TABLE IF NOT EXISTS hand_participants (
  hand_id BIGINT NOT NULL REFERENCES hands(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (hand_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_hand_participants_user ON hand_participants (user_id, hand_id DESC);

CREATE TABLE IF NOT EXISTS user_stats (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  hands_played INTEGER NOT NULL DEFAULT 0,
  hands_won INTEGER NOT NULL DEFAULT 0,
  net_chips BIGINT NOT NULL DEFAULT 0,
  biggest_win BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO app_settings (key, value)
VALUES ('announcement', '{"text":"欢迎来到 Poker Hall 德州扑克大厅。本平台仅使用虚拟筹码，禁止任何形式的真钱交易。","enabled":true}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ============ Points / Levels / Items (v1.1) ============

ALTER TABLE users ADD COLUMN IF NOT EXISTS points BIGINT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS level INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS online_seconds BIGINT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS equipped_frame TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS equipped_title TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS equipped_theme TEXT;

CREATE TABLE IF NOT EXISTS levels (
  level INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  min_points BIGINT NOT NULL UNIQUE
);
INSERT INTO levels (level, name, min_points) VALUES
  (1, '新手', 0),
  (2, '进阶', 100),
  (3, '高手', 300),
  (4, '大师', 800),
  (5, '传奇', 2000)
ON CONFLICT (level) DO NOTHING;

CREATE TABLE IF NOT EXISTS points_ledger (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta BIGINT NOT NULL,
  points_after BIGINT NOT NULL,
  reason TEXT NOT NULL,
  ref_id TEXT,
  note TEXT,
  operator_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_points_ledger_user ON points_ledger (user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_points_ledger_created ON points_ledger (created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_points_ledger_ref
  ON points_ledger (user_id, reason, ref_id)
  WHERE ref_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS online_daily (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  seconds DOUBLE PRECISION NOT NULL DEFAULT 0,
  points BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL CHECK (type IN ('frame', 'title', 'theme')),
  price BIGINT NOT NULL CHECK (price >= 0),
  points_price BIGINT NOT NULL DEFAULT 0 CHECK (points_price >= 0),
  points_award BIGINT NOT NULL DEFAULT 0 CHECK (points_award >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE items ADD COLUMN IF NOT EXISTS points_price BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS user_items (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_user_items_user ON user_items (user_id);

INSERT INTO items (id, name, description, type, price, points_award, active, payload, sort_order) VALUES
  ('frame_gold', '鎏金边框', '闪耀金色头像边框，彰显尊贵身份。', 'frame', 500, 50, TRUE, '{"color":"#e8b84a","glow":"#ffd978"}'::jsonb, 10),
  ('frame_emerald', '翡翠边框', '温润翡翠绿头像边框，沉稳雅致。', 'frame', 1200, 120, TRUE, '{"color":"#2fbf8f","glow":"#7ef0c8"}'::jsonb, 20),
  ('title_roller', '豪客', '大胆下注者的专属称号。', 'title', 800, 80, TRUE, '{"color":"#f0c36b"}'::jsonb, 30),
  ('title_lucky', '幸运星', '牌桌上的幸运之星。', 'title', 300, 30, TRUE, '{"color":"#8fd3ff"}'::jsonb, 40),
  ('theme_emerald', '翡翠牌桌', '将牌桌绒布更换为翡翠绿主题。', 'theme', 1500, 150, TRUE, '{"felt":"#0f5132","feltDark":"#093a24","accent":"#5fe0b0"}'::jsonb, 50),
  ('theme_midnight', '午夜牌桌', '深邃午夜蓝牌桌主题。', 'theme', 2000, 200, TRUE, '{"felt":"#1c2a5e","feltDark":"#0f1738","accent":"#8fb0ff"}'::jsonb, 60)
ON CONFLICT (id) DO NOTHING;

INSERT INTO app_settings (key, value)
VALUES ('points_rules', '{"handWinPointsPer100":20,"handLossPointsPer100":10,"onlinePointsPerMinute":2,"onlineDailyCapMinutes":120}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ============ P1 (v1.3): Bookings / Clubs / Devices / Reports / Activities ============

CREATE TABLE IF NOT EXISTS room_bookings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  small_blind INTEGER NOT NULL,
  big_blind INTEGER NOT NULL,
  starting_chips INTEGER NOT NULL,
  max_players INTEGER NOT NULL,
  turn_timeout_sec INTEGER NOT NULL,
  allow_rebuy BOOLEAN NOT NULL DEFAULT TRUE,
  is_private BOOLEAN NOT NULL DEFAULT FALSE,
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'started', 'cancelled', 'expired')),
  room_id TEXT,
  reminded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_room_bookings_user ON room_bookings (user_id, start_at DESC);
CREATE INDEX IF NOT EXISTS idx_room_bookings_due ON room_bookings (status, start_at);

CREATE TABLE IF NOT EXISTS clubs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invite_code TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS club_members (
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (club_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_club_members_user ON club_members (user_id);

CREATE TABLE IF NOT EXISTS login_devices (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, device_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('user', 'room', 'hand', 'other')),
  target_id TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'rejected')),
  admin_note TEXT NOT NULL DEFAULT '',
  handled_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  handled_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports (reporter_id, created_at DESC);

CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  start_at TIMESTAMPTZ,
  end_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============ P2 (v1.4): Tournaments & collusion risk ============

ALTER TABLE rooms ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'cash';
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS tournament_id TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rooms_kind_check') THEN
    ALTER TABLE rooms ADD CONSTRAINT rooms_kind_check CHECK (kind IN ('cash', 'tournament'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS tournaments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('sng', 'mtt')),
  status TEXT NOT NULL DEFAULT 'registering' CHECK (status IN ('registering', 'running', 'finished', 'cancelled')),
  buy_in INTEGER NOT NULL DEFAULT 0 CHECK (buy_in >= 0),
  starting_chips INTEGER NOT NULL CHECK (starting_chips > 0),
  max_players INTEGER NOT NULL CHECK (max_players BETWEEN 2 AND 10),
  turn_timeout_sec INTEGER NOT NULL CHECK (turn_timeout_sec BETWEEN 5 AND 180),
  blind_levels JSONB NOT NULL,
  blind_level_sec INTEGER NOT NULL CHECK (blind_level_sec >= 1),
  prize_percentages JSONB NOT NULL DEFAULT '[50,30,20]'::jsonb,
  start_at TIMESTAMPTZ,
  room_id TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  prize_pool BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_tournaments_status ON tournaments (status, created_at DESC);

CREATE TABLE IF NOT EXISTS tournament_entries (
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'registered' CHECK (status IN ('registered', 'active', 'eliminated', 'finished', 'refunded')),
  rank INTEGER,
  prize BIGINT NOT NULL DEFAULT 0,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  eliminated_at TIMESTAMPTZ,
  PRIMARY KEY (tournament_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_tournament_entries_user ON tournament_entries (user_id, registered_at DESC);


-- ============ P3 (v1.5): Spectators, hand sharing, legal consent ============

ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_version TEXT;
ALTER TABLE hands ADD COLUMN IF NOT EXISTS share_token TEXT;
ALTER TABLE hands ADD COLUMN IF NOT EXISTS shared_by TEXT;
ALTER TABLE hands ADD COLUMN IF NOT EXISTS shared_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS uq_hands_share_token ON hands (share_token) WHERE share_token IS NOT NULL;

-- ============ v1.9: Blackjack (21点) ============

ALTER TABLE rooms ADD COLUMN IF NOT EXISTS game_type TEXT NOT NULL DEFAULT 'holdem';
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS min_bet INTEGER;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS max_bet INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rooms_game_type_check') THEN
    ALTER TABLE rooms ADD CONSTRAINT rooms_game_type_check CHECK (game_type IN ('holdem', 'blackjack'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS blackjack_rounds (
  id BIGSERIAL PRIMARY KEY,
  room_id TEXT NOT NULL,
  room_name TEXT NOT NULL,
  round_number INTEGER NOT NULL,
  dealer_cards JSONB NOT NULL DEFAULT '[]'::jsonb,
  players JSONB NOT NULL DEFAULT '[]'::jsonb,
  message TEXT NOT NULL DEFAULT '',
  played_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_blackjack_rounds_room ON blackjack_rounds (room_id, round_number);

CREATE TABLE IF NOT EXISTS blackjack_round_participants (
  round_id BIGINT NOT NULL REFERENCES blackjack_rounds(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (round_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_blackjack_round_participants_user
  ON blackjack_round_participants (user_id, round_id DESC);

-- ============ v1.9.7: Daily chip grant ============

ALTER TABLE users ADD COLUMN IF NOT EXISTS last_daily_grant_day DATE;
