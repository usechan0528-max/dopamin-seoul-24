CREATE TABLE room_tickets (
  ticket TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX room_tickets_expiry ON room_tickets(expires_at);
