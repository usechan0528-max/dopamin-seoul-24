CREATE TABLE private_plans (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  state TEXT NOT NULL CHECK (json_valid(state) AND json_type(state,'$.snapshotId') IS 'text'),
  UNIQUE (id, owner_id)
);

CREATE TABLE private_plan_versions (
  plan_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  base_version INTEGER NOT NULL CHECK (base_version >= 0),
  version INTEGER NOT NULL CHECK (version = base_version + 1),
  state TEXT NOT NULL CHECK (json_valid(state)),
  PRIMARY KEY (plan_id, version),
  UNIQUE (owner_id, request_id),
  FOREIGN KEY (plan_id, owner_id) REFERENCES private_plans(id, owner_id) ON DELETE CASCADE
);

CREATE TRIGGER advance_private_plan AFTER INSERT ON private_plan_versions
BEGIN
  UPDATE private_plans SET version = NEW.version, state = NEW.state WHERE id = NEW.plan_id;
END;
