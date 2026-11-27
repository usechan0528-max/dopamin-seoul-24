CREATE TABLE companion_listings (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  source_plan_id TEXT NOT NULL,
  shared_segment TEXT NOT NULL CHECK (json_valid(shared_segment)),
  language TEXT NOT NULL,
  deadline TEXT NOT NULL,
  matched INTEGER NOT NULL DEFAULT 0 CHECK (matched IN (0,1)),
  UNIQUE(owner_id, request_id)
);
CREATE INDEX listings_source ON companion_listings(owner_id, source_plan_id, matched, deadline);
CREATE TABLE companion_applications (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES companion_listings(id),
  applicant_id TEXT NOT NULL,
  UNIQUE(listing_id, applicant_id)
);
CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL UNIQUE REFERENCES companion_listings(id),
  application_id TEXT NOT NULL UNIQUE REFERENCES companion_applications(id),
  shared_segment TEXT NOT NULL CHECK (json_valid(shared_segment)),
  shared_version INTEGER NOT NULL DEFAULT 1,
  last_seq INTEGER NOT NULL DEFAULT 0,
  closed_at TEXT
);
CREATE TABLE room_members (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  user_id TEXT NOT NULL,
  left_at TEXT,
  PRIMARY KEY(room_id, user_id)
);
CREATE TABLE companion_blocks (
  actor_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  PRIMARY KEY(actor_id, target_id)
);
CREATE VIEW blocked_pairs AS
  SELECT actor_id AS actor, target_id AS peer FROM companion_blocks
  UNION ALL SELECT target_id, actor_id FROM companion_blocks;
CREATE VIEW active_room_members AS
  SELECT m.room_id, m.user_id FROM room_members m
  JOIN rooms r ON r.id=m.room_id AND r.closed_at IS NULL
  JOIN room_members peer ON peer.room_id=m.room_id AND peer.user_id<>m.user_id
  WHERE m.left_at IS NULL AND peer.left_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM blocked_pairs b WHERE b.actor=m.user_id AND b.peer=peer.user_id);

-- A single approved room creates both memberships and closes its listing in one write.
CREATE TRIGGER room_opened AFTER INSERT ON rooms BEGIN
  INSERT INTO room_members(room_id,user_id)
    SELECT NEW.id, owner_id FROM companion_listings WHERE id=NEW.listing_id
    UNION ALL SELECT NEW.id, applicant_id FROM companion_applications WHERE id=NEW.application_id;
  UPDATE companion_listings SET matched=1 WHERE id=NEW.listing_id;
END;
CREATE TABLE room_messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  seq INTEGER NOT NULL CHECK(seq>0),
  sender_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  original TEXT NOT NULL CHECK(length(trim(original)) BETWEEN 1 AND 2000),
  language TEXT NOT NULL,
  translations TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(translations)),
  UNIQUE(room_id, seq),
  UNIQUE(room_id, sender_id, request_id)
);
CREATE TRIGGER message_committed AFTER INSERT ON room_messages BEGIN
  UPDATE rooms SET last_seq=NEW.seq WHERE id=NEW.room_id;
END;
CREATE TABLE room_actions (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  actor_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('leave','block','report')),
  reason TEXT NOT NULL CHECK(length(reason)<=1000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(room_id, actor_id, kind)
);
CREATE TRIGGER room_blocked AFTER INSERT ON room_actions WHEN NEW.kind='block' BEGIN
  INSERT INTO companion_blocks(actor_id,target_id) VALUES(NEW.actor_id,NEW.target_id) ON CONFLICT DO NOTHING;
  UPDATE rooms SET closed_at=NEW.created_at WHERE closed_at IS NULL
    AND id IN (SELECT a.room_id FROM room_members a JOIN room_members b ON b.room_id=a.room_id
      WHERE a.user_id=NEW.actor_id AND b.user_id=NEW.target_id);
END;
CREATE TRIGGER room_left AFTER INSERT ON room_actions WHEN NEW.kind IN ('leave','block') BEGIN
  UPDATE room_members SET left_at=coalesce(left_at,NEW.created_at) WHERE room_id=NEW.room_id AND user_id=NEW.actor_id;
  UPDATE rooms SET closed_at=coalesce(closed_at,NEW.created_at) WHERE id=NEW.room_id;
END;
