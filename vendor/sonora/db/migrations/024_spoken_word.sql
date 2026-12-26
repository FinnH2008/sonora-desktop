-- Migration 024: Podcasts and audiobooks, kept apart from the music catalog

CREATE TABLE podcasts (
  id TEXT PRIMARY KEY,
  feed_url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  author TEXT,
  description TEXT,
  site_url TEXT,
  image_url TEXT,
  cover_art_path TEXT,
  etag TEXT,
  last_modified TEXT,
  checked_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE podcast_episodes (
  id TEXT PRIMARY KEY,
  podcast_id TEXT NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE,
  guid TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  audio_url TEXT NOT NULL,
  mime_type TEXT,
  duration_sec REAL,
  published_at TEXT NOT NULL,
  chapters_json TEXT NOT NULL DEFAULT '[]',
  UNIQUE (podcast_id, guid)
);
CREATE INDEX idx_podcast_episodes_date
  ON podcast_episodes(podcast_id, published_at DESC);

CREATE TABLE podcast_subscriptions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  podcast_id TEXT NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, podcast_id)
);
CREATE INDEX idx_podcast_subscriptions_podcast
  ON podcast_subscriptions(podcast_id);

-- `source_key` is the place inside the audiobook folder or the name at LibriVox.
CREATE TABLE audiobooks (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('folder', 'librivox')),
  source_key TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT,
  narrator TEXT,
  description TEXT,
  year INTEGER,
  duration_sec REAL NOT NULL,
  cover_art_path TEXT,
  chapters_json TEXT NOT NULL DEFAULT '[]',
  chapter_count INTEGER NOT NULL DEFAULT 0,
  -- Tells the scanner whether the files are still the same.
  signature TEXT,
  -- 0 while the files are gone; the place in the book stays remembered.
  is_available INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (source, source_key)
);

-- `location` is a path inside the audiobook folder or a web address.
CREATE TABLE audiobook_parts (
  book_id TEXT NOT NULL REFERENCES audiobooks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  location TEXT NOT NULL,
  duration_sec REAL NOT NULL,
  PRIMARY KEY (book_id, position)
);

-- Books from LibriVox stand only on the shelf of whoever put them there.
CREATE TABLE audiobook_shelf (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES audiobooks(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, book_id)
);
CREATE INDEX idx_audiobook_shelf_book ON audiobook_shelf(book_id);

CREATE TABLE audiobook_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES audiobooks(id) ON DELETE CASCADE,
  position_sec REAL NOT NULL,
  is_finished INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, book_id)
);
CREATE INDEX idx_audiobook_progress_book ON audiobook_progress(book_id);

CREATE TABLE podcast_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  episode_id TEXT NOT NULL REFERENCES podcast_episodes(id) ON DELETE CASCADE,
  position_sec REAL NOT NULL,
  is_finished INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, episode_id)
);
CREATE INDEX idx_podcast_progress_episode ON podcast_progress(episode_id);
