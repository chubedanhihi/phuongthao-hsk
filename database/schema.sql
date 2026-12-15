-- =========================================================
-- HSK Learn — SQLite Database Schema
-- =========================================================

PRAGMA foreign_keys = ON;

-- 1. Users (Students & Admin/Teachers)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
  avatar TEXT NOT NULL DEFAULT '🐼',
  created_at TEXT NOT NULL,
  last_login TEXT
);

-- 2. Vocabulary Learning Progress
CREATE TABLE IF NOT EXISTS user_progress (
  user_id TEXT NOT NULL,
  word_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('know', 'again')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, word_key),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 3. Spaced Repetition System (SRS) Queue
CREATE TABLE IF NOT EXISTS srs_queue (
  user_id TEXT NOT NULL,
  word_key TEXT NOT NULL,
  interval_days INTEGER NOT NULL DEFAULT 1,
  ease REAL NOT NULL DEFAULT 2.5,
  next_review TEXT NOT NULL,
  reps INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, word_key),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 4. User Learning Stats (Streak & Quiz Summary)
CREATE TABLE IF NOT EXISTS user_stats (
  user_id TEXT PRIMARY KEY,
  streak INTEGER NOT NULL DEFAULT 0,
  last_study_date TEXT DEFAULT '',
  total_quizzes INTEGER NOT NULL DEFAULT 0,
  total_questions INTEGER NOT NULL DEFAULT 0,
  total_score INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 5. Classroom Assignments
CREATE TABLE IF NOT EXISTS assignments (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('learn_words', 'quiz_score', 'srs_review', 'stroke_practice')),
  level TEXT NOT NULL DEFAULT 'all',
  target INTEGER NOT NULL DEFAULT 1,
  deadline TEXT NOT NULL,
  description TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

-- 6. Classroom Announcements
CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  tag TEXT NOT NULL DEFAULT '🔔 Nhắc nhở',
  content TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- 7. Read Notifications Tracking
CREATE TABLE IF NOT EXISTS read_notifications (
  user_id TEXT NOT NULL,
  notif_id TEXT NOT NULL,
  PRIMARY KEY (user_id, notif_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
