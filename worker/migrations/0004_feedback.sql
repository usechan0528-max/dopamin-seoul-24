CREATE TABLE visit_feedback (
  plan_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  segment_id TEXT NOT NULL,
  selected_version INTEGER NOT NULL,
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  reason TEXT CHECK (reason IN ('stroll','long_walk','wait')),
  note TEXT CHECK (length(note) <= 140),
  PRIMARY KEY (plan_id, segment_id),
  FOREIGN KEY (plan_id, owner_id) REFERENCES private_plans(id, owner_id) ON DELETE CASCADE,
  FOREIGN KEY (plan_id, selected_version) REFERENCES private_plan_versions(plan_id, version) ON DELETE CASCADE,
  CHECK (rating IS NOT NULL OR (reason IS NULL AND note IS NULL))
);

CREATE INDEX visit_feedback_owner ON visit_feedback(owner_id, reason, rating);

CREATE TRIGGER preserve_completed_visits BEFORE INSERT ON private_plan_versions
WHEN NEW.base_version > 0 AND EXISTS (
  SELECT 1 FROM private_plans p, json_each(p.state,'$.selected.segments') AS old
  WHERE p.id = NEW.plan_id AND old.key <= (
    SELECT max(completed.key)
    FROM json_each(p.state,'$.selected.segments') AS completed
    JOIN visit_feedback visit ON visit.plan_id = p.id
      AND visit.segment_id = json_extract(completed.value,'$.id')
  )
  AND old.value IS NOT json_extract(NEW.state,'$.selected.segments[' || old.key || ']')
)
BEGIN
  SELECT RAISE(IGNORE);
END;
