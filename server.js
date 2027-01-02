require('dotenv').config();

const express = require('express');
const session = require('express-session');
const SQLiteStoreFactory = require('connect-sqlite3');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const {
  createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual
} = require('crypto');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const ExcelJS = require('exceljs');
const QRCode = require('qrcode');
const nodemailer = require('nodemailer');
const IFLPlayoff = require('./public/playoff');
const {
  bracketSeedPositions,
  bracketSize,
  buildGroupStandings,
  competitionRoundName,
  isFinished,
  selectQualifiers
} = require('./lib/competition');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const LINK_REGISTRATION_ENABLED = process.env.LINK_REGISTRATION_ENABLED === 'true';
const MAX_TEAM_PLAYERS = 300;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PASS_TOKEN_ENCRYPTION_KEY = createHash('sha256')
  .update(process.env.SESSION_SECRET || 'development-only-secret-not-for-production-123456')
  .digest();
const TEAM_LOGOS_DIR = path.join(DATA_DIR, 'team-logos');
const NEWS_IMAGES_DIR = path.join(DATA_DIR, 'news-images');
const VOTING_ASSETS_DIR = path.join(DATA_DIR, 'voting-assets');
const VOTING_PROOFS_DIR = path.join(DATA_DIR, 'voting-payment-proofs');
const MIDTRANS_SERVER_KEY = String(process.env.MIDTRANS_SERVER_KEY || '').trim();
const MIDTRANS_SIGNATURE_KEY = String(process.env.MIDTRANS_SIGNATURE_KEY || MIDTRANS_SERVER_KEY).trim();
const MIDTRANS_ENV = process.env.MIDTRANS_ENV || 'sandbox';
const NEWS_CATEGORIES = [
  'Perlombaan',
  'Informasi Peserta',
  'Pengumuman',
  'Galeri Kegiatan'
];
if (!['sandbox', 'production'].includes(MIDTRANS_ENV)) {
  throw new Error('MIDTRANS_ENV harus bernilai sandbox atau production.');
}
const MIDTRANS_API_BASE_URL = (() => {
  const testUrl = process.env.MIDTRANS_API_BASE_URL;
  if (!testUrl) {
    return MIDTRANS_ENV === 'production'
      ? 'https://api.midtrans.com'
      : 'https://api.sandbox.midtrans.com';
  }
  const parsed = new URL(testUrl);
  if (process.env.NODE_ENV === 'test') {
    if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' ||
        parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw new Error('MIDTRANS_API_BASE_URL hanya dapat diarahkan ke localhost dalam mode test.');
    }
  } else {
    const allowedUrl = MIDTRANS_ENV === 'production'
      ? 'https://api.midtrans.com'
      : 'https://api.sandbox.midtrans.com';
    if (parsed.protocol !== 'https:' || testUrl !== allowedUrl) {
      throw new Error('MIDTRANS_API_BASE_URL harus menggunakan domain Midtrans resmi.');
    }
  }
  return parsed.origin;
})();
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(TEAM_LOGOS_DIR, { recursive: true });
fs.mkdirSync(NEWS_IMAGES_DIR, { recursive: true });
fs.mkdirSync(VOTING_ASSETS_DIR, { recursive: true });
fs.mkdirSync(VOTING_PROOFS_DIR, { recursive: true });

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32 || (process.env.SESSION_SECRET.includes('ganti-dengan') || process.env.SESSION_SECRET.includes('ISI_DENGAN'))) {
  if (process.env.NODE_ENV === 'production') {
    console.error('SESSION_SECRET wajib berupa rahasia acak minimal 32 karakter di production.');
    process.exit(1);
  }
  console.warn('PERINGATAN: set SESSION_SECRET acak minimal 32 karakter di file .env sebelum deploy.');
}

const db = new Database(path.join(DATA_DIR, 'ifl-events.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS team_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    team_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    team_type TEXT NOT NULL DEFAULT 'Club',
    logo_name TEXT,
    player_edit_allowed INTEGER NOT NULL DEFAULT 0,
    auth_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS team_password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_account_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(team_account_id) REFERENCES team_accounts(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS team_password_resets_team_idx
    ON team_password_resets(team_account_id, expires_at);
  CREATE TABLE IF NOT EXISTS team_account_players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_account_id INTEGER NOT NULL,
    player_name TEXT NOT NULL,
    jersey_number INTEGER NOT NULL,
    position TEXT NOT NULL DEFAULT '',
    birth_place TEXT NOT NULL DEFAULT '',
    birth_date TEXT NOT NULL DEFAULT '',
    nik TEXT NOT NULL DEFAULT '',
    photo_name TEXT,
    verified INTEGER NOT NULL DEFAULT 0,
    verified_at TEXT,
    verified_by_admin_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(team_account_id) REFERENCES team_accounts(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS team_account_staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_account_id INTEGER NOT NULL,
    staff_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('Pelatih', 'Ofisial')),
    position TEXT NOT NULL DEFAULT '',
    photo_name TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(team_account_id) REFERENCES team_accounts(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS team_account_players_team_idx
    ON team_account_players(team_account_id, jersey_number, id);
  CREATE INDEX IF NOT EXISTS team_account_staff_team_idx
    ON team_account_staff(team_account_id, role, id);
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Turnamen',
    location TEXT NOT NULL DEFAULT 'Pontianak',
    start_date TEXT NOT NULL,
    end_date TEXT,
    status TEXT NOT NULL DEFAULT 'Akan Datang',
    description TEXT NOT NULL DEFAULT '',
    categories TEXT NOT NULL DEFAULT '[]',
    category_birth_year_minimums TEXT NOT NULL DEFAULT '{}',
    max_players_per_team INTEGER NOT NULL DEFAULT 30,
    registration_token TEXT UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS event_teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL,
    team_name TEXT NOT NULL,
    logo_name TEXT NOT NULL,
    event_category TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    team_account_id INTEGER REFERENCES team_accounts(id) ON DELETE SET NULL,
    FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS event_teams_event_id_idx ON event_teams(event_id, sort_order, id);
  CREATE TABLE IF NOT EXISTS team_roster_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_team_id INTEGER NOT NULL UNIQUE,
    token TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(event_team_id) REFERENCES event_teams(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS team_roster_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_team_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'replaced')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT,
    FOREIGN KEY(event_team_id) REFERENCES event_teams(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS team_roster_submissions_team_idx
    ON team_roster_submissions(event_team_id, status, created_at, id);
  CREATE TABLE IF NOT EXISTS team_roster_players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    submission_id INTEGER NOT NULL,
    team_account_player_id INTEGER,
    player_name TEXT NOT NULL,
    jersey_number INTEGER NOT NULL,
    position TEXT NOT NULL DEFAULT '',
    birth_info TEXT NOT NULL DEFAULT '',
    birth_place TEXT NOT NULL DEFAULT '',
    birth_date TEXT NOT NULL DEFAULT '',
    photo_name TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(submission_id) REFERENCES team_roster_submissions(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS team_roster_staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    submission_id INTEGER NOT NULL,
    staff_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('Pelatih', 'Ofisial')),
    position TEXT NOT NULL DEFAULT '',
    photo_name TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(submission_id) REFERENCES team_roster_submissions(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS participant_registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL,
    team_account_id INTEGER REFERENCES team_accounts(id) ON DELETE CASCADE,
    event_team_id INTEGER REFERENCES event_teams(id) ON DELETE SET NULL,
    team_name TEXT NOT NULL,
    logo_name TEXT NOT NULL,
    event_category TEXT NOT NULL DEFAULT '',
    roster_required INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'replaced')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT,
    FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS participant_roster_intakes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    registration_id INTEGER NOT NULL UNIQUE,
    players_json TEXT NOT NULL,
    staff_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(registration_id) REFERENCES participant_registrations(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS participant_roster_photos (
    registration_id INTEGER NOT NULL,
    member_key TEXT NOT NULL,
    photo_name TEXT NOT NULL UNIQUE,
    PRIMARY KEY(registration_id, member_key),
    FOREIGN KEY(registration_id) REFERENCES participant_registrations(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS participant_registrations_event_idx
    ON participant_registrations(event_id, status, created_at, id);
  CREATE TABLE IF NOT EXISTS matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER,
    match_date TEXT NOT NULL,
    match_time TEXT NOT NULL DEFAULT '',
    home_team TEXT NOT NULL,
    away_team TEXT NOT NULL,
    home_event_team_id INTEGER REFERENCES event_teams(id) ON DELETE SET NULL,
    away_event_team_id INTEGER REFERENCES event_teams(id) ON DELETE SET NULL,
    home_score INTEGER,
    away_score INTEGER,
    venue TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Terjadwal',
    round_name TEXT NOT NULL DEFAULT '',
    home_logo TEXT,
    away_logo TEXT,
    event_category TEXT NOT NULL DEFAULT '',
    phase TEXT NOT NULL DEFAULT 'other',
    group_name TEXT NOT NULL DEFAULT '',
    home_penalty_score INTEGER,
    away_penalty_score INTEGER,
    generated_bracket INTEGER NOT NULL DEFAULT 0,
    bracket_round INTEGER,
    bracket_position INTEGER,
    home_source_match_id INTEGER REFERENCES matches(id) ON DELETE SET NULL,
    away_source_match_id INTEGER REFERENCES matches(id) ON DELETE SET NULL,
    home_source_outcome TEXT NOT NULL DEFAULT 'winner',
    away_source_outcome TEXT NOT NULL DEFAULT 'winner',
    home_qualifier_seed INTEGER,
    away_qualifier_seed INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS competition_configs (
    event_id INTEGER NOT NULL,
    event_category TEXT NOT NULL,
    competition_format TEXT NOT NULL DEFAULT 'groups',
    qualification_mode TEXT NOT NULL DEFAULT 'group_winners',
    best_runner_up_count INTEGER NOT NULL DEFAULT 0,
    group_stage_confirmed INTEGER NOT NULL DEFAULT 0,
    standings_status TEXT NOT NULL DEFAULT 'draft',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(event_id, event_category),
    FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS match_rosters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id INTEGER NOT NULL,
    team_side TEXT NOT NULL CHECK(team_side IN ('home', 'away')),
    player_name TEXT NOT NULL,
    jersey_number INTEGER NOT NULL,
    position TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS match_officials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id INTEGER NOT NULL,
    team_side TEXT NOT NULL CHECK(team_side IN ('home', 'away')),
    official_name TEXT NOT NULL,
    role TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS match_roster_sources (
    match_id INTEGER NOT NULL,
    team_side TEXT NOT NULL CHECK(team_side IN ('home', 'away')),
    event_team_id INTEGER NOT NULL,
    submission_id INTEGER NOT NULL,
    PRIMARY KEY(match_id, team_side),
    FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
    FOREIGN KEY(event_team_id) REFERENCES event_teams(id) ON DELETE CASCADE,
    FOREIGN KEY(submission_id) REFERENCES team_roster_submissions(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS match_scorers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id INTEGER NOT NULL,
    team_side TEXT NOT NULL CHECK(team_side IN ('home', 'away')),
    player_id INTEGER,
    player_name TEXT NOT NULL,
    jersey_number INTEGER NOT NULL,
    goals INTEGER NOT NULL CHECK(goals > 0),
    own_goal INTEGER NOT NULL DEFAULT 0 CHECK(own_goal IN (0,1)),
    FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS match_cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id INTEGER NOT NULL,
    team_side TEXT NOT NULL CHECK(team_side IN ('home', 'away')),
    player_id INTEGER,
    player_name TEXT NOT NULL,
    jersey_number INTEGER NOT NULL,
    card_type TEXT NOT NULL CHECK(card_type IN ('yellow', 'red')),
    FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS voter_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    whatsapp TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    auth_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS voter_password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    voter_account_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(voter_account_id) REFERENCES voter_accounts(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS voter_password_resets_voter_idx
    ON voter_password_resets(voter_account_id, expires_at);
  CREATE TABLE IF NOT EXISTS voting_config (
    id INTEGER PRIMARY KEY CHECK(id=1),
    qris_instructions TEXT NOT NULL DEFAULT '',
    qris_image_name TEXT
  );
  INSERT OR IGNORE INTO voting_config(id) VALUES(1);
  CREATE TABLE IF NOT EXISTS voting_categories (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    event_category TEXT NOT NULL,
    is_open INTEGER NOT NULL DEFAULT 0 CHECK(is_open IN (0,1)),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(event_id,event_category)
  );
  CREATE TABLE IF NOT EXISTS voting_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    voter_id INTEGER NOT NULL REFERENCES voter_accounts(id),
    amount INTEGER NOT NULL CHECK(amount > 0),
    points INTEGER NOT NULL CHECK(points > 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
    proof_name TEXT,
    reviewed_by_admin_id INTEGER REFERENCES admins(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT,
    provider_order_id TEXT,
    provider_transaction_id TEXT,
    provider_qr_url TEXT,
    provider_status TEXT,
    CHECK(amount = points * 1000)
  );
  CREATE INDEX IF NOT EXISTS voting_payments_status_idx
    ON voting_payments(status,created_at DESC,id DESC);
  CREATE TABLE IF NOT EXISTS voting_votes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    voter_id INTEGER NOT NULL REFERENCES voter_accounts(id),
    event_id INTEGER NOT NULL,
    event_category TEXT NOT NULL,
    player_id INTEGER NOT NULL,
    player_name TEXT NOT NULL,
    player_number INTEGER NOT NULL,
    team_name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS voting_votes_category_idx
    ON voting_votes(event_id,event_category,player_id);
  CREATE INDEX IF NOT EXISTS voting_votes_voter_idx
    ON voting_votes(voter_id,created_at DESC,id DESC);
  CREATE TABLE IF NOT EXISTS voting_wallet_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    voter_id INTEGER NOT NULL REFERENCES voter_accounts(id),
    delta_points INTEGER NOT NULL CHECK(delta_points<>0),
    payment_id INTEGER UNIQUE REFERENCES voting_payments(id),
    vote_id INTEGER UNIQUE REFERENCES voting_votes(id),
    description TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK((payment_id IS NOT NULL AND vote_id IS NULL) OR
      (payment_id IS NULL AND vote_id IS NOT NULL) OR
      (payment_id IS NULL AND vote_id IS NULL))
  );
  CREATE INDEX IF NOT EXISTS voting_wallet_voter_idx
    ON voting_wallet_transactions(voter_id,created_at DESC,id DESC);
  CREATE TABLE IF NOT EXISTS sponsors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    logo_name TEXT NOT NULL UNIQUE,
    link_url TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS news_articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL,
    thumbnail TEXT,
    excerpt TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published')),
    is_featured INTEGER NOT NULL DEFAULT 0 CHECK(is_featured IN (0,1)),
    views INTEGER NOT NULL DEFAULT 0 CHECK(views >= 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    published_at TEXT
  );
  CREATE INDEX IF NOT EXISTS news_articles_public_idx
    ON news_articles(status,published_at DESC,id DESC);
  CREATE INDEX IF NOT EXISTS news_articles_category_idx
    ON news_articles(category,status,published_at DESC,id DESC);
  CREATE TABLE IF NOT EXISTS news_gallery_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    news_id INTEGER NOT NULL,
    image_name TEXT NOT NULL UNIQUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(news_id) REFERENCES news_articles(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS news_gallery_article_idx
    ON news_gallery_images(news_id,sort_order,id);
  CREATE TABLE IF NOT EXISTS ifl_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_code TEXT NOT NULL UNIQUE,
    member_type TEXT NOT NULL CHECK(member_type IN ('player','coach','official')),
    member_name TEXT NOT NULL,
    team_name TEXT NOT NULL,
    team_account_id INTEGER REFERENCES team_accounts(id) ON DELETE SET NULL,
    source_type TEXT NOT NULL CHECK(source_type IN ('manual','team_player','team_staff')),
    source_id INTEGER,
    jersey_number INTEGER,
    position TEXT NOT NULL DEFAULT '',
    photo_name TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(source_type,source_id)
  );
  CREATE INDEX IF NOT EXISTS ifl_members_name_idx
    ON ifl_members(member_name COLLATE NOCASE,team_name COLLATE NOCASE);
  CREATE TABLE IF NOT EXISTS ifl_member_cards (
    member_id INTEGER PRIMARY KEY REFERENCES ifl_members(id) ON DELETE RESTRICT,
    token_hash TEXT NOT NULL UNIQUE,
    token_encrypted TEXT,
    card_enabled INTEGER NOT NULL DEFAULT 1 CHECK(card_enabled IN (0,1)),
    issued_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    issued_by_admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS ifl_participant_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER NOT NULL UNIQUE REFERENCES ifl_members(id) ON DELETE CASCADE,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    auth_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS ifl_participant_account_tombstones (
    member_id INTEGER PRIMARY KEY REFERENCES ifl_members(id) ON DELETE CASCADE,
    deleted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS ifl_app_migrations (
    migration_key TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);
db.prepare(`UPDATE news_articles
  SET category='Perlombaan', updated_at=CURRENT_TIMESTAMP
  WHERE category IN ('Jadwal Pertandingan','Hasil Pertandingan')`).run();
db.exec(`DROP TABLE IF EXISTS ifl_access_logs;
  DROP TABLE IF EXISTS ifl_event_access;
  DROP TABLE IF EXISTS ifl_pass_events;
  DROP TABLE IF EXISTS ifl_gate_users;`);
function migrateVotingPaymentTable() {
  const tableInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='voting_payments'").get();
  if (!tableInfo || !tableInfo.sql) return;
  // Manual admin point credits may use non-package values, so this table intentionally accepts
  // any positive amount/points pair that preserves the amount = points * 1000 invariant.
}
migrateVotingPaymentTable();
const votingPaymentColumns = new Set(db.pragma('table_info(voting_payments)').map(column => column.name));
for (const column of ['provider_order_id', 'provider_transaction_id', 'provider_qr_url', 'provider_status']) {
  if (!votingPaymentColumns.has(column)) {
    db.exec(`ALTER TABLE voting_payments ADD COLUMN ${column} TEXT`);
  }
}
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS voting_payments_provider_order_idx
  ON voting_payments(provider_order_id) WHERE provider_order_id IS NOT NULL`);
const sponsorColumns = new Set(db.pragma('table_info(sponsors)').map(column => column.name));
if (!sponsorColumns.has('role')) db.exec("ALTER TABLE sponsors ADD COLUMN role TEXT NOT NULL DEFAULT ''");
const memberCardColumns = new Set(db.pragma('table_info(ifl_member_cards)').map(column => column.name));
if (!memberCardColumns.has('token_encrypted')) {
  db.exec('ALTER TABLE ifl_member_cards ADD COLUMN token_encrypted TEXT');
}
const voterAccountColumns = new Set(db.pragma('table_info(voter_accounts)').map(column => column.name));
if (!voterAccountColumns.has('auth_version')) {
  db.exec('ALTER TABLE voter_accounts ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 1');
}
const teamAccountColumns = new Set(db.pragma('table_info(team_accounts)').map(column => column.name));
if (!teamAccountColumns.has('email')) db.exec('ALTER TABLE team_accounts ADD COLUMN email TEXT COLLATE NOCASE');
if (!teamAccountColumns.has('auth_version')) db.exec('ALTER TABLE team_accounts ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 1');
if (!teamAccountColumns.has('team_type')) db.exec("ALTER TABLE team_accounts ADD COLUMN team_type TEXT NOT NULL DEFAULT 'Club'");
if (!teamAccountColumns.has('player_edit_allowed')) db.exec('ALTER TABLE team_accounts ADD COLUMN player_edit_allowed INTEGER NOT NULL DEFAULT 0');
db.exec("UPDATE team_accounts SET team_type='Club' WHERE team_type='Klub'");
db.exec("UPDATE team_accounts SET team_type='Student' WHERE team_type='Sekolah'");
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS team_accounts_email_idx
  ON team_accounts(email COLLATE NOCASE) WHERE email IS NOT NULL`);
const teamAccountPlayerColumns = new Set(db.pragma('table_info(team_account_players)').map(column => column.name));
for (const [column, definition] of Object.entries({
  birth_place: "TEXT NOT NULL DEFAULT ''",
  birth_date: "TEXT NOT NULL DEFAULT ''",
  nik: "TEXT NOT NULL DEFAULT ''",
  photo_name: 'TEXT',
  verified: 'INTEGER NOT NULL DEFAULT 0',
  verified_at: 'TEXT',
  verified_by_admin_id: 'INTEGER'
})) {
  if (!teamAccountPlayerColumns.has(column)) {
    db.exec(`ALTER TABLE team_account_players ADD COLUMN ${column} ${definition}`);
  }
}
const teamAccountPlayersSql = db.prepare(`SELECT sql FROM sqlite_master
  WHERE type='table' AND name='team_account_players'`).get()?.sql || '';
if (/UNIQUE\s*\(\s*team_account_id\s*,\s*jersey_number\s*\)/i.test(teamAccountPlayersSql)) {
  db.exec(`CREATE TABLE team_account_players_without_jersey_unique (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_account_id INTEGER NOT NULL,
    player_name TEXT NOT NULL,
    jersey_number INTEGER NOT NULL,
    position TEXT NOT NULL DEFAULT '',
    birth_place TEXT NOT NULL DEFAULT '',
    birth_date TEXT NOT NULL DEFAULT '',
    nik TEXT NOT NULL DEFAULT '',
    photo_name TEXT,
    verified INTEGER NOT NULL DEFAULT 0,
    verified_at TEXT,
    verified_by_admin_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(team_account_id) REFERENCES team_accounts(id) ON DELETE CASCADE
  );
  INSERT INTO team_account_players_without_jersey_unique(
    id,team_account_id,player_name,jersey_number,position,birth_place,birth_date,nik,
    photo_name,verified,verified_at,verified_by_admin_id,created_at
  )
  SELECT id,team_account_id,player_name,jersey_number,position,birth_place,birth_date,nik,
    photo_name,verified,verified_at,verified_by_admin_id,created_at
  FROM team_account_players;
  DROP TABLE team_account_players;
  ALTER TABLE team_account_players_without_jersey_unique RENAME TO team_account_players;
  CREATE INDEX IF NOT EXISTS team_account_players_team_idx
    ON team_account_players(team_account_id, jersey_number, id);`);
}
const legacyPlayerUniqueIndexes = db.prepare(`PRAGMA index_list('team_account_players')`).all()
  .filter(index => Number(index.unique) === 1);
for (const index of legacyPlayerUniqueIndexes) {
  const columns = db.prepare(`PRAGMA index_info('${String(index.name).replace(/'/g,"''")}')`).all()
    .map(column => column.name);
  if (columns.length === 2 &&
      columns[0] === 'team_account_id' &&
      columns[1] === 'jersey_number') {
    db.exec(`DROP INDEX "${String(index.name).replace(/"/g,'""')}"`);
  }
}
const eventTeamColumns = new Set(db.pragma('table_info(event_teams)').map(column => column.name));
if (!eventTeamColumns.has('event_category')) {
  db.exec("ALTER TABLE event_teams ADD COLUMN event_category TEXT NOT NULL DEFAULT ''");
}
if (!eventTeamColumns.has('team_account_id')) {
  db.exec('ALTER TABLE event_teams ADD COLUMN team_account_id INTEGER REFERENCES team_accounts(id) ON DELETE SET NULL');
}
db.exec('DROP INDEX IF EXISTS event_teams_account_event_idx');
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS event_teams_account_category_name_idx
  ON event_teams(event_id, team_account_id, event_category, team_name COLLATE NOCASE)
  WHERE team_account_id IS NOT NULL`);
const rosterPlayerColumns = new Set(db.pragma('table_info(team_roster_players)').map(column => column.name));
if (!rosterPlayerColumns.has('team_account_player_id')) {
  db.exec('ALTER TABLE team_roster_players ADD COLUMN team_account_player_id INTEGER');
}
if (!rosterPlayerColumns.has('position')) db.exec("ALTER TABLE team_roster_players ADD COLUMN position TEXT NOT NULL DEFAULT ''");
if (!rosterPlayerColumns.has('birth_place')) db.exec("ALTER TABLE team_roster_players ADD COLUMN birth_place TEXT NOT NULL DEFAULT ''");
if (!rosterPlayerColumns.has('birth_date')) db.exec("ALTER TABLE team_roster_players ADD COLUMN birth_date TEXT NOT NULL DEFAULT ''");
if (!rosterPlayerColumns.has('birth_info')) {
  db.exec("ALTER TABLE team_roster_players ADD COLUMN birth_info TEXT NOT NULL DEFAULT ''");
}
db.exec(`UPDATE team_roster_players SET birth_info=TRIM(
  COALESCE(birth_place,'') ||
  CASE WHEN COALESCE(birth_place,'')<>'' AND COALESCE(birth_date,'')<>'' THEN ', ' ELSE '' END ||
  COALESCE(birth_date,'')
) WHERE COALESCE(birth_info,'')='' AND (COALESCE(birth_place,'')<>'' OR COALESCE(birth_date,'')<>'')`);
if (!rosterPlayerColumns.has('photo_name')) db.exec('ALTER TABLE team_roster_players ADD COLUMN photo_name TEXT');
const rosterStaffColumns = new Set(db.pragma('table_info(team_roster_staff)').map(column => column.name));
if (!rosterStaffColumns.has('position')) db.exec("ALTER TABLE team_roster_staff ADD COLUMN position TEXT NOT NULL DEFAULT ''");
if (!rosterStaffColumns.has('photo_name')) db.exec('ALTER TABLE team_roster_staff ADD COLUMN photo_name TEXT');
if (!rosterStaffColumns.has('team_account_staff_id')) db.exec('ALTER TABLE team_roster_staff ADD COLUMN team_account_staff_id INTEGER');
const teamAccountStaffColumns = new Set(db.pragma('table_info(team_account_staff)').map(column => column.name));
if (!teamAccountStaffColumns.has('photo_name')) db.exec('ALTER TABLE team_account_staff ADD COLUMN photo_name TEXT');
const participantColumns = new Set(db.pragma('table_info(participant_registrations)').map(column => column.name));
if (!participantColumns.has('event_category')) db.exec("ALTER TABLE participant_registrations ADD COLUMN event_category TEXT NOT NULL DEFAULT ''");
if (!participantColumns.has('roster_required')) db.exec('ALTER TABLE participant_registrations ADD COLUMN roster_required INTEGER NOT NULL DEFAULT 0');
const matchColumns = new Set(db.pragma('table_info(matches)').map(column => column.name));
for (const column of ['home_logo', 'away_logo']) {
  if (!matchColumns.has(column)) db.exec(`ALTER TABLE matches ADD COLUMN ${column} TEXT`);
}
if (!matchColumns.has('event_category')) db.exec("ALTER TABLE matches ADD COLUMN event_category TEXT NOT NULL DEFAULT ''");
for (const [column, definition] of Object.entries({
  home_event_team_id: 'INTEGER REFERENCES event_teams(id) ON DELETE SET NULL',
  away_event_team_id: 'INTEGER REFERENCES event_teams(id) ON DELETE SET NULL',
  phase: "TEXT NOT NULL DEFAULT 'other'",
  group_name: "TEXT NOT NULL DEFAULT ''",
  home_penalty_score: 'INTEGER',
  away_penalty_score: 'INTEGER',
  generated_bracket: 'INTEGER NOT NULL DEFAULT 0',
  bracket_round: 'INTEGER',
  bracket_position: 'INTEGER',
  home_source_match_id: 'INTEGER REFERENCES matches(id) ON DELETE SET NULL',
  away_source_match_id: 'INTEGER REFERENCES matches(id) ON DELETE SET NULL',
  home_source_outcome: "TEXT NOT NULL DEFAULT 'winner'",
  away_source_outcome: "TEXT NOT NULL DEFAULT 'winner'",
  home_qualifier_seed: 'INTEGER',
  away_qualifier_seed: 'INTEGER'
})) {
  if (!matchColumns.has(column)) db.exec(`ALTER TABLE matches ADD COLUMN ${column} ${definition}`);
}
for (const [column, definition] of Object.entries({
  man_of_match_player_id: 'INTEGER',
  man_of_match_name: 'TEXT',
  man_of_match_number: 'INTEGER',
  man_of_match_team: 'TEXT'
})) {
  if (!matchColumns.has(column)) db.exec(`ALTER TABLE matches ADD COLUMN ${column} ${definition}`);
}
for (const table of ['match_scorers', 'match_cards']) {
  const columns = new Set(db.pragma(`table_info(${table})`).map(item => item.name));
  if (!columns.has('minute')) db.exec(`ALTER TABLE ${table} ADD COLUMN minute INTEGER`);
  if (!columns.has('half')) db.exec(`ALTER TABLE ${table} ADD COLUMN half TEXT NOT NULL DEFAULT 'first'`);
  if (table === 'match_scorers' && !columns.has('own_goal')) {
    db.exec('ALTER TABLE match_scorers ADD COLUMN own_goal INTEGER NOT NULL DEFAULT 0 CHECK(own_goal IN (0,1))');
  }
}
const competitionConfigColumns = new Set(db.pragma('table_info(competition_configs)').map(column => column.name));
if (!competitionConfigColumns.has('competition_format')) {
  db.exec("ALTER TABLE competition_configs ADD COLUMN competition_format TEXT NOT NULL DEFAULT 'groups'");
}
if (!competitionConfigColumns.has('group_stage_confirmed')) {
  db.exec('ALTER TABLE competition_configs ADD COLUMN group_stage_confirmed INTEGER NOT NULL DEFAULT 0');
}
if (!competitionConfigColumns.has('standings_status')) {
  db.exec("ALTER TABLE competition_configs ADD COLUMN standings_status TEXT NOT NULL DEFAULT 'draft'");
}
const eventColumns = new Set(db.pragma('table_info(events)').map(column => column.name));
if (!eventColumns.has('categories')) db.exec("ALTER TABLE events ADD COLUMN categories TEXT NOT NULL DEFAULT '[]'");
if (!eventColumns.has('category_birth_year_minimums')) {
  db.exec("ALTER TABLE events ADD COLUMN category_birth_year_minimums TEXT NOT NULL DEFAULT '{}'");
}
if (!eventColumns.has('max_players_per_team')) {
  db.exec('ALTER TABLE events ADD COLUMN max_players_per_team INTEGER NOT NULL DEFAULT 30');
}
if (!eventColumns.has('registration_token')) db.exec('ALTER TABLE events ADD COLUMN registration_token TEXT');
const registrationColumns = new Set(db.pragma('table_info(participant_registrations)').map(column => column.name));
if (registrationColumns.has('roster_token')) db.exec('UPDATE participant_registrations SET roster_token=NULL');
if (!registrationColumns.has('team_account_id')) {
  db.exec('ALTER TABLE participant_registrations ADD COLUMN team_account_id INTEGER REFERENCES team_accounts(id) ON DELETE CASCADE');
}
if (!registrationColumns.has('event_team_id')) {
  db.exec('ALTER TABLE participant_registrations ADD COLUMN event_team_id INTEGER REFERENCES event_teams(id) ON DELETE SET NULL');
}
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS participant_registrations_event_team_id_idx
  ON participant_registrations(event_team_id) WHERE event_team_id IS NOT NULL`);
const unlinkedApprovedRegistrations = db.prepare(`SELECT id,event_id,team_account_id,team_name,logo_name,event_category
  FROM participant_registrations
  WHERE status='approved' AND event_team_id IS NULL ORDER BY id`).all();
const registrationsByTeamIdentity = new Map();
for (const registration of unlinkedApprovedRegistrations) {
  const identity = JSON.stringify([
    registration.event_id,
    registration.team_account_id,
    registration.team_name,
    registration.logo_name,
    registration.event_category
  ]);
  if (!registrationsByTeamIdentity.has(identity)) registrationsByTeamIdentity.set(identity, []);
  registrationsByTeamIdentity.get(identity).push(registration);
}
const linkRegistrationToTeam = db.prepare('UPDATE participant_registrations SET event_team_id=? WHERE id=? AND event_team_id IS NULL');
for (const registrations of registrationsByTeamIdentity.values()) {
  const registration = registrations[0];
  const teams = db.prepare(`SELECT t.id FROM event_teams t
    WHERE t.event_id=? AND t.team_account_id IS ? AND t.team_name=? AND t.logo_name=? AND t.event_category=?
      AND NOT EXISTS (SELECT 1 FROM participant_registrations linked WHERE linked.event_team_id=t.id)
    ORDER BY t.id`).all(
    registration.event_id,
    registration.team_account_id,
    registration.team_name,
    registration.logo_name,
    registration.event_category
  );
  if (teams.length !== registrations.length) continue;
  registrations.forEach((item, index) => linkRegistrationToTeam.run(teams[index].id, item.id));
}
db.exec('DROP INDEX IF EXISTS participant_registrations_account_event_idx');
db.exec('DROP INDEX IF EXISTS participant_registrations_account_team_category_idx');
if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='team_roster_links'").get()) {
  db.exec('DELETE FROM team_roster_links');
}

const seedSettings = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)');
[
  ['contact_name', 'Panitia IFL Event'],
  ['contact_phone', 'Isi nomor WhatsApp panitia melalui panel admin'],
  ['contact_phone_2', ''],
  ['contact_email', ''],
  ['venue', 'Pontianak, Kalimantan Barat'],
  ['about', 'IFL Event menghadirkan kompetisi futsal, kegiatan komunitas, expo, dan seminar. Bersama Proton Academy Pontianak, kami mendukung perkembangan talenta futsal dan semangat sportivitas.']
].forEach(row => seedSettings.run(...row));
db.prepare('UPDATE settings SET value = ? WHERE key = ? AND value = ?').run(
  'IFL Event menghadirkan kompetisi futsal, kegiatan komunitas, expo, dan seminar. Bersama Proton Academy Pontianak, kami mendukung perkembangan talenta futsal dan semangat sportivitas.',
  'about',
  'IFL Event menghadirkan kompetisi futsal, kegiatan komunitas, expo, dan seminar. Bersama Proton Academy Pontianak, kami mendukung perkembangan talenta futsal dan semangat sportivitas.'
);

const adminCount = db.prepare('SELECT COUNT(*) AS n FROM admins').get().n;
if (adminCount === 0) {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (username && password && password.length >= 8) {
    db.prepare('INSERT INTO admins(username,password_hash) VALUES (?,?)')
      .run(username, bcrypt.hashSync(password, 12));
    console.log(`Akun admin awal dibuat untuk username "${username}". Ganti password setelah login pertama.`);
  } else {
    console.warn('Belum ada admin. Jalankan: npm run init-admin');
  }
}

app.disable('x-powered-by');
// Hosting Node.js umumnya berada di belakang reverse proxy. Aktifkan hanya saat production.
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: null
    }
  }
}));
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));

const SQLiteStore = SQLiteStoreFactory(session);
const adminSession = session({
  store: new SQLiteStore({ db: 'sessions.sqlite', dir: DATA_DIR, table: 'sessions' }),
  secret: process.env.SESSION_SECRET || 'development-only-secret-not-for-production-123456',
  resave: false,
  saveUninitialized: false,
  name: 'ifl.sid',
  cookie: {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 1000 * 60 * 60 * 4
  }
});
app.use(adminSession);

// Cegah permintaan perubahan data lintas situs. Pada production, permintaan mutasi browser
// harus membawa Origin yang persis sama dengan host aplikasi.
function requireSameOriginForWrites(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if (process.env.NODE_ENV !== 'production' && !req.get('origin')) return next();
  const origin = req.get('origin');
  if (!origin) return res.status(403).json({ error: 'Permintaan ditolak: Origin tidak ada.' });
  try {
    const parsed = new URL(origin);
    const expectedProtocol = req.secure ? 'https:' : 'http:';
    if (parsed.origin !== `${expectedProtocol}//${req.get('host')}`) {
      return res.status(403).json({ error: 'Permintaan ditolak: Origin tidak sesuai.' });
    }
  } catch { return res.status(403).json({ error: 'Header Origin tidak valid.' }); }
  next();
}
app.use('/api', requireSameOriginForWrites);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan login. Silakan coba lagi nanti.' }
});
const participantRegistrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan pendaftaran. Silakan coba lagi dalam 15 menit.' }
});
const rosterPhotoLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak unggahan foto. Coba lagi dalam 15 menit.' }
});
const newsImageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 80,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak unggahan berita. Coba lagi dalam 15 menit.' }
});
const passwordResetRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak permintaan reset password. Coba lagi dalam 15 menit.' }
});
const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan reset password. Coba lagi dalam 15 menit.' }
});
const votingPurchaseLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak permintaan voucher. Coba lagi dalam 15 menit.' }
});
const votingVoteLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak vote dalam waktu singkat. Coba lagi sebentar lagi.' }
});
function requireAdmin(req, res, next) {
  if (!req.session.adminId) return res.status(401).json({ error: 'Sesi admin berakhir. Silakan login kembali.' });
  next();
}
function requireLinkRegistration(req, res, next) {
  if (!LINK_REGISTRATION_ENABLED) return apiError(res, 'Pendaftaran tim lewat link sudah dinonaktifkan.', 410);
  next();
}
function requireTeam(req, res, next) {
  if (!req.session.teamAccountId) return res.status(401).json({ error: 'Sesi tim berakhir. Silakan login kembali.' });
  const team = db.prepare('SELECT auth_version FROM team_accounts WHERE id=?').get(req.session.teamAccountId);
  if (!team || req.session.teamAuthVersion !== team.auth_version) {
    return res.status(401).json({ error: 'Sesi tim berakhir. Silakan login kembali.' });
  }
  next();
}
function requireParticipant(req, res, next) {
  if (!req.session.participantAccountId) {
    return res.status(401).json({ error: 'Silakan login ke akun peserta.' });
  }
  const account = db.prepare(`SELECT a.auth_version,m.id AS member_id,m.status,m.source_type,m.source_id
    FROM ifl_participant_accounts a JOIN ifl_members m ON m.id=a.member_id
    WHERE a.id=?`).get(req.session.participantAccountId);
  if (!account || account.auth_version !== req.session.participantAuthVersion ||
      !passMemberSourceIsValid(account)) {
    delete req.session.participantAccountId;
    delete req.session.participantAuthVersion;
    delete req.session.participantUsername;
    return res.status(401).json({ error: 'Akun peserta tidak aktif. Hubungi admin IFL.' });
  }
  next();
}
function requireVoter(req, res, next) {
  if (!req.session.voterId) return res.status(401).json({ error: 'Silakan masuk ke akun voting terlebih dahulu.' });
  const voter = db.prepare('SELECT id,auth_version FROM voter_accounts WHERE id=?').get(req.session.voterId);
  if (!voter) {
    delete req.session.voterId;
    delete req.session.voterAuthVersion;
    return res.status(401).json({ error: 'Sesi akun voting berakhir. Silakan masuk kembali.' });
  }
  if (req.session.voterAuthVersion !== voter.auth_version) {
    delete req.session.voterId;
    delete req.session.voterAuthVersion;
    return res.status(401).json({ error: 'Sesi akun voting berakhir. Silakan masuk kembali.' });
  }
  next();
}
function cleanText(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}
function newsSlugBase(title) {
  return title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 140) || 'berita';
}
function uniqueNewsSlug(title) {
  const base = newsSlugBase(title);
  let slug = base;
  let suffix = 2;
  while (db.prepare('SELECT 1 FROM news_articles WHERE slug=?').get(slug)) {
    const tail = `-${suffix++}`;
    slug = `${base.slice(0, 160 - tail.length)}${tail}`;
  }
  return slug;
}
function normalizeNewsInput(body, existing, defaultAuthor) {
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const category = typeof body?.category === 'string' ? body.category.trim() : '';
  const excerpt = typeof body?.excerpt === 'string' ? body.excerpt.trim() : '';
  const content = typeof body?.content === 'string' ? body.content.trim() : '';
  const author = typeof body?.author === 'string' && body.author.trim()
    ? body.author.trim()
    : existing?.author || defaultAuthor;
  const status = typeof body?.status === 'string' ? body.status.trim() : '';
  if (!title || title.length > 180) return { error: 'Judul berita wajib diisi (maksimal 180 karakter).' };
  if (!NEWS_CATEGORIES.includes(category)) return { error: 'Pilih kategori berita yang tersedia.' };
  if (excerpt.length > 320) return { error: 'Ringkasan berita maksimal 320 karakter.' };
  if (content.length > 50000) return { error: 'Isi berita maksimal 50.000 karakter.' };
  if (!author || author.length > 100) return { error: 'Nama penulis wajib diisi (maksimal 100 karakter).' };
  if (!['draft', 'published'].includes(status)) return { error: 'Pilih status draft atau publikasi.' };
  if (status === 'published' && !content) return { error: 'Isi berita wajib diisi sebelum dipublikasikan.' };
  return {
    article: {
      title,
      category,
      excerpt: excerpt || content.replace(/\s+/g, ' ').slice(0, 320),
      content,
      author,
      status,
      is_featured: body.is_featured === true || body.is_featured === 1 ||
        body.is_featured === '1' || body.is_featured === 'true'
    }
  };
}
function getNewsGallery(newsId) {
  return db.prepare(`SELECT id,image_name,sort_order,created_at FROM news_gallery_images
    WHERE news_id=? ORDER BY sort_order,id`).all(newsId);
}
function storedNewsImageName(name) {
  return typeof name === 'string' && /^[0-9a-f-]{36}\.(?:png|jpg|webp)$/i.test(name);
}
async function removeStoredNewsImage(name) {
  if (!storedNewsImageName(name)) return;
  try {
    await fs.promises.unlink(path.join(NEWS_IMAGES_DIR, name));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
function validBirthDate(value) {
  const date = String(value ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date &&
    date <= new Date().toISOString().slice(0, 10);
}
function normalizedEmail(value) {
  return String(value ?? '').trim().toLocaleLowerCase('en-US');
}
function validEmail(value) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}
function validImageUpload(contentType, buffer) {
  if (!Buffer.isBuffer(buffer)) return false;
  if (contentType === 'image/png') {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (contentType === 'image/jpeg') return buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
  if (contentType === 'image/webp') {
    return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  }
  return false;
}
function validTeamAccountName(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 100;
}
function validTeamUsername(value) {
  return value.length >= 3 && value.length <= 254 && /^[\p{L}\p{N}._@+-]+$/u.test(value);
}
function combinedBirthInfo(value, place = '', date = '') {
  const birthInfo = cleanText(value, 160) || [cleanText(place, 100), cleanText(date, 10)].filter(Boolean).join(', ');
  return capitalizeWords(birthInfo, 160);
}
function capitalizeWords(value, max = 200) {
  return cleanText(value, max).toLocaleLowerCase('id-ID')
    .replace(/(^|[\s'-])(\p{L})/gu, (_, separator, letter) => separator + letter.toLocaleUpperCase('id-ID'));
}
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function apiError(res, message, code = 400) {
  return res.status(code).json({ error: message });
}
function clearAppliedRoster(matchId, teamSide) {
  db.prepare('DELETE FROM match_rosters WHERE match_id=? AND team_side=?').run(matchId, teamSide);
  db.prepare('DELETE FROM match_officials WHERE match_id=? AND team_side=?').run(matchId, teamSide);
  db.prepare('DELETE FROM match_roster_sources WHERE match_id=? AND team_side=?').run(matchId, teamSide);
}
function clearAppliedRostersForTeam(teamId) {
  const sources = db.prepare('SELECT match_id,team_side FROM match_roster_sources WHERE event_team_id=?').all(teamId);
  for (const source of sources) clearAppliedRoster(source.match_id, source.team_side);
}
function resolveEventTeamForRegistration(registration) {
  if (registration.event_team_id) {
    return {
      team: db.prepare('SELECT * FROM event_teams WHERE id=? AND event_id=?')
        .get(registration.event_team_id, registration.event_id),
      ambiguous: false
    };
  }
  const candidates = db.prepare(`SELECT * FROM event_teams
    WHERE event_id=? AND team_account_id IS ? AND team_name=? AND logo_name=? AND event_category=?
      AND NOT EXISTS (SELECT 1 FROM participant_registrations linked WHERE linked.event_team_id=event_teams.id)
    ORDER BY id`).all(
    registration.event_id,
    registration.team_account_id,
    registration.team_name,
    registration.logo_name,
    registration.event_category
  );
  if (candidates.length !== 1) return { team: null, ambiguous: candidates.length > 1 };
  db.prepare('UPDATE participant_registrations SET event_team_id=? WHERE id=? AND event_team_id IS NULL')
    .run(candidates[0].id, registration.id);
  return { team: candidates[0], ambiguous: false };
}
function parseCategories(value) {
  try {
    const categories = JSON.parse(value || '[]');
    return Array.isArray(categories) ? categories.filter(category => typeof category === 'string') : [];
  } catch {
    return [];
  }
}
function cleanCategories(value) {
  if (!Array.isArray(value)) return null;
  const categories = [];
  const seen = new Set();
  for (const item of value) {
    const name = cleanText(item, 40);
    if (!name) continue;
    const key = name.toLocaleLowerCase('id-ID');
    if (seen.has(key)) return null;
    seen.add(key);
    categories.push(name);
  }
  return categories.length <= 20 ? categories : null;
}
function parseEventMaxPlayers(value, fallback = 30) {
  const rawValue = value === undefined || value === null ? fallback : value;
  if (typeof rawValue !== 'number' && typeof rawValue !== 'string') return null;
  const normalized = typeof rawValue === 'string' ? rawValue.trim() : rawValue;
  if (typeof normalized === 'string' && !/^\d+$/.test(normalized)) return null;
  const maxPlayers = Number(normalized);
  return Number.isInteger(maxPlayers) && maxPlayers >= 1 && maxPlayers <= 30 ? maxPlayers : null;
}
function parseCategoryBirthYearMinimums(value) {
  try {
    const rules = JSON.parse(value || '{}');
    return rules && typeof rules === 'object' && !Array.isArray(rules) ? rules : {};
  } catch {
    return {};
  }
}
function categoryBirthYearBounds(rawRule) {
  if (Number.isInteger(rawRule)) return { min: rawRule, max: null };
  if (!rawRule || typeof rawRule !== 'object' || Array.isArray(rawRule)) return { min: null, max: null };
  const min = Number.isInteger(rawRule.min) ? rawRule.min : null;
  const max = Number.isInteger(rawRule.max) ? rawRule.max : null;
  return { min, max };
}
function cleanCategoryBirthYearMinimums(categories, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rules = {};
  for (const [name, rawYear] of Object.entries(value)) {
    const category = categories.find(item => item.toLocaleLowerCase('id-ID') === name.toLocaleLowerCase('id-ID'));
    if (!category) return null;
    if (rawYear === '' || rawYear === null || rawYear === undefined) continue;
    if (typeof rawYear === 'number' || typeof rawYear === 'string') {
      if (rawYear === '') continue;
      const year = Number(rawYear);
      if (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear()) return null;
      rules[category] = year;
      continue;
    }
    if (typeof rawYear !== 'object' || Array.isArray(rawYear)) return null;
    const minRaw = rawYear.min;
    const maxRaw = rawYear.max;
    const min = minRaw === '' || minRaw == null ? null : Number(minRaw);
    const max = maxRaw === '' || maxRaw == null ? null : Number(maxRaw);
    if ((min !== null && (!Number.isInteger(min) || min < 1900 || min > new Date().getFullYear())) ||
      (max !== null && (!Number.isInteger(max) || max < 1900 || max > new Date().getFullYear())) ||
      (min !== null && max !== null && min > max)) return null;
    if (min === null && max === null) continue;
    rules[category] = max === null ? min : { min, max };
  }
  return rules;
}
function validEventCategory(eventId, value) {
  const category = cleanText(value, 40);
  if (!eventId) return category ? null : '';
  const event = db.prepare('SELECT categories FROM events WHERE id=?').get(eventId);
  if (!event) return null;
  const match = parseCategories(event.categories).find(item => item.toLocaleLowerCase('id-ID') === category.toLocaleLowerCase('id-ID'));
  return category ? match || null : '';
}
function getCompetitionConfig(eventId, eventCategory) {
  return db.prepare('SELECT * FROM competition_configs WHERE event_id=? AND event_category=?').get(eventId, eventCategory);
}
function unifiedStandings(config) {
  return ['student_24', 'community_shield'].includes(config?.competition_format);
}
function qualificationMode(config) {
  return unifiedStandings(config) ? config.competition_format : config?.qualification_mode;
}
function buildCompetitionStandings(matches, config) {
  return buildGroupStandings(matches, { unified: unifiedStandings(config) });
}
function competitionFormatWarning(config, groups) {
  const teams = groups[0]?.teams || [];
  if (config?.competition_format === 'student_24' &&
      (teams.length !== 24 || teams.some(team => team.played !== 3))) {
    return 'Format Pelajar 24 tim memerlukan tepat 24 tim dan setiap tim harus menyelesaikan 3 pertandingan fase grup.';
  }
  if (config?.competition_format === 'community_shield' && teams.length !== 8) {
    return 'Format Community Shield memerlukan tepat 8 tim dalam satu klasemen liga.';
  }
  return '';
}
function getGroupMatches(eventId, eventCategory) {
  return db.prepare(`SELECT * FROM matches
    WHERE event_id=? AND event_category=? AND phase='group'
    ORDER BY group_name, match_date, match_time, id`).all(eventId, eventCategory);
}
function matchWinner(match) {
  const side = matchWinnerSide(match);
  return side ? match[`${side}_team`] : null;
}
function matchWinnerSide(match) {
  if (!isFinished(match)) return null;
  if (match.home_score > match.away_score) return 'home';
  if (match.away_score > match.home_score) return 'away';
  if (match.home_penalty_score > match.away_penalty_score) return 'home';
  if (match.away_penalty_score > match.home_penalty_score) return 'away';
  return null;
}
function matchLoserSide(match) {
  const winnerSide = matchWinnerSide(match);
  return winnerSide ? winnerSide === 'home' ? 'away' : 'home' : null;
}
function getBracketProgress(eventId, eventCategory) {
  const config = getCompetitionConfig(eventId, eventCategory);
  if (!config) return { generated: false, warning: '' };
  const existing = db.prepare(`SELECT COUNT(*) AS count FROM matches
    WHERE event_id=? AND event_category=? AND generated_bracket=1`).get(eventId, eventCategory).count;
  const groupMatches = getGroupMatches(eventId, eventCategory);
  if (existing) {
    const complete = Boolean(config.group_stage_confirmed) &&
      groupMatches.length > 0 && groupMatches.every(isFinished);
    const formatWarning = complete
      ? competitionFormatWarning(config, buildCompetitionStandings(groupMatches, config))
      : '';
    const changed = syncGeneratedBracket(eventId, eventCategory);
    const warning = formatWarning
      ? `${formatWarning} Peserta bagan dikosongkan dan hasil babak gugur direset.`
      : changed ? 'Peserta bagan berubah; hasil babak gugur yang terdampak telah direset.'
        : complete ? '' : 'Bagan menunggu semua hasil fase grup yang telah dikonfirmasi.';
    return { generated: false, warning };
  }
  if (!config.group_stage_confirmed) {
    return { generated: false, warning: '' };
  }
  if (!groupMatches.length || !groupMatches.every(isFinished)) {
    return { generated: false, warning: 'Konfirmasi tersimpan. Bagan dibuat otomatis setelah semua hasil fase grup lengkap.' };
  }
  const groups = buildCompetitionStandings(groupMatches, config);
  const formatWarning = competitionFormatWarning(config, groups);
  if (formatWarning) return { generated: false, warning: formatWarning };
  const qualifiers = selectQualifiers(groups, qualificationMode(config), config.best_runner_up_count);
  if (qualifiers.length < 2) {
    return { generated: false, warning: 'Bagan belum dibuat: minimal dua tim harus lolos.' };
  }
  if (qualifiers.length > 32) {
    return { generated: false, warning: 'Bagan otomatis mendukung maksimal 32 tim lolos.' };
  }

  const size = bracketSize(qualifiers.length);
  const seedPositions = bracketSeedPositions(size);
  const slots = Array(size).fill(null);
  qualifiers.forEach((qualifier, index) => {
    slots[seedPositions.indexOf(index + 1)] = {
      team: qualifier.team,
      qualifierSeed: index + 1
    };
  });
  const rounds = Math.log2(size);
  const createMatches = db.transaction(() => {
    let participants = slots;
    for (let roundIndex = 0; roundIndex < rounds; roundIndex++) {
      const nextRound = [];
      for (let index = 0; index < participants.length; index += 2) {
        const home = participants[index];
        const away = participants[index + 1];
        if (!home && !away) {
          nextRound.push(null);
          continue;
        }
        if (!home || !away) {
          nextRound.push(home || away);
          continue;
        }
        const position = index / 2 + 1;
        const roundName = competitionRoundName(config.competition_format, qualifiers.length, roundIndex);
        const homeName = home.team || `Pemenang pertandingan ${home.sourceMatchId}`;
        const awayName = away.team || `Pemenang pertandingan ${away.sourceMatchId}`;
        const result = db.prepare(`INSERT INTO matches(
          event_id,match_date,match_time,home_team,away_team,venue,status,round_name,event_category,
          phase,group_name,generated_bracket,bracket_round,bracket_position,
          home_source_match_id,away_source_match_id,home_qualifier_seed,away_qualifier_seed
        ) VALUES(?, '', '', ?, ?, '', 'Terjadwal', ?, ?, 'knockout', '', 1, ?, ?, ?, ?, ?, ?)`)
          .run(eventId, homeName, awayName, roundName, eventCategory, roundIndex + 1, position,
            home.sourceMatchId || null, away.sourceMatchId || null,
            home.qualifierSeed || null, away.qualifierSeed || null);
        const matchId = Number(result.lastInsertRowid);
        nextRound.push({ sourceMatchId: matchId, team: null });
      }
      participants = nextRound;
    }
  });
  createMatches();
  syncGeneratedBracket(eventId, eventCategory);
  return { generated: true, warning: '' };
}
function syncGeneratedBracket(eventId, eventCategory) {
  const groupMatches = getGroupMatches(eventId, eventCategory);
  const config = getCompetitionConfig(eventId, eventCategory);
  const groupStageComplete = Boolean(config?.group_stage_confirmed) &&
    groupMatches.length > 0 && groupMatches.every(isFinished);
  const standings = groupStageComplete && config ? buildCompetitionStandings(groupMatches, config) : [];
  const qualifiers = groupStageComplete && config && !competitionFormatWarning(config, standings)
    ? selectQualifiers(
      standings,
      qualificationMode(config),
      config.best_runner_up_count
    )
    : [];
  const bracketMatches = db.prepare(`SELECT * FROM matches
    WHERE event_id=? AND event_category=? AND generated_bracket=1
    ORDER BY bracket_round, bracket_position, id`).all(eventId, eventCategory);
  const byId = new Map(bracketMatches.map(match => [match.id, match]));
  const update = db.prepare(`UPDATE matches SET home_team=?,away_team=?,home_event_team_id=?,away_event_team_id=?,
    home_logo=?,away_logo=?,
    home_score=?,away_score=?,home_penalty_score=?,away_penalty_score=?,status=? WHERE id=?`);
  let participantsChanged = false;
  for (const match of bracketMatches) {
    const resolve = (side, team) => {
      const sourceId = match[`${side}_source_match_id`];
      if (sourceId) {
        const source = byId.get(sourceId);
        const sourceOutcome = match[`${side}_source_outcome`] === 'loser' ? 'loser' : 'winner';
        const sourceSide = source && (sourceOutcome === 'loser'
          ? matchLoserSide(source) : matchWinnerSide(source));
        return sourceSide
          ? {
            team: source[`${sourceSide}_team`],
            id: source[`${sourceSide}_event_team_id`] ?? null
          }
          : {
            team: `${sourceOutcome === 'loser' ? 'Kalah' : 'Pemenang'} ${source?.round_name || 'pertandingan'} ${source?.bracket_position || ''}`.trim(),
            id: null
          };
      }
      const seed = match[`${side}_qualifier_seed`];
      if (seed) {
        if (!groupStageComplete) return { team: 'Menunggu hasil fase grup', id: null };
        const qualifier = qualifiers[seed - 1];
        const teamCandidates = qualifier
          ? getEventTeamCandidates(eventId, eventCategory, qualifier.team)
          : [];
        return {
          team: qualifier?.team || 'Slot kosong',
          id: teamCandidates.length === 1 ? teamCandidates[0].id : null
        };
      }
      return { team, id: match[`${side}_event_team_id`] ?? null };
    };
    const home = resolve('home', match.home_team);
    const away = resolve('away', match.away_team);
    const homeTeam = home.team;
    const awayTeam = away.team;
    const homeLogo = getEventTeamLogo(eventId, homeTeam, home.id);
    const awayLogo = getEventTeamLogo(eventId, awayTeam, away.id);
    const matchParticipantsChanged = homeTeam !== match.home_team || awayTeam !== match.away_team ||
      home.id !== match.home_event_team_id || away.id !== match.away_event_team_id;
    const matchLogosChanged = homeLogo !== match.home_logo || awayLogo !== match.away_logo;
    if (matchParticipantsChanged || matchLogosChanged) {
      participantsChanged = true;
      update.run(homeTeam, awayTeam, home.id, away.id, homeLogo, awayLogo,
        null, null, null, null, 'Terjadwal', match.id);
      match.home_team = homeTeam;
      match.away_team = awayTeam;
      match.home_event_team_id = home.id;
      match.away_event_team_id = away.id;
      match.home_logo = homeLogo;
      match.away_logo = awayLogo;
      match.home_score = null;
      match.away_score = null;
      match.home_penalty_score = null;
      match.away_penalty_score = null;
      match.status = 'Terjadwal';
    }
  }
  return participantsChanged;
}
function getPublicMatches(eventId = null) {
  const matches = db.prepare(`
    SELECT m.*, e.title AS event_title FROM matches m
    LEFT JOIN events e ON e.id=m.event_id
    ${eventId === null ? '' : 'WHERE m.event_id=?'}
    ORDER BY m.match_date ASC, m.match_time ASC, m.id DESC
  `).all(...(eventId === null ? [] : [eventId]));
  const lineups = db.prepare('SELECT * FROM match_rosters ORDER BY sort_order, id').all();
  const officials = db.prepare('SELECT * FROM match_officials ORDER BY sort_order, id').all();
  const scorers = db.prepare(`SELECT match_id,team_side,player_id,player_name,jersey_number,SUM(goals) AS goals,minute,half,own_goal
    FROM match_scorers GROUP BY match_id,team_side,player_id,player_name,jersey_number,minute,half,own_goal
    ORDER BY player_name COLLATE NOCASE,half,minute`).all();
  const cards = db.prepare(`SELECT match_id,team_side,player_id,player_name,jersey_number,card_type,minute,half
    FROM match_cards ORDER BY player_name COLLATE NOCASE,id`).all();
  const playerPhotos = new Map(db.prepare(`SELECT id,photo_name FROM team_roster_players
    WHERE photo_name IS NOT NULL`).all().map(player => [player.id, player.photo_name]));
  const matchById = new Map(matches.map(match => [match.id, {
    ...match,
    lineups: { home: [], away: [] },
    officials: { home: [], away: [] },
    scorers: { home: [], away: [] },
    cards: { home: [], away: [] },
    man_of_match: match.man_of_match_player_id ? {
      player_id: match.man_of_match_player_id,
      name: match.man_of_match_name,
      number: match.man_of_match_number,
      team: match.man_of_match_team,
      photo: playerPhotos.get(match.man_of_match_player_id) || null
    } : null
  }]));
  for (const player of lineups) {
    const match = matchById.get(player.match_id);
    if (match) match.lineups[player.team_side].push({
      name: player.player_name,
      number: player.jersey_number,
      position: player.position
    });
  }
  for (const official of officials) {
    const match = matchById.get(official.match_id);
    if (match) match.officials[official.team_side].push({
      name: official.official_name,
      role: official.role
    });
  }
  for (const scorer of scorers) {
    const match = matchById.get(scorer.match_id);
    if (match) match.scorers[scorer.team_side].push({
      player_id: scorer.player_id,
      name: scorer.player_name,
      number: scorer.jersey_number > 0 ? scorer.jersey_number : null,
      goals: scorer.goals,
      own_goal: Boolean(scorer.own_goal),
      minute: scorer.minute,
      half: scorer.half
    });
  }
  for (const card of cards) {
    const match = matchById.get(card.match_id);
    if (match) match.cards[card.team_side].push({
      player_id: card.player_id,
      name: card.player_name,
      number: card.jersey_number > 0 ? card.jersey_number : null,
      type: card.card_type,
      minute: card.minute,
      half: card.half
    });
  }
  return [...matchById.values()];
}
function getPublicParticipants(eventId, includeStaffIds = false) {
  const participants = db.prepare(`SELECT id,event_id,team_name AS name,logo_name AS logo,event_category,team_account_id
    FROM event_teams WHERE event_id=? ORDER BY event_category,sort_order,id`).all(eventId);
  const submissions = db.prepare(`SELECT s.id,s.event_team_id FROM team_roster_submissions s
    WHERE s.status='approved' AND s.id=(SELECT MAX(latest.id) FROM team_roster_submissions latest
      WHERE latest.event_team_id=s.event_team_id AND latest.status='approved')`).all();
  const submissionByTeam = new Map(submissions.map(row => [row.event_team_id, row.id]));
  const players = db.prepare(`SELECT submission_id,id,team_account_player_id,player_name,jersey_number,position,
    birth_info,birth_place,birth_date,photo_name
    FROM team_roster_players ORDER BY sort_order,id`).all();
  const staffIdColumn = includeStaffIds ? 'id,team_account_staff_id,' : '';
  const staff = db.prepare(`SELECT submission_id,${staffIdColumn}staff_name,role,position,photo_name
    FROM team_roster_staff ORDER BY sort_order,id`).all();
  const playersBySubmission = new Map();
  const staffBySubmission = new Map();
  for (const player of players) {
    if (!playersBySubmission.has(player.submission_id)) playersBySubmission.set(player.submission_id, []);
    playersBySubmission.get(player.submission_id).push({
      id: player.id, team_account_player_id: player.team_account_player_id, name: player.player_name, number: player.jersey_number,
      position: player.position,
      birth_info: combinedBirthInfo(player.birth_info, player.birth_place, player.birth_date),
      photo: player.photo_name
    });
  }
  for (const official of staff) {
    if (!staffBySubmission.has(official.submission_id)) staffBySubmission.set(official.submission_id, []);
    staffBySubmission.get(official.submission_id).push({
      ...(includeStaffIds ? { id: official.id } : {}),
      ...(includeStaffIds ? { team_account_staff_id: official.team_account_staff_id } : {}),
      name: official.staff_name, role: official.role,
      position: official.position, photo: official.photo_name
    });
  }
  return participants.map(participant => {
    const submissionId = submissionByTeam.get(participant.id);
    const players = (submissionId ? playersBySubmission.get(submissionId) || [] : []).map(player => {
      const accountPlayer = participant.team_account_id && player.team_account_player_id
        ? db.prepare('SELECT verified FROM team_account_players WHERE id=? AND team_account_id=?')
          .get(player.team_account_player_id, participant.team_account_id)
        : null;
      const { team_account_player_id, ...publicPlayer } = player;
      return {
        ...publicPlayer,
        ...(includeStaffIds ? { team_account_player_id } : {}),
        verified: accountPlayer ? Number(accountPlayer.verified) === 1 : false
      };
    });
    return {
      ...participant,
      team_name: participant.name,
      logo_name: participant.logo,
      players,
      staff: submissionId ? staffBySubmission.get(submissionId) || [] : []
    };
  });
}
function publicEvent(event) {
  const participantCount = db.prepare('SELECT COUNT(*) AS count FROM event_teams WHERE event_id=?').get(event.id).count;
  const { registration_token, ...publicDetails } = event;
  return {
    ...publicDetails,
    categories: parseCategories(event.categories),
    category_birth_year_minimums: parseCategoryBirthYearMinimums(event.category_birth_year_minimums),
    participant_count: participantCount
  };
}
function normalizeTeamName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('id-ID');
}
function calculatePlayerAge(birthDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthDate || ''));
  if (!match) return null;
  const birthYear = Number(match[1]);
  const birthMonth = Number(match[2]);
  const birthDay = Number(match[3]);
  const parsedDate = new Date(Date.UTC(birthYear, birthMonth - 1, birthDay));
  if (parsedDate.getUTCFullYear() !== birthYear ||
      parsedDate.getUTCMonth() !== birthMonth - 1 ||
      parsedDate.getUTCDate() !== birthDay) return null;
  const today = new Date();
  const birthdayHasPassed = today.getMonth() + 1 > birthMonth ||
    (today.getMonth() + 1 === birthMonth && today.getDate() >= birthDay);
  const age = today.getFullYear() - birthYear - (birthdayHasPassed ? 0 : 1);
  return age >= 0 ? age : null;
}
function getEventTeamCandidates(eventId, eventCategory, teamName) {
  if (!eventId || !teamName) return [];
  return db.prepare(`SELECT * FROM event_teams WHERE event_id=?
    AND (event_category=? OR event_category='')`).all(eventId, eventCategory)
    .filter(team => normalizeTeamName(team.team_name) === normalizeTeamName(teamName));
}
function backfillMatchEventTeamIds() {
  const matches = db.prepare(`SELECT id,event_id,event_category,home_team,away_team,
    home_event_team_id,away_event_team_id FROM matches WHERE event_id IS NOT NULL`).all();
  const update = db.prepare(`UPDATE matches SET home_event_team_id=COALESCE(home_event_team_id,?),
    away_event_team_id=COALESCE(away_event_team_id,?) WHERE id=?`);
  const source = db.prepare(`SELECT event_team_id FROM match_roster_sources
    WHERE match_id=? AND team_side=?`);
  for (const match of matches) {
    const ids = { home: match.home_event_team_id, away: match.away_event_team_id };
    for (const side of ['home', 'away']) {
      if (ids[side] != null) continue;
      const rosterSource = source.get(match.id, side);
      if (rosterSource && db.prepare('SELECT id FROM event_teams WHERE id=? AND event_id=?')
        .get(rosterSource.event_team_id, match.event_id)) {
        ids[side] = rosterSource.event_team_id;
        continue;
      }
      const candidates = getEventTeamCandidates(
        match.event_id, match.event_category, match[`${side}_team`]
      );
      if (candidates.length === 1) ids[side] = candidates[0].id;
    }
    if (ids.home !== match.home_event_team_id || ids.away !== match.away_event_team_id) {
      update.run(ids.home, ids.away, match.id);
    }
  }
}
function resolveMatchEventTeams(eventId, eventCategory, names, rawTeamIds) {
  const teams = {};
  const ids = {};
  for (const side of ['home', 'away']) {
    const rawId = rawTeamIds[side];
    if (!eventId) {
      if (rawId !== undefined && rawId !== null && rawId !== '') {
        return { error: 'Peserta tim hanya dapat dipilih jika pertandingan terkait dengan event.' };
      }
      teams[side] = null;
      ids[side] = null;
      continue;
    }
    if (rawId === null || rawId === '') {
      teams[side] = null;
      ids[side] = null;
      continue;
    }
    if (rawId !== undefined) {
      const teamId = Number(rawId);
      const team = Number.isInteger(teamId) && teamId > 0
        ? db.prepare('SELECT * FROM event_teams WHERE id=? AND event_id=?').get(teamId, eventId)
        : null;
      if (!team ||
          (team.event_category !== '' && team.event_category !== eventCategory) ||
          normalizeTeamName(team.team_name) !== normalizeTeamName(names[side])) {
        return { error: `Peserta tim ${side === 'home' ? 'home' : 'away'} tidak sesuai dengan nama tim dan kategori.` };
      }
      teams[side] = team;
      ids[side] = team.id;
      continue;
    }
    const candidates = getEventTeamCandidates(eventId, eventCategory, names[side]);
    if (candidates.length > 1) {
      return { error: `Pilih peserta tim ${side === 'home' ? 'home' : 'away'} yang tepat dari daftar event.` };
    }
    teams[side] = candidates[0] || null;
    ids[side] = candidates[0]?.id ?? null;
  }
  return { teams, ids };
}
function getMatchesForEventTeam(teamId) {
  backfillMatchEventTeamIds();
  return db.prepare(`SELECT * FROM matches
    WHERE home_event_team_id=? OR away_event_team_id=?`).all(teamId, teamId);
}
function updateApprovedTeamMatchNames(teamId, oldName, newName) {
  if (normalizeTeamName(oldName) === normalizeTeamName(newName)) return 0;
  backfillMatchEventTeamIds();
  const team = db.prepare('SELECT event_id,event_category FROM event_teams WHERE id=?').get(teamId);
  if (!team) return 0;
  const candidates = getEventTeamCandidates(team.event_id, team.event_category, oldName);
  let unresolvedCount = 0;
  if (candidates.length > 1) {
    const unmatched = db.prepare('SELECT * FROM matches WHERE event_id=?').all(team.event_id);
    for (const match of unmatched) {
      if (getEventTeamCandidates(team.event_id, match.event_category, oldName).length < 2) continue;
      for (const side of ['home', 'away']) {
        if (match[`${side}_event_team_id`] == null &&
            normalizeTeamName(match[`${side}_team`]) === normalizeTeamName(oldName)) unresolvedCount++;
      }
    }
  }
  db.prepare('UPDATE matches SET home_team=? WHERE home_event_team_id=?').run(newName, teamId);
  db.prepare('UPDATE matches SET away_team=? WHERE away_event_team_id=?').run(newName, teamId);
  return unresolvedCount;
}
backfillMatchEventTeamIds();
function getEventTeamLogo(eventId, teamName, teamId = null) {
  if (teamId != null) {
    return db.prepare('SELECT logo_name FROM event_teams WHERE id=? AND event_id=?')
      .get(teamId, eventId)?.logo_name || null;
  }
  if (!eventId || !teamName) return null;
  const normalizedName = normalizeTeamName(teamName);
  return db.prepare('SELECT team_name,logo_name FROM event_teams WHERE event_id=?').all(eventId)
    .find(team => normalizeTeamName(team.team_name) === normalizedName)?.logo_name || null;
}
function getPreviousManualTeamLogo(eventId, eventCategory, teamName) {
  const normalizedName = normalizeTeamName(teamName);
  if (!normalizedName) return null;
  const previousTeams = db.prepare(`SELECT team_name,logo_name FROM (
    SELECT home_team AS team_name,home_logo AS logo_name,match_date,match_time,id FROM matches
      WHERE event_id IS ? AND event_category=? AND home_event_team_id IS NULL AND home_logo IS NOT NULL
    UNION ALL
    SELECT away_team AS team_name,away_logo AS logo_name,match_date,match_time,id FROM matches
      WHERE event_id IS ? AND event_category=? AND away_event_team_id IS NULL AND away_logo IS NOT NULL
  ) ORDER BY match_date DESC,match_time DESC,id DESC`).all(
    eventId, eventCategory, eventId, eventCategory
  );
  return previousTeams.find(team => normalizeTeamName(team.team_name) === normalizedName)?.logo_name || null;
}
function resolveMatchLogo(eventId, eventCategory, teamName, existing, side, eventTeam) {
  if (eventTeam) return eventTeam.logo_name;
  if (existing && existing.event_id === eventId &&
      existing[`${side}_event_team_id`] == null &&
      normalizeTeamName(existing[`${side}_team`]) === normalizeTeamName(teamName)) {
    if (existing[`${side}_logo`]) return existing[`${side}_logo`];
  }
  return getPreviousManualTeamLogo(eventId, eventCategory, teamName);
}
function validateMatchEventPlayer(entry, team, description) {
  const rawPlayerId = entry?.player_id;
  if (rawPlayerId !== undefined && rawPlayerId !== null && rawPlayerId !== '') {
    const playerId = Number(rawPlayerId);
    if (!Number.isInteger(playerId) || playerId < 1) {
      return { error: `Pilih pemain ${description} yang valid.` };
    }
    if (!team) return { error: `Pemain ${description} harus berasal dari peserta event yang dipilih.` };
    const player = db.prepare(`SELECT p.id,p.player_name,p.jersey_number FROM team_roster_players p
      JOIN team_roster_submissions s ON s.id=p.submission_id
      WHERE p.id=? AND s.event_team_id=? AND s.status='approved'
        AND s.id=(SELECT MAX(latest.id) FROM team_roster_submissions latest
          WHERE latest.event_team_id=s.event_team_id AND latest.status='approved')`)
      .get(playerId, team.id);
    return player
      ? { player }
      : { error: `Pemain ${description} harus berasal dari roster terbaru tim tersebut.` };
  }
  const playerName = cleanText(entry?.player_name, 100);
  const rawNumber = entry?.jersey_number;
  const jerseyNumber = rawNumber === '' || rawNumber == null ? 0 : Number(rawNumber);
  if (!playerName || !Number.isInteger(jerseyNumber) || jerseyNumber < 0 || jerseyNumber > 9999) {
    return { error: `Masukkan nama dan nomor punggung yang valid untuk ${description}.` };
  }
  return { player: { id: null, player_name: playerName, jersey_number: jerseyNumber } };
}
function validateMatchScorers(raw, teams, homeScore, awayScore, status) {
  if (raw === undefined) return { scorers: null };
  if (!raw || !Array.isArray(raw.home) || !Array.isArray(raw.away)) {
    return { error: 'Data pencetak gol tidak valid.' };
  }
  const scorers = [];
  const creditedGoals = { home: 0, away: 0 };
  const hasRosterBySide = {};
  for (const side of ['home', 'away']) {
    const entries = raw[side];
    if (entries.length > 99) return { error: 'Maksimal 99 catatan gol per tim.' };
    const team = teams[side];
    hasRosterBySide[side] = team && Boolean(db.prepare(`SELECT 1 FROM team_roster_submissions
      WHERE event_team_id=? AND status='approved' LIMIT 1`).get(team.id));
    for (const entry of entries) {
      const goals = Number(entry?.goals);
      const ownGoal = entry?.own_goal === true;
      const minute = entry?.minute === '' || entry?.minute == null ? null : Number(entry.minute);
      const half = entry?.half === 'second' ? 'second' : entry?.half === 'first' || entry?.half == null ? 'first' : null;
      if (!Number.isInteger(goals) || goals < 1 || goals > 99) {
        return { error: `Pilih pemain dan jumlah gol yang valid untuk tim ${side === 'home' ? 'home' : 'away'}.` };
      }
      if (entry?.own_goal !== undefined && typeof entry.own_goal !== 'boolean') {
        return { error: 'Status gol bunuh diri tidak valid.' };
      }
      if (!half) return { error: 'Pilih babak pertama atau babak kedua untuk setiap gol.' };
      if (minute !== null && (!Number.isInteger(minute) || minute < 0 || minute > 999)) {
        return { error: 'Menit gol harus berupa angka antara 0 dan 999.' };
      }
      const validatedPlayer = validateMatchEventPlayer(entry, team, 'pencetak gol');
      if (validatedPlayer.error) return validatedPlayer;
      const player = validatedPlayer.player;
      scorers.push({ side, ...player, goals, own_goal: ownGoal, minute, half });
      const creditedSide = ownGoal ? (side === 'home' ? 'away' : 'home') : side;
      creditedGoals[creditedSide] += goals;
    }
    if (entries.length && status !== 'Selesai') {
      return { error: 'Pencetak gol hanya dapat dicatat pada pertandingan yang sudah selesai.' };
    }
  }
  if (status === 'Selesai') {
    for (const side of ['home', 'away']) {
      const matchScore = side === 'home' ? homeScore : awayScore;
      const opponentSide = side === 'home' ? 'away' : 'home';
      const hasOwnGoalCredited = raw[opponentSide].some(entry => entry?.own_goal === true);
      if ((raw[side].length || hasOwnGoalCredited || (hasRosterBySide[side] && matchScore > 0)) &&
          creditedGoals[side] !== matchScore) {
        return { error: 'Jumlah gol pencetak gol harus sama dengan skor akhir setiap tim.' };
      }
    }
  }
  return { scorers };
}
function saveMatchScorers(matchId, scorers) {
  if (scorers === null) return;
  const save = db.transaction(() => {
    db.prepare('DELETE FROM match_scorers WHERE match_id=?').run(matchId);
    const insert = db.prepare(`INSERT INTO match_scorers(
      match_id,team_side,player_id,player_name,jersey_number,goals,own_goal,minute,half
    ) VALUES(?,?,?,?,?,?,?,?,?)`);
    scorers.forEach(scorer => insert.run(
      matchId, scorer.side, scorer.id, scorer.player_name, scorer.jersey_number,
      scorer.goals, scorer.own_goal ? 1 : 0, scorer.minute, scorer.half
    ));
  });
  save();
}
function validateMatchCards(raw, teams, status) {
  if (raw === undefined) return { cards: null };
  if (!raw || !Array.isArray(raw.home) || !Array.isArray(raw.away)) {
    return { error: 'Data kartu pemain tidak valid.' };
  }
  const cards = [];
  for (const side of ['home', 'away']) {
    const entries = raw[side];
    if (entries.length > 20) return { error: 'Maksimal 20 kartu per tim.' };
    if (entries.length && status !== 'Selesai') {
      return { error: 'Kartu hanya dapat dicatat pada pertandingan yang sudah selesai.' };
    }
    const team = teams[side];
    for (const entry of entries) {
      const cardType = entry?.type;
      const minute = entry?.minute === '' || entry?.minute == null ? null : Number(entry.minute);
      const half = entry?.half === 'second' ? 'second' : entry?.half === 'first' || entry?.half == null ? 'first' : null;
      if (!['yellow', 'red'].includes(cardType)) {
        return { error: 'Pilih pemain dan jenis kartu yang valid.' };
      }
      if (!half) return { error: 'Pilih babak pertama atau babak kedua untuk setiap kartu.' };
      if (minute !== null && (!Number.isInteger(minute) || minute < 0 || minute > 999)) {
        return { error: 'Menit kartu harus berupa angka antara 0 dan 999.' };
      }
      const validatedPlayer = validateMatchEventPlayer(entry, team, 'penerima kartu');
      if (validatedPlayer.error) return validatedPlayer;
      const player = validatedPlayer.player;
      cards.push({ side, ...player, card_type: cardType, minute, half });
    }
  }
  return { cards };
}
function saveMatchCards(matchId, cards) {
  if (cards === null) return;
  const save = db.transaction(() => {
    db.prepare('DELETE FROM match_cards WHERE match_id=?').run(matchId);
    const insert = db.prepare(`INSERT INTO match_cards(
      match_id,team_side,player_id,player_name,jersey_number,card_type,minute,half
    ) VALUES(?,?,?,?,?,?,?,?)`);
    cards.forEach(card => insert.run(
      matchId, card.side, card.id, card.player_name, card.jersey_number,
      card.card_type, card.minute, card.half
    ));
  });
  save();
}
function validateManOfMatch(rawPlayerId, teams, status) {
  if (rawPlayerId === '' || rawPlayerId == null) return { player: null };
  if (status !== 'Selesai') return { error: 'Man of the Match hanya dapat dipilih untuk pertandingan selesai.' };
  const playerId = Number(rawPlayerId);
  if (!Number.isInteger(playerId) || playerId < 1) {
    return { error: 'Pilih pemain Man of the Match dari roster peserta event.' };
  }
  for (const side of ['home', 'away']) {
    const team = teams[side];
    if (!team) continue;
    const player = db.prepare(`SELECT p.id,p.player_name,p.jersey_number FROM team_roster_players p
      JOIN team_roster_submissions s ON s.id=p.submission_id
      WHERE p.id=? AND s.event_team_id=? AND s.status='approved'
        AND s.id=(SELECT MAX(latest.id) FROM team_roster_submissions latest
          WHERE latest.event_team_id=s.event_team_id AND latest.status='approved')`)
      .get(playerId, team.id);
    if (player) return { player: { ...player, team: team.team_name } };
  }
  return { error: 'Pemain Man of the Match harus berasal dari roster terbaru salah satu tim.' };
}
app.get('/api/public', (req, res) => {
  const events = db.prepare(`SELECT * FROM events ORDER BY start_date ASC, id DESC`).all().map(publicEvent);
  const matches = getPublicMatches();
  const settings = Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(x => [x.key, x.value]));
  const sponsors = db.prepare('SELECT id,name,role,logo_name,link_url FROM sponsors ORDER BY id').all();
  const news = db.prepare(`SELECT id,title,slug,category,thumbnail,excerpt,author,views,published_at,is_featured
    FROM news_articles WHERE status='published'
    ORDER BY is_featured DESC,published_at DESC,id DESC LIMIT 4`).all();
  res.json({ events, matches, settings, sponsors, news });
});
app.get('/api/public/events/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID event tidak valid.');
  const event = db.prepare('SELECT * FROM events WHERE id=?').get(id);
  if (!event) return apiError(res, 'Event tidak ditemukan.', 404);
  res.set('Cache-Control', 'no-store');
  const participants = getPublicParticipants(id);
  const matches = getPublicMatches(id);
  const standings = Object.fromEntries(parseCategories(event.categories)
    .filter(category => getCompetitionConfig(id, category)?.standings_status === 'published')
    .map(category => [
      category,
      buildGroupStandings(matches.filter(match =>
        match.event_category === category && (match.phase === 'group' || match.phase === 'league')
      ), { unified: true })
    ]));
  const isStudentSeries = IFLPlayoff.normalizeName(event.title).includes('iflstudentseries7');
  const leaderboard = Object.fromEntries(parseCategories(event.categories).map(category => {
    const rows = db.prepare(`SELECT ms.player_name AS name,NULLIF(ms.jersey_number,0) AS number,
      MAX(COALESCE(et.team_name,CASE ms.team_side WHEN 'home' THEN m.home_team ELSE m.away_team END)) AS team,
      MAX(COALESCE(et.logo_name,CASE ms.team_side WHEN 'home' THEN m.home_logo ELSE m.away_logo END)) AS team_logo,
      p.photo_name AS photo,SUM(CASE WHEN ms.own_goal=0 THEN ms.goals ELSE 0 END) AS goals
      FROM match_scorers ms
      JOIN matches m ON m.id=ms.match_id
      LEFT JOIN team_roster_players p ON p.id=ms.player_id
      LEFT JOIN event_teams et ON et.id=CASE ms.team_side
        WHEN 'home' THEN m.home_event_team_id ELSE m.away_event_team_id END
      WHERE m.event_id=? AND m.event_category=? AND m.status='Selesai'
        AND (
          (?=0 AND m.phase IN ('league','knockout'))
          OR (?=1 AND m.phase='knockout' AND m.round_name COLLATE NOCASE IN (
            'Babak 16 Besar','Perempat Final','Semifinal','Final'
          ))
        )
      GROUP BY ms.player_name,ms.jersey_number,
        LOWER(TRIM(COALESCE(et.team_name,CASE ms.team_side WHEN 'home' THEN m.home_team ELSE m.away_team END))),p.photo_name
      HAVING SUM(CASE WHEN ms.own_goal=0 THEN ms.goals ELSE 0 END)>0
      ORDER BY goals DESC,name COLLATE NOCASE,team COLLATE NOCASE`).all(
        id, category, Number(isStudentSeries), Number(isStudentSeries)
      );
    return [category, rows.map(row => ({ ...row, event_category: category }))];
  }));
  res.json({ event: publicEvent(event), matches, participants, standings, leaderboard });
});
app.get('/api/public/news', (req, res) => {
  const category = cleanText(req.query.category, 60);
  const search = cleanText(req.query.search, 100);
  const page = req.query.page === undefined ? 1 : Number(req.query.page);
  const perPage = req.query.per_page === undefined ? 9 : Number(req.query.per_page);
  if (category && !NEWS_CATEGORIES.includes(category)) return apiError(res, 'Kategori berita tidak valid.');
  if (!Number.isInteger(page) || page < 1 || page > 10000) return apiError(res, 'Nomor halaman berita tidak valid.');
  if (!Number.isInteger(perPage) || perPage < 1 || perPage > 24) return apiError(res, 'Jumlah berita per halaman tidak valid.');
  const conditions = ["status='published'"];
  const values = [];
  if (category) {
    conditions.push('category=?');
    values.push(category);
  }
  if (search) {
    conditions.push('(title LIKE ? OR excerpt LIKE ? OR content LIKE ?)');
    const pattern = `%${search}%`;
    values.push(pattern, pattern, pattern);
  }
  const where = conditions.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) AS count FROM news_articles WHERE ${where}`).get(...values).count;
  const articles = db.prepare(`SELECT id,title,slug,category,thumbnail,excerpt,author,views,
    created_at,updated_at,published_at,is_featured FROM news_articles
    WHERE ${where} ORDER BY published_at DESC,id DESC LIMIT ? OFFSET ?`)
    .all(...values, perPage, (page - 1) * perPage);
  const featured = db.prepare(`SELECT id,title,slug,category,thumbnail,excerpt,author,views,
    created_at,published_at,is_featured FROM news_articles
    WHERE status='published' AND is_featured=1 ORDER BY published_at DESC,id DESC LIMIT 1`).get() || null;
  const popular = db.prepare(`SELECT id,title,slug,category,thumbnail,excerpt,author,views,
    created_at,published_at,is_featured FROM news_articles
    WHERE status='published' ORDER BY views DESC,published_at DESC,id DESC LIMIT 5`).all();
  res.set('Cache-Control', 'no-store');
  res.json({
    articles,
    featured,
    popular,
    categories: NEWS_CATEGORIES,
    page,
    per_page: perPage,
    total,
    total_pages: Math.ceil(total / perPage)
  });
});
app.get('/api/public/news/:slug', (req, res) => {
  const slug = String(req.params.slug || '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return apiError(res, 'Berita tidak ditemukan.', 404);
  const increment = db.prepare(`UPDATE news_articles SET views=views+1
    WHERE slug=? AND status='published'`).run(slug);
  if (!increment.changes) return apiError(res, 'Berita tidak ditemukan.', 404);
  const article = db.prepare(`SELECT id,title,slug,category,thumbnail,excerpt,content,author,
    status,is_featured,views,created_at,updated_at,published_at FROM news_articles
    WHERE slug=? AND status='published'`).get(slug);
  const related = db.prepare(`SELECT id,title,slug,category,thumbnail,excerpt,author,views,published_at
    FROM news_articles WHERE status='published' AND id<>?
    ORDER BY (category=?) DESC,published_at DESC,id DESC LIMIT 4`).all(article.id, article.category);
  res.set('Cache-Control', 'no-store');
  res.json({ article: { ...article, gallery: getNewsGallery(article.id) }, related });
});
app.get('/api/admin/news', requireAdmin, (req, res) => {
  const articles = db.prepare(`SELECT id,title,slug,category,thumbnail,excerpt,content,author,status,
    is_featured,views,created_at,updated_at,published_at FROM news_articles
    ORDER BY updated_at DESC,id DESC`).all().map(article => ({
    ...article,
    gallery: getNewsGallery(article.id)
  }));
  res.json({ articles, categories: NEWS_CATEGORIES });
});
app.post('/api/admin/news', requireAdmin, (req, res) => {
  const parsed = normalizeNewsInput(req.body, null, req.session.username || 'Admin IFL');
  if (parsed.error) return apiError(res, parsed.error);
  const article = parsed.article;
  const saved = db.transaction(() => {
    if (article.is_featured) db.prepare('UPDATE news_articles SET is_featured=0 WHERE is_featured=1').run();
    return db.prepare(`INSERT INTO news_articles(
      title,slug,category,excerpt,content,author,status,is_featured,published_at
    ) VALUES(?,?,?,?,?,?,?,?,CASE WHEN ?='published' THEN CURRENT_TIMESTAMP ELSE NULL END)`)
      .run(article.title, uniqueNewsSlug(article.title), article.category, article.excerpt,
        article.content, article.author, article.status, article.is_featured ? 1 : 0, article.status);
  })();
  const id = Number(saved.lastInsertRowid);
  const created = db.prepare('SELECT slug FROM news_articles WHERE id=?').get(id);
  res.status(201).json({ ok: true, id, slug: created.slug });
});
app.put('/api/admin/news/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID berita tidak valid.');
  const existing = db.prepare('SELECT * FROM news_articles WHERE id=?').get(id);
  if (!existing) return apiError(res, 'Berita tidak ditemukan.', 404);
  const parsed = normalizeNewsInput(req.body, existing, req.session.username || 'Admin IFL');
  if (parsed.error) return apiError(res, parsed.error);
  const article = parsed.article;
  db.transaction(() => {
    if (article.is_featured) db.prepare('UPDATE news_articles SET is_featured=0 WHERE id<>?').run(id);
    db.prepare(`UPDATE news_articles SET title=?,category=?,excerpt=?,content=?,author=?,status=?,
      is_featured=?,updated_at=CURRENT_TIMESTAMP,
      published_at=CASE WHEN ?='published' THEN COALESCE(published_at,CURRENT_TIMESTAMP) ELSE NULL END
      WHERE id=?`).run(article.title, article.category, article.excerpt, article.content,
      article.author, article.status, article.is_featured ? 1 : 0, article.status, id);
  })();
  res.json({ ok: true });
});
app.get('/api/public/registrations/:token', requireLinkRegistration, (req, res) => {
  const token = String(req.params.token || '');
  if (!/^[a-f0-9]{48}$/.test(token)) return apiError(res, 'Link pendaftaran tidak valid.', 404);
  const event = db.prepare('SELECT id,title,start_date,end_date,location,categories,max_players_per_team FROM events WHERE registration_token=?').get(token);
  if (!event) return apiError(res, 'Link pendaftaran tidak aktif atau sudah diganti.', 404);
  res.json({ event: { ...event, categories: parseCategories(event.categories) } });
});
app.post('/api/public/registrations/:token', requireLinkRegistration, participantRegistrationLimiter, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '1mb'
}), async (req, res, next) => {
  const token = String(req.params.token || '');
  if (!/^[a-f0-9]{48}$/.test(token)) return apiError(res, 'Link pendaftaran tidak valid.', 404);
  const event = db.prepare('SELECT id FROM events WHERE registration_token=?').get(token);
  if (!event) return apiError(res, 'Link pendaftaran tidak aktif atau sudah diganti.', 404);
  const eventDetails = db.prepare('SELECT categories FROM events WHERE id=?').get(event.id);
  const allowedCategories = parseCategories(eventDetails.categories);
  const eventCategory = req.query.event_category
    ? validEventCategory(event.id, req.query.event_category)
    : req.query.require_roster === '1' ? '' : allowedCategories[0] || '';
  if (!eventCategory || !allowedCategories.includes(eventCategory)) {
    return apiError(res, 'Kategori event wajib dipilih.');
  }
  const rawName = cleanText(req.query.team_name, 100);
  const name = capitalizeWords(rawName, 100);
  if (!rawName || rawName !== String(req.query.team_name || '').trim()) {
    return apiError(res, 'Nama tim wajib diisi dan maksimal 100 karakter.');
  }
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return apiError(res, 'Logo tim wajib diunggah.');
  const image = logoContentTypes.get(req.get('content-type'));
  if (!image || !image.signature(req.body)) return apiError(res, 'File logo tidak valid. Gunakan PNG, JPG, atau WEBP.');

  const teamCount = db.prepare(`SELECT
    (SELECT COUNT(*) FROM event_teams WHERE event_id=?) +
    (SELECT COUNT(*) FROM participant_registrations WHERE event_id=? AND status='pending') AS count`).get(event.id, event.id).count;
  if (teamCount >= 200) return apiError(res, 'Pendaftaran event ini sudah mencapai batas 200 tim.', 409);

  const filename = `${randomUUID()}.${image.extension}`;
  try {
    await fs.promises.writeFile(path.join(TEAM_LOGOS_DIR, filename), req.body, { flag: 'wx' });
    const currentCount = db.prepare(`SELECT
      (SELECT COUNT(*) FROM event_teams WHERE event_id=?) +
      (SELECT COUNT(*) FROM participant_registrations WHERE event_id=? AND status='pending') AS count`).get(event.id, event.id).count;
    if (currentCount >= 200) {
      await removeStoredLogo(filename);
      return apiError(res, 'Pendaftaran event ini sudah mencapai batas 200 tim.', 409);
    }
    const registration = db.prepare(`INSERT INTO participant_registrations(
      event_id,team_name,logo_name,event_category,roster_required
    ) VALUES(?,?,?,?,?)`).run(event.id, name, filename, eventCategory, req.query.require_roster === '1' ? 1 : 0);
    return res.status(201).json({
      ok: true,
      registration_id: Number(registration.lastInsertRowid),
      message: 'Pendaftaran terkirim dan menunggu persetujuan panitia.'
    });
  } catch (error) {
    try { await removeStoredLogo(filename); }
    catch (cleanupError) { console.error('Gagal membersihkan logo pendaftaran yang tidak tersimpan:', cleanupError); }
    return next(error);
  }
});
app.put('/api/public/registrations/:token/:registrationId/photos/:kind/:index', requireLinkRegistration, rosterPhotoLimiter, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '1mb'
}), async (req, res, next) => {
  const token = String(req.params.token || '');
  const registrationId = Number(req.params.registrationId);
  const index = Number(req.params.index);
  const kind = req.params.kind;
  if (!/^[a-f0-9]{48}$/.test(token) || !Number.isInteger(registrationId) ||
      !Number.isInteger(index) || index < 0 || index > 39 ||
      !['player', 'staff'].includes(kind)) return apiError(res, 'Data foto roster tidak valid.');
  const registration = db.prepare(`SELECT r.id FROM participant_registrations r
    JOIN events e ON e.id=r.event_id WHERE r.id=? AND e.registration_token=? AND r.status='pending'`)
    .get(registrationId, token);
  if (!registration) return apiError(res, 'Pendaftaran tidak ditemukan atau sudah ditinjau.', 404);
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return apiError(res, 'Pilih foto PNG, JPG, atau WEBP.');
  const image = logoContentTypes.get(req.get('content-type'));
  if (!image || !image.signature(req.body)) return apiError(res, 'File foto tidak valid. Gunakan PNG, JPG, atau WEBP.');
  const memberKey = `${kind}:${index}`;
  const filename = `${randomUUID()}.${image.extension}`;
  try {
    await fs.promises.writeFile(path.join(TEAM_LOGOS_DIR, filename), req.body, { flag: 'wx' });
    const previous = db.prepare(`SELECT photo_name FROM participant_roster_photos
      WHERE registration_id=? AND member_key=?`).get(registrationId, memberKey);
    db.transaction(() => {
      db.prepare('DELETE FROM participant_roster_intakes WHERE registration_id=?').run(registrationId);
      db.prepare(`INSERT INTO participant_roster_photos(registration_id,member_key,photo_name)
        VALUES(?,?,?) ON CONFLICT(registration_id,member_key) DO UPDATE SET photo_name=excluded.photo_name`)
        .run(registrationId, memberKey, filename);
    })();
    if (previous) await removeStoredLogo(previous.photo_name);
  } catch (error) {
    try { await removeStoredLogo(filename); }
    catch (cleanupError) { console.error('Gagal membersihkan foto roster yang tidak tersimpan:', cleanupError); }
    return next(error);
  }
  res.json({ ok: true, photo_name: filename });
});
app.put('/api/public/registrations/:token/:registrationId/roster', requireLinkRegistration, (req, res) => {
  const token = String(req.params.token || '');
  const registrationId = Number(req.params.registrationId);
  if (!/^[a-f0-9]{48}$/.test(token) || !Number.isInteger(registrationId) || registrationId < 1) {
    return apiError(res, 'Data pendaftaran roster tidak valid.');
  }
  const registration = db.prepare(`SELECT r.* FROM participant_registrations r
    JOIN events e ON e.id=r.event_id WHERE r.id=? AND e.registration_token=? AND r.status='pending'`)
    .get(registrationId, token);
  if (!registration) return apiError(res, 'Pendaftaran tidak ditemukan atau sudah ditinjau.', 404);
  const players = req.body?.players;
  const staff = req.body?.staff;
  const category = validEventCategory(registration.event_id, req.body?.event_category);
  const maxPlayersPerTeam = db.prepare('SELECT max_players_per_team FROM events WHERE id=?')
    .get(registration.event_id)?.max_players_per_team ?? 30;
  if (!category || category !== registration.event_category || !Array.isArray(players) ||
      players.length < 1 || players.length > maxPlayersPerTeam || !Array.isArray(staff) || staff.length < 1 || staff.length > 2) {
    return apiError(res, `Kategori, 1–${maxPlayersPerTeam} pemain, dan 1–2 pelatih/ofisial wajib diisi.`);
  }
  for (const [index, player] of players.entries()) {
    const name = capitalizeWords(player?.name, 100);
    const position = capitalizeWords(player?.position, 60);
    const birthInfo = combinedBirthInfo(
      player?.birth_info,
      capitalizeWords(player?.birth_place, 100),
      cleanText(player?.birth_date, 10)
    );
    const number = Number(player?.number);
    if (!name || !Number.isInteger(number) || number < 0 || number > 9999 || !position ||
        !birthInfo) {
      return apiError(res, `Data pemain ke-${index + 1} belum lengkap atau tidak valid.`);
    }
  }
  for (const [index, member] of staff.entries()) {
    const name = capitalizeWords(member?.name, 100);
    const roleValue = cleanText(member?.role, 20).toLocaleLowerCase('id-ID');
    const role = roleValue === 'pelatih' ? 'Pelatih' : roleValue === 'ofisial' ? 'Ofisial' : '';
    const position = capitalizeWords(member?.position, 60);
    if (!name || !role || !position) {
      return apiError(res, `Data pelatih/ofisial ke-${index + 1} belum lengkap atau tidak valid.`);
    }
  }
  const uploadedPhotos = new Map(db.prepare(`SELECT member_key,photo_name FROM participant_roster_photos
    WHERE registration_id=?`).all(registrationId).map(photo => [photo.member_key, photo.photo_name]));
  const intakePlayers = [];
  for (const [index, player] of players.entries()) {
    const photo = uploadedPhotos.get(`player:${index}`);
    if (!photo) return apiError(res, `Foto pemain ke-${index + 1} wajib diunggah.`);
    intakePlayers.push({
      name: capitalizeWords(player.name, 100), number: Number(player.number),
      position: capitalizeWords(player.position, 60),
      birth_info: combinedBirthInfo(
        player.birth_info,
        capitalizeWords(player.birth_place, 100),
        cleanText(player.birth_date, 10)
      ),
      photo
    });
  }
  const intakeStaff = [];
  for (const [index, member] of staff.entries()) {
    const photo = uploadedPhotos.get(`staff:${index}`);
    if (!photo) return apiError(res, `Foto pelatih/ofisial ke-${index + 1} wajib diunggah.`);
    intakeStaff.push({
      name: capitalizeWords(member.name, 100), role: capitalizeWords(member.role, 20),
      position: capitalizeWords(member.position, 60), photo
    });
  }
  db.prepare(`INSERT INTO participant_roster_intakes(registration_id,players_json,staff_json)
    VALUES(?,?,?) ON CONFLICT(registration_id) DO UPDATE SET
    players_json=excluded.players_json,staff_json=excluded.staff_json`)
    .run(registrationId, JSON.stringify(intakePlayers), JSON.stringify(intakeStaff));
  res.json({ ok: true });
});

app.post('/api/login', loginLimiter, (req, res, next) => {
  const username = cleanText(req.body.username, 80);
  const password = String(req.body.password ?? '');
  const admin = db.prepare('SELECT * FROM admins WHERE username=?').get(username);
  if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
    return apiError(res, 'Username atau password salah.', 401);
  }
  req.session.regenerate(err => {
    if (err) return next(err);
    req.session.adminId = admin.id;
    req.session.username = admin.username;
    req.session.save(err2 => {
      if (err2) return next(err2);
      res.json({ ok: true, username: admin.username });
    });
  });
});
app.get('/api/session', (req, res) => {
  res.json({ authenticated: Boolean(req.session.adminId), username: req.session.username || '' });
});
app.post('/api/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('ifl.sid', { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' });
    res.json({ ok: true });
  });
});

function getVoterBalance(voterId) {
  return db.prepare('SELECT COALESCE(SUM(delta_points),0) AS balance FROM voting_wallet_transactions WHERE voter_id=?')
    .get(voterId).balance;
}
async function requestMidtrans(pathname, options = {}) {
  const response = await fetch(`${MIDTRANS_API_BASE_URL}${pathname}`, {
    ...options,
    headers: {
      Authorization: `Basic ${Buffer.from(`${MIDTRANS_SERVER_KEY}:`).toString('base64')}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(15000)
  });
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`Midtrans mengembalikan respons yang tidak valid (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    throw new Error(payload.status_message || `Midtrans menolak permintaan (HTTP ${response.status}).`);
  }
  return payload;
}
function validMidtransQrUrl(value) {
  try {
    const url = new URL(value);
    const localTestUrl = process.env.NODE_ENV === 'test' &&
      MIDTRANS_API_BASE_URL.startsWith('http://127.0.0.1:');
    return url.origin === MIDTRANS_API_BASE_URL &&
      (url.protocol === 'https:' || (localTestUrl && url.protocol === 'http:')) &&
      !url.username && !url.password &&
      /^\/v[24]\/qris\/[A-Za-z0-9_-]+\/qr-code$/.test(url.pathname);
  } catch {
    return false;
  }
}
function midtransSignatureMatches(notification) {
  if (!MIDTRANS_SIGNATURE_KEY || typeof notification.signature_key !== 'string') return false;
  const expected = createHash('sha512')
    .update(`${notification.order_id}${notification.status_code}${notification.gross_amount}${MIDTRANS_SIGNATURE_KEY}`)
    .digest();
  const received = Buffer.from(notification.signature_key, 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}
function applyMidtransNotification(payment, notification) {
  return db.transaction(() => {
    const current = db.prepare(`SELECT id,status,provider_transaction_id
      FROM voting_payments WHERE id=?`).get(payment.id);
    if (!current) return { error: 'Transaksi tidak ditemukan.', status: 404 };
    if (current.provider_transaction_id && current.provider_transaction_id !== notification.transaction_id) {
      return { error: 'ID transaksi Midtrans tidak cocok.', status: 409 };
    }

    const transactionStatus = String(notification.transaction_status || '').toLowerCase();
    const isPaid = notification.status_code === '200' &&
      ['settlement', 'capture'].includes(transactionStatus) &&
      String(notification.fraud_status || '').toLowerCase() === 'accept';
    const isRejected = ['expire', 'deny', 'cancel', 'failure'].includes(transactionStatus);

    if (isPaid && current.status !== 'approved') {
      const updated = db.prepare(`UPDATE voting_payments
        SET status='approved',provider_status=?,provider_transaction_id=?
        WHERE id=? AND status!='approved'`).run(
        transactionStatus, notification.transaction_id, payment.id
      );
      if (updated.changes) {
        db.prepare(`INSERT INTO voting_wallet_transactions(voter_id,delta_points,payment_id,description)
          VALUES(?,?,?,?)`).run(
          payment.voter_id,
          payment.points,
          payment.id,
          `Voucher voting Rp${payment.amount}`
        );
      }
    } else if (isRejected) {
      db.prepare(`UPDATE voting_payments SET status='rejected',provider_status=?
        WHERE id=? AND status='pending'`).run(transactionStatus, payment.id);
    } else {
      db.prepare(`UPDATE voting_payments SET provider_status=? WHERE id=? AND status='pending'`)
        .run(transactionStatus || 'pending', payment.id);
    }

    const result = db.prepare('SELECT status FROM voting_payments WHERE id=?').get(payment.id);
    return { ok: true, status: result.status };
  }).immediate();
}
function votingImageName(name) {
  return typeof name === 'string' && /^[0-9a-f-]{36}\.(?:png|jpg|webp)$/i.test(name);
}
function votingImageExtension(contentType) {
  return { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[contentType] || null;
}
function saveVoterSession(req, voterId, next, res, payload, status = 200) {
  req.session.regenerate(error => {
    if (error) return next(error);
    req.session.voterId = voterId;
    const voter = db.prepare('SELECT auth_version FROM voter_accounts WHERE id=?').get(voterId);
    req.session.voterAuthVersion = voter?.auth_version || 1;
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      res.status(status).json(payload);
    });
  });
}
app.get('/api/voting/session', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!req.session.voterId) return res.json({ authenticated: false });
  const voter = db.prepare('SELECT id,name,email,whatsapp,auth_version FROM voter_accounts WHERE id=?').get(req.session.voterId);
  if (!voter) return res.json({ authenticated: false });
  if (req.session.voterAuthVersion !== voter.auth_version) {
    delete req.session.voterId;
    delete req.session.voterAuthVersion;
    return res.json({ authenticated: false });
  }
  res.json({ authenticated: true, voter: { ...voter, balance: getVoterBalance(voter.id) } });
});
app.post('/api/voting/register', loginLimiter, (req, res, next) => {
  const name = cleanText(req.body?.name, 100);
  const email = normalizedEmail(req.body?.email);
  const whatsapp = cleanText(req.body?.whatsapp, 30);
  const password = String(req.body?.password ?? '');
  const digits = whatsapp.replace(/\D/g, '');
  if (name.length < 2 || !validEmail(email) || digits.length < 8 || digits.length > 15 ||
      password.length < 8 || password.length > 200) {
    return apiError(res, 'Isi nama (minimal 2 karakter), email valid, WhatsApp aktif, dan password 8–200 karakter.');
  }
  try {
    const result = db.prepare(`INSERT INTO voter_accounts(name,email,whatsapp,password_hash)
      VALUES(?,?,?,?)`).run(name, email, whatsapp, bcrypt.hashSync(password, 12));
    saveVoterSession(req, Number(result.lastInsertRowid), next, res, {
      ok: true,
      voter: { id: Number(result.lastInsertRowid), name, email, whatsapp, balance: 0 }
    }, 201);
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return apiError(res, 'Email sudah terdaftar.', 409);
    return next(error);
  }
});
app.post('/api/voting/login', loginLimiter, (req, res, next) => {
  const email = normalizedEmail(req.body?.email);
  const password = String(req.body?.password ?? '');
  const voter = db.prepare('SELECT id,name,email,whatsapp,password_hash,auth_version FROM voter_accounts WHERE email=?').get(email);
  if (!voter || !bcrypt.compareSync(password, voter.password_hash)) {
    return apiError(res, 'Email atau password salah.', 401);
  }
  saveVoterSession(req, voter.id, next, res, {
    ok: true,
    voter: { id: voter.id, name: voter.name, email: voter.email, whatsapp: voter.whatsapp }
  });
});
app.post('/api/voting/forgot-password', passwordResetRequestLimiter, async (req, res, next) => {
  const email = normalizedEmail(req.body?.email);
  if (!validEmail(email)) return apiError(res, 'Masukkan email yang valid.');
  const delivery = passwordResetDelivery();
  if (!delivery) {
    return apiError(res, 'Fitur reset password belum dikonfigurasi. Admin perlu mengatur SMTP dan APP_BASE_URL.', 503);
  }
  const voter = db.prepare('SELECT id,name FROM voter_accounts WHERE email=?').get(email);
  if (!voter) {
    return res.status(202).json({ message: 'Jika email terdaftar, link reset akan dikirim ke email tersebut.' });
  }
  const token = randomBytes(32).toString('hex');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const expiresAt = Date.now() + 60 * 60 * 1000;
  const resetUrl = new URL(`/voting?reset=${token}`, delivery.baseUrl).toString();
  try {
    db.transaction(() => {
      db.prepare('DELETE FROM voter_password_resets WHERE voter_account_id=?').run(voter.id);
      db.prepare(`INSERT INTO voter_password_resets(voter_account_id,token_hash,expires_at)
        VALUES(?,?,?)`).run(voter.id, tokenHash, expiresAt);
    })();
    await delivery.transporter.sendMail({
      from: delivery.from,
      to: email,
      subject: 'Reset password akun voting IFL Event',
      text: `Halo ${voter.name},\n\nGunakan tautan berikut untuk membuat password voting baru. Tautan berlaku selama satu jam:\n${resetUrl}\n\nJika Anda tidak meminta reset password, abaikan email ini.`,
      html: `<p>Halo ${voter.name},</p><p>Gunakan tautan berikut untuk membuat password voting baru. Tautan berlaku selama satu jam.</p><p><a href="${resetUrl}">Buat password baru</a></p><p>Jika Anda tidak meminta reset password, abaikan email ini.</p>`
    });
  } catch (error) {
    try { db.prepare('DELETE FROM voter_password_resets WHERE token_hash=?').run(tokenHash); }
    catch (cleanupError) { return next(cleanupError); }
    console.error('Gagal mengirim email reset password akun voting:', error);
    return apiError(res, 'Email reset gagal dikirim. Coba lagi nanti atau hubungi admin.', 503);
  }
  res.status(202).json({ message: 'Jika email terdaftar, link reset akan dikirim ke email tersebut.' });
});
app.post('/api/voting/reset-password', passwordResetLimiter, (req, res) => {
  const token = String(req.body?.token || '');
  const password = String(req.body?.password || '');
  if (!/^[a-f0-9]{64}$/.test(token)) return apiError(res, 'Link reset password tidak valid atau sudah kedaluwarsa.', 400);
  if (password.length < 8 || password.length > 200) return apiError(res, 'Password baru harus terdiri dari 8–200 karakter.');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const now = Date.now();
  const updatePassword = db.transaction(() => {
    const reset = db.prepare(`SELECT id,voter_account_id FROM voter_password_resets
      WHERE token_hash=? AND used_at IS NULL AND expires_at>?`).get(tokenHash, now);
    if (!reset) return false;
    const used = db.prepare(`UPDATE voter_password_resets SET used_at=CURRENT_TIMESTAMP
      WHERE id=? AND used_at IS NULL AND expires_at>?`).run(reset.id, now);
    if (!used.changes) return false;
    db.prepare(`UPDATE voter_accounts SET password_hash=?,auth_version=auth_version+1
      WHERE id=?`).run(bcrypt.hashSync(password, 12), reset.voter_account_id);
    db.prepare('DELETE FROM voter_password_resets WHERE voter_account_id=? AND id<>?')
      .run(reset.voter_account_id, reset.id);
    return true;
  });
  if (!updatePassword()) return apiError(res, 'Link reset password tidak valid atau sudah kedaluwarsa.', 400);
  res.json({ ok: true, message: 'Password berhasil diperbarui. Silakan login kembali.' });
});
app.post('/api/voting/logout', requireVoter, (req, res) => {
  req.session.destroy(error => {
    if (error) return res.status(500).json({ error: 'Sesi tidak dapat ditutup. Coba lagi.' });
    res.clearCookie('ifl.sid', { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' });
    res.json({ ok: true });
  });
});
app.get('/api/voting/catalog', (req, res) => {
  const events = db.prepare('SELECT id,title,categories FROM events ORDER BY start_date DESC,id DESC').all()
    .map(event => ({
      id: event.id,
      title: event.title,
      categories: parseCategories(event.categories).map(category => ({
        name: category,
        is_open: Boolean(db.prepare(`SELECT is_open FROM voting_categories
          WHERE event_id=? AND event_category=?`).get(event.id, category)?.is_open)
      }))
    }));
  const config = db.prepare('SELECT qris_instructions,qris_image_name FROM voting_config WHERE id=1').get();
  res.set('Cache-Control', 'no-store');
  res.json({
    events,
    vouchers: [
      { amount: 10000, points: 10 },
      { amount: 15000, points: 15 },
      { amount: 20000, points: 20 }
    ],
    qris_instructions: config?.qris_instructions || '',
    qris_image_url: votingImageName(config?.qris_image_name) ? '/api/voting/qris' : null,
    payment_mode: MIDTRANS_SERVER_KEY ? 'automatic' : 'manual',
    points_per_vote: 1
  });
});
app.get('/api/voting/qris', (req, res) => {
  const config = db.prepare('SELECT qris_image_name FROM voting_config WHERE id=1').get();
  if (!votingImageName(config?.qris_image_name)) return apiError(res, 'QRIS belum tersedia.', 404);
  res.set('Cache-Control', 'public, max-age=300');
  res.sendFile(path.join(VOTING_ASSETS_DIR, config.qris_image_name));
});
app.get('/api/voting/category', (req, res) => {
  const eventId = Number(req.query.event_id);
  const category = validEventCategory(eventId, req.query.event_category);
  if (!category) return apiError(res, 'Event atau kategori voting tidak ditemukan.');
  const voting = db.prepare(`SELECT is_open FROM voting_categories
    WHERE event_id=? AND event_category=?`).get(eventId, category);
  const players = db.prepare(`SELECT p.id,p.player_name AS name,p.jersey_number AS number,p.position,
      p.photo_name AS photo,t.team_name AS team,t.logo_name AS team_logo
    FROM event_teams t
    JOIN team_roster_submissions s ON s.event_team_id=t.id AND s.status='approved'
      AND s.id=(SELECT MAX(latest.id) FROM team_roster_submissions latest
        WHERE latest.event_team_id=t.id AND latest.status='approved')
    JOIN team_roster_players p ON p.submission_id=s.id
    WHERE t.event_id=? AND t.event_category=?
    ORDER BY t.sort_order,t.id,p.sort_order,p.jersey_number,p.id`).all(eventId, category);
  const leaderboard = db.prepare(`SELECT v.player_id AS id,v.player_name AS name,v.player_number AS number,
      v.team_name AS team,p.photo_name AS photo,COUNT(*) AS points
    FROM voting_votes v LEFT JOIN team_roster_players p ON p.id=v.player_id
    WHERE v.event_id=? AND v.event_category=?
    GROUP BY v.player_id,v.player_name,v.player_number,v.team_name,p.photo_name
    ORDER BY points DESC,name COLLATE NOCASE,team COLLATE NOCASE`).all(eventId, category);
  res.set('Cache-Control', 'no-store');
  res.json({
    event_id: eventId,
    event_category: category,
    is_open: Boolean(voting?.is_open),
    players,
    leaderboard
  });
});
app.get('/api/voting/account', requireVoter, (req, res) => {
  const voterId = req.session.voterId;
  const voter = db.prepare('SELECT id,name,email,whatsapp FROM voter_accounts WHERE id=?').get(voterId);
  const payments = db.prepare(`SELECT id,amount,points,status,proof_name,created_at,reviewed_at,provider_order_id
    FROM voting_payments WHERE voter_id=? ORDER BY id DESC LIMIT 50`).all(voterId)
    .map(payment => ({
      ...payment,
      proof_url: votingImageName(payment.proof_name) ? `/api/voting/payments/${payment.id}/proof` : null
    }));
  const history = db.prepare(`SELECT w.id,w.delta_points,w.description,w.created_at,
      p.amount,p.points AS package_points,p.status AS payment_status,
      v.player_name,v.team_name,v.event_category,e.title AS event_title
    FROM voting_wallet_transactions w
    LEFT JOIN voting_payments p ON p.id=w.payment_id
    LEFT JOIN voting_votes v ON v.id=w.vote_id
    LEFT JOIN events e ON e.id=v.event_id
    WHERE w.voter_id=? ORDER BY w.id DESC LIMIT 50`).all(voterId);
  res.set('Cache-Control', 'no-store');
  res.json({ voter, balance: getVoterBalance(voterId), payments, history });
});
app.post('/api/voting/payments', requireVoter, votingPurchaseLimiter, async (req, res, next) => {
  const packages = new Map([[10000, 10], [15000, 15], [20000, 20]]);
  const amount = Number(req.body?.amount);
  const points = packages.get(amount);
  if (!points) return apiError(res, 'Paket voucher tidak valid.');
  if (MIDTRANS_SERVER_KEY) {
    const voter = db.prepare('SELECT name,email,whatsapp FROM voter_accounts WHERE id=?').get(req.session.voterId);
    const orderId = `ifl-vote-${randomUUID()}`;
    const paymentId = Number(db.prepare(`INSERT INTO voting_payments(voter_id,amount,points,provider_order_id)
      VALUES(?,?,?,?)`).run(req.session.voterId, amount, points, orderId).lastInsertRowid);
    let gatewayPayment;
    let qrUrl;
    try {
      gatewayPayment = await requestMidtrans('/v2/charge', {
        method: 'POST',
        body: JSON.stringify({
          payment_type: 'qris',
          transaction_details: { order_id: orderId, gross_amount: amount },
          item_details: [{ id: `voucher-${points}`, price: amount, quantity: 1, name: `Voucher voting ${points} poin` }],
          customer_details: {
            first_name: voter.name,
            email: voter.email,
            phone: voter.whatsapp
          }
        })
      });
      const qrAction = gatewayPayment.actions?.find(action => action.name === 'generate-qr-code-v2') ||
        gatewayPayment.actions?.find(action => action.name === 'generate-qr-code');
      if (gatewayPayment.order_id !== orderId || gatewayPayment.payment_type !== 'qris' ||
          Number(gatewayPayment.gross_amount) !== amount || !gatewayPayment.transaction_id ||
          !qrAction || !validMidtransQrUrl(qrAction.url)) {
        const actionDiagnostics = Array.isArray(gatewayPayment.actions)
          ? gatewayPayment.actions.map(action => {
              let host = '';
              let pathname = '';
              try {
                const actionUrl = new URL(action.url);
                host = actionUrl.host;
                pathname = actionUrl.pathname;
              } catch {}
              return { name: action.name, host, pathname };
            })
          : [];
        console.error('Respons charge Midtrans tidak dikenali:', {
          status_code: gatewayPayment.status_code,
          status_message: gatewayPayment.status_message,
          order_id_match: gatewayPayment.order_id === orderId,
          payment_type: gatewayPayment.payment_type,
          gross_amount: gatewayPayment.gross_amount,
          has_transaction_id: Boolean(gatewayPayment.transaction_id),
          actions: actionDiagnostics
        });
        throw new Error('Respons QRIS Midtrans tidak lengkap atau tidak valid.');
      }
      qrUrl = new URL(qrAction.url).toString();
    } catch (error) {
      db.prepare(`UPDATE voting_payments SET status='rejected',provider_status='charge_error'
        WHERE id=? AND status='pending'`).run(paymentId);
      console.error('Gagal membuat pembayaran QRIS Midtrans:', error.message);
      return apiError(res, 'QRIS otomatis sedang tidak tersedia. Coba lagi beberapa saat.', 502);
    }

    db.prepare(`UPDATE voting_payments SET provider_transaction_id=?,provider_qr_url=?,provider_status=?
      WHERE id=?`).run(
      gatewayPayment.transaction_id,
      qrUrl,
      gatewayPayment.transaction_status || 'pending',
      paymentId
    );
    return res.status(201).json({
      ok: true,
      payment_id: paymentId,
      amount,
      points,
      status: 'pending',
      payment_mode: 'automatic',
      qr_url: `/api/voting/payments/${paymentId}/qr`
    });
  }

  const config = db.prepare('SELECT qris_image_name FROM voting_config WHERE id=1').get();
  if (!votingImageName(config?.qris_image_name)) return apiError(res, 'Pembelian voucher belum tersedia karena QRIS belum diatur.', 503);
  const result = db.prepare(`INSERT INTO voting_payments(voter_id,amount,points)
    VALUES(?,?,?)`).run(req.session.voterId, amount, points);
  res.status(201).json({
    ok: true,
    payment_id: Number(result.lastInsertRowid),
    amount,
    points,
    status: 'pending',
    payment_mode: 'manual'
  });
});
app.get('/api/voting/payments/:id/qr', requireVoter, async (req, res, next) => {
  const paymentId = Number(req.params.id);
  if (!Number.isInteger(paymentId) || paymentId < 1) return apiError(res, 'ID transaksi tidak valid.');
  const payment = db.prepare(`SELECT provider_qr_url,status FROM voting_payments
    WHERE id=? AND voter_id=?`).get(paymentId, req.session.voterId);
  if (!payment || !payment.provider_qr_url) return apiError(res, 'QR pembayaran tidak ditemukan.', 404);
  if (payment.status !== 'pending') return apiError(res, 'Transaksi tidak lagi menunggu pembayaran.', 409);

  try {
    const qrUrl = new URL(payment.provider_qr_url);
    if (!validMidtransQrUrl(qrUrl.toString())) {
      return apiError(res, 'URL QR pembayaran tidak valid.', 502);
    }
    const response = await fetch(qrUrl, {
      headers: { Authorization: `Basic ${Buffer.from(`${MIDTRANS_SERVER_KEY}:`).toString('base64')}` },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) return apiError(res, 'QRIS tidak dapat dimuat. Coba muat ulang halaman.', 502);
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const image = Buffer.from(await response.arrayBuffer());
    if (contentType !== 'image/png' || !image.length || image.length > 1024 * 1024) {
      return apiError(res, 'Midtrans mengembalikan gambar QR yang tidak valid.', 502);
    }
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store' });
    res.send(image);
  } catch (error) {
    return next(error);
  }
});
app.get('/api/voting/payments/:id/status', requireVoter, (req, res) => {
  const paymentId = Number(req.params.id);
  if (!Number.isInteger(paymentId) || paymentId < 1) return apiError(res, 'ID transaksi tidak valid.');
  const payment = db.prepare(`SELECT id,status FROM voting_payments
    WHERE id=? AND voter_id=?`).get(paymentId, req.session.voterId);
  if (!payment) return apiError(res, 'Transaksi tidak ditemukan.', 404);
  res.set('Cache-Control', 'no-store');
  res.json({ status: payment.status });
});
app.post('/midtrans/notification', (req, res) => {
  if (!MIDTRANS_SERVER_KEY) return apiError(res, 'Notifikasi Midtrans belum dikonfigurasi.', 503);
  const notification = req.body || {};
  if (!midtransSignatureMatches(notification)) return apiError(res, 'Signature notifikasi tidak valid.', 401);
  if (notification.payment_type !== 'qris' || notification.currency !== 'IDR') {
    return apiError(res, 'Metode atau mata uang transaksi tidak valid.', 400);
  }
  const payment = db.prepare(`SELECT id,voter_id,amount,points,provider_transaction_id
    FROM voting_payments WHERE provider_order_id=?`).get(String(notification.order_id || ''));
  if (!payment) return apiError(res, 'Transaksi tidak ditemukan.', 404);
  if (!Number.isFinite(Number(notification.gross_amount)) ||
      Number(notification.gross_amount) !== payment.amount) {
    return apiError(res, 'Nominal transaksi tidak cocok.', 400);
  }
  const result = applyMidtransNotification(payment, notification);
  if (result.error) return apiError(res, result.error, result.status);
  res.json(result);
});
app.put('/api/voting/payments/:id/proof', requireVoter, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '2mb'
}), async (req, res, next) => {
  const paymentId = Number(req.params.id);
  if (!Number.isInteger(paymentId) || paymentId < 1) return apiError(res, 'ID transaksi tidak valid.');
  const payment = db.prepare(`SELECT id,status,proof_name,provider_order_id FROM voting_payments
    WHERE id=? AND voter_id=?`).get(paymentId, req.session.voterId);
  if (!payment) return apiError(res, 'Transaksi tidak ditemukan.', 404);
  if (payment.provider_order_id) return apiError(res, 'Transaksi QRIS otomatis tidak memerlukan unggah bukti.', 409);
  if (payment.status !== 'pending') return apiError(res, 'Bukti hanya dapat diunggah untuk transaksi menunggu.', 409);
  const contentType = req.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!req.body?.length || !validImageUpload(contentType, req.body)) {
    return apiError(res, 'Unggah bukti pembayaran PNG, JPG, atau WEBP yang valid.');
  }
  const extension = votingImageExtension(contentType);
  const filename = `${randomUUID()}.${extension}`;
  try {
    await fs.promises.writeFile(path.join(VOTING_PROOFS_DIR, filename), req.body, { flag: 'wx' });
    const result = db.prepare(`UPDATE voting_payments SET proof_name=?
      WHERE id=? AND voter_id=? AND status='pending'`).run(filename, paymentId, req.session.voterId);
    if (!result.changes) {
      await fs.promises.unlink(path.join(VOTING_PROOFS_DIR, filename));
      return apiError(res, 'Status transaksi berubah. Muat ulang halaman dan coba kembali.', 409);
    }
    if (votingImageName(payment.proof_name)) {
      fs.promises.unlink(path.join(VOTING_PROOFS_DIR, payment.proof_name))
        .catch(error => console.error('Gagal menghapus bukti pembayaran lama:', error));
    }
    res.json({ ok: true, proof_url: `/api/voting/payments/${paymentId}/proof` });
  } catch (error) {
    return next(error);
  }
});
app.get('/api/voting/payments/:id/proof', (req, res) => {
  const paymentId = Number(req.params.id);
  if (!Number.isInteger(paymentId) || paymentId < 1) return apiError(res, 'ID transaksi tidak valid.');
  const payment = db.prepare('SELECT voter_id,proof_name FROM voting_payments WHERE id=?').get(paymentId);
  if (!payment || !votingImageName(payment.proof_name)) return apiError(res, 'Bukti pembayaran tidak ditemukan.', 404);
  if (req.session.adminId !== undefined && req.session.adminId !== null) {
    res.set('Cache-Control', 'private, no-store');
    return res.sendFile(path.join(VOTING_PROOFS_DIR, payment.proof_name));
  }
  if (req.session.voterId !== payment.voter_id) return apiError(res, 'Akses bukti pembayaran ditolak.', 403);
  res.set('Cache-Control', 'private, no-store');
  res.sendFile(path.join(VOTING_PROOFS_DIR, payment.proof_name));
});
app.post('/api/voting/votes', requireVoter, votingVoteLimiter, (req, res) => {
  const voterId = req.session.voterId;
  const eventId = Number(req.body?.event_id);
  const playerId = Number(req.body?.player_id);
  const voteCount = Number(req.body?.vote_count ?? 1);
  const category = validEventCategory(eventId, req.body?.event_category);
  if (!category || !Number.isInteger(playerId) || playerId < 1) return apiError(res, 'Pemain atau kategori voting tidak valid.');
  if (!Number.isSafeInteger(voteCount) || voteCount < 1) return apiError(res, 'Jumlah vote harus berupa bilangan bulat minimal 1.');
  const submitVote = db.transaction(() => {
    const control = db.prepare(`SELECT is_open FROM voting_categories
      WHERE event_id=? AND event_category=?`).get(eventId, category);
    if (!control?.is_open) throw Object.assign(new Error('Voting untuk kategori ini sedang ditutup.'), { votingStatus: 409 });
    const player = db.prepare(`SELECT p.id,p.player_name,p.jersey_number,t.team_name
      FROM event_teams t
      JOIN team_roster_submissions s ON s.event_team_id=t.id AND s.status='approved'
        AND s.id=(SELECT MAX(latest.id) FROM team_roster_submissions latest
          WHERE latest.event_team_id=t.id AND latest.status='approved')
      JOIN team_roster_players p ON p.submission_id=s.id
      WHERE t.event_id=? AND t.event_category=? AND p.id=?`).get(eventId, category, playerId);
    if (!player) throw Object.assign(new Error('Pemain tidak terdaftar pada kategori event ini.'), { votingStatus: 404 });
    const balance = getVoterBalance(voterId);
    if (balance < voteCount) throw Object.assign(new Error('Saldo poin tidak cukup untuk jumlah vote yang dipilih.'), { votingStatus: 409 });
    const insertVote = db.prepare(`INSERT INTO voting_votes
      (voter_id,event_id,event_category,player_id,player_name,player_number,team_name)
      VALUES(?,?,?,?,?,?,?)`);
    let firstVoteId = null;
    for (let count = 0; count < voteCount; count++) {
      const vote = insertVote.run(voterId, eventId, category, player.id, player.player_name, player.jersey_number, player.team_name);
      if (firstVoteId === null) firstVoteId = Number(vote.lastInsertRowid);
    }
    db.prepare(`INSERT INTO voting_wallet_transactions(voter_id,delta_points,vote_id,description)
      VALUES(?,?,?,?)`).run(
      voterId,
      -voteCount,
      firstVoteId,
      voteCount === 1 ? 'Vote pemain' : `Vote pemain (${voteCount} suara)`
    );
    return { vote_id: firstVoteId, vote_count: voteCount, balance: balance - voteCount };
  }).immediate;
  try {
    res.json({ ok: true, ...submitVote() });
  } catch (error) {
    if (error.votingStatus) return apiError(res, error.message, error.votingStatus);
    throw error;
  }
});

app.get('/api/public/teams', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const teams = db.prepare(`SELECT id,team_name,team_type,logo_name FROM team_accounts ORDER BY team_name COLLATE NOCASE`).all();
  const players = db.prepare(`SELECT id,team_account_id,player_name AS name,jersey_number AS number,
    position,birth_place,birth_date,photo_name,verified FROM team_account_players ORDER BY jersey_number,id`).all();
  const staff = db.prepare(`SELECT id,team_account_id,staff_name AS name,role,position,photo_name
    FROM team_account_staff ORDER BY role,id`).all();
  const eventIdsByTeam = new Map();
  const eventIdsByAccount = new Map();
  for (const entry of db.prepare('SELECT team_name,event_id,team_account_id FROM event_teams').all()) {
    const name = normalizeTeamName(entry.team_name);
    if (!eventIdsByTeam.has(name)) eventIdsByTeam.set(name, new Set());
    eventIdsByTeam.get(name).add(entry.event_id);
    if (entry.team_account_id !== null) {
      if (!eventIdsByAccount.has(entry.team_account_id)) eventIdsByAccount.set(entry.team_account_id, new Set());
      eventIdsByAccount.get(entry.team_account_id).add(entry.event_id);
    }
  }
  const playersByTeam = new Map();
  const staffByTeam = new Map();
  for (const player of players) {
    if (!playersByTeam.has(player.team_account_id)) playersByTeam.set(player.team_account_id, []);
    const { team_account_id, ...member } = player;
    playersByTeam.get(team_account_id).push({
      ...member,
      age: calculatePlayerAge(player.birth_date)
    });
  }
  for (const member of staff) {
    if (!staffByTeam.has(member.team_account_id)) staffByTeam.set(member.team_account_id, []);
    const { team_account_id, ...profile } = member;
    staffByTeam.get(team_account_id).push(profile);
  }
  res.json(teams.map(team => ({
    ...team,
    players: playersByTeam.get(team.id) || [],
    staff: staffByTeam.get(team.id) || [],
    event_count: new Set([
      ...(eventIdsByTeam.get(normalizeTeamName(team.team_name)) || []),
      ...(eventIdsByAccount.get(team.id) || [])
    ]).size
  })));
});
app.post('/api/team/register', loginLimiter, (req, res) => {
  res.set('Cache-Control', 'no-store');
  return apiError(res, 'Pembuatan akun hanya dapat dilakukan oleh admin.', 403);
});
app.post('/api/team/login', loginLimiter, (req, res, next) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  const team = db.prepare(`SELECT id,username,password_hash,auth_version FROM team_accounts
    WHERE username=?`).get(username);
  if (!team || !bcrypt.compareSync(password, team.password_hash)) {
    return apiError(res, 'Username atau password salah.', 401);
  }
  req.session.regenerate(error => {
    if (error) return next(error);
    req.session.teamAccountId = team.id;
    req.session.teamAuthVersion = team.auth_version;
    req.session.teamUsername = team.username;
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      res.json({ ok: true, username: team.username });
    });
  });
});
app.get('/api/team/me', requireTeam, (req, res) => {
  const team = db.prepare('SELECT id,username,team_name,team_type,logo_name,player_edit_allowed,created_at FROM team_accounts WHERE id=?')
    .get(req.session.teamAccountId);
  if (!team) return apiError(res, 'Akun tim tidak ditemukan.', 404);
  const players = db.prepare(`SELECT id,player_name AS name,jersey_number AS number,position,
    birth_place,birth_date,nik,photo_name,verified,verified_at
    FROM team_account_players WHERE team_account_id=? ORDER BY jersey_number,id`).all(team.id);
  const staff = db.prepare(`SELECT id,staff_name AS name,role,position,photo_name
    FROM team_account_staff WHERE team_account_id=? ORDER BY role,id`).all(team.id);
  const teamName = normalizeTeamName(team.team_name);
  const eventCount = new Set(db.prepare('SELECT team_name,event_id,team_account_id FROM event_teams').all()
    .filter(entry => entry.team_account_id === team.id || normalizeTeamName(entry.team_name) === teamName)
    .map(entry => entry.event_id)).size;
  res.set('Cache-Control', 'no-store');
  res.json({
    ...team,
    players: players.map(player => ({ ...player, age: calculatePlayerAge(player.birth_date) })),
    staff,
    event_count: eventCount
  });
});
app.get('/api/team/pass-cards', requireTeam, (req, res, next) => {
  try {
    const teamId = req.session.teamAccountId;
    const players = db.prepare('SELECT id FROM team_account_players WHERE team_account_id=?')
      .all(teamId);
    const staff = db.prepare('SELECT id FROM team_account_staff WHERE team_account_id=?')
      .all(teamId);
    for (const player of players) syncTeamProfilePassMember(teamId, 'team_player', player.id);
    for (const member of staff) syncTeamProfilePassMember(teamId, 'team_staff', member.id);
    const cards = db.prepare(`SELECT m.id,m.team_account_id,m.member_type,m.source_type,m.source_id,m.status,
      m.member_name,m.jersey_number,m.position,c.card_enabled
      FROM ifl_member_cards c JOIN ifl_members m ON m.id=c.member_id
      WHERE m.team_account_id=? AND m.source_type IN ('team_player','team_staff')
      ORDER BY m.member_type,m.member_name COLLATE NOCASE,m.jersey_number,m.id`).all(teamId)
      .filter(card => teamPassMemberSourceBelongsToTeam(card, teamId));
    res.set('Cache-Control', 'no-store').json({
      cards: cards.map(card => ({
        id: card.id, member_type: card.member_type, member_name: card.member_name,
        jersey_number: card.jersey_number, position: card.position, status: card.status,
        card_enabled: Boolean(card.card_enabled),
        approved: passMemberSourceIsValid(card),
        downloadable: passMemberSourceIsValid(card)
          ? card.status === 'active' && Boolean(card.card_enabled)
          : true
      }))
    });
  } catch (error) {
    next(error);
  }
});
app.post('/api/team/pass-cards/batch', requireTeam, (req, res, next) => {
  const memberIds = req.body?.member_ids;
  if (!Array.isArray(memberIds) || memberIds.length < 1 || memberIds.length > 310 ||
      memberIds.some(id => !Number.isInteger(id) || id < 1) ||
      new Set(memberIds).size !== memberIds.length) {
    return apiError(res, 'Pilihan ID Card tidak valid.');
  }
  try {
    const placeholders = memberIds.map(() => '?').join(',');
    const cards = db.prepare(`SELECT m.id,m.team_account_id,m.member_type,m.source_type,m.source_id,
      m.status,c.card_enabled,c.token_hash,c.token_encrypted
      FROM ifl_member_cards c JOIN ifl_members m ON m.id=c.member_id
      WHERE m.id IN (${placeholders}) AND m.team_account_id=?
        AND m.source_type IN ('team_player','team_staff')`)
      .all(...memberIds, req.session.teamAccountId);
    if (cards.length !== memberIds.length || cards.some(card =>
      !teamPassMemberSourceBelongsToTeam(card, req.session.teamAccountId) ||
      (passMemberSourceIsValid(card) && (card.status !== 'active' || !card.card_enabled)))) {
      return apiError(res, 'Satu atau beberapa ID Card tidak tersedia untuk tim ini.', 404);
    }
    const tokens = cards.map(card => {
      const token = decryptPassToken(card.token_encrypted);
      if (!validPassToken(token) || hashPassToken(token) !== card.token_hash) {
        throw new Error('Token ID Card tidak cocok dengan data kartu.');
      }
      return token;
    });
    res.set('Cache-Control', 'private, no-store').json({ tokens });
  } catch (error) {
    next(error);
  }
});
app.get('/api/team/open-events', requireTeam, (req, res) => {
  const team = db.prepare('SELECT id,team_name FROM team_accounts WHERE id=?').get(req.session.teamAccountId);
  if (!team) return apiError(res, 'Akun tim tidak ditemukan.', 404);
  const registrationsByEvent = new Map();
  for (const entry of db.prepare(`SELECT event_id,team_name,team_account_id,'approved' AS status FROM event_teams
    UNION ALL SELECT event_id,team_name,team_account_id,status FROM participant_registrations
      WHERE status IN ('pending','approved')`).all()) {
    if (entry.team_account_id === team.id || normalizeTeamName(entry.team_name) === normalizeTeamName(team.team_name)) {
      if (!registrationsByEvent.has(entry.event_id)) registrationsByEvent.set(entry.event_id, []);
      registrationsByEvent.get(entry.event_id).push(entry);
    }
  }
  const events = db.prepare(`SELECT id,title,start_date,end_date,location,status,categories,category_birth_year_minimums,max_players_per_team
    FROM events WHERE status='Pendaftaran Dibuka' ORDER BY start_date,id`).all();
  res.set('Cache-Control', 'no-store');
  res.json(events.map(event => ({
    ...event,
    categories: parseCategories(event.categories),
    category_birth_year_minimums: parseCategoryBirthYearMinimums(event.category_birth_year_minimums),
    already_registered: false,
    registration_status: null,
    registrations: (registrationsByEvent.get(event.id) || []).map(entry => entry.status)
  })));
});

app.post('/api/admin/event-team-registrations', requireAdmin, (req, res, next) => {
  const body = req.body || {};
  const eventId = Number(body.event_id);
  const teamId = Number(body.team_account_id);
  const category = cleanText(body.event_category, 40);
  const playerIds = [...new Set((Array.isArray(body.player_ids) ? body.player_ids : []).map(Number).filter(Number.isInteger))];
  const staffIds = [...new Set((Array.isArray(body.staff_ids) ? body.staff_ids : []).map(Number).filter(Number.isInteger))];
  if (!Number.isInteger(eventId) || eventId < 1 || !Number.isInteger(teamId) || teamId < 1) {
    return apiError(res, 'Event dan tim wajib dipilih.');
  }

  const event = db.prepare('SELECT * FROM events WHERE id=?').get(eventId);
  if (!event) return apiError(res, 'Event tidak ditemukan.', 404);
  const eventCategory = validEventCategory(eventId, category);
  if (!eventCategory) return apiError(res, 'Kategori event tidak valid.');
  const team = db.prepare('SELECT id,team_name,logo_name FROM team_accounts WHERE id=?').get(teamId);
  if (!team) return apiError(res, 'Akun tim tidak ditemukan.', 404);
  if (!team.logo_name) return apiError(res, 'Tim belum memiliki logo.');
  if (!playerIds.length || playerIds.length > event.max_players_per_team) {
    return apiError(res, `Pilih 1-${event.max_players_per_team} pemain untuk event ini.`);
  }
  if (!staffIds.length || staffIds.length > 2) {
    return apiError(res, 'Pilih 1–2 pelatih/ofisial.');
  }

  const players = db.prepare(`SELECT id,player_name,jersey_number,position,birth_place,birth_date,photo_name,verified
    FROM team_account_players WHERE team_account_id=? AND id IN (${playerIds.map(() => '?').join(',')})`)
    .all(teamId, ...playerIds);
  if (players.length !== playerIds.length) return apiError(res, 'Ada pemain yang tidak ditemukan pada tim tersebut.');
  const staff = db.prepare(`SELECT id,staff_name,role,position,photo_name
    FROM team_account_staff WHERE team_account_id=? AND id IN (${staffIds.map(() => '?').join(',')})`)
    .all(teamId, ...staffIds);
  if (staff.length !== staffIds.length) return apiError(res, 'Ada pelatih/ofisial yang tidak ditemukan pada tim tersebut.');

  const birthYearRule = categoryBirthYearBounds(
    parseCategoryBirthYearMinimums(event.category_birth_year_minimums)[eventCategory]
  );
  const ineligiblePlayers = (birthYearRule.min !== null || birthYearRule.max !== null)
    ? players.filter(player =>
      !validBirthDate(player.birth_date) ||
      (birthYearRule.min !== null && Number(player.birth_date.slice(0, 4)) < birthYearRule.min) ||
      (birthYearRule.max !== null && Number(player.birth_date.slice(0, 4)) > birthYearRule.max)
    )
    : [];
  if (ineligiblePlayers.length) {
    const ruleLabel = birthYearRule.min !== null && birthYearRule.max !== null
      ? `${birthYearRule.min}–${birthYearRule.max}`
      : birthYearRule.min !== null ? `minimal ${birthYearRule.min}` : `maksimal ${birthYearRule.max}`;
    return apiError(res, `Pemain berikut tidak memenuhi batas tahun lahir ${ruleLabel}: ${
      ineligiblePlayers.map(player => player.player_name).join(', ')
    }.`, 409);
  }

  if (db.prepare(`SELECT COUNT(*) AS count FROM event_teams WHERE event_id=?`).get(eventId).count >= 200) {
    return apiError(res, 'Daftar peserta event sudah mencapai batas 200 tim.', 409);
  }

  try {
    db.transaction(() => {
      const registration = db.prepare(`INSERT INTO participant_registrations(
        event_id,team_account_id,team_name,logo_name,event_category,roster_required,status,reviewed_at
      ) VALUES(?,?,?,?,?,1,'approved',CURRENT_TIMESTAMP)`).run(
        eventId, teamId, team.team_name, team.logo_name, eventCategory
      );
      const registrationId = Number(registration.lastInsertRowid);
      const playersForReview = players.map(player => ({
        team_account_player_id: player.id,
        name: player.player_name,
        number: player.jersey_number,
        position: player.position,
        birth_place: player.birth_place,
        birth_date: player.birth_date,
        birth_info: combinedBirthInfo('', player.birth_place, player.birth_date),
        photo: player.photo_name,
        verified: Number(player.verified) === 1
      }));
      const staffForReview = staff.map(member => ({
        team_account_staff_id: member.id,
        name: member.staff_name,
        role: member.role,
        position: member.position,
        photo: member.photo_name
      }));
      db.prepare(`INSERT INTO participant_roster_intakes(registration_id,players_json,staff_json)
        VALUES(?,?,?)`).run(registrationId, JSON.stringify(playersForReview), JSON.stringify(staffForReview));

      const sortOrder = db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM event_teams WHERE event_id=?')
        .get(eventId).next;
      const teamResult = db.prepare(`INSERT INTO event_teams(
        event_id,team_name,logo_name,event_category,sort_order,team_account_id
      ) VALUES(?,?,?,?,?,?)`).run(eventId, team.team_name, team.logo_name, eventCategory, sortOrder, teamId);
      const eventTeamId = Number(teamResult.lastInsertRowid);
      db.prepare('UPDATE participant_registrations SET event_team_id=? WHERE id=?')
        .run(eventTeamId, registrationId);
      const submission = db.prepare(`INSERT INTO team_roster_submissions(
        event_team_id,status,reviewed_at
      ) VALUES(?,'approved',CURRENT_TIMESTAMP)`).run(eventTeamId);
      const submissionId = Number(submission.lastInsertRowid);
      const addPlayer = db.prepare(`INSERT INTO team_roster_players(
        submission_id,team_account_player_id,player_name,jersey_number,position,birth_info,photo_name,sort_order
      ) VALUES(?,?,?,?,?,?,?,?)`);
      playersForReview.forEach((player, index) => addPlayer.run(
        submissionId, player.team_account_player_id, player.name, player.number, player.position,
        player.birth_info, player.photo, index
      ));
      const addStaff = db.prepare(`INSERT INTO team_roster_staff(
        submission_id,team_account_staff_id,staff_name,role,position,photo_name,sort_order
      ) VALUES(?,?,?,?,?,?,?)`);
      staffForReview.forEach((member, index) => addStaff.run(
        submissionId, member.team_account_staff_id, member.name, member.role, member.position, member.photo, index
      ));
    })();
    syncIflPassMembers();
  } catch (error) {
    return next(error);
  }
  res.status(201).json({ ok: true, status: 'approved' });
});

app.post('/api/team/event-registrations', requireTeam, (req, res) => {
  const teamId = Number(req.session.teamAccountId);
  const team = db.prepare('SELECT id,team_name,logo_name FROM team_accounts WHERE id=?').get(teamId);
  if (!team) return apiError(res, 'Akun tim tidak ditemukan.', 404);
  if (!team.logo_name) return apiError(res, 'Unggah logo tim di profil sebelum mendaftar turnamen.');

  const requestedTeamName = req.body?.team_name == null
    ? team.team_name
    : capitalizeWords(cleanText(req.body.team_name, 100), 100);
  if (!requestedTeamName) return apiError(res, 'Nama tim wajib diisi.');
  const teamName = requestedTeamName;

  const eventId = Number(req.body?.event_id);
  if (!Number.isInteger(eventId) || eventId < 1) return apiError(res, 'Pilih turnamen yang pendaftarannya dibuka.');
  const event = db.prepare(`SELECT id,title,status,categories,category_birth_year_minimums,max_players_per_team
    FROM events WHERE id=?`).get(eventId);
  if (!event) return apiError(res, 'Turnamen tidak ditemukan.', 404);
  if (event.status !== 'Pendaftaran Dibuka') {
    return apiError(res, 'Pendaftaran turnamen ini sudah ditutup.', 409);
  }
  const eventCategory = validEventCategory(eventId, req.body?.event_category);
  if (!eventCategory) return apiError(res, 'Pilih kategori turnamen yang valid.');

  const parseIds = (value, limit) => {
    if (!Array.isArray(value) || value.length < 1 || value.length > limit) return null;
    const ids = value.map(Number);
    return ids.every(id => Number.isInteger(id) && id > 0) && new Set(ids).size === ids.length ? ids : null;
  };
  const playerIds = parseIds(req.body?.player_ids, event.max_players_per_team);
  const staffIds = parseIds(req.body?.staff_ids, 2);
  if (!playerIds) return apiError(res, `Pilih 1–${event.max_players_per_team} pemain yang akan didaftarkan.`);
  if (!staffIds || staffIds.length < 1 || staffIds.length > 2) return apiError(res, 'Pilih 1–2 pelatih/ofisial yang akan didaftarkan.');

  const players = db.prepare(`SELECT id,player_name,jersey_number,position,birth_place,birth_date,photo_name,verified
    FROM team_account_players WHERE team_account_id=? AND id IN (${playerIds.map(() => '?').join(',')})`)
    .all(teamId, ...playerIds)
    .sort((first, second) => playerIds.indexOf(first.id) - playerIds.indexOf(second.id));
  if (players.length !== playerIds.length) {
    return apiError(res, 'Ada pemain yang tidak ditemukan pada tim tersebut.', 409);
  }
  const staff = db.prepare(`SELECT id,staff_name,role,position,photo_name
    FROM team_account_staff WHERE team_account_id=? AND id IN (${staffIds.map(() => '?').join(',')})`)
    .all(teamId, ...staffIds)
    .sort((first, second) => staffIds.indexOf(first.id) - staffIds.indexOf(second.id));
  if (staff.length !== staffIds.length) return apiError(res, 'Ada staf yang tidak ditemukan di profil tim.');

  const birthYearRule = categoryBirthYearBounds(
    parseCategoryBirthYearMinimums(event.category_birth_year_minimums)[eventCategory]
  );
  if (birthYearRule.min !== null || birthYearRule.max !== null) {
    const ruleLabel = birthYearRule.min !== null && birthYearRule.max !== null
      ? `${birthYearRule.min}–${birthYearRule.max}`
      : birthYearRule.min !== null
        ? `minimal ${birthYearRule.min}`
        : `maksimal ${birthYearRule.max}`;
    const ineligiblePlayers = players.filter(player =>
      !validBirthDate(player.birth_date) ||
      (birthYearRule.min !== null && Number(player.birth_date.slice(0, 4)) < birthYearRule.min) ||
      (birthYearRule.max !== null && Number(player.birth_date.slice(0, 4)) > birthYearRule.max)
    );
    if (ineligiblePlayers.length) {
      return apiError(res, `Pemain berikut tidak memenuhi batas tahun lahir ${ruleLabel}: ${
        ineligiblePlayers.map(player => player.player_name).join(', ')
      }.`, 409);
    }
  }

  const existingTeams = db.prepare(`SELECT team_name,team_account_id FROM event_teams WHERE event_id=?`).all(eventId);
  const pendingRegistrations = db.prepare(`SELECT team_name,team_account_id,event_category FROM participant_registrations
    WHERE event_id=? AND status IN ('pending','approved')`).all(eventId);

  const usedPlayerIds = new Set();
  for (const registration of db.prepare(`SELECT r.id FROM participant_registrations r
    WHERE r.event_id=? AND r.team_account_id=? AND r.status IN ('pending','approved')`).all(eventId, teamId)) {
    const intake = db.prepare('SELECT players_json FROM participant_roster_intakes WHERE registration_id=?')
      .get(registration.id);
    if (intake) {
      JSON.parse(intake.players_json).forEach(player => {
        if (Number.isInteger(Number(player.team_account_player_id))) usedPlayerIds.add(Number(player.team_account_player_id));
      });
    }
  }
  for (const player of db.prepare(`SELECT rp.team_account_player_id
    FROM team_roster_players rp
    JOIN team_roster_submissions rs ON rs.id=rp.submission_id
    JOIN event_teams et ON et.id=rs.event_team_id
    WHERE et.event_id=? AND et.team_account_id=? AND rs.status='approved'
      AND rp.team_account_player_id IS NOT NULL`).all(eventId, teamId)) {
    usedPlayerIds.add(Number(player.team_account_player_id));
  }
  const duplicatePlayers = players.filter(player => usedPlayerIds.has(player.id));
  if (duplicatePlayers.length) {
    return apiError(res, `Pemain berikut sudah masuk lineup tim lain pada event ini: ${
      duplicatePlayers.map(player => player.player_name).join(', ')
    }.`, 409);
  }
  const currentCount = existingTeams.length +
    db.prepare(`SELECT COUNT(*) AS count FROM participant_registrations
      WHERE event_id=? AND status='pending'`).get(eventId).count;
  if (currentCount >= 200) return apiError(res, 'Pendaftaran turnamen ini sudah mencapai batas 200 tim.', 409);

  const registerTeam = db.transaction(() => {
    const registration = db.prepare(`INSERT INTO participant_registrations(
      event_id,team_account_id,team_name,logo_name,event_category,roster_required
    ) VALUES(?,?,?,?,?,1)`    ).run(eventId, teamId, teamName, team.logo_name, eventCategory);
    const registrationId = Number(registration.lastInsertRowid);
    const playersForReview = players.map(player => ({
      team_account_player_id: player.id,
      name: player.player_name,
      number: player.jersey_number,
      position: player.position,
      birth_place: player.birth_place,
      birth_date: player.birth_date,
      birth_info: combinedBirthInfo('', player.birth_place, player.birth_date),
      photo: player.photo_name,
      verified: Number(player.verified) === 1
    }));
    const staffForReview = staff.map(member => ({
      name: member.staff_name,
      role: member.role,
      position: member.position,
      photo: member.photo_name,
      team_account_staff_id: member.id
    }));
    db.prepare(`INSERT INTO participant_roster_intakes(registration_id,players_json,staff_json)
      VALUES(?,?,?)`).run(registrationId, JSON.stringify(playersForReview), JSON.stringify(staffForReview));
    return registrationId;
  });
  try {
    const registrationId = registerTeam();
    res.status(202).json({
      ok: true,
      registration_id: registrationId,
      status: 'pending',
      event_title: event.title,
      event_category: eventCategory,
      team_name: teamName,
      message: 'Pendaftaran terkirim dan menunggu persetujuan admin.'
    });
  } catch (error) {
    throw error;
  }
});
function passwordResetDelivery() {
  const host = cleanText(process.env.SMTP_HOST, 250);
  const port = Number(process.env.SMTP_PORT || 587);
  const user = cleanText(process.env.SMTP_USER, 254);
  const password = String(process.env.SMTP_PASSWORD || '');
  const from = cleanText(process.env.MAIL_FROM, 254);
  let baseUrl;
  try {
    const parsed = new URL(process.env.APP_BASE_URL || '');
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    baseUrl = parsed.origin;
  } catch {
    return null;
  }
  if (!host || !user || !password || !from || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return {
    baseUrl,
    transporter: nodemailer.createTransport({
      host,
      port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      auth: { user, pass: password },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000
    }),
    from
  };
}
app.post('/api/team/forgot-password', (req, res) => {
  return apiError(res, 'Hubungi admin untuk mereset password akun tim.', 410);
});
app.post('/api/team/reset-password', (req, res) => {
  return apiError(res, 'Hubungi admin untuk mereset password akun tim.', 410);
});
app.put('/api/team/profile', requireTeam, (req, res) => {
  const rawTeamName = String(req.body?.team_name ?? '').trim();
  if (!validTeamAccountName(rawTeamName)) return apiError(res, 'Nama tim wajib diisi dan maksimal 100 karakter.');
  const teamName = capitalizeWords(rawTeamName, 100);
  const rawTeamType = req.body?.team_type;
  const teamType = rawTeamType === 'Klub' ? 'Club'
    : rawTeamType === 'Sekolah' ? 'Student'
    : rawTeamType;
  if (teamType !== undefined && !['Club', 'Student'].includes(teamType)) {
    return apiError(res, 'Pilih jenis tim Club atau Student.');
  }
  try {
    const result = teamType === undefined
      ? db.prepare('UPDATE team_accounts SET team_name=? WHERE id=?').run(teamName, req.session.teamAccountId)
      : db.prepare('UPDATE team_accounts SET team_name=?,team_type=? WHERE id=?')
        .run(teamName, teamType, req.session.teamAccountId);
    if (!result.changes) return apiError(res, 'Akun tim tidak ditemukan.', 404);
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return apiError(res, 'Nama tim sudah digunakan.', 409);
    throw error;
  }
  res.json({ ok: true, team_name: teamName, team_type: teamType });
});
app.put('/api/team/email', requireTeam, (req, res) => {
  return apiError(res, 'Akun tim menggunakan username saja. Hubungi admin jika ingin mengubah akses akun.', 410);
});
app.put('/api/team/username', requireTeam, (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const currentPassword = String(req.body?.current_password ?? '');
  if (!validTeamUsername(username)) {
    return apiError(res, 'Username harus 3–254 karakter dan hanya boleh berisi huruf, angka, titik, garis bawah, @, +, atau -.');
  }
  const team = db.prepare('SELECT password_hash FROM team_accounts WHERE id=?')
    .get(req.session.teamAccountId);
  if (!team || !bcrypt.compareSync(currentPassword, team.password_hash)) {
    return apiError(res, 'Password saat ini salah.', 401);
  }
  try {
    const result = db.prepare('UPDATE team_accounts SET username=? WHERE id=?')
      .run(username, req.session.teamAccountId);
    if (!result.changes) return apiError(res, 'Akun tim tidak ditemukan.', 404);
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return apiError(res, 'Username sudah digunakan akun lain.', 409);
    throw error;
  }
  req.session.teamUsername = username;
  res.json({ ok: true, username });
});
app.post('/api/team/change-password', requireTeam, (req, res, next) => {
  const currentPassword = String(req.body?.current_password ?? '');
  const newPassword = String(req.body?.new_password ?? '');
  if (newPassword.length < 8 || newPassword.length > 200) {
    return apiError(res, 'Password baru harus 8–200 karakter.');
  }
  const team = db.prepare('SELECT password_hash,auth_version FROM team_accounts WHERE id=?')
    .get(req.session.teamAccountId);
  if (!team || !bcrypt.compareSync(currentPassword, team.password_hash)) {
    return apiError(res, 'Password saat ini salah.', 401);
  }
  const nextVersion = team.auth_version + 1;
  db.transaction(() => {
    db.prepare(`UPDATE team_accounts SET password_hash=?,auth_version=?
      WHERE id=? AND auth_version=?`).run(
      bcrypt.hashSync(newPassword, 12), nextVersion, req.session.teamAccountId, team.auth_version
    );
    db.prepare('DELETE FROM team_password_resets WHERE team_account_id=?')
      .run(req.session.teamAccountId);
  })();
  req.session.teamAuthVersion = nextVersion;
  req.session.save(error => {
    if (error) return next(error);
    res.json({ ok: true, message: 'Password berhasil diperbarui. Sesi pada perangkat lain telah dikeluarkan.' });
  });
});
app.put('/api/team/logo', requireTeam, rosterPhotoLimiter, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '1mb'
}), async (req, res, next) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return apiError(res, 'Pilih logo tim PNG, JPG, atau WEBP.');
  const image = logoContentTypes.get(req.get('content-type'));
  if (!image || !image.signature(req.body)) return apiError(res, 'File logo tidak valid. Gunakan PNG, JPG, atau WEBP.');
  const filename = `${randomUUID()}.${image.extension}`;
  let previous;
  try {
    await fs.promises.writeFile(path.join(TEAM_LOGOS_DIR, filename), req.body, { flag: 'wx' });
    previous = db.prepare('SELECT logo_name FROM team_accounts WHERE id=?').get(req.session.teamAccountId);
    if (!previous) {
      await removeStoredLogo(filename);
      return apiError(res, 'Akun tim tidak ditemukan.', 404);
    }
    db.prepare('UPDATE team_accounts SET logo_name=? WHERE id=?').run(filename, req.session.teamAccountId);
  } catch (error) {
    try { await removeStoredLogo(filename); }
    catch (cleanupError) { console.error('Gagal membersihkan logo akun tim yang tidak tersimpan:', cleanupError); }
    return next(error);
  }
  if (previous.logo_name) {
    try { await removeLogoIfUnused(previous.logo_name); }
    catch (error) { console.error('Gagal membersihkan logo akun tim sebelumnya:', error); }
  }
  res.json({ ok: true, logo_name: filename });
});
app.post('/api/team/players', requireTeam, (req, res) => {
  const teamId = req.session.teamAccountId;
  const name = capitalizeWords(req.body?.name, 100);
  const position = capitalizeWords(req.body?.position, 60);
  const birthPlace = cleanText(req.body?.birth_place, 100);
  const birthDate = String(req.body?.birth_date ?? '');
  const nik = String(req.body?.nik ?? '').trim();
  const number = Number(req.body?.number);
  if (!name || !position || !birthPlace || !validBirthDate(birthDate) ||
      !/^\d{16}$/.test(nik) || req.body?.number === '' ||
      !Number.isInteger(number) || number < 0 || number > 9999) {
    return apiError(res, 'Lengkapi nama, nomor, posisi, tempat/tanggal lahir, dan NIK 16 digit yang valid.');
  }
  if (db.prepare('SELECT COUNT(*) AS count FROM team_account_players WHERE team_account_id=?').get(teamId).count >= MAX_TEAM_PLAYERS) {
    return apiError(res, `Maksimal ${MAX_TEAM_PLAYERS} pemain untuk satu tim.`, 409);
  }
  const createPlayer = db.transaction(() => {
    const result = db.prepare(`INSERT INTO team_account_players(
        team_account_id,player_name,jersey_number,position,birth_place,birth_date,nik
      ) VALUES(?,?,?,?,?,?,?)`).run(teamId, name, number, position, birthPlace, birthDate, nik);
    const id = Number(result.lastInsertRowid);
    syncTeamProfilePassMember(teamId, 'team_player', id);
    return id;
  });
  const id = createPlayer();
  res.status(201).json({
    id, name, number, position,
    birth_place: birthPlace, birth_date: birthDate, nik,
    photo_name: null, verified: 0, verified_at: null
  });
});
app.put('/api/team/players/:id', requireTeam, (req, res) => {
  const id = Number(req.params.id);
  const teamId = req.session.teamAccountId;
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID pemain tidak valid.');
  const name = capitalizeWords(req.body?.name, 100);
  const position = capitalizeWords(req.body?.position, 60);
  const birthPlace = cleanText(req.body?.birth_place, 100);
  const birthDate = String(req.body?.birth_date ?? '');
  const nik = String(req.body?.nik ?? '').trim();
  const number = Number(req.body?.number);
  if (!name || !position || !birthPlace || !validBirthDate(birthDate) ||
      !/^\d{16}$/.test(nik) || req.body?.number === '' ||
      !Number.isInteger(number) || number < 0 || number > 9999) {
    return apiError(res, 'Lengkapi nama, nomor, posisi, tempat/tanggal lahir, dan NIK 16 digit yang valid.');
  }
  const player = db.prepare(`SELECT photo_name,verified,player_name,jersey_number,position,
      birth_place,birth_date,nik FROM team_account_players
    WHERE id=? AND team_account_id=?`).get(id, teamId);
  if (!player) return apiError(res, 'Pemain tidak ditemukan.', 404);
  if (Number(player.verified) === 1) {
    const permission = db.prepare('SELECT player_edit_allowed FROM team_accounts WHERE id=?').get(teamId)?.player_edit_allowed;
    if (!Number(permission)) {
      const unchanged = String(player.player_name) === name &&
        String(player.position) === position &&
        String(player.birth_place) === birthPlace &&
        String(player.birth_date) === birthDate &&
        String(player.nik) === nik;
      if (!unchanged) {
        return apiError(res, 'Pemain terverifikasi hanya dapat mengubah nomor punggung.', 409);
      }
      db.prepare(`UPDATE team_account_players SET jersey_number=? WHERE id=? AND team_account_id=? AND verified=1`)
        .run(number, id, teamId);
      syncIflPassMembers();
      syncTeamProfilePassMember(teamId, 'team_player', id);
      return res.json({
        id, name: player.player_name, number, position: player.position,
        birth_place: player.birth_place, birth_date: player.birth_date,
        nik: player.nik, photo_name: player.photo_name, verified: 1,
        verified_at: player.verified_at || null
      });
    }
    db.prepare(`UPDATE team_account_players SET player_name=?,jersey_number=?,position=?,
        birth_place=?,birth_date=?,nik=? WHERE id=? AND team_account_id=? AND verified=1`)
      .run(name, number, position, birthPlace, birthDate, nik, id, teamId);
    syncIflPassMembers();
    syncTeamProfilePassMember(teamId, 'team_player', id);
    return res.json({
      id, name, number, position, birth_place: birthPlace, birth_date: birthDate,
      nik, photo_name: player.photo_name, verified: 1,
      verified_at: player.verified_at || null
    });
  }
  const update = db.prepare(`UPDATE team_account_players SET player_name=?,jersey_number=?,position=?,
      birth_place=?,birth_date=?,nik=?,verified=0,verified_at=NULL,verified_by_admin_id=NULL
      WHERE id=? AND team_account_id=? AND verified=0`)
    .run(name, number, position, birthPlace, birthDate, nik, id, teamId);
  if (!update.changes) return apiError(res, 'Pemain sudah terverifikasi admin dan tidak dapat diubah.', 409);
  syncTeamProfilePassMember(teamId, 'team_player', id);
  res.json({
    id, name, number, position, birth_place: birthPlace, birth_date: birthDate,
    nik, photo_name: player.photo_name, verified: 0, verified_at: null
  });
});
app.get('/api/team/players/:id/photo', requireTeam, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID pemain tidak valid.');
  const player = db.prepare('SELECT photo_name FROM team_account_players WHERE id=? AND team_account_id=?')
    .get(id, req.session.teamAccountId);
  if (!player || !storedLogoName(player.photo_name)) return apiError(res, 'Foto pemain tidak ditemukan.', 404);
  res.set('Cache-Control', 'private, no-store');
  res.sendFile(path.join(TEAM_LOGOS_DIR, player.photo_name));
});
app.put('/api/team/players/:id/photo', requireTeam, rosterPhotoLimiter, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '2mb'
}), async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID pemain tidak valid.');
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return apiError(res, 'Pilih foto pemain PNG, JPG, atau WEBP.');
  const image = logoContentTypes.get(req.get('content-type'));
  if (!image || !image.signature(req.body)) return apiError(res, 'File foto tidak valid. Gunakan PNG, JPG, atau WEBP.');
  const player = db.prepare('SELECT photo_name,verified FROM team_account_players WHERE id=? AND team_account_id=?')
    .get(id, req.session.teamAccountId);
  if (!player) return apiError(res, 'Pemain tidak ditemukan.', 404);
  const permission = db.prepare('SELECT player_edit_allowed FROM team_accounts WHERE id=?').get(req.session.teamAccountId)?.player_edit_allowed;
  if (player.verified && !Number(permission)) {
    return apiError(res, 'Pemain sudah terverifikasi admin dan tidak dapat diubah.', 409);
  }
  const filename = `${randomUUID()}.${image.extension}`;
  try {
    await fs.promises.writeFile(path.join(TEAM_LOGOS_DIR, filename), req.body, { flag: 'wx' });
    const update = db.prepare('UPDATE team_account_players SET photo_name=? WHERE id=? AND team_account_id=?')
      .run(filename, id, req.session.teamAccountId);
    if (!update.changes) {
      await removeStoredLogo(filename);
      return apiError(res, 'Pemain sudah terverifikasi admin dan tidak dapat diubah.', 409);
    }
  } catch (error) {
    try { await removeStoredLogo(filename); }
    catch (cleanupError) { console.error('Gagal membersihkan foto pemain yang tidak tersimpan:', cleanupError); }
    return next(error);
  }
  if (player.photo_name) await removeLogoIfUnused(player.photo_name);
  try {
    syncTeamProfilePassMember(req.session.teamAccountId, 'team_player', id);
  } catch (error) {
    return next(error);
  }
  res.json({ ok: true, photo_name: filename });
});
app.delete('/api/team/players/:id', requireTeam, async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID pemain tidak valid.');
  const player = db.prepare('SELECT photo_name FROM team_account_players WHERE id=? AND team_account_id=?')
    .get(id, req.session.teamAccountId);
  if (!player) return apiError(res, 'Pemain tidak ditemukan.', 404);
  db.prepare('DELETE FROM team_account_players WHERE id=? AND team_account_id=?')
    .run(id, req.session.teamAccountId);
  if (player.photo_name) {
    try { await removeLogoIfUnused(player.photo_name); }
    catch (error) { return next(error); }
  }
  res.json({ ok: true });
});
app.post('/api/team/staff', requireTeam, (req, res) => {
  const teamId = req.session.teamAccountId;
  const name = capitalizeWords(req.body?.name, 100);
  const position = capitalizeWords(req.body?.position, 60);
  const roleValue = cleanText(req.body?.role, 20).toLocaleLowerCase('id-ID');
  const role = roleValue === 'pelatih' ? 'Pelatih' : roleValue === 'ofisial' ? 'Ofisial' : '';
  if (!name || !position || !role) return apiError(res, 'Nama, peran, dan jabatan staf wajib diisi.');
  if (db.prepare('SELECT COUNT(*) AS count FROM team_account_staff WHERE team_account_id=?').get(teamId).count >= 10) {
    return apiError(res, 'Maksimal 10 staf untuk satu tim.', 409);
  }
  const createStaff = db.transaction(() => {
    const result = db.prepare(`INSERT INTO team_account_staff(team_account_id,staff_name,role,position)
      VALUES(?,?,?,?)`).run(teamId, name, role, position);
    const id = Number(result.lastInsertRowid);
    const passMember = syncTeamProfilePassMember(teamId, 'team_staff', id);
    const member = passMember?.member || db.prepare(`SELECT id FROM ifl_members
      WHERE source_type='team_staff' AND source_id=?`).get(id);
    const account = member ? ensureParticipantAccount({
      id: member.id, source_id: id, source_type: 'team_staff',
      member_name: name, team_name: db.prepare('SELECT team_name FROM team_accounts WHERE id=?').get(teamId)?.team_name || ''
    }) : null;
    return {
      id,
      participantAccount: account?.created
        ? { username: account.username, password: account.password }
        : null
    };
  });
  const { id, participantAccount } = createStaff();
  res.status(201).json({
    id, name, role, position, photo_name: null,
    ...(participantAccount ? { participant_account: {
      username: participantAccount.username, password: participantAccount.password
    } } : {})
  });
});
app.put('/api/team/staff/:id', requireTeam, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID staf tidak valid.');
  const existing = db.prepare('SELECT id FROM team_account_staff WHERE id=? AND team_account_id=?')
    .get(id, req.session.teamAccountId);
  if (!existing) return apiError(res, 'Staf tidak ditemukan.', 404);
  const name = capitalizeWords(req.body?.name, 100);
  const position = capitalizeWords(req.body?.position, 60);
  const roleValue = cleanText(req.body?.role, 20).toLocaleLowerCase('id-ID');
  const role = roleValue === 'pelatih' ? 'Pelatih' : roleValue === 'ofisial' ? 'Ofisial' : '';
  if (!name || !position || !role) return apiError(res, 'Nama, peran, dan jabatan staf wajib diisi.');
  db.prepare(`UPDATE team_account_staff SET staff_name=?,role=?,position=?
    WHERE id=? AND team_account_id=?`)
    .run(name, role, position, id, req.session.teamAccountId);
  syncTeamProfilePassMember(req.session.teamAccountId, 'team_staff', id);
  const member = db.prepare('SELECT photo_name FROM team_account_staff WHERE id=? AND team_account_id=?')
    .get(id, req.session.teamAccountId);
  res.json({ id, name, role, position, photo_name: member?.photo_name || null });
});
app.put('/api/team/staff/:id/photo', requireTeam, rosterPhotoLimiter, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '2mb'
}), async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID staf tidak valid.');
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return apiError(res, 'Pilih foto staf PNG, JPG, atau WEBP.');
  const image = logoContentTypes.get(req.get('content-type'));
  if (!image || !image.signature(req.body)) return apiError(res, 'File foto tidak valid. Gunakan PNG, JPG, atau WEBP.');
  const member = db.prepare('SELECT photo_name FROM team_account_staff WHERE id=? AND team_account_id=?')
    .get(id, req.session.teamAccountId);
  if (!member) return apiError(res, 'Staf tidak ditemukan.', 404);
  const filename = `${randomUUID()}.${image.extension}`;
  try {
    await fs.promises.writeFile(path.join(TEAM_LOGOS_DIR, filename), req.body, { flag: 'wx' });
    const update = db.prepare('UPDATE team_account_staff SET photo_name=? WHERE id=? AND team_account_id=?')
      .run(filename, id, req.session.teamAccountId);
    if (!update.changes) {
      await removeStoredLogo(filename);
      return apiError(res, 'Staf tidak ditemukan.', 404);
    }
  } catch (error) {
    try { await removeStoredLogo(filename); } catch (cleanupError) {
      console.error('Gagal membersihkan foto staf yang tidak tersimpan:', cleanupError);
    }
    return next(error);
  }
  if (member.photo_name) await removeLogoIfUnused(member.photo_name);
  try {
    syncTeamProfilePassMember(req.session.teamAccountId, 'team_staff', id);
  } catch (error) {
    return next(error);
  }
  res.json({ ok: true, photo_name: filename });
});
app.delete('/api/team/staff/:id', requireTeam, async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID staf tidak valid.');
  const member = db.prepare('SELECT photo_name FROM team_account_staff WHERE id=? AND team_account_id=?')
    .get(id, req.session.teamAccountId);
  if (!member) return apiError(res, 'Staf tidak ditemukan.', 404);
  const result = db.prepare('DELETE FROM team_account_staff WHERE id=? AND team_account_id=?')
    .run(id, req.session.teamAccountId);
  if (!result.changes) return apiError(res, 'Staf tidak ditemukan.', 404);
  if (member.photo_name) {
    try { await removeLogoIfUnused(member.photo_name); } catch (error) { return next(error); }
  }
  res.json({ ok: true });
});

app.get('/api/admin/team-players', requireAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const players = db.prepare(`SELECT p.id,p.team_account_id,p.player_name AS name,
    p.jersey_number AS number,p.position,p.birth_place,p.birth_date,p.nik,p.photo_name,
    p.verified,p.verified_at,p.created_at,t.team_name,t.team_type
    FROM team_account_players p JOIN team_accounts t ON t.id=p.team_account_id
    ORDER BY p.verified ASC,t.team_name COLLATE NOCASE,p.jersey_number,p.id`).all();
  res.json(players);
});
app.get('/api/admin/teams', requireAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const teams = db.prepare(`SELECT id,team_name,team_type,logo_name,username,player_edit_allowed,created_at
    FROM team_accounts ORDER BY team_name COLLATE NOCASE`).all();
  const players = db.prepare(`SELECT id,team_account_id,player_name AS name,jersey_number AS number,
    position,birth_place,birth_date,nik,photo_name,verified,verified_at,created_at
    FROM team_account_players ORDER BY jersey_number,id`).all();
  const staff = db.prepare(`SELECT id,team_account_id,staff_name AS name,role,position,photo_name,created_at
    FROM team_account_staff ORDER BY role,id`).all();
  res.json({
    teams: teams.map(team => ({
      ...team,
      players: players.filter(player => player.team_account_id === team.id),
      staff: staff.filter(member => member.team_account_id === team.id)
    }))
  });
});
app.put('/api/admin/teams/:id/player-edit-permission', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID tim tidak valid.');
  if (typeof req.body?.allowed !== 'boolean') return apiError(res, 'Izin edit pemain tidak valid.');
  const update = db.prepare('UPDATE team_accounts SET player_edit_allowed=? WHERE id=?')
    .run(req.body.allowed ? 1 : 0, id);
  if (!update.changes) return apiError(res, 'Akun tim tidak ditemukan.', 404);
  res.json({ ok: true, player_edit_allowed: req.body.allowed ? 1 : 0 });
});
app.post('/api/admin/teams', requireAdmin, (req, res) => {
  const rawTeamName = String(req.body?.team_name ?? '').trim();
  const teamName = capitalizeWords(rawTeamName, 100);
  const teamType = req.body?.team_type === 'Student' ? 'Student'
    : req.body?.team_type === 'Club' ? 'Club' : '';
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  if (!validTeamAccountName(rawTeamName)) {
    return apiError(res, 'Nama tim wajib diisi dan maksimal 100 karakter.');
  }
  if (!['Club', 'Student'].includes(teamType)) {
    return apiError(res, 'Pilih jenis tim Club atau Student.');
  }
  if (!validTeamUsername(username)) {
    return apiError(res, 'Username harus 3–254 karakter dan hanya boleh berisi huruf, angka, titik, garis bawah, @, +, atau -.');
  }
  if (password.length < 8 || password.length > 200) {
    return apiError(res, 'Password awal harus terdiri dari 8–200 karakter.');
  }
  try {
    const result = db.prepare(`INSERT INTO team_accounts(username,password_hash,team_name,team_type)
      VALUES(?,?,?,?)`).run(username, bcrypt.hashSync(password, 12), teamName, teamType);
    res.status(201).json({
      ok: true,
      team: { id: Number(result.lastInsertRowid), team_name: teamName, team_type: teamType, username }
    });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return apiError(res, 'Nama tim atau username sudah digunakan.', 409);
    }
    throw error;
  }
});
app.post('/api/admin/teams/:id/reset-password', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const password = String(req.body?.password ?? '');
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID akun tidak valid.');
  if (password.length < 8 || password.length > 200) {
    return apiError(res, 'Password baru harus terdiri dari 8–200 karakter.');
  }
  const result = db.transaction(() => {
    const update = db.prepare(`UPDATE team_accounts
      SET password_hash=?,auth_version=auth_version+1 WHERE id=?`)
      .run(bcrypt.hashSync(password, 12), id);
    if (!update.changes) return false;
    db.prepare('DELETE FROM team_password_resets WHERE team_account_id=?').run(id);
    return true;
  })();
  if (!result) return apiError(res, 'Akun tim tidak ditemukan.', 404);
  res.json({ ok: true, message: 'Password akun berhasil direset. Sesi tim yang sedang aktif telah dikeluarkan.' });
});
app.put('/api/admin/teams/:id/username', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const username = String(req.body?.username ?? '').trim();
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID akun tidak valid.');
  if (!validTeamUsername(username)) {
    return apiError(res, 'Username harus 3–254 karakter dan hanya boleh berisi huruf, angka, titik, garis bawah, @, +, atau -.');
  }
  try {
    const result = db.prepare('UPDATE team_accounts SET username=? WHERE id=?').run(username, id);
    if (!result.changes) return apiError(res, 'Akun tim tidak ditemukan.', 404);
    res.json({ ok: true, id, username });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return apiError(res, 'Username sudah digunakan akun lain.', 409);
    throw error;
  }
});
app.delete('/api/admin/teams/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID akun tidak valid.');

  const team = db.prepare(`SELECT id,logo_name FROM team_accounts WHERE id=?`).get(id);
  if (!team) return apiError(res, 'Akun tim tidak ditemukan.', 404);

  const storedNames = [
    team.logo_name,
    ...db.prepare('SELECT logo_name FROM participant_registrations WHERE team_account_id=?').all(id).map(row => row.logo_name),
    ...db.prepare('SELECT photo_name FROM team_account_players WHERE team_account_id=?').all(id).map(row => row.photo_name),
    ...db.prepare('SELECT photo_name FROM team_account_staff WHERE team_account_id=?').all(id).map(row => row.photo_name),
    ...db.prepare('SELECT photo_name FROM ifl_members WHERE team_account_id=?').all(id).map(row => row.photo_name),
    ...db.prepare(`SELECT logo_name FROM event_teams WHERE team_account_id=?`).all(id).map(row => row.logo_name)
  ].filter(Boolean);

  db.transaction(() => {
    db.prepare(`DELETE FROM ifl_member_cards
      WHERE member_id IN (SELECT id FROM ifl_members WHERE team_account_id=? )`).run(id);
    db.prepare('DELETE FROM ifl_members WHERE team_account_id=?').run(id);
    db.prepare('DELETE FROM event_teams WHERE team_account_id=?').run(id);
    db.prepare('DELETE FROM team_accounts WHERE id=?').run(id);
  })();

  for (const name of [...new Set(storedNames)]) await removeLogoIfUnused(name);
  res.json({ ok: true, message: 'Akun tim dan data terkait berhasil dihapus.' });
});
app.get('/api/admin/team-players/:id/photo', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID pemain tidak valid.');
  const player = db.prepare('SELECT photo_name FROM team_account_players WHERE id=?').get(id);
  if (!player || !storedLogoName(player.photo_name)) return apiError(res, 'Foto pemain tidak ditemukan.', 404);
  res.set('Cache-Control', 'private, no-store');
  res.sendFile(path.join(TEAM_LOGOS_DIR, player.photo_name));
});
app.put('/api/admin/team-players/:id/verification', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const verified = req.body?.verified;
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID pemain tidak valid.');
  if (typeof verified !== 'boolean') return apiError(res, 'Status verifikasi tidak valid.');
  const player = db.prepare(`SELECT player_name,position,birth_place,birth_date,nik,photo_name
    FROM team_account_players WHERE id=?`).get(id);
  if (!player) return apiError(res, 'Pemain tidak ditemukan.', 404);
  if (verified && (!player.player_name || !player.position || !player.birth_place ||
      !validBirthDate(player.birth_date) || !/^\d{16}$/.test(player.nik) ||
      !storedLogoName(player.photo_name))) {
    return apiError(res, 'Pemain belum dapat diverifikasi. Pastikan data dan foto lengkap.', 409);
  }
  db.prepare(`UPDATE team_account_players SET verified=?,verified_at=?,verified_by_admin_id=?
    WHERE id=?`).run(
    verified ? 1 : 0,
    verified ? new Date().toISOString() : null,
    verified ? req.session.adminId : null,
    id
  );
  const syncResult = verified ? syncIflPassMembers() : { issuedCards: {}, newAccounts: {} };
  const member = verified
    ? db.prepare(`SELECT id FROM ifl_members WHERE source_type='team_player' AND source_id=?`).get(id)
    : null;
  const account = member ? syncResult.newAccounts[member.id] : null;
  res.json({
    ok: true,
    id,
    verified,
    ...(member?.id && syncResult.issuedCards[member.id] ? { card_url: syncResult.issuedCards[member.id] } : {}),
    ...(account ? { participant_account: account } : {})
  });
});
app.put('/api/admin/team-players/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID pemain tidak valid.');
  const name = capitalizeWords(req.body?.name, 100);
  const position = capitalizeWords(req.body?.position, 60);
  const birthPlace = cleanText(req.body?.birth_place, 100);
  const birthDate = String(req.body?.birth_date ?? '');
  const nik = String(req.body?.nik ?? '').trim();
  const number = Number(req.body?.number);
  if (!name || !position || !birthPlace || !validBirthDate(birthDate) ||
      !/^\d{16}$/.test(nik) || req.body?.number === '' ||
      !Number.isInteger(number) || number < 0 || number > 9999) {
    return apiError(res, 'Lengkapi nama, nomor, posisi, tempat/tanggal lahir, dan NIK 16 digit yang valid.');
  }
  const player = db.prepare('SELECT photo_name FROM team_account_players WHERE id=?').get(id);
  if (!player) return apiError(res, 'Pemain tidak ditemukan.', 404);
  db.prepare(`UPDATE team_account_players SET player_name=?,jersey_number=?,position=?,
      birth_place=?,birth_date=?,nik=?,verified=0,verified_at=NULL,verified_by_admin_id=NULL
    WHERE id=?`).run(name, number, position, birthPlace, birthDate, nik, id);
  res.json({ id, name, number, position, birth_place: birthPlace, birth_date: birthDate,
    nik, photo_name: player.photo_name, verified: 0, verified_at: null });
});
app.put('/api/admin/team-players/:id/photo', requireAdmin, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '2mb'
}), async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID pemain tidak valid.');
  const image = logoContentTypes.get(req.get('content-type'));
  if (!Buffer.isBuffer(req.body) || !req.body.length || !image || !image.signature(req.body)) {
    return apiError(res, 'File foto tidak valid. Gunakan PNG, JPG, atau WEBP.');
  }
  const player = db.prepare('SELECT photo_name FROM team_account_players WHERE id=?').get(id);
  if (!player) return apiError(res, 'Pemain tidak ditemukan.', 404);
  const filename = `${randomUUID()}.${image.extension}`;
  try {
    await fs.promises.writeFile(path.join(TEAM_LOGOS_DIR, filename), req.body, { flag: 'wx' });
    db.prepare('UPDATE team_account_players SET photo_name=?,verified=0,verified_at=NULL,verified_by_admin_id=NULL WHERE id=?')
      .run(filename, id);
  } catch (error) {
    try { await removeStoredLogo(filename); } catch (cleanupError) { console.error(cleanupError); }
    return next(error);
  }
  if (player.photo_name) await removeLogoIfUnused(player.photo_name);
  res.json({ ok: true, photo_name: filename });
});
app.delete('/api/admin/team-players/:id', requireAdmin, async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID pemain tidak valid.');
  const player = db.prepare('SELECT photo_name FROM team_account_players WHERE id=?').get(id);
  if (!player) return apiError(res, 'Pemain tidak ditemukan.', 404);
  db.prepare('DELETE FROM team_account_players WHERE id=?').run(id);
  if (player.photo_name) {
    try { await removeLogoIfUnused(player.photo_name); } catch (error) { return next(error); }
  }
  res.json({ ok: true });
});
app.put('/api/admin/team-staff/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID staf tidak valid.');
  const existing = db.prepare('SELECT id FROM team_account_staff WHERE id=?').get(id);
  if (!existing) return apiError(res, 'Staf tidak ditemukan.', 404);
  const name = capitalizeWords(req.body?.name, 100);
  const position = capitalizeWords(req.body?.position, 60);
  const roleValue = cleanText(req.body?.role, 20).toLocaleLowerCase('id-ID');
  const role = roleValue === 'pelatih' ? 'Pelatih' : roleValue === 'ofisial' ? 'Ofisial' : '';
  if (!name || !position || !role) return apiError(res, 'Nama, peran, dan jabatan staf wajib diisi.');
  db.prepare(`UPDATE team_account_staff SET staff_name=?,role=?,position=? WHERE id=?`)
    .run(name, role, position, id);
  const member = db.prepare('SELECT photo_name FROM team_account_staff WHERE id=?').get(id);
  res.json({ id, name, role, position, photo_name: member?.photo_name || null });
});
app.put('/api/admin/team-staff/:id/photo', requireAdmin, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '2mb'
}), async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID staf tidak valid.');
  const image = logoContentTypes.get(req.get('content-type'));
  if (!Buffer.isBuffer(req.body) || !req.body.length || !image || !image.signature(req.body)) {
    return apiError(res, 'File foto tidak valid. Gunakan PNG, JPG, atau WEBP.');
  }
  const member = db.prepare('SELECT photo_name FROM team_account_staff WHERE id=?').get(id);
  if (!member) return apiError(res, 'Staf tidak ditemukan.', 404);
  const filename = `${randomUUID()}.${image.extension}`;
  try {
    await fs.promises.writeFile(path.join(TEAM_LOGOS_DIR, filename), req.body, { flag: 'wx' });
    db.prepare('UPDATE team_account_staff SET photo_name=? WHERE id=?').run(filename, id);
  } catch (error) {
    try { await removeStoredLogo(filename); } catch (cleanupError) {
      console.error('Gagal membersihkan foto staf yang tidak tersimpan:', cleanupError);
    }
    return next(error);
  }
  if (member.photo_name) await removeLogoIfUnused(member.photo_name);
  res.json({ ok: true, photo_name: filename });
});
app.delete('/api/admin/team-staff/:id', requireAdmin, async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID staf tidak valid.');
  const member = db.prepare('SELECT photo_name FROM team_account_staff WHERE id=?').get(id);
  if (!member) return apiError(res, 'Staf tidak ditemukan.', 404);
  const result = db.prepare('DELETE FROM team_account_staff WHERE id=?').run(id);
  if (!result.changes) return apiError(res, 'Staf tidak ditemukan.', 404);
  if (member.photo_name) {
    try { await removeLogoIfUnused(member.photo_name); } catch (error) { return next(error); }
  }
  res.json({ ok: true });
});

app.get('/api/admin/voting', requireAdmin, (req, res) => {
  const events = db.prepare('SELECT id,title,categories FROM events ORDER BY start_date DESC,id DESC').all();
  const categories = events.flatMap(event => parseCategories(event.categories).map(category => {
    const control = db.prepare(`SELECT is_open,updated_at FROM voting_categories
      WHERE event_id=? AND event_category=?`).get(event.id, category);
    const count = db.prepare(`SELECT COUNT(*) AS votes FROM voting_votes
      WHERE event_id=? AND event_category=?`).get(event.id, category);
    return {
      event_id: event.id,
      event_title: event.title,
      event_category: category,
      is_open: Boolean(control?.is_open),
      updated_at: control?.updated_at || null,
      votes: count.votes
    };
  }));
  const payments = db.prepare(`SELECT p.id,p.voter_id,p.amount,p.points,p.status,p.proof_name,p.created_at,p.reviewed_at,
      p.provider_order_id,p.provider_status,
      v.name AS voter_name,v.email AS voter_email,v.whatsapp AS voter_whatsapp,a.username AS reviewer
    FROM voting_payments p
    JOIN voter_accounts v ON v.id=p.voter_id
    LEFT JOIN admins a ON a.id=p.reviewed_by_admin_id
    ORDER BY CASE p.status WHEN 'pending' THEN 0 ELSE 1 END,p.id DESC LIMIT 200`).all()
    .map(payment => ({
      ...payment,
      proof_url: votingImageName(payment.proof_name) ? `/api/voting/payments/${payment.id}/proof` : null
    }));
  const voters = db.prepare(`SELECT v.id,v.name,v.email,v.whatsapp,
      COALESCE(SUM(w.delta_points),0) AS balance
    FROM voter_accounts v
    LEFT JOIN voting_wallet_transactions w ON w.voter_id=v.id
    GROUP BY v.id,v.name,v.email,v.whatsapp
    ORDER BY v.name COLLATE NOCASE, v.id ASC`).all();
  const leaderboard = db.prepare(`SELECT e.title AS event_title,v.event_category,v.player_id,
      v.player_name,v.player_number,v.team_name,COUNT(*) AS points
    FROM voting_votes v LEFT JOIN events e ON e.id=v.event_id
    GROUP BY v.event_id,v.event_category,v.player_id,v.player_name,v.player_number,v.team_name,e.title
    ORDER BY points DESC,v.player_name COLLATE NOCASE LIMIT 100`).all();
  const recent_votes = db.prepare(`SELECT v.created_at,v.event_category,v.player_name,v.player_number,
      v.team_name,e.title AS event_title,a.name AS voter_name,a.email AS voter_email
    FROM voting_votes v
    JOIN voter_accounts a ON a.id=v.voter_id
    LEFT JOIN events e ON e.id=v.event_id
    ORDER BY v.id DESC LIMIT 200`).all();
  const stats = {
    voters: db.prepare('SELECT COUNT(*) AS count FROM voter_accounts').get().count,
    pending_payments: db.prepare("SELECT COUNT(*) AS count FROM voting_payments WHERE status='pending'").get().count,
    approved_points: db.prepare("SELECT COALESCE(SUM(points),0) AS count FROM voting_payments WHERE status='approved'").get().count,
    votes: db.prepare('SELECT COUNT(*) AS count FROM voting_votes').get().count,
    points_in_wallet: db.prepare('SELECT COALESCE(SUM(delta_points),0) AS count FROM voting_wallet_transactions').get().count
  };
  const config = db.prepare('SELECT qris_instructions,qris_image_name FROM voting_config WHERE id=1').get();
  res.set('Cache-Control', 'no-store');
  res.json({
    stats,
    categories,
    payments,
    voters,
    leaderboard,
    recent_votes,
    qris_instructions: config?.qris_instructions || '',
    qris_image_url: votingImageName(config?.qris_image_name) ? '/api/voting/qris' : null,
    payment_mode: MIDTRANS_SERVER_KEY ? 'automatic' : 'manual',
    midtrans_environment: MIDTRANS_ENV
  });
});
app.post('/api/admin/voting/points', requireAdmin, (req, res) => {
  const voterId = Number(req.body?.voter_id);
  const deltaPoints = Number(req.body?.delta_points);
  const description = cleanText(req.body?.description, 200) || 'Penambahan poin voting manual oleh admin';
  if (!Number.isInteger(voterId) || voterId < 1) return apiError(res, 'Pemilih tidak valid.', 400);
  if (!Number.isInteger(deltaPoints) || deltaPoints <= 0 || deltaPoints > 10000) {
    return apiError(res, 'Jumlah poin manual harus bilangan bulat antara 1 dan 10000.', 400);
  }
  const voter = db.prepare('SELECT id FROM voter_accounts WHERE id=?').get(voterId);
  if (!voter) return apiError(res, 'Akun pemilih tidak ditemukan.', 404);

  const paymentId = Number(db.prepare(`INSERT INTO voting_payments(voter_id,amount,points,status,reviewed_by_admin_id,reviewed_at)
    VALUES(?,?,?,?,?,CURRENT_TIMESTAMP)`).run(
    voterId,
    deltaPoints * 1000,
    deltaPoints,
    'approved',
    req.session.adminId
  ).lastInsertRowid);

  db.prepare(`INSERT INTO voting_wallet_transactions(voter_id,delta_points,payment_id,description)
    VALUES(?,?,?,?)`).run(voterId, deltaPoints, paymentId, description);
  res.json({ ok: true, voter_id: voterId, delta_points: deltaPoints, payment_id: paymentId, description });
});
app.put('/api/admin/voting/categories', requireAdmin, (req, res) => {
  const eventId = Number(req.body?.event_id);
  const category = validEventCategory(eventId, req.body?.event_category);
  const isOpen = req.body?.is_open;
  if (!category || typeof isOpen !== 'boolean') return apiError(res, 'Event, kategori, atau status voting tidak valid.');
  if (isOpen) {
    const rosterPlayers = db.prepare(`SELECT COUNT(*) AS count
      FROM event_teams t
      JOIN team_roster_submissions s ON s.event_team_id=t.id AND s.status='approved'
        AND s.id=(SELECT MAX(latest.id) FROM team_roster_submissions latest
          WHERE latest.event_team_id=t.id AND latest.status='approved')
      JOIN team_roster_players p ON p.submission_id=s.id
      WHERE t.event_id=? AND t.event_category=?`).get(eventId, category).count;
    if (!rosterPlayers) return apiError(res, 'Kategori belum memiliki roster pemain yang disetujui.', 409);
  }
  db.prepare(`INSERT INTO voting_categories(event_id,event_category,is_open,updated_at)
    VALUES(?,?,?,CURRENT_TIMESTAMP)
    ON CONFLICT(event_id,event_category) DO UPDATE SET
      is_open=excluded.is_open,updated_at=CURRENT_TIMESTAMP`).run(eventId, category, Number(isOpen));
  res.json({ ok: true, event_id: eventId, event_category: category, is_open: isOpen });
});
app.put('/api/admin/voting/config', requireAdmin, (req, res) => {
  const instructions = cleanText(req.body?.qris_instructions, 1000);
  db.prepare('UPDATE voting_config SET qris_instructions=? WHERE id=1').run(instructions);
  res.json({ ok: true });
});
app.put('/api/admin/voting/qris', requireAdmin, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '2mb'
}), async (req, res, next) => {
  const contentType = req.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!req.body?.length || !validImageUpload(contentType, req.body)) {
    return apiError(res, 'Unggah QRIS PNG, JPG, atau WEBP yang valid.');
  }
  const filename = `${randomUUID()}.${votingImageExtension(contentType)}`;
  try {
    await fs.promises.writeFile(path.join(VOTING_ASSETS_DIR, filename), req.body, { flag: 'wx' });
    const old = db.prepare('SELECT qris_image_name FROM voting_config WHERE id=1').get();
    db.prepare('UPDATE voting_config SET qris_image_name=? WHERE id=1').run(filename);
    if (votingImageName(old?.qris_image_name)) {
      fs.promises.unlink(path.join(VOTING_ASSETS_DIR, old.qris_image_name))
        .catch(error => console.error('Gagal menghapus QRIS lama:', error));
    }
    res.json({ ok: true, qris_image_url: '/api/voting/qris' });
  } catch (error) {
    return next(error);
  }
});
app.delete('/api/admin/voting/qris', requireAdmin, (req, res) => {
  const config = db.prepare('SELECT qris_image_name FROM voting_config WHERE id=1').get();
  db.prepare('UPDATE voting_config SET qris_image_name=NULL WHERE id=1').run();
  if (votingImageName(config?.qris_image_name)) {
    fs.promises.unlink(path.join(VOTING_ASSETS_DIR, config.qris_image_name))
      .catch(error => console.error('Gagal menghapus QRIS:', error));
  }
  res.json({ ok: true });
});
app.put('/api/admin/voting/payments/:id/review', requireAdmin, (req, res) => {
  const paymentId = Number(req.params.id);
  const status = req.body?.status;
  if (!Number.isInteger(paymentId) || paymentId < 1 || !['approved', 'rejected'].includes(status)) {
    return apiError(res, 'Keputusan verifikasi transaksi tidak valid.');
  }
  const review = db.transaction(() => {
    const payment = db.prepare(`SELECT id,voter_id,points,status,proof_name,provider_order_id
      FROM voting_payments WHERE id=?`).get(paymentId);
    if (!payment) return { error: 'Transaksi tidak ditemukan.', status: 404 };
    if (payment.status !== 'pending') return { error: 'Transaksi sudah pernah diproses.', status: 409 };
    if (payment.provider_order_id) return { error: 'Transaksi QRIS otomatis hanya dapat diverifikasi oleh Midtrans.', status: 409 };
    if (status === 'approved' && !votingImageName(payment.proof_name)) {
      return { error: 'Transaksi belum memiliki bukti pembayaran.', status: 409 };
    }
    const updated = db.prepare(`UPDATE voting_payments
      SET status=?,reviewed_by_admin_id=?,reviewed_at=CURRENT_TIMESTAMP
      WHERE id=? AND status='pending'`).run(status, req.session.adminId, paymentId);
    if (!updated.changes) return { error: 'Transaksi sudah pernah diproses.', status: 409 };
    if (status === 'approved') {
      db.prepare(`INSERT INTO voting_wallet_transactions(voter_id,delta_points,payment_id,description)
        VALUES(?,?,?,?)`).run(
        payment.voter_id,
        payment.points,
        paymentId,
        `Voucher voting Rp${payment.points * 1000}`
      );
    }
    return { ok: true, status };
  }).immediate;
  const result = review();
  if (result.error) return apiError(res, result.error, result.status);
  res.json(result);
});

app.get('/api/admin/data', requireAdmin, (req, res) => {
  const events = db.prepare(`SELECT e.*,
    (SELECT COUNT(*) FROM participant_registrations r WHERE r.event_id=e.id AND r.status='pending') AS pending_registration_count
    FROM events e ORDER BY e.start_date DESC, e.id DESC`).all().map(event => ({
    ...publicEvent(event),
    registration_token: event.registration_token,
    pending_registration_count: event.pending_registration_count
  }));
  const matches = getPublicMatches().sort((a, b) =>
    (b.match_date + b.match_time).localeCompare(a.match_date + a.match_time) || b.id - a.id
  );
  const event_teams_with_rosters = db.prepare('SELECT DISTINCT event_id FROM event_teams').all()
    .flatMap(({ event_id }) => getPublicParticipants(event_id, true));
  const settings = Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(x => [x.key, x.value]));
  const sponsors = db.prepare('SELECT id,name,role,logo_name,link_url FROM sponsors ORDER BY id').all();
  const competition_configs = db.prepare('SELECT * FROM competition_configs ORDER BY event_id,event_category').all();
  const standings = Object.fromEntries(events.map(event => [event.id, Object.fromEntries(
    event.categories.map(category => [category, buildGroupStandings(matches.filter(match =>
      match.event_id === event.id && match.event_category === category &&
      (match.phase === 'group' || match.phase === 'league')
    ), { unified: true })])
  )]));
  const participant_registrations = db.prepare(`SELECT r.*,e.title AS event_title
    FROM participant_registrations r JOIN events e ON e.id=r.event_id
    WHERE r.status IN ('pending','approved')
    ORDER BY r.created_at DESC,r.id DESC`).all().map(registration => {
    let roster = null;
    if (registration.status === 'approved') {
      const { team } = resolveEventTeamForRegistration(registration);
      const submission = team && db.prepare(`SELECT id FROM team_roster_submissions
        WHERE event_team_id=? AND status='approved' ORDER BY id DESC LIMIT 1`).get(team.id);
      if (submission) {
        const players = db.prepare(`SELECT id,player_name AS name,jersey_number AS number,position,
          birth_info,birth_place,birth_date,photo_name AS photo
          FROM team_roster_players WHERE submission_id=? ORDER BY sort_order,id`).all(submission.id)
          .map(player => ({
            ...player,
            birth_info: combinedBirthInfo(player.birth_info, player.birth_place, player.birth_date)
          }));
        roster = {
          players,
          staff: db.prepare(`SELECT id,staff_name AS name,role,position,photo_name AS photo
            FROM team_roster_staff WHERE submission_id=? ORDER BY sort_order,id`).all(submission.id)
        };
      }
    } else {
      const intake = db.prepare(`SELECT players_json,staff_json FROM participant_roster_intakes
        WHERE registration_id=?`).get(registration.id);
      if (intake) {
        const players = JSON.parse(intake.players_json).map(player => {
          const playerId = Number(player.team_account_player_id || player.id || 0);
          const accountPlayer = playerId > 0 && registration.team_account_id
            ? db.prepare('SELECT verified FROM team_account_players WHERE id=? AND team_account_id=?')
              .get(playerId, registration.team_account_id)
            : null;
          return {
            ...player,
            birth_info: combinedBirthInfo(player.birth_info, player.birth_place, player.birth_date),
            verified: accountPlayer ? Number(accountPlayer.verified) === 1 : Number(player.verified) === 1
          };
        });
        roster = {
          players,
          staff: JSON.parse(intake.staff_json)
        };
      }
    }
    return {
      ...registration,
      roster
    };
  });
  res.json({
    events, matches, event_teams: event_teams_with_rosters, settings,
    sponsors, competition_configs, standings, participant_registrations, username: req.session.username
  });
});

app.put('/api/admin/standings', requireAdmin, (req, res) => {
  const body = req.body || {};
  const eventId = Number(body.event_id);
  const category = validEventCategory(eventId, body.event_category);
  const status = cleanText(body.status, 20);
  if (!Number.isInteger(eventId) || eventId < 1 || !category) {
    return apiError(res, 'Event dan kategori wajib dipilih.');
  }
  if (!['draft', 'published'].includes(status)) {
    return apiError(res, 'Status klasemen tidak valid.');
  }
  db.prepare(`INSERT INTO competition_configs(event_id,event_category,standings_status)
    VALUES(?,?,?) ON CONFLICT(event_id,event_category) DO UPDATE SET
    standings_status=excluded.standings_status`).run(eventId, category, status);
  res.json({ ok: true, event_id: eventId, event_category: category, status });
});

app.post('/api/admin/events/:id/prepare-playoff-matches', requireAdmin, (req, res) => {
  const eventId = Number(req.params.id);
  const event = Number.isInteger(eventId) && eventId > 0
    ? db.prepare('SELECT * FROM events WHERE id=?').get(eventId)
    : null;
  if (!event) return apiError(res, 'Event tidak ditemukan.', 404);
  const category = validEventCategory(eventId, req.body?.event_category);
  if (!category) return apiError(res, 'Kategori event tidak valid.');
  if (!IFLPlayoff.normalizeName(event.title).includes('iflstudentseries7')) {
    return apiError(res, 'Penyiapan playoff otomatis hanya tersedia untuk IFL Student Series 7.');
  }

  const leagueMatches = db.prepare(`SELECT * FROM matches
    WHERE event_id=? AND event_category=? AND phase IN ('group','league')
    ORDER BY match_date,match_time,id`).all(eventId, category);
  const standings = buildGroupStandings(leagueMatches, { unified: true });
  const plan = IFLPlayoff.buildPlayoffPlan(category, standings[0]?.teams || []);
  if (!plan) return apiError(res, 'Kategori ini tidak memiliki format playoff otomatis.');
  if (plan.warning) return apiError(res, plan.warning);

  const fixtures = plan.fixtures.map(fixture => ({
    roundName: 'Playoff',
    bracketRound: 0,
    bracketPosition: fixture.number,
    matchTime: fixture.time,
    homeTeam: fixture.homeTeam,
    awayTeam: fixture.awayTeam,
    homeSourceKey: null,
    awaySourceKey: null,
    homeSourceOutcome: 'winner',
    awaySourceOutcome: 'winner'
  }));
  const roundKey = value => String(value || '').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('id-ID').replace(/[^a-z0-9]+/g, '');
  const sourceKeyFor = value => {
    const match = /^Pemenang\s+(.+?)\s+(\d+)$/i.exec(String(value || ''));
    return match ? `${roundKey(match[1])}:${Number(match[2])}` : null;
  };
  plan.knockoutRounds.forEach((round, roundIndex) => {
    round.fixtures.forEach((fixture, index) => {
      const record = {
        roundName: round.name,
        bracketRound: roundIndex + 1,
        bracketPosition: index + 1,
        matchTime: '',
        homeTeam: fixture.home,
        awayTeam: fixture.away,
        homeSourceKey: sourceKeyFor(fixture.home),
        awaySourceKey: sourceKeyFor(fixture.away),
        homeSourceOutcome: 'winner',
        awaySourceOutcome: 'winner'
      };
      fixtures.push(record);
    });
  });
  const semifinal = plan.knockoutRounds.find(round => round.name === 'Semifinal');
  if (!semifinal) return apiError(res, 'Bagan semifinal belum tersedia.');
  fixtures.push({
    roundName: 'Perebutan Juara 3',
    bracketRound: plan.knockoutRounds.length + 1,
    bracketPosition: 1,
    matchTime: '',
    homeTeam: plan.thirdPlaceFixture.home,
    awayTeam: plan.thirdPlaceFixture.away,
    homeSourceKey: `${roundKey('Semifinal')}:1`,
    awaySourceKey: `${roundKey('Semifinal')}:2`,
    homeSourceOutcome: 'loser',
    awaySourceOutcome: 'loser'
  });

  const existing = db.prepare(`SELECT * FROM matches
    WHERE event_id=? AND event_category=? AND phase='knockout'`).all(eventId, category);
  const normalizeTeam = value => normalizeTeamName(value);
  const sameTeams = (match, fixture) => (
    normalizeTeam(match.home_team) === normalizeTeam(fixture.homeTeam) &&
    normalizeTeam(match.away_team) === normalizeTeam(fixture.awayTeam)
  ) || (
    normalizeTeam(match.home_team) === normalizeTeam(fixture.awayTeam) &&
    normalizeTeam(match.away_team) === normalizeTeam(fixture.homeTeam)
  );
  const defaultDate = validDate(event.start_date) ? event.start_date : plan.date;
  const createMatch = db.prepare(`INSERT INTO matches(
    event_id,match_date,match_time,home_team,away_team,home_event_team_id,away_event_team_id,
    home_score,away_score,venue,status,round_name,event_category,phase,group_name,
    home_penalty_score,away_penalty_score,home_logo,away_logo,generated_bracket,bracket_round,
    bracket_position,home_source_match_id,away_source_match_id,home_source_outcome,away_source_outcome
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'knockout','',NULL,NULL,?, ?,1,?,?,NULL,NULL,?,?)`);
  const updateMatch = db.prepare(`UPDATE matches SET generated_bracket=1,bracket_round=?,bracket_position=?,
    home_source_match_id=?,away_source_match_id=?,home_source_outcome=?,away_source_outcome=?
    WHERE id=?`);
  const usedExisting = new Set();
  const matchIdsByKey = new Map();
  let created = 0;
  let reused = 0;
  const createMatches = db.transaction(() => {
    for (const fixture of fixtures) {
      const existingMatch = existing.find(match => {
        if (usedExisting.has(match.id) || roundKey(match.round_name) !== roundKey(fixture.roundName)) return false;
        const sameBracketSlot = !match.generated_bracket &&
          Number(match.bracket_round) === fixture.bracketRound &&
          Number(match.bracket_position) === fixture.bracketPosition;
        return sameBracketSlot || sameTeams(match, fixture);
      });
      if (existingMatch && (existingMatch.home_score !== null || existingMatch.away_score !== null) &&
          !sameTeams(existingMatch, fixture)) {
        throw new Error(`Hasil ${fixture.roundName} nomor ${fixture.bracketPosition} sudah diisi dengan peserta berbeda. Periksa pertandingan tersebut sebelum menyiapkan ulang bagan.`);
      }

      const teamData = resolveMatchEventTeams(eventId, category, {
        home: fixture.homeTeam,
        away: fixture.awayTeam
      }, {});
      if (teamData.error) throw new Error(teamData.error);
      let matchId;
      if (existingMatch) {
        usedExisting.add(existingMatch.id);
        matchId = existingMatch.id;
        reused++;
      } else {
        const result = createMatch.run(
          eventId, defaultDate, fixture.matchTime, fixture.homeTeam, fixture.awayTeam,
          teamData.ids.home, teamData.ids.away, null, null, event.location || '',
          'Terjadwal', fixture.roundName, category,
          resolveMatchLogo(eventId, category, fixture.homeTeam, null, 'home', teamData.teams.home),
          resolveMatchLogo(eventId, category, fixture.awayTeam, null, 'away', teamData.teams.away),
          fixture.bracketRound, fixture.bracketPosition,
          fixture.homeSourceOutcome, fixture.awaySourceOutcome
        );
        matchId = Number(result.lastInsertRowid);
        created++;
      }
      matchIdsByKey.set(`${roundKey(fixture.roundName)}:${fixture.bracketPosition}`, matchId);
    }

    for (const fixture of fixtures) {
      const matchId = matchIdsByKey.get(`${roundKey(fixture.roundName)}:${fixture.bracketPosition}`);
      const homeSourceId = fixture.homeSourceKey
        ? matchIdsByKey.get(fixture.homeSourceKey)
        : null;
      const awaySourceId = fixture.awaySourceKey
        ? matchIdsByKey.get(fixture.awaySourceKey)
        : null;
      if ((fixture.homeSourceKey && !homeSourceId) || (fixture.awaySourceKey && !awaySourceId)) {
        throw new Error(`Sumber pemenang untuk ${fixture.roundName} nomor ${fixture.bracketPosition} tidak ditemukan.`);
      }
      updateMatch.run(
        fixture.bracketRound, fixture.bracketPosition, homeSourceId, awaySourceId,
        fixture.homeSourceOutcome, fixture.awaySourceOutcome, matchId
      );
    }
  });
  try {
    createMatches();
  } catch (error) {
    return apiError(res, error.message);
  }
  syncGeneratedBracket(eventId, category);
  res.json({
    ok: true,
    created,
    existing: reused,
    total: fixtures.length
  });
});

app.put('/api/admin/competition-settings', requireAdmin, (req, res) => {
  const body = req.body || {};
  const eventId = Number(body.event_id);
  const category = validEventCategory(eventId, body.event_category);
  const mode = cleanText(body.qualification_mode, 30);
  const bestRunnerUpCount = Number(body.best_runner_up_count || 0);
  const groupStageConfirmed = body.group_stage_confirmed === true;
  if (!Number.isInteger(eventId) || !db.prepare('SELECT id FROM events WHERE id=?').get(eventId) || !category) {
    return apiError(res, 'Event dan kategori wajib dipilih.');
  }
  const competitionFormat = cleanText(body.competition_format || 'groups', 30);
  if (!['groups', 'student_24', 'community_shield'].includes(competitionFormat)) {
    return apiError(res, 'Format kompetisi tidak valid.');
  }
  if (!['group_winners', 'top_two', 'best_runners_up'].includes(mode)) {
    return apiError(res, 'Pilihan tim lolos tidak valid.');
  }
  if (!Number.isInteger(bestRunnerUpCount) || bestRunnerUpCount < 0 || bestRunnerUpCount > 16 ||
      (mode === 'best_runners_up' && bestRunnerUpCount < 1)) {
    return apiError(res, 'Jumlah runner-up terbaik harus 1–16.');
  }
  const existing = getCompetitionConfig(eventId, category);
  const generated = db.prepare(`SELECT COUNT(*) AS count FROM matches
    WHERE event_id=? AND event_category=? AND generated_bracket=1`).get(eventId, category).count;
  if (generated && existing &&
      (existing.competition_format !== competitionFormat ||
       existing.qualification_mode !== mode ||
       existing.best_runner_up_count !== bestRunnerUpCount)) {
    return apiError(res, 'Aturan lolos tidak dapat diubah setelah bagan otomatis dibuat.', 409);
  }
  db.prepare(`INSERT INTO competition_configs(event_id,event_category,competition_format,qualification_mode,best_runner_up_count,group_stage_confirmed)
    VALUES(?,?,?,?,?,?) ON CONFLICT(event_id,event_category) DO UPDATE SET
    competition_format=excluded.competition_format,qualification_mode=excluded.qualification_mode,best_runner_up_count=excluded.best_runner_up_count,
    group_stage_confirmed=excluded.group_stage_confirmed`)
    .run(eventId, category, competitionFormat, mode, bestRunnerUpCount, groupStageConfirmed ? 1 : 0);
  const bracket = getBracketProgress(eventId, category);
  res.json({ ok: true, ...bracket });
});

app.get('/api/admin/lineups/template', requireAdmin, async (req, res, next) => {
  try {
    const workbook = new ExcelJS.Workbook();
    const instructions = workbook.addWorksheet('Petunjuk');
    instructions.addRows([
      ['PANDUAN FORM LINEUP & OFISIAL'],
      ['Isi satu baris untuk satu pemain atau ofisial. Jangan mengubah nama kolom pada sheet Data.'],
      ['Tanggal Pertandingan menggunakan format YYYY-MM-DD, misalnya 2026-11-08.'],
      ['Tim Home dan Tim Away harus sama persis dengan nama tim pada jadwal di website.'],
      ['Kategori Event opsional; isi untuk mengelompokkan pertandingan ke divisi event yang telah dibuat.'],
      ['Sisi Tim isi Home atau Away. Jenis isi Pemain atau Ofisial.'],
      ['Pemain wajib memiliki Nama dan Nomor Punggung (angka 0-99); Posisi/Jabatan boleh dikosongkan.'],
      ['Ofisial wajib memiliki Nama dan Posisi/Jabatan (contoh: Pelatih, Manajer); Nomor Punggung dikosongkan.'],
      ['Jam Pertandingan opsional. Isi jika tanggal dan pasangan tim yang sama memiliki lebih dari satu pertandingan.'],
      ['Impor mengganti daftar pemain/ofisial untuk sisi dan jenis yang dicantumkan; data lain yang tidak dicantumkan tetap.'],
      ['Simpan file sebagai .xlsx sebelum mengunggahnya melalui panel admin.']
    ]);
    instructions.getColumn(1).width = 110;
    instructions.getRow(1).font = { bold: true, size: 14 };
    const data = workbook.addWorksheet('Data');
    data.columns = [
      { header: 'Tanggal Pertandingan', key: 'match_date', width: 23 },
      { header: 'Jam Pertandingan', key: 'match_time', width: 20 },
      { header: 'Tim Home', key: 'home_team', width: 28 },
      { header: 'Tim Away', key: 'away_team', width: 28 },
      { header: 'Sisi Tim', key: 'team_side', width: 16 },
      { header: 'Jenis', key: 'entry_type', width: 16 },
      { header: 'Nama', key: 'name', width: 30 },
      { header: 'Nomor Punggung', key: 'jersey_number', width: 20 },
      { header: 'Posisi / Jabatan', key: 'position', width: 24 },
      { header: 'Kategori Event', key: 'event_category', width: 24 }
    ];
    data.getColumn(1).numFmt = 'yyyy-mm-dd';
    data.getColumn(2).numFmt = 'hh:mm';
    data.getColumn(8).numFmt = '0';
    data.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    data.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF80652E' } };
    data.views = [{ state: 'frozen', ySplit: 1 }];
    data.autoFilter = { from: 'A1', to: 'J1' };
    const buffer = await workbook.xlsx.writeBuffer();
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="template-lineup-ofisial.xlsx"'
    });
    res.send(Buffer.from(buffer));
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/lineups/import', requireAdmin, express.raw({
  type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  limit: '2mb'
}), async (req, res, next) => {
  if (!Buffer.isBuffer(req.body)) return apiError(res, 'Unggah file Excel .xlsx yang valid.', 415);

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(req.body);
  } catch {
    return apiError(res, 'File Excel tidak dapat dibaca. Pastikan file berformat .xlsx yang valid.');
  }

  const sheet = workbook.getWorksheet('Data');
  if (!sheet) return apiError(res, 'Sheet "Data" tidak ditemukan. Gunakan template resmi dari panel admin.');
  if (sheet.actualRowCount > 501) return apiError(res, 'Maksimal 500 baris data dapat diimpor sekaligus.');

  const headers = [
    'Tanggal Pertandingan', 'Jam Pertandingan', 'Tim Home', 'Tim Away',
    'Sisi Tim', 'Jenis', 'Nama', 'Nomor Punggung', 'Posisi / Jabatan', 'Kategori Event'
  ];
  const normalizeHeader = value => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const columnByHeader = new Map();
  sheet.getRow(1).eachCell((cell, column) => columnByHeader.set(normalizeHeader(cell.value), column));
  const columns = headers.map(header => columnByHeader.get(normalizeHeader(header)));
  if (columns.slice(0, -1).some(column => !column)) return apiError(res, 'Kolom pada sheet "Data" tidak lengkap. Unduh dan gunakan template resmi.');
  const hasCategoryColumn = Boolean(columns[columns.length - 1]);

  const cellText = (value, columnIndex) => {
    if (value instanceof Date) {
      if (columnIndex === 0) return value.toISOString().slice(0, 10);
      if (columnIndex === 1) return `${String(value.getUTCHours()).padStart(2, '0')}:${String(value.getUTCMinutes()).padStart(2, '0')}`;
      return '';
    }
    if (value && typeof value === 'object') {
      if ('formula' in value || 'richText' in value || 'hyperlink' in value) throw new Error('Gunakan nilai teks biasa, bukan formula atau tautan.');
      return '';
    }
    return String(value ?? '').trim();
  };
  const normalizeTeam = value => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('id-ID');
  const matchIndex = new Map();
  for (const match of db.prepare('SELECT id,event_id,match_date,match_time,home_team,away_team FROM matches').all()) {
    const key = [match.match_date, normalizeTeam(match.home_team), normalizeTeam(match.away_team)].join('|');
    const found = matchIndex.get(key) || [];
    found.push(match);
    matchIndex.set(key, found);
  }
  const entries = [];
  const categoryUpdates = new Map();
  try {
    for (let rowNumber = 2; rowNumber <= sheet.actualRowCount; rowNumber++) {
      const row = sheet.getRow(rowNumber);
      const values = columns.map((column, index) => column ? cellText(row.getCell(column).value, index) : '');
      if (values.every(value => !value)) continue;
      const [matchDate, matchTime, homeTeam, awayTeam, sideValue, typeValue, name, numberValue, position, eventCategoryValue] = values;
      if (!validDate(matchDate) || !homeTeam || !awayTeam || !name) {
        return apiError(res, `Baris ${rowNumber}: tanggal, kedua nama tim, dan nama wajib diisi.`);
      }
      const timeParts = matchTime && /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(matchTime);
      if (matchTime && !timeParts) return apiError(res, `Baris ${rowNumber}: Jam Pertandingan harus berformat HH:MM.`);
      const normalizedMatchTime = timeParts ? `${timeParts[1]}:${timeParts[2]}` : '';
      if (homeTeam.length > 100 || awayTeam.length > 100 || name.length > 100 || position.length > 100) {
        return apiError(res, `Baris ${rowNumber}: nama atau posisi/jabatan melebihi 100 karakter.`);
      }
      const candidates = matchIndex.get([matchDate, normalizeTeam(homeTeam), normalizeTeam(awayTeam)].join('|')) || [];
      const matching = candidates.filter(match => !normalizedMatchTime || match.match_time === normalizedMatchTime);
      if (matching.length !== 1) {
        const reason = matching.length ? 'Pertandingan ambigu; isi Jam Pertandingan untuk membedakannya.' : 'Pertandingan tidak ditemukan.';
        return apiError(res, `Baris ${rowNumber}: ${reason} Periksa tanggal dan nama tim.`);
      }
      const eventCategory = validEventCategory(matching[0].event_id, eventCategoryValue);
      if (eventCategory === null) return apiError(res, `Baris ${rowNumber}: Kategori Event tidak tersedia di event pertandingan tersebut.`);
      if (hasCategoryColumn) {
        const previous = categoryUpdates.get(matching[0].id);
        if (previous !== undefined && previous !== eventCategory) {
          return apiError(res, `Baris ${rowNumber}: satu pertandingan tidak boleh memiliki lebih dari satu Kategori Event.`);
        }
        categoryUpdates.set(matching[0].id, eventCategory);
      }
      const side = sideValue.trim().toLowerCase();
      const teamSide = ['home', 'kandang'].includes(side) ? 'home' : ['away', 'tandang'].includes(side) ? 'away' : '';
      if (!teamSide) return apiError(res, `Baris ${rowNumber}: Sisi Tim harus Home atau Away.`);
      const type = typeValue.trim().toLowerCase();
      const entryType = ['pemain', 'player'].includes(type) ? 'player' : ['ofisial', 'official'].includes(type) ? 'official' : '';
      if (!entryType) return apiError(res, `Baris ${rowNumber}: Jenis harus Pemain atau Ofisial.`);
      if (entryType === 'player') {
        if (!/^\d{1,2}$/.test(numberValue) || Number(numberValue) > 99) {
          return apiError(res, `Baris ${rowNumber}: Nomor Punggung pemain harus angka 0-99.`);
        }
      } else if (!position) {
        return apiError(res, `Baris ${rowNumber}: Posisi / Jabatan wajib diisi untuk ofisial.`);
      }
      entries.push({
        matchId: matching[0].id,
        teamSide,
        entryType,
        name,
        number: entryType === 'player' ? Number(numberValue) : null,
        position
      });
    }
  } catch (error) {
    return apiError(res, `File Excel berisi data yang tidak didukung: ${error.message}`);
  }
  if (!entries.length) return apiError(res, 'Tidak ada data pemain atau ofisial pada sheet "Data".');

  const replaceGroups = new Map();
  for (const entry of entries) {
    const key = `${entry.matchId}|${entry.teamSide}|${entry.entryType}`;
    if (!replaceGroups.has(key)) replaceGroups.set(key, []);
    replaceGroups.get(key).push(entry);
  }
  for (const [key, group] of replaceGroups) {
    if (group[0].entryType !== 'player') continue;
    const numbers = group.map(entry => entry.number);
    if (new Set(numbers).size !== numbers.length) {
      return apiError(res, 'Nomor punggung pemain harus unik untuk setiap sisi tim dalam satu pertandingan.');
    }
  }

  const saveLineup = db.transaction(() => {
    if (hasCategoryColumn) {
      const updateCategory = db.prepare('UPDATE matches SET event_category=? WHERE id=?');
      for (const [matchId, category] of categoryUpdates) updateCategory.run(category, matchId);
    }
    for (const [key, group] of replaceGroups) {
      const [matchId, teamSide, entryType] = key.split('|');
      db.prepare('DELETE FROM match_roster_sources WHERE match_id=? AND team_side=?').run(matchId, teamSide);
      if (entryType === 'player') {
        db.prepare('DELETE FROM match_rosters WHERE match_id=? AND team_side=?').run(matchId, teamSide);
        const insert = db.prepare(`INSERT INTO match_rosters(match_id,team_side,player_name,jersey_number,position,sort_order)
          VALUES(?,?,?,?,?,?)`);
        group.forEach((entry, index) => insert.run(entry.matchId, entry.teamSide, entry.name, entry.number, entry.position, index));
      } else {
        db.prepare('DELETE FROM match_officials WHERE match_id=? AND team_side=?').run(matchId, teamSide);
        const insert = db.prepare(`INSERT INTO match_officials(match_id,team_side,official_name,role,sort_order)
          VALUES(?,?,?,?,?)`);
        group.forEach((entry, index) => insert.run(entry.matchId, entry.teamSide, entry.name, entry.position, index));
      }
    }
  });
  try {
    saveLineup();
  } catch (error) {
    return next(error);
  }
  res.json({ ok: true, imported: entries.length, matches: new Set(entries.map(entry => entry.matchId)).size });
});

app.post('/api/admin/events', requireAdmin, (req, res) => {
  const b = req.body || {};
  const categories = cleanCategories(b.categories ?? []);
  const categoryBirthYearMinimums = categories && cleanCategoryBirthYearMinimums(
    categories, b.category_birth_year_minimums ?? {}
  );
  const maxPlayersPerTeam = parseEventMaxPlayers(b.max_players_per_team);
  const title = cleanText(b.title, 120);
  const category = cleanText(b.category || 'Turnamen', 60);
  const location = cleanText(b.location || 'Pontianak', 160);
  const startDate = cleanText(b.start_date, 10);
  const endDate = b.end_date ? cleanText(b.end_date, 10) : null;
  const status = cleanText(b.status || 'Akan Datang', 40);
  const description = cleanText(b.description, 2000);
  if (!title || !validDate(startDate) || !categories || !categoryBirthYearMinimums || !maxPlayersPerTeam) {
    return apiError(res, 'Nama event, kategori, batas pemain, batas tahun lahir, atau tanggal mulai tidak valid. Batas pemain 1–30, maksimal 20 kategori, dan tahun lahir minimal 1900 hingga tahun ini.');
  }
  if (endDate && (!validDate(endDate) || endDate < startDate)) return apiError(res, 'Tanggal selesai tidak valid.');
  const info = db.prepare(`INSERT INTO events(
    title,category,location,start_date,end_date,status,description,categories,category_birth_year_minimums,max_players_per_team
  ) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(
    title, category, location, startDate, endDate, status, description,
    JSON.stringify(categories), JSON.stringify(categoryBirthYearMinimums), maxPlayersPerTeam
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});
app.put('/api/admin/events/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const categories = cleanCategories(b.categories ?? []);
  const title = cleanText(b.title, 120);
  const startDate = cleanText(b.start_date, 10);
  const endDate = b.end_date ? cleanText(b.end_date, 10) : null;
  if (!Number.isInteger(id) || id < 1 || !title || !validDate(startDate) || !categories) {
    return apiError(res, 'Data event atau kategori event tidak valid. Maksimal 20 kategori, nama kategori unik, dan 40 karakter per kategori.');
  }
  const existingEvent = db.prepare('SELECT category_birth_year_minimums,max_players_per_team FROM events WHERE id=?').get(id);
  if (!existingEvent) return apiError(res, 'Event tidak ditemukan.', 404);
  const maxPlayersPerTeam = parseEventMaxPlayers(b.max_players_per_team, existingEvent.max_players_per_team);
  if (!maxPlayersPerTeam) return apiError(res, 'Batas maksimal pemain per tim harus berupa angka 1–30.');
  const retainedBirthYearMinimums = Object.fromEntries(
    Object.entries(parseCategoryBirthYearMinimums(existingEvent.category_birth_year_minimums))
      .filter(([name]) => categories.some(category => category.toLocaleLowerCase('id-ID') === name.toLocaleLowerCase('id-ID')))
  );
  const categoryBirthYearMinimums = cleanCategoryBirthYearMinimums(
    categories, b.category_birth_year_minimums ?? retainedBirthYearMinimums
  );
  if (!categoryBirthYearMinimums) {
    return apiError(res, 'Batas tahun lahir tidak valid. Gunakan tahun minimal 1900 hingga tahun ini untuk setiap kategori yang sesuai.');
  }
  if (endDate && (!validDate(endDate) || endDate < startDate)) return apiError(res, 'Tanggal selesai tidak valid.');
  const retainedCategories = new Set(categories.map(category => category.toLocaleLowerCase('id-ID')));
  const assignedCategories = db.prepare(`SELECT event_category FROM event_teams
    WHERE event_id=? AND event_category<>''
    UNION SELECT event_category FROM participant_registrations
    WHERE event_id=? AND status='pending' AND event_category<>''`).all(id, id);
  if (assignedCategories.some(row => !retainedCategories.has(row.event_category.toLocaleLowerCase('id-ID')))) {
    return apiError(res, 'Kategori yang sudah memiliki tim atau pendaftaran tertunda tidak dapat dihapus. Hapus atau pindahkan data pesertanya terlebih dahulu.', 409);
  }
  const updateEvent = db.transaction(() => {
    const info = db.prepare(`UPDATE events SET title=?,category=?,location=?,start_date=?,end_date=?,status=?,
      description=?,categories=?,category_birth_year_minimums=?,max_players_per_team=? WHERE id=?`)
      .run(title, cleanText(b.category || 'Turnamen',60), cleanText(b.location || 'Pontianak',160),
        startDate, endDate, cleanText(b.status || 'Akan Datang',40), cleanText(b.description,2000),
        JSON.stringify(categories), JSON.stringify(categoryBirthYearMinimums), maxPlayersPerTeam, id);
    if (info.changes) {
      const retained = new Set(categories.map(category => category.toLocaleLowerCase('id-ID')));
      const assigned = db.prepare("SELECT DISTINCT event_category FROM matches WHERE event_id=? AND event_category<>''").all(id);
      const clearCategory = db.prepare("UPDATE matches SET event_category='' WHERE event_id=? AND event_category=?");
      for (const row of assigned) {
        if (!retained.has(row.event_category.toLocaleLowerCase('id-ID'))) clearCategory.run(id, row.event_category);
      }
    }
    return info;
  });
  const info = updateEvent();
  res.json({ ok: true });
});
app.delete('/api/admin/events/:id', requireAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID tidak valid.');
    const logoNames = [
      ...db.prepare('SELECT logo_name FROM event_teams WHERE event_id=?').all(id),
      ...db.prepare('SELECT logo_name FROM participant_registrations WHERE event_id=?').all(id),
      ...db.prepare(`SELECT p.photo_name FROM team_roster_submissions s
        JOIN team_roster_players p ON p.submission_id=s.id
        JOIN event_teams t ON t.id=s.event_team_id WHERE t.event_id=?`).all(id),
      ...db.prepare(`SELECT staff.photo_name FROM team_roster_submissions s
        JOIN team_roster_staff staff ON staff.submission_id=s.id
        JOIN event_teams t ON t.id=s.event_team_id WHERE t.event_id=?`).all(id),
      ...db.prepare(`SELECT photo.photo_name FROM participant_roster_photos photo
        JOIN participant_registrations r ON r.id=photo.registration_id WHERE r.event_id=?`).all(id)
    ].map(row => row.logo_name || row.photo_name).filter(Boolean);
    const info = db.transaction(() => {
      db.prepare("UPDATE matches SET event_category='' WHERE event_id=?").run(id);
      return db.prepare('DELETE FROM events WHERE id=?').run(id);
    })();
    if (!info.changes) return apiError(res, 'Event tidak ditemukan.', 404);
    await Promise.all(logoNames.map(async filename => {
      try { await removeLogoIfUnused(filename); }
      catch (error) { console.error('Gagal menghapus logo peserta event:', error); }
    }));
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.put('/api/admin/events/:id/registration-link', requireAdmin, requireLinkRegistration, (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId) || eventId < 1) return apiError(res, 'ID event tidak valid.');
  const token = randomBytes(24).toString('hex');
  const result = db.prepare('UPDATE events SET registration_token=? WHERE id=?').run(token, eventId);
  if (!result.changes) return apiError(res, 'Event tidak ditemukan.', 404);
  res.json({ ok: true, token });
});
app.delete('/api/admin/events/:id/registration-link', requireAdmin, requireLinkRegistration, (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId) || eventId < 1) return apiError(res, 'ID event tidak valid.');
  const result = db.prepare('UPDATE events SET registration_token=NULL WHERE id=?').run(eventId);
  if (!result.changes) return apiError(res, 'Event tidak ditemukan.', 404);
  res.json({ ok: true });
});
async function deleteApprovedEventTeam(team) {
  const linkedRegistrations = db.prepare('SELECT id,logo_name FROM participant_registrations WHERE event_team_id=?')
    .all(team.id);
  const registrationIds = linkedRegistrations.map(registration => registration.id);
  const participantPhotos = registrationIds.length
    ? db.prepare(`SELECT photo_name FROM participant_roster_photos
      WHERE registration_id IN (${registrationIds.map(() => '?').join(',')})`).all(...registrationIds)
    : [];
  const rosterPhotos = [
    ...db.prepare(`SELECT p.photo_name FROM team_roster_submissions s
      JOIN team_roster_players p ON p.submission_id=s.id WHERE s.event_team_id=?`).all(team.id),
    ...db.prepare(`SELECT staff.photo_name FROM team_roster_submissions s
      JOIN team_roster_staff staff ON staff.submission_id=s.id WHERE s.event_team_id=?`).all(team.id),
    ...participantPhotos
  ].map(row => row.photo_name).filter(Boolean);
  const logos = [...new Set([team.logo_name, ...linkedRegistrations.map(registration => registration.logo_name), ...rosterPhotos].filter(Boolean))];
  const removeTeam = db.transaction(() => {
    clearAppliedRostersForTeam(team.id);
    db.prepare('DELETE FROM participant_registrations WHERE event_team_id=?').run(team.id);
    db.prepare('DELETE FROM event_teams WHERE id=?').run(team.id);
  });
  removeTeam();
  await Promise.all(logos.map(removeLogoIfUnused));
}
app.delete('/api/admin/event-teams/:id', requireAdmin, async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID tim event tidak valid.');
  const team = db.prepare('SELECT * FROM event_teams WHERE id=?').get(id);
  if (!team) return apiError(res, 'Tim peserta tidak ditemukan.', 404);
  try {
    await deleteApprovedEventTeam(team);
  } catch (error) {
    return next(error);
  }
  res.json({ ok: true });
});
app.delete('/api/admin/participant-registrations/:id', requireAdmin, async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID pendaftaran tidak valid.');
  const registration = db.prepare('SELECT * FROM participant_registrations WHERE id=?').get(id);
  if (!registration) return apiError(res, 'Pendaftaran tidak ditemukan.', 404);
  if (registration.status !== 'approved') return apiError(res, 'Hanya pendaftaran tim yang sudah disetujui yang dapat dihapus.', 409);
  const { team, ambiguous } = resolveEventTeamForRegistration(registration);
  if (!team) {
    return apiError(res, ambiguous ? 'Pendaftaran cocok dengan lebih dari satu tim peserta.' : 'Data tim yang disetujui tidak ditemukan.',
      ambiguous ? 409 : 404);
  }
  try {
    await deleteApprovedEventTeam(team);
  } catch (error) {
    return next(error);
  }
  res.json({ ok: true });
});
app.put('/api/admin/participant-registrations/:id/edit', requireAdmin, requireLinkRegistration, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID pendaftaran tidak valid.');
  const registration = db.prepare('SELECT * FROM participant_registrations WHERE id=?').get(id);
  if (!registration) return apiError(res, 'Pendaftaran tidak ditemukan.', 404);
  if (!['pending', 'approved'].includes(registration.status)) {
    return apiError(res, 'Pendaftaran ini tidak dapat diedit.', 409);
  }
  const isApproved = registration.status === 'approved';
  const approvedTeam = isApproved
    ? resolveEventTeamForRegistration(registration).team
    : null;
  if (isApproved && !approvedTeam) return apiError(res, 'Tim yang disetujui tidak ditemukan.', 404);

  const teamName = capitalizeWords(req.body?.team_name, 100);
  const category = validEventCategory(registration.event_id, req.body?.event_category);
  if (!teamName || !category) return apiError(res, 'Nama tim dan kategori wajib diisi.');
  const matches = approvedTeam ? getMatchesForEventTeam(approvedTeam.id) : [];
  if (isApproved && matches.length && category !== approvedTeam.event_category) {
    return apiError(res, 'Kategori tidak dapat diganti setelah tim memiliki jadwal pertandingan.', 409);
  }
  const intake = db.prepare('SELECT players_json,staff_json FROM participant_roster_intakes WHERE registration_id=?').get(id);
  const approvedSubmission = isApproved && db.prepare(`SELECT id FROM team_roster_submissions
    WHERE event_team_id=? AND status='approved' ORDER BY id DESC LIMIT 1`).get(approvedTeam.id);
  const currentPlayers = isApproved
    ? approvedSubmission
    ? db.prepare(`SELECT id,player_name AS name,jersey_number AS number,position,
      birth_info,birth_place,birth_date,photo_name AS photo
      FROM team_roster_players WHERE submission_id=? ORDER BY sort_order,id`).all(approvedSubmission.id)
    : []
    : intake ? JSON.parse(intake.players_json).map(player => ({
      ...player,
      birth_info: combinedBirthInfo(player.birth_info, player.birth_place, player.birth_date)
    })) : [];
  const currentStaff = isApproved
    ? approvedSubmission
    ? db.prepare(`SELECT id,staff_name AS name,role,position,photo_name AS photo
      FROM team_roster_staff WHERE submission_id=? ORDER BY sort_order,id`).all(approvedSubmission.id)
    : []
    : intake ? JSON.parse(intake.staff_json) : [];
  let unresolvedMatchCount = 0;
  if (!currentPlayers.length && !currentStaff.length) {
    if (registration.roster_required) return apiError(res, 'Roster wajib tersedia sebelum pendaftaran dapat diedit.', 409);
    db.transaction(() => {
      db.prepare('UPDATE participant_registrations SET team_name=?,event_category=? WHERE id=?').run(teamName, category, id);
      if (approvedTeam) {
        unresolvedMatchCount = updateApprovedTeamMatchNames(approvedTeam.id, registration.team_name, teamName);
        db.prepare('UPDATE event_teams SET team_name=?,event_category=? WHERE id=?').run(teamName, category, approvedTeam.id);
      }
    })();
    return res.json({
      ok: true,
      warning: unresolvedMatchCount
        ? `${unresolvedMatchCount} jadwal lama dengan nama tim yang sama belum dapat dikaitkan otomatis. Periksa dan pilih peserta tim pada menu Pertandingan & Skor.`
        : ''
    });
  }
  const players = req.body?.players;
  const staff = req.body?.staff;
  if (!Array.isArray(players) || players.length !== currentPlayers.length || players.length < 1 || players.length > 30 ||
      !Array.isArray(staff) || staff.length !== currentStaff.length || staff.length < 1 || staff.length > 2) {
    return apiError(res, 'Roster harus berisi 1–30 pemain dan 1–2 pelatih/ofisial.');
  }
  const editedPlayers = [];
  for (const [index, player] of players.entries()) {
    const name = capitalizeWords(player?.name, 100);
    const position = capitalizeWords(player?.position, 60);
    const birthInfo = combinedBirthInfo(
      player?.birth_info ?? currentPlayers[index]?.birth_info,
      capitalizeWords(player?.birth_place ?? currentPlayers[index]?.birth_place, 100),
      cleanText(player?.birth_date ?? currentPlayers[index]?.birth_date, 10)
    );
    const number = Number(player?.number);
    if (!name || !position || !Number.isInteger(number) || number < 0 || number > 9999 ||
        !currentPlayers[index]?.photo) {
      return apiError(res, `Data pemain ke-${index + 1} belum lengkap atau tidak valid.`);
    }
    editedPlayers.push({
      ...currentPlayers[index], name, number, position,
      birth_info: birthInfo, photo: currentPlayers[index].photo
    });
  }
  const editedStaff = [];
  for (const [index, member] of staff.entries()) {
    const name = capitalizeWords(member?.name, 100);
    const roleValue = cleanText(member?.role, 20).toLocaleLowerCase('id-ID');
    const role = roleValue === 'pelatih' ? 'Pelatih' : roleValue === 'ofisial' ? 'Ofisial' : '';
    const position = capitalizeWords(member?.position, 60);
    if (!name || !role || !position || !currentStaff[index]?.photo) {
      return apiError(res, `Data pelatih/ofisial ke-${index + 1} belum lengkap atau tidak valid.`);
    }
    editedStaff.push({ ...currentStaff[index], name, role, position, photo: currentStaff[index].photo });
  }
  db.transaction(() => {
    db.prepare('UPDATE participant_registrations SET team_name=?,event_category=? WHERE id=?')
      .run(teamName, category, id);
    if (approvedTeam) {
      unresolvedMatchCount = updateApprovedTeamMatchNames(approvedTeam.id, registration.team_name, teamName);
      db.prepare('UPDATE event_teams SET team_name=?,event_category=? WHERE id=?').run(teamName, category, approvedTeam.id);
    }
    if (approvedTeam && approvedSubmission) {
      const updatePlayer = db.prepare(`UPDATE team_roster_players SET player_name=?,jersey_number=?,position=?,
        birth_info=?
        WHERE id=? AND submission_id=?`);
      editedPlayers.forEach((player, index) => updatePlayer.run(
        player.name, player.number, player.position, player.birth_info,
        currentPlayers[index].id, approvedSubmission.id
      ));
      const updateStaff = db.prepare(`UPDATE team_roster_staff SET staff_name=?,role=?,position=?
        WHERE id=? AND submission_id=?`);
      editedStaff.forEach((member, index) => updateStaff.run(
        member.name, member.role, member.position, currentStaff[index].id, approvedSubmission.id
      ));
      const updateScorer = db.prepare('UPDATE match_scorers SET player_name=?,jersey_number=? WHERE player_id=?');
      const updateCard = db.prepare('UPDATE match_cards SET player_name=?,jersey_number=? WHERE player_id=?');
      const updateManOfMatch = db.prepare(`UPDATE matches SET man_of_match_name=?,man_of_match_number=?
        WHERE man_of_match_player_id=?`);
      editedPlayers.forEach((player, index) => updateScorer.run(
        player.name, player.number, currentPlayers[index].id
      ));
      editedPlayers.forEach((player, index) => updateCard.run(
        player.name, player.number, currentPlayers[index].id
      ));
      editedPlayers.forEach((player, index) => updateManOfMatch.run(
        player.name, player.number, currentPlayers[index].id
      ));
    }
    if (intake) {
      db.prepare(`UPDATE participant_roster_intakes SET players_json=?,staff_json=? WHERE registration_id=?`)
        .run(JSON.stringify(editedPlayers.map(({ id: playerId, ...player }) => player)),
          JSON.stringify(editedStaff.map(({ id: staffId, ...member }) => member)), id);
    }
  })();
  res.json({
    ok: true,
    warning: unresolvedMatchCount
      ? `${unresolvedMatchCount} jadwal lama dengan nama tim yang sama belum dapat dikaitkan otomatis. Periksa dan pilih peserta tim pada menu Pertandingan & Skor.`
      : ''
  });
});
function updateApprovedEventTeamRoster(team, body, res) {
  const event = db.prepare('SELECT max_players_per_team FROM events WHERE id=?').get(team.event_id);
  if (!event) return apiError(res, 'Event untuk tim ini tidak ditemukan.', 404);
  const requestedTeamName = capitalizeWords(body?.team_name, 100);
  const teamName = normalizeTeamName(requestedTeamName) === normalizeTeamName(team.team_name)
    ? team.team_name
    : requestedTeamName;
  const category = validEventCategory(team.event_id, body?.event_category);
  const players = body?.players;
  const staff = body?.staff;
  if (!teamName || !category) return apiError(res, 'Nama tim dan kategori wajib diisi.');
  if (!Array.isArray(players) || players.length < 1 || players.length > event.max_players_per_team ||
      !Array.isArray(staff) || staff.length > 10) {
    return apiError(res, `Roster harus berisi 1–${event.max_players_per_team} pemain dan maksimal 10 staf.`);
  }
  const duplicateTeam = team.team_account_id == null ? null : db.prepare(`SELECT id FROM event_teams
    WHERE event_id=? AND id<>? AND team_account_id=? AND event_category=?
      AND LOWER(TRIM(team_name))=LOWER(TRIM(?))`).get(
    team.event_id, team.id, team.team_account_id, category, teamName
  );
  if (duplicateTeam) return apiError(res, 'Nama tim tersebut sudah terdaftar pada event ini.', 409);
  const matches = getMatchesForEventTeam(team.id);
  if (matches.length && category !== team.event_category) {
    return apiError(res, 'Kategori tidak dapat diganti setelah tim memiliki jadwal pertandingan.', 409);
  }
  const submission = db.prepare(`SELECT id FROM team_roster_submissions
    WHERE event_team_id=? AND status='approved' ORDER BY id DESC LIMIT 1`).get(team.id);
  const existingPlayers = submission
    ? db.prepare(`SELECT * FROM team_roster_players WHERE submission_id=? ORDER BY sort_order,id`).all(submission.id)
    : [];
  const existingStaff = submission
    ? db.prepare(`SELECT * FROM team_roster_staff WHERE submission_id=? ORDER BY sort_order,id`).all(submission.id)
    : [];
  const playerById = new Map(existingPlayers.map(player => [Number(player.id), player]));
  const staffById = new Map(existingStaff.map(member => [Number(member.id), member]));
  const teamAccountPlayers = new Map((team.team_account_id == null ? [] : db.prepare(`SELECT id,photo_name,birth_place,birth_date
    FROM team_account_players WHERE team_account_id=?`).all(team.team_account_id))
    .map(player => [Number(player.id), player]));
  const retainedPlayerIds = new Set();
  const retainedTeamAccountPlayerIds = new Set();
  const editedPlayers = [];
  for (const [index, player] of players.entries()) {
    const rawId = player?.id;
    const playerId = rawId === undefined || rawId === null || rawId === '' ? null : Number(rawId);
    const current = playerId === null ? null : playerById.get(playerId);
    const rawTeamAccountPlayerId = player?.team_account_player_id === undefined
      ? current?.team_account_player_id
      : player.team_account_player_id;
    const teamAccountPlayerId = rawTeamAccountPlayerId === undefined ||
      rawTeamAccountPlayerId === null || rawTeamAccountPlayerId === ''
      ? null
      : Number(rawTeamAccountPlayerId);
    const teamAccountPlayer = teamAccountPlayerId === null
      ? null
      : teamAccountPlayers.get(teamAccountPlayerId);
    const name = capitalizeWords(player?.name, 100);
    const position = capitalizeWords(player?.position, 60);
    const number = Number(player?.number);
    if (!name || !position || !Number.isInteger(number) || number < 0 || number > 9999 ||
        (playerId !== null && !current) || (playerId !== null && retainedPlayerIds.has(playerId)) ||
        (teamAccountPlayerId !== null && (!Number.isInteger(teamAccountPlayerId) ||
          teamAccountPlayerId < 1 || !teamAccountPlayer ||
          retainedTeamAccountPlayerIds.has(teamAccountPlayerId)))) {
      return apiError(res, `Data pemain ke-${index + 1} belum lengkap atau tidak valid.`);
    }
    if (playerId !== null) retainedPlayerIds.add(playerId);
    if (teamAccountPlayerId !== null) retainedTeamAccountPlayerIds.add(teamAccountPlayerId);
    editedPlayers.push({
      id: playerId, current, team_account_player_id: teamAccountPlayerId, teamAccountPlayer,
      name, number, position
    });
  }
  const retainedStaffIds = new Set();
  const teamAccountStaff = new Map((team.team_account_id == null ? [] : db.prepare(`SELECT id,staff_name,role,position,photo_name
    FROM team_account_staff WHERE team_account_id=?`).all(team.team_account_id))
    .map(member => [Number(member.id), member]));
  const editedStaff = [];
  for (const [index, member] of staff.entries()) {
    const rawId = member?.id;
    const staffId = rawId === undefined || rawId === null || rawId === '' ? null : Number(rawId);
    const current = staffId === null ? null : staffById.get(staffId);
    const rawTeamAccountStaffId = member?.team_account_staff_id === undefined
      ? current?.team_account_staff_id
      : member.team_account_staff_id;
    const teamAccountStaffId = rawTeamAccountStaffId === undefined ||
      rawTeamAccountStaffId === null || rawTeamAccountStaffId === ''
      ? null
      : Number(rawTeamAccountStaffId);
    const teamAccountMember = teamAccountStaffId === null ? null : teamAccountStaff.get(teamAccountStaffId);
    const name = capitalizeWords(member?.name, 100);
    const position = capitalizeWords(member?.position, 60);
    const roleValue = cleanText(member?.role, 20).toLocaleLowerCase('id-ID');
    const role = roleValue === 'pelatih' ? 'Pelatih' : roleValue === 'ofisial' ? 'Ofisial' : '';
    if (!name || !position || !role || (staffId !== null && !current) ||
        (staffId !== null && retainedStaffIds.has(staffId)) ||
        (teamAccountStaffId !== null && (!Number.isInteger(teamAccountStaffId) ||
          teamAccountStaffId < 1 || !teamAccountMember))) {
      return apiError(res, `Data staf ke-${index + 1} belum lengkap atau tidak valid.`);
    }
    if (staffId !== null) retainedStaffIds.add(staffId);
    editedStaff.push({ id: staffId, current, team_account_staff_id: teamAccountStaffId, teamAccountMember, name, role, position });
  }
  let submissionId = submission?.id || null;
  let unresolvedMatchCount = 0;
  db.transaction(() => {
    if (!submissionId) {
      submissionId = Number(db.prepare(`INSERT INTO team_roster_submissions(
        event_team_id,status,reviewed_at
      ) VALUES(?,'approved',CURRENT_TIMESTAMP)`).run(team.id).lastInsertRowid);
    }
    db.prepare('UPDATE participant_registrations SET team_name=?,event_category=? WHERE event_team_id=?')
      .run(teamName, category, team.id);
    unresolvedMatchCount = updateApprovedTeamMatchNames(team.id, team.team_name, teamName);
    db.prepare('UPDATE event_teams SET team_name=?,event_category=? WHERE id=?')
      .run(teamName, category, team.id);
    const clearPlayerReferences = db.prepare(`UPDATE match_scorers SET player_id=NULL WHERE player_id=?`);
    const clearCardReferences = db.prepare(`UPDATE match_cards SET player_id=NULL WHERE player_id=?`);
    const clearManOfMatchReferences = db.prepare(`UPDATE matches SET man_of_match_player_id=NULL WHERE man_of_match_player_id=?`);
    for (const player of existingPlayers) {
      if (retainedPlayerIds.has(Number(player.id))) continue;
      clearPlayerReferences.run(player.id);
      clearCardReferences.run(player.id);
      clearManOfMatchReferences.run(player.id);
      db.prepare('DELETE FROM team_roster_players WHERE id=?').run(player.id);
    }
    for (const member of existingStaff) {
      if (!retainedStaffIds.has(Number(member.id))) db.prepare('DELETE FROM team_roster_staff WHERE id=?').run(member.id);
    }
    const updatePlayer = db.prepare(`UPDATE team_roster_players
      SET player_name=?,jersey_number=?,position=?,sort_order=?,team_account_player_id=?
      WHERE id=? AND submission_id=?`);
    const insertPlayer = db.prepare(`INSERT INTO team_roster_players(
      submission_id,team_account_player_id,player_name,jersey_number,position,sort_order,
      birth_info,birth_place,birth_date,photo_name
    ) VALUES(?,?,?,?,?,?,?,?,?,?)`);
    editedPlayers.forEach((player, index) => {
      if (player.current) {
        updatePlayer.run(
          player.name, player.number, player.position, index, player.team_account_player_id,
          player.id, submissionId
        );
        db.prepare(`UPDATE match_scorers SET player_name=?,jersey_number=? WHERE player_id=?`)
          .run(player.name, player.number, player.id);
        db.prepare(`UPDATE match_cards SET player_name=?,jersey_number=? WHERE player_id=?`)
          .run(player.name, player.number, player.id);
        db.prepare(`UPDATE matches SET man_of_match_name=?,man_of_match_number=?
          WHERE man_of_match_player_id=?`).run(player.name, player.number, player.id);
      } else {
        const birthPlace = player.teamAccountPlayer?.birth_place || '';
        const birthDate = player.teamAccountPlayer?.birth_date || '';
        insertPlayer.run(
          submissionId, player.team_account_player_id, player.name, player.number, player.position, index,
          combinedBirthInfo('', birthPlace, birthDate), birthPlace, birthDate,
          player.teamAccountPlayer?.photo_name || null
        );
      }
    });
    const updateStaff = db.prepare(`UPDATE team_roster_staff
      SET staff_name=?,role=?,position=?,sort_order=?,team_account_staff_id=?,photo_name=? WHERE id=? AND submission_id=?`);
    const insertStaff = db.prepare(`INSERT INTO team_roster_staff(
      submission_id,team_account_staff_id,staff_name,role,position,sort_order,photo_name
    ) VALUES(?,?,?,?,?,?,?)`);
    editedStaff.forEach((member, index) => {
      if (member.current) updateStaff.run(member.name, member.role, member.position, index, member.team_account_staff_id,
        member.teamAccountMember?.photo_name || member.current.photo_name || null, member.id, submissionId);
      else insertStaff.run(submissionId, member.team_account_staff_id, member.name, member.role, member.position, index,
        member.teamAccountMember?.photo_name || null);
    });
  })();
  syncIflPassMembers();
  activateApprovedRosterPassCards(submissionId);
  return res.json({
    ok: true,
    warning: unresolvedMatchCount
      ? `${unresolvedMatchCount} jadwal lama dengan nama tim yang sama belum dapat dikaitkan otomatis. Periksa dan pilih peserta tim pada menu Pertandingan & Skor.`
      : ''
  });
}
app.put('/api/admin/event-teams/:id/roster', requireAdmin, (req, res) => {
  const teamId = Number(req.params.id);
  if (!Number.isInteger(teamId) || teamId < 1) return apiError(res, 'ID tim event tidak valid.');
  const team = db.prepare('SELECT * FROM event_teams WHERE id=?').get(teamId);
  if (!team) return apiError(res, 'Tim peserta tidak ditemukan.', 404);
  return updateApprovedEventTeamRoster(team, req.body, res);
});
app.put('/api/admin/participant-registrations/:id/roster', requireAdmin, (req, res) => {
  const registrationId = Number(req.params.id);
  if (!Number.isInteger(registrationId) || registrationId < 1) return apiError(res, 'ID pendaftaran tidak valid.');
  const registration = db.prepare(`SELECT * FROM participant_registrations
    WHERE id=? AND status='approved'`).get(registrationId);
  if (!registration) return apiError(res, 'Pendaftaran tim yang disetujui tidak ditemukan.', 404);
  const { team, ambiguous } = resolveEventTeamForRegistration(registration);
  if (!team) {
    return apiError(res, ambiguous ? 'Pendaftaran cocok dengan lebih dari satu tim peserta.' : 'Kartu tim pada daftar peserta tidak ditemukan.',
      ambiguous ? 409 : 404);
  }
  return updateApprovedEventTeamRoster(team, req.body, res);
});
app.put('/api/admin/participant-registrations/:id/lineup', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const registration = db.prepare('SELECT * FROM participant_registrations WHERE id=?').get(id);
  if (!registration) return apiError(res, 'Pendaftaran tidak ditemukan.', 404);
  if (registration.status !== 'pending') return apiError(res, 'Lineup hanya dapat diubah saat pendaftaran menunggu persetujuan.', 409);
  if (!registration.team_account_id) return apiError(res, 'Pendaftaran ini tidak terhubung dengan akun tim.', 409);
  const playerIds = req.body?.player_ids;
  if (!Array.isArray(playerIds) || !playerIds.length || playerIds.length > 30 ||
      playerIds.some(playerId => !Number.isInteger(Number(playerId))) ||
      new Set(playerIds.map(Number)).size !== playerIds.length) {
    return apiError(res, 'Lineup harus berisi daftar pemain yang unik dan valid.', 400);
  }
  const event = db.prepare('SELECT max_players_per_team FROM events WHERE id=?').get(registration.event_id);
  if (!event || playerIds.length > event.max_players_per_team) {
    return apiError(res, `Jumlah pemain melebihi batas ${event?.max_players_per_team || 30} pada event ini.`, 409);
  }
  const placeholders = playerIds.map(() => '?').join(',');
  const sources = db.prepare(`SELECT id,player_name,jersey_number,position,birth_place,birth_date,photo_name,verified
    FROM team_account_players WHERE team_account_id=? AND id IN (${placeholders})`)
    .all(registration.team_account_id, ...playerIds.map(Number));
  if (sources.length !== playerIds.length) return apiError(res, 'Ada pemain yang tidak berasal dari akun tim pendaftar.', 409);
  const byId = new Map(sources.map(player => [Number(player.id), player]));
  const players = playerIds.map(playerId => {
    const player = byId.get(Number(playerId));
    return {
      team_account_player_id: player.id,
      name: player.player_name,
      number: player.jersey_number,
      position: player.position,
      birth_place: player.birth_place,
      birth_date: player.birth_date,
      birth_info: combinedBirthInfo('', player.birth_place, player.birth_date),
      photo: player.photo_name,
      verified: Number(player.verified) === 1
    };
  });
  const intake = db.prepare('SELECT staff_json FROM participant_roster_intakes WHERE registration_id=?').get(id);
  if (!intake) return apiError(res, 'Data roster pendaftaran tidak ditemukan.', 404);
  db.prepare('UPDATE participant_roster_intakes SET players_json=? WHERE registration_id=?')
    .run(JSON.stringify(players), id);
  res.json({ ok: true, players });
});
app.put('/api/admin/participant-registrations/:id', requireAdmin, async (req, res, next) => {
  const id = Number(req.params.id);
  const status = cleanText(req.body?.status, 20);
  if (!Number.isInteger(id) || id < 1 || !['approved', 'rejected'].includes(status)) {
    return apiError(res, 'Data persetujuan pendaftaran tidak valid.');
  }
  const registration = db.prepare('SELECT * FROM participant_registrations WHERE id=?').get(id);
  if (!registration) return apiError(res, 'Pendaftaran tidak ditemukan.', 404);
  if (registration.status !== 'pending') return apiError(res, 'Pendaftaran ini sudah ditinjau.', 409);

  if (status === 'rejected') {
    const rosterPhotos = db.prepare('SELECT photo_name FROM participant_roster_photos WHERE registration_id=?')
      .all(id).map(row => row.photo_name);
    const intake = db.prepare('SELECT players_json,staff_json FROM participant_roster_intakes WHERE registration_id=?').get(id);
    if (intake) {
      rosterPhotos.push(
        ...JSON.parse(intake.players_json).map(player => player.photo),
        ...JSON.parse(intake.staff_json).map(member => member.photo)
      );
    }
    try {
      db.prepare('DELETE FROM participant_registrations WHERE id=?').run(id);
      await Promise.all([registration.logo_name, ...rosterPhotos.filter(Boolean)].map(removeLogoIfUnused));
    } catch (error) {
      return next(error);
    }
    return res.json({ ok: true, status, deleted: true });
  }

  if (status === 'approved') {
    const eventTeamCount = db.prepare('SELECT COUNT(*) AS count FROM event_teams WHERE event_id=?').get(registration.event_id).count;
    if (eventTeamCount >= 200) return apiError(res, 'Daftar peserta event sudah mencapai batas 200 tim.', 409);
    if (registration.team_account_id && registration.roster_required) {
      const intake = db.prepare('SELECT players_json FROM participant_roster_intakes WHERE registration_id=?')
        .get(registration.id);
      if (intake) {
        const requestedIds = JSON.parse(intake.players_json)
          .map(player => Number(player.team_account_player_id))
          .filter(Number.isInteger);
        if (requestedIds.length) {
          const usedIds = new Set(db.prepare(`SELECT rp.team_account_player_id
            FROM team_roster_players rp
            JOIN team_roster_submissions rs ON rs.id=rp.submission_id
            JOIN event_teams et ON et.id=rs.event_team_id
            WHERE et.event_id=? AND et.team_account_id=? AND rs.status='approved'
              AND rp.team_account_player_id IS NOT NULL`).all(registration.event_id, registration.team_account_id)
            .map(row => Number(row.team_account_player_id)));
          const conflict = requestedIds.some(playerId => usedIds.has(playerId));
          if (conflict) return apiError(res, 'Pemain sudah masuk lineup tim lain pada event ini.', 409);
        }
      }
    }
    const event = db.prepare('SELECT categories,category_birth_year_minimums,max_players_per_team FROM events WHERE id=?')
      .get(registration.event_id);
    if (!event) return apiError(res, 'Event untuk pendaftaran ini tidak ditemukan.', 404);
    const category = validEventCategory(registration.event_id, registration.event_category);
    if (!category) return apiError(res, 'Kategori event untuk pendaftaran ini tidak valid.', 409);
    if (registration.roster_required) {
      const intake = db.prepare('SELECT * FROM participant_roster_intakes WHERE registration_id=?').get(id);
      if (!intake) return apiError(res, 'Pendaftaran belum memiliki data lengkap pemain, pelatih, dan ofisial.', 409);
      const rosterPlayers = JSON.parse(intake.players_json);
      if (rosterPlayers.length > event.max_players_per_team) {
        return apiError(res, `Roster tim melebihi batas ${event.max_players_per_team} pemain pada event ini.`, 409);
      }
      if (registration.team_account_id) {
        const birthYearRule = categoryBirthYearBounds(
          parseCategoryBirthYearMinimums(event.category_birth_year_minimums)[category]
        );
        if ((birthYearRule.min !== null || birthYearRule.max !== null) && rosterPlayers.some(player =>
          !validBirthDate(player.birth_date) ||
          (birthYearRule.min !== null && Number(player.birth_date.slice(0, 4)) < birthYearRule.min) ||
          (birthYearRule.max !== null && Number(player.birth_date.slice(0, 4)) > birthYearRule.max)
        )) {
          const ruleLabel = birthYearRule.min !== null && birthYearRule.max !== null
            ? `${birthYearRule.min}–${birthYearRule.max}`
            : birthYearRule.min !== null
              ? `minimal ${birthYearRule.min}`
              : `maksimal ${birthYearRule.max}`;
          return apiError(res, `Roster memiliki pemain yang tidak memenuhi batas tahun lahir ${ruleLabel}.`, 409);
        }
      }
    }
  }

  let approvedSubmissionId = null;
  let approvedEventTeamId = null;
  try {
    db.transaction(() => {
      if (status === 'approved') {
        const sortOrder = db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM event_teams WHERE event_id=?')
          .get(registration.event_id).next;
        const teamResult = db.prepare(`INSERT INTO event_teams(
          event_id,team_name,logo_name,event_category,sort_order,team_account_id
        ) VALUES(?,?,?,?,?,?)`).run(
          registration.event_id, registration.team_name, registration.logo_name,
          registration.event_category, sortOrder, registration.team_account_id
        );
        approvedEventTeamId = Number(teamResult.lastInsertRowid);
        db.prepare('UPDATE participant_registrations SET event_team_id=? WHERE id=?')
          .run(approvedEventTeamId, id);
        const intake = db.prepare('SELECT * FROM participant_roster_intakes WHERE registration_id=?').get(id);
        if (intake) {
          const submission = db.prepare(`INSERT INTO team_roster_submissions(
            event_team_id,status,reviewed_at
          ) VALUES(?,'approved',CURRENT_TIMESTAMP)`).run(approvedEventTeamId);
          const submissionId = Number(submission.lastInsertRowid);
          approvedSubmissionId = submissionId;
          const addPlayer = db.prepare(`INSERT INTO team_roster_players(
            submission_id,team_account_player_id,player_name,jersey_number,position,birth_info,photo_name,sort_order
          ) VALUES(?,?,?,?,?,?,?,?)`);
          JSON.parse(intake.players_json).forEach((player, index) => addPlayer.run(
            submissionId, Number.isInteger(Number(player.team_account_player_id)) ? Number(player.team_account_player_id) : null,
            player.name, player.number, player.position,
            combinedBirthInfo(player.birth_info, player.birth_place, player.birth_date), player.photo, index
          ));
          const addStaff = db.prepare(`INSERT INTO team_roster_staff(
            submission_id,team_account_staff_id,staff_name,role,position,photo_name,sort_order
          ) VALUES(?,?,?,?,?,?,?)`);
          JSON.parse(intake.staff_json).forEach((member, index) => addStaff.run(
            submissionId, Number.isInteger(Number(member.team_account_staff_id)) ? Number(member.team_account_staff_id) : null,
            member.name, member.role, member.position, member.photo, index
          ));
        }
      }
      db.prepare(`UPDATE participant_registrations SET status=?,reviewed_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='pending'`).run(status, id);
    })();
      if (status === 'approved') {
        syncIflPassMembers();
        activateApprovedRosterPassCards(approvedSubmissionId);
      }
  } catch (error) {
    return next(error);
  }

  res.json({ ok: true, status });
});
app.get('/api/admin/events/:id/player-names/export', requireAdmin, async (req, res, next) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId) || eventId < 1) return apiError(res, 'ID event tidak valid.');
  const event = db.prepare('SELECT title,categories FROM events WHERE id=?').get(eventId);
  if (!event) return apiError(res, 'Event tidak ditemukan.', 404);
  try {
    const workbook = new ExcelJS.Workbook();
    const teams = db.prepare(`SELECT id,team_name,event_category FROM event_teams
      WHERE event_id=? ORDER BY sort_order,id`).all(eventId);
    const playerRows = db.prepare(`SELECT t.id AS event_team_id,p.player_name,p.position
      FROM event_teams t
      JOIN team_roster_submissions s ON s.event_team_id=t.id AND s.status='approved'
        AND s.id=(SELECT MAX(latest.id) FROM team_roster_submissions latest
          WHERE latest.event_team_id=t.id AND latest.status='approved')
      JOIN team_roster_players p ON p.submission_id=s.id
      WHERE t.event_id=? ORDER BY t.sort_order,p.sort_order,p.id`).all(eventId);
    const playersByTeam = new Map();
    for (const player of playerRows) {
      if (!playersByTeam.has(player.event_team_id)) playersByTeam.set(player.event_team_id, []);
      const name = cleanText(player.player_name, 200);
      const position = cleanText(player.position, 60).toLocaleLowerCase('id-ID');
      const isGoalkeeper = /\bkiper\b/.test(position)
        || /\bgoal\s*keeper\b/.test(position)
        || /\bpenjaga\s*gawang\b/.test(position)
        || /(^|[\s,;/])gk($|[\s,;/])/.test(position);
      playersByTeam.get(player.event_team_id).push(
        isGoalkeeper && !/\(GK\)\s*$/.test(name) ? `${name} (GK)` : name
      );
    }

    const categories = [];
    const categoryNames = new Map();
    const addCategory = value => {
      const name = cleanText(value, 100) || 'Tanpa Kategori';
      const key = name.toLocaleLowerCase('id-ID');
      if (!categoryNames.has(key)) {
        categoryNames.set(key, name);
        categories.push(name);
      }
    };
    parseCategories(event.categories).forEach(addCategory);
    teams.forEach(team => addCategory(team.event_category));
    if (!categories.length) addCategory('Tanpa Kategori');

    const usedSheetNames = new Set();
    const sheetName = category => {
      const base = category.replace(/[\\/?*:[\]]/g, ' ').replace(/[\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '').slice(0, 31) || 'Kategori';
      let name = base;
      let suffix = 2;
      while (usedSheetNames.has(name.toLocaleLowerCase('id-ID'))) {
        const ending = ` (${suffix++})`;
        name = `${base.slice(0, 31 - ending.length)}${ending}`;
      }
      usedSheetNames.add(name.toLocaleLowerCase('id-ID'));
      return name;
    };
    const titleFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17140C' } };
    const teamFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF211D13' } };
    for (const category of categories) {
      const sheet = workbook.addWorksheet(sheetName(category));
      sheet.columns = [{ width: 42 }];
      sheet.views = [{ state: 'frozen', ySplit: 2 }];
      const titleRow = sheet.addRow([event.title]);
      titleRow.height = 30;
      titleRow.font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
      titleRow.fill = titleFill;
      const categoryRow = sheet.addRow([category]);
      categoryRow.height = 23;
      categoryRow.font = { bold: true, size: 12, color: { argb: 'FF80652E' } };
      const categoryKey = category.toLocaleLowerCase('id-ID');
      const categoryTeams = teams.filter(team =>
        (cleanText(team.event_category, 100) || 'Tanpa Kategori').toLocaleLowerCase('id-ID') === categoryKey
      );
      for (const team of categoryTeams) {
        const teamRow = sheet.addRow([team.team_name]);
        teamRow.height = 23;
        teamRow.font = { bold: true, color: { argb: 'FFE8C36B' } };
        teamRow.fill = teamFill;
        for (const playerName of playersByTeam.get(team.id) || []) {
          sheet.addRow([playerName]).alignment = { vertical: 'middle' };
        }
        sheet.addRow([]);
      }
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const slug = event.title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 60) || `event-${eventId}`;
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="nama-pemain-${slug}.xlsx"`
    });
    res.send(Buffer.from(buffer));
  } catch (error) {
    next(error);
  }
});
app.get('/api/admin/events/:id/participants/export', requireAdmin, requireLinkRegistration, async (req, res, next) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId) || eventId < 1) return apiError(res, 'ID event tidak valid.');
  const event = db.prepare('SELECT title,categories FROM events WHERE id=?').get(eventId);
  if (!event) return apiError(res, 'Event tidak ditemukan.', 404);
  try {
    const workbook = new ExcelJS.Workbook();
    const registrations = db.prepare(`SELECT id,team_name,logo_name,status,created_at
      ,event_category
      FROM participant_registrations WHERE event_id=? AND status IN ('pending','approved')
      ORDER BY created_at,id`).all(eventId);
    const registrationLogos = new Set(registrations.map(row => row.logo_name));
    const imported = db.prepare('SELECT id,team_name,logo_name,event_category FROM event_teams WHERE event_id=? ORDER BY sort_order,id')
      .all(eventId)
      .filter(team => !registrationLogos.has(team.logo_name))
      .map(team => ({ ...team, status: 'imported', created_at: '' }));
    const participantRows = [
      ...registrations,
      ...imported
    ].map(participant => ({
      ...participant,
      status_label: participant.status === 'approved' ? 'Disetujui'
        : participant.status === 'pending' ? 'Menunggu persetujuan'
          : participant.status === 'imported' ? 'Peserta impor/manual'
            : participant.status,
      players: [],
      staff: []
    }));
    for (const participant of participantRows) {
      let roster;
      if (participant.status === 'pending') {
        roster = db.prepare('SELECT players_json,staff_json FROM participant_roster_intakes WHERE registration_id=?')
          .get(participant.id);
        if (roster) {
          participant.players = JSON.parse(roster.players_json).map(player => ({
            ...player,
            birth_info: combinedBirthInfo(player.birth_info, player.birth_place, player.birth_date)
          }));
          participant.staff = JSON.parse(roster.staff_json);
        }
      } else {
        const team = db.prepare('SELECT id FROM event_teams WHERE event_id=? AND team_name=?')
          .get(eventId, participant.team_name);
        const submission = team && db.prepare(`SELECT id FROM team_roster_submissions
          WHERE event_team_id=? AND status='approved' ORDER BY id DESC LIMIT 1`).get(team.id);
        if (submission) {
          participant.players = db.prepare(`SELECT player_name AS name,jersey_number AS number,position,
            birth_info,birth_place,birth_date,photo_name AS photo FROM team_roster_players
            WHERE submission_id=? ORDER BY sort_order,id`).all(submission.id)
            .map(player => ({
              ...player,
              birth_info: combinedBirthInfo(player.birth_info, player.birth_place, player.birth_date)
            }));
          participant.staff = db.prepare(`SELECT staff_name AS name,role,position,photo_name AS photo
            FROM team_roster_staff WHERE submission_id=? ORDER BY sort_order,id`).all(submission.id);
        }
      }
    }

    const addHeader = (sheet, lastColumn) => {
      sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF80652E' } };
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.autoFilter = { from: 'A1', to: `${lastColumn}1` };
    };
    const addPhoto = async (sheet, row, column, filename, width = 48) => {
      if (!filename) return;
      const extension = path.extname(filename).slice(1).toLowerCase();
      if (!['png', 'jpg', 'jpeg'].includes(extension)) return;
      const imageId = workbook.addImage({
        buffer: await fs.promises.readFile(path.join(TEAM_LOGOS_DIR, filename)),
        extension: extension === 'jpg' ? 'jpeg' : extension
      });
      sheet.addImage(imageId, {
        tl: { col: column - 1, row: row - 1 },
        ext: { width, height: width }
      });
    };

    const teamsSheet = workbook.addWorksheet('Peserta');
    teamsSheet.columns = [
      { header: 'Nama Tim', key: 'team', width: 36 },
      { header: 'Status', key: 'status', width: 24 },
      { header: 'Tanggal Daftar', key: 'created_at', width: 22 },
      { header: 'File Logo', key: 'logo', width: 24 },
      { header: 'Kategori', key: 'category', width: 22 }
    ];
    addHeader(teamsSheet, 'E');
    for (const [index, participant] of participantRows.entries()) {
      const rowNumber = index + 2;
      teamsSheet.addRow({
        team: participant.team_name, status: participant.status_label,
        created_at: participant.created_at || '', logo: participant.logo_name || '',
        category: participant.event_category || ''
      }).height = 42;
      await addPhoto(teamsSheet, rowNumber, 4, participant.logo_name, 36);
    }

    const categoryOrder = parseCategories(event.categories);
    const categories = [...new Set([
      ...categoryOrder,
      ...participantRows.map(participant => cleanText(participant.event_category, 100) || 'Tanpa Kategori')
    ])];
    categories.sort((left, right) => {
      const leftIndex = categoryOrder.indexOf(left);
      const rightIndex = categoryOrder.indexOf(right);
      if (leftIndex !== -1 || rightIndex !== -1) {
        return (leftIndex === -1 ? Number.MAX_SAFE_INTEGER : leftIndex) -
          (rightIndex === -1 ? Number.MAX_SAFE_INTEGER : rightIndex);
      }
      return left.localeCompare(right, 'id');
    });
    const usedSheetNames = new Set(['peserta']);
    const categorySheetName = category => {
      const base = (category || 'Tanpa Kategori')
        .replace(/[\\/?*:[\]]/g, ' ')
        .replace(/[\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^'+|'+$/g, '')
        .slice(0, 31) || 'Kategori';
      let name = base;
      let suffix = 2;
      while (usedSheetNames.has(name.toLocaleLowerCase('id-ID'))) {
        const ending = ` (${suffix++})`;
        name = `${base.slice(0, 31 - ending.length)}${ending}`;
      }
      usedSheetNames.add(name.toLocaleLowerCase('id-ID'));
      return name;
    };
    const sectionFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF211D13' } };
    const columnHeaderFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF80652E' } };
    const styleColumnHeader = row => {
      row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      row.fill = columnHeaderFill;
      row.alignment = { vertical: 'middle', wrapText: true };
    };

    for (const category of categories) {
      const sheet = workbook.addWorksheet(categorySheetName(category));
      sheet.columns = [
        { header: 'No.', width: 8 },
        { header: 'Nama', width: 30 },
        { header: 'No. Punggung', width: 15 },
        { header: 'Posisi / Bagian', width: 22 },
        { header: 'Tempat, Tanggal Lahir / Jabatan', width: 34 },
        { header: 'Foto', width: 16 }
      ];
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
      sheet.mergeCells('A1:F1');
      const categoryTitle = sheet.getCell('A1');
      categoryTitle.value = `${event.title} · ${category}`;
      categoryTitle.font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
      categoryTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17140C' } };
      categoryTitle.alignment = { vertical: 'middle' };
      sheet.getRow(1).height = 30;

      const teams = participantRows.filter(participant =>
        (cleanText(participant.event_category, 100) || 'Tanpa Kategori') === category);
      for (const participant of teams) {
        const teamHeaderRow = sheet.addRow(['', participant.team_name]);
        const teamRowNumber = teamHeaderRow.number;
        sheet.mergeCells(`B${teamRowNumber}:F${teamRowNumber}`);
        teamHeaderRow.height = 46;
        teamHeaderRow.eachCell({ includeEmpty: true }, cell => {
          cell.fill = sectionFill;
          cell.font = { bold: true, size: 14, color: { argb: 'FFE8C36B' } };
          cell.alignment = { vertical: 'middle', wrapText: true };
        });
        await addPhoto(sheet, teamRowNumber, 1, participant.logo_name, 40);

        const metadataRow = sheet.addRow([
          `Status: ${participant.status_label}`,
          `Jumlah pemain: ${participant.players.length}`,
          `Jumlah pelatih/ofisial: ${participant.staff.length}`,
          `Tanggal daftar: ${participant.created_at || '—'}`
        ]);
        sheet.mergeCells(`D${metadataRow.number}:F${metadataRow.number}`);
        metadataRow.eachCell({ includeEmpty: true }, cell => {
          cell.font = { italic: true, color: { argb: 'FFAAA496' } };
          cell.alignment = { vertical: 'middle', wrapText: true };
        });

        const playersHeading = sheet.addRow(['DAFTAR PEMAIN']);
        sheet.mergeCells(`A${playersHeading.number}:F${playersHeading.number}`);
        playersHeading.getCell(1).font = { bold: true, color: { argb: 'FF80652E' } };
        const playerHeader = sheet.addRow(['No.', 'Nama Pemain', 'No. Punggung', 'Posisi', 'Tempat, Tanggal Lahir', 'Foto']);
        styleColumnHeader(playerHeader);
        if (participant.players.length) {
          for (const [index, player] of participant.players.entries()) {
            const playerRow = sheet.addRow([
              index + 1,
              player.name,
              player.number,
              player.position || '',
              combinedBirthInfo(player.birth_info, player.birth_place, player.birth_date),
              player.photo || ''
            ]);
            playerRow.height = 42;
            playerRow.alignment = { vertical: 'middle', wrapText: true };
            await addPhoto(sheet, playerRow.number, 6, player.photo, 36);
          }
        } else {
          const emptyPlayersRow = sheet.addRow(['Belum ada data pemain.']);
          sheet.mergeCells(`A${emptyPlayersRow.number}:F${emptyPlayersRow.number}`);
          emptyPlayersRow.getCell(1).font = { italic: true, color: { argb: 'FF8E8779' } };
        }

        const staffHeading = sheet.addRow(['DAFTAR PELATIH & OFISIAL']);
        sheet.mergeCells(`A${staffHeading.number}:F${staffHeading.number}`);
        staffHeading.getCell(1).font = { bold: true, color: { argb: 'FF80652E' } };
        const staffHeader = sheet.addRow(['No.', 'Nama', 'Bagian', 'Jabatan', '', 'Foto']);
        styleColumnHeader(staffHeader);
        if (participant.staff.length) {
          for (const [index, member] of participant.staff.entries()) {
            const staffRow = sheet.addRow([
              index + 1, member.name, member.role, member.position || '', '', member.photo || ''
            ]);
            staffRow.height = 42;
            staffRow.alignment = { vertical: 'middle', wrapText: true };
            await addPhoto(sheet, staffRow.number, 6, member.photo, 36);
          }
        } else {
          const emptyStaffRow = sheet.addRow(['Belum ada data pelatih/ofisial.']);
          sheet.mergeCells(`A${emptyStaffRow.number}:F${emptyStaffRow.number}`);
          emptyStaffRow.getCell(1).font = { italic: true, color: { argb: 'FF8E8779' } };
        }
        sheet.addRow([]);
      }
      if (!teams.length) {
        const emptyCategory = sheet.addRow(['Belum ada tim pada kategori ini.']);
        sheet.mergeCells(`A${emptyCategory.number}:F${emptyCategory.number}`);
        emptyCategory.getCell(1).font = { italic: true, color: { argb: 'FF8E8779' } };
      }
    }
    const buffer = await workbook.xlsx.writeBuffer();
    const filename = `peserta-${event.title.replace(/[^a-z0-9-]/gi, '-').replace(/-+/g, '-').slice(0, 60)}.xlsx`;
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`
    });
    res.send(Buffer.from(buffer));
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/team-logos/:filename/download', requireAdmin, (req, res) => {
  const filename = String(req.params.filename || '');
  if (!storedLogoName(filename)) return apiError(res, 'Nama file logo tidak valid.', 400);
  const team = db.prepare('SELECT team_name FROM team_accounts WHERE logo_name=?').get(filename);
  if (!team) return apiError(res, 'Logo tim tidak ditemukan.', 404);
  const filePath = path.join(TEAM_LOGOS_DIR, filename);
  if (!fs.existsSync(filePath)) return apiError(res, 'File logo tim tidak ditemukan.', 404);
  const slug = team.team_name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'logo-tim';
  const extension = path.extname(filename).slice(1);
  res.download(filePath, `${slug}-logo.${extension}`);
});

app.use('/team-logos', express.static(TEAM_LOGOS_DIR, {
  dotfiles: 'deny',
  index: false,
  fallthrough: true,
  setHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  }
}));
app.use('/news-images', express.static(NEWS_IMAGES_DIR, {
  dotfiles: 'deny',
  index: false,
  fallthrough: true,
  setHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  }
}));

const logoContentTypes = new Map([
  ['image/png', { extension: 'png', signature: buffer => buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) }],
  ['image/jpeg', { extension: 'jpg', signature: buffer => buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255 }],
  ['image/webp', { extension: 'webp', signature: buffer => buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' }]
]);
const storedLogoName = name => typeof name === 'string' && /^[0-9a-f-]{36}\.(?:png|jpg|webp)$/i.test(name);
async function removeStoredLogo(name) {
  if (!storedLogoName(name)) return;
  try {
    await fs.promises.unlink(path.join(TEAM_LOGOS_DIR, name));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
async function removeLogoIfUnused(name) {
  if (!name) return;
  const referenced = db.prepare(`SELECT 1 FROM event_teams WHERE logo_name=?
    UNION ALL SELECT 1 FROM participant_registrations WHERE logo_name=?
    UNION ALL SELECT 1 FROM matches WHERE home_logo=? OR away_logo=?
    UNION ALL SELECT 1 FROM team_roster_players WHERE photo_name=?
    UNION ALL SELECT 1 FROM team_roster_staff WHERE photo_name=?
    UNION ALL SELECT 1 FROM participant_roster_photos WHERE photo_name=?
    UNION ALL SELECT 1 FROM team_account_players WHERE photo_name=?
    UNION ALL SELECT 1 FROM sponsors WHERE logo_name=?
    UNION ALL SELECT 1 FROM team_accounts WHERE logo_name=?
    UNION ALL SELECT 1 FROM ifl_members WHERE photo_name=? LIMIT 1`)
    .get(name, name, name, name, name, name, name, name, name, name, name);
  if (referenced) return;
  const referencedByPendingRoster = db.prepare('SELECT players_json,staff_json FROM participant_roster_intakes')
    .all().some(intake => [
      ...JSON.parse(intake.players_json),
      ...JSON.parse(intake.staff_json)
    ].some(member => member.photo === name));
  if (!referencedByPendingRoster) await removeStoredLogo(name);
}

app.put('/api/admin/news/:id/thumbnail', requireAdmin, newsImageLimiter, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '5mb'
}), async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID berita tidak valid.');
  const article = db.prepare('SELECT thumbnail FROM news_articles WHERE id=?').get(id);
  if (!article) return apiError(res, 'Berita tidak ditemukan.', 404);
  const image = logoContentTypes.get(req.get('content-type'));
  if (!Buffer.isBuffer(req.body) || !req.body.length ||
      !image || !validImageUpload(req.get('content-type'), req.body)) {
    return apiError(res, 'Pilih gambar PNG, JPG, atau WEBP yang valid.');
  }
  const filename = `${randomUUID()}.${image.extension}`;
  try {
    await fs.promises.writeFile(path.join(NEWS_IMAGES_DIR, filename), req.body, { flag: 'wx' });
    db.prepare(`UPDATE news_articles SET thumbnail=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(filename, id);
  } catch (error) {
    try {
      await removeStoredNewsImage(filename);
    } catch (cleanupError) {
      console.error('Gagal membersihkan thumbnail berita yang tidak tersimpan:', cleanupError);
    }
    return next(error);
  }
  if (article.thumbnail) {
    try {
      await removeStoredNewsImage(article.thumbnail);
    } catch (error) {
      return next(error);
    }
  }
  res.json({ ok: true, thumbnail: filename });
});
app.delete('/api/admin/news/:id/thumbnail', requireAdmin, async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID berita tidak valid.');
  const article = db.prepare('SELECT thumbnail FROM news_articles WHERE id=?').get(id);
  if (!article) return apiError(res, 'Berita tidak ditemukan.', 404);
  db.prepare(`UPDATE news_articles SET thumbnail=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(id);
  try {
    await removeStoredNewsImage(article.thumbnail);
  } catch (error) {
    return next(error);
  }
  res.json({ ok: true });
});
app.post('/api/admin/news/:id/gallery', requireAdmin, newsImageLimiter, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '5mb'
}), async (req, res, next) => {
  const newsId = Number(req.params.id);
  if (!Number.isInteger(newsId) || newsId < 1) return apiError(res, 'ID berita tidak valid.');
  if (!db.prepare('SELECT id FROM news_articles WHERE id=?').get(newsId)) {
    return apiError(res, 'Berita tidak ditemukan.', 404);
  }
  const image = logoContentTypes.get(req.get('content-type'));
  if (!Buffer.isBuffer(req.body) || !req.body.length ||
      !image || !validImageUpload(req.get('content-type'), req.body)) {
    return apiError(res, 'Pilih gambar PNG, JPG, atau WEBP yang valid.');
  }
  const filename = `${randomUUID()}.${image.extension}`;
  try {
    await fs.promises.writeFile(path.join(NEWS_IMAGES_DIR, filename), req.body, { flag: 'wx' });
  } catch (error) {
    return next(error);
  }
  let inserted;
  try {
    inserted = db.transaction(() => {
      const count = db.prepare('SELECT COUNT(*) AS count FROM news_gallery_images WHERE news_id=?').get(newsId).count;
      if (count >= 12) return { error: 'Setiap berita maksimal memiliki 12 foto galeri.' };
      const result = db.prepare(`INSERT INTO news_gallery_images(news_id,image_name,sort_order)
        VALUES(?,?,(SELECT COALESCE(MAX(sort_order)+1,0) FROM news_gallery_images WHERE news_id=?))`)
        .run(newsId, filename, newsId);
      db.prepare('UPDATE news_articles SET updated_at=CURRENT_TIMESTAMP WHERE id=?').run(newsId);
      return { id: Number(result.lastInsertRowid) };
    })();
  } catch (error) {
    try {
      await removeStoredNewsImage(filename);
    } catch (cleanupError) {
      console.error('Gagal membersihkan foto galeri berita yang tidak tersimpan:', cleanupError);
    }
    return next(error);
  }
  if (inserted.error) {
    try {
      await removeStoredNewsImage(filename);
    } catch (error) {
      return next(error);
    }
    return apiError(res, inserted.error, 409);
  }
  res.status(201).json({ ok: true, image: { id: inserted.id, image_name: filename } });
});
app.delete('/api/admin/news/:id/gallery/:imageId', requireAdmin, async (req, res, next) => {
  const newsId = Number(req.params.id);
  const imageId = Number(req.params.imageId);
  if (!Number.isInteger(newsId) || newsId < 1 || !Number.isInteger(imageId) || imageId < 1) {
    return apiError(res, 'ID berita atau foto galeri tidak valid.');
  }
  const image = db.prepare(`SELECT id,image_name FROM news_gallery_images
    WHERE id=? AND news_id=?`).get(imageId, newsId);
  if (!image) return apiError(res, 'Foto galeri tidak ditemukan.', 404);
  db.prepare('DELETE FROM news_gallery_images WHERE id=?').run(imageId);
  db.prepare('UPDATE news_articles SET updated_at=CURRENT_TIMESTAMP WHERE id=?').run(newsId);
  try {
    await removeStoredNewsImage(image.image_name);
  } catch (error) {
    return next(error);
  }
  res.json({ ok: true });
});
app.delete('/api/admin/news/:id', requireAdmin, async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID berita tidak valid.');
  const article = db.prepare('SELECT id,thumbnail FROM news_articles WHERE id=?').get(id);
  if (!article) return apiError(res, 'Berita tidak ditemukan.', 404);
  const images = db.prepare('SELECT image_name FROM news_gallery_images WHERE news_id=?')
    .all(id).map(image => image.image_name);
  db.prepare('DELETE FROM news_articles WHERE id=?').run(id);
  try {
    await Promise.all([article.thumbnail, ...images].filter(Boolean).map(removeStoredNewsImage));
  } catch (error) {
    return next(error);
  }
  res.json({ ok: true });
});

async function clearLinkRegistrationData() {
  const registrations = db.prepare(`SELECT id,event_id,team_name,logo_name,status
    FROM participant_registrations WHERE team_account_id IS NULL`).all();
  const approvedTeams = registrations
    .filter(registration => registration.status === 'approved')
    .map(registration => db.prepare('SELECT id FROM event_teams WHERE event_id=? AND team_name=? AND team_account_id IS NULL')
      .get(registration.event_id, registration.team_name))
    .filter(Boolean);
  const teamIds = [...new Set(approvedTeams.map(team => team.id))];
  const logoNames = [
    ...registrations.map(registration => registration.logo_name),
    ...db.prepare('SELECT photo_name FROM participant_roster_photos').all().map(row => row.photo_name),
    ...teamIds.flatMap(teamId => [
      ...db.prepare(`SELECT p.photo_name FROM team_roster_submissions s
        JOIN team_roster_players p ON p.submission_id=s.id WHERE s.event_team_id=?`).all(teamId),
      ...db.prepare(`SELECT staff.photo_name FROM team_roster_submissions s
        JOIN team_roster_staff staff ON staff.submission_id=s.id WHERE s.event_team_id=?`).all(teamId)
    ].map(row => row.photo_name))
  ].filter(Boolean);
  const tokenCount = db.prepare('SELECT COUNT(*) AS count FROM events WHERE registration_token IS NOT NULL').get().count;
  const clearData = db.transaction(() => {
    for (const teamId of teamIds) {
      clearAppliedRostersForTeam(teamId);
      db.prepare('DELETE FROM event_teams WHERE id=?').run(teamId);
    }
    db.prepare('DELETE FROM participant_registrations WHERE team_account_id IS NULL').run();
    db.prepare('UPDATE events SET registration_token=NULL WHERE registration_token IS NOT NULL').run();
  });
  clearData();
  await Promise.all([...new Set(logoNames)].map(removeLogoIfUnused));
  if (registrations.length || tokenCount) {
    console.log(`Pendaftaran tim lewat link dibersihkan: ${registrations.length} pendaftaran, ${teamIds.length} tim disetujui, ${tokenCount} link.`);
  }
}

app.post('/api/admin/sponsors', requireAdmin, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '1mb'
}), async (req, res, next) => {
  const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
  const role = typeof req.query.role === 'string' ? req.query.role.trim() : '';
  const rawUrl = typeof req.query.link_url === 'string' ? req.query.link_url.trim() : '';
  if (!name || name.length > 100) return apiError(res, 'Nama sponsor wajib diisi (maksimal 100 karakter).');
  if (role.length > 120) return apiError(res, 'Keterangan sponsor maksimal 120 karakter.');
  if (!rawUrl || rawUrl.length > 500) return apiError(res, 'Link sponsor wajib diisi (maksimal 500 karakter).');
  let link;
  try {
    link = new URL(rawUrl);
  } catch {
    return apiError(res, 'Link sponsor harus berupa URL yang valid.');
  }
  if (!['http:', 'https:'].includes(link.protocol) || !link.hostname || link.username || link.password) {
    return apiError(res, 'Link sponsor hanya boleh menggunakan alamat HTTP atau HTTPS yang valid.');
  }
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return apiError(res, 'Pilih file logo sponsor PNG, JPG, atau WEBP.');
  const image = logoContentTypes.get(req.get('content-type'));
  if (!image || !image.signature(req.body)) return apiError(res, 'File logo tidak valid. Gunakan gambar PNG, JPG, atau WEBP.');

  const filename = `${randomUUID()}.${image.extension}`;
  let result;
  try {
    await fs.promises.writeFile(path.join(TEAM_LOGOS_DIR, filename), req.body, { flag: 'wx' });
    result = db.prepare('INSERT INTO sponsors(name,role,logo_name,link_url) VALUES(?,?,?,?)')
      .run(name, role, filename, link.href);
  } catch (error) {
    try {
      await removeStoredLogo(filename);
    } catch (cleanupError) {
      console.error('Gagal membersihkan unggahan logo sponsor yang tidak tersimpan:', cleanupError);
    }
    return next(error);
  }
  res.status(201).json({ ok: true, id: Number(result.lastInsertRowid), name, role, logo_name: filename, link_url: link.href });
});

app.delete('/api/admin/sponsors/:id', requireAdmin, async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID sponsor tidak valid.');
  const sponsor = db.prepare('SELECT logo_name FROM sponsors WHERE id=?').get(id);
  if (!sponsor) return apiError(res, 'Sponsor tidak ditemukan.', 404);
  db.prepare('DELETE FROM sponsors WHERE id=?').run(id);
  try {
    await removeLogoIfUnused(sponsor.logo_name);
  } catch (error) {
    return next(error);
  }
  res.json({ ok: true });
});

app.put('/api/admin/matches/:id/logos/:side', requireAdmin, express.raw({
  type: ['image/png', 'image/jpeg', 'image/webp'],
  limit: '1mb'
}), async (req, res, next) => {
  const id = Number(req.params.id);
  const side = req.params.side;
  if (!Number.isInteger(id) || id < 1 || !['home', 'away'].includes(side)) return apiError(res, 'Pertandingan atau sisi tim tidak valid.');
  const match = db.prepare('SELECT home_logo,away_logo FROM matches WHERE id=?').get(id);
  if (!match) return apiError(res, 'Pertandingan tidak ditemukan.', 404);
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return apiError(res, 'Pilih file logo PNG, JPG, atau WEBP.');
  const image = logoContentTypes.get(req.get('content-type'));
  if (!image || !image.signature(req.body)) return apiError(res, 'File tidak valid. Gunakan gambar PNG, JPG, atau WEBP.');

  const filename = `${randomUUID()}.${image.extension}`;
  const previousFilename = match[`${side}_logo`];
  try {
    await fs.promises.writeFile(path.join(TEAM_LOGOS_DIR, filename), req.body, { flag: 'wx' });
    db.prepare(`UPDATE matches SET ${side}_logo=? WHERE id=?`).run(filename, id);
    try {
      await removeLogoIfUnused(previousFilename);
    } catch (error) {
      console.error('Gagal menghapus file logo lama:', error);
    }
  } catch (error) {
    try {
      await removeStoredLogo(filename);
    } catch (cleanupError) {
      console.error('Gagal membersihkan unggahan logo yang tidak tersimpan:', cleanupError);
    }
    return next(error);
  }
  res.json({ ok: true, filename });
});

app.delete('/api/admin/matches/:id/logos/:side', requireAdmin, async (req, res, next) => {
  const id = Number(req.params.id);
  const side = req.params.side;
  if (!Number.isInteger(id) || id < 1 || !['home', 'away'].includes(side)) return apiError(res, 'Pertandingan atau sisi tim tidak valid.');
  const match = db.prepare(`SELECT ${side}_logo AS logo FROM matches WHERE id=?`).get(id);
  if (!match) return apiError(res, 'Pertandingan tidak ditemukan.', 404);
  db.prepare(`UPDATE matches SET ${side}_logo=NULL WHERE id=?`).run(id);
  try {
    await removeLogoIfUnused(match.logo);
  } catch (error) {
    return next(error);
  }
  res.json({ ok: true });
});

app.get('/api/admin/matches/cards/export', requireAdmin, async (req, res, next) => {
  try {
    const matches = db.prepare(`SELECT m.id,m.match_date,m.match_time,m.home_team,m.away_team,
      m.home_score,m.away_score,m.event_category,m.round_name,e.title AS event_title
      FROM matches m LEFT JOIN events e ON e.id=m.event_id
      ORDER BY m.match_date,m.match_time,m.id`).all();
    const scorers = db.prepare(`SELECT match_id,team_side,player_name,jersey_number,goals,own_goal,minute,half
      FROM match_scorers ORDER BY match_id,id`).all();
    const cards = db.prepare(`SELECT match_id,team_side,player_name,jersey_number,card_type,minute,half
      FROM match_cards ORDER BY match_id,id`).all();
    const scorersByMatch = new Map();
    const cardsByMatch = new Map();
    for (const scorer of scorers) {
      if (!scorersByMatch.has(scorer.match_id)) scorersByMatch.set(scorer.match_id, []);
      scorersByMatch.get(scorer.match_id).push(scorer);
    }
    for (const card of cards) {
      if (!cardsByMatch.has(card.match_id)) cardsByMatch.set(card.match_id, []);
      cardsByMatch.get(card.match_id).push(card);
    }
    const workbook = new ExcelJS.Workbook();
    const matchesByDate = new Map();
    for (const match of matches) {
      const date = String(match.match_date || '');
      const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : 'Tanpa tanggal';
      if (!matchesByDate.has(dateKey)) matchesByDate.set(dateKey, []);
      matchesByDate.get(dateKey).push(match);
    }
    const headers = [
      'Tanggal', 'Event', 'Kategori', 'Babak', 'Pertandingan', 'Skor',
      'Jenis Catatan', 'Tim', 'Pemain', 'Nomor Punggung', 'Jumlah Gol',
      'Kartu', 'Menit', 'Paruh'
    ];
    for (const [date, dateMatches] of matchesByDate) {
      const sheet = workbook.addWorksheet(date);
      sheet.addRow(headers);
      for (const match of dateMatches) {
        const base = [
          date === 'Tanpa tanggal' ? '' : date, match.event_title || '', match.event_category || '', match.round_name || '',
          `${match.home_team} vs ${match.away_team}`,
          match.home_score == null || match.away_score == null ? '' : `${match.home_score} : ${match.away_score}`
        ];
        const records = [
          ...(scorersByMatch.get(match.id) || []).map(scorer => ({
            kind: scorer.own_goal ? 'Gol Bunuh Diri (OG)' : 'Gol', side: scorer.team_side, name: scorer.player_name,
            number: scorer.jersey_number || '', goals: scorer.goals, card: '',
            minute: scorer.minute ?? '', half: scorer.half === 'second' ? 'Kedua' : 'Pertama'
          })),
          ...(cardsByMatch.get(match.id) || []).map(card => ({
            kind: 'Kartu', side: card.team_side, name: card.player_name,
            number: card.jersey_number || '', goals: '', card: card.card_type === 'red' ? 'Merah' : 'Kuning',
            minute: card.minute ?? '', half: card.half === 'second' ? 'Kedua' : 'Pertama'
          }))
        ];
        if (!records.length) {
          sheet.addRow([...base, 'Tidak ada catatan', '', '', '', '', '', '', '']);
          continue;
        }
        for (const record of records) {
          const team = record.side === 'home' ? match.home_team : match.away_team;
          sheet.addRow([...base, record.kind, team, record.name, record.number, record.goals,
            record.card, record.minute, record.half]);
        }
      }
      sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF80652E' } };
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.autoFilter = { from: 'A1', to: `N${sheet.rowCount}` };
      [15, 26, 20, 20, 38, 12, 18, 26, 28, 17, 15, 12, 12, 14]
        .forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
    }
    if (!matchesByDate.size) {
      const sheet = workbook.addWorksheet('Tidak ada data');
      sheet.addRow(headers);
    }
    const buffer = await workbook.xlsx.writeBuffer();
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="catatan-gol-dan-kartu.xlsx"',
      'Cache-Control': 'private, no-store'
    });
    res.send(Buffer.from(buffer));
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/matches', requireAdmin, (req, res) => {
  const b = req.body || {};
  const matchDate = cleanText(b.match_date, 10);
  const home = cleanText(b.home_team, 100);
  const away = cleanText(b.away_team, 100);
  const homeScore = b.home_score === '' || b.home_score == null ? null : Number(b.home_score);
  const awayScore = b.away_score === '' || b.away_score == null ? null : Number(b.away_score);
  const homePenaltyScore = b.home_penalty_score === '' || b.home_penalty_score == null ? null : Number(b.home_penalty_score);
  const awayPenaltyScore = b.away_penalty_score === '' || b.away_penalty_score == null ? null : Number(b.away_penalty_score);
  const phase = cleanText(b.phase || 'other', 20);
  const groupName = cleanText(b.group_name, 40);
  if (!validDate(matchDate) || !home || !away || home === away) return apiError(res, 'Tanggal dan dua nama tim wajib diisi. Nama tim harus berbeda.');
  if ((homeScore !== null && (!Number.isInteger(homeScore) || homeScore < 0 || homeScore > 99)) ||
      (awayScore !== null && (!Number.isInteger(awayScore) || awayScore < 0 || awayScore > 99))) return apiError(res, 'Skor harus berupa angka 0–99.');
  if ((homePenaltyScore !== null && (!Number.isInteger(homePenaltyScore) || homePenaltyScore < 0 || homePenaltyScore > 99)) ||
      (awayPenaltyScore !== null && (!Number.isInteger(awayPenaltyScore) || awayPenaltyScore < 0 || awayPenaltyScore > 99))) return apiError(res, 'Skor adu penalti harus berupa angka 0–99.');
  if (!['other', 'group', 'league', 'knockout'].includes(phase)) return apiError(res, 'Fase pertandingan tidak valid.');
  const eventId = b.event_id ? Number(b.event_id) : null;
  if (eventId && (!Number.isInteger(eventId) || !db.prepare('SELECT id FROM events WHERE id=?').get(eventId))) return apiError(res, 'Event yang dipilih tidak ditemukan.');
  const eventCategory = validEventCategory(eventId, b.event_category);
  if (eventCategory === null) return apiError(res, 'Kategori pertandingan tidak sesuai dengan kategori event yang dipilih.');
  if (['group', 'league'].includes(phase) && (!eventId || !eventCategory)) {
    return apiError(res, 'Fase grup atau liga memerlukan event dan kategori.');
  }
  const teamData = resolveMatchEventTeams(eventId, eventCategory, { home, away }, {
    home: b.home_event_team_id,
    away: b.away_event_team_id
  });
  if (teamData.error) return apiError(res, teamData.error);
  const status = cleanText(b.status || (homeScore !== null && awayScore !== null ? 'Selesai' : 'Terjadwal'), 30);
  if ((homeScore === null) !== (awayScore === null)) return apiError(res, 'Isi kedua skor pertandingan atau kosongkan keduanya.');
  if (status === 'Selesai' && (homeScore === null || awayScore === null)) return apiError(res, 'Pertandingan selesai harus memiliki kedua skor.');
  if (phase === 'knockout' && status === 'Selesai' && homeScore === awayScore &&
      (homePenaltyScore === null || awayPenaltyScore === null || homePenaltyScore === awayPenaltyScore)) {
    return apiError(res, 'Skor imbang di babak gugur harus diputuskan dengan skor adu penalti yang berbeda.');
  }
  if ((homePenaltyScore !== null || awayPenaltyScore !== null) &&
      (phase !== 'knockout' || homeScore === null || homeScore !== awayScore ||
       homePenaltyScore === null || awayPenaltyScore === null)) {
    return apiError(res, 'Skor adu penalti hanya diisi untuk skor imbang pada babak gugur.');
  }
  const scorerData = validateMatchScorers(b.scorers, teamData.teams, homeScore, awayScore, status);
  if (scorerData.error) return apiError(res, scorerData.error);
  const cardData = validateMatchCards(b.cards, teamData.teams, status);
  if (cardData.error) return apiError(res, cardData.error);
  const manOfMatchData = validateManOfMatch(b.man_of_match_player_id, teamData.teams, status);
  if (manOfMatchData.error) return apiError(res, manOfMatchData.error);
  const homeLogo = resolveMatchLogo(eventId, eventCategory, home, null, 'home', teamData.teams.home);
  const awayLogo = resolveMatchLogo(eventId, eventCategory, away, null, 'away', teamData.teams.away);
  const saveMatch = db.transaction(() => {
    const info = db.prepare(`INSERT INTO matches(
      event_id,match_date,match_time,home_team,away_team,home_event_team_id,away_event_team_id,
      home_score,away_score,venue,status,round_name,event_category,phase,group_name,home_penalty_score,away_penalty_score,home_logo,away_logo
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      eventId, matchDate, cleanText(b.match_time,5), home, away,
      teamData.ids.home, teamData.ids.away, homeScore, awayScore,
      cleanText(b.venue,160), status, cleanText(b.round_name,100), eventCategory,
      phase, groupName, homePenaltyScore, awayPenaltyScore, homeLogo, awayLogo
    );
    const matchId = Number(info.lastInsertRowid);
    const manOfMatch = manOfMatchData.player;
    db.prepare(`UPDATE matches SET man_of_match_player_id=?,man_of_match_name=?,
      man_of_match_number=?,man_of_match_team=? WHERE id=?`)
      .run(manOfMatch?.id ?? null, manOfMatch?.player_name ?? null,
        manOfMatch?.jersey_number ?? null, manOfMatch?.team ?? null, matchId);
    saveMatchScorers(matchId, scorerData.scorers);
    saveMatchCards(matchId, cardData.cards);
    return info;
  });
  const info = saveMatch();
  const bracket = phase === 'group' ? getBracketProgress(eventId, eventCategory) : { generated: false, warning: '' };
  if (eventId && eventCategory) syncGeneratedBracket(eventId, eventCategory);
  res.status(201).json({ id: Number(info.lastInsertRowid), ...bracket });
});
app.put('/api/admin/matches/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const existing = Number.isInteger(id) && id > 0 ? db.prepare('SELECT * FROM matches WHERE id=?').get(id) : null;
  if (!existing) return apiError(res, 'Pertandingan tidak ditemukan.', 404);
  const generated = Boolean(existing.generated_bracket);
  const matchDate = cleanText(b.match_date, 10);
  const home = generated ? existing.home_team : cleanText(b.home_team, 100);
  const away = generated ? existing.away_team : cleanText(b.away_team, 100);
  const homeScore = b.home_score === '' || b.home_score == null ? null : Number(b.home_score);
  const awayScore = b.away_score === '' || b.away_score == null ? null : Number(b.away_score);
  const homePenaltyScore = b.home_penalty_score === '' || b.home_penalty_score == null ? null : Number(b.home_penalty_score);
  const awayPenaltyScore = b.away_penalty_score === '' || b.away_penalty_score == null ? null : Number(b.away_penalty_score);
  const phase = generated ? existing.phase : cleanText(b.phase || 'other', 20);
  const groupName = generated ? existing.group_name : cleanText(b.group_name, 40);
  const eventId = generated ? existing.event_id : (b.event_id ? Number(b.event_id) : null);
  const eventCategory = generated ? existing.event_category : validEventCategory(eventId, b.event_category);
  const status = cleanText(b.status || (homeScore !== null && awayScore !== null ? 'Selesai' : 'Terjadwal'), 30);
  if (!validDate(matchDate) || !home || !away || home === away) return apiError(res, 'Data pertandingan tidak valid.');
  if ((homeScore !== null && (!Number.isInteger(homeScore) || homeScore < 0 || homeScore > 99)) ||
      (awayScore !== null && (!Number.isInteger(awayScore) || awayScore < 0 || awayScore > 99))) return apiError(res, 'Skor harus berupa angka 0–99.');
  if ((homePenaltyScore !== null && (!Number.isInteger(homePenaltyScore) || homePenaltyScore < 0 || homePenaltyScore > 99)) ||
      (awayPenaltyScore !== null && (!Number.isInteger(awayPenaltyScore) || awayPenaltyScore < 0 || awayPenaltyScore > 99))) return apiError(res, 'Skor adu penalti harus berupa angka 0–99.');
  if (!generated && !['other', 'group', 'league', 'knockout'].includes(phase)) return apiError(res, 'Fase pertandingan tidak valid.');
  if (eventId && (!Number.isInteger(eventId) || !db.prepare('SELECT id FROM events WHERE id=?').get(eventId))) return apiError(res, 'Event yang dipilih tidak ditemukan.');
  if (eventCategory === null) return apiError(res, 'Kategori pertandingan tidak sesuai dengan kategori event yang dipilih.');
  if (['group', 'league'].includes(phase) && (!eventId || !eventCategory)) {
    return apiError(res, 'Fase grup atau liga memerlukan event dan kategori.');
  }
  const teamData = generated
    ? resolveMatchEventTeams(eventId, eventCategory, { home, away }, {
      home: existing.home_event_team_id ?? undefined,
      away: existing.away_event_team_id ?? undefined
    })
    : resolveMatchEventTeams(eventId, eventCategory, { home, away }, {
      home: b.home_event_team_id,
      away: b.away_event_team_id
    });
  if (teamData.error) return apiError(res, teamData.error);
  if ((homeScore === null) !== (awayScore === null)) return apiError(res, 'Isi kedua skor pertandingan atau kosongkan keduanya.');
  if (status === 'Selesai' && (homeScore === null || awayScore === null)) return apiError(res, 'Pertandingan selesai harus memiliki kedua skor.');
  if (phase === 'knockout' && status === 'Selesai' && homeScore === awayScore &&
      (homePenaltyScore === null || awayPenaltyScore === null || homePenaltyScore === awayPenaltyScore)) {
    return apiError(res, 'Skor imbang di babak gugur harus diputuskan dengan skor adu penalti yang berbeda.');
  }
  if ((homePenaltyScore !== null || awayPenaltyScore !== null) &&
      (phase !== 'knockout' || homeScore === null || homeScore !== awayScore ||
       homePenaltyScore === null || awayPenaltyScore === null)) {
    return apiError(res, 'Skor adu penalti hanya diisi untuk skor imbang pada babak gugur.');
  }
  const scorerData = validateMatchScorers(b.scorers, teamData.teams, homeScore, awayScore, status);
  if (scorerData.error) return apiError(res, scorerData.error);
  const cardData = validateMatchCards(b.cards, teamData.teams, status);
  if (cardData.error) return apiError(res, cardData.error);
  const manOfMatchData = validateManOfMatch(b.man_of_match_player_id, teamData.teams, status);
  if (manOfMatchData.error) return apiError(res, manOfMatchData.error);
  if (status === 'Selesai') {
    for (const side of ['home', 'away']) {
      const sourceId = existing[`${side}_source_match_id`];
      if (sourceId && !matchWinner(db.prepare('SELECT * FROM matches WHERE id=?').get(sourceId))) {
        return apiError(res, 'Pertandingan babak gugur belum dapat diselesaikan karena pemenang babak sebelumnya belum tersedia.');
      }
    }
    if (generated && existing.home_qualifier_seed &&
        !getGroupMatches(eventId, eventCategory).every(isFinished)) {
      return apiError(res, 'Babak grup harus selesai sebelum hasil babak gugur dapat dimasukkan.');
    }
  }
  const oldEventId = existing.event_id;
  const oldCategory = existing.event_category;
  const homeLogo = generated ? existing.home_logo : resolveMatchLogo(eventId, eventCategory, home, existing, 'home', teamData.teams.home);
  const awayLogo = generated ? existing.away_logo : resolveMatchLogo(eventId, eventCategory, away, existing, 'away', teamData.teams.away);
  const manOfMatch = manOfMatchData.player;
  db.prepare(`UPDATE matches SET event_id=?,match_date=?,match_time=?,home_team=?,away_team=?,home_score=?,away_score=?,
    venue=?,status=?,round_name=?,event_category=?,phase=?,group_name=?,home_penalty_score=?,away_penalty_score=?,
    home_event_team_id=?,away_event_team_id=?,home_logo=?,away_logo=?,man_of_match_player_id=?,man_of_match_name=?,
    man_of_match_number=?,man_of_match_team=? WHERE id=?`)
    .run(eventId, matchDate, cleanText(b.match_time,5), home, away, homeScore, awayScore,
      cleanText(b.venue,160), status, generated ? existing.round_name : cleanText(b.round_name,100),
      eventCategory, phase, groupName, homePenaltyScore, awayPenaltyScore,
      teamData.ids.home, teamData.ids.away, homeLogo, awayLogo,
      manOfMatch?.id ?? null, manOfMatch?.player_name ?? null, manOfMatch?.jersey_number ?? null,
      manOfMatch?.team ?? null, id);
  saveMatchScorers(id, scorerData.scorers);
  saveMatchCards(id, cardData.cards);
  for (const filename of [existing.home_logo, existing.away_logo]) {
    if (filename && filename !== homeLogo && filename !== awayLogo) {
      removeLogoIfUnused(filename).catch(error => console.error('Gagal menghapus logo pertandingan yang tidak terpakai:', error));
    }
  }
  const oldBracket = oldEventId && oldCategory && (oldEventId !== eventId || oldCategory !== eventCategory)
    ? getBracketProgress(oldEventId, oldCategory)
    : null;
  const bracket = phase === 'group' ? getBracketProgress(eventId, eventCategory) : { generated: false, warning: '' };
  if (oldEventId && oldCategory) syncGeneratedBracket(oldEventId, oldCategory);
  if (eventId && eventCategory) syncGeneratedBracket(eventId, eventCategory);
  res.json({ ok: true, ...(oldBracket && oldBracket.generated ? oldBracket : bracket) });
});
app.delete('/api/admin/matches/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID tidak valid.');
  const match = db.prepare('SELECT * FROM matches WHERE id=?').get(id);
  if (!match) return apiError(res, 'Pertandingan tidak ditemukan.', 404);
  if (match.generated_bracket) return apiError(res, 'Pertandingan bagan otomatis tidak dapat dihapus. Edit jadwal atau hasilnya.');
  const info = db.prepare('DELETE FROM matches WHERE id=?').run(id);
  if (match.phase === 'group' && match.event_id && match.event_category) {
    getBracketProgress(match.event_id, match.event_category);
    syncGeneratedBracket(match.event_id, match.event_category);
  }
  for (const filename of [match.home_logo, match.away_logo]) {
    removeLogoIfUnused(filename).catch(error => console.error('Gagal menghapus file logo pertandingan:', error));
  }
  res.json({ ok: true });
});

app.put('/api/admin/settings', requireAdmin, (req, res) => {
  const b = req.body || {};
  const allowed = ['contact_name','contact_phone','contact_phone_2','contact_email','venue','about'];
  const upsert = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const tx = db.transaction(() => {
    for (const key of allowed) if (Object.prototype.hasOwnProperty.call(b, key)) upsert.run(key, cleanText(b[key], key === 'about' ? 2000 : 250));
  });
  tx();
  res.json({ ok: true });
});
app.post('/api/admin/change-password', requireAdmin, (req, res) => {
  const current = String(req.body.current_password ?? '');
  const next = String(req.body.new_password ?? '');
  if (next.length < 8 || next.length > 200) return apiError(res, 'Password baru harus 8–200 karakter.');
  const admin = db.prepare('SELECT * FROM admins WHERE id=?').get(req.session.adminId);
  if (!admin || !bcrypt.compareSync(current, admin.password_hash)) return apiError(res, 'Password saat ini salah.', 401);
  db.prepare('UPDATE admins SET password_hash=? WHERE id=?').run(bcrypt.hashSync(next, 12), admin.id);
  res.json({ ok: true });
});
app.put('/api/admin/change-username', requireAdmin, (req, res) => {
  const current = String(req.body.current_password ?? '');
  const username = String(req.body.new_username ?? '').trim();
  if (!validTeamUsername(username) || username.length > 80) {
    return apiError(res, 'Username harus 3–80 karakter dan hanya boleh berisi huruf, angka, titik, garis bawah, @, +, atau -.');
  }
  const admin = db.prepare('SELECT * FROM admins WHERE id=?').get(req.session.adminId);
  if (!admin || !bcrypt.compareSync(current, admin.password_hash)) return apiError(res, 'Password saat ini salah.', 401);
  const duplicate = db.prepare('SELECT id FROM admins WHERE username=? COLLATE NOCASE AND id<>?').get(username, admin.id);
  if (duplicate) return apiError(res, 'Username tersebut sudah digunakan admin lain.', 409);
  db.prepare('UPDATE admins SET username=? WHERE id=?').run(username, admin.id);
  req.session.username = username;
  res.json({ ok: true, username });
});

app.get('/player-pass', (req, res) => {
  res.set({ 'Cache-Control':'no-store','Referrer-Policy':'no-referrer' });
  const sendPage = () => res.sendFile(path.join(__dirname,'public','player-pass.html'));
  if (!Object.prototype.hasOwnProperty.call(req.query, 'batch')) return sendPage();
  if (!req.session.teamAccountId) return res.redirect('/login-tim');
  return requireTeam(req, res, sendPage);
});
app.get('/akun-peserta', (req, res) => res.redirect(302, '/player-pass'));
app.get('/gate', (req, res) => res.status(410).send('Fitur scan gate sudah dinonaktifkan.'));

function newIflMemberCode() {
  return `IFL-${new Date().getFullYear()}-${randomUUID().slice(0, 12).toUpperCase()}`;
}
function hashPassToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
function validPassToken(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}
function participantUsernameBase(memberName) {
  const username = String(memberName || '').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('id-ID')
    .replace(/[^a-z0-9._-]+/g, '.').replace(/^[._-]+|[._-]+$/g, '');
  return username.slice(0, 70) || 'peserta';
}
function participantInitialPassword(member) {
  if (member.source_type === 'team_player') {
    const player = db.prepare('SELECT birth_date FROM team_account_players WHERE id=?')
      .get(member.source_id);
    if (player && /^\d{4}-\d{2}-\d{2}$/.test(player.birth_date || '')) return player.birth_date;
  }
  return '12345678';
}
function legacyTeamParticipantUsernameBase(teamName, memberName) {
  const normalize = value => String(value || '').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('id-ID')
    .replace(/[^a-z0-9._-]+/g, '.').replace(/^[._-]+|[._-]+$/g, '');
  return [normalize(teamName), normalize(memberName)].filter(Boolean).join('.').slice(0, 70) || 'peserta';
}
function migrateLegacyParticipantUsernames() {
  const migrationKey = 'participant-usernames-use-member-name';
  if (db.prepare('SELECT 1 FROM ifl_app_migrations WHERE migration_key=?').get(migrationKey)) return;
  const accounts = db.prepare(`SELECT a.member_id,a.username,m.team_name,m.member_name
    FROM ifl_participant_accounts a JOIN ifl_members m ON m.id=a.member_id`).all();
  const updateUsername = db.prepare(`UPDATE ifl_participant_accounts
    SET username=?,auth_version=auth_version+1,updated_at=CURRENT_TIMESTAMP WHERE member_id=?`);
  const migration = db.transaction(() => {
    for (const account of accounts) {
      const legacyBase = legacyTeamParticipantUsernameBase(account.team_name,account.member_name);
      const suffix = account.username.startsWith(`${legacyBase}.`)
        ? account.username.slice(legacyBase.length+1) : '';
      if (account.username !== legacyBase && !/^\d+$/.test(suffix)) continue;
      const base = participantUsernameBase(account.member_name);
      let username = base;
      let index = 2;
      while (db.prepare(`SELECT 1 FROM ifl_participant_accounts
        WHERE username=? COLLATE NOCASE AND member_id<>?`).get(username,account.member_id)) {
        const suffixValue = String(index++);
        username = `${base.slice(0,Math.max(1,79-suffixValue.length))}.${suffixValue}`;
      }
      if (username !== account.username) updateUsername.run(username,account.member_id);
    }
    db.prepare('INSERT INTO ifl_app_migrations(migration_key) VALUES(?)').run(migrationKey);
  });
  migration();
}
function encryptPassToken(token) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', PASS_TOKEN_ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url')
  ].join('.');
}
function decryptPassToken(value) {
  const [ivValue,tagValue,encryptedValue] = String(value || '').split('.');
  const iv = Buffer.from(ivValue || '', 'base64url');
  const tag = Buffer.from(tagValue || '', 'base64url');
  const encrypted = Buffer.from(encryptedValue || '', 'base64url');
  if (iv.length !== 12 || tag.length !== 16 || !encrypted.length) {
    throw new Error('Data token kartu tidak valid.');
  }
  const decipher = createDecipheriv('aes-256-gcm', PASS_TOKEN_ENCRYPTION_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}
function ensureParticipantAccount(member) {
  const existing = db.prepare('SELECT id,username FROM ifl_participant_accounts WHERE member_id=?')
    .get(member.id);
  if (existing) return { username: existing.username, created: false };
  if (db.prepare('SELECT 1 FROM ifl_participant_account_tombstones WHERE member_id=?').get(member.id)) {
    return { deleted: true };
  }
  const base = participantUsernameBase(member.member_name);
  let username = base;
  let suffix = 2;
  while (db.prepare('SELECT 1 FROM ifl_participant_accounts WHERE username=? COLLATE NOCASE').get(username)) {
    username = `${base.slice(0, Math.max(1, 79 - String(suffix).length))}.${suffix}`;
    suffix += 1;
  }
  const password = participantInitialPassword(member);
  db.prepare(`INSERT INTO ifl_participant_accounts(member_id,username,password_hash)
    VALUES(?,?,?)`).run(member.id, username, bcrypt.hashSync(password, 12));
  return { username, password, created: true };
}
function teamPassMemberSourceBelongsToTeam(member, teamId) {
  if (!member || !Number.isInteger(Number(teamId)) || Number(teamId) < 1 ||
      Number(member.team_account_id) !== Number(teamId)) return false;
  const sourceId = Number(member.source_id);
  if (!Number.isInteger(sourceId) || sourceId < 1) return false;
  if (member.source_type === 'team_player') {
    return Boolean(db.prepare('SELECT 1 FROM team_account_players WHERE id=? AND team_account_id=?')
      .get(sourceId, Number(teamId)));
  }
  if (member.source_type === 'team_staff') {
    return Boolean(db.prepare('SELECT 1 FROM team_account_staff WHERE id=? AND team_account_id=?')
      .get(sourceId, Number(teamId)));
  }
  return false;
}
function passMemberCanBeViewedByRequest(member, req) {
  if (passMemberSourceIsValid(member)) return true;
  const teamId = req.session?.teamAccountId;
  if (!teamId || !teamPassMemberSourceBelongsToTeam(member, teamId)) return false;
  const team = db.prepare('SELECT auth_version FROM team_accounts WHERE id=?').get(teamId);
  return Boolean(team && team.auth_version === req.session.teamAuthVersion);
}
function syncTeamProfilePassMember(teamId, sourceType, sourceId) {
  const player = sourceType === 'team_player'
    ? db.prepare(`SELECT p.id,p.player_name AS member_name,p.jersey_number,p.position,p.photo_name,t.team_name
      FROM team_account_players p JOIN team_accounts t ON t.id=p.team_account_id
      WHERE p.id=? AND p.team_account_id=?`).get(sourceId, teamId)
    : null;
  const staff = sourceType === 'team_staff'
    ? db.prepare(`SELECT s.id,s.staff_name AS member_name,s.role,s.position,s.photo_name,t.team_name
      FROM team_account_staff s JOIN team_accounts t ON t.id=s.team_account_id
      WHERE s.id=? AND s.team_account_id=?`).get(sourceId, teamId)
    : null;
  const source = player || staff;
  if (!source) return null;
  const memberType = sourceType === 'team_player'
    ? 'player'
    : source.role === 'Pelatih' ? 'coach' : 'official';
  db.prepare(`INSERT INTO ifl_members(
    member_code,member_type,member_name,team_name,team_account_id,source_type,source_id,
    jersey_number,position,photo_name,status
  ) VALUES(?,?,?,?,?,?,?,?,?,?,'active')
  ON CONFLICT(source_type,source_id) DO UPDATE SET
    member_type=excluded.member_type,member_name=excluded.member_name,
    team_name=excluded.team_name,team_account_id=excluded.team_account_id,
    jersey_number=excluded.jersey_number,position=excluded.position,
    photo_name=excluded.photo_name,updated_at=CURRENT_TIMESTAMP`)
    .run(newIflMemberCode(),memberType,source.member_name,source.team_name,teamId,
      sourceType,source.id,player?.jersey_number ?? null,source.position,source.photo_name);
  const member = db.prepare('SELECT * FROM ifl_members WHERE source_type=? AND source_id=?')
    .get(sourceType, sourceId);
  const approved = passMemberSourceIsValid(member);
  const cardUrl = ensureIflPassCard(member.id,null,approved);
  if (!approved) db.prepare('UPDATE ifl_member_cards SET card_enabled=0 WHERE member_id=?').run(member.id);
  return { member, cardUrl, approved };
}
function issueIflPassCard(memberId, issuedByAdminId = null, cardEnabled = true) {
  const member = db.prepare('SELECT * FROM ifl_members WHERE id=?').get(memberId);
  const teamOwned = teamPassMemberSourceBelongsToTeam(member, member?.team_account_id);
  if (!member || (member.status !== 'active' && !(teamOwned && !cardEnabled)) ||
      (!passMemberSourceIsValid(member) && !teamOwned)) return null;
  const token = randomBytes(32).toString('base64url');
  db.prepare(`INSERT INTO ifl_member_cards(
    member_id,token_hash,token_encrypted,card_enabled,issued_at,issued_by_admin_id
  ) VALUES(?,?,?,?,CURRENT_TIMESTAMP,?)
    ON CONFLICT(member_id) DO UPDATE SET token_hash=excluded.token_hash,
      token_encrypted=excluded.token_encrypted,
      card_enabled=1,issued_at=CURRENT_TIMESTAMP,
      issued_by_admin_id=COALESCE(excluded.issued_by_admin_id,ifl_member_cards.issued_by_admin_id)`)
    .run(memberId, hashPassToken(token), encryptPassToken(token), cardEnabled ? 1 : 0, issuedByAdminId);
  return `/player-pass?token=${encodeURIComponent(token)}`;
}
function ensureIflPassCard(memberId, issuedByAdminId = null, cardEnabled = true) {
  const member = db.prepare('SELECT * FROM ifl_members WHERE id=?').get(memberId);
  const teamOwned = teamPassMemberSourceBelongsToTeam(member, member?.team_account_id);
  if (!member || (member.status !== 'active' && !(teamOwned && !cardEnabled)) ||
      (!passMemberSourceIsValid(member) && !teamOwned)) return null;
  const existing = db.prepare('SELECT member_id FROM ifl_member_cards WHERE member_id=?').get(memberId);
  if (existing) return null;
  return issueIflPassCard(memberId, issuedByAdminId, cardEnabled);
}
function syncIflPassMembers() {
  migrateLegacyParticipantUsernames();
  const addOrRefresh = db.prepare(`INSERT INTO ifl_members(
    member_code,member_type,member_name,team_name,team_account_id,source_type,source_id,
    jersey_number,position,photo_name
  ) VALUES(?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(source_type,source_id) DO UPDATE SET
    member_type=excluded.member_type,member_name=excluded.member_name,
    team_name=excluded.team_name,team_account_id=excluded.team_account_id,
    jersey_number=excluded.jersey_number,position=excluded.position,status='active',
    photo_name=excluded.photo_name,updated_at=CURRENT_TIMESTAMP`);
  const issuedCards = {};
  const newAccounts = {};
  const sync = db.transaction(() => {
    const registeredPlayerIds = new Set();
    const players = db.prepare(`SELECT rp.team_account_player_id,rp.player_name,rp.jersey_number,rp.position,rp.photo_name,
      et.team_account_id,COALESCE(NULLIF(TRIM(et.team_name),''),t.team_name) AS participant_team_name,t.team_name
      FROM team_roster_players rp
      JOIN team_roster_submissions rs ON rs.id=rp.submission_id
      JOIN event_teams et ON et.id=rs.event_team_id
      LEFT JOIN team_accounts t ON t.id=et.team_account_id
      WHERE rs.status='approved' AND et.team_account_id IS NOT NULL`).all();
    for (const rosterPlayer of players) {
      let player = rosterPlayer.team_account_player_id
        ? db.prepare(`SELECT id,player_name,jersey_number,position,photo_name,verified
            FROM team_account_players WHERE id=? AND team_account_id=?`)
          .get(rosterPlayer.team_account_player_id, rosterPlayer.team_account_id)
        : null;
      if (!player) {
        player = db.prepare(`SELECT id,player_name,jersey_number,position,photo_name,verified
          FROM team_account_players
          WHERE team_account_id=? AND verified=1
            AND LOWER(TRIM(player_name))=LOWER(TRIM(?)) AND jersey_number=?
          ORDER BY id LIMIT 1`)
          .get(rosterPlayer.team_account_id, rosterPlayer.player_name, rosterPlayer.jersey_number);
      }
      if (!player) continue;
      registeredPlayerIds.add(player.id);
      addOrRefresh.run(newIflMemberCode(),'player',player.player_name,rosterPlayer.participant_team_name,
        rosterPlayer.team_account_id,'team_player',player.id,player.jersey_number,player.position,player.photo_name);
      const member = db.prepare(`SELECT id FROM ifl_members
        WHERE source_type='team_player' AND source_id=?`).get(player.id);
      if (member) {
        const cardUrl = ensureIflPassCard(member.id);
        if (cardUrl) issuedCards[member.id] = cardUrl;
        const account = ensureParticipantAccount({
          ...player, id: member.id, source_id: player.id,
          source_type: 'team_player', member_name: player.player_name,
          team_name: rosterPlayer.participant_team_name
        });
        if (account.created) newAccounts[member.id] = {
          member_id: member.id, member_name: player.player_name, team_name: rosterPlayer.participant_team_name,
          username: account.username, password: account.password
        };
      }
    }
    const registeredStaffIds = new Set();
    const staffRows = db.prepare(`SELECT rp.team_account_staff_id,rp.staff_name,rp.role,rp.position,rp.photo_name,
      et.team_account_id,COALESCE(NULLIF(TRIM(et.team_name),''),t.team_name) AS participant_team_name,t.team_name
      FROM team_roster_staff rp
      JOIN team_roster_submissions rs ON rs.id=rp.submission_id
      JOIN event_teams et ON et.id=rs.event_team_id
      LEFT JOIN team_accounts t ON t.id=et.team_account_id
      WHERE rs.status='approved' AND et.team_account_id IS NOT NULL`).all();
    for (const rosterStaff of staffRows) {
      let staff = rosterStaff.team_account_staff_id
        ? db.prepare(`SELECT id,staff_name,role,position,photo_name
            FROM team_account_staff WHERE id=? AND team_account_id=?`)
          .get(rosterStaff.team_account_staff_id, rosterStaff.team_account_id)
        : null;
      if (!staff) {
        staff = db.prepare(`SELECT id,staff_name,role,position,photo_name
          FROM team_account_staff
          WHERE team_account_id=? AND LOWER(TRIM(staff_name))=LOWER(TRIM(?))
            AND role=? ORDER BY id LIMIT 1`)
          .get(rosterStaff.team_account_id, rosterStaff.staff_name, rosterStaff.role);
      }
      if (!staff) continue;
      registeredStaffIds.add(staff.id);
      const memberType = rosterStaff.role === 'Pelatih' ? 'coach' : 'official';
      addOrRefresh.run(newIflMemberCode(),memberType,staff.staff_name,rosterStaff.participant_team_name,
        rosterStaff.team_account_id,'team_staff',staff.id,null,staff.position,staff.photo_name);
      const passMember = db.prepare(`SELECT id FROM ifl_members
        WHERE source_type='team_staff' AND source_id=?`).get(staff.id);
      if (passMember) {
        const cardUrl = ensureIflPassCard(passMember.id);
        if (cardUrl) issuedCards[passMember.id] = cardUrl;
        const account = ensureParticipantAccount({
          ...staff, id: passMember.id, source_id: staff.id,
          source_type: 'team_staff', member_name: staff.staff_name,
          team_name: rosterStaff.participant_team_name
        });
        if (account.created) newAccounts[passMember.id] = {
          member_id: passMember.id, member_name: staff.staff_name, team_name: rosterStaff.participant_team_name,
          username: account.username, password: account.password
        };
      }
    }
    const registeredManualIds = new Set();
    const publicTeams = db.prepare(`SELECT et.id,et.team_name
      FROM event_teams et
      WHERE et.team_account_id IS NULL`).all();
    const publicTeamById = new Map(publicTeams.map(team => [team.id, team.team_name]));
    const publicPlayers = db.prepare(`SELECT rp.id,rp.player_name,rp.jersey_number,rp.position,rp.photo_name,
      rs.event_team_id
      FROM team_roster_players rp
      JOIN team_roster_submissions rs ON rs.id=rp.submission_id
      JOIN event_teams et ON et.id=rs.event_team_id
      WHERE rs.status='approved' AND et.team_account_id IS NULL`).all();
    for (const rosterPlayer of publicPlayers) {
      const sourceId = Number(rosterPlayer.id);
      registeredManualIds.add(sourceId);
      addOrRefresh.run(newIflMemberCode(),'player',rosterPlayer.player_name,
        publicTeamById.get(rosterPlayer.event_team_id) || 'Tim Publik',null,'manual',sourceId,
        rosterPlayer.jersey_number,rosterPlayer.position || '',rosterPlayer.photo_name);
      const member = db.prepare(`SELECT id FROM ifl_members
        WHERE source_type='manual' AND source_id=?`).get(sourceId);
      if (member) {
        const cardUrl = ensureIflPassCard(member.id);
        if (cardUrl) issuedCards[member.id] = cardUrl;
      }
    }
    const publicStaff = db.prepare(`SELECT rsf.id,rsf.staff_name,rsf.role,rsf.position,rsf.photo_name,
      rs.event_team_id
      FROM team_roster_staff rsf
      JOIN team_roster_submissions rs ON rs.id=rsf.submission_id
      JOIN event_teams et ON et.id=rs.event_team_id
      WHERE rs.status='approved' AND et.team_account_id IS NULL`).all();
    for (const rosterStaff of publicStaff) {
      const sourceId = -Number(rosterStaff.id);
      if (sourceId >= 0) continue;
      registeredManualIds.add(sourceId);
      const memberType = rosterStaff.role === 'Pelatih' ? 'coach' : 'official';
      addOrRefresh.run(newIflMemberCode(),memberType,rosterStaff.staff_name,
        publicTeamById.get(rosterStaff.event_team_id) || 'Tim Publik',null,'manual',sourceId,
        null,rosterStaff.position || '',rosterStaff.photo_name);
      const member = db.prepare(`SELECT id FROM ifl_members
        WHERE source_type='manual' AND source_id=?`).get(sourceId);
      if (member) {
        const cardUrl = ensureIflPassCard(member.id);
        if (cardUrl) issuedCards[member.id] = cardUrl;
      }
    }
    const staleTeamMembers = db.prepare(`SELECT id,source_type,source_id FROM ifl_members
      WHERE source_type IN ('team_player','team_staff')
        OR (source_type='manual' AND source_id IS NOT NULL)`).all();
    for (const stale of staleTeamMembers) {
      const registered = stale.source_type === 'team_player'
        ? registeredPlayerIds.has(stale.source_id)
        : stale.source_type === 'team_staff'
          ? registeredStaffIds.has(stale.source_id)
          : registeredManualIds.has(stale.source_id);
      if (!registered) {
        db.prepare(`UPDATE ifl_members SET status='inactive',updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(stale.id);
        db.prepare('UPDATE ifl_member_cards SET card_enabled=0 WHERE member_id=?').run(stale.id);
      }
    }
  });
  sync();
  return { issuedCards, newAccounts };
}
function passMemberSourceIsValid(member) {
  if (!member) return false;
  if (member.source_type === 'team_player') {
    return Boolean(db.prepare(`SELECT 1
      FROM team_account_players p
      JOIN team_roster_players rp ON rp.team_account_player_id=p.id
      JOIN team_roster_submissions rs ON rs.id=rp.submission_id
      WHERE p.id=? AND rs.status='approved'
      UNION ALL
      SELECT 1
      FROM team_account_players p
      JOIN team_roster_players rp ON rp.team_account_player_id IS NULL
        AND LOWER(TRIM(rp.player_name))=LOWER(TRIM(p.player_name))
        AND rp.jersey_number=p.jersey_number
      JOIN team_roster_submissions rs ON rs.id=rp.submission_id
      JOIN event_teams et ON et.id=rs.event_team_id
      WHERE p.id=? AND rs.status='approved'
        AND et.team_account_id=p.team_account_id
      LIMIT 1`)
      .get(member.source_id, member.source_id));
  }
  if (member.source_type === 'team_staff') {
    return Boolean(db.prepare(`SELECT 1
      FROM team_account_staff s
      JOIN team_roster_staff rs ON rs.team_account_staff_id=s.id
      JOIN team_roster_submissions sub ON sub.id=rs.submission_id
      WHERE s.id=? AND sub.status='approved'
      UNION ALL
      SELECT 1
      FROM team_account_staff s
      JOIN team_accounts t ON t.id=s.team_account_id
      JOIN team_roster_staff rs ON LOWER(TRIM(rs.staff_name))=LOWER(TRIM(s.staff_name))
        AND rs.role=(CASE WHEN s.role='Pelatih' THEN 'Pelatih' ELSE 'Ofisial' END)
      JOIN team_roster_submissions sub ON sub.id=rs.submission_id
      JOIN event_teams et ON et.id=sub.event_team_id
      WHERE s.id=? AND sub.status='approved' AND et.team_account_id=s.team_account_id
      LIMIT 1`)
      .get(member.source_id, member.source_id));
  }
  if (member.source_type !== 'manual') return false;
  if (member.source_id === null) return true;
  const sourceId = Number(member.source_id);
  if (sourceId > 0) {
    return Boolean(db.prepare(`SELECT 1
      FROM team_roster_players rp
      JOIN team_roster_submissions rs ON rs.id=rp.submission_id
      JOIN event_teams et ON et.id=rs.event_team_id
      WHERE rp.id=? AND rs.status='approved' AND et.team_account_id IS NULL`)
      .get(sourceId));
  }
  if (sourceId < 0) {
    return Boolean(db.prepare(`SELECT 1
      FROM team_roster_staff rsf
      JOIN team_roster_submissions rs ON rs.id=rsf.submission_id
      JOIN event_teams et ON et.id=rs.event_team_id
      WHERE rsf.id=? AND rs.status='approved' AND et.team_account_id IS NULL`)
      .get(-sourceId));
  }
  return false;
}
function activateApprovedRosterPassCards(submissionId) {
  if (!Number.isInteger(submissionId) || submissionId < 1) return;
  const submission = db.prepare(`SELECT rs.event_team_id,et.team_account_id
    FROM team_roster_submissions rs
    JOIN event_teams et ON et.id=rs.event_team_id
    WHERE rs.id=?`).get(submissionId);
  if (!submission?.team_account_id) return;
  const playerRows = db.prepare(`SELECT team_account_player_id,player_name,jersey_number
    FROM team_roster_players WHERE submission_id=?`).all(submissionId);
  for (const rosterPlayer of playerRows) {
    let playerId = Number(rosterPlayer.team_account_player_id);
    if (!Number.isInteger(playerId) || playerId < 1) {
      playerId = db.prepare(`SELECT id FROM team_account_players
        WHERE team_account_id=? AND LOWER(TRIM(player_name))=LOWER(TRIM(?)) AND jersey_number=?
        ORDER BY id LIMIT 1`).get(
          submission.team_account_id,
          rosterPlayer.player_name,
          rosterPlayer.jersey_number
        )?.id;
    }
    playerId = Number(playerId);
    if (!Number.isInteger(playerId) || playerId < 1) continue;
    const member = db.prepare(`SELECT id FROM ifl_members
      WHERE source_type='team_player' AND source_id=?`).get(playerId);
    if (!member) continue;
    db.prepare(`UPDATE ifl_members SET status='active',updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(member.id);
    const card = db.prepare('SELECT member_id FROM ifl_member_cards WHERE member_id=?').get(member.id);
    if (card) {
      db.prepare('UPDATE ifl_member_cards SET card_enabled=1 WHERE member_id=?').run(member.id);
    } else {
      issueIflPassCard(member.id);
    }
  }
  const staffRows = db.prepare(`SELECT team_account_staff_id,staff_name,role
    FROM team_roster_staff WHERE submission_id=?`).all(submissionId);
  for (const rosterStaff of staffRows) {
    let staffId = Number(rosterStaff.team_account_staff_id);
    if (!Number.isInteger(staffId) || staffId < 1) {
      staffId = db.prepare(`SELECT id FROM team_account_staff
        WHERE team_account_id=? AND LOWER(TRIM(staff_name))=LOWER(TRIM(?)) AND role=?
        ORDER BY id LIMIT 1`).get(
          submission.team_account_id,
          rosterStaff.staff_name,
          rosterStaff.role
        )?.id;
    }
    staffId = Number(staffId);
    if (!Number.isInteger(staffId) || staffId < 1) continue;
    let member = db.prepare(`SELECT id FROM ifl_members
      WHERE source_type='team_staff' AND source_id=?`).get(staffId);
    if (!member) continue;
    db.prepare(`UPDATE ifl_members SET status='active',updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(member.id);
    const card = db.prepare('SELECT member_id FROM ifl_member_cards WHERE member_id=?').get(member.id);
    if (card) {
      db.prepare('UPDATE ifl_member_cards SET card_enabled=1 WHERE member_id=?').run(member.id);
    } else {
      issueIflPassCard(member.id);
    }
  }
}
function passMemberByToken(tokenHash) {
  return db.prepare(`SELECT m.id,m.member_code,m.member_type,m.member_name,m.team_name,
    m.team_account_id,m.source_type,m.source_id,m.jersey_number,m.position,m.photo_name,m.status,
    c.card_enabled,c.issued_at
    FROM ifl_member_cards c JOIN ifl_members m ON m.id=c.member_id
    WHERE c.token_hash=?`).get(tokenHash);
}
function passMemberCategories(member) {
  const categories = new Map();
  const addCategory = category => {
    const categoryKey = normalizeTeamName(category);
    if (categoryKey && !categories.has(categoryKey)) {
      categories.set(categoryKey,category.trim());
    }
  };
  let teams = [];
  if (member.source_type === 'team_player') {
    teams = db.prepare(`SELECT et.event_category
      FROM team_account_players p
      JOIN team_roster_players rp ON rp.team_account_player_id=p.id
        OR (rp.team_account_player_id IS NULL
          AND LOWER(TRIM(rp.player_name))=LOWER(TRIM(p.player_name))
          AND rp.jersey_number=p.jersey_number)
      JOIN team_roster_submissions rs ON rs.id=rp.submission_id
      JOIN event_teams et ON et.id=rs.event_team_id
      WHERE p.id=? AND p.team_account_id=? AND rs.status='approved'
        AND TRIM(et.event_category)<> ''
      ORDER BY et.event_id,et.id`).all(member.source_id,member.team_account_id);
  } else if (member.source_type === 'team_staff') {
    teams = db.prepare(`SELECT et.event_category
      FROM team_account_staff s
      JOIN team_roster_staff rsf ON rsf.team_account_staff_id=s.id
        OR (rsf.team_account_staff_id IS NULL
          AND LOWER(TRIM(rsf.staff_name))=LOWER(TRIM(s.staff_name))
          AND LOWER(TRIM(rsf.role))=LOWER(TRIM(s.role)))
      JOIN team_roster_submissions rs ON rs.id=rsf.submission_id
      JOIN event_teams et ON et.id=rs.event_team_id
      WHERE s.id=? AND s.team_account_id=? AND rs.status='approved'
        AND TRIM(et.event_category)<> ''
      ORDER BY et.event_id,et.id`).all(member.source_id,member.team_account_id);
  } else if (member.source_type === 'manual' && Number(member.source_id) > 0) {
    teams = db.prepare(`SELECT et.event_category
      FROM team_roster_players rp
      JOIN team_roster_submissions rs ON rs.id=rp.submission_id
      JOIN event_teams et ON et.id=rs.event_team_id
      WHERE rp.id=? AND rs.status='approved' AND et.team_account_id IS NULL
        AND TRIM(et.event_category)<> ''
      ORDER BY et.event_id,et.id`).all(member.source_id);
  } else if (member.source_type === 'manual' && Number(member.source_id) < 0) {
    teams = db.prepare(`SELECT et.event_category
      FROM team_roster_staff rsf
      JOIN team_roster_submissions rs ON rs.id=rsf.submission_id
      JOIN event_teams et ON et.id=rs.event_team_id
      WHERE rsf.id=? AND rs.status='approved' AND et.team_account_id IS NULL
        AND TRIM(et.event_category)<> ''
      ORDER BY et.event_id,et.id`).all(-Number(member.source_id));
  } else if (member.team_account_id) {
    teams = db.prepare(`SELECT event_category FROM event_teams
      WHERE team_account_id=? AND TRIM(event_category)<>''
      ORDER BY event_id,id`).all(member.team_account_id);
  } else {
    teams = db.prepare(`SELECT event_category FROM event_teams
      WHERE LOWER(TRIM(team_name))=LOWER(TRIM(?)) AND TRIM(event_category)<>''
      ORDER BY event_id,id`).all(member.team_name);
  }
  for (const team of teams) {
    addCategory(team.event_category);
  }
  return [...categories.values()];
}
app.post('/api/participant/login', loginLimiter, (req, res, next) => {
  syncIflPassMembers();
  const username = cleanText(req.body?.username, 80);
  const password = String(req.body?.password ?? '');
  const account = db.prepare(`SELECT a.id,a.username,a.password_hash,a.auth_version,
    m.id AS member_id,m.status,m.source_type,m.source_id
    FROM ifl_participant_accounts a JOIN ifl_members m ON m.id=a.member_id
    WHERE a.username=? COLLATE NOCASE`).get(username);
  if (!account || !bcrypt.compareSync(password, account.password_hash) ||
      !passMemberSourceIsValid(account)) {
    return apiError(res, 'Username atau password salah, atau roster belum valid.', 401);
  }
  req.session.regenerate(error => {
    if (error) return next(error);
    req.session.participantAccountId = account.id;
    req.session.participantAuthVersion = account.auth_version;
    req.session.participantUsername = account.username;
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      res.set('Cache-Control', 'no-store').json({ ok: true, username: account.username });
    });
  });
});
app.get('/api/participant/me', requireParticipant, (req, res) => {
  const account = db.prepare(`SELECT a.username,m.id AS member_id,m.member_code,m.member_name,
    m.member_type,m.team_name,m.jersey_number,m.position,m.photo_name,m.status,
    COALESCE(c.card_enabled,0) AS card_enabled
    FROM ifl_participant_accounts a JOIN ifl_members m ON m.id=a.member_id
    LEFT JOIN ifl_member_cards c ON c.member_id=m.id
    WHERE a.id=?`).get(req.session.participantAccountId);
  if (!account) return apiError(res, 'Akun peserta tidak ditemukan.', 404);
  res.set('Cache-Control', 'no-store').json({ account });
});
app.post('/api/participant/card', requireParticipant, (req, res) => {
  const account = db.prepare(`SELECT m.id,m.status,m.source_type,m.source_id,
    c.card_enabled,c.token_hash,c.token_encrypted FROM ifl_participant_accounts a
    JOIN ifl_members m ON m.id=a.member_id
    LEFT JOIN ifl_member_cards c ON c.member_id=m.id
    WHERE a.id=?`).get(req.session.participantAccountId);
  if (!account || !passMemberSourceIsValid(account)) {
    return apiError(res, 'Akun peserta atau roster tidak valid.', 409);
  }
  if (!account.card_enabled && !account.token_encrypted) {
    return apiError(res, 'ID Card dinonaktifkan admin. Hubungi admin IFL.', 409);
  }
  if (!account.token_encrypted) {
    const newCardUrl=issueIflPassCard(account.id);
    if (!newCardUrl) return apiError(res, 'ID Card tidak dapat dibuka.', 409);
    return res.set('Cache-Control', 'no-store').json({ ok: true, card_url: newCardUrl });
  }
  let token;
  try {
    token=decryptPassToken(account.token_encrypted);
  } catch (error) {
    console.error('Gagal membuka token ID Card peserta:',error);
    return apiError(res, 'Token ID Card perlu diterbitkan ulang admin.', 409);
  }
  if (!validPassToken(token) || hashPassToken(token)!==account.token_hash) {
    return apiError(res, 'Token ID Card tidak cocok. Minta admin menerbitkan ulang kartu.', 409);
  }
  const cardUrl=`/player-pass?token=${encodeURIComponent(token)}`;
  res.set('Cache-Control', 'no-store').json({ ok: true, card_url: cardUrl });
});
app.put('/api/participant/account', requireParticipant, (req, res) => {
  const currentPassword = String(req.body?.current_password ?? '');
  const username = cleanText(req.body?.username, 80);
  const newPassword = String(req.body?.new_password ?? '');
  if (!currentPassword) return apiError(res, 'Masukkan password saat ini.');
  if (!username && !newPassword) return apiError(res, 'Isi username atau password baru.');
  if (username && (username.length < 3 || !/^[A-Za-z0-9._-]+$/.test(username))) {
    return apiError(res, 'Username harus 3–80 karakter dan hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung.');
  }
  if (newPassword && (newPassword.length < 8 || newPassword.length > 200)) {
    return apiError(res, 'Password baru harus 8–200 karakter.');
  }
  const account = db.prepare(`SELECT id,username,password_hash,auth_version
    FROM ifl_participant_accounts WHERE id=?`).get(req.session.participantAccountId);
  if (!account || !bcrypt.compareSync(currentPassword, account.password_hash)) {
    return apiError(res, 'Password saat ini salah.', 401);
  }
  const nextUsername = username || account.username;
  const nextPasswordHash = newPassword ? bcrypt.hashSync(newPassword, 12) : account.password_hash;
  try {
    db.prepare(`UPDATE ifl_participant_accounts SET username=?,password_hash=?,
      auth_version=auth_version+1,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(nextUsername, nextPasswordHash, account.id);
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return apiError(res, 'Username sudah digunakan peserta lain.', 409);
    }
    throw error;
  }
  const updated = db.prepare('SELECT auth_version FROM ifl_participant_accounts WHERE id=?').get(account.id);
  req.session.participantAuthVersion = updated.auth_version;
  req.session.participantUsername = nextUsername;
  res.set('Cache-Control', 'no-store').json({ ok: true, username: nextUsername });
});
app.post('/api/participant/logout', requireParticipant, (req, res) => {
  delete req.session.participantAccountId;
  delete req.session.participantAuthVersion;
  delete req.session.participantUsername;
  req.session.save(error => {
    if (error) return apiError(res, 'Logout gagal. Coba lagi.', 500);
    res.json({ ok: true });
  });
});

app.get('/api/admin/pass', requireAdmin, (req, res) => {
  const syncResult = syncIflPassMembers();
  res.set('Cache-Control', 'no-store');
  const members = db.prepare(`SELECT m.id,m.member_code,m.member_type,m.member_name,m.team_name,
    m.team_account_id,m.source_type,m.source_id,m.jersey_number,m.position,m.photo_name,m.status,
    m.created_at,c.card_enabled,c.issued_at,a.username AS account_username,
    CASE
      WHEN m.source_type='team_player' AND EXISTS(
        SELECT 1 FROM team_account_players p
        JOIN team_roster_players rp ON rp.team_account_player_id=p.id
        JOIN team_roster_submissions rs ON rs.id=rp.submission_id
        WHERE p.id=m.source_id AND rs.status='approved'
      ) THEN 1
      WHEN m.source_type='team_staff' AND EXISTS(
        SELECT 1 FROM team_account_staff s
        JOIN team_roster_staff rs ON rs.team_account_staff_id=s.id
        JOIN team_roster_submissions sub ON sub.id=rs.submission_id
        WHERE s.id=m.source_id AND sub.status='approved'
      ) THEN 1
      WHEN m.source_type='manual' THEN 1 ELSE 0
    END AS source_valid
    FROM ifl_members m LEFT JOIN ifl_member_cards c ON c.member_id=m.id
    LEFT JOIN ifl_participant_accounts a ON a.member_id=m.id
    ORDER BY m.member_name COLLATE NOCASE,m.id`).all();
  const stats = db.prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN member_type='player' THEN 1 ELSE 0 END) AS players,
    SUM(CASE WHEN member_type='coach' THEN 1 ELSE 0 END) AS coaches,
    SUM(CASE WHEN member_type='official' THEN 1 ELSE 0 END) AS officials,
    SUM(CASE WHEN status='active' THEN 1 ELSE 0 END) AS active
    FROM ifl_members`).get();
  res.json({
    members, stats,
    new_accounts: Object.values(syncResult.newAccounts)
  });
});

app.get('/api/admin/pass/members/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID anggota tidak valid.');
  const member = db.prepare(`SELECT m.id,m.member_code,m.member_type,m.member_name,m.team_name,
    m.team_account_id,m.source_type,m.source_id,m.jersey_number,m.position,m.photo_name,
    m.status,m.created_at,c.card_enabled,c.issued_at,
    CASE
      WHEN m.source_type='team_player' AND EXISTS(
        SELECT 1 FROM team_account_players p
        JOIN team_roster_players rp ON rp.team_account_player_id=p.id
        JOIN team_roster_submissions rs ON rs.id=rp.submission_id
        WHERE p.id=m.source_id AND rs.status='approved'
      ) THEN 1
      WHEN m.source_type='team_staff' AND EXISTS(
        SELECT 1 FROM team_account_staff s
        JOIN team_roster_staff rs ON rs.team_account_staff_id=s.id
        JOIN team_roster_submissions sub ON sub.id=rs.submission_id
        WHERE s.id=m.source_id AND sub.status='approved'
      ) THEN 1
      WHEN m.source_type='manual' THEN 1 ELSE 0
    END AS source_valid
    FROM ifl_members m LEFT JOIN ifl_member_cards c ON c.member_id=m.id
    WHERE m.id=?`).get(id);
  if (!member) return apiError(res, 'Anggota tidak ditemukan.', 404);
  res.set('Cache-Control','no-store').json({ member });
});

app.put('/api/admin/pass/members/:id/account', requireAdmin, (req, res) => {
  const memberId = Number(req.params.id);
  if (!Number.isInteger(memberId) || memberId < 1) return apiError(res, 'ID anggota tidak valid.');
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  if (username.length < 3 || username.length > 80 || !/^[A-Za-z0-9._-]+$/.test(username)) {
    return apiError(res, 'Username harus 3–80 karakter dan hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung.');
  }
  if (password && (password.length < 8 || password.length > 200)) {
    return apiError(res, 'Password baru harus 8–200 karakter.');
  }

  const member = db.prepare('SELECT * FROM ifl_members WHERE id=?').get(memberId);
  if (!member || member.status !== 'active' || !passMemberSourceIsValid(member)) {
    return apiError(res, 'Anggota tidak aktif atau roster belum diverifikasi.', 409);
  }
  const account = db.prepare('SELECT id,username,password_hash FROM ifl_participant_accounts WHERE member_id=?')
    .get(memberId);
  if (!account) return apiError(res, 'Akun peserta belum dibuat.', 404);
  if (account.username === username && !password) {
    return apiError(res, 'Username atau password baru harus diubah.');
  }
  const passwordHash = password ? bcrypt.hashSync(password, 12) : account.password_hash;
  try {
    db.prepare(`UPDATE ifl_participant_accounts SET username=?,password_hash=?,
      auth_version=auth_version+1,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(username, passwordHash, account.id);
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return apiError(res, 'Username sudah digunakan peserta lain.', 409);
    }
    throw error;
  }
  res.set('Cache-Control', 'no-store').json({ ok: true, username });
});

app.post('/api/admin/pass/members/:id/account/reset', requireAdmin, (req, res) => {
  const memberId = Number(req.params.id);
  if (!Number.isInteger(memberId) || memberId < 1) return apiError(res, 'ID anggota tidak valid.');
  const member = db.prepare('SELECT * FROM ifl_members WHERE id=?').get(memberId);
  if (!member || member.status !== 'active' || !passMemberSourceIsValid(member)) {
    return apiError(res, 'Anggota tidak aktif atau roster belum diverifikasi.', 409);
  }
  db.prepare('DELETE FROM ifl_participant_account_tombstones WHERE member_id=?').run(memberId);
  const account = ensureParticipantAccount(member);
  const password = participantInitialPassword(member);
  db.prepare(`UPDATE ifl_participant_accounts
    SET password_hash=?,auth_version=auth_version+1,updated_at=CURRENT_TIMESTAMP
    WHERE member_id=?`).run(bcrypt.hashSync(password, 12), memberId);
  const current = db.prepare('SELECT username FROM ifl_participant_accounts WHERE member_id=?')
    .get(memberId);
  res.set('Cache-Control', 'no-store').json({
    ok: true, username: current.username, password,
    created: account.created
  });
});

app.delete('/api/admin/pass/members/:id/account', requireAdmin, (req, res) => {
  const memberId = Number(req.params.id);
  if (!Number.isInteger(memberId) || memberId < 1) return apiError(res, 'ID anggota tidak valid.');
  const member = db.prepare('SELECT id,member_name FROM ifl_members WHERE id=?').get(memberId);
  if (!member) return apiError(res, 'Anggota tidak ditemukan.', 404);
  const account = db.prepare('SELECT id FROM ifl_participant_accounts WHERE member_id=?').get(memberId);
  if (!account) return apiError(res, 'Akun peserta sudah tidak ada.', 404);

  db.transaction(() => {
    db.prepare('DELETE FROM ifl_participant_accounts WHERE id=?').run(account.id);
    db.prepare(`INSERT INTO ifl_participant_account_tombstones(member_id)
      VALUES(?) ON CONFLICT(member_id) DO UPDATE SET deleted_at=CURRENT_TIMESTAMP`)
      .run(memberId);
  })();
  res.set('Cache-Control', 'no-store').json({
    ok: true,
    member_name: member.member_name,
    message: 'Akun peserta berhasil dihapus.'
  });
});

app.post('/api/admin/pass/members', requireAdmin, (req, res) => {
  const memberType = cleanText(req.body?.member_type, 20);
  const memberName = capitalizeWords(req.body?.member_name, 100);
  const teamAccountId = req.body?.team_account_id ? Number(req.body.team_account_id) : null;
  const teamNameInput = capitalizeWords(req.body?.team_name, 100);
  const jerseyValue = req.body?.jersey_number;
  const jerseyNumber = jerseyValue === undefined || jerseyValue === '' ? null : Number(jerseyValue);
  const position = capitalizeWords(req.body?.position, 60);
  if (!['player','coach','official'].includes(memberType) || !memberName) {
    return apiError(res, 'Nama dan role anggota yang valid wajib diisi.');
  }
  if (teamAccountId !== null && (!Number.isInteger(teamAccountId) || teamAccountId < 1)) {
    return apiError(res, 'Tim yang dipilih tidak valid.');
  }
  const team = teamAccountId === null ? null :
    db.prepare('SELECT id,team_name FROM team_accounts WHERE id=?').get(teamAccountId);
  if (teamAccountId !== null && !team) return apiError(res, 'Tim tidak ditemukan.', 404);
  const teamName = team?.team_name || teamNameInput;
  if (!teamName) return apiError(res, 'Nama tim wajib diisi.');
  if (memberType === 'player' && jerseyNumber !== null &&
      (!Number.isInteger(jerseyNumber) || jerseyNumber < 0 || jerseyNumber > 9999)) {
    return apiError(res, 'Nomor punggung harus berupa angka 0–9999.');
  }
  try {
    const result = db.prepare(`INSERT INTO ifl_members(
      member_code,member_type,member_name,team_name,team_account_id,source_type,
      jersey_number,position
      ) VALUES(?,?,?,?,?,'manual',?,?)`).run(
      newIflMemberCode(),memberType,memberName,teamName,team?.id || null,
      jerseyNumber,position
    );
    const id = Number(result.lastInsertRowid);
    const cardUrl = ensureIflPassCard(id, req.session.adminId);
    const account = ensureParticipantAccount({
      id, member_name: memberName, team_name: teamName, source_type: 'manual'
    });
    res.status(201).json({
      ok: true, id,
      ...(cardUrl ? { card_url: cardUrl } : {}),
      participant_account: { username: account.username, password: account.password }
    });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return apiError(res, 'Gagal membuat ID anggota unik. Silakan coba kembali.', 409);
    throw error;
  }
});

app.put('/api/admin/pass/members/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID anggota tidak valid.');
  const member = db.prepare('SELECT * FROM ifl_members WHERE id=?').get(id);
  if (!member) return apiError(res, 'Anggota tidak ditemukan.', 404);
  const status = req.body?.status ?? member.status;
  if (!['active','inactive'].includes(status)) return apiError(res, 'Status anggota tidak valid.');
  const hasEditableFields = ['member_name','member_type','team_name','jersey_number','position']
    .some(field => Object.prototype.hasOwnProperty.call(req.body || {},field));
  if (hasEditableFields && member.source_type !== 'manual') {
    return apiError(res, 'Data roster terhubung harus diedit melalui menu Tim & Pemain.', 409);
  }
  const name = hasEditableFields ? capitalizeWords(req.body?.member_name,100) : member.member_name;
  const memberType = hasEditableFields ? cleanText(req.body?.member_type,20) : member.member_type;
  const teamName = hasEditableFields ? capitalizeWords(req.body?.team_name,100) : member.team_name;
  const position = hasEditableFields ? capitalizeWords(req.body?.position,60) : member.position;
  const numberValue = hasEditableFields ? req.body?.jersey_number : member.jersey_number;
  const jerseyNumber = numberValue === '' || numberValue === null || numberValue === undefined
    ? null : Number(numberValue);
  if (hasEditableFields && (!name || !teamName || !['player','coach','official'].includes(memberType) ||
      (jerseyNumber !== null && (!Number.isInteger(jerseyNumber) || jerseyNumber < 0 || jerseyNumber > 9999)))) {
    return apiError(res, 'Data anggota tidak valid.');
  }
  db.prepare(`UPDATE ifl_members SET member_name=?,member_type=?,team_name=?,jersey_number=?,
    position=?,status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
    .run(name,memberType,teamName,jerseyNumber,position,status,id);
  res.json({ ok: true });
});

app.delete('/api/admin/pass/members/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID anggota tidak valid.');
  const result = db.prepare(`UPDATE ifl_members
    SET status='inactive',updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(id);
  if (!result.changes) return apiError(res, 'Anggota tidak ditemukan.', 404);
  res.json({ ok: true, message: 'Anggota dinonaktifkan; riwayat akses tetap disimpan.' });
});

app.put('/api/admin/pass/members/:id/photo', requireAdmin, rosterPhotoLimiter, express.raw({
  type: ['image/png','image/jpeg','image/webp'],
  limit: '2mb'
}), async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID anggota tidak valid.');
  const image = logoContentTypes.get(req.get('content-type'));
  if (!Buffer.isBuffer(req.body) || !req.body.length || !image || !image.signature(req.body)) {
    return apiError(res, 'File foto tidak valid. Gunakan PNG, JPG, atau WEBP.');
  }
  const member = db.prepare(`SELECT photo_name,source_type FROM ifl_members WHERE id=?`).get(id);
  if (!member) return apiError(res, 'Anggota tidak ditemukan.', 404);
  if (member.source_type !== 'manual') {
    return apiError(res, 'Foto anggota roster harus diubah melalui menu Tim & Pemain.', 409);
  }
  const filename = `${randomUUID()}.${image.extension}`;
  try {
    await fs.promises.writeFile(path.join(TEAM_LOGOS_DIR,filename),req.body,{flag:'wx'});
    db.prepare(`UPDATE ifl_members SET photo_name=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(filename,id);
  } catch (error) {
    try { await removeStoredLogo(filename); } catch (cleanupError) { console.error(cleanupError); }
    return next(error);
  }
  if (member.photo_name) await removeLogoIfUnused(member.photo_name);
  res.json({ ok: true });
});

app.post('/api/admin/pass/members/:id/card', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID anggota tidak valid.');
  const member = db.prepare('SELECT * FROM ifl_members WHERE id=?').get(id);
  if (!member) return apiError(res, 'Anggota tidak ditemukan.', 404);
  if (member.status !== 'active' || !passMemberSourceIsValid(member)) {
    return apiError(res, 'Anggota tidak aktif atau roster belum diverifikasi.', 409);
  }
  const cardUrl = issueIflPassCard(id, req.session.adminId);
  if (!cardUrl) return apiError(res, 'ID Card tidak dapat diterbitkan.', 409);
  res.set('Cache-Control','no-store').json({
    ok: true, card_url: cardUrl
  });
});

app.put('/api/admin/pass/members/:id/card', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const enabled = req.body?.enabled;
  if (!Number.isInteger(id) || id < 1) return apiError(res, 'ID anggota tidak valid.');
  if (typeof enabled !== 'boolean') return apiError(res, 'Status kartu tidak valid.');
  const result = db.prepare('UPDATE ifl_member_cards SET card_enabled=? WHERE member_id=?')
    .run(enabled ? 1 : 0,id);
  if (!result.changes) return apiError(res, 'Kartu anggota belum diterbitkan.', 404);
  res.json({ ok: true });
});

app.get('/api/pass/card/:token', async (req, res, next) => {
  const token = req.params.token;
  if (!validPassToken(token)) return apiError(res, 'Tautan kartu tidak valid.', 404);
  const member = passMemberByToken(hashPassToken(token));
  if (!member ||
      !passMemberCanBeViewedByRequest(member, req)) {
    return apiError(res, 'Tautan kartu tidak valid atau sudah dicabut.', 404);
  }
  try {
    const cardUrl = `${getSeoBaseUrl(req)}/player-pass?token=${encodeURIComponent(token)}`;
    const qr = await QRCode.toDataURL(cardUrl,{errorCorrectionLevel:'M',margin:1,width:360,
      color:{dark:'#101d38',light:'#ffffff'}});
    res.set('Cache-Control','private, no-store');
    res.set('Referrer-Policy','no-referrer');
    res.json({
      member: {
        member_code:member.member_code,member_type:member.member_type,
        member_name:member.member_name,team_name:member.team_name,
        jersey_number:member.jersey_number,position:member.position,
        categories:passMemberCategories(member),
        status:member.status,card_enabled:Boolean(member.card_enabled),
        source_valid:passMemberSourceIsValid(member),
        photo_url:storedLogoName(member.photo_name)
          ? `/api/pass/card/${encodeURIComponent(token)}/photo` : null
      },
      qr
    });
  } catch (error) { next(error); }
});

app.get('/api/pass/directory', (req, res) => {
  syncIflPassMembers();
  res.set('Cache-Control','no-store');
  const teamLogos = new Map(db.prepare('SELECT id,team_name,logo_name FROM team_accounts').all()
    .map(team => [team.id, team.logo_name || null]));
  const teams = new Map();
  const cards = db.prepare(`SELECT m.id,m.member_code,m.member_type,m.member_name,m.team_name,
    m.team_account_id,m.source_type,m.source_id,m.jersey_number,m.position,m.photo_name,m.status,
    c.token_encrypted,c.card_enabled
    FROM ifl_member_cards c JOIN ifl_members m ON m.id=c.member_id
    WHERE c.card_enabled=1 AND m.status='active'
    ORDER BY m.team_name COLLATE NOCASE,m.member_name COLLATE NOCASE,m.id`).all();
  for (const card of cards) {
    if (!passMemberSourceIsValid(card)) continue;
    let token;
    try {
      token = decryptPassToken(card.token_encrypted);
    } catch (error) {
      continue;
    }
    if (!validPassToken(token) || hashPassToken(token) !== db.prepare(
      'SELECT token_hash FROM ifl_member_cards WHERE member_id=?'
    ).get(card.id)?.token_hash) continue;
    let participantTeamNames = [];
    if (card.source_type === 'team_player') {
      participantTeamNames = db.prepare(`SELECT DISTINCT NULLIF(TRIM(et.team_name),'') AS team_name
        FROM team_roster_players rp
        JOIN team_roster_submissions rs ON rs.id=rp.submission_id
        JOIN event_teams et ON et.id=rs.event_team_id
        WHERE rs.status='approved' AND rp.team_account_player_id=?`).all(card.source_id)
        .map(row => row.team_name).filter(Boolean);
    } else if (card.source_type === 'team_staff') {
      participantTeamNames = db.prepare(`SELECT DISTINCT NULLIF(TRIM(et.team_name),'') AS team_name
        FROM team_roster_staff rsf
        JOIN team_roster_submissions rs ON rs.id=rsf.submission_id
        JOIN event_teams et ON et.id=rs.event_team_id
        WHERE rs.status='approved' AND rsf.team_account_staff_id=?`).all(card.source_id)
        .map(row => row.team_name).filter(Boolean);
    }
    if (!participantTeamNames.length) participantTeamNames = [card.team_name || 'Tim Tidak Bernama'];
    for (const teamName of participantTeamNames) {
      const teamKey = `name:${normalizeTeamName(teamName)}`;
      if (!teams.has(teamKey)) {
        teams.set(teamKey, {
          id: teamKey,
          name: teamName,
          logo_name: card.team_account_id ? teamLogos.get(card.team_account_id) || null : null,
          members: []
        });
      }
      teams.get(teamKey).members.push({
        id: card.id,
        member_code: card.member_code,
        member_type: card.member_type,
        member_name: card.member_name,
        jersey_number: card.jersey_number,
        position: card.position,
        photo_name: card.photo_name,
        card_url: `/player-pass?token=${encodeURIComponent(token)}`
      });
    }
  }
  res.json({ teams: [...teams.values()].sort((a,b) =>
    a.name.localeCompare(b.name,'id-ID',{sensitivity:'base'})) });
});

app.get('/api/pass/card/:token/photo', (req, res) => {
  const token = req.params.token;
  if (!validPassToken(token)) return apiError(res, 'Tautan kartu tidak valid.', 404);
  const member = passMemberByToken(hashPassToken(token));
  if (!member ||
      !passMemberCanBeViewedByRequest(member, req) || !storedLogoName(member.photo_name)) {
    return apiError(res, 'Foto kartu tidak tersedia.', 404);
  }
  res.set('Cache-Control','private, no-store');
  res.set('X-Content-Type-Options','nosniff');
  res.sendFile(path.join(TEAM_LOGOS_DIR,member.photo_name));
});

app.get(['/register', '/register.html'], requireLinkRegistration, (req, res, next) => next());
function getSeoBaseUrl(req) {
  const configured = String(process.env.APP_BASE_URL || '').trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (['http:', 'https:'].includes(url.protocol)) return url.origin;
    } catch {}
  }
  return `${req.protocol}://${req.get('host') || 'localhost'}`;
}
function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  })[char]);
}
function seoDocument(req, res, fileName) {
  const filePath = path.join(__dirname, 'public', fileName);
  fs.readFile(filePath, 'utf8', (error, html) => {
    if (error) return res.status(404).send('Halaman tidak ditemukan.');
    const baseUrl = getSeoBaseUrl(req);
    const canonicalUrl = `${baseUrl}${req.originalUrl.split('?')[0]}`;
    const seoTags = [
      `<link rel="canonical" href="${escapeXml(canonicalUrl)}">`,
      `<meta property="og:url" content="${escapeXml(canonicalUrl)}">`
    ].join('');
    res.type('html').send(html.replace('</head>', `${seoTags}</head>`));
  });
}
function newsDetailDocument(req, res, slug) {
  const article = db.prepare(`SELECT title,slug,category,thumbnail,excerpt,content,author,published_at
    FROM news_articles WHERE slug=? AND status='published'`).get(slug);
  if (!article) return res.status(404).send('Berita tidak ditemukan.');
  const filePath = path.join(__dirname, 'public', 'news-detail.html');
  fs.readFile(filePath, 'utf8', (error, html) => {
    if (error) return res.status(404).send('Halaman berita tidak ditemukan.');
    const baseUrl = getSeoBaseUrl(req);
    const pageTitle = `${article.title} — Berita IFL Event`;
    const description = article.excerpt || article.content.slice(0, 300);
    const canonicalUrl = `${baseUrl}/berita/${article.slug}`;
    const imageUrl = article.thumbnail ? `${baseUrl}/news-images/${encodeURIComponent(article.thumbnail)}` : '';
    let document = html
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeXml(pageTitle)}</title>`)
      .replace(/<meta name="description" content="[^"]*">/i, `<meta name="description" content="${escapeXml(description)}">`)
      .replace(/<meta property="og:title" content="[^"]*">/i, `<meta property="og:title" content="${escapeXml(pageTitle)}">`)
      .replace(/<meta property="og:description" content="[^"]*">/i, `<meta property="og:description" content="${escapeXml(description)}">`);
    const seoTags = [
      `<link rel="canonical" href="${escapeXml(canonicalUrl)}">`,
      `<meta property="og:url" content="${escapeXml(canonicalUrl)}">`,
      imageUrl ? `<meta property="og:image" content="${escapeXml(imageUrl)}">` : ''
    ].join('');
    document = document.replace('</head>', `${seoTags}</head>`);
    res.type('html').send(document);
  });
}
app.get('/robots.txt', (req, res) => {
  const baseUrl = getSeoBaseUrl(req);
  res.type('text/plain').send([
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /akun-peserta',
    'Disallow: /login-tim',
    'Disallow: /akun-tim',
    'Disallow: /register',
    'Disallow: /daftar/',
    'Disallow: /voting',
    '',
    `Sitemap: ${baseUrl}/sitemap.xml`,
    ''
  ].join('\n'));
});
app.get('/sitemap.xml', (req, res) => {
  const baseUrl = getSeoBaseUrl(req);
  const urls = [
    { loc: `${baseUrl}/`, changefreq: 'daily', priority: '1.0' },
    { loc: `${baseUrl}/berita`, changefreq: 'daily', priority: '0.8' },
    { loc: `${baseUrl}/tim`, changefreq: 'daily', priority: '0.8' }
  ];
  const events = db.prepare('SELECT id,created_at,start_date FROM events ORDER BY id DESC').all();
  events.forEach(event => urls.push({
    loc: `${baseUrl}/event/${event.id}`,
    lastmod: String(event.start_date || event.created_at || '').slice(0, 10),
    changefreq: 'daily',
    priority: '0.9'
  }));
  const articles = db.prepare(`SELECT slug,published_at,updated_at FROM news_articles
    WHERE status='published' ORDER BY published_at DESC,id DESC`).all();
  articles.forEach(article => urls.push({
    loc: `${baseUrl}/berita/${article.slug}`,
    lastmod: String(article.updated_at || article.published_at || '').slice(0, 10),
    changefreq: 'weekly',
    priority: '0.7'
  }));
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url => `  <url>
    <loc>${escapeXml(url.loc)}</loc>${url.lastmod ? `\n    <lastmod>${escapeXml(url.lastmod)}</lastmod>` : ''}
    <changefreq>${url.changefreq}</changefreq>
    <priority>${url.priority}</priority>
  </url>`).join('\n')}
</urlset>`;
  res.set('Cache-Control', 'public, max-age=3600');
  res.type('application/xml').send(body);
});
app.get('/', (req, res) => seoDocument(req, res, 'index.html'));
app.get(['/berita', '/news'], (req, res) => {
  if (req.path === '/news') return res.redirect(301, '/berita');
  return seoDocument(req, res, 'news.html');
});
app.get(['/berita/:slug', '/news/:slug'], (req, res) => {
  const slug = String(req.params.slug || '');
  if (req.path.startsWith('/news/')) return res.redirect(301, `/berita/${encodeURIComponent(slug)}`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return res.status(404).send('Berita tidak ditemukan.');
  return newsDetailDocument(req, res, slug);
});
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.get('/event/:id', (req, res) => seoDocument(req, res, 'event.html'));
app.get(['/login-tim', '/akun-tim'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'team.html')));
app.get('/tim', (req, res) => seoDocument(req, res, 'team-directory.html'));
app.get('/daftar/:token', (req, res) => {
  if (!LINK_REGISTRATION_ENABLED) return res.status(404).send('Pendaftaran tim lewat link sudah dinonaktifkan.');
  if (!/^[a-f0-9]{48}$/.test(String(req.params.token || ''))) return res.status(404).send('Link pendaftaran tidak ditemukan.');
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'public', 'register.html'));
});
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large') {
    const message = req.path.includes('/news/')
      ? 'Ukuran setiap gambar berita maksimal 5 MB.'
      : req.path.includes('/logos/')
        ? 'Ukuran setiap file logo maksimal 1 MB.'
        : 'Ukuran file maksimal 2 MB.';
    return apiError(res, message, 413);
  }
  if (err.status === 415) return apiError(res, 'Format file tidak didukung.', 415);
  res.status(500).json({ error: 'Terjadi kesalahan server. Periksa log aplikasi.' });
});

clearLinkRegistrationData()
  .then(() => {
    syncIflPassMembers();
    const approvedSubmissions = db.prepare(`SELECT id FROM team_roster_submissions
      WHERE status='approved' ORDER BY id`).all();
    approvedSubmissions.forEach(submission => activateApprovedRosterPassCards(submission.id));
    app.listen(PORT, () => console.log(`IFL Event website aktif di http://localhost:${PORT}`));
  })
  .catch(error => {
    console.error('Gagal menghapus data pendaftaran tim lewat link:', error);
    process.exit(1);
  });
