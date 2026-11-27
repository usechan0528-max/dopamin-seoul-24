import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";

const run = promisify(execFile);
const url = process.env.TEST_PROPOSAL_DATABASE_URL;
const sql = async (statement: string) =>
  (
    await run(process.env.TEST_PSQL_DRIVER ? process.execPath : "psql", [
      ...(process.env.TEST_PSQL_DRIVER ? [process.env.TEST_PSQL_DRIVER] : []),
      url!,
      "-XqAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      statement,
    ])
  ).stdout.trim();
it.skipIf(!url)(
  "isolated PostgreSQL serializes simultaneous votes, stale versions and consent epochs",
  async () => {
    const [a, b, r, l] = Array.from({ length: 4 }, () => randomUUID());
    const act = (who: string, fn: string) =>
      sql(`set request.jwt.claim.sub='${who}'; select public.${fn}`);
    const toggle = (who: string, on: boolean) =>
      act(who, `set_chat_help('${r}',${on})`);
    const vote = async (who: string, v: number) =>
      JSON.parse(await act(who, `decide_proposal('${r}',${v},true)`));
    const message = (n: number) =>
      act(a, `send_room_message('${r}','${randomUUID()}','${n}','ko','{}')`);
    const job = async () =>
      JSON.parse((await act(a, `assistance_job('${r}')`)) || "null");
    const finish = (
      j: {
        epoch: number;
        after: number;
        through: number;
        sharedVersion: number;
      },
      time: string,
    ) =>
      sql(
        `select public.finish_chat_help('${r}',${j.epoch},${j.after},${j.through},${j.sharedVersion},'{"time":"${time}","question":null}')`,
      );
    try {
      await sql(`insert into auth.users(id) values('${a}'),('${b}');
      insert into public.companion_listings(id,owner_id,request_id,shared_segment,language,deadline)
      values('${l}','${a}',gen_random_uuid(),'{}','ko',now());
      insert into public.rooms(id,listing_id,shared_segment) values('${r}','${l}','{}');
      insert into public.room_members(room_id,user_id) values('${r}','${a}'),('${r}','${b}');`);
      await toggle(a, true);
      await message(1);
      expect(await job()).toBeNull();
      await toggle(b, true);
      await message(2);
      const first = await job();
      expect(first.messages.map((m: { seq: number }) => m.seq)).toEqual([2]);
      await finish(first, "20:40");
      expect((await vote(a, 1)).agreement).toBeNull();
      await message(3);
      await finish(await job(), "21:00");
      expect((await vote(b, 1)).conflict).toBe(true);
      await Promise.all([vote(a, 2), vote(b, 2), vote(b, 2)]);
      expect((await vote(a, 2)).agreement.version).toBe(2);
      expect(
        await sql(
          `select count(*) from public.proposal_votes where room_id='${r}' and version=2`,
        ),
      ).toBe("2");
      await message(4);
      const late = await job();
      await toggle(b, false);
      await toggle(b, true);
      expect(await finish(late, "22:00")).toBe("f");
      expect(await job()).toBeNull();
      await message(5);
      const updated = await job();
      await finish(updated, "22:00");
      const oneVote = await vote(a, 3);
      expect(oneVote.agreement.version).toBe(2);
      await act(b, `decide_proposal('${r}',3,false)`);
      expect((await vote(b, 3)).conflict).toBe(true);
      await message(6);
      await finish(await job(), "22:00");
      await vote(a, 4);
      await sql(`update public.rooms set shared_version=2 where id='${r}'`);
      expect((await vote(b, 4)).conflict).toBe(true);
      await message(7);
      const abandoned = await job();
      await act(b, `room_action('${r}','leave','')`);
      expect(await finish(abandoned, "22:15")).toBe("f");
      await expect(vote(a, 4)).rejects.toThrow();
    } finally {
      await sql(
        `delete from public.companion_listings where id='${l}'; delete from auth.users where id in ('${a}','${b}')`,
      );
    }
  },
  30000,
);
