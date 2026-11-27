import { expect, it } from "vitest";
import worker from "../worker";
import type { Env } from "../worker/env";

it("loads the published transit segment through the Worker", async () => {
  const uri = "https://test.local/api/transit/ttukseom-jamsil?serviceDate=";
  const get = (date: string) => worker.fetch(new Request(uri + date), {} as Env);
  expect((await get("2026-11-31")).status).toBe(400);
  const response = await get("2026-11-28");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    from: "뚝섬", to: "잠실", status: "connection", trip: null, connection: { first: { train: "2416" }, onward: { train: "2436" } },
    source: { validFrom: "2026-11-28", validThrough: "2026-11-28" },
  });
});
it("requires an explicit operating date", async () => {
  const response = await worker.fetch(new Request("https://test.local/api/transit/ttukseom-jamsil"), {} as Env);
  expect(response.status).toBe(400);
});
