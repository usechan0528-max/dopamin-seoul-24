CREATE TABLE chat_help (
  room_id TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
  epoch INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  latest INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE chat_help_members (
  room_id TEXT NOT NULL REFERENCES chat_help(room_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY(room_id, user_id),
  FOREIGN KEY(room_id, user_id) REFERENCES room_members(room_id, user_id) ON DELETE CASCADE
);

CREATE TRIGGER chat_help_member_enabled AFTER INSERT ON chat_help_members
BEGIN
  UPDATE chat_help SET epoch = epoch + 1,
    processed = (SELECT last_seq FROM rooms WHERE id = NEW.room_id)
  WHERE room_id = NEW.room_id;
END;

CREATE TRIGGER chat_help_member_disabled AFTER DELETE ON chat_help_members
BEGIN
  UPDATE chat_help SET epoch = epoch + 1,
    processed = (SELECT last_seq FROM rooms WHERE id = OLD.room_id)
  WHERE room_id = OLD.room_id;
END;

CREATE TABLE room_proposals (
  room_id TEXT NOT NULL REFERENCES chat_help(room_id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK(version > 0),
  epoch INTEGER NOT NULL,
  shared_version INTEGER NOT NULL,
  first_seq INTEGER NOT NULL,
  last_seq INTEGER NOT NULL CHECK(last_seq >= first_seq),
  card TEXT NOT NULL CHECK(json_valid(card)),
  rejected INTEGER NOT NULL DEFAULT 0 CHECK(rejected IN (0, 1)),
  PRIMARY KEY(room_id, version)
);

CREATE TABLE proposal_votes (
  room_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY(room_id, version, user_id),
  FOREIGN KEY(room_id, version) REFERENCES room_proposals(room_id, version) ON DELETE CASCADE,
  FOREIGN KEY(room_id, user_id) REFERENCES room_members(room_id, user_id) ON DELETE CASCADE
);

CREATE TABLE shared_agreements (
  room_id TEXT PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  version INTEGER NOT NULL,
  FOREIGN KEY(room_id, version) REFERENCES room_proposals(room_id, version) ON DELETE CASCADE
);

CREATE VIEW chat_assistance_users AS
SELECT m.room_id, m.user_id, r.last_seq, r.shared_version, r.shared_segment,
  coalesce(h.epoch, 0) AS epoch, coalesce(h.latest, 0) AS latest,
  coalesce(h.processed, 0) AS processed,
  EXISTS(SELECT 1 FROM chat_help_members c WHERE c.room_id = m.room_id AND c.user_id = m.user_id) AS enabled,
  ((SELECT count(*) FROM chat_help_members c
    JOIN active_room_members a ON a.room_id = c.room_id AND a.user_id = c.user_id
    WHERE c.room_id = m.room_id) = 2) AS both
FROM active_room_members m
JOIN rooms r ON r.id = m.room_id
LEFT JOIN chat_help h ON h.room_id = m.room_id
WHERE (SELECT count(*) FROM active_room_members a WHERE a.room_id = m.room_id) = 2;

CREATE VIEW current_member_proposals AS
SELECT s.room_id, s.user_id, s.last_seq, s.processed, p.version, p.card, p.rejected
FROM chat_assistance_users s
JOIN room_proposals p ON p.room_id = s.room_id AND p.version = s.latest
  AND p.epoch = s.epoch AND p.shared_version = s.shared_version
WHERE s.both = 1;

