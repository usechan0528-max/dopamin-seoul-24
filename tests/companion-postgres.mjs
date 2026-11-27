import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createServer } from "node:net";

export async function verifyCompanionDatabase() {
  const dependency = createRequire(
    process.env.COMPANION_PG_PACKAGE || import.meta.url,
  );
  const { default: Postgres } = await import(
    pathToFileURL(dependency.resolve("embedded-postgres")).href
  );
  const dir = await mkdtemp(path.join(tmpdir(), "companion-pg-"));
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  const pg = new Postgres({
    port,
    databaseDir: dir,
    persistent: false,
    password: randomUUID(),
    autoRehydrateSymlinks: true,
    // Windows initdb embeds the installation path using the current ANSI code page.
    // Bootstrap the templates without conversion, then create the UTF-8 test database.
    initdbFlags: ["--encoding=SQL_ASCII", "--locale=C"],
    onLog: () => {},
  });
  const connections = [];
  await pg.initialise();
  await pg.start();
  const bootstrap = pg.getPgClient();
  await bootstrap.connect();
  try {
    await bootstrap.query(
      "create database companion encoding 'UTF8' template template0",
    );
  } finally {
    await bootstrap.end();
  }
  async function connect() {
    const client = pg.getPgClient("companion");
    await client.connect();
    connections.push(client);
    return client;
  }
  async function scalar(client, sql, params = []) {
    return Object.values((await client.query(sql, params)).rows[0])[0];
  }
  try {
    const admin = await connect();
    await admin.query(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated; create publication supabase_realtime;`);
    for (const file of [
      "202611270400_private_plans",
      "202611270600_companion_listings",
      "202611270700_room_messaging",
    ]) {
      await admin.query(
        await readFile("supabase/migrations/" + file + ".sql", "utf8"),
      );
    }
    const users = [randomUUID(), randomUUID(), randomUUID()];
    await admin.query("insert into auth.users select unnest($1::uuid[])", [
      users,
    ]);
    const plan = randomUUID(),
      segment = {
        id: "dinner",
        kind: "meal",
        to: "restaurant",
        startAt: "2026-12-19T20:00:00+09:00",
        endAt: "2026-12-19T21:00:00+09:00",
        costWon: 12000,
      };
    await admin.query("insert into private_plans values($1,$2,1,$3)", [
      plan,
      users[0],
      {
        snapshotId: "test",
        selected: {
          segments: [segment, { id: "private stroll" }],
          destination: "private destination",
        },
      },
    ]);
    async function session(id) {
      const client = await connect();
      await client.query("set role authenticated");
      await client.query(
        "select set_config('request.jwt.claim.sub',$1,false)",
        [id],
      );
      return client;
    }
    const [host, b, c, host2] = await Promise.all(
      [...users, users[0]].map(session),
    );
    const publish = (client) =>
      scalar(
        client,
        "select publish_listing($1,'dinner',$2,'ko',now()+interval '1 hour')",
        [plan, randomUUID()],
      );
    await assert.rejects(publish(b));
    const listing = await publish(host);
    assert.equal(await publish(host2), listing);
    const publicRows = await scalar(b, "select browse_listings()");
    assert.deepEqual(
      Object.keys(publicRows[0].segment).sort(),
      ["id", "kind", "placeId", "startAt", "endAt", "costWon"].sort(),
    );
    assert(!JSON.stringify(publicRows).includes("private"));
    const apply = (client, id) =>
      scalar(client, "select apply_listing($1)", [id]);
    const approvals = await Promise.all([apply(b, listing), apply(c, listing)]);
    assert.equal(await apply(b, listing), approvals[0]);
    const approve = (client, id) =>
      scalar(client, "select approve_application($1)", [id]);
    await assert.rejects(approve(b, approvals[0]));
    const results = await Promise.allSettled([
      approve(host, approvals[0]),
      approve(host2, approvals[1]),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const idx = results.findIndex((r) => r.status === "fulfilled"),
      room = results[idx].value,
      peer = [b, c][idx],
      other = [c, b][idx];
    assert.equal(await approve(host, approvals[idx]), room);
    assert.equal(
      await scalar(admin, "select count(*)::int from room_members"),
      2,
    );
    const expired = await publish(host),
      application = await apply(b, expired);
    await admin.query(
      "update companion_listings set deadline=now() where id=$1",
      [expired],
    );
    await assert.rejects(approve(host, application));
    assert.equal(
      await scalar(host, "select count(*)::int from private_plans"),
      1,
    );
    const send = (client, key, text) =>
      scalar(
        client,
        "select seq::int from send_room_message($1,$2,$3,'ko','{}')",
        [room, key, text],
      );
    const key = randomUUID();
    assert.deepEqual(
      await Promise.all([send(host, key, "hello"), send(host2, key, "hello")]),
      [1, 1],
    );
    assert.deepEqual(
      (
        await Promise.all([
          send(peer, randomUUID(), "둘"),
          send(host, randomUUID(), "셋"),
        ])
      ).sort(),
      [2, 3],
    );
    assert.deepEqual(
      (
        await peer.query(
          "select seq::int from room_messages where seq>1 order by seq",
        )
      ).rows,
      [{ seq: 2 }, { seq: 3 }],
    );
    assert.equal(
      await scalar(other, "select count(*)::int from room_messages"),
      0,
    );
    await assert.rejects(send(other, randomUUID(), "no"));
    const firstMessage = await scalar(
      host,
      "select id from room_messages where room_id=$1 and seq=1",
      [room],
    );
    const save = "select save_room_translation($1,$2,$3,'ja','こんにちは')";
    const translationArgs = [room, firstMessage, users[0]];
    await assert.rejects(peer.query(save, translationArgs));
    assert.equal(await scalar(admin, save, translationArgs), true);
    assert.deepEqual(
      (
        await peer.query(
          "select original,translations from room_messages where id=$1",
          [firstMessage],
        )
      ).rows,
      [{ original: "hello", translations: { ja: "こんにちは" } }],
    );
    assert(
      await scalar(peer, "select room_action($1,'report','spam')", [room]),
    );
    assert.equal(
      await scalar(
        admin,
        "select count(*)::int from room_actions where kind='report'",
      ),
      1,
    );
    assert(await scalar(peer, "select room_action($1,'block','')", [room]));
    await assert.rejects(admin.query(save, translationArgs));
    assert.equal(
      await scalar(peer, "select count(*)::int from room_messages"),
      0,
    );
    await assert.rejects(send(host, randomUUID(), "closed"));
    await assert.rejects(apply(peer, await publish(host)));
  } finally {
    for (const client of connections) await client.end();
    await pg.stop();
  }
}
if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
)
  await verifyCompanionDatabase();
