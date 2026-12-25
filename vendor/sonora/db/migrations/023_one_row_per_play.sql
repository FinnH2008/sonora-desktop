-- One listen is one row. Until 1.7.1 the player reported a title twice (after 30 seconds and
-- at the end) and once more whenever the app was opened with a paused title.
-- A run is every report of the same title in a row, up to the one that finished it. The finished
-- report stays, otherwise the first one. The others move aside, nothing is thrown away.
CREATE TABLE IF NOT EXISTS play_history_repeats (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  played_at TEXT NOT NULL,
  completed INTEGER NOT NULL,
  position_ms INTEGER NOT NULL,
  client_name TEXT
);

INSERT INTO play_history_repeats (
  id, user_id, track_id, played_at, completed, position_ms, client_name
)
WITH reports AS (
  SELECT
    *,
    rowid AS seq,
    LAG(track_id) OVER listener AS previous_track,
    LAG(completed) OVER listener AS previous_completed
  FROM play_history
  WINDOW listener AS (PARTITION BY user_id, client_name ORDER BY played_at, rowid)
),
runs AS (
  SELECT
    *,
    SUM(
      CASE WHEN previous_track = track_id AND previous_completed = 0 THEN 0 ELSE 1 END
    ) OVER (
      PARTITION BY user_id, client_name ORDER BY played_at, seq
      ROWS UNBOUNDED PRECEDING
    ) AS run
  FROM reports
),
ranked AS (
  SELECT
    *,
    ROW_NUMBER() OVER (
      PARTITION BY user_id, client_name, run ORDER BY completed DESC, played_at, seq
    ) AS place
  FROM runs
)
SELECT id, user_id, track_id, played_at, completed, position_ms, client_name
FROM ranked
WHERE place > 1;

DELETE FROM play_history WHERE id IN (SELECT id FROM play_history_repeats);
