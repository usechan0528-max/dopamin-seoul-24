import { expect, it } from "vitest";
import { createTestD1 } from "./sqlite-d1";

it("advance_private_plan and preserve_completed_visits update only admissible versions", () => {
  const { sql, close } = createTestD1();
  try {
    const state = (segment: string) => JSON.stringify({
      snapshotId: "boundary", selected: { segments: [{ id: segment }] },
    });
    const insert = sql.prepare("INSERT INTO private_plan_versions VALUES ('p','u',?,?,?,?)");
    const current = () => sql.prepare("SELECT version,state FROM private_plans WHERE id='p'").get();
    sql.prepare("INSERT INTO private_plans VALUES ('p','u',1,?)").run(state("initial"));
    insert.run("create", 0, 1, state("meal"));
    expect(current()).toEqual({ version: 1, state: state("meal") });
    sql.exec("INSERT INTO visit_feedback(plan_id,owner_id,segment_id,selected_version) VALUES ('p','u','meal',1)");
    expect(insert.run("invalid-change", 1, 2, state("walk")).changes).toBe(0);
    expect(current()).toEqual({ version: 1, state: state("meal") });
    expect(insert.run("preserved", 1, 2, state("meal")).changes).toBe(1);
    expect(current()).toEqual({ version: 2, state: state("meal") });
  } finally { close(); }
});

it("room and consent triggers distinguish accepted writes, duplicate writes and reports", () => {
  const { sql, close } = createTestD1();
  const value = (query: string) => sql.prepare(query).get()?.value;
  try {
    sql.exec(`
      INSERT INTO companion_listings VALUES ('l','owner','k','p','{}','en','2099-01-01',0);
      INSERT INTO companion_applications VALUES ('a','l','peer');
    `);
    const room = "INSERT OR IGNORE INTO rooms(id,listing_id,application_id,shared_segment) VALUES ('r','l','a','{}')";
    sql.exec(room);
    expect(value("SELECT count(*) AS value FROM room_members")).toBe(2);
    expect(value("SELECT matched AS value FROM companion_listings")).toBe(1);
    expect(sql.prepare(room).run().changes).toBe(0);
    expect(value("SELECT count(*) AS value FROM room_members")).toBe(2);

    const message = "INSERT OR IGNORE INTO room_messages VALUES ('m','r',1,'owner','k','hello','en','{}')";
    sql.exec(message);
    expect(value("SELECT last_seq AS value FROM rooms")).toBe(1);
    expect(sql.prepare(message).run().changes).toBe(0);
    expect(value("SELECT last_seq AS value FROM rooms")).toBe(1);

    sql.exec("INSERT INTO chat_help(room_id) VALUES ('r')");
    const consent = "INSERT OR IGNORE INTO chat_help_members VALUES ('r','owner')";
    const withdraw = "DELETE FROM chat_help_members WHERE room_id='r' AND user_id='owner'";
    const epoch = () => value("SELECT epoch AS value FROM chat_help");
    sql.exec(consent);
    expect(epoch()).toBe(1);
    sql.exec(consent);
    expect(epoch()).toBe(1);
    sql.exec(withdraw);
    expect(epoch()).toBe(2);
    sql.exec(withdraw);
    expect(epoch()).toBe(2);

    const action = sql.prepare("INSERT INTO room_actions(room_id,actor_id,target_id,kind,reason) VALUES ('r','owner','peer',?,'reason')");
    action.run("report");
    expect(value("SELECT closed_at AS value FROM rooms")).toBeNull();
    expect(value("SELECT count(*) AS value FROM companion_blocks")).toBe(0);
    expect(value("SELECT left_at AS value FROM room_members WHERE user_id='owner'")).toBeNull();
    action.run("block");
    expect(value("SELECT closed_at AS value FROM rooms")).toEqual(expect.any(String));
    expect(value("SELECT left_at AS value FROM room_members WHERE user_id='owner'")).toEqual(expect.any(String));
    expect(sql.prepare("SELECT * FROM companion_blocks").all()).toEqual([{ actor_id: "owner", target_id: "peer" }]);
  } finally { close(); }
});
